-- ZNLY-574: tests for migration 478 (idx_bookings_therapist_span + generic plans in therapist_unavailable_ranges). Local / CI DB. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-574.sql      (last line: FAILS: 0)
-- Golden: with staff overlap OFF (so the overlap read runs) and staff availability enforced in every org, the new function returns EXACTLY the
-- rows of the old one (migration 424's body, swapped back in at the end of this transaction) for
--   * therapist_unavailable_ranges itself: every staff member at the Smoke branch x 21 days, with and without an excluded booking,
--   * public_check_branch_bookings_range and public_check_therapist_bookings_range: every branch, 7 / 31 / 90 days.
-- The fixture adds the rows the overlap read must get right: 2 years of history, a booking across midnight, a zero-length one, one with
-- end < start (allows_overlap, so no exclusion check), a Cancelled one, companion (booking_therapists) rows and combo items.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

CREATE TEMP TABLE fx AS SELECT 'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, '00000000-0000-0000-0000-000000000001'::uuid AS org,
  gen_random_uuid() AS svc, '2027-01-04'::date AS d0;

UPDATE public.organizations SET enforce_staff_availability = true, allow_staff_overlap = false;
SET LOCAL session_replication_role = replica;   -- fixtures only: no booking guards / stamp triggers
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr) SELECT svc, org, 'Zz 574', 60, 1000 FROM fx;
CREATE TEMP TABLE ths AS SELECT gen_random_uuid() AS id, i FROM generate_series(1, 12) i;
INSERT INTO public.therapists (id, org_id, branch_id, name, gender, is_active, is_service_staff, show_online)
  SELECT ths.id, fx.org, fx.smoke, 'Zz 574 Staff ' || i, CASE WHEN i % 2 = 0 THEN 'Female' ELSE 'Male' END, true, true, true FROM ths, fx;
INSERT INTO public.therapist_working_hours (id, therapist_id, branch_id, day_of_week, start_time, end_time, is_day_off)
  SELECT gen_random_uuid(), ths.id, fx.smoke, dow, make_time(8 + ths.i % 4, 0, 0), make_time(17 + ths.i % 4, 0, 0), (ths.i + dow) % 6 = 0
  FROM ths, fx, generate_series(0, 6) dow;

CREATE FUNCTION pg_temp.bk(p_tid uuid, p_s timestamp, p_e timestamp, p_status text, p_overlap boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := gen_random_uuid(); BEGIN
  INSERT INTO public.bookings (id, branch_id, service_id, therapist_id, customer_name, booking_number, date, start_time, end_time, start_datetime, end_datetime,
                               status, payment_status, base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot, allows_overlap)
  SELECT v, fx.smoke, fx.svc, p_tid, 'Zz 574 Guest', 'BK-ZZ-574-' || v, p_s::date, p_s::time, p_e::time,
         p_s AT TIME ZONE 'Asia/Kathmandu', p_e AT TIME ZONE 'Asia/Kathmandu', p_status::booking_status, 'unpaid', 1000, 0, 1000, 'Zz 574', 60, 1000, p_overlap FROM fx;
  RETURN v; END $$;

-- history: one booking a day for 2 years before the window, per new staff member (what made the old read slow)
SELECT count(pg_temp.bk(ths.id, d + time '10:00', d + time '11:00', 'Completed', false))
FROM ths, generate_series(timestamp '2025-01-01', timestamp '2026-12-31', interval '1 day') d;
-- the window: varied bookings on the first 21 days, some Cancelled / No Show
SELECT count(pg_temp.bk(ths.id, fx.d0 + k + make_time(9 + (ths.i + k) % 8, ((ths.i * k) % 4) * 15, 0),
                        fx.d0 + k + make_time(9 + (ths.i + k) % 8, ((ths.i * k) % 4) * 15, 0) + make_interval(mins => 30 + (ths.i + k) % 5 * 30),
                        CASE (ths.i + k) % 9 WHEN 0 THEN 'Cancelled' WHEN 4 THEN 'No Show' ELSE 'Confirmed' END, false))
FROM fx, ths, generate_series(0, 20) k WHERE (ths.i + k) % 3 <> 0;
-- edge rows, staff 1..4
SELECT pg_temp.bk((SELECT id FROM ths WHERE i = 1), (SELECT d0 FROM fx) + 2 + time '23:00', (SELECT d0 FROM fx) + 3 + time '01:30', 'Confirmed', false);  -- across midnight
SELECT pg_temp.bk((SELECT id FROM ths WHERE i = 2), (SELECT d0 FROM fx) + 4 + time '19:00', (SELECT d0 FROM fx) + 4 + time '19:00', 'Confirmed', false);  -- zero length
SELECT pg_temp.bk((SELECT id FROM ths WHERE i = 3), (SELECT d0 FROM fx) + 5 + time '15:00', (SELECT d0 FROM fx) + 5 + time '14:00', 'Confirmed', true);   -- end < start
SELECT pg_temp.bk((SELECT id FROM ths WHERE i = 4), (SELECT d0 FROM fx) + 6 + time '06:00', (SELECT d0 FROM fx) + 6 + time '07:00', 'Pending', true);     -- stamped overlap, still counts
SELECT pg_temp.bk((SELECT id FROM ths WHERE i = 4), (SELECT d0 FROM fx) - 400 + time '08:00', (SELECT d0 FROM fx) + 7 + time '08:00', 'Confirmed', true); -- 400-day span
-- companion rows and combo items on window bookings of staff 5 and 6, done by staff 7 and 8
INSERT INTO public.booking_therapists (booking_id, therapist_id, start_time, end_time)
  SELECT b.id, (SELECT id FROM ths WHERE i = 7), b.start_time, b.end_time FROM public.bookings b, fx
  WHERE b.therapist_id = (SELECT id FROM ths WHERE i = 5) AND b.date BETWEEN fx.d0 AND fx.d0 + 20;
INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, start_datetime, end_datetime)
  SELECT b.id, fx.svc, (SELECT id FROM ths WHERE i = 8), b.start_datetime + interval '30 min', b.end_datetime + interval '30 min' FROM public.bookings b, fx
  WHERE b.therapist_id = (SELECT id FROM ths WHERE i = 6) AND b.date BETWEEN fx.d0 AND fx.d0 + 20;
