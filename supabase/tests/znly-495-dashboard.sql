-- ZNLY-495 step 5: tests for migration 464 (get_dashboard_screen, _screen_need_kind, _dashboard_screen_need_row). Local DB only. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-495-dashboard.sql
-- The parity test "RPC needs == lib/dashboardNeeds.needsOf" (JS, per role, fixtures for every kind and boundary) is scripts/znly-495-dashboard-golden.mjs (npx vite-node ...).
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

UPDATE public.users SET calendar_visibility = 'own', can_view_prices = true,  can_view_customer_details = true  WHERE email = 'staff@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = true,  can_view_customer_details = false WHERE email = 'off@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = false, can_view_customer_details = true  WHERE email = 'restricted@smoke.test';
CREATE TEMP TABLE fx AS SELECT 'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, 'c9300f29-4e99-481e-8a67-897e4a463858'::uuid AS laz, '2026-12-05'::date AS today, '2026-12-05 12:00+05:45'::timestamptz AS now_ts;
GRANT SELECT ON fx TO authenticated;

-- fixtures (as the owner role, triggers off): one booking of every kind in the Smoke branch + 1,200 bookings that were never closed (more than the old 1,000-row cap)
SET LOCAL session_replication_role = replica;
CREATE TEMP TABLE tpl AS SELECT * FROM public.bookings WHERE branch_id = 'b0000000-0000-0000-0000-000000000001' AND status = 'Completed' LIMIT 1;
CREATE TEMP TABLE bulk AS SELECT t.*, g AS zz_g FROM tpl t, generate_series(1, 1200) g;
UPDATE bulk SET id = gen_random_uuid(), booking_number = 'BK-ZZ-NC-' || zz_g, status = 'Confirmed', date = '2026-11-20', start_time = '09:00', end_time = '10:00',
  start_datetime = ('2026-11-20 09:00'::timestamp AT TIME ZONE 'Asia/Kathmandu'), end_datetime = ('2026-11-20 10:00'::timestamp AT TIME ZONE 'Asia/Kathmandu'),
  therapist_id = NULL, room_id = NULL, created_at = '2026-11-19 10:00+05:45', is_locked = false, discount_status = 'none', payment_status = 'unpaid';
ALTER TABLE bulk DROP COLUMN zz_g;
INSERT INTO public.bookings SELECT * FROM bulk;
SET LOCAL session_replication_role = origin;

-- T495d-1 the scalar rule == the existing _dashboard_need_kind() (migration 368, untouched) on EVERY booking (read as the owner role: calling the definer function with an RLS row crashes the backend, see the migration header)
DO $$ DECLARE mism int; total int; f record; BEGIN
  SELECT * INTO f FROM fx;
  SELECT count(*), count(*) FILTER (WHERE a IS DISTINCT FROM b) INTO total, mism FROM (
    SELECT public._screen_need_kind(bk.status::text, bk.discount_status::text, bk.payment_status, bk.final_amount, (SELECT coalesce(sum(p.amount), 0) FROM public.payments p WHERE p.booking_id = bk.id),
             bk.date, bk.start_time, bk.end_time, bk.created_at, EXISTS (SELECT 1 FROM public.booking_therapists t WHERE t.booking_id = bk.id), f.now_ts, f.today) AS a,
           public._dashboard_need_kind(bk, f.now_ts, f.today) AS b
    FROM public.bookings bk WHERE bk.date <= f.today) x;
  PERFORM pg_temp.rec('T495d-1', '_screen_need_kind == _dashboard_need_kind on every booking up to today (' || total || ' bookings)', mism = 0 AND total > 1000, 'mismatches ' || mism);
END $$;

