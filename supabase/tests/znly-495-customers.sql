-- ZNLY-495 step 2: tests for migration 455 (_screen_restricted, service_eligibility_for_branch) and migration 460 (customer_directory_screen). Local DB only. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-495-customers.sql
-- Acts as the local QC logins (request.jwt.claims + SET LOCAL ROLE authenticated, so RLS applies). One line per case: T495c-n | what | PASS/FAIL | evidence.
-- Three SEPARATE restricted logins (each takes a different policy path), made by flipping ONE flag on a plain staff login inside the transaction:
--   own-only (calendar_visibility = 'own'), no-details (can_view_customer_details = false), no-prices (can_view_prices = false).
-- Golden test: customer_directory_screen == customer_directory_page + customer_directory_summary (+ the duplicates count) on the same arguments,
-- per role, on the big local tenant (samis-import-qc, ~1.6 k customers) and the small one (nuad-thai-spa).
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;
\ir shared/znly-495-data.sql

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.as_user(p_email text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM public.users WHERE email = p_email), 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END $$;
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN EXECUTE 'RESET ROLE'; INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

-- ---- fixtures: three restricted logins from plain Nuad staff (one flag each), the rest are the seeded logins -------------------------------------
-- staff@smoke.test (plain staff) -> own-only; off@smoke.test -> no-details; restricted@smoke.test -> no-prices only. (the seeded combined login is reshaped here.)
UPDATE public.users SET calendar_visibility = 'own', can_view_prices = true,  can_view_customer_details = true  WHERE email = 'staff@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = true,  can_view_customer_details = false WHERE email = 'off@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = false, can_view_customer_details = true  WHERE email = 'restricted@smoke.test';
-- a plain staff login in the other org (not restricted) for the unrestricted-staff case
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = true, can_view_customer_details = true WHERE email = 'nopin@samis.test';

-- T495c-1 the predicate: each restriction kind alone is restricted; admin / manager / plain staff are not
SELECT pg_temp.as_user('staff@smoke.test');      CREATE TEMP TABLE pr1 AS SELECT public._screen_restricted() AS v;
SELECT pg_temp.as_user('off@smoke.test');        CREATE TEMP TABLE pr2 AS SELECT public._screen_restricted() AS v;
SELECT pg_temp.as_user('restricted@smoke.test'); CREATE TEMP TABLE pr3 AS SELECT public._screen_restricted() AS v;
SELECT pg_temp.as_user('admin@smoke.test');      CREATE TEMP TABLE pr4 AS SELECT public._screen_restricted() AS v;
SELECT pg_temp.as_user('manager@smoke.test');    CREATE TEMP TABLE pr5 AS SELECT public._screen_restricted() AS v;
SELECT pg_temp.as_user('nopin@samis.test');      CREATE TEMP TABLE pr6 AS SELECT public._screen_restricted() AS v;
SELECT pg_temp.rec('T495c-1', '_screen_restricted: own-only, no-details, no-prices each true; admin, manager, plain staff false',
  (SELECT v FROM pr1) AND (SELECT v FROM pr2) AND (SELECT v FROM pr3) AND NOT (SELECT v FROM pr4) AND NOT (SELECT v FROM pr5) AND NOT (SELECT v FROM pr6),
  (SELECT string_agg(v::text, ',') FROM (SELECT v FROM pr1 UNION ALL SELECT v FROM pr2 UNION ALL SELECT v FROM pr3 UNION ALL SELECT v FROM pr4 UNION ALL SELECT v FROM pr5 UNION ALL SELECT v FROM pr6) x));

-- T495c-2 restricted backstop: each restricted login gets an EMPTY object (no rows, no summary, no count)
DO $$ DECLARE e text; j jsonb; bad text := ''; BEGIN
  FOREACH e IN ARRAY ARRAY['staff@smoke.test', 'off@smoke.test', 'restricted@smoke.test'] LOOP
    PERFORM pg_temp.as_user(e);
    j := public.customer_directory_screen();
    IF j <> '{}'::jsonb THEN bad := bad || e || ' '; END IF;
  END LOOP;
  PERFORM pg_temp.rec('T495c-2', 'restricted logins (own-only, no-details, no-prices, separately) get {} from customer_directory_screen', bad = '', 'leaks: ' || bad);
