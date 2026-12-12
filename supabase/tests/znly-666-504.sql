-- ZNLY-666 (migration 504): assign_booking_staff takes p_expected (compare-on-write) and the TIME of a shared move (p_new_date, p_new_start).
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ666 test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings) VALUES ('66600000-0000-0000-0000-00000000000a', 'ZZ666 A', 'ZZ666A', 'zz666-a', '{}'::jsonb);
INSERT INTO branches (id, name, org_id, is_active) VALUES ('66600000-0000-0000-0000-0000000000a1', 'ZZ666 A1', '66600000-0000-0000-0000-00000000000a', true);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('66600000-0000-0000-0000-0000000e0001', '66600000-0000-0000-0000-0000000000a1', 'ZZ666 Room 1', 1, true),
  ('66600000-0000-0000-0000-0000000e0002', '66600000-0000-0000-0000-0000000000a1', 'ZZ666 Room 2', 1, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type) VALUES
  ('66600000-0000-0000-0000-0000000f0001', 'ZZ666 Fixed', 60, 1500, '66600000-0000-0000-0000-00000000000a', 'fixed');
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active) VALUES
  ('66600000-0000-0000-0000-000000000001', '66600000-0000-0000-0000-0000000000a1', 'ZZ One',   'Female', '66600000-0000-0000-0000-00000000000a', true),
  ('66600000-0000-0000-0000-000000000002', '66600000-0000-0000-0000-0000000000a1', 'ZZ Two',   'Female', '66600000-0000-0000-0000-00000000000a', true),
  ('66600000-0000-0000-0000-000000000003', '66600000-0000-0000-0000-0000000000a1', 'ZZ Three', 'Female', '66600000-0000-0000-0000-00000000000a', true);