-- T495d-2 exact counts past the old 1,000-row cap (ZNLY-381): the 1,200 never-closed fixtures are all counted, per role that may see the screen
DO $$ DECLARE e text; bad text := ''; j jsonb; plain int; f uuid := (SELECT smoke FROM fx); BEGIN
  FOREACH e IN ARRAY ARRAY['admin@smoke.test', 'manager@smoke.test', 'viewer@smoke.test'] LOOP
    PERFORM pg_temp.as_user(e);
    j := public.get_dashboard_screen(ARRAY[f], (SELECT today FROM fx), 50, (SELECT now_ts FROM fx));
    SELECT count(*) INTO plain FROM public.bookings b WHERE b.branch_id = f AND b.date <= (SELECT today FROM fx) AND b.status IN ('Pending', 'Confirmed', 'In-Progress') AND ((b.date + b.end_time) AT TIME ZONE 'Asia/Kathmandu') <= (SELECT now_ts FROM fx)
      AND b.discount_status::text <> 'pending';
    IF (j->'needs'->'counts'->>'not_closed')::int < 1200 OR (j->'needs'->'counts'->>'not_closed')::int <> plain THEN bad := bad || e || ':' || (j->'needs'->'counts'->>'not_closed') || '/' || plain || ' '; END IF;
    IF (j->'needs'->>'total')::int <> (SELECT sum(v::int) FROM jsonb_each_text(j->'needs'->'counts') x(k, v)) THEN bad := bad || e || ':total '; END IF;
  END LOOP;
  PERFORM pg_temp.rec('T495d-2', 'not_closed count is exact beyond 1,000 (>= 1,200 fixtures) and == a plain COUNT, total == sum of the kinds, admin / manager / viewer', bad = '', 'bad: ' || bad);
END $$;

-- T495d-3 the lists are capped per kind (p_limit) but counts are not: owed rows <= limit; "N more" is counts - rows
DO $$ DECLARE j jsonb; f uuid := (SELECT smoke FROM fx); BEGIN
  PERFORM pg_temp.as_user('admin@smoke.test');
  j := public.get_dashboard_screen(ARRAY[f], (SELECT today FROM fx), 3, (SELECT now_ts FROM fx));
  PERFORM pg_temp.rec('T495d-3', 'p_limit caps each kind''s rows (owed rows <= 3 while the count is exact)',
    (SELECT count(*) FROM jsonb_array_elements(j->'needs'->'rows') r WHERE r->>'kind' = 'owed') <= 3 AND (j->'needs'->'counts'->>'owed')::int > 3,
    'owed rows ' || (SELECT count(*) FROM jsonb_array_elements(j->'needs'->'rows') r WHERE r->>'kind' = 'owed') || ' of ' || (j->'needs'->'counts'->>'owed'));
END $$;

-- T495d-4 restricted logins (own-only, no-details, no-prices, three SEPARATE logins) get {} needs: no row, no count
DO $$ DECLARE e text; bad text := ''; j jsonb; BEGIN
  FOREACH e IN ARRAY ARRAY['staff@smoke.test', 'off@smoke.test', 'restricted@smoke.test'] LOOP
    PERFORM pg_temp.as_user(e);
    j := public.get_dashboard_screen(ARRAY[(SELECT smoke FROM fx)], (SELECT today FROM fx), 50, (SELECT now_ts FROM fx));
    IF j->'needs' <> '{}'::jsonb THEN bad := bad || e || ' '; END IF;
  END LOOP;
  PERFORM pg_temp.rec('T495d-4', 'restricted logins (own-only, no-details, no-prices) get {} needs', bad = '', 'leaks: ' || bad);
END $$;

-- T495d-5 cross-org: a samis-qc admin asking for the Smoke branch gets no needs and no error; its own branch works
DO $$ DECLARE j jsonb; k jsonb; BEGIN
  PERFORM pg_temp.as_user('admin@samis.test');
  j := public.get_dashboard_screen(ARRAY[(SELECT smoke FROM fx)], (SELECT today FROM fx), 50, (SELECT now_ts FROM fx));
  k := public.get_dashboard_screen(ARRAY['352de17a-4a18-459d-8262-607426049f65'::uuid], (SELECT today FROM fx), 50, (SELECT now_ts FROM fx));
  PERFORM pg_temp.rec('T495d-5', 'cross-org: other org''s branch -> total 0, no rows, no discounts, hours only as far as the caller''s RLS reads the branch',
    (j->'needs'->>'total')::int = 0 AND jsonb_array_length(j->'needs'->'rows') = 0 AND jsonb_array_length(j->'needs'->'discounts') = 0
    AND j->'hours' = coalesce((SELECT jsonb_build_object('open_time', br.open_time, 'close_time', br.close_time) FROM public.branches br WHERE br.id = (SELECT smoke FROM fx)), 'null'::jsonb)   -- hours = what the caller's own RLS lets them read of that branch (prod: every active branch is readable, so not null there)
    AND (k->'needs'->>'total') IS NOT NULL, (j->'needs'->>'total') || ' / own ' || (k->'needs'->>'total'));
