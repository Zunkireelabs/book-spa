-- ZNLY-618 (migration 493): assign_booking_staff(...) — a booking's staff change is ONE all-or-nothing database call.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ618 test fixture', true);

-- ---------- fixtures ----------
-- org A (availability switch OFF): branches A1, A2.  org C (switch ON): branch C1.  org B: another tenant.
INSERT INTO organizations (id, name, code, slug, settings) VALUES
  ('61800000-0000-0000-0000-00000000000a', 'ZZ618 A', 'ZZ618A', 'zz618-a', '{}'::jsonb),
  ('61800000-0000-0000-0000-00000000000b', 'ZZ618 B', 'ZZ618B', 'zz618-b', '{}'::jsonb),
  ('61800000-0000-0000-0000-00000000000c', 'ZZ618 C', 'ZZ618C', 'zz618-c', '{}'::jsonb);
UPDATE organizations SET enforce_staff_availability = true WHERE id = '61800000-0000-0000-0000-00000000000c';
INSERT INTO branches (id, name, org_id, is_active) VALUES
  ('61800000-0000-0000-0000-0000000000a1', 'ZZ618 A1', '61800000-0000-0000-0000-00000000000a', true),
  ('61800000-0000-0000-0000-0000000000a2', 'ZZ618 A2', '61800000-0000-0000-0000-00000000000a', true),
  ('61800000-0000-0000-0000-0000000000b1', 'ZZ618 B1', '61800000-0000-0000-0000-00000000000b', true),
  ('61800000-0000-0000-0000-0000000000c1', 'ZZ618 C1', '61800000-0000-0000-0000-00000000000c', true);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('61800000-0000-0000-0000-0000000e0001', '61800000-0000-0000-0000-0000000000a1', 'ZZ618 Room 1', 9, true),
  ('61800000-0000-0000-0000-0000000e0002', '61800000-0000-0000-0000-0000000000a1', 'ZZ618 Room 2', 9, true),
  ('61800000-0000-0000-0000-0000000e0003', '61800000-0000-0000-0000-0000000000a2', 'ZZ618 Room A2', 9, true),
  ('61800000-0000-0000-0000-0000000e0004', '61800000-0000-0000-0000-0000000000a1', 'ZZ618 Room off', 9, false),
  ('61800000-0000-0000-0000-0000000e0005', '61800000-0000-0000-0000-0000000000c1', 'ZZ618 Room C', 9, true);
INSERT INTO price_tiers (id, org_id, name) VALUES
  ('61800000-0000-0000-0000-0000000d0001', '61800000-0000-0000-0000-00000000000a', 'Master'),
  ('61800000-0000-0000-0000-0000000d0002', '61800000-0000-0000-0000-00000000000a', 'Junior');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type) VALUES
  ('61800000-0000-0000-0000-0000000f0001', 'ZZ618 Fixed', 60, 1500, '61800000-0000-0000-0000-00000000000a', 'fixed'),
  ('61800000-0000-0000-0000-0000000f0002', 'ZZ618 Tiered', 60, 1500, '61800000-0000-0000-0000-00000000000a', 'tiered'),
  ('61800000-0000-0000-0000-0000000f0003', 'ZZ618 Fixed C', 60, 1500, '61800000-0000-0000-0000-00000000000c', 'fixed');
INSERT INTO service_tier_prices (service_id, price_tier_id, price_npr) VALUES
  ('61800000-0000-0000-0000-0000000f0002', '61800000-0000-0000-0000-0000000d0001', 1800),
  ('61800000-0000-0000-0000-0000000f0002', '61800000-0000-0000-0000-0000000d0002', 500);