SET LOCAL session_replication_role = origin;
ANALYZE public.bookings;

-- the cases, computed with the NEW function (migration 478)
CREATE TEMP TABLE tur_cases AS
  SELECT t.id AS tid, fx.d0 + k AS d, x.excl
  FROM fx, public.therapists t, generate_series(-1, 20) k,
       LATERAL (SELECT NULL::uuid AS excl
                UNION ALL SELECT b.id FROM public.bookings b WHERE b.therapist_id = t.id AND b.date = fx.d0 + k AND b.status = 'Confirmed' LIMIT 1) x
  WHERE t.branch_id = fx.smoke AND t.is_active;
CREATE TEMP TABLE rpc_cases AS
  SELECT b.id AS branch, o.slug, (SELECT s.id FROM public.services s WHERE s.org_id = b.org_id ORDER BY s.name LIMIT 1) AS svc, f.d, n.days
  FROM public.branches b JOIN public.organizations o ON o.id = b.org_id
  CROSS JOIN (VALUES ((SELECT d0 FROM fx)), (DATE '2026-12-01')) f(d) CROSS JOIN (VALUES (7), (31), (90)) n(days)
  WHERE b.is_active;
CREATE FUNCTION pg_temp.snap(p_tag text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  EXECUTE format('CREATE TEMP TABLE tur_%s AS SELECT c.tid, c.d, c.excl, u.* FROM tur_cases c, LATERAL public.therapist_unavailable_ranges(c.tid, c.d, (SELECT smoke FROM fx), c.excl) u', p_tag);
  EXECUTE format('CREATE TEMP TABLE br_%s AS SELECT c.branch, c.d, c.days, r.* FROM rpc_cases c, LATERAL public.public_check_branch_bookings_range(c.branch, c.d, c.d + c.days - 1, c.svc, 60) r', p_tag);
  EXECUTE format('CREATE TEMP TABLE th_%s AS SELECT c.branch, c.d, c.days, r.* FROM rpc_cases c, LATERAL public.public_check_therapist_bookings_range(c.slug, c.branch, c.d, c.d + c.days - 1) r', p_tag);
END $$;

-- grants and plan, before the old body is swapped in
DO $$ DECLARE f fx; v_slug text; n_br bigint; n_th bigint; BEGIN
  SELECT * INTO f FROM fx; SELECT slug INTO v_slug FROM public.organizations WHERE id = f.org;
  SET LOCAL ROLE anon;
  SELECT count(*) INTO n_br FROM public.public_check_branch_bookings_range(f.smoke, f.d0, f.d0 + 6, f.svc, 60);
  SELECT count(*) INTO n_th FROM public.public_check_therapist_bookings_range(v_slug, f.smoke, f.d0, f.d0 + 6);
  RESET ROLE;
  PERFORM pg_temp.rec('T574-5', 'anon calls both public RPCs and gets rows', n_br > 0 AND n_th > 0, format('branch=%s therapist=%s', n_br, n_th));
  PERFORM pg_temp.rec('T574-6', 'anon still cannot call therapist_unavailable_ranges or either _impl',
    NOT has_function_privilege('anon', 'public.therapist_unavailable_ranges(uuid,date,uuid,uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public._public_check_branch_bookings_range_impl(uuid,date,date,uuid,integer)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public._public_check_therapist_bookings_range_impl(text,uuid,date,date)', 'EXECUTE'), '');
  PERFORM pg_temp.rec('T574-7', 'signatures, SECURITY DEFINER and settings as expected',
    (SELECT bool_and(p.prosecdef) FROM pg_proc p WHERE p.oid IN ('public.therapist_unavailable_ranges(uuid,date,uuid,uuid)'::regprocedure,
       'public.public_check_branch_bookings_range(uuid,date,date,uuid,integer)'::regprocedure, 'public.public_check_therapist_bookings_range(text,uuid,date,date)'::regprocedure))
    AND (SELECT proconfig FROM pg_proc WHERE oid = 'public.therapist_unavailable_ranges(uuid,date,uuid,uuid)'::regprocedure) = '{search_path=public,plan_cache_mode=force_generic_plan}',
    (SELECT proconfig::text FROM pg_proc WHERE oid = 'public.therapist_unavailable_ranges(uuid,date,uuid,uuid)'::regprocedure));
  PERFORM pg_temp.rec('T574-8', 'migration 478 is recorded', EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '478'), '');