END $$;

-- T495d-6 hours + first booking date for one branch (null for several); nothing about waitlist or payments of other people
DO $$ DECLARE a jsonb; b jsonb; f uuid := (SELECT smoke FROM fx); BEGIN
  PERFORM pg_temp.as_user('admin@smoke.test');
  a := public.get_dashboard_screen(ARRAY[f], (SELECT today FROM fx));
  b := public.get_dashboard_screen(ARRAY[f, 'f495ef5b-b8a7-470c-b81a-e022c7b27ead'::uuid], (SELECT today FROM fx));
  PERFORM pg_temp.rec('T495d-6', 'one branch: hours + first_booking_date (= its earliest booking); several branches: both null',
    a->'hours'->>'open_time' IS NOT NULL AND (a->>'first_booking_date')::date = (SELECT min(date) FROM public.bookings WHERE branch_id = f) AND b->'hours' = 'null'::jsonb AND b->'first_booking_date' = 'null'::jsonb, a->>'first_booking_date');
END $$;

-- T495d-6b p_with_needs = false: hours + first booking date only, needs null (Front desk / My day)
DO $$ DECLARE a jsonb; BEGIN
  PERFORM pg_temp.as_user('admin@smoke.test');
  a := public.get_dashboard_screen(ARRAY[(SELECT smoke FROM fx)], (SELECT today FROM fx), 50, NULL, false);
  PERFORM pg_temp.rec('T495d-6b', 'p_with_needs false: needs null, hours and first_booking_date present', a->'needs' = 'null'::jsonb AND a->'hours'->>'open_time' IS NOT NULL AND a->>'first_booking_date' IS NOT NULL, '');
END $$;

-- T495d-7 definers untouched and the new functions are INVOKER: _dashboard_need_kind / get_dashboard stay SECURITY DEFINER; the three new functions are not
DO $$ BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.rec('T495d-7a', '_dashboard_need_kind and get_dashboard are still SECURITY DEFINER (migration 464 does not touch them)',
    (SELECT bool_and(p.prosecdef) FROM pg_proc p WHERE p.proname IN ('_dashboard_need_kind', 'get_dashboard') AND p.pronamespace = 'public'::regnamespace), '');
  PERFORM pg_temp.rec('T495d-7b', 'get_dashboard_screen / _screen_need_kind / _dashboard_screen_need_row are SECURITY INVOKER with search_path = public; the screen has plan_cache_mode = force_custom_plan',
    (SELECT count(*) = 3 AND bool_and(NOT p.prosecdef) AND bool_and(p.proconfig::text LIKE '%search_path=public%') FROM pg_proc p WHERE p.proname IN ('get_dashboard_screen', '_screen_need_kind', '_dashboard_screen_need_row') AND p.pronamespace = 'public'::regnamespace)
    AND (SELECT p.proconfig::text LIKE '%plan_cache_mode=force_custom_plan%' FROM pg_proc p WHERE p.proname = 'get_dashboard_screen' AND p.pronamespace = 'public'::regnamespace), '');
  PERFORM pg_temp.rec('T495d-7c', 'anon has no EXECUTE on the three new functions',
    NOT has_function_privilege('anon', 'public.get_dashboard_screen(uuid[],date,integer,timestamptz,boolean)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public._screen_need_kind(text,text,text,numeric,numeric,date,time,time,timestamptz,boolean,timestamptz,date)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public._dashboard_screen_need_row(uuid,text,bigint,integer,numeric,numeric,text,uuid)', 'EXECUTE'), '');
  PERFORM pg_temp.rec('T495d-7d', 'migration 464 is recorded', EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '464'), '');
END $$;

