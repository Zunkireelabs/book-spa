-- ZNLY-598: tests for migration 485 (voucher_customer_matches: get_user_org_id / get_user_role run once, not per row). Local / CI DB. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-598.sql      (last line: FAILS: 0)
-- Golden: the new function returns EXACTLY the rows of the old one (migration 344's body, swapped back in at the end of this transaction) for
-- 5 logins (Nuad admin / manager / admin_viewer / restricted staff, Sami's admin), with index scans and with a forced seq scan (the prod plan).
-- The fixture adds the cases the rule must get right: duplicate phones (+977 and without), null and short phones, an already-linked voucher,
-- a phone that matches only another org's customer, and a phone written with spaces / dashes.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

-- seed-independent (CI = prod baseline + fixtures/qc-tenants.sql, local = QC DB): the other org = the org of an admin outside Nuad whose org has a
-- branch (local: Sami's QC admin, CI: samis-import-qc); a Nuad voucher type is made if none exists.
INSERT INTO public.voucher_types (org_id, name, code_prefix) SELECT '00000000-0000-0000-0000-000000000001', 'Zz598 type', 'ZZ598'
  WHERE NOT EXISTS (SELECT 1 FROM public.voucher_types WHERE org_id = '00000000-0000-0000-0000-000000000001');
CREATE TEMP TABLE fx AS SELECT '00000000-0000-0000-0000-000000000001'::uuid AS org, 'b0000000-0000-0000-0000-000000000001'::uuid AS br, o.org2, o.admin2,
  (SELECT id FROM public.voucher_types WHERE org_id = '00000000-0000-0000-0000-000000000001' LIMIT 1) AS vt
  FROM (SELECT u.org_id AS org2, u.id AS admin2 FROM public.users u
         WHERE u.role = 'admin' AND u.org_id <> '00000000-0000-0000-0000-000000000001' AND EXISTS (SELECT 1 FROM public.branches b WHERE b.org_id = u.org_id)
         ORDER BY u.id <> '6976ae32-0511-4428-a72b-c5293d9c2cf1' LIMIT 1) o;

SET LOCAL session_replication_role = replica;   -- fixtures only
INSERT INTO public.customers (org_id, branch_id, full_name, phone)
  SELECT fx.org, fx.br, x.n, x.p FROM fx, (VALUES ('Zz598 Dup A', '+977 9711111111'), ('Zz598 Dup B', '9711111111'), ('Zz598 Uniq', '9722222222'),
                                                  ('Zz598 Short', '12345'), ('Zz598 Null', NULL)) x(n, p);
INSERT INTO public.customers (org_id, branch_id, full_name, phone)   -- another org: must never match a Nuad voucher
  SELECT fx.org2, (SELECT id FROM public.branches WHERE org_id = fx.org2 LIMIT 1), 'Zz598 Other org', '9733333333' FROM fx;
INSERT INTO public.customers (org_id, branch_id, full_name, phone)   -- bulk: unique, null, short and duplicate phones
  SELECT fx.org, fx.br, 'Zz598 C' || i, CASE WHEN i % 50 = 0 THEN NULL WHEN i % 97 = 0 THEN '5' || lpad(i::text, 5, '0') ELSE '+977 97' || lpad(i::text, 8, '0') END
  FROM fx, generate_series(1, 3000) i;
INSERT INTO public.customers (org_id, branch_id, full_name, phone)
  SELECT fx.org, fx.br, 'Zz598 D' || i, '97' || lpad(i::text, 8, '0') FROM fx, generate_series(113, 3000, 113) i WHERE i % 50 <> 0 AND i % 97 <> 0;
CREATE FUNCTION pg_temp.vch(p_code text, p_info text, p_linked boolean) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.vouchers (org_id, branch_id, voucher_type_id, voucher_code, issued_date, expiry_date, guest_name, guest_info, actual_price, total_amount_issued, customer_id)
  SELECT fx.org, fx.br, fx.vt, p_code, current_date, current_date + 90, 'Zz598 Guest', p_info, 1000, 1000,
         CASE WHEN p_linked THEN (SELECT id FROM public.customers WHERE org_id = fx.org AND full_name = 'Zz598 Uniq') END FROM fx $$;
SELECT pg_temp.vch('ZZ598-UNIQ', '9722222222', false), pg_temp.vch('ZZ598-FMT', 'Ph: 0097 972-222-2222', false), pg_temp.vch('ZZ598-DUP', '9711111111', false),
       pg_temp.vch('ZZ598-NULL', NULL, false), pg_temp.vch('ZZ598-SHORT', '12345', false), pg_temp.vch('ZZ598-LINKED', '9722222222', true),
       pg_temp.vch('ZZ598-OTHER', '9733333333', false);
SELECT count(pg_temp.vch('ZZ598-B' || i, CASE WHEN i % 40 = 0 THEN NULL WHEN i % 41 = 0 THEN '5' || lpad(i::text, 5, '0') ELSE '97' || lpad((i * 7 % 3000)::text, 8, '0') END, i % 9 = 0))
  FROM generate_series(1, 400) i;
SET LOCAL session_replication_role = origin;
ANALYZE public.customers; ANALYZE public.vouchers;

-- each login by role (preferring the local QC ids), so the same test runs on the CI fixture logins
CREATE FUNCTION pg_temp.login(p_role text, p_prefer uuid, p_vis text DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM public.users WHERE org_id = '00000000-0000-0000-0000-000000000001' AND role::text = p_role AND (p_vis IS NULL OR calendar_visibility = p_vis)
   ORDER BY id <> p_prefer LIMIT 1 $$;
CREATE TEMP TABLE logins AS SELECT * FROM (VALUES ('nuad admin', pg_temp.login('admin', 'e0000000-0000-0000-0000-000000000001')),
  ('nuad manager', pg_temp.login('manager', 'e0000000-0000-0000-0000-000000000002')),
  ('nuad admin_viewer', pg_temp.login('admin_viewer', 'e83b61fd-ed63-44c8-b249-e559943998bb')),
  ('nuad restricted staff', pg_temp.login('staff', '0cd6e34d-2e77-4eeb-8579-8456dc124741', 'own')),
  ('samis admin', (SELECT admin2 FROM fx))) l(who, uid);
SELECT pg_temp.rec('T598-0', 'fixture: other org with a branch, voucher type and all 5 logins found',
  (SELECT org2 IS NOT NULL AND vt IS NOT NULL FROM fx) AND NOT EXISTS (SELECT 1 FROM logins WHERE uid IS NULL),
  (SELECT string_agg(who || '=' || COALESCE(uid::text, 'none'), ' ') FROM logins));
CREATE TEMP TABLE snap (tag text, plan text, who text, voucher_id uuid, customer_id uuid, customer_name text);
GRANT ALL ON snap, logins TO authenticated;
CREATE FUNCTION pg_temp.snap(p_tag text) RETURNS void LANGUAGE plpgsql AS $$ DECLARE l record; p text; BEGIN
  FOREACH p IN ARRAY ARRAY['index', 'seq'] LOOP
    PERFORM set_config('enable_indexscan', CASE p WHEN 'seq' THEN 'off' ELSE 'on' END, true);
    PERFORM set_config('enable_bitmapscan', CASE p WHEN 'seq' THEN 'off' ELSE 'on' END, true);
    FOR l IN SELECT * FROM logins LOOP
      PERFORM set_config('request.jwt.claims', json_build_object('sub', l.uid, 'role', 'authenticated')::text, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      INSERT INTO snap SELECT p_tag, p, l.who, m.* FROM public.voucher_customer_matches() m;
      EXECUTE 'RESET ROLE';
    END LOOP;
  END LOOP;
  PERFORM set_config('enable_indexscan', 'on', true); PERFORM set_config('enable_bitmapscan', 'on', true); END $$;

-- zero unmatched vouchers (every Nuad voucher linked): the new body returns no rows for Nuad's logins; then restore
CREATE TEMP TABLE vbak AS SELECT id, customer_id FROM public.vouchers WHERE org_id = (SELECT org FROM fx);
SET LOCAL session_replication_role = replica;
UPDATE public.vouchers SET customer_id = (SELECT id FROM public.customers WHERE org_id = (SELECT org FROM fx) LIMIT 1) WHERE org_id = (SELECT org FROM fx) AND customer_id IS NULL;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.snap('zero');
SET LOCAL session_replication_role = replica;
UPDATE public.vouchers v SET customer_id = b.customer_id FROM vbak b WHERE b.id = v.id;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.snap('new');   -- migration 485 (live)
CREATE OR REPLACE FUNCTION public.voucher_customer_matches()   -- migration 480's body, verbatim
RETURNS TABLE (voucher_id uuid, customer_id uuid, customer_name text) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH c AS (
    SELECT id, full_name, right(regexp_replace(phone, '\D', '', 'g'), 10) AS d
      FROM public.customers
     WHERE org_id = (SELECT get_user_org_id()) AND length(regexp_replace(COALESCE(phone, ''), '\D', '', 'g')) >= 10
  ), uniq AS (
    SELECT d, min(id::text)::uuid AS id, min(full_name) AS full_name FROM c GROUP BY d HAVING count(*) = 1
  )
  SELECT v.id, u.id, u.full_name
    FROM public.vouchers v
    JOIN uniq u ON u.d = right(regexp_replace(v.guest_info, '\D', '', 'g'), 10)
   WHERE v.org_id = (SELECT get_user_org_id())
     AND v.customer_id IS NULL
     AND length(regexp_replace(COALESCE(v.guest_info, ''), '\D', '', 'g')) >= 10
     AND (SELECT get_user_role()) IN ('manager', 'admin', 'admin_viewer');
$$;
SELECT pg_temp.snap('old');

CREATE TEMP VIEW s AS SELECT s.*, v.voucher_code FROM snap s LEFT JOIN public.vouchers v ON v.id = s.voucher_id;
DO $$ DECLARE a bigint; b bigint; BEGIN
  SELECT count(*) INTO a FROM (SELECT plan, who, voucher_id, customer_id, customer_name FROM snap WHERE tag = 'old' EXCEPT ALL
                               SELECT plan, who, voucher_id, customer_id, customer_name FROM snap WHERE tag = 'new') x;
  SELECT count(*) INTO b FROM (SELECT plan, who, voucher_id, customer_id, customer_name FROM snap WHERE tag = 'new' EXCEPT ALL
                               SELECT plan, who, voucher_id, customer_id, customer_name FROM snap WHERE tag = 'old') x;
  PERFORM pg_temp.rec('T598-1', 'new = old, every row: 5 logins x index / seq-scan plan', a = 0 AND b = 0,
    format('rows=%s only_old=%s only_new=%s', (SELECT count(*) FROM snap WHERE tag = 'old'), a, b));
END $$;
SELECT pg_temp.rec('T598-2', 'unique phone matches, also when written with +977 / spaces / dashes',
  (SELECT count(*) FROM s WHERE tag = 'new' AND who = 'nuad admin' AND voucher_code IN ('ZZ598-UNIQ', 'ZZ598-FMT') AND customer_name = 'Zz598 Uniq') = 4, NULL);
SELECT pg_temp.rec('T598-3', 'no match: duplicate phone, null phone, short phone, linked voucher, other org''s customer',
  NOT EXISTS (SELECT 1 FROM s WHERE voucher_code IN ('ZZ598-DUP', 'ZZ598-NULL', 'ZZ598-SHORT', 'ZZ598-LINKED', 'ZZ598-OTHER')), NULL);
SELECT pg_temp.rec('T598-4', 'restricted staff and another org''s admin see none of Nuad''s matches',
  NOT EXISTS (SELECT 1 FROM s WHERE who IN ('nuad restricted staff', 'samis admin') AND voucher_code LIKE 'ZZ598-%'), NULL);
SELECT pg_temp.rec('T598-5', 'org with 0 unmatched vouchers: no rows for any login',
  NOT EXISTS (SELECT 1 FROM snap WHERE tag = 'zero' AND who <> 'samis admin') AND (SELECT count(*) FROM snap WHERE tag = 'zero') = 0, NULL);
SELECT pg_temp.rec('T598-9', 'the golden cases are not empty (bulk matches for admin, manager, admin_viewer)',
  (SELECT count(DISTINCT who) FROM s WHERE tag = 'old' AND voucher_code LIKE 'ZZ598-B%') = 3,
  (SELECT string_agg(who || '=' || c, ' ') FROM (SELECT who, count(*) c FROM s WHERE tag = 'old' AND plan = 'seq' GROUP BY who) x));

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
