-- ZNLY-549: tests for migration 474 (set-based "any professional" starts in public_check_branch_bookings_range). Local / CI DB. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-549.sql
-- Golden: the new reader returns EXACTLY the rows of the old one (migration 472's body, loaded as pg_temp.znly549_old_range) for 7 / 31 / 90 days,
-- 30 / 60 / 90 min, an open service and an allow-listed one, on a 41-staff branch with mixed hours, breaks, days off, bookings and hidden staff.
-- Then every other branch in the database (enforcement switched on here) for 31 days.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;
\ir old-bodies/znly-549-old-range.sql

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

CREATE TEMP TABLE fx AS SELECT 'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, '00000000-0000-0000-0000-000000000001'::uuid AS org,
  gen_random_uuid() AS svc_open, gen_random_uuid() AS svc_list, '2027-01-04'::date AS d0;

UPDATE public.organizations SET enforce_staff_availability = true;   -- every org, so the all-branches pass below exercises the block too
SET LOCAL session_replication_role = replica;                         -- fixtures only: no booking guards / stamp triggers
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr) SELECT svc_open, org, 'Zz 549 open', 60, 1000 FROM fx
  UNION ALL SELECT svc_list, org, 'Zz 549 listed', 60, 1000 FROM fx;
-- 32 more staff (Smoke has 9): 41 at the branch, mixed genders, some hidden online, some support staff
CREATE TEMP TABLE ths AS SELECT gen_random_uuid() AS id, i FROM generate_series(1, 32) i;
INSERT INTO public.therapists (id, org_id, branch_id, name, gender, is_active, is_service_staff, show_online)
  SELECT ths.id, fx.org, fx.smoke, 'Zz 549 Staff ' || i, CASE WHEN i % 2 = 0 THEN 'Female' ELSE 'Male' END, true, i % 11 <> 0, i % 9 <> 0 FROM ths, fx;
-- mixed hours: starts 08:00-11:00, ends 15:00-21:00, a day off every 5th (staff, weekday) pair, a lunch break for every 3rd
CREATE TEMP TABLE wh AS
  SELECT gen_random_uuid() AS id, ths.id AS tid, ths.i, dow
  FROM ths CROSS JOIN generate_series(0, 6) dow;
INSERT INTO public.therapist_working_hours (id, therapist_id, branch_id, day_of_week, start_time, end_time, is_day_off)
  SELECT wh.id, wh.tid, fx.smoke, wh.dow, make_time(8 + wh.i % 4, 0, 0), make_time(15 + wh.i % 7, 0, 0), (wh.i + wh.dow) % 5 = 0 FROM wh, fx;
INSERT INTO public.therapist_working_hours_breaks (id, working_hours_id, name, start_time, end_time, sort_order, created_at)
  SELECT gen_random_uuid(), wh.id, 'Lunch', make_time(12 + wh.i % 2, 0, 0), make_time(12 + wh.i % 2, 45, 0), 0, now() FROM wh WHERE wh.i % 3 = 0;
-- the listed service: only 3 of the new staff may do it
INSERT INTO public.service_therapists (service_id, therapist_id) SELECT fx.svc_list, ths.id FROM ths, fx WHERE ths.i IN (2, 5, 7, 9);   -- 9 is hidden online
-- bookings: most staff busy at some point on the first 10 days, some long, so whole starts close
INSERT INTO public.bookings (id, branch_id, service_id, therapist_id, customer_name, booking_number, date, start_time, end_time, start_datetime, end_datetime,
                             status, payment_status, base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot)
SELECT gen_random_uuid(), fx.smoke, fx.svc_open, ths.id, 'Zz 549 Guest', 'BK-ZZ-549-' || ths.i || '-' || k, fx.d0 + k, b.t, b.t + make_interval(mins => b.len),
       ((fx.d0 + k)::timestamp + b.t) AT TIME ZONE 'Asia/Kathmandu', ((fx.d0 + k)::timestamp + b.t + make_interval(mins => b.len)) AT TIME ZONE 'Asia/Kathmandu',
       (CASE WHEN (ths.i + k) % 7 = 0 THEN 'Cancelled' ELSE 'Confirmed' END)::booking_status, 'unpaid', 1000, 0, 1000, 'Zz 549 open', b.len, 1000
FROM fx, ths, generate_series(0, 9) k,
     LATERAL (SELECT make_time(9 + (ths.i + k) % 8, ((ths.i * k) % 4) * 15, 0) AS t, 30 + ((ths.i + k) % 5) * 30 AS len) b
WHERE (ths.i + k) % 3 <> 0;
SET LOCAL session_replication_role = origin;

