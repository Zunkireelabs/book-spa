-- ZNLY-787 (migration 522): (1) a client cannot change the price columns of a combo line (offer_percent / offer_flat / fixed_total), so it cannot set a booking's price
-- by "fixed_total = 1, then assign a team member"; (2) the normal staff flows still work; (3) a TIME-ONLY reschedule keeps the saved line shares (percent, flat price,
-- override total), a reschedule that changes a line's person re-splits. Scratch / CI database only. ONE transaction, ROLLS BACK. Modelled on znly-787.sql.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ787g test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone) VALUES
  ('78720000-0000-0000-0000-00000000000a', 'ZZ787g A', 'ZZ787GA', 'zz787g-a', '{}', true, false);
INSERT INTO branches (id, name, org_id, is_active, phone, open_time, close_time) VALUES
  ('78720000-0000-0000-0000-0000000000a1', 'ZZ787g A1', '78720000-0000-0000-0000-00000000000a', true, '015550789', '00:00', '23:59');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('78720000-0000-0000-0000-0000000e00a1', '78720000-0000-0000-0000-0000000000a1', 'ZZ787g Room', 20, true);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('78720000-0000-0000-0000-000000000001', '78720000-0000-0000-0000-0000000000a1', 'Asha', 'Female', '78720000-0000-0000-0000-00000000000a', true, true, true),
  ('78720000-0000-0000-0000-000000000002', '78720000-0000-0000-0000-0000000000a1', 'Bina', 'Female', '78720000-0000-0000-0000-00000000000a', true, true, true);
