-- ZNLY-486: delete ONE tenant (organization) by slug, in one transaction. Works for any tenant.
--
--   DRY (default, rolls back, prints what it would do):
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -v slug=khems-cleaning -f scripts/delete-tenant.sql
--   REAL (commits only if every check passes):
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -v slug=khems-cleaning -v apply=1 -f scripts/delete-tenant.sql
--
-- How: finds every row of the tenant (all tables with org_id / branch_id, plus every row that points at
-- one through ANY foreign key: CASCADE, NO ACTION and RESTRICT alike), deletes children before parents,
-- re-walking after each table so rows made by delete triggers (audit_logs...) are caught too.
-- Aborts (rolls back, nothing deleted) when any of these fail:
--   * a row to delete belongs to another org (org_id / branch_id check)
--   * any table lost a row that was not in the tenant's set (before - after != deleted)
--   * a row of another org changed count in any org_id / branch_id table
--   * the tenant still has rows after the delete
-- Uses no trigger disable, no SECURITY DEFINER; payments are deleted as ordinary rows before their bookings.
-- Auth logins: deleted only when tied to no other org (no other-org user_branches / customer_accounts, not a platform admin).
-- Storage files are NOT touched (SQL can't delete them safely): the object count is printed, remove via the Storage API.
\set ON_ERROR_STOP on
\if :{?apply}
\else
\set apply 0
\endif
\if :{?slug}
\else
\echo 'Usage: psql "$DB_URL" -v slug=<org-slug> [-v apply=1] -f scripts/delete-tenant.sql'
\quit
\endif

BEGIN;
SELECT set_config('dt.slug', :'slug', true), set_config('dt.apply', :'apply', true);

DO $dt$
DECLARE
  v_slug text := current_setting('dt.slug');
  v_apply boolean := current_setting('dt.apply') = '1';
  v_org uuid;
  r record; fk record; t record;
  v_sql text; v_n bigint; v_pass int := 0; v_changed bigint;
  v_cond text; v_where text; v_deleted bigint; v_tot_del bigint := 0;
  v_users uuid[]; v_keep uuid[]; v_drop uuid[]; v_bad bigint;
BEGIN
  SELECT id INTO v_org FROM public.organizations WHERE slug = v_slug;
  IF v_org IS NULL THEN RAISE NOTICE 'No organization with slug "%": nothing to do.', v_slug; RETURN; END IF;
  RAISE NOTICE '== % tenant "%"  (%)', CASE WHEN v_apply THEN 'DELETE' ELSE 'DRY RUN' END, v_slug, v_org;

  CREATE TEMP TABLE dt_m (tbl regclass NOT NULL, row_id tid NOT NULL, depth int NOT NULL, PRIMARY KEY (tbl, row_id)) ON COMMIT DROP;
  CREATE TEMP TABLE dt_before (tbl regclass PRIMARY KEY, total bigint, other bigint, tenantcol text, deleted bigint DEFAULT 0, after_total bigint) ON COMMIT DROP;
  CREATE TEMP TABLE dt_branches (id uuid PRIMARY KEY) ON COMMIT DROP;
  INSERT INTO dt_branches SELECT id FROM public.branches WHERE org_id = v_org;

  -- Snapshot every public table: total rows, and rows NOT of this tenant (org_id / branch_id tables).
  FOR t IN
    SELECT c.oid::regclass AS tbl, c.relname,
           EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'org_id' AND NOT a.attisdropped) AS has_org,
           EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'branch_id' AND NOT a.attisdropped) AS has_br
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p') AND NOT c.relispartition
  LOOP
    EXECUTE format('SELECT count(*) FROM %s', t.tbl) INTO v_n;
    IF t.relname = 'organizations' THEN
      EXECUTE format('SELECT count(*) FROM %s WHERE id <> $1', t.tbl) INTO v_changed USING v_org;
    ELSIF t.has_org THEN
      EXECUTE format('SELECT count(*) FROM %s WHERE org_id IS DISTINCT FROM $1', t.tbl) INTO v_changed USING v_org;
    ELSIF t.has_br THEN
      EXECUTE format('SELECT count(*) FROM %s WHERE branch_id IS NULL OR branch_id NOT IN (SELECT id FROM dt_branches)', t.tbl) INTO v_changed;
    ELSE v_changed := NULL; END IF;
    INSERT INTO dt_before VALUES (t.tbl, v_n, v_changed, CASE WHEN t.relname='organizations' THEN 'id' WHEN t.has_org THEN 'org_id' WHEN t.has_br THEN 'branch_id' END);
  END LOOP;

  -- Logins that belong to this tenant, and which of them also tie to another org (kept).
  SELECT array_agg(id) INTO v_users FROM public.users WHERE org_id = v_org;
  v_users := coalesce(v_users, '{}');
  SELECT coalesce(array_agg(u), '{}') INTO v_keep FROM unnest(v_users) u WHERE
       EXISTS (SELECT 1 FROM public.user_branches ub JOIN public.branches b ON b.id = ub.branch_id WHERE ub.user_id = u AND b.org_id <> v_org)
    OR EXISTS (SELECT 1 FROM public.customer_accounts ca WHERE ca.auth_user_id = u AND ca.org_id <> v_org)
    OR EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = u);
  SELECT coalesce(array_agg(u), '{}') INTO v_drop FROM unnest(v_users) u WHERE NOT (u = ANY (v_keep));
  RAISE NOTICE 'logins: % of this tenant -> delete %, keep % (tied to another org / platform admin)', cardinality(v_users), cardinality(v_drop), cardinality(v_keep);
  FOR r IN SELECT 'delete' AS act, '***@' || split_part(email, '@', 2) AS m FROM auth.users WHERE id = ANY (v_drop)
           UNION ALL SELECT 'KEEP', '***@' || split_part(email, '@', 2) FROM auth.users WHERE id = ANY (v_keep) ORDER BY 1, 2 LOOP
    RAISE NOTICE '   login % %', r.act, r.m;
  END LOOP;

  SELECT count(*) INTO v_n FROM public.user_branches ub JOIN public.users u ON u.id = ub.user_id WHERE ub.branch_id IN (SELECT id FROM dt_branches) AND u.org_id <> v_org;
  RAISE NOTICE 'logins of OTHER orgs linked to this tenant''s branches: % (kept; only the link row goes)', v_n;
  SELECT count(*) INTO v_n FROM storage.objects WHERE name LIKE v_org || '/%' OR name LIKE 'branding/' || v_org || '/%';
  RAISE NOTICE 'storage: % file(s) under this org id (NOT deleted here; remove via the Storage API)', v_n;

  -- Walk: closure of the tenant's rows. Depth = longest path from the org row, so deleting deepest first is safe.
  LOOP
    v_pass := v_pass + 1;
    DELETE FROM dt_m;
    INSERT INTO dt_m SELECT 'public.organizations'::regclass, ctid, 0 FROM public.organizations WHERE id = v_org;
    FOR t IN SELECT tbl, tenantcol FROM dt_before WHERE tenantcol IN ('org_id','branch_id') LOOP   -- seeds: also covers tables with no FK
      IF t.tenantcol = 'org_id' THEN
        EXECUTE format('INSERT INTO dt_m SELECT %L::regclass, ctid, 1 FROM %s WHERE org_id = $1 ON CONFLICT DO NOTHING', t.tbl, t.tbl) USING v_org;
      ELSE
        EXECUTE format('INSERT INTO dt_m SELECT %L::regclass, ctid, 1 FROM %s WHERE branch_id IN (SELECT id FROM dt_branches) ON CONFLICT DO NOTHING', t.tbl, t.tbl);
      END IF;
    END LOOP;
    v_n := 0;
    LOOP
      v_changed := 0; v_n := v_n + 1;
      IF v_n > 60 THEN RAISE EXCEPTION 'FK walk did not settle after 60 rounds (cycle?)'; END IF;
      FOR fk IN
        SELECT c.conrelid::regclass AS child, c.confrelid::regclass AS parent,
               (SELECT string_agg(format('ch.%I = p.%I', ca.attname, pa.attname), ' AND ' ORDER BY k.ord)
                  FROM unnest(c.conkey, c.confkey) WITH ORDINALITY k(ck, pk, ord)
                  JOIN pg_attribute ca ON ca.attrelid = c.conrelid AND ca.attnum = k.ck
                  JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = k.pk) AS cond
        FROM pg_constraint c
        WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace AND c.confdeltype IN ('a','r','c')
          AND c.confrelid IN (SELECT DISTINCT tbl FROM dt_m)
      LOOP
        EXECUTE format($q$INSERT INTO dt_m SELECT %L::regclass, ch.ctid, m.depth + 1
                 FROM %s ch JOIN %s p ON %s JOIN dt_m m ON m.tbl = %L::regclass AND m.row_id = p.ctid
                 ON CONFLICT (tbl, row_id) DO UPDATE SET depth = EXCLUDED.depth WHERE dt_m.depth < EXCLUDED.depth$q$,
                 fk.child, fk.child, fk.parent, fk.cond, fk.parent);
        GET DIAGNOSTICS v_deleted = ROW_COUNT; v_changed := v_changed + v_deleted;
      END LOOP;
      EXIT WHEN v_changed = 0;
    END LOOP;

    -- Guard 1 (first pass; later passes only hold rows made by triggers): every row must be this tenant's.
    FOR t IN SELECT d.tbl, d.tenantcol FROM dt_before d WHERE d.tenantcol IS NOT NULL AND d.tbl IN (SELECT tbl FROM dt_m) LOOP
      IF t.tenantcol = 'id' THEN CONTINUE; END IF;
      IF t.tenantcol = 'org_id' THEN
        v_where := 'x.org_id IS DISTINCT FROM $1';
      ELSE
        v_where := 'x.branch_id IS NULL OR x.branch_id NOT IN (SELECT id FROM dt_branches)';
      END IF;
      EXECUTE format('SELECT count(*) FROM %s x JOIN dt_m m ON m.tbl = %L::regclass AND m.row_id = x.ctid WHERE %s', t.tbl, t.tbl, v_where) INTO v_bad USING v_org;
      IF v_bad > 0 THEN RAISE EXCEPTION 'ABORT: % row(s) of % reached by the walk belong to ANOTHER org (a FK chain crosses tenants). Nothing deleted.', v_bad, t.tbl; END IF;
    END LOOP;

    IF v_pass = 1 THEN
      FOR t IN SELECT tbl, count(*) AS n, max(depth) AS d FROM dt_m GROUP BY tbl ORDER BY max(depth), tbl::text LOOP
        RAISE NOTICE '   rows to delete: % % (depth %)', rpad(t.tbl::text,40), t.n, t.d;
      END LOOP;
      -- Info: SET NULL / SET DEFAULT edges would silently modify rows outside the set.
      FOR fk IN SELECT c.conrelid::regclass AS child, c.confrelid::regclass AS parent,
               (SELECT string_agg(format('ch.%I = p.%I', ca.attname, pa.attname), ' AND ')
                  FROM unnest(c.conkey, c.confkey) k(ck, pk)
                  JOIN pg_attribute ca ON ca.attrelid = c.conrelid AND ca.attnum = k.ck
                  JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = k.pk) AS cond
               FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace AND c.confdeltype IN ('n','d')
                AND c.confrelid IN (SELECT DISTINCT tbl FROM dt_m) LOOP
        EXECUTE format($q$SELECT count(*) FROM %s ch JOIN %s p ON %s JOIN dt_m m ON m.tbl=%L::regclass AND m.row_id=p.ctid
                          WHERE NOT EXISTS (SELECT 1 FROM dt_m x WHERE x.tbl=%L::regclass AND x.row_id=ch.ctid)$q$,
                       fk.child, fk.parent, fk.cond, fk.parent, fk.child) INTO v_n;
        IF v_n > 0 THEN RAISE NOTICE '   WARNING: % row(s) of % outside the set would get a column set NULL (FK to %)', v_n, fk.child, fk.parent; END IF;
      END LOOP;
    END IF;

    -- Delete the deepest table, then walk again (delete triggers may have added rows, e.g. audit_logs).
    SELECT tbl INTO t FROM dt_m GROUP BY tbl ORDER BY max(depth) DESC, tbl::text LIMIT 1;
    EXIT WHEN t.tbl IS NULL;
    EXECUTE format('DELETE FROM %s x USING dt_m m WHERE m.tbl = %L::regclass AND m.row_id = x.ctid', t.tbl, t.tbl);
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    UPDATE dt_before SET deleted = deleted + v_deleted WHERE tbl = t.tbl;
    v_tot_del := v_tot_del + v_deleted;
    IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = v_org) THEN EXIT; END IF;
    IF v_pass > 400 THEN RAISE EXCEPTION 'too many delete passes'; END IF;
  END LOOP;

  -- Logins (after their public.users rows are gone). Only the ones with no other-org tie.
  DELETE FROM auth.users WHERE id = ANY (v_drop);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'auth.users deleted: %', v_n;

  -- Guard 2: every public table lost exactly what we deleted from it, nothing else (global tables untouched).
  FOR t IN SELECT * FROM dt_before LOOP
    EXECUTE format('SELECT count(*) FROM %s', t.tbl) INTO v_n;
    UPDATE dt_before SET after_total = v_n WHERE tbl = t.tbl;
    -- a table we deleted from may lose LESS than we deleted: delete triggers (audit_logs) add tenant rows that we then delete too
    IF t.total - v_n > t.deleted OR (t.deleted = 0 AND t.total <> v_n) THEN RAISE EXCEPTION 'ABORT: % changed by % but we deleted % rows. Rolled back.', t.tbl, t.total - v_n, t.deleted; END IF;
    IF t.total - v_n < t.deleted THEN RAISE NOTICE '   % rows of % were made by delete triggers during the run and removed again', t.deleted - (t.total - v_n), t.tbl; END IF;
    IF t.tenantcol IS NOT NULL THEN
      IF t.tenantcol = 'id' THEN EXECUTE format('SELECT count(*) FROM %s WHERE id <> $1', t.tbl) INTO v_changed USING v_org;
      ELSIF t.tenantcol = 'org_id' THEN EXECUTE format('SELECT count(*) FROM %s WHERE org_id IS DISTINCT FROM $1', t.tbl) INTO v_changed USING v_org;
      ELSE EXECUTE format('SELECT count(*) FROM %s WHERE branch_id IS NULL OR branch_id NOT IN (SELECT id FROM dt_branches)', t.tbl) INTO v_changed; END IF;
      IF v_changed <> t.other THEN RAISE EXCEPTION 'ABORT: other orgs'' rows in % went % -> %. Rolled back.', t.tbl, t.other, v_changed; END IF;
      -- tenant rows must be gone
      IF t.tenantcol = 'id' THEN EXECUTE format('SELECT count(*) FROM %s WHERE id = $1', t.tbl) INTO v_bad USING v_org;
      ELSIF t.tenantcol = 'org_id' THEN EXECUTE format('SELECT count(*) FROM %s WHERE org_id = $1', t.tbl) INTO v_bad USING v_org;
      ELSE EXECUTE format('SELECT count(*) FROM %s WHERE branch_id IN (SELECT id FROM dt_branches)', t.tbl) INTO v_bad; END IF;
      IF v_bad > 0 THEN RAISE EXCEPTION 'ABORT: % still has % row(s) of the tenant. Rolled back.', t.tbl, v_bad; END IF;
    END IF;
  END LOOP;
  SELECT count(*) INTO v_n FROM dt_before WHERE tenantcol IS NOT NULL;
  SELECT count(*) INTO v_bad FROM dt_before WHERE tenantcol IS NULL;
  RAISE NOTICE 'CHECKS OK: other orgs unchanged in % org_id/branch_id tables (per table before = after); % global/other tables lost only their own tenant rows; % rows deleted in % passes.', v_n, v_bad, v_tot_del, v_pass;
  FOR t IN SELECT tbl, total, deleted, after_total FROM dt_before WHERE deleted > 0 ORDER BY deleted DESC, tbl::text LOOP
    RAISE NOTICE '   % deleted %  (table rows % -> %)', rpad(t.tbl::text,40), t.deleted, t.total, t.after_total;
  END LOOP;
  RAISE NOTICE 'other orgs, every org_id/branch_id table: % tables, % unchanged = %',
    v_n, 'rows', (SELECT sum(other) FROM dt_before WHERE tenantcol IS NOT NULL);
  IF NOT v_apply THEN RAISE NOTICE 'DRY RUN: rolling back. Re-run with -v apply=1 to delete for real.'; END IF;
END
$dt$;

\if :apply
COMMIT;
\echo 'COMMITTED'
\else
ROLLBACK;
\echo 'ROLLED BACK (dry run)'
\endif