-- old vs new, every row both ways
CREATE FUNCTION pg_temp.diff(p_branch uuid, p_from date, p_to date, p_svc uuid, p_dur int) RETURNS TABLE (only_old bigint, only_new bigint, n_old bigint, ns_old bigint) LANGUAGE sql AS $$
  WITH o AS (SELECT * FROM pg_temp.znly549_old_range(p_branch, p_from, p_to, p_svc, p_dur)),
       n AS (SELECT * FROM public._public_check_branch_bookings_range_impl(p_branch, p_from, p_to, p_svc, p_dur))
  SELECT (SELECT count(*) FROM (SELECT * FROM o EXCEPT ALL SELECT * FROM n) x), (SELECT count(*) FROM (SELECT * FROM n EXCEPT ALL SELECT * FROM o) x),
         (SELECT count(*) FROM o), (SELECT count(*) FROM o WHERE source = 'no_staff') $$;

DO $$ DECLARE f fx; r record; d record; bad int := 0; cases int := 0; ns bigint := 0; nrows bigint := 0; ev text := ''; BEGIN
  SELECT * INTO f FROM fx;
  FOR r IN SELECT * FROM (VALUES (7), (31), (90)) a(days), (VALUES (30), (60), (90)) b(dur), (VALUES (f.svc_open), (f.svc_list)) c(svc) LOOP
    SELECT * INTO d FROM pg_temp.diff(f.smoke, f.d0, f.d0 + r.days - 1, r.svc, r.dur);
    cases := cases + 1; ns := ns + d.ns_old; nrows := nrows + d.n_old;
    IF d.only_old + d.only_new > 0 THEN bad := bad + 1; ev := ev || format('[%s d, %s min, %s: -%s +%s] ', r.days, r.dur, CASE WHEN r.svc = f.svc_open THEN 'open' ELSE 'listed' END, d.only_old, d.only_new); END IF;
  END LOOP;
  PERFORM pg_temp.rec('T549-1', '41-staff branch: new = old, every row, 18 cases (7/31/90 days x 30/60/90 min x open/listed service)', bad = 0,
    format('cases=%s rows=%s no_staff=%s %s', cases, nrows, ns, ev));
  PERFORM pg_temp.rec('T549-2', 'the golden cases really contain refused starts (else T549-1 proves little)', ns > 100, 'no_staff=' || ns);
END $$;

DO $$ DECLARE r record; d record; bad int := 0; cases int := 0; ns bigint := 0; ev text := ''; BEGIN
  FOR r IN SELECT b.id AS branch, (SELECT s.id FROM public.services s WHERE s.org_id = b.org_id ORDER BY s.name LIMIT 1) AS svc
           FROM public.branches b WHERE b.id <> (SELECT smoke FROM fx) LOOP
    CONTINUE WHEN r.svc IS NULL;
    SELECT * INTO d FROM pg_temp.diff(r.branch, (SELECT d0 FROM fx), (SELECT d0 FROM fx) + 30, r.svc, 60);
    cases := cases + 1; ns := ns + d.ns_old;
    IF d.only_old + d.only_new > 0 THEN bad := bad + 1; ev := ev || format('[%s: -%s +%s] ', r.branch, d.only_old, d.only_new); END IF;
  END LOOP;
  PERFORM pg_temp.rec('T549-3', 'every other branch, 31 days, 60 min: new = old', bad = 0, format('branches=%s no_staff=%s %s', cases, ns, ev));
END $$;

DO $$ DECLARE f fx; BEGIN
  SELECT * INTO f FROM fx;
  PERFORM pg_temp.rec('T549-4', 'no service / no duration: still no no_staff rows (unchanged guard)',
    NOT EXISTS (SELECT 1 FROM public._public_check_branch_bookings_range_impl(f.smoke, f.d0, f.d0 + 6, NULL, NULL) WHERE source = 'no_staff'), '');
  PERFORM pg_temp.rec('T549-5', 'a hidden person (show_online off) still never opens a start',
    (SELECT count(*) FROM public._public_check_branch_bookings_range_impl(f.smoke, f.d0, f.d0 + 6, f.svc_list, 60) WHERE source = 'no_staff')
    = (SELECT count(*) FROM pg_temp.znly549_old_range(f.smoke, f.d0, f.d0 + 6, f.svc_list, 60) WHERE source = 'no_staff'), '');
  PERFORM pg_temp.rec('T549-6', 'anon still cannot call the _impl directly',
    NOT has_function_privilege('anon', 'public._public_check_branch_bookings_range_impl(uuid,date,date,uuid,integer)', 'EXECUTE'), '');
  PERFORM pg_temp.rec('T549-7', 'migration 474 is recorded', EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '474'), '');
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
