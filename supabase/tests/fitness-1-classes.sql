-- Fitness studio, PR 1 (migration 546): classes on the calendar, double booking refused in both directions.
-- A write and the check of what it wrote are separate statements: one statement cannot see rows a function in it just wrote.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK. Prints "fitness-1: all passed".
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ546 test fixture', true);

INSERT INTO organizations (id, name, code, slug, industry_type, require_customer_phone, allow_staff_overlap, enforce_staff_availability) VALUES
  ('54600000-0000-0000-0000-00000000000a', 'ZZ546 A', 'ZZ546A', 'zz546-a', 'fitness', false, false, false),
  ('54600000-0000-0000-0000-00000000000b', 'ZZ546 B', 'ZZ546B', 'zz546-b', 'fitness', false, false, false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time) VALUES
  ('54600000-0000-0000-0000-0000000000a1', 'ZZ546 A1', '54600000-0000-0000-0000-00000000000a', true, '05:00', '23:00'),
  ('54600000-0000-0000-0000-0000000000a2', 'ZZ546 A2', '54600000-0000-0000-0000-00000000000a', true, '05:00', '23:00'),
  ('54600000-0000-0000-0000-0000000000b1', 'ZZ546 B1', '54600000-0000-0000-0000-00000000000b', true, '05:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('54600000-0000-0000-0000-0000000e00a1', '54600000-0000-0000-0000-0000000000a1', 'Studio A', 20, true),
  ('54600000-0000-0000-0000-0000000e00a2', '54600000-0000-0000-0000-0000000000a1', 'Studio B', 12, true),
  ('54600000-0000-0000-0000-0000000e00a3', '54600000-0000-0000-0000-0000000000a1', 'Studio C', 8, true),
  ('54600000-0000-0000-0000-0000000e00b1', '54600000-0000-0000-0000-0000000000b1', 'Other studio', 20, true);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff) VALUES
  ('54600000-0000-0000-0000-000000000001', '54600000-0000-0000-0000-0000000000a1', 'Asha', 'Female', '54600000-0000-0000-0000-00000000000a', true, true),
  ('54600000-0000-0000-0000-000000000002', '54600000-0000-0000-0000-0000000000a1', 'Bina', 'Female', '54600000-0000-0000-0000-00000000000a', true, true),
  ('54600000-0000-0000-0000-000000000003', '54600000-0000-0000-0000-0000000000a1', 'Chandra', 'Male', '54600000-0000-0000-0000-00000000000a', true, true),
  ('54600000-0000-0000-0000-000000000009', '54600000-0000-0000-0000-0000000000b1', 'Other', 'Male', '54600000-0000-0000-0000-00000000000b', true, true);