-- 1 Nilisha, 2 Sita (Master), 3 Pratima (Junior), 4 on leave, 5 home A2, 6 inactive, 7 checked out, 8 org B, 9/10 org C
INSERT INTO therapists (id, branch_id, name, gender, org_id, price_tier_id, is_active) VALUES
  ('61800000-0000-0000-0000-000000000001', '61800000-0000-0000-0000-0000000000a1', 'ZZ Nilisha', 'Female', '61800000-0000-0000-0000-00000000000a', NULL, true),
  ('61800000-0000-0000-0000-000000000002', '61800000-0000-0000-0000-0000000000a1', 'ZZ Sita', 'Female', '61800000-0000-0000-0000-00000000000a', '61800000-0000-0000-0000-0000000d0001', true),
  ('61800000-0000-0000-0000-000000000003', '61800000-0000-0000-0000-0000000000a1', 'ZZ Pratima', 'Female', '61800000-0000-0000-0000-00000000000a', '61800000-0000-0000-0000-0000000d0002', true),
  ('61800000-0000-0000-0000-000000000004', '61800000-0000-0000-0000-0000000000a1', 'ZZ Leave', 'Female', '61800000-0000-0000-0000-00000000000a', NULL, true),
  ('61800000-0000-0000-0000-000000000005', '61800000-0000-0000-0000-0000000000a2', 'ZZ OtherBranch', 'Female', '61800000-0000-0000-0000-00000000000a', NULL, true),
  ('61800000-0000-0000-0000-000000000006', '61800000-0000-0000-0000-0000000000a1', 'ZZ Inactive', 'Female', '61800000-0000-0000-0000-00000000000a', NULL, false),
  ('61800000-0000-0000-0000-000000000007', '61800000-0000-0000-0000-0000000000a1', 'ZZ CheckedOut', 'Female', '61800000-0000-0000-0000-00000000000a', NULL, true),
  ('61800000-0000-0000-0000-000000000008', '61800000-0000-0000-0000-0000000000b1', 'ZZ OrgB', 'Female', '61800000-0000-0000-0000-00000000000b', NULL, true),
  ('61800000-0000-0000-0000-000000000009', '61800000-0000-0000-0000-0000000000c1', 'ZZ C One', 'Female', '61800000-0000-0000-0000-00000000000c', NULL, true),
  ('61800000-0000-0000-0000-00000000000f', '61800000-0000-0000-0000-0000000000c1', 'ZZ C Two', 'Female', '61800000-0000-0000-0000-00000000000c', NULL, true),
  ('61800000-0000-0000-0000-00000000000a', '61800000-0000-0000-0000-0000000000a1', 'ZZ Free Master', 'Female', '61800000-0000-0000-0000-00000000000a', '61800000-0000-0000-0000-0000000d0001', true),
  ('61800000-0000-0000-0000-00000000001b', '61800000-0000-0000-0000-0000000000a1', 'ZZ Permanent', 'Female', '61800000-0000-0000-0000-00000000000a', NULL, true),
  ('61800000-0000-0000-0000-00000000001c', '61800000-0000-0000-0000-0000000000a1', 'ZZ Temporary', 'Female', '61800000-0000-0000-0000-00000000000a', NULL, true);
