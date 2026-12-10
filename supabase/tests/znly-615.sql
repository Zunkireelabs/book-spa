-- ZNLY-615 (migration 492): edit_checkout_line(booking, staff, price, reason, override) — price/staff edit at checkout, one all-or-nothing call.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ615 test fixture', true);

-- ---------- fixtures ----------
INSERT INTO organizations (id, name, code, slug, settings) VALUES
  ('61500000-0000-0000-0000-00000000000a', 'ZZ615 A', 'ZZ615A', 'zz615-a', '{}'::jsonb),
  ('61500000-0000-0000-0000-00000000000b', 'ZZ615 B', 'ZZ615B', 'zz615-b', '{}'::jsonb);
INSERT INTO branches (id, name, org_id, is_active) VALUES
  ('61500000-0000-0000-0000-0000000000a1', 'ZZ615 A1', '61500000-0000-0000-0000-00000000000a', true),
  ('61500000-0000-0000-0000-0000000000a2', 'ZZ615 A2', '61500000-0000-0000-0000-00000000000a', true),
  ('61500000-0000-0000-0000-0000000000b1', 'ZZ615 B1', '61500000-0000-0000-0000-00000000000b', true);
INSERT INTO rooms (id, branch_id, name, capacity) VALUES ('61500000-0000-0000-0000-0000000e0001', '61500000-0000-0000-0000-0000000000a1', 'ZZ615 Room', 9);
INSERT INTO price_tiers (id, org_id, name) VALUES
  ('61500000-0000-0000-0000-0000000d0001', '61500000-0000-0000-0000-00000000000a', 'Master'),
  ('61500000-0000-0000-0000-0000000d0002', '61500000-0000-0000-0000-00000000000a', 'Junior');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type) VALUES
  ('61500000-0000-0000-0000-0000000f0001', 'ZZ615 Fixed', 60, 1500, '61500000-0000-0000-0000-00000000000a', 'fixed'),
  ('61500000-0000-0000-0000-0000000f0002', 'ZZ615 Tiered', 60, 1500, '61500000-0000-0000-0000-00000000000a', 'tiered'),
  ('61500000-0000-0000-0000-0000000f0003', 'ZZ615 Combo', 60, 6000, '61500000-0000-0000-0000-00000000000a', 'fixed');
INSERT INTO service_tier_prices (service_id, price_tier_id, price_npr) VALUES
  ('61500000-0000-0000-0000-0000000f0002', '61500000-0000-0000-0000-0000000d0001', 1800),
  ('61500000-0000-0000-0000-0000000f0002', '61500000-0000-0000-0000-0000000d0002', 500);
-- T1 Nilisha (no tier), T2 Sita (Master), T3 Pratima (Junior), T4 Absent, T5 org B
INSERT INTO therapists (id, branch_id, name, gender, org_id, price_tier_id, is_active) VALUES
  ('61500000-0000-0000-0000-000000000001', '61500000-0000-0000-0000-0000000000a1', 'ZZ Nilisha', 'Female', '61500000-0000-0000-0000-00000000000a', NULL, true),
  ('61500000-0000-0000-0000-000000000002', '61500000-0000-0000-0000-0000000000a1', 'ZZ Sita', 'Female', '61500000-0000-0000-0000-00000000000a', '61500000-0000-0000-0000-0000000d0001', true),
  ('61500000-0000-0000-0000-000000000003', '61500000-0000-0000-0000-0000000000a1', 'ZZ Pratima', 'Female', '61500000-0000-0000-0000-00000000000a', '61500000-0000-0000-0000-0000000d0002', true),
  ('61500000-0000-0000-0000-000000000004', '61500000-0000-0000-0000-0000000000a1', 'ZZ Absent', 'Female', '61500000-0000-0000-0000-00000000000a', NULL, true),
  ('61500000-0000-0000-0000-000000000005', '61500000-0000-0000-0000-0000000000b1', 'ZZ OrgB', 'Female', '61500000-0000-0000-0000-00000000000b', NULL, true);