END $$;

-- T495c-3 golden: screen == page + summary, on varied arguments, per role, on both tenants
CREATE TEMP TABLE args (n int, js jsonb);
INSERT INTO args VALUES
 (1, '{}'),
 (2, '{"p_tab":"owes"}'),
 (3, '{"p_tab":"upcoming","p_sort":"last","p_dir":"desc"}'),
 (4, '{"p_search":"a","p_sort":"name","p_limit":10,"p_offset":10}'),
 (5, '{"p_segment":"regular","p_sort":"spent"}'),
 (6, '{"p_tab":"vip","p_no_member":true,"p_limit":50}'),
 (7, '{"p_last":"90","p_sort":"visits","p_dir":"asc","p_limit":5,"p_offset":3}'),
 (8, '{"p_with_members":false,"p_limit":100}');
CREATE FUNCTION pg_temp.golden(p_email text, p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; aj jsonb; scr jsonb; pg jsonb; sm jsonb; bad text := ''; ok_n int := 0; nrows int := 0;
BEGIN
  FOR r IN SELECT n, js FROM args ORDER BY n LOOP
    PERFORM pg_temp.as_user(p_email);
    aj := r.js;
    scr := public.customer_directory_screen(
      p_search => aj->>'p_search', p_tab => coalesce(aj->>'p_tab', 'all'), p_segment => aj->>'p_segment', p_no_member => coalesce((aj->>'p_no_member')::boolean, false),
      p_last => aj->>'p_last', p_sort => coalesce(aj->>'p_sort', 'next'), p_dir => aj->>'p_dir', p_limit => coalesce((aj->>'p_limit')::int, 25), p_offset => coalesce((aj->>'p_offset')::int, 0),
      p_with_members => coalesce((aj->>'p_with_members')::boolean, true), p_today => '2026-12-05', p_now_hm => '12:00');
    pg := public.customer_directory_page(
      p_search => aj->>'p_search', p_tab => coalesce(aj->>'p_tab', 'all'), p_segment => aj->>'p_segment', p_no_member => coalesce((aj->>'p_no_member')::boolean, false),
      p_last => aj->>'p_last', p_sort => coalesce(aj->>'p_sort', 'next'), p_dir => aj->>'p_dir', p_limit => coalesce((aj->>'p_limit')::int, 25), p_offset => coalesce((aj->>'p_offset')::int, 0),
      p_with_members => coalesce((aj->>'p_with_members')::boolean, true), p_today => '2026-12-05', p_now_hm => '12:00');
    sm := public.customer_directory_summary(p_today => '2026-12-05', p_now_hm => '12:00', p_with_members => coalesce((aj->>'p_with_members')::boolean, true));
    nrows := nrows + jsonb_array_length(pg->'rows');
    IF scr->'rows' = pg->'rows' AND scr->'total' = pg->'total' AND scr->'today' = pg->'today' AND scr->'nowHM' = pg->'nowHM' AND scr->'summary' = sm THEN ok_n := ok_n + 1;
    ELSE bad := bad || r.n || ' '; END IF;
  END LOOP;
  PERFORM pg_temp.rec('T495c-3 ' || p_label, 'golden: screen rows/total/summary == page + summary, 8 argument sets (' || nrows || ' rows compared)', bad = '' AND nrows > 0, 'mismatch in sets: ' || bad || '/ rows ' || nrows);
END $$;
SELECT pg_temp.golden('admin@smoke.test',          'admin nuad');
SELECT pg_temp.golden('manager@smoke.test',        'manager nuad');
SELECT pg_temp.golden('viewer@smoke.test',         'admin_viewer nuad');
SELECT pg_temp.golden('admin@samis-import-qc.test','admin big tenant');
SELECT pg_temp.golden('nopin@samis.test',          'plain staff samis');

-- T495c-4 duplicates count (migration 461: no longer in the screen RPC; the page asks customer_duplicate_candidates itself, manager / admin only):
-- the screen carries no duplicatesCount; admin sees every candidate pair, manager the pairs touching their own branch (the client rule), staff / admin_viewer are refused by the RPC.
-- (fixture: two customers sharing a phone written two ways in the manager's branch, rolled back)
DO $$ DECLARE br uuid; ob uuid; org uuid; c1 uuid := gen_random_uuid(); c2 uuid := gen_random_uuid(); adm int; mgr int; stf text; viewer text; scr jsonb; mgr_all int; BEGIN
  EXECUTE 'RESET ROLE';
  SELECT u.branch_id, b.org_id INTO br, org FROM public.users u JOIN public.branches b ON b.id = u.branch_id WHERE u.email = 'manager@smoke.test';
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.customers (id, org_id, branch_id, full_name, phone) VALUES
    (c1, org, br, 'Zz Dup One', '9800099991'), (c2, org, br, 'Zz Dup Two', '+9779800099991');
  -- a second pair on ANOTHER branch of the same org: the manager must not count it, the admin must
  SELECT b.id INTO ob FROM public.branches b WHERE b.org_id = org AND b.id <> br ORDER BY b.id LIMIT 1;
  IF ob IS NOT NULL THEN INSERT INTO public.customers (id, org_id, branch_id, full_name, phone) VALUES (gen_random_uuid(), org, ob, 'Zz Far One', '9800088881'), (gen_random_uuid(), org, ob, 'Zz Far Two', '+9779800088881'); END IF;
  SET LOCAL session_replication_role = origin;
  PERFORM pg_temp.as_user('admin@smoke.test');
  scr := public.customer_directory_screen(p_today => '2026-12-05', p_now_hm => '12:00');
  adm := (SELECT count(*) FROM public.customer_duplicate_candidates(public.get_user_org_id()));
  PERFORM pg_temp.as_user('manager@smoke.test');
  mgr_all := (SELECT count(*) FROM public.customer_duplicate_candidates(public.get_user_org_id()));
  mgr := (SELECT count(*) FROM public.customer_duplicate_candidates(public.get_user_org_id()) c WHERE c.branch_id_a = public.get_user_branch_id() OR c.branch_id_b = public.get_user_branch_id());
  PERFORM pg_temp.as_user('nopin@samis.test');
  BEGIN PERFORM count(*) FROM public.customer_duplicate_candidates(public.get_user_org_id()); stf := 'allowed'; EXCEPTION WHEN OTHERS THEN stf := 'refused'; END;
  PERFORM pg_temp.as_user('viewer@smoke.test');
  BEGIN PERFORM count(*) FROM public.customer_duplicate_candidates(public.get_user_org_id()); viewer := 'allowed'; EXCEPTION WHEN OTHERS THEN viewer := 'refused'; END;
  PERFORM pg_temp.rec('T495c-4', 'duplicates: screen has no duplicatesCount; admin counts the fixture pair, manager counts own-branch pairs (>=1), staff and admin_viewer are refused by the RPC',
    NOT (scr ? 'duplicatesCount') AND adm >= 1 AND mgr >= 1 AND (ob IS NULL OR (mgr < mgr_all AND adm = mgr_all)) AND stf = 'refused' AND viewer = 'refused',
    'admin ' || adm || ' manager ' || mgr || '/' || mgr_all || ' staff ' || stf || ' viewer ' || viewer);
END $$;

-- T495c-4b nobody drops out of the Team member options: a therapist that is deleted (simulated with triggers off) still appears, as 'Former team member'
DO $$ DECLARE tid uuid; s jsonb; BEGIN
  EXECUTE 'RESET ROLE';
  SELECT (x->>'id')::uuid INTO tid FROM jsonb_array_elements((SELECT public.customer_directory_summary()->'therapists')) x LIMIT 1;
  PERFORM pg_temp.as_user('admin@smoke.test');
  SELECT (SELECT jsonb_agg(x) FROM jsonb_array_elements(public.customer_directory_screen(p_today => '2026-12-05', p_now_hm => '12:00')->'summary'->'therapists') x) INTO s;
  EXECUTE 'RESET ROLE';
  SELECT (x->>'id')::uuid INTO tid FROM jsonb_array_elements(s) x LIMIT 1;
  SET LOCAL session_replication_role = replica;
  DELETE FROM public.therapists WHERE id = tid;
  SET LOCAL session_replication_role = origin;
  PERFORM pg_temp.as_user('admin@smoke.test');
  s := public.customer_directory_screen(p_today => '2026-12-05', p_now_hm => '12:00')->'summary'->'therapists';
  PERFORM pg_temp.rec('T495c-4b', 'a deleted therapist still appears in the Team member options as Former team member',
    tid IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(s) x WHERE (x->>'id')::uuid = tid AND x->>'name' = 'Former team member'), 'id ' || coalesce(tid::text, 'none'));
END $$;

-- T495c-5 cross-org: a samis-qc admin sees only samis-qc customers: no Nuad id in rows (any page) and totals match their own org's COUNT
DO $$ DECLARE j jsonb; own int; nuad_ids uuid[]; leak int; BEGIN
  EXECUTE 'RESET ROLE';
  SELECT array_agg(c.id) INTO nuad_ids FROM public.customers c JOIN public.organizations o ON o.id = c.org_id WHERE o.slug = 'nuad-thai-spa';
  PERFORM pg_temp.as_user('admin@samis.test');
  j := public.customer_directory_screen(p_limit => 500, p_today => '2026-12-05', p_now_hm => '12:00');
  SELECT count(*) INTO own FROM public.customers;  -- RLS: the caller's own org only
  SELECT count(*) INTO leak FROM jsonb_array_elements(j->'rows') x WHERE (x->>'id')::uuid = ANY (nuad_ids);
  PERFORM pg_temp.rec('T495c-5', 'cross-org: samis-qc admin gets only its own customers (total == own COUNT, no Nuad row)',
    (j->>'total')::int = own AND leak = 0 AND (j->'summary'->'tabs'->>'all')::int = own, 'total ' || (j->>'total') || ' own ' || own || ' leaked ' || leak);
END $$;

-- T495c-6 summary tab "all" == plain COUNT of the org's customers, per unrestricted role (admin, manager)
DO $$ DECLARE e text; bad text := ''; n int; j jsonb; BEGIN
  FOREACH e IN ARRAY ARRAY['admin@smoke.test', 'manager@smoke.test', 'admin@samis-import-qc.test'] LOOP
    PERFORM pg_temp.as_user(e);
    j := public.customer_directory_screen(p_today => '2026-12-05', p_now_hm => '12:00');
    SELECT count(*) INTO n FROM public.customers;
    IF (j->'summary'->'tabs'->>'all')::int <> n OR (j->>'total')::int <> n THEN bad := bad || e || ' '; END IF;
  END LOOP;
  PERFORM pg_temp.rec('T495c-6', 'tab all and total == plain COUNT(*) of customers, admin / manager / big tenant', bad = '', 'bad: ' || bad);
END $$;

-- T495c-7 service_eligibility_for_branch == the old client rule (staff of the branch + home branches of live transfers-in), per role, incl. a branch that is not theirs
CREATE FUNCTION pg_temp.old_elig(p_branch uuid) RETURNS jsonb LANGUAGE sql AS $$
  WITH homes AS (
    SELECT p_branch AS id
    UNION SELECT t.branch_id FROM public.staff_transfers st JOIN public.therapists t ON t.id = st.therapist_id
          WHERE st.to_branch_id = p_branch AND st.reverted = false AND (st.revert_at IS NULL OR st.revert_at >= ((now() AT TIME ZONE 'Asia/Kathmandu')::date)::timestamptz)
  ) SELECT coalesce(jsonb_object_agg(s, to_jsonb(ids)), '{}'::jsonb) FROM (
    SELECT st.service_id AS s, array_agg(st.therapist_id ORDER BY st.therapist_id) AS ids FROM public.service_therapists st
    WHERE st.therapist_id IN (SELECT t.id FROM public.therapists t WHERE t.branch_id IN (SELECT id FROM homes)) GROUP BY 1) x $$;
DO $$ DECLARE e text; b uuid; bad text := ''; got jsonb; want jsonb; nkeys int := 0; BEGIN
  FOREACH e IN ARRAY ARRAY['admin@samis-import-qc.test', 'manager@smoke.test', 'staff@smoke.test', 'off@smoke.test'] LOOP
    PERFORM pg_temp.as_user(e);
    FOR b IN SELECT id FROM public.branches ORDER BY id LOOP
      got := public.service_eligibility_for_branch(b);
      want := pg_temp.old_elig(b);
      nkeys := nkeys + (SELECT count(*) FROM jsonb_object_keys(got));
      IF got <> want THEN bad := bad || e || ':' || b || ' '; END IF;
    END LOOP;
  END LOOP;
  PERFORM pg_temp.rec('T495c-7', 'service_eligibility_for_branch == the branch rule, for every branch each role can read (' || nkeys || ' service keys compared)', bad = '' AND nkeys > 0, 'bad: ' || bad);
END $$;
-- a branch of the other org and a null branch give an empty object, never an error
DO $$ DECLARE other uuid; a jsonb; b jsonb; BEGIN
  EXECUTE 'RESET ROLE';
  SELECT br.id INTO other FROM public.branches br JOIN public.organizations o ON o.id = br.org_id WHERE o.slug = 'nuad-thai-spa' ORDER BY br.id LIMIT 1;
  PERFORM pg_temp.as_user('admin@samis-import-qc.test');
  a := public.service_eligibility_for_branch(other); b := public.service_eligibility_for_branch(NULL);
  PERFORM pg_temp.rec('T495c-8', 'service_eligibility_for_branch: another org''s branch and NULL return {} (no error, no rows)', a = '{}'::jsonb AND b = '{}'::jsonb, a::text || ' / ' || b::text);
END $$;

-- T495c-9 anon cannot call either function; both are INVOKER with a pinned search_path; both migrations are recorded
DO $$ DECLARE a1 boolean; a2 boolean; BEGIN
  EXECUTE 'RESET ROLE';
  a1 := has_function_privilege('anon', 'public.customer_directory_screen(date,text,text,text,text,boolean,uuid,text,text,text,text,integer,integer,uuid,boolean)', 'EXECUTE');
  a2 := has_function_privilege('anon', 'public.service_eligibility_for_branch(uuid)', 'EXECUTE');
  PERFORM pg_temp.rec('T495c-9a', 'anon has no EXECUTE on customer_directory_screen / service_eligibility_for_branch', NOT a1 AND NOT a2, a1::text || ' / ' || a2::text);
  PERFORM pg_temp.rec('T495c-9b', 'all three functions are SECURITY INVOKER with search_path = public',
    (SELECT count(*) = 3 AND bool_and(NOT p.prosecdef) AND bool_and(p.proconfig::text LIKE '%search_path=public%') FROM pg_proc p
       WHERE p.proname IN ('customer_directory_screen', 'service_eligibility_for_branch', '_screen_restricted') AND p.pronamespace = 'public'::regnamespace), '');
  PERFORM pg_temp.rec('T495c-9c', 'migrations 455, 460 and 461 are recorded in schema_migrations', (SELECT count(*) = 3 FROM public.schema_migrations WHERE version IN ('455', '460', '461')), '');
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