INSERT INTO auth.users (id, email) SELECT ('61800000-0000-0000-0000-00000000010' || n)::uuid, 'zz618-' || n || '@example.test' FROM generate_series(1, 8) n;
-- 101 staff A1, 102 manager A1, 103 admin, 104 staff A2 only, 105 staff org B, 106 restricted staff A1 (own bookings only, is Pratima), 107 staff C1, 108 manager C1
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('61800000-0000-0000-0000-000000000101', 'zz618-1@example.test', 'ZZ Staff', 'staff', '61800000-0000-0000-0000-0000000000a1', '61800000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('61800000-0000-0000-0000-000000000102', 'zz618-2@example.test', 'ZZ Manager', 'manager', '61800000-0000-0000-0000-0000000000a1', '61800000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('61800000-0000-0000-0000-000000000103', 'zz618-3@example.test', 'ZZ Admin', 'admin', '61800000-0000-0000-0000-0000000000a1', '61800000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('61800000-0000-0000-0000-000000000104', 'zz618-4@example.test', 'ZZ Staff A2', 'staff', '61800000-0000-0000-0000-0000000000a2', '61800000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('61800000-0000-0000-0000-000000000105', 'zz618-5@example.test', 'ZZ Staff B', 'staff', '61800000-0000-0000-0000-0000000000b1', '61800000-0000-0000-0000-00000000000b', 'email', 'all'),
  ('61800000-0000-0000-0000-000000000106', 'zz618-6@example.test', 'ZZ Restricted', 'staff', '61800000-0000-0000-0000-0000000000a1', '61800000-0000-0000-0000-00000000000a', 'email', 'own'),
  ('61800000-0000-0000-0000-000000000107', 'zz618-7@example.test', 'ZZ Staff C', 'staff', '61800000-0000-0000-0000-0000000000c1', '61800000-0000-0000-0000-00000000000c', 'email', 'all'),
  ('61800000-0000-0000-0000-000000000108', 'zz618-8@example.test', 'ZZ Manager C', 'manager', '61800000-0000-0000-0000-0000000000c1', '61800000-0000-0000-0000-00000000000c', 'email', 'all');
UPDATE therapists SET user_id = '61800000-0000-0000-0000-000000000106' WHERE id = '61800000-0000-0000-0000-000000000003';

-- booking n is on today - n (own day: no staff overlap between cases), 11:00-12:00; org C bookings use n >= 200.
CREATE FUNCTION pg_temp.mk(n int, svc text, ther text, base numeric DEFAULT 1500, st text DEFAULT 'Confirmed', locked boolean DEFAULT false, t time DEFAULT '11:00')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := ('61800000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid;
        v_d date := (now() AT TIME ZONE 'Asia/Kathmandu')::date - (n % 100);
        v_c boolean := n >= 200;
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time,
                        start_datetime, end_datetime, base_amount, discount_amount, final_amount, created_by, status, is_locked, payment_status)
  VALUES (v_id, (CASE WHEN v_c THEN '61800000-0000-0000-0000-0000000000c1' ELSE '61800000-0000-0000-0000-0000000000a1' END)::uuid,
          (CASE WHEN v_c THEN '61800000-0000-0000-0000-0000000e0005' ELSE '61800000-0000-0000-0000-0000000e0001' END)::uuid,
          ('61800000-0000-0000-0000-0000000f000' || svc)::uuid,
          CASE WHEN ther = '0' THEN NULL ELSE ('61800000-0000-0000-0000-00000000000' || ther)::uuid END, 'ZZ618 guest ' || n, '9800000618', v_d, t, t + interval '1 hour',
          (v_d + t) AT TIME ZONE 'Asia/Kathmandu', (v_d + t + interval '1 hour') AT TIME ZONE 'Asia/Kathmandu',
          base, 0, base, (CASE WHEN v_c THEN '61800000-0000-0000-0000-000000000108' ELSE '61800000-0000-0000-0000-000000000102' END)::uuid, st::booking_status, locked, 'unpaid');
  RETURN v_id;
END $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('61800000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.t(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('61800000-0000-0000-0000-00000000000' || to_hex(n))::uuid $$;
CREATE FUNCTION pg_temp.tx(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('61800000-0000-0000-0000-0000000000' || to_hex(n))::uuid $$;
CREATE FUNCTION pg_temp.r(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('61800000-0000-0000-0000-0000000e000' || n)::uuid $$;
-- Call the RPC as a signed-in user (role authenticated, auth.uid() = user).
CREATE FUNCTION pg_temp.go(u int, bk int, ids uuid[], set_room boolean DEFAULT false, room uuid DEFAULT NULL, ovr jsonb DEFAULT NULL,
                           set_name boolean DEFAULT false, cname text DEFAULT NULL, set_phone boolean DEFAULT false, cphone text DEFAULT NULL, reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '61800000-0000-0000-0000-000000000' || (100 + u), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.assign_booking_staff(pg_temp.b(bk), ids, set_room, room, ovr, set_name, cname, set_phone, cphone, reason);
  RESET ROLE;
  RETURN r;
END $$;
-- Expect a refusal: its message starts with code (or its SQLSTATE is code).
CREATE FUNCTION pg_temp.no(label text, code text, u int, bk int, ids uuid[], set_room boolean DEFAULT false, room uuid DEFAULT NULL, ovr jsonb DEFAULT NULL, reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.go(u, bk, ids, set_room, room, ovr, false, NULL, false, NULL, reason);
  RAISE EXCEPTION 'FAIL %: expected %, it was saved', label, code;
EXCEPTION WHEN others THEN
  RESET ROLE;
  IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
  IF SQLERRM NOT LIKE code || '%' AND SQLSTATE <> code THEN RAISE EXCEPTION 'FAIL %: expected %, got % (%)', label, code, SQLERRM, SQLSTATE; END IF;
END $$;
CREATE FUNCTION pg_temp.amt(bk int) RETURNS text LANGUAGE sql AS $$
  SELECT base_amount::int || '/' || discount_amount::int || '/' || final_amount::int || '/' || discount_status || '/' || COALESCE(discount_reason, '-') FROM bookings WHERE id = pg_temp.b(bk) $$;
-- Everything that says who does the booking, in one string: the booking's own columns + its junction rows.
CREATE FUNCTION pg_temp.snap(bk int) RETURNS text LANGUAGE sql AS $$
  SELECT md5(COALESCE((SELECT row_to_json(x)::text FROM (SELECT therapist_id, therapist_name_snapshot, room_id, room_name_snapshot, companion_name, companion_phone,
                                                                base_amount, discount_amount, final_amount, availability_override_reason
                                                           FROM bookings WHERE id = pg_temp.b(bk)) x), '') ||
             COALESCE((SELECT string_agg(therapist_id::text || COALESCE(room_id::text, '-') || start_time::text || end_time::text, ',' ORDER BY therapist_id)
                         FROM booking_therapists WHERE booking_id = pg_temp.b(bk)), '')) $$;
CREATE FUNCTION pg_temp.team(bk int) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(therapist_id::text, '-') || ' | ' || COALESCE((SELECT string_agg(therapist_id::text, ',' ORDER BY therapist_id) FROM booking_therapists WHERE booking_id = bookings.id), '-')
    FROM bookings WHERE id = pg_temp.b(bk) $$;

SELECT pg_temp.mk(1, '1', '1'), pg_temp.mk(2, '1', '1'), pg_temp.mk(3, '1', '1'), pg_temp.mk(4, '1', '1'), pg_temp.mk(5, '1', '1'),
       pg_temp.mk(6, '2', '1'), pg_temp.mk(7, '2', '2', 1800), pg_temp.mk(8, '2', '1'), pg_temp.mk(9, '1', '1'),
       pg_temp.mk(10, '1', '2'), pg_temp.mk(11, '1', '1'), pg_temp.mk(12, '1', '1', 1500, 'Confirmed', true), pg_temp.mk(13, '1', '1', 1500, 'Completed'),
       pg_temp.mk(14, '1', '1'), pg_temp.mk(15, '1', '1'), pg_temp.mk(16, '1', '1'), pg_temp.mk(17, '1', '1'), pg_temp.mk(18, '1', '3'),
       pg_temp.mk(19, '1', '1'), pg_temp.mk(20, '1', '1'), pg_temp.mk(21, '1', '0'),
       pg_temp.mk(201, '3', '9'), pg_temp.mk(202, '3', '9'), pg_temp.mk(203, '3', '9');
-- 9: part-paid in full (price locked).
INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (pg_temp.b(9), 1500, 'Cash', '61800000-0000-0000-0000-000000000102');
-- 10 / 110: Sita is on booking 10; Pratima is busy at the same time on 110.
SELECT pg_temp.mk(110, '1', '3');
UPDATE bookings SET date = (SELECT date FROM bookings WHERE id = pg_temp.b(10)), start_datetime = (SELECT start_datetime FROM bookings WHERE id = pg_temp.b(10)),
                    end_datetime = (SELECT end_datetime FROM bookings WHERE id = pg_temp.b(10)) WHERE id = pg_temp.b(110);
-- 11: the Leave person is on leave that day. 14: Nilisha-checked-out person left at 09:00 that day.
INSERT INTO therapist_attendance (branch_id, therapist_id, date, status) SELECT '61800000-0000-0000-0000-0000000000a1', pg_temp.t(4), date, 'Leave' FROM bookings WHERE id = pg_temp.b(11);
SELECT set_config('zenly.attendance_sync', 'on', true);   -- times normally come from punches
INSERT INTO therapist_attendance (branch_id, therapist_id, date, status, check_out_time)
  SELECT '61800000-0000-0000-0000-0000000000a1', pg_temp.t(7), date, 'Present', (date + time '09:00') AT TIME ZONE 'Asia/Kathmandu' FROM bookings WHERE id = pg_temp.b(14);
-- 202: Two C people; the first is blocked (a manual block) at 11:00 that day. 203: busy block for the staff-override refusal.
INSERT INTO manual_blocks (org_id, branch_id, therapist_id, block_date, start_time, duration_minutes, description)
  SELECT '61800000-0000-0000-0000-00000000000c', '61800000-0000-0000-0000-0000000000c1', pg_temp.t(15), date, '10:30', 120, 'ZZ block' FROM bookings WHERE id IN (pg_temp.b(202), pg_temp.b(203));
-- 19: a companion on a booking already (Pratima, own room 2): a reassign of the main person keeps her times and room.
INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time, room_id) VALUES (pg_temp.b(19), pg_temp.t(3), '11:00', '12:00', pg_temp.r(2));

DO $$
DECLARE r jsonb; n int; before text;
BEGIN
  -- ===== success paths =====
  -- S1 one person -> another (fixed price): main + junction agree, name snapshot follows, price unchanged
  r := pg_temp.go(1, 1, ARRAY[pg_temp.t(2)]);
  ASSERT pg_temp.team(1) = pg_temp.t(2)::text || ' | ' || pg_temp.t(2)::text, 'S1 team ' || pg_temp.team(1);
  ASSERT (SELECT therapist_name_snapshot FROM bookings WHERE id = pg_temp.b(1)) = 'ZZ Sita', 'S1 name snapshot';
  ASSERT pg_temp.amt(1) = '1500/0/1500/none/-', 'S1 price ' || pg_temp.amt(1);
  ASSERT r->>'success' = 'true' AND (r->'therapistIds') = to_jsonb(ARRAY[pg_temp.t(2)]), 'S1 returns the saved team ' || r::text;

  -- S2 two people: main first
  r := pg_temp.go(2, 2, ARRAY[pg_temp.t(1), pg_temp.t(3)]);
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(2)) = pg_temp.t(1), 'S2 main';
  ASSERT (SELECT count(*) FROM booking_therapists WHERE booking_id = pg_temp.b(2)) = 2, 'S2 two rows';
  -- S2b remove the second again, then clear everyone
  r := pg_temp.go(2, 2, ARRAY[pg_temp.t(1)]);
  ASSERT (SELECT count(*) FROM booking_therapists WHERE booking_id = pg_temp.b(2)) = 1, 'S2b one row';
  r := pg_temp.go(2, 2, ARRAY[]::uuid[]);
  ASSERT pg_temp.team(2) = '- | -', 'S2c nobody ' || pg_temp.team(2);

  -- S3 room: set, name follows; room null clears; not passing the room keeps it
  r := pg_temp.go(1, 3, ARRAY[pg_temp.t(1)], true, pg_temp.r(2));
  ASSERT (SELECT room_id::text || room_name_snapshot FROM bookings WHERE id = pg_temp.b(3)) = pg_temp.r(2)::text || 'ZZ618 Room 2', 'S3 room';
  r := pg_temp.go(1, 3, ARRAY[pg_temp.t(1)]);
  ASSERT (SELECT room_id FROM bookings WHERE id = pg_temp.b(3)) = pg_temp.r(2), 'S3b room kept';
  r := pg_temp.go(1, 3, ARRAY[pg_temp.t(1)], true, NULL);
  ASSERT (SELECT room_id IS NULL AND room_name_snapshot IS NULL FROM bookings WHERE id = pg_temp.b(3)), 'S3c room cleared';
  -- S3d a companion in her own room; the main person never has a room override
  r := pg_temp.go(1, 4, ARRAY[pg_temp.t(1), pg_temp.t(3)], false, NULL, jsonb_build_object(pg_temp.t(3)::text, pg_temp.r(2), pg_temp.t(1)::text, pg_temp.r(2)));
  ASSERT (SELECT room_id FROM booking_therapists WHERE booking_id = pg_temp.b(4) AND therapist_id = pg_temp.t(3)) = pg_temp.r(2), 'S3d companion room';
  ASSERT (SELECT room_id FROM booking_therapists WHERE booking_id = pg_temp.b(4) AND therapist_id = pg_temp.t(1)) IS NULL, 'S3d main has no override';
  -- S3e a reassign of the main person keeps the companion's room and times
  r := pg_temp.go(1, 19, ARRAY[pg_temp.t(2), pg_temp.t(3)]);
  ASSERT (SELECT room_id FROM booking_therapists WHERE booking_id = pg_temp.b(19) AND therapist_id = pg_temp.t(3)) = pg_temp.r(2), 'S3e companion keeps her room';

  -- S5 companion: only the name passed leaves the phone alone; blank clears
  UPDATE bookings SET companion_phone = '+9779800000000' WHERE id = pg_temp.b(5);
  r := pg_temp.go(1, 5, ARRAY[pg_temp.t(1)], false, NULL, NULL, true, '  Guest Two ');
  ASSERT (SELECT companion_name || '/' || companion_phone FROM bookings WHERE id = pg_temp.b(5)) = 'Guest Two/+9779800000000', 'S5 name only';
  r := pg_temp.go(1, 5, ARRAY[pg_temp.t(1)], false, NULL, NULL, true, '', true, NULL);
  ASSERT (SELECT companion_name IS NULL AND companion_phone IS NULL FROM bookings WHERE id = pg_temp.b(5)), 'S5 cleared';

  -- ===== tier re-price (the trigger, through this path) =====
  r := pg_temp.go(1, 6, ARRAY[pg_temp.t(2)]);                       -- booking 6 tiered, Nilisha (no tier) 1500 -> Sita (Master) 1800
  ASSERT pg_temp.amt(6) = '1800/0/1800/none/-', 'P1 master price ' || pg_temp.amt(6);
  ASSERT (r->>'base_amount')::numeric = 1800 AND (r->>'final_amount')::numeric = 1800, 'P1 returns the new amounts ' || r::text;
  r := pg_temp.go(1, 6, ARRAY[pg_temp.t(3)]);
  ASSERT pg_temp.amt(6) = '500/0/500/none/-', 'P2 junior price ' || pg_temp.amt(6);
  -- a 'Price edited' discount (edit_checkout_line, 492) is void once a different main person delivers
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '61800000-0000-0000-0000-000000000101', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.edit_checkout_line(pg_temp.b(7), NULL, 1500, 'Agreed price');
  RESET ROLE;
  ASSERT pg_temp.amt(7) = '1800/300/1500/approved/Price edited', 'P3 set-up ' || pg_temp.amt(7);
  r := pg_temp.go(1, 7, ARRAY[pg_temp.t(3)]);
  ASSERT pg_temp.amt(7) = '500/0/500/none/-', 'P3 price edit voided ' || pg_temp.amt(7);
  -- a room-only change on a price-edited booking leaves the price edit alone
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '61800000-0000-0000-0000-000000000101', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.edit_checkout_line(pg_temp.b(8), NULL, 1200, 'Agreed price');
  RESET ROLE;
  r := pg_temp.go(1, 8, ARRAY[pg_temp.t(1)], true, pg_temp.r(2));
  ASSERT pg_temp.amt(8) = '1500/300/1200/approved/Price edited', 'P4 same person keeps the price edit ' || pg_temp.amt(8);
  -- a fully paid booking keeps its price whoever delivers
  r := pg_temp.go(1, 9, ARRAY[pg_temp.t(2)]);
  ASSERT pg_temp.amt(9) = '1500/0/1500/none/-', 'P5 paid price locked ' || pg_temp.amt(9);
  RAISE NOTICE 'success paths passed';
END $$;

DO $$
BEGIN
  -- ===== refusals (each leaves the booking exactly as it was) =====
  PERFORM pg_temp.no('R1 overlap (switch off)', '23P01', 1, 10, ARRAY[pg_temp.t(3)]);
  PERFORM pg_temp.no('R2 on leave', 'THERAPIST_ABSENT', 1, 11, ARRAY[pg_temp.t(4)]);
  PERFORM pg_temp.no('R3 other branch', 'INVALID_THERAPIST', 1, 15, ARRAY[pg_temp.t(5)]);
  PERFORM pg_temp.no('R4 closed day', 'DAY_LOCKED', 1, 12, ARRAY[pg_temp.t(2)]);
  PERFORM pg_temp.no('R5 completed', 'BOOKING_IMMUTABLE', 1, 13, ARRAY[pg_temp.t(2)]);
  PERFORM pg_temp.no('R6 checked out', 'THERAPIST_CHECKED_OUT', 1, 14, ARRAY[pg_temp.t(7)]);
  PERFORM pg_temp.no('R7 inactive', 'THERAPIST_INACTIVE', 1, 16, ARRAY[pg_temp.t(6)]);
  PERFORM pg_temp.no('R8 another tenant''s person', 'INVALID_STAFF', 1, 16, ARRAY[pg_temp.t(8)]);
  PERFORM pg_temp.no('R9 same person twice', 'INVALID_STAFF', 1, 16, ARRAY[pg_temp.t(2), pg_temp.t(2)]);
  PERFORM pg_temp.no('R10 room of another branch', 'INVALID_ROOM', 1, 16, ARRAY[pg_temp.t(1)], true, pg_temp.r(3));
  PERFORM pg_temp.no('R11 inactive room', 'ROOM_INACTIVE', 1, 16, ARRAY[pg_temp.t(1)], true, pg_temp.r(4));
  PERFORM pg_temp.no('R11b companion room of another branch', 'INVALID_ROOM', 1, 16, ARRAY[pg_temp.t(1), pg_temp.t(2)], false, NULL, jsonb_build_object(pg_temp.t(2)::text, pg_temp.r(3)));
  PERFORM pg_temp.no('R12 staff of another branch', 'LINE_EDIT_FORBIDDEN', 4, 16, ARRAY[pg_temp.t(2)]);
  PERFORM pg_temp.no('R13 staff of another tenant', 'LINE_EDIT_FORBIDDEN', 5, 16, ARRAY[pg_temp.t(2)]);
  PERFORM pg_temp.no('R14 own-bookings-only staff on someone else''s booking', 'LINE_EDIT_FORBIDDEN', 6, 16, ARRAY[pg_temp.t(2)]);
  PERFORM pg_temp.no('R15 no such booking', 'BOOKING_NOT_FOUND', 1, 999, ARRAY[pg_temp.t(2)]);
  -- switch ON: the DB guard judges leave / blocks; staff can't override, a manager can with a reason
  PERFORM pg_temp.no('R16 blocked, no reason', 'BLOCKED', 7, 202, ARRAY[pg_temp.t(15)]);
  PERFORM pg_temp.no('R17 staff with a reason', 'OVERRIDE_NOT_ALLOWED', 7, 202, ARRAY[pg_temp.t(15)], false, NULL, NULL, 'Guest asked for her');
  RAISE NOTICE 'refusals passed';
END $$;

DO $$
DECLARE r jsonb;
BEGIN
  -- ===== manager override (switch ON): saved, logged, and the reason does not stay on the booking =====
  r := pg_temp.go(8, 202, ARRAY[pg_temp.t(15)], false, NULL, NULL, false, NULL, false, NULL, 'Guest asked for her');
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(202)) = pg_temp.t(15), 'O1 saved';
  ASSERT (SELECT availability_override_reason IS NULL FROM bookings WHERE id = pg_temp.b(202)), 'O1 reason cleared on the booking';
  ASSERT EXISTS (SELECT 1 FROM audit_logs WHERE record_id = pg_temp.b(202) AND action_type = 'AVAILABILITY_OVERRIDE' AND new_data->>'code' = 'BLOCKED'), 'O1 audit_logs AVAILABILITY_OVERRIDE';
  -- a companion in the same override
  r := pg_temp.go(8, 203, ARRAY[pg_temp.t(9), pg_temp.t(15)], false, NULL, NULL, false, NULL, false, NULL, 'Guest asked for her');
  ASSERT (SELECT count(*) FROM booking_therapists WHERE booking_id = pg_temp.b(203) AND availability_override_reason IS NOT NULL) = 0, 'O2 companion reason cleared';
  ASSERT (SELECT count(*) FROM booking_therapists WHERE booking_id = pg_temp.b(203)) = 2, 'O2 two rows';
  -- unrelated plain save on switch ON
  r := pg_temp.go(7, 201, ARRAY[pg_temp.t(15)], true, pg_temp.r(5));
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(201)) = pg_temp.t(15), 'O3 plain save';
  RAISE NOTICE 'override passed';
END $$;

-- BRANCH AT THE BOOKING'S DATE (switch off): same answers as computeTherapistBranchAt.
-- ZZ Permanent: moves A1 -> A2 for good, effective today-37 (the live branch is kept at A1, as before the move is applied).
-- ZZ Temporary: visits A2 from today-60 to today-50, back at A1 after.
SELECT pg_temp.mk(40, '1', '1'), pg_temp.mk(35, '1', '1'), pg_temp.mk(55, '1', '1'), pg_temp.mk(45, '1', '1');
INSERT INTO staff_transfers (therapist_id, org_id, from_branch_id, to_branch_id, effective_date, is_permanent)
  VALUES ('61800000-0000-0000-0000-00000000001b', '61800000-0000-0000-0000-00000000000a', '61800000-0000-0000-0000-0000000000a1', '61800000-0000-0000-0000-0000000000a2',
          (now() AT TIME ZONE 'Asia/Kathmandu')::date - 37, true);
INSERT INTO staff_transfers (therapist_id, org_id, from_branch_id, to_branch_id, effective_date, start_time, revert_at, is_permanent)
  VALUES ('61800000-0000-0000-0000-00000000001c', '61800000-0000-0000-0000-00000000000a', '61800000-0000-0000-0000-0000000000a1', '61800000-0000-0000-0000-0000000000a2',
          (now() AT TIME ZONE 'Asia/Kathmandu')::date - 60, '00:00', (((now() AT TIME ZONE 'Asia/Kathmandu')::date - 50) + time '00:00') AT TIME ZONE 'Asia/Kathmandu', false);
UPDATE therapists SET branch_id = '61800000-0000-0000-0000-0000000000a1' WHERE id IN ('61800000-0000-0000-0000-00000000001b', '61800000-0000-0000-0000-00000000001c');
DO $$
BEGIN
  -- before the permanent move's effective date: still at A1 -> allowed
  PERFORM pg_temp.go(1, 40, ARRAY[pg_temp.tx(27)]);
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(40)) = pg_temp.tx(27), 'B1 booking before the permanent move is allowed at the old branch';
  -- after it: at A2 -> a booking at A1 is refused (the live branch still says A1: a "now" check would wrongly allow it)
  PERFORM pg_temp.no('B2 after the permanent move', 'INVALID_THERAPIST', 1, 35, ARRAY[pg_temp.tx(27)]);
  -- temporary window: inside it she is at A2 (refused at A1), after it back at A1 (allowed)
  PERFORM pg_temp.no('B3 inside the temporary window', 'INVALID_THERAPIST', 1, 55, ARRAY[pg_temp.tx(28)]);
  PERFORM pg_temp.go(1, 45, ARRAY[pg_temp.tx(28)]);
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(45)) = pg_temp.tx(28), 'B4 after the temporary window is allowed at home';
  RAISE NOTICE 'branch at date passed';
END $$;

-- ===== ATOMICITY: the failure comes AFTER the first write inside the RPC =====
-- Pratima (3) is busy at the same time on booking 110, so as a SECOND person she is refused when the junction row is written, after the booking's
-- own row (main person -> a free Master, room 2, companion name, price 1500 -> 1800) was already changed. Nothing may remain.
DO $$
DECLARE before text; after text; n int; ctx text;
BEGIN
  PERFORM pg_temp.mk(30, '2', '1');   -- a tiered booking so the main person's change also re-prices
  UPDATE bookings SET date = (SELECT date FROM bookings WHERE id = pg_temp.b(10)), start_datetime = (SELECT start_datetime FROM bookings WHERE id = pg_temp.b(10)),
                      end_datetime = (SELECT end_datetime FROM bookings WHERE id = pg_temp.b(10)) WHERE id = pg_temp.b(30);
  before := pg_temp.snap(30);
  BEGIN
    PERFORM pg_temp.go(1, 30, ARRAY[pg_temp.t(10), pg_temp.t(3)], true, pg_temp.r(2), NULL, true, 'Half saved?');
    RAISE EXCEPTION 'FAIL A0 the second person is busy, it must be refused';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS ctx = PG_EXCEPTION_CONTEXT;
    RESET ROLE;
    IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
    ASSERT ctx LIKE '%INSERT INTO public.booking_therapists%', 'A0 the failure must come from the junction write, after the booking row was changed: ' || ctx;
    ASSERT SQLSTATE = '23P01', 'A0 expected the overlap refusal, got ' || SQLERRM || ' (' || SQLSTATE || ')';
  END;
  after := pg_temp.snap(30);
  ASSERT after = before, 'A1 the booking and its junction rows must be identical to before';
  ASSERT (SELECT companion_name IS NULL AND room_id = pg_temp.r(1) AND base_amount = 1500 FROM bookings WHERE id = pg_temp.b(30)), 'A2 name / room / price untouched';
  RAISE NOTICE 'atomicity passed';
END $$;

-- ===== the 615 money rules over every booking this file touched =====
CREATE FUNCTION pg_temp.money_violations() RETURNS TABLE(rule text, booking_id uuid) LANGUAGE sql AS $$
  WITH pay AS (SELECT b.id, COALESCE((SELECT SUM(amount) FROM payments WHERE booking_id = b.id), 0) AS paid,
                      COALESCE((SELECT SUM(amount) FROM payment_refunds WHERE booking_id = b.id), 0) AS refunded
                 FROM bookings b WHERE b.id::text LIKE '61800000-%')
  SELECT 'base - discount = final', b.id FROM bookings b WHERE b.id::text LIKE '61800000-%' AND b.base_amount - b.discount_amount <> b.final_amount
  UNION ALL SELECT 'discount between 0 and base', b.id FROM bookings b WHERE b.id::text LIKE '61800000-%' AND (b.discount_amount < 0 OR b.discount_amount > b.base_amount)
  UNION ALL SELECT 'payments - refunds <= final', b.id FROM bookings b JOIN pay ON pay.id = b.id WHERE pay.paid - pay.refunded > b.final_amount
  UNION ALL SELECT 'payment_status matches payments', b.id FROM bookings b JOIN pay ON pay.id = b.id
             WHERE b.status NOT IN ('Cancelled', 'No Show') AND b.payment_status <> 'refunded'
               AND b.payment_status <> CASE WHEN pay.paid >= b.final_amount THEN 'paid' WHEN pay.paid > 0 THEN 'partial' ELSE 'unpaid' END
  UNION ALL SELECT 'Price edited discount has an edit row', b.id FROM bookings b
             WHERE b.id::text LIKE '61800000-%' AND b.discount_reason = 'Price edited' AND NOT EXISTS (SELECT 1 FROM booking_line_edits x WHERE x.booking_id = b.id)
  UNION ALL SELECT 'main person is also a junction row', b.id FROM bookings b
             WHERE b.id::text LIKE '61800000-%' AND b.therapist_id IS NOT NULL
               AND EXISTS (SELECT 1 FROM booking_therapists bt WHERE bt.booking_id = b.id)
               AND NOT EXISTS (SELECT 1 FROM booking_therapists bt WHERE bt.booking_id = b.id AND bt.therapist_id = b.therapist_id)
$$;
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM pg_temp.money_violations();
  ASSERT n = 0, 'I0 the touched bookings break a rule: ' || (SELECT string_agg(rule || ' ' || booking_id::text, '; ') FROM pg_temp.money_violations());
  -- the checks can fail: break a row and see it caught
  SET LOCAL session_replication_role = replica;
  ALTER TABLE bookings DROP CONSTRAINT chk_final_amount;   -- inside the rolled-back transaction, to prove the monitor catches it too
  UPDATE bookings SET final_amount = final_amount + 1 WHERE id = pg_temp.b(1);
  ASSERT EXISTS (SELECT 1 FROM pg_temp.money_violations() WHERE rule = 'base - discount = final' AND booking_id = pg_temp.b(1)), 'I1 must catch final <> base - discount';
  SET LOCAL session_replication_role = origin;
  RAISE NOTICE 'invariants hold and the check can fail';
END $$;

-- ===== grants =====
DO $$
BEGIN
  ASSERT NOT has_function_privilege('anon', 'assign_booking_staff(uuid,uuid[],boolean,uuid,jsonb,boolean,text,boolean,text,text,jsonb,date,time)', 'EXECUTE'), 'G1 anon cannot call it';
  ASSERT has_function_privilege('authenticated', 'assign_booking_staff(uuid,uuid[],boolean,uuid,jsonb,boolean,text,boolean,text,text,jsonb,date,time)', 'EXECUTE'), 'G2 signed-in users can';
  ASSERT NOT has_function_privilege('authenticated', '_booking_staff_edit_access(uuid)', 'EXECUTE'), 'G3 the access helper is internal';
  ASSERT NOT has_function_privilege('authenticated', '_assert_staff_pickable(uuid[],uuid)', 'EXECUTE'), 'G4 the staff helper is internal';
END $$;

ROLLBACK;
\echo 'ZNLY-618: ALL PASSED'