INSERT INTO auth.users (id, email) SELECT ('66600000-0000-0000-0000-00000000010' || n)::uuid, 'zz666-' || n || '@example.test' FROM generate_series(1, 4) n;
-- 101 staff, 102 manager, 103 admin, 104 viewer (admin_viewer: reads only)
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('66600000-0000-0000-0000-000000000101', 'zz666-1@example.test', 'ZZ Staff',   'staff',        '66600000-0000-0000-0000-0000000000a1', '66600000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('66600000-0000-0000-0000-000000000102', 'zz666-2@example.test', 'ZZ Manager', 'manager',      '66600000-0000-0000-0000-0000000000a1', '66600000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('66600000-0000-0000-0000-000000000103', 'zz666-3@example.test', 'ZZ Admin',   'admin',        '66600000-0000-0000-0000-0000000000a1', '66600000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('66600000-0000-0000-0000-000000000104', 'zz666-4@example.test', 'ZZ Viewer',  'admin_viewer', '66600000-0000-0000-0000-0000000000a1', '66600000-0000-0000-0000-00000000000a', 'email', 'all');

-- booking n: day = today + 20 + n, 11:00-12:00 unless said; main person ther (1..3), room 1
CREATE FUNCTION pg_temp.mk(n int, ther int, t time DEFAULT '11:00', st text DEFAULT 'Confirmed', room int DEFAULT 1) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := ('66600000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid;
        v_d date := (now() AT TIME ZONE 'Asia/Kathmandu')::date + CASE WHEN n IN (5, 14) THEN 0 ELSE 20 + n END;   -- 5 is started: only today may be
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time,
                        start_datetime, end_datetime, base_amount, discount_amount, final_amount, created_by, status, payment_status)
  VALUES (v_id, '66600000-0000-0000-0000-0000000000a1', ('66600000-0000-0000-0000-0000000e000' || room)::uuid, '66600000-0000-0000-0000-0000000f0001',
          ('66600000-0000-0000-0000-00000000000' || ther)::uuid, 'ZZ666 guest ' || n, '9800000666', v_d, t, t + interval '1 hour',
          (v_d + t) AT TIME ZONE 'Asia/Kathmandu', (v_d + t + interval '1 hour') AT TIME ZONE 'Asia/Kathmandu', 1500, 0, 1500,
          '66600000-0000-0000-0000-000000000102', st::booking_status, 'unpaid');
  RETURN v_id;
END $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('66600000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.t(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('66600000-0000-0000-0000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.seen(bk int) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('date', date, 'start_time', start_time, 'end_time', end_time, 'therapist_id', therapist_id, 'room_id', room_id, 'status', status, 'payment_status', payment_status)
    FROM bookings WHERE id = pg_temp.b(bk) $$;
CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + CASE WHEN n IN (5, 14) THEN 0 ELSE 20 + n END $$;
-- Everything the move writes, in one string.
CREATE FUNCTION pg_temp.snap(bk int) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE((SELECT date::text || ' ' || start_time || '-' || end_time || ' main=' || COALESCE(therapist_id::text, '-') FROM bookings WHERE id = pg_temp.b(bk)), '') || ' | ' ||
         COALESCE((SELECT string_agg(right(therapist_id::text, 1) || '@' || start_time || '-' || end_time, ',' ORDER BY therapist_id) FROM booking_therapists WHERE booking_id = pg_temp.b(bk)), '-') $$;
-- Call as a signed-in user; p_new_start / p_new_date / p_expected optional.
CREATE FUNCTION pg_temp.go(u int, bk int, ids uuid[], expected jsonb DEFAULT NULL, nd date DEFAULT NULL, ns time DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '66600000-0000-0000-0000-000000000' || (100 + u), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.assign_booking_staff(pg_temp.b(bk), ids, false, NULL, NULL, false, NULL, false, NULL, NULL, expected, nd, ns);
  RESET ROLE;
  RETURN r;
END $$;
-- Expect a refusal whose message starts with `code` (or whose SQLSTATE is `code`); the snapshot must be unchanged.
CREATE FUNCTION pg_temp.no(label text, code text, u int, bk int, ids uuid[], expected jsonb DEFAULT NULL, nd date DEFAULT NULL, ns time DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE before text := pg_temp.snap(bk);
BEGIN
  BEGIN
    PERFORM pg_temp.go(u, bk, ids, expected, nd, ns);
    RAISE EXCEPTION 'FAIL %: expected %, it was saved', label, code;
  EXCEPTION WHEN others THEN
    RESET ROLE;
    IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
    IF SQLERRM NOT LIKE code || '%' AND SQLSTATE <> code THEN RAISE EXCEPTION 'FAIL %: expected %, got % (%)', label, code, SQLERRM, SQLSTATE; END IF;
  END;
  IF pg_temp.snap(bk) <> before THEN RAISE EXCEPTION 'FAIL %: a refusal changed the booking: % -> %', label, before, pg_temp.snap(bk); END IF;
END $$;

-- 1: shared, people with their OWN times (T1 11:00-12:00, T2 11:15-11:45).  2..: single / paid / in-progress / clash cases.
SELECT pg_temp.mk(1, 1), pg_temp.mk(2, 1), pg_temp.mk(3, 1), pg_temp.mk(4, 1), pg_temp.mk(5, 1), pg_temp.mk(6, 1),
       pg_temp.mk(7, 1, '11:00', 'Confirmed', 2), pg_temp.mk(8, 1), pg_temp.mk(9, 1);
UPDATE bookings SET status = 'In-Progress' WHERE id = pg_temp.b(5);
DELETE FROM booking_therapists WHERE booking_id = pg_temp.b(1);   -- a booking's insert already made the main person's row
INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time) VALUES
  (pg_temp.b(1), pg_temp.t(1), '11:00', '12:00'), (pg_temp.b(1), pg_temp.t(2), '11:15', '11:45');
INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (pg_temp.b(3), 1500, 'Cash', '66600000-0000-0000-0000-000000000102');

-- ===== compare-on-write (p_expected) =====
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.no('E1 stale end_time', 'BOOKING_CHANGED', 2, 2, ARRAY[pg_temp.t(2)], jsonb_set(pg_temp.seen(2), '{end_time}', '"12:15:00"'));
  PERFORM pg_temp.no('E2 stale therapist', 'BOOKING_CHANGED', 2, 2, ARRAY[pg_temp.t(2)], jsonb_set(pg_temp.seen(2), '{therapist_id}', to_jsonb(pg_temp.t(3)::text)));
  PERFORM pg_temp.no('E3 stale status', 'BOOKING_CHANGED', 3, 2, ARRAY[pg_temp.t(2)], jsonb_set(pg_temp.seen(2), '{status}', '"Pending"'));
  r := pg_temp.go(2, 2, ARRAY[pg_temp.t(2)], pg_temp.seen(2));
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(2)) = pg_temp.t(2), 'E4 fresh p_expected saves';
  r := pg_temp.go(2, 2, ARRAY[pg_temp.t(3)]);   -- no p_expected = the old behaviour
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(2)) = pg_temp.t(3), 'E5 NULL p_expected = old behaviour';
  -- a time-of-day written with seconds, and a date, are compared as the app sends them (raw row values)
  r := pg_temp.go(1, 4, ARRAY[pg_temp.t(2)], pg_temp.seen(4));
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(4)) = pg_temp.t(2), 'E6 staff role, fresh';
  r := pg_temp.go(3, 6, ARRAY[pg_temp.t(2)], pg_temp.seen(6));
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(6)) = pg_temp.t(2), 'E7 admin, fresh';
END $$;

