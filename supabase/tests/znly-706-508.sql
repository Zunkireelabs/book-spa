-- ZNLY-706 (migration 508): rescheduling a 2+ staff booking carries every person to the new booking, each at their own offset, length and room.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ706 test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings) VALUES ('70600000-0000-0000-0000-00000000000a', 'ZZ706 A', 'ZZ706A', 'zz706-a', '{}'::jsonb);
INSERT INTO branches (id, name, org_id, is_active) VALUES ('70600000-0000-0000-0000-0000000000a1', 'ZZ706 A1', '70600000-0000-0000-0000-00000000000a', true);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('70600000-0000-0000-0000-0000000e0001', '70600000-0000-0000-0000-0000000000a1', 'ZZ706 Room 1', 1, true),
  ('70600000-0000-0000-0000-0000000e0002', '70600000-0000-0000-0000-0000000000a1', 'ZZ706 Room 2', 1, true),
  ('70600000-0000-0000-0000-0000000e0003', '70600000-0000-0000-0000-0000000000a1', 'ZZ706 Room 3', 1, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type) VALUES
  ('70600000-0000-0000-0000-0000000f0001', 'ZZ706 Two hours', 120, 3000, '70600000-0000-0000-0000-00000000000a', 'fixed');
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active) VALUES
  ('70600000-0000-0000-0000-000000000001', '70600000-0000-0000-0000-0000000000a1', 'ZZ One',   'Female', '70600000-0000-0000-0000-00000000000a', true),
  ('70600000-0000-0000-0000-000000000002', '70600000-0000-0000-0000-0000000000a1', 'ZZ Two',   'Female', '70600000-0000-0000-0000-00000000000a', true),
  ('70600000-0000-0000-0000-000000000003', '70600000-0000-0000-0000-0000000000a1', 'ZZ Three', 'Female', '70600000-0000-0000-0000-00000000000a', true);