INSERT INTO auth.users (id, email) VALUES
  ('54600000-0000-0000-0000-000000000101', 'zz546-mgr@example.test'),
  ('54600000-0000-0000-0000-000000000102', 'zz546-own@example.test'),
  ('54600000-0000-0000-0000-000000000103', 'zz546-other@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES
  ('54600000-0000-0000-0000-000000000101', 'zz546-mgr@example.test', 'ZZ Manager', 'manager', '54600000-0000-0000-0000-0000000000a1', '54600000-0000-0000-0000-00000000000a', 'email', 'all', true),
  ('54600000-0000-0000-0000-000000000102', 'zz546-own@example.test', 'ZZ Own', 'staff', '54600000-0000-0000-0000-0000000000a1', '54600000-0000-0000-0000-00000000000a', 'email', 'own', true),
  ('54600000-0000-0000-0000-000000000103', 'zz546-other@example.test', 'ZZ Other', 'manager', '54600000-0000-0000-0000-0000000000b1', '54600000-0000-0000-0000-00000000000b', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES
  ('54600000-0000-0000-0000-000000000101', '54600000-0000-0000-0000-0000000000a1'),
  ('54600000-0000-0000-0000-000000000102', '54600000-0000-0000-0000-0000000000a1'),
  ('54600000-0000-0000-0000-000000000103', '54600000-0000-0000-0000-0000000000b1');
UPDATE therapists SET user_id = '54600000-0000-0000-0000-000000000102' WHERE id = '54600000-0000-0000-0000-000000000002';
INSERT INTO service_categories (org_id, name) VALUES
  ('54600000-0000-0000-0000-00000000000a', 'ZZ Yoga'), ('54600000-0000-0000-0000-00000000000a', 'ZZ Pilates'),
  ('54600000-0000-0000-0000-00000000000b', 'ZZ Elsewhere');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_combo) VALUES
  ('54600000-0000-0000-0000-0000000f0001', 'ZZ546 Private', 60, 2000, '54600000-0000-0000-0000-00000000000a', 'fixed', false);

-- the Nth day of the week dow (0 = Sunday) at least 3 days from today
CREATE FUNCTION pg_temp.nth(dow int, n int DEFAULT 0) RETURNS date LANGUAGE sql AS $$
  SELECT d + ((dow - EXTRACT(DOW FROM d)::int + 7) % 7) + 7 * n FROM (SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3 AS d) x $$;
CREATE FUNCTION pg_temp.as_user(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', '54600000-0000-0000-0000-000000000' || n, 'role', 'authenticated')::text, true) $$;
CREATE FUNCTION pg_temp.ok(label text, cond boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; END $$;
CREATE FUNCTION pg_temp.refused(label text, pattern text, stmt text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE msg text;
BEGIN
  BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
  IF msg IS NULL THEN RAISE EXCEPTION 'FAIL %: not refused', label; END IF;
  IF msg !~ pattern THEN RAISE EXCEPTION 'FAIL %: wrong refusal: %', label, msg; END IF;
END $$;
-- a weekly class at branch A1: weekdays, first day, start, instructor n, studio a<n>
CREATE FUNCTION pg_temp.weekly(svc uuid, days int[], starts date, at_ time, th int, rm int, ends date DEFAULT NULL, skip boolean DEFAULT false, spots int DEFAULT 8)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.class_create('54600000-0000-0000-0000-0000000000a1', svc, days, starts, NULL, at_,
    ('54600000-0000-0000-0000-00000000000' || th)::uuid, ('54600000-0000-0000-0000-0000000e00a' || rm)::uuid, spots, ends, skip) $$;
CREATE FUNCTION pg_temp.one(svc uuid, d date, at_ time, th int, rm int) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.class_create('54600000-0000-0000-0000-0000000000a1', svc, NULL, NULL, d, at_,
    ('54600000-0000-0000-0000-00000000000' || th)::uuid, ('54600000-0000-0000-0000-0000000e00a' || rm)::uuid, 8) $$;
CREATE FUNCTION pg_temp.book(d date, at_ time, th int, rm int, reason text DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT format($q$INSERT INTO public.bookings (branch_id, room_id, service_id, therapist_id, customer_name, date, start_time, status, base_amount, discount_amount, availability_override_reason)
    VALUES ('54600000-0000-0000-0000-0000000000a1', '54600000-0000-0000-0000-0000000e00a%s', '54600000-0000-0000-0000-0000000f0001',
      '54600000-0000-0000-0000-00000000000%s', 'ZZ546 guest', %L, %L, 'Confirmed', 2000, 0, %L)$q$, rm, th, d, at_, reason) $$;
CREATE FUNCTION pg_temp.sid(svc uuid, d date, at_ time) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM public.class_sessions WHERE service_id = svc AND date = d AND start_time = at_ $$;
CREATE TEMP TABLE t (k text PRIMARY KEY, id uuid);

SELECT pg_temp.as_user(101);
INSERT INTO t VALUES ('yoga', public.class_type_save(NULL, 'ZZ Yoga Flow', 60, 800, 'ZZ Yoga', NULL));
INSERT INTO t VALUES ('mat', public.class_type_save(NULL, 'ZZ Mat', 60, 900, 'ZZ Pilates', 'mat class'));

-- ── class types ──
SELECT pg_temp.refused('type: unknown category', 'CATEGORY_UNKNOWN', $$SELECT public.class_type_save(NULL, 'X', 60, 1, 'Nope', NULL)$$);
SELECT pg_temp.refused('type: another organisation''s category', 'CATEGORY_UNKNOWN', $$SELECT public.class_type_save(NULL, 'X', 60, 1, 'ZZ Elsewhere', NULL)$$);
SELECT pg_temp.refused('type: duplicate name', 'CLASS_NAME_TAKEN', $$SELECT public.class_type_save(NULL, 'zz yoga flow', 60, 1, 'ZZ Yoga', NULL)$$);
SELECT pg_temp.refused('type: price 0', 'PRICE_INVALID', $$SELECT public.class_type_save(NULL, 'X', 60, 0, 'ZZ Yoga', NULL)$$);
SELECT pg_temp.refused('type: tiered price', 'services_class_shape_check', $$UPDATE services SET price_type = 'tiered' WHERE name = 'ZZ Mat'$$);
SELECT pg_temp.refused('type: cannot become a service', 'CLASS_TYPE_FIXED', $$UPDATE services SET is_class = false WHERE name = 'ZZ Mat'$$);
SELECT pg_temp.ok('type: not offered online', NOT EXISTS (SELECT 1 FROM public.public_get_bookable_services('zz546-a') WHERE name LIKE 'ZZ %a%' AND name <> 'ZZ546 Private')
  AND NOT EXISTS (SELECT 1 FROM public.public_get_services('zz546-a') WHERE name IN ('ZZ Mat', 'ZZ Yoga Flow')));
UPDATE service_categories SET name = 'ZZ Pilates 2' WHERE org_id = '54600000-0000-0000-0000-00000000000a' AND name = 'ZZ Pilates';
UPDATE services SET category = 'ZZ Pilates 2' WHERE org_id = '54600000-0000-0000-0000-00000000000a' AND category = 'ZZ Pilates';

-- ── create and clash (Asha, Studio A, Mondays 07:00) ──
SELECT pg_temp.ok('create: 8 weeks', (pg_temp.weekly((SELECT id FROM t WHERE k = 'yoga'), '{1}', pg_temp.nth(1), '07:00', 1, 1)->>'created')::int = 8);
SELECT pg_temp.ok('clash: same instructor writes nothing',
  (pg_temp.weekly((SELECT id FROM t WHERE k = 'mat'), '{1}', pg_temp.nth(1), '07:30', 1, 2)->>'success') = 'false');
SELECT pg_temp.ok('and no class was stored', (SELECT count(*) FROM class_sessions WHERE service_id = (SELECT id FROM t WHERE k = 'mat')) = 0);
SELECT pg_temp.ok('clash: same room', (pg_temp.weekly((SELECT id FROM t WHERE k = 'mat'), '{1}', pg_temp.nth(1), '06:30', 2, 1)->>'success') = 'false');
SELECT pg_temp.ok('back to back is fine', (pg_temp.one((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(1), '08:00', 1, 1)->>'success') = 'true');
SELECT pg_temp.refused('spots over capacity', 'SPOTS_OVER_CAPACITY', format($$SELECT pg_temp.weekly(%L, '{2}', %L, '07:00', 1, 3, NULL, false, 9)$$, (SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(2)));
SELECT pg_temp.refused('crosses midnight', 'CLASS_CROSSES_MIDNIGHT', format($$SELECT pg_temp.one(%L, %L, '23:30', 3, 3)$$, (SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(2)));
SELECT pg_temp.refused('another organisation''s instructor', 'THERAPIST_NOT_FOUND', format($$SELECT pg_temp.one(%L, %L, '12:00', 9, 1)$$, (SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(2)));
SELECT pg_temp.refused('another organisation''s room', 'ROOM_NOT_FOUND', format(
  $$SELECT public.class_create('54600000-0000-0000-0000-0000000000a1', %L, NULL, NULL, %L, '12:00', '54600000-0000-0000-0000-000000000001', '54600000-0000-0000-0000-0000000e00b1', 5)$$,
  (SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(2)));
SELECT pg_temp.refused('past day', 'DATE_PASSED', format($$SELECT pg_temp.one(%L, %L, '12:00', 1, 1)$$, (SELECT id FROM t WHERE k = 'yoga'), (now() AT TIME ZONE 'Asia/Kathmandu')::date - 1));

-- ── private booking against class ──
SELECT pg_temp.refused('private on the instructor', 'OVERLAP', pg_temp.book(pg_temp.nth(1), '07:15', 1, 2));
SELECT pg_temp.refused('private in the room', 'ROOM|capacity|occupied', pg_temp.book(pg_temp.nth(1), '07:15', 3, 1));
SELECT pg_temp.refused('override reason does not help', 'OVERLAP', pg_temp.book(pg_temp.nth(1), '07:15', 1, 2, 'manager says'));
UPDATE organizations SET allow_staff_overlap = true, enforce_staff_availability = true WHERE id = '54600000-0000-0000-0000-00000000000a';
SELECT pg_temp.refused('overlap allowed for bookings, not for classes', 'OVERLAP', pg_temp.book(pg_temp.nth(1), '07:15', 1, 2));
UPDATE organizations SET allow_staff_overlap = false, enforce_staff_availability = false WHERE id = '54600000-0000-0000-0000-00000000000a';
DO $$ BEGIN EXECUTE pg_temp.book(pg_temp.nth(1), '09:00', 3, 2); END $$;   -- a free time: allowed
SELECT pg_temp.ok('class against private: instructor', (pg_temp.one((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1), '09:30', 3, 1)->>'success') = 'false');
SELECT pg_temp.ok('class against private: room', (pg_temp.one((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1), '09:30', 2, 2)->>'success') = 'false');
SELECT pg_temp.ok('pickers show the class', EXISTS (SELECT 1 FROM public.therapist_unavailable_ranges('54600000-0000-0000-0000-000000000001', pg_temp.nth(1), '54600000-0000-0000-0000-0000000000a1', NULL) u
  WHERE u.code = 'OVERLAP' AND u.reason = 'class' AND u.start_min = 420 AND u.end_min = 480));
SELECT pg_temp.ok('rows in use cannot be deleted', NOT public.can_delete_room('54600000-0000-0000-0000-0000000e00a1')
  AND NOT public.can_delete_therapist('54600000-0000-0000-0000-000000000001') AND NOT public.can_delete_service((SELECT id FROM t WHERE k = 'yoga')));

-- ── length, inactive ──
SELECT pg_temp.refused('length locked (function)', 'CLASS_LENGTH_LOCKED', format($$SELECT public.class_type_save(%L, 'ZZ Yoga Flow', 90, 800, 'ZZ Yoga', NULL)$$, (SELECT id FROM t WHERE k = 'yoga')));
SELECT pg_temp.refused('length locked (direct)', 'CLASS_LENGTH_LOCKED', $$UPDATE services SET duration_minutes = 90 WHERE name = 'ZZ Yoga Flow'$$);
UPDATE services SET is_active = false WHERE id = (SELECT id FROM t WHERE k = 'mat');
SELECT pg_temp.refused('inactive type', 'CLASS_TYPE_INACTIVE', format($$SELECT pg_temp.one(%L, %L, '12:00', 3, 3)$$, (SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(3)));
UPDATE services SET is_active = true WHERE id = (SELECT id FROM t WHERE k = 'mat');

-- ── roles and grants ──
SELECT pg_temp.as_user(102);
SELECT pg_temp.refused('staff cannot add a class', 'NOT_ALLOWED', format($$SELECT pg_temp.one(%L, %L, '12:00', 2, 3)$$, (SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(2)));
SELECT pg_temp.refused('staff cannot add a type', 'NOT_ALLOWED', $$SELECT public.class_type_save(NULL, 'X', 60, 1, 'ZZ Yoga', NULL)$$);
SELECT pg_temp.ok('own-only login: nothing of Asha''s', jsonb_array_length(public.get_class_sessions('54600000-0000-0000-0000-0000000000a1', pg_temp.nth(1), pg_temp.nth(1))) = 0);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok('own-only read policy', (SELECT count(*) FROM public.class_sessions) = 0);
RESET ROLE;
SELECT pg_temp.as_user(101);
SELECT pg_temp.ok('manager sees them', jsonb_array_length(public.get_class_sessions('54600000-0000-0000-0000-0000000000a1', pg_temp.nth(1), pg_temp.nth(1))) = 2);
SELECT pg_temp.as_user(103);
SELECT pg_temp.refused('another organisation cannot read', 'NOT_ALLOWED', format($$SELECT public.get_class_sessions('54600000-0000-0000-0000-0000000000a1', %L, %L)$$, pg_temp.nth(1), pg_temp.nth(1)));
SELECT pg_temp.refused('another organisation cannot change', 'NOT_ALLOWED', format($$SELECT public.class_stop_weekly(%L, false, true)$$,
  pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1), '07:00')));
SELECT pg_temp.refused('another organisation cannot edit a type', 'CLASS_TYPE_NOT_FOUND', format($$SELECT public.class_type_save(%L, 'X', 60, 1, 'ZZ Elsewhere', NULL)$$, (SELECT id FROM t WHERE k = 'yoga')));
SELECT pg_temp.as_user(101);
SELECT pg_temp.ok('anon may run no class function', NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
  AND (p.proname LIKE 'class\_%' OR p.proname IN ('get_class_sessions', '_class_clash', '_class_problem', '_class_block_clash'))
  AND has_function_privilege('anon', p.oid, 'EXECUTE')));
SELECT pg_temp.ok('the daily job and helpers are not client functions',
  NOT has_function_privilege('authenticated', 'public.class_extend_all()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public._class_problem(uuid,uuid,uuid,uuid,date,time without time zone,integer)', 'EXECUTE'));
SELECT pg_temp.ok('booking writers can ask about a room', has_function_privilege('anon', 'public._room_has_class(uuid,timestamptz,timestamptz)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public._room_has_class(uuid,timestamptz,timestamptz)', 'EXECUTE'));

-- ── time blocks, availability switch off (Chandra, Studio C) ──
INSERT INTO manual_blocks (org_id, branch_id, therapist_id, room_id, block_date, start_time, duration_minutes, series_id, recurrence_freq, recurrence_count, is_cancelled) VALUES
  ('54600000-0000-0000-0000-00000000000a', '54600000-0000-0000-0000-0000000000a1', '54600000-0000-0000-0000-000000000003', NULL, pg_temp.nth(2), '10:00', 60, gen_random_uuid(), 'weekly', 3, false),
  ('54600000-0000-0000-0000-00000000000a', '54600000-0000-0000-0000-0000000000a1', NULL, '54600000-0000-0000-0000-0000000e00a3', pg_temp.nth(3), '10:00', 60, NULL, NULL, NULL, false),
  ('54600000-0000-0000-0000-00000000000a', '54600000-0000-0000-0000-0000000000a1', NULL, NULL, pg_temp.nth(4), '10:00', 60, NULL, NULL, NULL, false),
  ('54600000-0000-0000-0000-00000000000a', '54600000-0000-0000-0000-0000000000a1', NULL, NULL, pg_temp.nth(5), '10:00', 60, NULL, NULL, NULL, true),
  ('54600000-0000-0000-0000-00000000000a', '54600000-0000-0000-0000-0000000000a2', NULL, NULL, pg_temp.nth(6), '10:00', 60, NULL, NULL, NULL, false);
INSERT INTO manual_block_exceptions (series_id, exception_date)
  SELECT series_id, pg_temp.nth(2, 1) FROM manual_blocks WHERE series_id IS NOT NULL AND therapist_id = '54600000-0000-0000-0000-000000000003';
SELECT pg_temp.ok('instructor block', (pg_temp.one((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(2), '10:30', 3, 3)->>'success') = 'false');
SELECT pg_temp.ok('repeating block', (pg_temp.one((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(2, 2), '10:30', 3, 3)->>'success') = 'false');
SELECT pg_temp.ok('skipped date of a repeating block', (pg_temp.one((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(2, 1), '10:30', 3, 3)->>'success') = 'true');
SELECT pg_temp.ok('room block', (pg_temp.one((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(3), '10:30', 3, 3)->>'success') = 'false');
SELECT pg_temp.ok('whole-location block', (pg_temp.one((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(4), '10:30', 3, 3)->>'success') = 'false');
SELECT pg_temp.ok('cancelled block', (pg_temp.one((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(5), '10:30', 3, 3)->>'success') = 'true');
SELECT pg_temp.ok('other location''s block', (pg_temp.one((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(6), '10:30', 3, 3)->>'success') = 'true');
SELECT pg_temp.ok('class_change refuses a block', (public.class_change(pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(5), '10:30'), pg_temp.nth(4), '10:30',
  '54600000-0000-0000-0000-000000000003', '54600000-0000-0000-0000-0000000e00a3', 8)->>'success') = 'false');
SELECT pg_temp.ok('and leaves the class alone', pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(5), '10:30') IS NOT NULL
  AND (SELECT status FROM class_sessions WHERE id = pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(5), '10:30')) = 'open');
-- weekly change into a repeating block writes nothing; the daily job stores a blocked date as cancelled
SELECT pg_temp.ok('weekly: Fridays 14:00', (pg_temp.weekly((SELECT id FROM t WHERE k = 'mat'), '{5}', pg_temp.nth(5), '14:00', 3, 3)->>'success') = 'true');
INSERT INTO manual_blocks (org_id, branch_id, therapist_id, block_date, start_time, duration_minutes) VALUES
  ('54600000-0000-0000-0000-00000000000a', '54600000-0000-0000-0000-0000000000a1', '54600000-0000-0000-0000-000000000003', pg_temp.nth(5, 2), '16:00', 60);
SELECT pg_temp.ok('weekly change refuses a block', (public.class_change_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(5), '14:00'), false, NULL, '16:00', NULL, NULL, NULL)->>'success') = 'false');
SELECT pg_temp.ok('and the weekly change wrote nothing', (SELECT count(*) FROM class_sessions WHERE service_id = (SELECT id FROM t WHERE k = 'mat') AND start_time = '14:00' AND status = 'open') = 8);
DELETE FROM class_sessions WHERE id = pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(5, 3), '14:00');
INSERT INTO manual_blocks (org_id, branch_id, therapist_id, block_date, start_time, duration_minutes) VALUES
  ('54600000-0000-0000-0000-00000000000a', '54600000-0000-0000-0000-0000000000a1', '54600000-0000-0000-0000-000000000003', pg_temp.nth(5, 3), '14:00', 60);
SELECT public.class_extend_all();
SELECT pg_temp.ok('job: blocked date stored cancelled', EXISTS (SELECT 1 FROM class_sessions WHERE service_id = (SELECT id FROM t WHERE k = 'mat') AND date = pg_temp.nth(5, 3) AND status = 'cancelled' AND cancel_reason LIKE 'Time is blocked%'));
SELECT pg_temp.ok('job: twice adds nothing', public.class_extend_all() = 0);

-- ── skipping clashes, run length, first day ──
SELECT pg_temp.ok('skip clashes keeps the good dates',
  (pg_temp.weekly((SELECT id FROM t WHERE k = 'mat'), '{2}', pg_temp.nth(2), '10:30', 3, 3, pg_temp.nth(2, 4), true)->>'created')::int = 2);
SELECT pg_temp.ok('and stores the clashing one as cancelled',
  EXISTS (SELECT 1 FROM class_sessions WHERE date = pg_temp.nth(2) AND start_time = '10:30' AND status = 'cancelled'));
SELECT pg_temp.ok('12 classes over two weekdays',
  (pg_temp.weekly((SELECT id FROM t WHERE k = 'yoga'), '{3,4}', pg_temp.nth(3), '18:00', 2, 2, pg_temp.nth(3) + 36)->>'created')::int = 12);
SELECT pg_temp.ok('the job stops at the last day', public.class_extend_all() = 0
  AND NOT EXISTS (SELECT 1 FROM class_sessions WHERE start_time = '18:00' AND date > pg_temp.nth(3) + 36));
-- a 12-class run keeps 12 after Thursday becomes Friday: ends_on moves too, so the job can put back the last date
SELECT pg_temp.ok('weekday change of the run', (public.class_change_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(3) + 1, '18:00'), false, 5, NULL, NULL, NULL, NULL)->>'success') = 'true');
DELETE FROM class_sessions WHERE id = pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(3) + 37, '18:00');
SELECT pg_temp.ok('the job puts the twelfth back', public.class_extend_all() = 1);
SELECT pg_temp.ok('still exactly 12', (SELECT count(*) FROM class_sessions WHERE start_time = '18:00' AND status = 'open') = 12
  AND public.class_extend_all() = 0);
-- a first day of today: today is in only if its start has not passed
SELECT pg_temp.ok('first day today', (pg_temp.weekly((SELECT id FROM t WHERE k = 'yoga'),
    ARRAY[EXTRACT(DOW FROM (now() AT TIME ZONE 'Asia/Kathmandu'))::int], (now() AT TIME ZONE 'Asia/Kathmandu')::date, '22:00', 2, 2,
    (now() AT TIME ZONE 'Asia/Kathmandu')::date + 7)->>'success') = 'true');
SELECT pg_temp.ok('today only before 22:00', EXISTS (SELECT 1 FROM class_sessions WHERE start_time = '22:00' AND date = (now() AT TIME ZONE 'Asia/Kathmandu')::date)
  = ((((now() AT TIME ZONE 'Asia/Kathmandu')::date + time '22:00') AT TIME ZONE 'Asia/Kathmandu') > now())
  AND EXISTS (SELECT 1 FROM class_sessions WHERE start_time = '22:00' AND date = (now() AT TIME ZONE 'Asia/Kathmandu')::date + 7));
SELECT pg_temp.refused('last day before the first class', 'END_DATE_INVALID', format($$SELECT pg_temp.weekly(%L, '{4}', %L, '19:30', 2, 2, %L)$$,
  (SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(3), pg_temp.nth(3)));
SELECT pg_temp.refused('over a year', 'END_DATE_INVALID', format($$SELECT pg_temp.weekly(%L, '{4}', %L, '19:30', 2, 2, %L)$$,
  (SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(4), pg_temp.nth(4) + 400));
SELECT pg_temp.ok('far first day', (pg_temp.weekly((SELECT id FROM t WHERE k = 'yoga'), '{0}', pg_temp.nth(0, 12), '12:00', 2, 2)->>'created')::int = 8);
SELECT pg_temp.ok('the job adds nothing before the first day', public.class_extend_all() = 0
  AND (SELECT min(date) FROM class_sessions WHERE start_time = '12:00') = pg_temp.nth(0, 12));

-- ── edit one date ──
SELECT pg_temp.ok('one date moved to another day', (public.class_change(pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1, 1), '07:00'),
  pg_temp.nth(1, 1) + 1, '07:00', '54600000-0000-0000-0000-000000000001', '54600000-0000-0000-0000-0000000e00a1', 8)->>'success') = 'true');
SELECT pg_temp.ok('other weeks alone, moved_at set, not added again', public.class_extend_all() = 0
  AND pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1, 2), '07:00') IS NOT NULL
  AND (SELECT moved_at IS NOT NULL AND slot_date = pg_temp.nth(1, 1) FROM class_sessions WHERE id = pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1, 1) + 1, '07:00')));

-- a time-only change for every Monday keeps the date that was moved to Tuesday on Tuesday
SELECT pg_temp.ok('time only keeps a moved day', (public.class_change_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1, 1) + 1, '07:00'), false, NULL, '06:00', NULL, NULL, NULL)->>'success') = 'true'
  AND pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1, 1) + 1, '06:00') IS NOT NULL);