INSERT INTO auth.users (id, email) VALUES ('78720000-0000-0000-0000-000000000101', 'zz787g-staff@example.test'), ('78720000-0000-0000-0000-000000000102', 'zz787g-mgr@example.test'),
  ('78720000-0000-0000-0000-000000000103', 'zz787g-admin@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('78720000-0000-0000-0000-000000000101', 'zz787g-staff@example.test', 'ZZ Staff', 'staff', '78720000-0000-0000-0000-0000000000a1', '78720000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('78720000-0000-0000-0000-000000000102', 'zz787g-mgr@example.test', 'ZZ Manager', 'manager', '78720000-0000-0000-0000-0000000000a1', '78720000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('78720000-0000-0000-0000-000000000103', 'zz787g-admin@example.test', 'ZZ Admin', 'admin', '78720000-0000-0000-0000-0000000000a1', '78720000-0000-0000-0000-00000000000a', 'email', 'all');
INSERT INTO user_branches (user_id, branch_id) VALUES ('78720000-0000-0000-0000-000000000101', '78720000-0000-0000-0000-0000000000a1'), ('78720000-0000-0000-0000-000000000102', '78720000-0000-0000-0000-0000000000a1'),
  ('78720000-0000-0000-0000-000000000103', '78720000-0000-0000-0000-0000000000a1');
-- steps A, B (1000 each) and three combos of them: 10% off, a flat price 1500, and an own price (override) 1800
INSERT INTO services (id, org_id, name, duration_minutes, price_npr, is_combo, offer_enabled, offer_type, offer_value, combo_price_override) VALUES
  ('78720000-0000-0000-0000-0000000f00a1', '78720000-0000-0000-0000-00000000000a', 'ZZ787g step A', 30, 1000, false, false, NULL, NULL, NULL),
  ('78720000-0000-0000-0000-0000000f00a2', '78720000-0000-0000-0000-00000000000a', 'ZZ787g step B', 30, 1000, false, false, NULL, NULL, NULL),
  ('78720000-0000-0000-0000-0000000f00c1', '78720000-0000-0000-0000-00000000000a', 'ZZ787g combo 10%', 60, 100, true, true, 'percent', 10, NULL),
  ('78720000-0000-0000-0000-0000000f00c2', '78720000-0000-0000-0000-00000000000a', 'ZZ787g combo flat 1500', 60, 100, true, true, 'fixed', 1500, NULL),
  ('78720000-0000-0000-0000-0000000f00c3', '78720000-0000-0000-0000-00000000000a', 'ZZ787g combo own price 1800', 60, 100, true, false, NULL, NULL, 1800),
  ('78720000-0000-0000-0000-0000000f00c4', '78720000-0000-0000-0000-00000000000a', 'ZZ787g combo plain (no offer)', 60, 100, true, false, NULL, NULL, NULL),
  ('78720000-0000-0000-0000-0000000f00b1', '78720000-0000-0000-0000-00000000000a', 'ZZ787g one rupee', 30, 1, false, false, NULL, NULL, NULL);
INSERT INTO combo_package_components (combo_service_id, service_id, display_order)
  SELECT c, s, o FROM (VALUES ('78720000-0000-0000-0000-0000000f00c1'::uuid), ('78720000-0000-0000-0000-0000000f00c2'), ('78720000-0000-0000-0000-0000000f00c3'), ('78720000-0000-0000-0000-0000000f00c4')) c(c),
                          (VALUES ('78720000-0000-0000-0000-0000000f00a1'::uuid, 0), ('78720000-0000-0000-0000-0000000f00a2', 1)) st(s, o);

CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3 + n $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('78720000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;
CREATE FUNCTION pg_temp.shares(n int) RETURNS text LANGUAGE sql AS $$ SELECT string_agg(base_share_amount::text, '/' ORDER BY display_order) FROM booking_combo_items WHERE booking_id = pg_temp.b(n) $$;
CREATE FUNCTION pg_temp.base(n int) RETURNS text LANGUAGE sql AS $$ SELECT base_amount::text FROM bookings WHERE id = pg_temp.b(n) $$;
CREATE FUNCTION pg_temp.as_user(u int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM set_config('request.jwt.claims', json_build_object('sub', '78720000-0000-0000-0000-000000000' || u, 'role', 'authenticated')::text, true); END $$;
-- a client's UPDATE of a line (u = 101 staff, 102 manager) as role authenticated: returns the error text, or 'ok'
CREATE FUNCTION pg_temp.client_upd(u int, n int, setclause text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text := 'ok';
BEGIN
  PERFORM pg_temp.as_user(u);
  SET LOCAL ROLE authenticated;
  BEGIN EXECUTE format('UPDATE booking_combo_items SET %s WHERE booking_id = %L', setclause, pg_temp.b(n));
  EXCEPTION WHEN OTHERS THEN r := SQLERRM; END;
  RESET ROLE;
  RETURN r;
END $$;
-- a client's DELETE of the lines of booking n (optionally one display_order) as role authenticated: the error text, or 'ok'
CREATE FUNCTION pg_temp.client_del(u int, n int, ord int DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text := 'ok';
BEGIN
  PERFORM pg_temp.as_user(u);
  SET LOCAL ROLE authenticated;
  BEGIN DELETE FROM booking_combo_items WHERE booking_id = pg_temp.b(n) AND (ord IS NULL OR display_order = ord);
  EXCEPTION WHEN OTHERS THEN r := SQLERRM; END;
  RESET ROLE;
  RETURN r;
END $$;
-- a staff / manager booking of a combo, as the signed-in user, with the main person asha on the first step
CREATE FUNCTION pg_temp.book(u int, n int, combo uuid, with_th boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.as_user(u);
  SET LOCAL ROLE authenticated;
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by, combo_items_request)
  VALUES (pg_temp.b(n), '78720000-0000-0000-0000-0000000000a1', '78720000-0000-0000-0000-0000000e00a1', combo,
          CASE WHEN with_th THEN '78720000-0000-0000-0000-000000000001'::uuid END, 'ZZ787g guest ' || n, '98000789' || lpad(n::text, 2, '0'), pg_temp.day(n), '10:00', 100, 0,
          ('78720000-0000-0000-0000-000000000' || u)::uuid,
          jsonb_build_array(
            jsonb_build_object('component_id', NULL, 'service_id', '78720000-0000-0000-0000-0000000f00a1', 'therapist_id', CASE WHEN with_th THEN '78720000-0000-0000-0000-000000000001' END,
                               'room_id', NULL, 'display_order', 0, 'date', pg_temp.day(n)::text, 'start_time', '10:00'),
            jsonb_build_object('component_id', NULL, 'service_id', '78720000-0000-0000-0000-0000000f00a2', 'therapist_id', NULL, 'room_id', NULL, 'display_order', 1,
                               'date', pg_temp.day(n)::text, 'start_time', '10:30')));
  RESET ROLE;
END $$;
-- reschedule as the manager: time only (same person) or to asha's colleague bina
CREATE FUNCTION pg_temp.rs(n int, to_day int, th uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.as_user(102);
  SET LOCAL ROLE authenticated;
  r := public.reschedule_booking(pg_temp.b(n), pg_temp.day(to_day), '15:00', th, NULL, 'zz787g test');
  RESET ROLE;
  RETURN (r ->> 'id')::uuid;
END $$;

-- ── booking 1: 10% combo, 2: flat 1500, 3: own price 1800, all made by STAFF as the signed-in user ──
SELECT pg_temp.book(101, 1, '78720000-0000-0000-0000-0000000f00c1');
SELECT pg_temp.book(101, 2, '78720000-0000-0000-0000-0000000f00c2');
SELECT pg_temp.book(101, 3, '78720000-0000-0000-0000-0000000f00c3');
SELECT pg_temp.eq('N1 staff books a 10% combo: lines 900/900, base 1800', '900.00/900.00 1800.00', pg_temp.shares(1) || ' ' || pg_temp.base(1));
SELECT pg_temp.eq('N2 staff books a flat 1500 combo: lines 750/750, base 1500', '750.00/750.00 1500.00', pg_temp.shares(2) || ' ' || pg_temp.base(2));
SELECT pg_temp.eq('N3 staff books an own-price 1800 combo: lines 900/900, base 1800', '900.00/900.00 1800.00', pg_temp.shares(3) || ' ' || pg_temp.base(3));
SELECT pg_temp.eq('N4 the lines recorded the offer (10 / 1500 / 1800)', 'true',
  ((SELECT max(offer_percent) FROM booking_combo_items WHERE booking_id = pg_temp.b(1)) = 10 AND (SELECT max(offer_flat) FROM booking_combo_items WHERE booking_id = pg_temp.b(2)) = 1500
   AND (SELECT max(fixed_total) FROM booking_combo_items WHERE booking_id = pg_temp.b(3)) = 1800)::text);

-- ── G: the guard. Staff AND manager, each of the three columns (and the old one), on each kind of booking: refused, value unchanged ──
DO $$
DECLARE u int; p text; r text;
BEGIN
  FOREACH u IN ARRAY ARRAY[101, 102] LOOP
    -- 'booking|set clause': a real change each time (setting a NULL to NULL is no change, so it is only tried where the column holds a value)
    FOREACH p IN ARRAY ARRAY['1|offer_percent = 50', '2|offer_percent = 50', '3|offer_percent = 50', '1|offer_flat = 1', '2|offer_flat = 1', '3|offer_flat = 1',
                             '1|fixed_total = 1', '2|fixed_total = 1', '3|fixed_total = 1', '1|offer_percent = NULL', '2|offer_flat = NULL', '3|fixed_total = NULL',
                             '1|base_share_amount = 1', '2|base_share_amount = 1', '3|base_share_amount = 1',
                             '1|booking_id = pg_temp.b(3)', '2|booking_id = pg_temp.b(3)', '3|booking_id = pg_temp.b(1)',
                             '1|service_id = ''78720000-0000-0000-0000-0000000f00b1''', '2|service_id = ''78720000-0000-0000-0000-0000000f00b1''', '3|service_id = ''78720000-0000-0000-0000-0000000f00b1''',
                             '1|component_id = (SELECT id FROM combo_package_components WHERE combo_service_id = ''78720000-0000-0000-0000-0000000f00c2'' LIMIT 1)',
                             '2|component_id = (SELECT id FROM combo_package_components WHERE combo_service_id = ''78720000-0000-0000-0000-0000000f00c1'' LIMIT 1)',
                             '3|component_id = (SELECT id FROM combo_package_components WHERE combo_service_id = ''78720000-0000-0000-0000-0000000f00c1'' LIMIT 1)'] LOOP
      r := pg_temp.client_upd(u, split_part(p, '|', 1)::int, split_part(p, '|', 2));
      IF r NOT LIKE 'COLUMN_NOT_ALLOWED%' THEN RAISE EXCEPTION 'FAIL G user % [%]: got %', u, p, r; END IF;
    END LOOP;
  END LOOP;
  PERFORM pg_temp.eq('G1 nothing moved', '900.00/900.00 1800.00 | 750.00/750.00 1500.00 | 900.00/900.00 1800.00',
    pg_temp.shares(1) || ' ' || pg_temp.base(1) || ' | ' || pg_temp.shares(2) || ' ' || pg_temp.base(2) || ' | ' || pg_temp.shares(3) || ' ' || pg_temp.base(3));
  -- a column that is the client's to change still is: the room of a line
  PERFORM pg_temp.eq('G2 an ordinary column is not blocked', 'ok', pg_temp.client_upd(101, 1, 'commission_weight = commission_weight'));
END $$;
-- the PoC itself: fixed_total = 1 is refused, so assigning a team member afterwards cannot take the booking to 1.00
DO $$
DECLARE r text;
BEGIN
  PERFORM pg_temp.eq('P1 PoC step 1 refused', 'true', (pg_temp.client_upd(101, 3, 'fixed_total = 1') LIKE 'COLUMN_NOT_ALLOWED%')::text);
  PERFORM pg_temp.as_user(101);
  SET LOCAL ROLE authenticated;
  UPDATE booking_combo_items SET therapist_id = '78720000-0000-0000-0000-000000000002' WHERE booking_id = pg_temp.b(3) AND display_order = 1;
  RESET ROLE;
  PERFORM pg_temp.eq('P2 PoC step 2: a staff reassign re-prices and keeps the own price 1800', '1800.00', pg_temp.base(3));
END $$;
-- PE re-check PoC 1: move a flat-offer line (1500) into a dearer no-offer booking, then assign a person on it: refused, nothing moves
SELECT pg_temp.book(101, 4, '78720000-0000-0000-0000-0000000f00c4');
DO $$
BEGIN
  PERFORM pg_temp.eq('Q0 the plain combo booking is 2000.00', '1000.00/1000.00 2000.00', pg_temp.shares(4) || ' ' || pg_temp.base(4));
  PERFORM pg_temp.eq('Q1 PoC 1 step 1 refused (staff PATCH booking_id of a flat-offer line into booking 4)', 'true',
    (pg_temp.client_upd(101, 2, format('booking_id = %L', pg_temp.b(4))) LIKE 'COLUMN_NOT_ALLOWED%')::text);
  PERFORM pg_temp.as_user(101);
  SET LOCAL ROLE authenticated;
  UPDATE booking_combo_items SET therapist_id = '78720000-0000-0000-0000-000000000002' WHERE booking_id = pg_temp.b(2) AND display_order = 0;
  RESET ROLE;
  PERFORM pg_temp.eq('Q2 PoC 1 step 2: the dearer booking is untouched', '1000.00/1000.00 2000.00', pg_temp.shares(4) || ' ' || pg_temp.base(4));
  PERFORM pg_temp.eq('Q3 the flat booking kept its 2 lines and its price', '2 1500.00', (SELECT count(*) FROM booking_combo_items WHERE booking_id = pg_temp.b(2)) || ' ' || pg_temp.base(2));
  -- PoC 2: point the lines at a 1-rupee service, then assign people: refused, base unchanged
  PERFORM pg_temp.eq('Q4 PoC 2 step 1 refused (staff PATCH service_id to a 1-rupee service)', 'true',
    (pg_temp.client_upd(101, 4, 'service_id = ''78720000-0000-0000-0000-0000000f00b1''') LIKE 'COLUMN_NOT_ALLOWED%')::text);
  PERFORM pg_temp.as_user(101);
  SET LOCAL ROLE authenticated;
  UPDATE booking_combo_items SET therapist_id = '78720000-0000-0000-0000-000000000002' WHERE booking_id = pg_temp.b(4);
  RESET ROLE;
  PERFORM pg_temp.eq('Q5 PoC 2 step 2: the plain booking is still 2000.00 after assigning people', '2000.00', pg_temp.base(4));
END $$;
-- normal staff flow: reassign a step on the 10% and flat bookings (reprice runs, the offer is kept)
DO $$
BEGIN
  PERFORM pg_temp.as_user(101);
  SET LOCAL ROLE authenticated;
  UPDATE booking_combo_items SET therapist_id = '78720000-0000-0000-0000-000000000002' WHERE booking_id IN (pg_temp.b(1), pg_temp.b(2)) AND display_order = 1;
  RESET ROLE;
  PERFORM pg_temp.eq('R1 staff reassign on the 10% booking: base stays the discounted total', '1800.00', pg_temp.base(1));
  PERFORM pg_temp.eq('R2 staff reassign on the flat booking: base stays 1500', '1500.00', pg_temp.base(2));
  PERFORM pg_temp.eq('R3 lines still add up to the base (flat)', pg_temp.base(2), (SELECT sum(base_share_amount)::text FROM booking_combo_items WHERE booking_id = pg_temp.b(2)));
END $$;

-- ── T: a TIME-ONLY reschedule keeps the saved shares even when a step's price was edited since (PE's case); a person change re-splits ──
-- fresh bookings (main person asha on step A), then step B gets cheaper: 1000 -> 400
SELECT pg_temp.book(102, 11, '78720000-0000-0000-0000-0000000f00c1');
SELECT pg_temp.book(102, 12, '78720000-0000-0000-0000-0000000f00c2');
SELECT pg_temp.book(102, 13, '78720000-0000-0000-0000-0000000f00c3');
SELECT pg_temp.book(102, 14, '78720000-0000-0000-0000-0000000f00c2');
UPDATE services SET price_npr = 400 WHERE id = '78720000-0000-0000-0000-0000000f00a2';
DO $$
DECLARE v uuid;
BEGIN
  v := pg_temp.rs(11, 21, '78720000-0000-0000-0000-000000000001');
  PERFORM pg_temp.eq('T1 percent: time-only reschedule keeps 900/900 / 1800', '900.00/900.00 1800.00', (SELECT string_agg(base_share_amount::text, '/' ORDER BY display_order) FROM booking_combo_items WHERE booking_id = v) || ' ' || (SELECT base_amount::text FROM bookings WHERE id = v));
  v := pg_temp.rs(12, 22, '78720000-0000-0000-0000-000000000001');
  PERFORM pg_temp.eq('T2 flat 1500: time-only reschedule keeps 750/750 / 1500 (not 400/1000, not 1400)', '750.00/750.00 1500.00', (SELECT string_agg(base_share_amount::text, '/' ORDER BY display_order) FROM booking_combo_items WHERE booking_id = v) || ' ' || (SELECT base_amount::text FROM bookings WHERE id = v));
  v := pg_temp.rs(13, 23, '78720000-0000-0000-0000-000000000001');
  PERFORM pg_temp.eq('T3 own price 1800: time-only reschedule keeps 900/900 / 1800', '900.00/900.00 1800.00', (SELECT string_agg(base_share_amount::text, '/' ORDER BY display_order) FROM booking_combo_items WHERE booking_id = v) || ' ' || (SELECT base_amount::text FROM bookings WHERE id = v));
  PERFORM pg_temp.eq('T4 the copied lines still carry the offer columns', '1500.00', (SELECT max(offer_flat)::text FROM booking_combo_items WHERE booking_id = (SELECT moved_to_id FROM bookings WHERE id = pg_temp.b(12))));
  -- a reschedule that changes the person of a line (asha -> bina) re-splits at today's prices: the flat 1500 over 1000 + 400 = 1400 -> LEAST(1500, 1400)
  v := pg_temp.rs(14, 24, '78720000-0000-0000-0000-000000000002');
  PERFORM pg_temp.eq('M1 flat 1500, person changed: re-split at today''s prices, lines add up to the base', '1',
    (SELECT (sum(base_share_amount) = (SELECT base_amount FROM bookings WHERE id = v) AND string_agg(base_share_amount::text, '/' ORDER BY display_order) <> '750.00/750.00')::int::text FROM booking_combo_items WHERE booking_id = v));
  PERFORM pg_temp.eq('M2 flat 1500, person changed: the new person is on step A', '78720000-0000-0000-0000-000000000002',
    (SELECT therapist_id::text FROM booking_combo_items WHERE booking_id = v AND display_order = 0));
END $$;

-- ── D: a client cannot DELETE a combo line (delete one of two, then assign a person: the reprice re-sums what is left and the base drops) ──
UPDATE services SET price_npr = 1000 WHERE id = '78720000-0000-0000-0000-0000000f00a2';   -- back to 1000 (the T section made step B cheaper)
SELECT pg_temp.book(101, 5, '78720000-0000-0000-0000-0000000f00c4');
SELECT pg_temp.book(101, 6, '78720000-0000-0000-0000-0000000f00c4');
SELECT pg_temp.book(101, 7, '78720000-0000-0000-0000-0000000f00c4');
DO $$
DECLARE u int;
BEGIN
  FOREACH u IN ARRAY ARRAY[101, 102] LOOP
    PERFORM pg_temp.eq('D1 user ' || u || ' DELETE of one line refused', 'true', (pg_temp.client_del(u, 5, 1) LIKE 'COLUMN_NOT_ALLOWED: A combo step cannot be removed%')::text);
    PERFORM pg_temp.eq('D2 user ' || u || ' DELETE of all lines refused', 'true', (pg_temp.client_del(u, 5) LIKE 'COLUMN_NOT_ALLOWED: A combo step cannot be removed%')::text);
  END LOOP;
  PERFORM pg_temp.eq('D3 both lines are still there, price unchanged', '1000.00/1000.00 2000.00', pg_temp.shares(5) || ' ' || pg_temp.base(5));
  -- the PoC end to end: the delete is refused, so the assign that follows keeps the base
  PERFORM pg_temp.as_user(101);
  SET LOCAL ROLE authenticated;
  UPDATE booking_combo_items SET therapist_id = '78720000-0000-0000-0000-000000000002' WHERE booking_id = pg_temp.b(5) AND display_order = 0;
  RESET ROLE;
  PERFORM pg_temp.eq('D4 PoC: delete refused, then assign a person: base stays 2000.00 with 2 lines', '2 2000.00', (SELECT count(*) FROM booking_combo_items WHERE booking_id = pg_temp.b(5)) || ' ' || pg_temp.base(5));
END $$;
-- the cascade of a booking delete still works. Nothing in the app lets a client DELETE a booking (no DELETE policy), so the cascade is tried three ways:
--  (a) admin_delete_booking (the app's path: definer, admin only); (b) a client role given a DELETE policy for this test only, so the cascade runs under the client's session;
--  (c) the owner.
DO $$
DECLARE e text := 'none';
BEGIN
  PERFORM pg_temp.as_user(103);
  SET LOCAL ROLE authenticated;
  PERFORM public.admin_delete_booking(pg_temp.b(6), 'zz787g test: delete a combo booking');
  RESET ROLE;
  PERFORM pg_temp.eq('C1 admin_delete_booking removed the booking and its lines', '0 0', (SELECT count(*) FROM bookings WHERE id = pg_temp.b(6)) || ' ' || (SELECT count(*) FROM booking_combo_items WHERE booking_id = pg_temp.b(6)));
  CREATE POLICY zz787g_delete_probe ON bookings FOR DELETE TO authenticated USING (true);
  PERFORM pg_temp.as_user(101);
  SET LOCAL ROLE authenticated;
  BEGIN DELETE FROM bookings WHERE id = pg_temp.b(7); EXCEPTION WHEN OTHERS THEN e := SQLERRM; END;
  RESET ROLE;
  DROP POLICY zz787g_delete_probe ON bookings;
  PERFORM pg_temp.eq('C2 a client-role DELETE of a booking cascades to its lines (no guard error)', 'none 0 0', e || ' ' || (SELECT count(*) FROM bookings WHERE id = pg_temp.b(7)) || ' ' || (SELECT count(*) FROM booking_combo_items WHERE booking_id = pg_temp.b(7)));
  DELETE FROM bookings WHERE id = pg_temp.b(4);
  PERFORM pg_temp.eq('C3 the owner deleting a booking cascades to its lines', '0', (SELECT count(*) FROM booking_combo_items WHERE booking_id = pg_temp.b(4))::text);
END $$;
-- another cascade: an admin deleting a combo component sets component_id to NULL on the lines that came from it (ON DELETE SET NULL): the guard on component_id must let that through
SELECT pg_temp.book(101, 8, '78720000-0000-0000-0000-0000000f00c4');
UPDATE booking_combo_items SET component_id = (SELECT id FROM combo_package_components WHERE combo_service_id = '78720000-0000-0000-0000-0000000f00c4' AND display_order = 0)
 WHERE booking_id = pg_temp.b(8) AND display_order = 0;
DO $$
DECLARE e text := 'none';
BEGIN
  PERFORM pg_temp.eq('K0 a line is tied to its component', '1', (SELECT count(*)::text FROM booking_combo_items WHERE booking_id = pg_temp.b(8) AND component_id IS NOT NULL));
  PERFORM pg_temp.as_user(103);
  SET LOCAL ROLE authenticated;
  BEGIN DELETE FROM combo_package_components WHERE combo_service_id = '78720000-0000-0000-0000-0000000f00c4' AND display_order = 0; EXCEPTION WHEN OTHERS THEN e := SQLERRM; END;
  RESET ROLE;
  PERFORM pg_temp.eq('K1 an admin can delete a combo component that lines reference (component_id -> NULL, no guard error)', 'none 0', e || ' ' || (SELECT count(*) FROM booking_combo_items WHERE booking_id = pg_temp.b(8) AND component_id IS NOT NULL));
END $$;

-- ── L: the app's own paths that write booking_combo_items still pass the guard ──
DO $$
DECLARE r jsonb; v uuid; e text;
BEGIN
  PERFORM pg_temp.as_user(102);
  SET LOCAL ROLE authenticated;
  -- the app's only client write to this table: clearing availability_override_reason
  UPDATE booking_combo_items SET availability_override_reason = NULL WHERE booking_id = pg_temp.b(1);
  RESET ROLE;
  PERFORM pg_temp.eq('L1 availability_override_reason update passes', 'ok', pg_temp.client_upd(102, 1, 'availability_override_reason = NULL'));
  PERFORM pg_temp.eq('L2 a client may still move a line in time and room (date / start_time / room_id / display_order are not price columns)', 'ok',
    pg_temp.client_upd(102, 1, 'start_time = start_time'));
  -- the staff-assignment RPC (definer) writes the lines' people; the sum of the lines must still be the base afterwards
  PERFORM pg_temp.as_user(102);
  SET LOCAL ROLE authenticated;
  BEGIN
    r := public.assign_booking_staff(pg_temp.b(1), ARRAY['78720000-0000-0000-0000-000000000002'::uuid]);
  EXCEPTION WHEN OTHERS THEN e := SQLERRM;
  END;
  RESET ROLE;
  PERFORM pg_temp.eq('L3 assign_booking_staff on a combo booking passes the guard (no error)', 'none', COALESCE(e, 'none'));
  PERFORM pg_temp.eq('L4 ... and the lines still add up to the base', 'true', ((SELECT sum(base_share_amount) FROM booking_combo_items WHERE booking_id = pg_temp.b(1)) = (SELECT base_amount FROM bookings WHERE id = pg_temp.b(1)))::text);
  -- cancelling the booking: sync_combo_items_booking_active (definer) flips the lines' booking_active
  e := NULL;
  PERFORM pg_temp.as_user(102);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE bookings SET status = 'Cancelled', cancellation_reason = 'zz787g test' WHERE id = pg_temp.b(8);
  EXCEPTION WHEN OTHERS THEN e := SQLERRM;
  END;
  RESET ROLE;
  PERFORM pg_temp.eq('L5 cancelling a combo booking passes the guard (no error)', 'none', COALESCE(e, 'none'));
  PERFORM pg_temp.eq('L6 ... and sync_combo_items_booking_active switched its lines off', 'false', (SELECT bool_or(booking_active)::text FROM booking_combo_items WHERE booking_id = pg_temp.b(8)));
END $$;

SELECT 'FAILS: 0';
ROLLBACK;
