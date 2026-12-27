-- Fitness studio, PR 5 (migration 550): get_classes_report. A stand-in counts, cancelled classes and late cancellations stay apart, courses and make-ups, access.
-- A write and the check of what it wrote are separate statements: one statement cannot see rows a function in it just wrote.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK. Prints "fitness-5: all passed".
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ550 test fixture', true);

INSERT INTO organizations (id, name, code, slug, industry_type, require_customer_phone, allow_staff_overlap, enforce_staff_availability) VALUES
  ('55050000-0000-0000-0000-00000000000a', 'ZZ550 A', 'ZZ550A', 'zz550-a', 'fitness', false, false, false),
  ('55050000-0000-0000-0000-00000000000b', 'ZZ550 B', 'ZZ550B', 'zz550-b', 'fitness', false, false, false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time) VALUES
  ('55050000-0000-0000-0000-0000000000a1', 'ZZ550 A1', '55050000-0000-0000-0000-00000000000a', true, '05:00', '23:00'),
  ('55050000-0000-0000-0000-0000000000a2', 'ZZ550 A2', '55050000-0000-0000-0000-00000000000a', true, '05:00', '23:00'),
  ('55050000-0000-0000-0000-0000000000b1', 'ZZ550 B1', '55050000-0000-0000-0000-00000000000b', true, '05:00', '23:00');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_class, bookable_online, requires_therapist) VALUES
  ('55050000-0000-0000-0000-0000000f0001', 'ZZ550 Yoga', 60, 800, '55050000-0000-0000-0000-00000000000a', 'fixed', true, false, false);
INSERT INTO customers (id, org_id, branch_id, full_name, phone)
SELECT ('55050000-0000-0000-0000-000000000c0' || n)::uuid, '55050000-0000-0000-0000-00000000000a', '55050000-0000-0000-0000-0000000000a1', 'Person Num' || n, '+97798480000' || n || '0'
  FROM generate_series(1, 9) n;
-- instructors: 1 and 2 at A1, 3 at A2
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff)
SELECT ('55050000-0000-0000-0000-00000000050' || n)::uuid, ('55050000-0000-0000-0000-0000000000a' || br)::uuid, nm, 'Female', '55050000-0000-0000-0000-00000000000a', true, true
  FROM (VALUES (1, 1, 'Asha'), (2, 1, 'Bina'), (3, 2, 'Chhaya')) v(n, br, nm);
-- 101 manager A1, 102 admin, 103 manager of org B, 104 front desk, 105 viewer, 106 viewer who may only see Bina's own
INSERT INTO auth.users (id, email) SELECT ('55050000-0000-0000-0000-000000000' || n)::uuid, 'zz550-' || n || '@example.test' FROM generate_series(101, 106) n;
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active)
SELECT ('55050000-0000-0000-0000-000000000' || n)::uuid, 'zz550-' || n || '@example.test', 'ZZ ' || n, r::user_role,
       ('55050000-0000-0000-0000-0000000000' || br)::uuid, ('55050000-0000-0000-0000-00000000000' || left(br, 1))::uuid, 'email', vis, true
  FROM (VALUES (101, 'manager', 'a1', 'all'), (102, 'admin', 'a1', 'all'), (103, 'manager', 'b1', 'all'), (104, 'staff', 'a1', 'all'),
    (105, 'admin_viewer', 'a1', 'all'), (106, 'admin_viewer', 'a1', 'own')) v(n, r, br, vis);
INSERT INTO user_branches (user_id, branch_id) SELECT id, branch_id FROM users WHERE email LIKE 'zz550-%';
UPDATE therapists SET user_id = '55050000-0000-0000-0000-000000000106' WHERE id = '55050000-0000-0000-0000-000000000502';