SELECT public.class_change_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1, 1) + 1, '06:00'), false, NULL, '07:00', NULL, NULL, NULL);

-- ── weekly change: Monday 07:00 → Tuesday 09:00, with one cancelled and one moved date ──
SELECT public.class_cancel(pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1, 3), '07:00'), 'holiday');
SELECT pg_temp.ok('weekly change', (public.class_change_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1, 2), '07:00'), false, 2, '09:00', NULL, NULL, NULL)->>'success') = 'true');
SELECT pg_temp.ok('earlier dates unchanged', pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1), '07:00') IS NOT NULL);
SELECT pg_temp.ok('later dates are Tuesdays at 09:00', pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1, 2) + 1, '09:00') IS NOT NULL
  AND pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1, 2), '07:00') IS NULL);
SELECT pg_temp.ok('cancelled stays cancelled', (SELECT status FROM class_sessions WHERE service_id = (SELECT id FROM t WHERE k = 'yoga') AND date = pg_temp.nth(1, 3) AND start_time = '07:00') = 'cancelled');
SELECT pg_temp.ok('the job adds nothing inside the existing weeks', public.class_extend_all() = 0);
-- stop: the moved series has no other weekday, so "this weekday" ends it
SELECT public.class_stop_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1, 4) + 1, '09:00'), false, true);
SELECT pg_temp.ok('stopped from that date', NOT EXISTS (SELECT 1 FROM class_sessions WHERE start_time = '09:00' AND status = 'open' AND service_id = (SELECT id FROM t WHERE k = 'yoga') AND date >= pg_temp.nth(1, 4) + 1)
  AND pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(1, 2) + 1, '09:00') IS NOT NULL
  AND public.class_extend_all() = 0);

