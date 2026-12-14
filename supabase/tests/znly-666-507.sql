-- ZNLY-666 (migration 507): a newcomer takes the slice and room of the person they replace, never the whole booking time.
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

-- slice(bk, t) = the person's own start-end and room
CREATE FUNCTION pg_temp.sl(bk int, t int) RETURNS text LANGUAGE sql AS $$
  SELECT start_time || '-' || end_time || ' r=' || COALESCE(right(room_id::text, 1), '-') FROM booking_therapists WHERE booking_id = pg_temp.b(bk) AND therapist_id = pg_temp.t(t) $$;
-- staggered 13:00-15:00: A=T1 13:00-15:00 (main), B=T2 14:00-15:00 in room 2
SELECT pg_temp.mk(1, 1, '13:00'), pg_temp.mk(2, 1, '13:00'), pg_temp.mk(3, 1, '13:00'), pg_temp.mk(4, 1, '13:00'), pg_temp.mk(5, 1, '13:00');
UPDATE bookings SET end_time = '15:00', end_datetime = (date + time '15:00') AT TIME ZONE 'Asia/Kathmandu' WHERE id IN (pg_temp.b(1), pg_temp.b(2), pg_temp.b(3), pg_temp.b(4), pg_temp.b(5));
DELETE FROM booking_therapists WHERE booking_id IN (pg_temp.b(1), pg_temp.b(2), pg_temp.b(3), pg_temp.b(4), pg_temp.b(5));
INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time, room_id) VALUES
  (pg_temp.b(1), pg_temp.t(1), '13:00', '15:00', NULL), (pg_temp.b(1), pg_temp.t(2), '14:00', '15:00', '66600000-0000-0000-0000-0000000e0002'),
  (pg_temp.b(2), pg_temp.t(1), '13:00', '15:00', NULL), (pg_temp.b(2), pg_temp.t(2), '14:00', '15:00', NULL),
  (pg_temp.b(3), pg_temp.t(1), '13:00', '15:00', NULL), (pg_temp.b(3), pg_temp.t(2), '14:00', '15:00', NULL),
  (pg_temp.b(4), pg_temp.t(1), '13:00', '15:00', NULL), (pg_temp.b(4), pg_temp.t(2), '14:00', '15:00', NULL),
  (pg_temp.b(5), pg_temp.t(1), '13:00', '15:00', NULL), (pg_temp.b(5), pg_temp.t(2), '14:00', '15:00', NULL);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active) VALUES
  ('66600000-0000-0000-0000-000000000004', '66600000-0000-0000-0000-0000000000a1', 'ZZ Four', 'Female', '66600000-0000-0000-0000-00000000000a', true);
UPDATE organizations SET allow_staff_overlap = true WHERE id = '66600000-0000-0000-0000-00000000000a';

DO $$
BEGIN
  -- QE case: drag B to C: C gets B's 14:00-15:00 and B's room; A untouched; booking unchanged.
  PERFORM pg_temp.go(2, 1, ARRAY[pg_temp.t(1), pg_temp.t(3)], pg_temp.seen(1));
  ASSERT pg_temp.sl(1, 3) = '14:00:00-15:00:00 r=2', 'Q1 C takes B''s slice and room ' || pg_temp.snap(1);
  ASSERT pg_temp.sl(1, 1) = '13:00:00-15:00:00 r=-', 'Q2 A untouched ' || pg_temp.snap(1);
  ASSERT (SELECT start_time || '-' || end_time FROM bookings WHERE id = pg_temp.b(1)) = '13:00:00-15:00:00', 'Q3 booking time unchanged';
  ASSERT (SELECT count(*) FROM booking_therapists WHERE booking_id = pg_temp.b(1)) = 2, 'Q4 two people';
  -- a room override for the newcomer still wins
  PERFORM pg_temp.go(2, 1, ARRAY[pg_temp.t(1), pg_temp.t(2)]);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '66600000-0000-0000-0000-000000000102', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.assign_booking_staff(pg_temp.b(1), ARRAY[pg_temp.t(1), pg_temp.t(3)], false, NULL, jsonb_build_object(pg_temp.t(3)::text, '66600000-0000-0000-0000-0000000e0001'));
  RESET ROLE;
  ASSERT pg_temp.sl(1, 3) = '14:00:00-15:00:00 r=1', 'Q5 override room wins, time still the departed slice ' || pg_temp.snap(1);

  -- swap of the MAIN person: new main keeps the booking time, room NULL
  PERFORM pg_temp.go(2, 2, ARRAY[pg_temp.t(3), pg_temp.t(2)]);
  ASSERT pg_temp.sl(2, 3) = '13:00:00-15:00:00 r=-', 'S1 new main takes the booking time ' || pg_temp.snap(2);
  ASSERT pg_temp.sl(2, 2) = '14:00:00-15:00:00 r=-', 'S2 B untouched ' || pg_temp.snap(2);

  -- pure add: the booking's own time
  PERFORM pg_temp.go(2, 3, ARRAY[pg_temp.t(1), pg_temp.t(2), pg_temp.t(3)]);
  ASSERT pg_temp.sl(3, 3) = '13:00:00-15:00:00 r=-', 'A1 pure add takes the booking time ' || pg_temp.snap(3);
  ASSERT pg_temp.sl(3, 2) = '14:00:00-15:00:00 r=-', 'A2 B untouched';

  -- 3 people (A 13-15, B 14-15, C 13:30-14:30): swap the middle one B -> D, in a scrambled list
  PERFORM pg_temp.go(2, 3, ARRAY[pg_temp.t(1), pg_temp.t(2)]);   -- back to A, B
  INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time, assigned_at) VALUES (pg_temp.b(3), pg_temp.t(3), '13:30', '14:30', now() + interval '1 minute');
  PERFORM pg_temp.go(2, 3, ARRAY[pg_temp.t(3), pg_temp.t(4), pg_temp.t(1)]);
  ASSERT pg_temp.sl(3, 4) = '14:00:00-15:00:00 r=-', 'M1 D takes B''s slice ' || pg_temp.snap(3);
  ASSERT pg_temp.sl(3, 3) = '13:30:00-14:30:00 r=-', 'M2 C unchanged ' || pg_temp.snap(3);
  ASSERT pg_temp.sl(3, 1) = '13:00:00-15:00:00 r=-', 'M3 A unchanged';

  -- consolidation: the target is already on the booking: nobody new, every slice unchanged
  PERFORM pg_temp.go(2, 4, ARRAY[pg_temp.t(2)]);
  ASSERT pg_temp.sl(4, 2) = '14:00:00-15:00:00 r=-', 'K1 slice unchanged ' || pg_temp.snap(4);
  ASSERT (SELECT count(*) FROM booking_therapists WHERE booking_id = pg_temp.b(4)) = 1, 'K2 one person';

  -- two swapped at once: departed in server order (main A, then B) meet newcomers in new-list order (C, D)
  PERFORM pg_temp.go(2, 5, ARRAY[pg_temp.t(3), pg_temp.t(4)]);
  ASSERT pg_temp.sl(5, 3) = '13:00:00-15:00:00 r=-', 'P1 main newcomer takes the booking time ' || pg_temp.snap(5);
  ASSERT pg_temp.sl(5, 4) = '14:00:00-15:00:00 r=-', 'P2 second newcomer takes B''s slice ' || pg_temp.snap(5);
END $$;

ROLLBACK;
\echo 'ZNLY-666 507: ALL PASSED'