-- ===== staff AND time in one call =====
DO $$
DECLARE r jsonb;
BEGIN
  -- booking 1: T1 + T2 (own times); move to 14:00 and replace T1 with T3: the booking and everyone shift +3 h, each keeps their own length; T3 takes the booking's own time.
  r := pg_temp.go(2, 1, ARRAY[pg_temp.t(3), pg_temp.t(2)], pg_temp.seen(1), pg_temp.day(1), '14:00');
  ASSERT (SELECT start_time || '-' || end_time FROM bookings WHERE id = pg_temp.b(1)) = '14:00:00-15:00:00', 'M1 booking time ' || pg_temp.snap(1);
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(1)) = pg_temp.t(3), 'M2 main person';
  ASSERT (SELECT start_time || '-' || end_time FROM booking_therapists WHERE booking_id = pg_temp.b(1) AND therapist_id = pg_temp.t(2)) = '14:15:00-14:45:00', 'M3 T2 keeps their own 30 min, shifted ' || pg_temp.snap(1);
  ASSERT (SELECT start_time || '-' || end_time FROM booking_therapists WHERE booking_id = pg_temp.b(1) AND therapist_id = pg_temp.t(3)) = '14:00:00-15:00:00', 'M4 the new person takes the booking time ' || pg_temp.snap(1);
  -- the same time again = people only (nothing else moves)
  PERFORM pg_temp.go(2, 1, ARRAY[pg_temp.t(1), pg_temp.t(2)], pg_temp.seen(1), pg_temp.day(1), '14:00');
  ASSERT (SELECT start_time FROM bookings WHERE id = pg_temp.b(1)) = '14:00', 'M5 same time: unchanged';
  -- another day too
  PERFORM pg_temp.go(2, 8, ARRAY[pg_temp.t(2)], pg_temp.seen(8), pg_temp.day(8) + 1, '10:00');
  ASSERT (SELECT date FROM bookings WHERE id = pg_temp.b(8)) = pg_temp.day(8) + 1, 'M6 date moves with the time';
END $$;

-- ===== refusals leave nothing behind =====
DO $$
BEGIN
  PERFORM pg_temp.no('R1 paid booking moved in time', 'BOOKING_IMMUTABLE', 2, 3, ARRAY[pg_temp.t(2)], NULL, pg_temp.day(3), '15:00');
  PERFORM pg_temp.no('R2 in-progress booking moved in time', 'BOOKING_IN_PROGRESS', 2, 5, ARRAY[pg_temp.t(2)], NULL, pg_temp.day(5), '15:00');
  PERFORM pg_temp.no('R3 past midnight', 'BOOKING_CROSSES_MIDNIGHT', 2, 9, ARRAY[pg_temp.t(2)], NULL, pg_temp.day(9), '23:30');
  PERFORM pg_temp.no('R4 viewer', 'LINE_EDIT_FORBIDDEN', 4, 9, ARRAY[pg_temp.t(2)], pg_temp.seen(9), pg_temp.day(9), '15:00');
  PERFORM pg_temp.no('R5 viewer, people only', 'LINE_EDIT_FORBIDDEN', 4, 9, ARRAY[pg_temp.t(2)]);
  -- people-only swap on a PAID booking still works (no time change = no reschedule rule)
  PERFORM pg_temp.go(2, 3, ARRAY[pg_temp.t(2)], pg_temp.seen(3));
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(3)) = pg_temp.t(2), 'R6 paid, people only: saved';
  PERFORM pg_temp.go(2, 3, ARRAY[pg_temp.t(3)], pg_temp.seen(3), pg_temp.day(3), '11:00');   -- same time sent along by the app
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(3)) = pg_temp.t(3), 'R7 paid, same time sent: still people only';
END $$;