-- ── two weekdays: stop one, the other goes on; all days keep their own instructor ──
SELECT pg_temp.ok('Sat+Sun', (pg_temp.weekly((SELECT id FROM t WHERE k = 'yoga'), '{6,0}', pg_temp.nth(6), '15:00', 1, 1)->>'success') = 'true');
SELECT public.class_change_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(6), '15:00'), false, NULL, NULL, '54600000-0000-0000-0000-000000000002', NULL, NULL);
SELECT pg_temp.ok('all days, time only', (public.class_change_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(6), '15:00'), true, NULL, '15:30', NULL, NULL, NULL)->>'success') = 'true');
SELECT pg_temp.ok('all days keep their own instructor', (SELECT count(DISTINCT therapist_id) FROM class_sessions WHERE start_time = '15:30' AND status = 'open') = 2);
SELECT public.class_stop_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'yoga'), pg_temp.nth(6), '15:30'), false, true);
SELECT pg_temp.ok('Sundays go on', NOT EXISTS (SELECT 1 FROM class_sessions WHERE start_time = '15:30' AND status = 'open' AND EXTRACT(DOW FROM date) = 6)
  AND EXISTS (SELECT 1 FROM class_sessions WHERE start_time = '15:30' AND status = 'open' AND EXTRACT(DOW FROM date) = 0));