-- T495d-8 has_staff probe (per-booking subselect + coalesce) == the old EXISTS: same output for every branch set, as admin and manager.
-- The old function is rebuilt inside this rolled-back transaction from the installed one (probe line swapped back to EXISTS). Fixtures: 3 unassigned bookings today (future) + 3 with staff.
SET LOCAL session_replication_role = replica;
CREATE TEMP TABLE tpl2 AS SELECT * FROM public.bookings WHERE branch_id = 'b0000000-0000-0000-0000-000000000001' AND status = 'Completed' LIMIT 1;
CREATE TEMP TABLE hs AS SELECT t.*, g AS zz_g FROM tpl2 t, generate_series(1, 6) g;
UPDATE hs SET id = gen_random_uuid(), booking_number = 'BK-ZZ-HS-' || zz_g, status = (CASE WHEN zz_g % 2 = 0 THEN 'Pending' ELSE 'Confirmed' END)::booking_status, date = '2026-12-05', start_time = '15:00', end_time = '16:00',
  start_datetime = ('2026-12-05 15:00'::timestamp AT TIME ZONE 'Asia/Kathmandu'), end_datetime = ('2026-12-05 16:00'::timestamp AT TIME ZONE 'Asia/Kathmandu'),
  therapist_id = NULL, room_id = NULL, created_at = '2026-12-05 09:00+05:45', is_locked = false, discount_status = 'none', payment_status = 'unpaid';
ALTER TABLE hs DROP COLUMN zz_g;
INSERT INTO public.bookings SELECT * FROM hs;
INSERT INTO public.booking_therapists (booking_id, therapist_id) SELECT id, 'd0000000-0000-0000-0000-000000000002' FROM hs WHERE booking_number IN ('BK-ZZ-HS-1', 'BK-ZZ-HS-2', 'BK-ZZ-HS-3');
SET LOCAL session_replication_role = origin;
DO $$ DECLARE d text; BEGIN
  d := pg_get_functiondef('public.get_dashboard_screen(uuid[],date,integer,timestamptz,boolean)'::regprocedure);
  d := replace(d, 'public.get_dashboard_screen', 'public._zz_old_gds');
  d := replace(d, 'coalesce((SELECT true FROM booking_therapists bt WHERE bt.booking_id = b.id LIMIT 1), false) AS has_staff', 'EXISTS (SELECT 1 FROM booking_therapists bt WHERE bt.booking_id = b.id) AS has_staff');
  IF d NOT LIKE '%EXISTS (SELECT 1 FROM booking_therapists bt%' THEN RAISE EXCEPTION 'could not rebuild the old function'; END IF;
  EXECUTE d;
  EXECUTE 'GRANT EXECUTE ON FUNCTION public._zz_old_gds(uuid[],date,integer,timestamptz,boolean) TO authenticated';
END $$;
DO $$ DECLARE e text; s uuid[]; o jsonb; n jsonb; cmp int := 0; bad text := ''; unas int := 0; withstaff int; f uuid := (SELECT smoke FROM fx);
  all_ids uuid[];
BEGIN
  SELECT array_agg(id) INTO all_ids FROM public.branches WHERE org_id = (SELECT org_id FROM public.branches WHERE id = f);
  FOREACH e IN ARRAY ARRAY['admin@smoke.test', 'manager@smoke.test'] LOOP
    PERFORM pg_temp.as_user(e);
    FOR i IN 1..2 LOOP
      s := CASE i WHEN 1 THEN ARRAY[f] ELSE all_ids END;
      o := public._zz_old_gds(s, (SELECT today FROM fx), 200, (SELECT now_ts FROM fx));
      n := public.get_dashboard_screen(s, (SELECT today FROM fx), 200, (SELECT now_ts FROM fx));
      cmp := cmp + 1;
      -- rows / discounts / by_branch / waiting arrays have a defined order in the function; compare whole jsonb
      IF o IS DISTINCT FROM n THEN bad := bad || e || '/' || array_length(s, 1) || ' '; END IF;
      IF e = 'admin@smoke.test' AND s = ARRAY[f] THEN unas := (n->'needs'->'counts'->>'unassigned')::int; END IF;
    END LOOP;
  END LOOP;
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO withstaff FROM public.bookings b WHERE b.branch_id = f AND b.date <= (SELECT today FROM fx) AND b.status IN ('Pending', 'Confirmed') AND EXISTS (SELECT 1 FROM public.booking_therapists t WHERE t.booking_id = b.id);
  PERFORM pg_temp.rec('T495d-8', 'old (EXISTS) vs new (probe) get_dashboard_screen identical: single + all branches x admin + manager (' || cmp || ' comparisons); set has >=1 unassigned need and >=1 booking with staff',
    bad = '' AND cmp = 4 AND unas >= 1 AND withstaff >= 1, 'mismatches: ' || bad || ' unassigned=' || unas || ' with_staff=' || withstaff);
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