END $$;
-- the overlap read's generic plan uses the new index (EXPLAIN a prepared copy of its WHERE clause, generic plan forced)
SET LOCAL plan_cache_mode = force_generic_plan;
PREPARE ovl(uuid, timestamptz, timestamptz) AS SELECT 1 FROM public.bookings b
  WHERE b.therapist_id = $1 AND b.status NOT IN ('Cancelled', 'No Show') AND b.start_datetime < $3 AND b.end_datetime > $2
    AND tstzrange(b.start_datetime, GREATEST(b.start_datetime, b.end_datetime), '[]') && tstzrange($2, $3, '[]');
CREATE TEMP TABLE plan_txt (l text);
DO $$ DECLARE r record; BEGIN
  FOR r IN EXECUTE 'EXPLAIN EXECUTE ovl(''00000000-0000-0000-0000-000000000000'', now(), now() + interval ''1 day'')' LOOP INSERT INTO plan_txt VALUES (r."QUERY PLAN"); END LOOP;
  PERFORM pg_temp.rec('T574-4', 'generic plan of the overlap read uses idx_bookings_therapist_span',
    EXISTS (SELECT 1 FROM plan_txt WHERE l LIKE '%idx_bookings_therapist_span%'), (SELECT string_agg(trim(l), ' / ') FROM plan_txt));
END $$;
RESET plan_cache_mode;

SELECT pg_temp.snap('new');
\ir old-bodies/znly-574-old-tur.sql
SELECT pg_temp.snap('old');

CREATE FUNCTION pg_temp.diff(p_old text, p_new text) RETURNS text LANGUAGE plpgsql AS $$ DECLARE a bigint; b bigint; n bigint; BEGIN
  EXECUTE format('SELECT count(*) FROM (SELECT * FROM %I EXCEPT ALL SELECT * FROM %I) x', p_old, p_new) INTO a;
  EXECUTE format('SELECT count(*) FROM (SELECT * FROM %I EXCEPT ALL SELECT * FROM %I) x', p_new, p_old) INTO b;
  EXECUTE format('SELECT count(*) FROM %I', p_old) INTO n;
  RETURN format('rows=%s only_old=%s only_new=%s', n, a, b); END $$;

DO $$ DECLARE e1 text := pg_temp.diff('tur_old', 'tur_new'); e2 text := pg_temp.diff('br_old', 'br_new'); e3 text := pg_temp.diff('th_old', 'th_new'); BEGIN
  PERFORM pg_temp.rec('T574-1', 'therapist_unavailable_ranges: new = old, every row (Smoke staff x 22 days, with/without an excluded booking)',
    e1 LIKE '%only_old=0 only_new=0', e1 || format(' cases=%s overlap_rows=%s', (SELECT count(*) FROM tur_cases), (SELECT count(*) FROM tur_old WHERE code = 'OVERLAP')));
  PERFORM pg_temp.rec('T574-2', 'public_check_branch_bookings_range: new = old, every branch x 2 starts x 7/31/90 days', e2 LIKE '%only_old=0 only_new=0',
    e2 || format(' cases=%s no_staff=%s', (SELECT count(*) FROM rpc_cases), (SELECT count(*) FROM br_old WHERE source = 'no_staff')));
  PERFORM pg_temp.rec('T574-3', 'public_check_therapist_bookings_range: new = old, every branch x 2 starts x 7/31/90 days', e3 LIKE '%only_old=0 only_new=0', e3);
  PERFORM pg_temp.rec('T574-9', 'the golden cases really contain overlap rows and edge rows (else T574-1 proves little)', x.a > 100 AND x.b AND x.c AND x.d AND x.e,
    format('overlap=%s midnight_tail=%s span_400d=%s companion=%s combo=%s', x.a, x.b, x.c, x.d, x.e))
  FROM (SELECT (SELECT count(*) FROM tur_old WHERE code = 'OVERLAP') a,
    EXISTS (SELECT 1 FROM tur_old WHERE code = 'OVERLAP' AND tid = (SELECT id FROM ths WHERE i = 1) AND d = (SELECT d0 + 3 FROM fx) AND start_min = 0) b,
    EXISTS (SELECT 1 FROM tur_old WHERE code = 'OVERLAP' AND tid = (SELECT id FROM ths WHERE i = 4) AND d = (SELECT d0 FROM fx) - 1) c,
    EXISTS (SELECT 1 FROM tur_old WHERE code = 'OVERLAP' AND tid = (SELECT id FROM ths WHERE i = 7)) d,
    EXISTS (SELECT 1 FROM tur_old WHERE code = 'OVERLAP' AND tid = (SELECT id FROM ths WHERE i = 8)) e) x;
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