-- ===== room and staff clash are judged at the NEW time =====
-- booking 7 (room 2, T1) sits at 11:00 on its day.  Move booking 6 (room 1) onto 7's day at 11:00 with room 2? No: rooms are the booking's own; use a room clash by
-- putting booking 10 in room 1 at 16:00 on booking 6's day, then moving 6 to 16:00.
SELECT pg_temp.mk(10, 3, '16:00');
UPDATE bookings SET date = pg_temp.day(6) WHERE id = pg_temp.b(10);
DO $$
BEGIN
  -- room 1 capacity 1: 10 holds 16:00-17:00 on 6's day, so 6 (room 1) cannot move to 16:00 there
  PERFORM pg_temp.no('C1 room clash at the new time', 'P0003', 2, 6, ARRAY[pg_temp.t(2)], NULL, pg_temp.day(6), '16:00');
  -- staff clash: T3 is on booking 10 at 16:00; booking 6 (room 1) asking for T3 at 16:00 is refused by the staff guard when overlap is not allowed
  UPDATE organizations SET allow_staff_overlap = false WHERE id = '66600000-0000-0000-0000-00000000000a';
  PERFORM pg_temp.no('C3 staff double booking at the new time (overlap off)', '23P01', 2, 7, ARRAY[pg_temp.t(3)], NULL, pg_temp.day(6), '16:00');
END $$;

-- with overlap ALLOWED (stamped on a booking when it is created) the same move is saved
UPDATE organizations SET allow_staff_overlap = true WHERE id = '66600000-0000-0000-0000-00000000000a';
SELECT pg_temp.mk(11, 3, '16:00'), pg_temp.mk(12, 1, '09:00', 'Confirmed', 2);
UPDATE bookings SET date = pg_temp.day(11) WHERE id = pg_temp.b(12);
DO $$
BEGIN
  PERFORM pg_temp.go(2, 12, ARRAY[pg_temp.t(3)], NULL, pg_temp.day(11), '16:00');
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(12)) = pg_temp.t(3) AND (SELECT start_time FROM bookings WHERE id = pg_temp.b(12)) = '16:00', 'C2 allow_staff_overlap=true saves the double booking';
END $$;