CREATE FUNCTION pg_temp.today() RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date $$;
CREATE FUNCTION pg_temp.as_user(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', '55050000-0000-0000-0000-000000000' || n, 'role', 'authenticated')::text, true) $$;
CREATE FUNCTION pg_temp.ok(label text, cond boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; END $$;
CREATE FUNCTION pg_temp.refused(label text, pattern text, stmt text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE msg text;
BEGIN
  BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
  IF msg IS NULL THEN RAISE EXCEPTION 'FAIL %: not refused', label; END IF;
  IF msg !~ pattern THEN RAISE EXCEPTION 'FAIL %: wrong refusal: %', label, msg; END IF;
END $$;
CREATE TEMP TABLE t (k text PRIMARY KEY, id uuid);
CREATE FUNCTION pg_temp.t(p text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM t WHERE k = p $$;
CREATE FUNCTION pg_temp.c(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('55050000-0000-0000-0000-000000000c0' || n)::uuid $$;
CREATE FUNCTION pg_temp.th(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('55050000-0000-0000-0000-00000000050' || n)::uuid $$;
CREATE FUNCTION pg_temp.br(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('55050000-0000-0000-0000-0000000000a' || n)::uuid $$;
CREATE FUNCTION pg_temp.room(label text, branch int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r uuid := gen_random_uuid();
BEGIN
  INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES (r, pg_temp.br(branch), 'R ' || label, 20, true);
  INSERT INTO t VALUES (label || ' rm', r);
END $$;
-- a one-time class at 10:00, d days from today, in a studio of its own
CREATE FUNCTION pg_temp.single(label text, th int, spots int, d int, branch int DEFAULT 1) RETURNS void LANGUAGE plpgsql AS $$
DECLARE x jsonb;
BEGIN
  PERFORM pg_temp.room(label, branch);
  x := public.class_create(pg_temp.br(branch), '55050000-0000-0000-0000-0000000f0001', NULL, NULL, pg_temp.today() + d, '10:00', pg_temp.th(th), pg_temp.t(label || ' rm'), spots);
  IF x->>'success' <> 'true' THEN RAISE EXCEPTION 'single %: %', label, x; END IF;
  INSERT INTO t SELECT label, id FROM class_sessions WHERE room_id = pg_temp.t(label || ' rm');
END $$;
-- puts a class (and the spots in it) `delta` from now
CREATE FUNCTION pg_temp.shift(cls text, delta interval) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('app.class_write', 'on', true);
  UPDATE class_sessions SET start_datetime = now() + delta, end_datetime = now() + delta + interval '1 hour', date = ((now() + delta) AT TIME ZONE 'Asia/Kathmandu')::date WHERE id = pg_temp.t(cls);
  UPDATE bookings SET date = ((now() + delta) AT TIME ZONE 'Asia/Kathmandu')::date WHERE class_session_id = pg_temp.t(cls);
  PERFORM set_config('app.class_write', 'off', true);
END $$;
CREATE FUNCTION pg_temp.spot(cls text, cust int) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM bookings WHERE class_session_id = pg_temp.t(cls) AND customer_id = pg_temp.c(cust) ORDER BY created_at DESC LIMIT 1 $$;
CREATE FUNCTION pg_temp.close(cls text, came int[] DEFAULT '{}') RETURNS void LANGUAGE sql AS $$
  SELECT public.class_close(pg_temp.t(cls), ARRAY(SELECT pg_temp.spot(cls, n) FROM unnest(came) n)) $$;
-- one instructor's line as "classes/spots/booked/came/no-show/late/cancelled", over the last and next 60 days
CREATE FUNCTION pg_temp.line(th int, branches uuid[] DEFAULT ARRAY[pg_temp.br(1), pg_temp.br(2)]) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('/', r->>'classes', r->>'spots', r->>'booked', r->>'came', r->>'no_show', r->>'late', r->>'cancelled')
    FROM jsonb_array_elements(public.get_classes_report(branches, pg_temp.today() - 60, pg_temp.today() + 60)->'rows') r WHERE r->>'therapist_id' = pg_temp.th(th)::text $$;
CREATE FUNCTION pg_temp.names(branches uuid[]) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(r->>'name', ',' ORDER BY r->>'name') FROM jsonb_array_elements(public.get_classes_report(branches, pg_temp.today() - 60, pg_temp.today() + 60)->'rows') r $$;

SELECT pg_temp.as_user(102);
SELECT pg_temp.ok('nothing yet', public.get_classes_report(ARRAY[pg_temp.br(1)], pg_temp.today(), pg_temp.today()) = '{"rows": []}');

-- ── Asha's class: 2 came, 1 no-show, 2 late (one refunded, one kept), 1 on time ──
SELECT pg_temp.single('a', 1, 10, 3);
SELECT public.class_book(pg_temp.t('a'), pg_temp.c(n)) FROM generate_series(1, 6) n;
SELECT public.class_cancel_spot(pg_temp.spot('a', 6));                       -- 3 days before: on time
SELECT pg_temp.shift('a', interval '2 hours');
SELECT public.class_cancel_spot(pg_temp.spot('a', 5));
SELECT public.record_booking_payment(pg_temp.spot('a', 4), '[{"amount": 800, "payment_mode": "Cash"}]', gen_random_uuid());
SELECT public.class_cancel_spot(pg_temp.spot('a', 4), NULL, true);
SELECT pg_temp.ok('the kept one is stored as a no-show', (SELECT status = 'No Show' AND cancellation_reason = 'Late cancellation' FROM bookings WHERE id = pg_temp.spot('a', 4)));
SELECT pg_temp.shift('a', interval '-10 hours');
SELECT pg_temp.ok('an open class is not counted, though it is over', pg_temp.line(1) IS NULL);
SELECT pg_temp.close('a', '{1,2}');
SELECT pg_temp.ok('Asha: ' || pg_temp.line(1), pg_temp.line(1) = '1/10/3/2/1/2/0');

-- ── a stand-in for one date: Bina taught it ──
SELECT pg_temp.room('w', 1);
SELECT public.class_create(pg_temp.br(1), '55050000-0000-0000-0000-0000000f0001', ARRAY[extract(dow FROM pg_temp.today() + 2)::int], pg_temp.today() + 2, NULL, '14:00', pg_temp.th(1), pg_temp.t('w rm'), 8, pg_temp.today() + 23);
INSERT INTO t SELECT 'w' || row_number() OVER (ORDER BY date), id FROM class_sessions WHERE room_id = pg_temp.t('w rm');
SELECT pg_temp.ok('four weeks', pg_temp.t('w4') IS NOT NULL);
SELECT public.class_change(pg_temp.t('w1'), (SELECT date FROM class_sessions WHERE id = pg_temp.t('w1')), '14:00', pg_temp.th(2), pg_temp.t('w rm'), 8);
SELECT public.class_book(pg_temp.t('w1'), pg_temp.c(1));
SELECT pg_temp.shift('w1', interval '-20 hours');
SELECT pg_temp.close('w1', '{1}');
SELECT pg_temp.shift('w2', interval '-23 hours');
SELECT pg_temp.close('w2');
SELECT pg_temp.ok('Bina has the date she taught', pg_temp.line(2) = '1/8/1/1/0/0/0');
SELECT pg_temp.ok('Asha has hers, an empty class included', pg_temp.line(1) = '2/18/3/2/1/2/0');

-- ── cancelled: on its own, and not the dates left after a stop ──
SELECT public.class_book(pg_temp.t('w3'), pg_temp.c(1));
SELECT public.class_cancel(pg_temp.t('w3'), 'Ill');
SELECT pg_temp.ok('a cancelled class counts apart, its people nowhere', pg_temp.line(1) = '2/18/3/2/1/2/1');
SELECT public.class_stop_weekly(pg_temp.t('w4'), false, true);
SELECT pg_temp.ok('w4 is stopped', (SELECT status = 'cancelled' FROM class_sessions WHERE id = pg_temp.t('w4')));
SELECT pg_temp.ok('a stopped date is not a cancelled class', pg_temp.line(1) = '2/18/3/2/1/2/1');

-- ── a full course and a make-up: the missed date stays a no-show, the person counts where they came ──
SELECT pg_temp.room('crs', 1);
SELECT public.class_create(pg_temp.br(1), '55050000-0000-0000-0000-0000000f0001', '{0,1,2,3,4,5,6}', pg_temp.today() + 1, NULL, '17:00', pg_temp.th(2), pg_temp.t('crs rm'), 5, pg_temp.today() + 2, false, 1000, true);
INSERT INTO t SELECT 'crs' || row_number() OVER (ORDER BY date), id FROM class_sessions WHERE room_id = pg_temp.t('crs rm');
SELECT public.course_enrol((SELECT course_id FROM class_sessions WHERE id = pg_temp.t('crs1')), pg_temp.c(7), NULL, NULL, NULL, NULL, 1000, 1000, '[{"amount": 1000, "payment_mode": "Cash"}]', NULL, gen_random_uuid());
SELECT pg_temp.shift('crs1', interval '-30 hours');
SELECT pg_temp.close('crs1');
SELECT pg_temp.ok('a course class counts like any other', pg_temp.line(2) = '2/13/2/1/1/0/0');
SELECT pg_temp.single('mk', 3, 6, 4, 2);
SELECT public.course_makeup(pg_temp.spot('crs1', 7), pg_temp.t('mk'));
SELECT pg_temp.shift('mk', interval '-5 hours');
SELECT pg_temp.close('mk', '{7}');
SELECT pg_temp.ok('the make-up counts for Chhaya', pg_temp.line(3) = '1/6/1/1/0/0/0');
SELECT pg_temp.ok('and the missed one is unchanged', pg_temp.line(2) = '2/13/2/1/1/0/0');

-- ── period: both ends count ──
CREATE FUNCTION pg_temp.day(cls text, back int, fwd int) RETURNS int LANGUAGE sql AS $$
  SELECT jsonb_array_length(public.get_classes_report(ARRAY[pg_temp.br(2)], d - back, d + fwd)->'rows') FROM (SELECT date AS d FROM class_sessions WHERE id = pg_temp.t(cls)) x $$;
SELECT pg_temp.ok('first and last day', pg_temp.day('mk', 0, 0) = 1 AND pg_temp.day('mk', 3, 0) = 1 AND pg_temp.day('mk', 0, 3) = 1 AND pg_temp.day('mk', 3, -1) = 0 AND pg_temp.day('mk', -1, 3) = 0);
SELECT pg_temp.ok('366 days', public.get_classes_report(ARRAY[pg_temp.br(1)], '2028-01-01', '2028-12-31') = '{"rows": []}');
SELECT pg_temp.refused('367 days', 'Invalid date range', $$SELECT public.get_classes_report(ARRAY[pg_temp.br(1)], '2028-01-01', '2029-01-01')$$);
SELECT pg_temp.refused('back to front', 'Invalid date range', $$SELECT public.get_classes_report(ARRAY[pg_temp.br(1)], '2028-01-02', '2028-01-01')$$);
SELECT pg_temp.refused('no dates', 'Invalid date range', $$SELECT public.get_classes_report(ARRAY[pg_temp.br(1)], NULL, NULL)$$);

-- ── who sees what ──
SELECT pg_temp.ok('admin: both locations, or the one asked for', pg_temp.names(ARRAY[pg_temp.br(1), pg_temp.br(2)]) = 'Asha,Bina,Chhaya' AND pg_temp.names(ARRAY[pg_temp.br(2)]) = 'Chhaya');
SELECT pg_temp.as_user(105);
SELECT pg_temp.ok('so does a viewer', pg_temp.names(ARRAY[pg_temp.br(1), pg_temp.br(2)]) = 'Asha,Bina,Chhaya');
SELECT pg_temp.as_user(106);
SELECT pg_temp.ok('an own-only login sees its own line only', pg_temp.names(ARRAY[pg_temp.br(1), pg_temp.br(2)]) = 'Bina');
SELECT pg_temp.as_user(101);
SELECT pg_temp.ok('a manager: their location only', pg_temp.names(ARRAY[pg_temp.br(1), pg_temp.br(2)]) = 'Asha,Bina');
SELECT pg_temp.ok('none of theirs, or none at all: nothing', public.get_classes_report(ARRAY[pg_temp.br(2)], pg_temp.today(), pg_temp.today()) = '{}' AND public.get_classes_report(NULL, pg_temp.today(), pg_temp.today()) = '{}');
SELECT pg_temp.as_user(103);
SELECT pg_temp.ok('another organisation: nothing', public.get_classes_report(ARRAY[pg_temp.br(1), pg_temp.br(2)], pg_temp.today() - 60, pg_temp.today()) = '{}');
SELECT pg_temp.as_user(104);
SELECT pg_temp.refused('staff', 'not available for your role', $$SELECT public.get_classes_report(ARRAY[pg_temp.br(1)], pg_temp.today(), pg_temp.today())$$);
SELECT set_config('request.jwt.claims', '', true);
SELECT pg_temp.ok('no session: nothing', public.get_classes_report(ARRAY[pg_temp.br(1)], pg_temp.today(), pg_temp.today()) = '{}');
SELECT pg_temp.ok('grants', has_function_privilege('authenticated', 'public.get_classes_report(uuid[], date, date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.get_classes_report(uuid[], date, date)', 'EXECUTE'));

\echo fitness-5: all passed
ROLLBACK;