SELECT public.class_stop_weekly((SELECT id FROM class_sessions WHERE start_time = '15:30' AND status = 'open' ORDER BY date LIMIT 1), true, true);
SELECT pg_temp.ok('all stopped', NOT EXISTS (SELECT 1 FROM class_sessions WHERE start_time = '15:30' AND status = 'open') AND public.class_extend_all() = 0);

-- ── weekly spots against a date moved to a smaller studio (Studio C holds 8) ──
SELECT pg_temp.ok('Mondays 20:00 in Studio A', (pg_temp.weekly((SELECT id FROM t WHERE k = 'mat'), '{1}', pg_temp.nth(1), '20:00', 1, 1, pg_temp.nth(1, 1))->>'created')::int = 2);
SELECT pg_temp.ok('one date to Studio C', (public.class_change(pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(1, 1), '20:00'), pg_temp.nth(1, 1), '20:00',
  '54600000-0000-0000-0000-000000000001', '54600000-0000-0000-0000-0000000e00a3', 8)->>'success') = 'true');
SELECT pg_temp.ok('9 spots every Monday is refused for that date', (public.class_change_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(1), '20:00'),
  false, NULL, NULL, NULL, NULL, 9)->'clashes'->0->>'reason') = 'Studio holds only 8');
SELECT pg_temp.ok('and nothing is written', (SELECT count(*) = 2 AND bool_and(spots = 8 AND status = 'open') FROM class_sessions WHERE start_time = '20:00')
  AND (SELECT count(*) FROM class_schedules WHERE start_time = '20:00') = 1);