-- ===== CodeRabbit on #601 (migration 506): date-only is a move; people-only leaves the end alone; a move keeps the booked length =====
SELECT pg_temp.mk(13, 1), pg_temp.mk(14, 1, '15:00');
UPDATE bookings SET status = 'In-Progress' WHERE id = pg_temp.b(14);
DO $$
BEGIN
  PERFORM pg_temp.no('D1 date only on a PAID booking', 'BOOKING_IMMUTABLE', 2, 3, ARRAY[pg_temp.t(3)], NULL, pg_temp.day(3) + 30, NULL);
  PERFORM pg_temp.no('D2 date only on an IN-PROGRESS booking', 'BOOKING_IN_PROGRESS', 2, 14, ARRAY[pg_temp.t(2)], NULL, pg_temp.day(14) + 30, NULL);
  -- the service is made longer AFTER the booking was made (60 -> 90): a people-only call leaves the booking's end alone
  UPDATE services SET duration_minutes = 90 WHERE id = '66600000-0000-0000-0000-0000000f0001';
  PERFORM pg_temp.go(2, 13, ARRAY[pg_temp.t(2)], pg_temp.seen(13));
  ASSERT (SELECT end_time FROM bookings WHERE id = pg_temp.b(13)) = '12:00', 'L1 people only: booking end untouched ' || pg_temp.snap(13);
  ASSERT (SELECT end_time FROM booking_therapists WHERE booking_id = pg_temp.b(13) AND therapist_id = pg_temp.t(2)) = '12:00', 'L2 people only: the new person ends with the booking ' || pg_temp.snap(13);
  PERFORM pg_temp.go(2, 13, ARRAY[pg_temp.t(3)], pg_temp.seen(13), pg_temp.day(13) + 30, '13:00');
  ASSERT (SELECT start_time || '-' || end_time FROM bookings WHERE id = pg_temp.b(13)) = '13:00:00-14:30:00', 'L3 a move takes the end the compute trigger stores (current service length, as reschedule_booking) ' || pg_temp.snap(13);
  ASSERT (SELECT end_datetime FROM bookings WHERE id = pg_temp.b(13)) = ((pg_temp.day(13) + 30 + time '14:30') AT TIME ZONE 'Asia/Kathmandu'), 'L4 end_datetime follows';
  ASSERT (SELECT start_time || '-' || end_time FROM booking_therapists WHERE booking_id = pg_temp.b(13) AND therapist_id = pg_temp.t(3)) = '13:00:00-14:30:00', 'L5 junction row agrees with the booking ' || pg_temp.snap(13);
  UPDATE services SET duration_minutes = 60 WHERE id = '66600000-0000-0000-0000-0000000f0001';
END $$;

-- ===== a move next to a neighbour, service lengthened since booking: judged on the end the booking will really have (one write, same as reschedule) =====
SELECT pg_temp.mk(15, 1), pg_temp.mk(16, 2, '15:00');
UPDATE bookings SET date = pg_temp.day(15) + 40 WHERE id = pg_temp.b(16);   -- the neighbour: that day, 15:00-16:00, same room 1
DO $$
BEGIN
  UPDATE services SET duration_minutes = 90 WHERE id = '66600000-0000-0000-0000-0000000f0001';
  -- 14:00 + 90 min runs into the 15:00 neighbour: refused, nothing changed (the same answer reschedule_booking gives)
  PERFORM pg_temp.no('N1 move whose real end hits the neighbour', 'P0003', 2, 15, ARRAY[pg_temp.t(3)], pg_temp.seen(15), pg_temp.day(15) + 40, '14:00');
  -- 13:00 + 90 min ends at 14:30, before the neighbour: saved
  PERFORM pg_temp.go(2, 15, ARRAY[pg_temp.t(3)], pg_temp.seen(15), pg_temp.day(15) + 40, '13:00');
  ASSERT (SELECT start_time || '-' || end_time FROM bookings WHERE id = pg_temp.b(15)) = '13:00:00-14:30:00', 'N2 fits before the neighbour ' || pg_temp.snap(15);
  UPDATE services SET duration_minutes = 60 WHERE id = '66600000-0000-0000-0000-0000000f0001';
END $$;

-- ===== old 10-argument callers still resolve (znly-618 / 615 style) =====
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '66600000-0000-0000-0000-000000000102', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.assign_booking_staff(pg_temp.b(9), ARRAY[pg_temp.t(2)], false, NULL, NULL, false, NULL, false, NULL, NULL);
  RESET ROLE;
  ASSERT (r->>'success')::boolean, 'O1 the 10-argument call still works';
  ASSERT (SELECT count(*) FROM pg_proc WHERE proname = 'assign_booking_staff') = 1, 'O2 one signature only';
END $$;

-- ===== grants =====
DO $$
BEGIN
  ASSERT NOT has_function_privilege('anon', 'assign_booking_staff(uuid,uuid[],boolean,uuid,jsonb,boolean,text,boolean,text,text,jsonb,date,time)', 'EXECUTE'), 'G1 anon cannot call it';
  ASSERT has_function_privilege('authenticated', 'assign_booking_staff(uuid,uuid[],boolean,uuid,jsonb,boolean,text,boolean,text,text,jsonb,date,time)', 'EXECUTE'), 'G2 signed-in users can';
END $$;

ROLLBACK;
\echo 'ZNLY-666 504: ALL PASSED'