INSERT INTO auth.users (id, email) VALUES ('70600000-0000-0000-0000-000000000102', 'zz706-2@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('70600000-0000-0000-0000-000000000102', 'zz706-2@example.test', 'ZZ Manager', 'manager', '70600000-0000-0000-0000-0000000000a1', '70600000-0000-0000-0000-00000000000a', 'email', 'all');

-- booking n: day = Nepal today + 20 + n, A (therapist `ther`) 17:00-19:00, room 1, Confirmed
CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 20 + n $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('70600000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.t(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('70600000-0000-0000-0000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.r(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('70600000-0000-0000-0000-0000000e000' || n)::uuid $$;
CREATE FUNCTION pg_temp.mk(n int, ther int, t time DEFAULT '17:00', dayn int DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_d date := pg_temp.day(COALESCE(dayn, n));
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time,
                        start_datetime, end_datetime, base_amount, discount_amount, final_amount, created_by, status, payment_status)
  VALUES (pg_temp.b(n), '70600000-0000-0000-0000-0000000000a1', pg_temp.r(1), '70600000-0000-0000-0000-0000000f0001', pg_temp.t(ther),
          'ZZ706 guest ' || n, '9800000706', v_d, t, t + interval '2 hours',
          (v_d + t) AT TIME ZONE 'Asia/Kathmandu', (v_d + t + interval '2 hours') AT TIME ZONE 'Asia/Kathmandu', 3000, 0, 3000,
          '70600000-0000-0000-0000-000000000102', 'Confirmed', 'unpaid');
END $$;
-- a person's own slice on a booking: start-end and room
CREATE FUNCTION pg_temp.sl(bk uuid, t int) RETURNS text LANGUAGE sql AS $$
  SELECT start_time || '-' || end_time || ' r=' || COALESCE(right(room_id::text, 1), '-') FROM booking_therapists WHERE booking_id = bk AND therapist_id = pg_temp.t(t) $$;
CREATE FUNCTION pg_temp.snap(bk uuid) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE((SELECT date::text || ' ' || start_time || '-' || end_time || ' ' || status::text || ' main=' || COALESCE(therapist_id::text, '-') || ' room=' || room_id FROM bookings WHERE id = bk), '') || ' | ' ||
         COALESCE((SELECT string_agg(right(therapist_id::text, 1) || '@' || start_time || '-' || end_time || '/' || COALESCE(right(room_id::text, 1), '-'), ',' ORDER BY therapist_id) FROM booking_therapists WHERE booking_id = bk), '-') $$;
-- Call reschedule_booking as the signed-in manager. Returns the new booking id.
CREATE FUNCTION pg_temp.rs(bk int, nd date, ns time, ther int, room int DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '70600000-0000-0000-0000-000000000102', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.reschedule_booking(pg_temp.b(bk), nd, ns, CASE WHEN ther IS NULL THEN NULL ELSE pg_temp.t(ther) END, CASE WHEN room IS NULL THEN NULL ELSE pg_temp.r(room) END, 'zz706 test');
  RESET ROLE;
  RETURN (r ->> 'id')::uuid;
END $$;
-- Expect a refusal whose message starts with `code` (or whose SQLSTATE is `code`); the original booking and its people must be unchanged.
CREATE FUNCTION pg_temp.no(label text, code text, bk int, nd date, ns time, ther int, room int DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE before text := pg_temp.snap(pg_temp.b(bk)); n_before int := (SELECT count(*) FROM bookings);
BEGIN
  BEGIN
    PERFORM pg_temp.rs(bk, nd, ns, ther, room);
    RAISE EXCEPTION 'FAIL %: expected %, it was saved', label, code;
  EXCEPTION WHEN others THEN
    RESET ROLE;
    IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
    IF SQLERRM NOT LIKE code || '%' AND SQLSTATE <> code THEN RAISE EXCEPTION 'FAIL %: expected %, got % (%)', label, code, SQLERRM, SQLSTATE; END IF;
  END;
  IF pg_temp.snap(pg_temp.b(bk)) <> before THEN RAISE EXCEPTION 'FAIL %: a refusal changed the booking: % -> %', label, before, pg_temp.snap(pg_temp.b(bk)); END IF;
  IF (SELECT count(*) FROM bookings) <> n_before THEN RAISE EXCEPTION 'FAIL %: a refusal left a new booking behind', label; END IF;
END $$;

-- 1: A 17-19 (main, room 1), B 18-19 in their own room 2.   2: same, but B is busy at the new time.   3: B's room is the booking's own room 1.
-- 4: midnight (B 16-19 starts before A).   5: one person only.   6: C is busy (other booking) at the new time - used with p_therapist_id checks.
SELECT pg_temp.mk(1, 1), pg_temp.mk(2, 1), pg_temp.mk(3, 1), pg_temp.mk(4, 1), pg_temp.mk(5, 1), pg_temp.mk(6, 1);
INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time, room_id) VALUES
  (pg_temp.b(1), pg_temp.t(2), '18:00', '19:00', pg_temp.r(2)),
  (pg_temp.b(2), pg_temp.t(2), '18:00', '19:00', pg_temp.r(2)),
  (pg_temp.b(3), pg_temp.t(2), '18:00', '19:00', pg_temp.r(1)),
  (pg_temp.b(4), pg_temp.t(2), '16:00', '19:00', NULL),
  (pg_temp.b(6), pg_temp.t(2), '18:00', '19:00', NULL);
-- B has another booking on day 2 at 15:00-17:00 (a booking of their own, they are its main person): the new time for booking 2 is 14:00 (B 15-16)
SELECT pg_temp.mk(7, 2, '15:00', 2);
-- the original of booking 5 has a single person
-- a combo line on booking 6 (read-only check: does a reschedule keep it?)

DO $$
DECLARE v_new uuid; v_cols text;
BEGIN
  -- AC1: A 17-19 + B 18-19 moved to 14:00 -> A 14-16, B 15-16 in their own room; the old booking is Cancelled.
  v_new := pg_temp.rs(1, pg_temp.day(1), '14:00', 1);
  ASSERT pg_temp.sl(v_new, 1) = '14:00:00-16:00:00 r=-', 'AC1 A keeps the booking time ' || pg_temp.snap(v_new);
  ASSERT pg_temp.sl(v_new, 2) = '15:00:00-16:00:00 r=2', 'AC1 B keeps offset, length and room ' || pg_temp.snap(v_new);
  ASSERT (SELECT count(*) FROM booking_therapists WHERE booking_id = v_new) = 2, 'AC1 two people';
  ASSERT (SELECT status FROM bookings WHERE id = pg_temp.b(1)) = 'Cancelled', 'AC1 old booking cancelled';
  ASSERT (SELECT start_time || '-' || end_time FROM bookings WHERE id = v_new) = '14:00:00-16:00:00', 'AC1 new booking time';
  ASSERT (SELECT availability_override_reason FROM booking_therapists WHERE booking_id = v_new AND therapist_id = pg_temp.t(2)) IS NULL, 'AC1 no override left on the row';

  -- Room rule: B was in the booking's own room 1; a new room 3 is named -> B follows to room 3. A person in their own room 2 keeps room 2 (AC1 above).
  v_new := pg_temp.rs(3, pg_temp.day(3), '14:00', 1, 3);
  ASSERT pg_temp.sl(v_new, 2) = '15:00:00-16:00:00 r=3', 'ROOM B follows the booking to room 3 ' || pg_temp.snap(v_new);
  ASSERT (SELECT room_id FROM bookings WHERE id = v_new) = pg_temp.r(3), 'ROOM new booking in room 3';

  -- AC5: a one-person reschedule works as before: one junction row, the old one Cancelled.
  v_new := pg_temp.rs(5, pg_temp.day(5), '14:00', 1);
  ASSERT (SELECT count(*) FROM booking_therapists WHERE booking_id = v_new) = 1, 'AC5 one person';
  ASSERT pg_temp.sl(v_new, 1) = '14:00:00-16:00:00 r=-', 'AC5 the person ' || pg_temp.snap(v_new);
  ASSERT (SELECT status FROM bookings WHERE id = pg_temp.b(5)) = 'Cancelled', 'AC5 old cancelled';

  -- A new MAIN person who is not on the booking: the old main is replaced, the extra person is kept.
  v_new := pg_temp.rs(6, pg_temp.day(6), '14:00', 3);
  ASSERT pg_temp.sl(v_new, 3) = '14:00:00-16:00:00 r=-', 'MAIN new main takes the booking time ' || pg_temp.snap(v_new);
  ASSERT pg_temp.sl(v_new, 2) = '15:00:00-16:00:00 r=-', 'MAIN extra person kept ' || pg_temp.snap(v_new);
  ASSERT pg_temp.sl(v_new, 1) IS NULL, 'MAIN the replaced main is not carried';
END $$;

-- AC2: B is busy at the new time (B 15-17 on the same day) -> the whole call fails, the original is untouched.
UPDATE bookings SET room_id = pg_temp.r(3), date = pg_temp.day(2), start_datetime = (pg_temp.day(2) + start_time) AT TIME ZONE 'Asia/Kathmandu', end_datetime = (pg_temp.day(2) + end_time) AT TIME ZONE 'Asia/Kathmandu' WHERE id = pg_temp.b(7);
SELECT pg_temp.no('AC2 B busy', '23P01', 2, pg_temp.day(2), '14:00', 1);

-- AC3: a slice that would start before 00:00 / end past midnight is refused, nothing written. (B 16-19 starts 1h before A: A at 00:30 puts B at 23:30 the day before.)
SELECT pg_temp.no('AC3 before midnight', 'P0706', 4, pg_temp.day(4), '00:30', 1);
SELECT pg_temp.no('AC3 past midnight', 'P0706', 4, pg_temp.day(4), '23:00', 1);

-- AC4: the new main person is already an extra person on the booking -> refused, nothing written.
SELECT pg_temp.no('AC4 main is an extra', 'P0707', 4, pg_temp.day(4), '14:00', 2);

-- Combo (read-only check, answered by the output below): does the copy keep booking_combo_items lines?
DO $$
DECLARE v_new uuid; v_cols text; v_before int; v_after int;
BEGIN
  SELECT string_agg(column_name, ',') INTO v_cols FROM information_schema.columns WHERE table_name = 'booking_combo_items' AND is_nullable = 'NO' AND column_default IS NULL;
  RAISE NOTICE 'combo required columns: %', v_cols;
END $$;

ROLLBACK;
\echo 'ZNLY-706 508: ALL PASSED'