INSERT INTO auth.users (id, email) SELECT ('61500000-0000-0000-0000-00000000010' || n)::uuid, 'zz615-' || n || '@example.test' FROM generate_series(1, 6) n;
-- 101 staff A1, 102 manager A1, 103 admin, 104 staff A2 only, 105 staff org B, 106 restricted staff A1 (own bookings only, is Nilisha)
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('61500000-0000-0000-0000-000000000101', 'zz615-1@example.test', 'ZZ Staff', 'staff', '61500000-0000-0000-0000-0000000000a1', '61500000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('61500000-0000-0000-0000-000000000102', 'zz615-2@example.test', 'ZZ Manager', 'manager', '61500000-0000-0000-0000-0000000000a1', '61500000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('61500000-0000-0000-0000-000000000103', 'zz615-3@example.test', 'ZZ Admin', 'admin', '61500000-0000-0000-0000-0000000000a1', '61500000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('61500000-0000-0000-0000-000000000104', 'zz615-4@example.test', 'ZZ Staff A2', 'staff', '61500000-0000-0000-0000-0000000000a2', '61500000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('61500000-0000-0000-0000-000000000105', 'zz615-5@example.test', 'ZZ Staff B', 'staff', '61500000-0000-0000-0000-0000000000b1', '61500000-0000-0000-0000-00000000000b', 'email', 'all'),
  ('61500000-0000-0000-0000-000000000106', 'zz615-6@example.test', 'ZZ Restricted', 'staff', '61500000-0000-0000-0000-0000000000a1', '61500000-0000-0000-0000-00000000000a', 'email', 'own');
UPDATE therapists SET user_id = '61500000-0000-0000-0000-000000000106' WHERE id = '61500000-0000-0000-0000-000000000001';

-- One booking per case, each on its own day (no staff overlap between cases): booking n is on today - n, 11:00-12:00.
CREATE FUNCTION pg_temp.mk(n int, svc text, ther text, base numeric, st text DEFAULT 'Confirmed', locked boolean DEFAULT false, t time DEFAULT '11:00')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := ('61500000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid;
        v_d date := (now() AT TIME ZONE 'Asia/Kathmandu')::date - n;
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time,
                        start_datetime, end_datetime, base_amount, discount_amount, final_amount, created_by, status, is_locked, payment_status)
  VALUES (v_id, '61500000-0000-0000-0000-0000000000a1', '61500000-0000-0000-0000-0000000e0001', ('61500000-0000-0000-0000-0000000f000' || svc)::uuid,
          ('61500000-0000-0000-0000-00000000000' || ther)::uuid, 'ZZ615 guest ' || n, '9800000615', v_d, t, t + interval '1 hour',
          (v_d + t) AT TIME ZONE 'Asia/Kathmandu', (v_d + t + interval '1 hour') AT TIME ZONE 'Asia/Kathmandu',
          base, 0, base, '61500000-0000-0000-0000-000000000102', st::booking_status, locked, 'unpaid');
  RETURN v_id;
END $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('61500000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.t(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('61500000-0000-0000-0000-00000000000' || n)::uuid $$;
-- Call the RPC as a signed-in user (role authenticated, auth.uid() = user).
CREATE FUNCTION pg_temp.ed(u int, bk int, ids uuid[], price numeric, reason text DEFAULT NULL, ovr text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '61500000-0000-0000-0000-000000000' || (100 + u), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.edit_checkout_line(pg_temp.b(bk), ids, price, reason, ovr);
  RESET ROLE;
  RETURN r;
END $$;
-- Expect a refusal whose message starts with code.
CREATE FUNCTION pg_temp.no(label text, code text, u int, bk int, ids uuid[], price numeric, reason text DEFAULT NULL, ovr text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.ed(u, bk, ids, price, reason, ovr);
  RAISE EXCEPTION 'FAIL %: expected %, it was saved', label, code;
EXCEPTION WHEN others THEN
  IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
  IF SQLERRM NOT LIKE code || '%' THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, code, SQLERRM; END IF;
END $$;
CREATE FUNCTION pg_temp.amt(bk int) RETURNS text LANGUAGE sql AS $$
  SELECT base_amount::int || '/' || discount_amount::int || '/' || final_amount::int || '/' || discount_status || '/' || COALESCE(discount_reason, '-') FROM bookings WHERE id = pg_temp.b(bk) $$;
CREATE FUNCTION pg_temp.audits(bk int) RETURNS int LANGUAGE sql AS $$ SELECT count(*)::int FROM booking_line_edits WHERE booking_id = pg_temp.b(bk) $$;

SELECT pg_temp.mk(1, '1', '1', 1500), pg_temp.mk(2, '1', '1', 1500), pg_temp.mk(3, '1', '1', 1500), pg_temp.mk(4, '1', '1', 1500),
       pg_temp.mk(5, '1', '1', 1500, 'Completed'), pg_temp.mk(6, '1', '1', 1500, 'Completed'), pg_temp.mk(7, '1', '1', 1500, 'Completed', true),
       pg_temp.mk(8, '1', '1', 1500), pg_temp.mk(9, '2', '1', 1500, 'Completed'), pg_temp.mk(10, '2', '2', 1800),
       pg_temp.mk(11, '1', '1', 1500), pg_temp.mk(12, '1', '2', 1500), pg_temp.mk(13, '1', '1', 1500),
       pg_temp.mk(14, '3', '1', 6000), pg_temp.mk(15, '3', '1', 6000), pg_temp.mk(16, '1', '2', 1500), pg_temp.mk(17, '1', '1', 1500),
       pg_temp.mk(18, '1', '1', 1500);
-- 4: an approved 10% discount already on it. 6: fully paid. 8: 1,200 paid. 11: Sita (T2) busy at the same time on another booking.
UPDATE bookings SET discount_amount = 150, discount_status = 'approved', discount_reason = 'Loyal guest', discount_approved_by = '61500000-0000-0000-0000-000000000102' WHERE id = pg_temp.b(4);
INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (pg_temp.b(6), 1500, 'Cash', '61500000-0000-0000-0000-000000000102'),
                                                                           (pg_temp.b(8), 1200, 'Cash', '61500000-0000-0000-0000-000000000102');
SELECT pg_temp.mk(111, '1', '2', 1500);
UPDATE bookings SET date = (SELECT date FROM bookings WHERE id = pg_temp.b(11)), start_datetime = (SELECT start_datetime FROM bookings WHERE id = pg_temp.b(11)),
                    end_datetime = (SELECT end_datetime FROM bookings WHERE id = pg_temp.b(11)) WHERE id = pg_temp.b(111);
-- 13: the Absent person is marked Absent that day.
INSERT INTO therapist_attendance (branch_id, therapist_id, date, status)
  SELECT '61500000-0000-0000-0000-0000000000a1', pg_temp.t(4), date, 'Absent' FROM bookings WHERE id = pg_temp.b(13);
-- 14, 15: a package with two parts (3,500 + 2,500). 17: a second person (Pratima) on the booking. 18: a member discount (20%, 300).
INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, display_order, date, start_time, end_time, base_share_amount)
  SELECT b.id, '61500000-0000-0000-0000-0000000f0001', pg_temp.t(x.th), x.ord, b.date, x.st, x.st + interval '30 minutes', x.amt
    FROM bookings b, (VALUES (1, 1, time '11:00', 3500), (3, 2, time '11:30', 2500)) x(th, ord, st, amt) WHERE b.id IN (pg_temp.b(14), pg_temp.b(15));
INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time) VALUES (pg_temp.b(17), pg_temp.t(3), '11:00', '12:00');
UPDATE bookings SET discount_amount = 300, discount_status = 'approved', discount_reason = 'Gold member · 20% massage', member_discount = 'applied',
                    discount_approved_by = '61500000-0000-0000-0000-000000000102' WHERE id = pg_temp.b(18);

DO $$
DECLARE r jsonb; n int; s text;
BEGIN
  -- R1 raise (staff): base goes up, no discount, audit row with the booked price
  r := pg_temp.ed(1, 1, NULL, 2500, 'Extra service');
  ASSERT pg_temp.amt(1) = '2500/0/2500/none/-', 'R1 raise ' || pg_temp.amt(1);
  ASSERT (SELECT booked_price = 1500 AND new_price = 2500 AND old_base = 1500 AND new_base = 2500 AND reason = 'Extra service' AND edited_by_name = 'ZZ Staff'
            FROM booking_line_edits WHERE booking_id = pg_temp.b(1)), 'R1 audit row';
  -- R2 a second edit measures against the booked price (1,500), not the raised one: back to 1,500 = normal
  r := pg_temp.ed(1, 1, NULL, 1500, 'Agreed price');
  ASSERT pg_temp.amt(1) = '1500/0/1500/none/-', 'R2 reset ' || pg_temp.amt(1);
  ASSERT pg_temp.audits(1) = 2, 'R2 two audit rows';

  -- L1 lower within the staff limit: discount 'Price edited', approved by the caller
  r := pg_temp.ed(1, 2, NULL, 1000, 'Agreed price');
  ASSERT pg_temp.amt(2) = '1500/500/1000/approved/Price edited', 'L1 lower ' || pg_temp.amt(2);
  ASSERT (SELECT discount_approved_by FROM bookings WHERE id = pg_temp.b(2)) = '61500000-0000-0000-0000-000000000101', 'L1 approved by the caller';
  -- L2 Reset (price = booked) removes the price-edit discount
  r := pg_temp.ed(1, 2, NULL, 1500, 'Agreed price');
  ASSERT pg_temp.amt(2) = '1500/0/1500/none/-', 'L2 reset ' || pg_temp.amt(2);

  -- L3 past the staff limit (50%): refused for staff, allowed for a manager
  PERFORM pg_temp.no('L3 staff past limit', 'LINE_DISCOUNT_LIMIT', 1, 3, NULL, 500, 'Agreed price');
  ASSERT pg_temp.amt(3) = '1500/0/1500/none/-' AND pg_temp.audits(3) = 0, 'L3 nothing saved';
  r := pg_temp.ed(1, 3, NULL, 750, 'Agreed price');   -- exactly 50%: allowed
  ASSERT pg_temp.amt(3) = '1500/750/750/approved/Price edited', 'L3 exactly 50% ' || pg_temp.amt(3);
  r := pg_temp.ed(2, 3, NULL, 0, 'Other: owner agreed');
  ASSERT pg_temp.amt(3) = '1500/1500/0/approved/Price edited', 'L3 manager to 0 ' || pg_temp.amt(3);
  ASSERT (SELECT payment_status FROM bookings WHERE id = pg_temp.b(3)) = 'paid', 'L3 a 0 price settles with a No Charge payment';

  -- D1 an existing approved discount is replaced, raise or lower
  r := pg_temp.ed(1, 4, NULL, 1700, 'Upgrade');
  ASSERT pg_temp.amt(4) = '1700/0/1700/none/-', 'D1 raise replaces ' || pg_temp.amt(4);
  ASSERT (SELECT old_discount = 150 AND new_discount = 0 FROM booking_line_edits WHERE booking_id = pg_temp.b(4)), 'D1 audit keeps the old discount';
  r := pg_temp.ed(1, 4, NULL, 1400, 'Agreed price');
  ASSERT pg_temp.amt(4) = '1500/100/1400/approved/Price edited', 'D1 lower ' || pg_temp.amt(4);

  -- C1 Completed + unpaid: allowed (only here)
  r := pg_temp.ed(1, 5, NULL, 1200, 'Agreed price');
  ASSERT pg_temp.amt(5) = '1500/300/1200/approved/Price edited', 'C1 completed unpaid ' || pg_temp.amt(5);
  BEGIN UPDATE bookings SET base_amount = 2000 WHERE id = pg_temp.b(5); ASSERT false, 'C1 a direct UPDATE of a Completed price is still refused';
  EXCEPTION WHEN others THEN ASSERT SQLERRM LIKE 'BOOKING_IMMUTABLE%', 'C1 wrong error ' || SQLERRM; END;

  -- P1 paid refused, K1 closed day refused, B1 never below what is paid
  PERFORM pg_temp.no('P1 paid', 'LINE_PAID', 2, 6, NULL, 1000, 'Agreed price');
  PERFORM pg_temp.no('K1 locked', 'DAY_LOCKED', 2, 7, NULL, 1000, 'Agreed price');
  PERFORM pg_temp.no('B1 below paid', 'BELOW_PAID', 2, 8, NULL, 1000, 'Agreed price');
  r := pg_temp.ed(2, 8, NULL, 1300, 'Agreed price');
  ASSERT pg_temp.amt(8) = '1500/200/1300/approved/Price edited' AND (SELECT payment_status FROM bookings WHERE id = pg_temp.b(8)) = 'partial', 'B1 1,300 ok ' || pg_temp.amt(8);

  -- S1 staff change re-prices by tier (Completed, unpaid), no reason needed for a free person; names in the audit
  r := pg_temp.ed(1, 9, ARRAY[pg_temp.t(2)], NULL);
  ASSERT pg_temp.amt(9) = '1800/0/1800/none/-', 'S1 Sita tier ' || pg_temp.amt(9);
  ASSERT (SELECT therapist_id = pg_temp.t(2) AND therapist_name_snapshot = 'ZZ Sita' FROM bookings WHERE id = pg_temp.b(9)), 'S1 booking staff';
  ASSERT (SELECT array_agg(therapist_id) = ARRAY[pg_temp.t(2)] FROM booking_therapists WHERE booking_id = pg_temp.b(9)), 'S1 junction rows';
  ASSERT (SELECT old_staff_names = 'ZZ Nilisha' AND new_staff_names = 'ZZ Sita' AND booked_price = 1800 FROM booking_line_edits WHERE booking_id = pg_temp.b(9)), 'S1 audit names';
  -- S2 staff change with an edited price kept: 2,500 over Sita's 1,800 needs a reason, then is a raise
  PERFORM pg_temp.no('S2 no reason', 'REASON_REQUIRED', 1, 9, ARRAY[pg_temp.t(1)], 2500);
  r := pg_temp.ed(1, 9, ARRAY[pg_temp.t(1)], 2500, 'Extra service');
  ASSERT pg_temp.amt(9) = '2500/0/2500/none/-' AND (r ->> 'booked_price')::numeric = 1500, 'S2 Nilisha + 2,500 ' || pg_temp.amt(9);

  -- T1 a cheaper tier (Sita 1,800 -> Pratima 500, 72% less) is the right price: no limit check for staff, but audited
  r := pg_temp.ed(1, 10, ARRAY[pg_temp.t(3)], NULL);
  ASSERT pg_temp.amt(10) = '500/0/500/none/-', 'T1 cheaper tier ' || pg_temp.amt(10);
  ASSERT (SELECT old_base = 1800 AND new_base = 500 FROM booking_line_edits WHERE booking_id = pg_temp.b(10)), 'T1 audited';

  -- A1 a person with another booking at that time is refused, with or without a reason, for anyone
  PERFORM pg_temp.no('A1 busy', 'THERAPIST_CONFLICT', 2, 11, ARRAY[pg_temp.t(2)], NULL);
  PERFORM pg_temp.no('A1 busy + reason', 'THERAPIST_CONFLICT', 2, 11, ARRAY[pg_temp.t(2)], NULL, 'Swapped on the day', 'Swapped on the day');
  -- A2 an override reason is manager/admin only (as on the booking screen); a manager's is saved in the audit and cleared on the booking
  PERFORM pg_temp.no('A2 staff override', 'OVERRIDE_NOT_ALLOWED', 1, 12, ARRAY[pg_temp.t(1)], NULL, 'Covered for a colleague', 'Covered for a colleague');
  r := pg_temp.ed(2, 12, ARRAY[pg_temp.t(1)], NULL, 'Covered for a colleague', 'Covered for a colleague');
  ASSERT (SELECT override_reason = 'Covered for a colleague' FROM booking_line_edits WHERE booking_id = pg_temp.b(12)), 'A2 audit override';
  ASSERT (SELECT availability_override_reason IS NULL FROM bookings WHERE id = pg_temp.b(12)), 'A2 override cleared on the booking';
  -- A3 absent refused
  PERFORM pg_temp.no('A3 absent', 'THERAPIST_ABSENT', 2, 13, ARRAY[pg_temp.t(4)], NULL);

  -- M1 combo raise: every share by the same %, remainder on the last share, shares = base
  r := pg_temp.ed(1, 14, NULL, 7001, 'Extra service');
  ASSERT pg_temp.amt(14) = '7001/0/7001/none/-', 'M1 combo raise ' || pg_temp.amt(14);
  SELECT string_agg(base_share_amount::text, ',' ORDER BY display_order) INTO s FROM booking_combo_items WHERE booking_id = pg_temp.b(14);
  ASSERT s = '4083.92,2917.08', 'M1 shares ' || s;
  ASSERT (SELECT SUM(base_share_amount) FROM booking_combo_items WHERE booking_id = pg_temp.b(14)) = 7001, 'M1 shares add up';
  -- M2 combo lower: a discount, shares unchanged; M3 staff of a package are changed in the booking
  r := pg_temp.ed(1, 15, NULL, 5000, 'Agreed price');
  ASSERT pg_temp.amt(15) = '6000/1000/5000/approved/Price edited', 'M2 combo lower ' || pg_temp.amt(15);
  SELECT string_agg(base_share_amount::int::text, ',' ORDER BY display_order) INTO s FROM booking_combo_items WHERE booking_id = pg_temp.b(15);
  ASSERT s = '3500,2500', 'M2 shares unchanged ' || s;
  PERFORM pg_temp.no('M3 combo staff', 'COMBO_STAFF_IN_BOOKING', 1, 15, ARRAY[pg_temp.t(2)], NULL);

  -- W1 access: another org, another branch, restricted staff on someone else's booking -> refused; restricted on their own -> ok
  PERFORM pg_temp.no('W1 other org', 'LINE_EDIT_FORBIDDEN', 5, 16, NULL, 2000, 'Upgrade');
  PERFORM pg_temp.no('W1 other branch', 'LINE_EDIT_FORBIDDEN', 4, 16, NULL, 2000, 'Upgrade');
  PERFORM pg_temp.no('W1 restricted, not theirs', 'LINE_EDIT_FORBIDDEN', 6, 16, NULL, 2000, 'Upgrade');
  r := pg_temp.ed(3, 16, NULL, 2000, 'Upgrade');   -- admin: any branch of the org
  ASSERT pg_temp.amt(16) = '2000/0/2000/none/-', 'W1 admin ok';
  PERFORM pg_temp.no('W1 org B staff onto org A', 'INVALID_STAFF', 2, 17, ARRAY[pg_temp.t(5)], NULL);

  -- X1 atomicity: main person to Sita (fine) + second person to Absent (refused) + a raise -> NOTHING changes
  INSERT INTO therapist_attendance (branch_id, therapist_id, date, status)
    SELECT '61500000-0000-0000-0000-0000000000a1', pg_temp.t(4), date, 'Absent' FROM bookings WHERE id = pg_temp.b(17);
  PERFORM pg_temp.no('X1 half way', 'THERAPIST_ABSENT', 2, 17, ARRAY[pg_temp.t(2), pg_temp.t(4)], 2500, 'Extra service');
  ASSERT pg_temp.amt(17) = '1500/0/1500/none/-', 'X1 price unchanged ' || pg_temp.amt(17);
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(17)) = pg_temp.t(1), 'X1 main person unchanged';
  ASSERT (SELECT array_agg(therapist_id ORDER BY therapist_id) FROM booking_therapists WHERE booking_id = pg_temp.b(17)) = ARRAY[pg_temp.t(1), pg_temp.t(3)], 'X1 staff rows unchanged';
  ASSERT pg_temp.audits(17) = 0, 'X1 no audit row';
  -- X2 the second person changes on its own (Pratima -> Sita), the main person stays
  r := pg_temp.ed(2, 17, ARRAY[pg_temp.t(1), pg_temp.t(2)], NULL);
  ASSERT (SELECT array_agg(therapist_id ORDER BY therapist_id) FROM booking_therapists WHERE booking_id = pg_temp.b(17)) = ARRAY[pg_temp.t(1), pg_temp.t(2)], 'X2 second person';

  -- G1 member discount: raise keeps 20% on the new price; lower replaces it (member flag reset, as applyDiscount)
  r := pg_temp.ed(1, 18, NULL, 2000, 'Upgrade');
  ASSERT pg_temp.amt(18) = '2000/400/1600/approved/Gold member · 20% massage', 'G1 member on raise ' || pg_temp.amt(18);
  r := pg_temp.ed(1, 18, NULL, 1300, 'Agreed price');
  ASSERT pg_temp.amt(18) = '1500/200/1300/approved/Price edited' AND (SELECT member_discount IS NULL FROM bookings WHERE id = pg_temp.b(18)), 'G1 lower ' || pg_temp.amt(18);

  -- N1 no change: nothing written, no audit row
  n := pg_temp.audits(16);
  r := pg_temp.ed(3, 16, NULL, 2000, 'Upgrade');
  ASSERT (r ->> 'changed')::boolean = false AND pg_temp.audits(16) = n, 'N1 no-op';
  PERFORM pg_temp.no('N2 negative price', 'INVALID_PRICE', 2, 16, NULL, -5, 'Upgrade');
  PERFORM pg_temp.no('N3 same person twice', 'INVALID_STAFF', 2, 17, ARRAY[pg_temp.t(1), pg_temp.t(1)], NULL);

  -- H1 the hatch is narrow: with the flag on, a Completed booking still refuses a status change (alone or with a price change) (only the RPC's own columns move)
  PERFORM set_config('app.checkout_line_edit', 'on', true);
  BEGIN UPDATE bookings SET status = 'Confirmed' WHERE id = pg_temp.b(5); ASSERT false, 'H1 a status change must be refused with the flag on';
  EXCEPTION WHEN others THEN ASSERT SQLERRM LIKE 'BOOKING_IMMUTABLE%', 'H1 wrong error ' || SQLERRM; END;
  BEGIN UPDATE bookings SET base_amount = 1700, status = 'Confirmed' WHERE id = pg_temp.b(5); ASSERT false, 'H2 a price change smuggled with a status change must be refused with the flag on';
  EXCEPTION WHEN others THEN ASSERT SQLERRM LIKE 'BOOKING_IMMUTABLE%', 'H2 wrong error ' || SQLERRM; END;
  PERFORM set_config('app.checkout_line_edit', 'off', true);

  -- M4 the combo share scaling divides by base_amount: the table's own CHECK (base_amount > 0) makes 0 impossible, and the RPC refuses it too (defence in depth)
  ASSERT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_base_positive' AND conrelid = 'bookings'::regclass), 'M4 chk_base_positive must exist (the scaling divides by base_amount)';
  ASSERT pg_get_functiondef('public.edit_checkout_line(uuid,uuid[],numeric,text,text)'::regprocedure) LIKE '%this package has no price to scale%', 'M4 the RPC guards base_amount <= 0';

  RAISE NOTICE 'edit_checkout_line cases passed';
END $$;

-- ---------- logic audit (10 Dec): everything that reads an edited booking ----------
-- 20: tiered (Sita, Master 1,800) edited down, then the person is changed on the plain booking path. 21, 22: packages (3,500 + 2,500) edited up then back / down.
-- 23: price lowered, then a payment of the OLD price. 24, 25: pending discount request, edited down / up. 26: tiered, raised, plain reassign. 27: 1,200 paid.
SELECT pg_temp.mk(20, '2', '2', 1800), pg_temp.mk(21, '3', '1', 6000), pg_temp.mk(22, '3', '1', 6000), pg_temp.mk(23, '1', '1', 1500),
       pg_temp.mk(24, '1', '1', 1500), pg_temp.mk(25, '1', '1', 1500), pg_temp.mk(26, '2', '2', 1800), pg_temp.mk(27, '1', '1', 1500);
INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, display_order, date, start_time, end_time, base_share_amount)
  SELECT b.id, '61500000-0000-0000-0000-0000000f0001', pg_temp.t(x.th), x.ord, b.date, x.st, x.st + interval '30 minutes', x.amt
    FROM bookings b, (VALUES (1, 1, time '11:00', 3500), (3, 2, time '11:30', 2500)) x(th, ord, st, amt) WHERE b.id IN (pg_temp.b(21), pg_temp.b(22));
INSERT INTO notifications (user_id, type, title, body, booking_id) VALUES
  ('61500000-0000-0000-0000-000000000102', 'discount_request', 'ZZ615 request', 'ZZ615', pg_temp.b(24));
UPDATE bookings SET discount_amount = 300, discount_status = 'pending', discount_reason = 'Regular', discount_requested_by = '61500000-0000-0000-0000-000000000101',
                    discount_requested_to = '61500000-0000-0000-0000-000000000102' WHERE id IN (pg_temp.b(24), pg_temp.b(25));
INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (pg_temp.b(27), 1200, 'Cash', '61500000-0000-0000-0000-000000000102');
CREATE FUNCTION pg_temp.shares(bk int) RETURNS numeric LANGUAGE sql AS $$ SELECT SUM(base_share_amount) FROM booking_combo_items WHERE booking_id = pg_temp.b(bk) $$;

DO $$
DECLARE r jsonb; n int;
BEGIN
  -- A1 a 'Price edited' discount belongs to the old person's price: changing the person on the plain booking path (assignTherapist) reprices to the new
  -- person's tier price and voids it, as edit_checkout_line does. Before the fix this left 500 less a 300 discount = 200, a price nobody typed.
  PERFORM pg_temp.ed(1, 20, NULL, 1500, 'Agreed price');
  ASSERT pg_temp.amt(20) = '1800/300/1500/approved/Price edited', 'A1 setup ' || pg_temp.amt(20);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '61500000-0000-0000-0000-000000000102', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE bookings SET therapist_id = pg_temp.t(3) WHERE id = pg_temp.b(20);
  RESET ROLE;
  ASSERT pg_temp.amt(20) = '500/0/500/none/-', 'A1 plain reassign voids the price edit ' || pg_temp.amt(20);
  -- A1b a raised tiered price is reset by the same reassign (new person's tier price), no discount appears from nowhere
  PERFORM pg_temp.ed(1, 26, NULL, 2500, 'Extra');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '61500000-0000-0000-0000-000000000102', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE bookings SET therapist_id = pg_temp.t(3) WHERE id = pg_temp.b(26);
  RESET ROLE;
  ASSERT pg_temp.amt(26) = '500/0/500/none/-', 'A1b ' || pg_temp.amt(26);

  -- A2 package: raise then back to the booked price, and raise then lower: the shares follow the price every time (issue_invoice needs shares = base)
  PERFORM pg_temp.ed(1, 21, NULL, 7000, 'Extra');
  ASSERT pg_temp.shares(21) = 7000, 'A2 raise shares ' || pg_temp.shares(21);
  PERFORM pg_temp.ed(1, 21, NULL, 6000, 'Back');
  ASSERT pg_temp.amt(21) = '6000/0/6000/none/-' AND pg_temp.shares(21) = 6000, 'A2 back to booked ' || pg_temp.amt(21) || ' shares ' || pg_temp.shares(21);
  ASSERT (SELECT string_agg(base_share_amount::int::text, ',' ORDER BY display_order) FROM booking_combo_items WHERE booking_id = pg_temp.b(21)) = '3500,2500', 'A2 shares back to 3500,2500';
  PERFORM pg_temp.ed(1, 22, NULL, 7000, 'Extra');
  PERFORM pg_temp.ed(1, 22, NULL, 5500, 'Cheaper');
  ASSERT pg_temp.amt(22) = '6000/500/5500/approved/Price edited' AND pg_temp.shares(22) = 6000, 'A2 raise then lower ' || pg_temp.amt(22) || ' shares ' || pg_temp.shares(22);

  -- A3 pay the old amount: the price is lowered to 1,000 after the screen showed 1,500. The wallet / voucher / membership functions call
  -- _assert_payment_within_due (migration 493: final_amount - SUM(payments), the due record_booking_payment uses): 1,500 is refused, 1,000 settles,
  -- a zero 'No Charge' row is never refused. (End-to-end through the real functions and every tax mode: znly-618-pay.sql.)
  PERFORM pg_temp.ed(2, 23, NULL, 1000, 'Deal');
  RESET ROLE;
  BEGIN
    PERFORM public._assert_payment_within_due(pg_temp.b(23), 1500);
    ASSERT false, 'A3 a payment past the price must be refused';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN ASSERT SQLERRM LIKE 'OVERPAYMENT_PRICE_CHANGED%', 'A3 wrong error ' || SQLERRM; END;
  PERFORM public._assert_payment_within_due(pg_temp.b(23), 1000);
  INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (pg_temp.b(23), 1000, 'Cash', '61500000-0000-0000-0000-000000000102');
  ASSERT (SELECT payment_status FROM bookings WHERE id = pg_temp.b(23)) = 'paid', 'A3 settled at the new price';
  INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (pg_temp.b(23), 0, 'No Charge', '61500000-0000-0000-0000-000000000102');
  PERFORM public._assert_payment_within_due(pg_temp.b(23), 0);

  -- A4 a pending discount request is replaced by the edit: lower -> approved 'Price edited', raise -> none; the approver's "approve" (WHERE pending) then
  -- finds nothing; the bell item for the request is read.
  PERFORM pg_temp.ed(1, 24, NULL, 1200, 'Deal');
  ASSERT pg_temp.amt(24) = '1500/300/1200/approved/Price edited', 'A4 lower replaces pending ' || pg_temp.amt(24);
  ASSERT (SELECT discount_requested_by IS NULL AND discount_requested_to IS NULL FROM bookings WHERE id = pg_temp.b(24)), 'A4 request fields cleared';
  UPDATE bookings SET discount_status = 'approved', discount_approved_by = '61500000-0000-0000-0000-000000000102' WHERE id = pg_temp.b(24) AND discount_status = 'pending';
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 0, 'A4 approving the stale request changes nothing';
  ASSERT (SELECT read FROM notifications WHERE booking_id = pg_temp.b(24) AND type = 'discount_request'), 'A4 request bell item closed';
  PERFORM pg_temp.ed(1, 25, NULL, 2000, 'Extra');
  ASSERT pg_temp.amt(25) = '2000/0/2000/none/-', 'A4 raise replaces pending ' || pg_temp.amt(25);

  -- A5 partial payment: raise stays partial; lower to the paid amount settles it; below the paid amount is refused
  PERFORM pg_temp.ed(1, 27, NULL, 2500, 'Extra');
  ASSERT (SELECT payment_status FROM bookings WHERE id = pg_temp.b(27)) = 'partial', 'A5 raise stays partial';
  PERFORM pg_temp.ed(2, 27, NULL, 1200, 'Deal');
  ASSERT pg_temp.amt(27) = '1500/300/1200/approved/Price edited' AND (SELECT payment_status FROM bookings WHERE id = pg_temp.b(27)) = 'paid', 'A5 lower to the paid amount settles it';

  RAISE NOTICE 'logic audit cases passed';
END $$;

-- ---------- the overpayment check must never block a real checkout (lead review): split / group / earlier-balance payments with paise ----------
-- 31-33: three bookings of 333.33 / 333.33 / 333.34 (one 1,000.00 bill) paid by one group payment, each as two tenders. 34: 1,000 paid 333.33 then the rest
-- ("Add to this payment" = an earlier balance, via the group path). 35: a 1.00 booking split 0.33 + 0.33 + 0.34. 36: a membership-mode row up to the price.
SELECT pg_temp.mk(31, '1', '1', 333.33), pg_temp.mk(32, '1', '1', 333.33), pg_temp.mk(33, '1', '1', 333.34), pg_temp.mk(34, '1', '1', 1000),
       pg_temp.mk(35, '1', '1', 1.00), pg_temp.mk(36, '1', '1', 700.50);
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '61500000-0000-0000-0000-000000000101', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.record_group_payment(jsonb_build_array(
    jsonb_build_object('booking_id', pg_temp.b(31), 'tenders', jsonb_build_array(jsonb_build_object('amount', 111.11, 'payment_mode', 'Cash'), jsonb_build_object('amount', 222.22, 'payment_mode', 'Khalti'))),
    jsonb_build_object('booking_id', pg_temp.b(32), 'tenders', jsonb_build_array(jsonb_build_object('amount', 111.11, 'payment_mode', 'Cash'), jsonb_build_object('amount', 222.22, 'payment_mode', 'Khalti'))),
    jsonb_build_object('booking_id', pg_temp.b(33), 'tenders', jsonb_build_array(jsonb_build_object('amount', 111.12, 'payment_mode', 'Cash'), jsonb_build_object('amount', 222.22, 'payment_mode', 'Khalti')))));
  RESET ROLE;
  ASSERT (SELECT count(*) FROM bookings WHERE id IN (pg_temp.b(31), pg_temp.b(32), pg_temp.b(33)) AND payment_status = 'paid') = 3, 'B1 group payment with paise settles all three';
  -- an earlier balance: part now, the rest later through the group path
  PERFORM public.record_booking_payment(pg_temp.b(34), '[{"amount":333.33,"payment_mode":"Cash"}]'::jsonb, gen_random_uuid(), NULL);
  SET LOCAL ROLE authenticated;
  r := public.record_group_payment(jsonb_build_array(jsonb_build_object('booking_id', pg_temp.b(34), 'tenders', jsonb_build_array(jsonb_build_object('amount', 666.67, 'payment_mode', 'Cash')))));
  RESET ROLE;
  ASSERT (SELECT payment_status FROM bookings WHERE id = pg_temp.b(34)) = 'paid', 'B2 earlier balance settles';
  -- a split of one booking in three paise-sized rows
  SET LOCAL ROLE authenticated;
  PERFORM public.record_booking_payment(pg_temp.b(35), '[{"amount":0.33,"payment_mode":"Cash"},{"amount":0.33,"payment_mode":"Khalti"},{"amount":0.34,"payment_mode":"Cash"}]'::jsonb, gen_random_uuid(), NULL);
  RESET ROLE;
  ASSERT (SELECT payment_status FROM bookings WHERE id = pg_temp.b(35)) = 'paid', 'B3 three-way split of 1.00';
  -- a wallet payment: up to the price passes, a paisa over is refused (the shared due-check every wallet function calls)
  INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (pg_temp.b(36), 700.49, 'Membership', '61500000-0000-0000-0000-000000000102');
  BEGIN
    PERFORM public._assert_payment_within_due(pg_temp.b(36), 0.02);
    ASSERT false, 'B4 a paisa over the price must be refused';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL; END;
  PERFORM public._assert_payment_within_due(pg_temp.b(36), 0.01);
  INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (pg_temp.b(36), 0.01, 'Membership', '61500000-0000-0000-0000-000000000102');
  ASSERT (SELECT payment_status FROM bookings WHERE id = pg_temp.b(36)) = 'paid', 'B4 exactly the price settles';
  RAISE NOTICE 'checkout paise cases passed';
END $$;

-- ---------- invariants over every booking that has a line edit (the all-tenant monitor query; each rule must FAIL on a broken row) ----------
-- Returns one row per violation: rule, booking. Empty = healthy.
CREATE FUNCTION pg_temp.money_violations() RETURNS TABLE(rule text, booking_id uuid) LANGUAGE sql AS $$
  WITH e AS (SELECT DISTINCT e.booking_id FROM booking_line_edits e),
  pay AS (SELECT b.id, COALESCE((SELECT SUM(amount) FROM payments WHERE booking_id = b.id), 0) AS paid,
                 COALESCE((SELECT SUM(amount) FROM payment_refunds WHERE booking_id = b.id), 0) AS refunded
            FROM bookings b WHERE b.id IN (SELECT booking_id FROM e))
  SELECT 'base - discount = final', b.id FROM bookings b JOIN e ON e.booking_id = b.id WHERE b.base_amount - b.discount_amount <> b.final_amount
  UNION ALL SELECT 'discount between 0 and base', b.id FROM bookings b JOIN e ON e.booking_id = b.id WHERE b.discount_amount < 0 OR b.discount_amount > b.base_amount
  -- tax-aware: a VAT add-on tenant legitimately collects the price + tax + products, so the cap applies to every other tax mode
  UNION ALL SELECT 'payments - refunds <= final', b.id FROM bookings b JOIN pay ON pay.id = b.id
             JOIN branches br ON br.id = b.branch_id JOIN organizations o ON o.id = br.org_id
             WHERE COALESCE(o.settings->>'billing_tax_mode', 'inclusive') <> 'addon' AND pay.paid - pay.refunded > b.final_amount
  UNION ALL SELECT 'payment_status matches payments', b.id FROM bookings b JOIN pay ON pay.id = b.id
             WHERE b.status NOT IN ('Cancelled', 'No Show') AND b.payment_status <> 'refunded'
               AND b.payment_status <> CASE WHEN pay.paid >= b.final_amount THEN 'paid' WHEN pay.paid > 0 THEN 'partial' ELSE 'unpaid' END
  UNION ALL SELECT 'package shares add up to base', b.id FROM bookings b JOIN e ON e.booking_id = b.id
             WHERE EXISTS (SELECT 1 FROM booking_combo_items ci WHERE ci.booking_id = b.id)
               AND (SELECT SUM(ci.base_share_amount) FROM booking_combo_items ci WHERE ci.booking_id = b.id) <> b.base_amount
  UNION ALL SELECT 'Price edited discount has an edit row', b.id FROM bookings b
             WHERE b.discount_reason = 'Price edited' AND NOT EXISTS (SELECT 1 FROM booking_line_edits x WHERE x.booking_id = b.id)
$$;

DO $$
DECLARE n int; v_id uuid := pg_temp.b(21);
BEGIN
  -- healthy: every edit this file made leaves nothing broken
  SELECT count(*) INTO n FROM pg_temp.money_violations() WHERE booking_id::text LIKE '61500000-%';
  ASSERT n = 0, 'I0 the edited bookings break a rule: ' || (SELECT string_agg(rule || ' ' || booking_id::text, '; ') FROM pg_temp.money_violations() WHERE booking_id::text LIKE '61500000-%');

  -- each rule must catch a deliberately broken row (triggers are bypassed with replica role so the row can be broken)
  -- (the table's own CHECK chk_final_amount already refuses I1 in normal life; dropped here, inside the rolled-back transaction, to prove the monitor catches it too)
  SET LOCAL session_replication_role = replica;
  ALTER TABLE bookings DROP CONSTRAINT chk_final_amount;
  UPDATE bookings SET final_amount = final_amount + 1 WHERE id = v_id;
  ASSERT EXISTS (SELECT 1 FROM pg_temp.money_violations() WHERE rule = 'base - discount = final' AND booking_id = v_id), 'I1 must catch final <> base - discount';
  UPDATE bookings SET final_amount = base_amount - discount_amount, discount_amount = base_amount + 1 WHERE id = v_id;
  ASSERT EXISTS (SELECT 1 FROM pg_temp.money_violations() WHERE rule = 'discount between 0 and base' AND booking_id = v_id), 'I2 must catch discount > base';
  UPDATE bookings SET discount_amount = 0, final_amount = base_amount WHERE id = v_id;
  INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (v_id, 9000, 'Cash', '61500000-0000-0000-0000-000000000102');
  ASSERT EXISTS (SELECT 1 FROM pg_temp.money_violations() WHERE rule = 'payments - refunds <= final' AND booking_id = v_id), 'I3 must catch an overpayment';
  ASSERT EXISTS (SELECT 1 FROM pg_temp.money_violations() WHERE rule = 'payment_status matches payments' AND booking_id = v_id), 'I4 must catch a status that disagrees with the payments';
  DELETE FROM payments WHERE booking_id = v_id;
  UPDATE bookings SET payment_status = 'unpaid' WHERE id = v_id;
  UPDATE booking_combo_items SET base_share_amount = base_share_amount + 1 WHERE booking_id = v_id AND display_order = 1;
  ASSERT EXISTS (SELECT 1 FROM pg_temp.money_violations() WHERE rule = 'package shares add up to base' AND booking_id = v_id), 'I5 must catch shares <> base';
  UPDATE booking_combo_items SET base_share_amount = base_share_amount - 1 WHERE booking_id = v_id AND display_order = 1;
  UPDATE bookings SET discount_reason = 'Price edited', discount_amount = 100, final_amount = base_amount - 100 WHERE id = pg_temp.b(13);
  ASSERT EXISTS (SELECT 1 FROM pg_temp.money_violations() WHERE rule = 'Price edited discount has an edit row' AND booking_id = pg_temp.b(13)), 'I6 must catch a Price edited discount with no edit row';
  SET LOCAL session_replication_role = origin;
  RAISE NOTICE 'invariants hold and each fails on a broken row';
END $$;

-- Audit table: readable only with the booking, never written directly.
DO $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '61500000-0000-0000-0000-000000000101', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM booking_line_edits WHERE booking_id = pg_temp.b(1);   ASSERT n = 2, 'V1 own org reads its edits, got ' || n;
  BEGIN
    INSERT INTO booking_line_edits (booking_id, org_id, branch_id, edited_by, booked_price, new_price, old_base, new_base, old_discount, new_discount)
    VALUES (pg_temp.b(1), '61500000-0000-0000-0000-00000000000a', '61500000-0000-0000-0000-0000000000a1', '61500000-0000-0000-0000-000000000101', 1, 1, 1, 1, 0, 0);
    ASSERT false, 'V2 a direct insert must be refused';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE booking_line_edits SET reason = 'x'; ASSERT false, 'V3 update refused'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM booking_line_edits; ASSERT false, 'V4 delete refused'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '61500000-0000-0000-0000-000000000105', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM booking_line_edits WHERE booking_id = pg_temp.b(1);   ASSERT n = 0, 'V5 another org reads nothing, got ' || n;
  RESET ROLE;
  ASSERT NOT has_function_privilege('anon', 'edit_checkout_line(uuid,uuid[],numeric,text,text)', 'EXECUTE'), 'V6 anon cannot call it';
  RAISE NOTICE 'audit table rules passed';
END $$;

ROLLBACK;
\echo 'ZNLY-615: ALL PASSED'