-- ── a stop or change from an EARLIER date reaches what an earlier weekly change moved onto a new schedule ──
-- open mat classes of Chandra between two times, from week 1
CREATE FUNCTION pg_temp.open_between(a time, b time) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.class_sessions WHERE therapist_id = '54600000-0000-0000-0000-000000000003' AND status = 'open'
    AND start_time BETWEEN a AND b AND date >= pg_temp.nth(1) $$;
-- one weekday: change from week 3, stop from week 1
SELECT pg_temp.weekly((SELECT id FROM t WHERE k = 'mat'), '{1}', pg_temp.nth(1), '05:00', 3, 3);
SELECT public.class_change_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(1, 2), '05:00'), false, NULL, '05:15', NULL, NULL, NULL);
SELECT public.class_stop_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(1), '05:00'), false, true);
SELECT pg_temp.ok('stop one weekday from week 1', pg_temp.open_between('05:00', '05:15') = 0 AND public.class_extend_all() = 0);
-- all days: change from week 3, end from week 1
SELECT pg_temp.weekly((SELECT id FROM t WHERE k = 'mat'), '{1,3}', pg_temp.nth(1), '06:00', 3, 3);
SELECT public.class_change_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(1, 2), '06:00'), true, NULL, '06:15', NULL, NULL, NULL);
SELECT public.class_stop_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(1), '06:00'), true, true);
SELECT pg_temp.ok('end all days from week 1', pg_temp.open_between('06:00', '06:15') = 0 AND public.class_extend_all() = 0);
-- change from week 3, then change from week 1: every later date takes the new time; a stop afterwards still reaches them all
SELECT pg_temp.weekly((SELECT id FROM t WHERE k = 'mat'), '{1}', pg_temp.nth(1), '07:00', 3, 3);
SELECT public.class_change_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(1, 2), '07:00'), false, NULL, '07:15', NULL, NULL, NULL);
SELECT public.class_change_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(1), '07:00'), false, NULL, '07:30', NULL, NULL, NULL);
SELECT pg_temp.ok('change from week 1 reaches every date', pg_temp.open_between('07:30', '07:30') = 8 AND pg_temp.open_between('07:00', '07:15') = 0 AND public.class_extend_all() = 0);
SELECT public.class_stop_weekly(pg_temp.sid((SELECT id FROM t WHERE k = 'mat'), pg_temp.nth(1), '07:30'), false, true);
SELECT pg_temp.ok('and a stop after that', pg_temp.open_between('07:00', '07:30') = 0 AND public.class_extend_all() = 0);

SELECT 'fitness-1: all passed';
ROLLBACK;
