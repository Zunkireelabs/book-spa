-- ZNLY-787 (migration 522, the combo offer, written as 517): reschedule_booking must be the 519 body PLUS the combo offer columns, not the 515 body.
-- 517 redefined reschedule_booking from the 515 text; applied after 519 it silently dropped moved_to_id (a customer cancel stops following a moved booking)
-- and marketplace_owner_email / booking_source / the owner-carry flag (a staff reschedule of a marketplace booking loses its owner).
-- Scratch / CI database only. ONE transaction, ROLLS BACK. Modelled on znly-777.sql.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ787 test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone) VALUES
  ('78700000-0000-0000-0000-00000000000a', 'ZZ787 A', 'ZZ787A', 'zz787-a', '{}', true, false);
INSERT INTO branches (id, name, org_id, is_active, phone, open_time, close_time) VALUES
  ('78700000-0000-0000-0000-0000000000a1', 'ZZ787 A1', '78700000-0000-0000-0000-00000000000a', true, '015550787', '06:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('78700000-0000-0000-0000-0000000e00a1', '78700000-0000-0000-0000-0000000000a1', 'ZZ787 Room', 20, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, is_combo, offer_enabled, offer_type, offer_value) VALUES
  ('78700000-0000-0000-0000-0000000f00a1', 'ZZ787 Cut', 60, 1000, '78700000-0000-0000-0000-00000000000a', false, false, NULL, NULL),
  ('78700000-0000-0000-0000-0000000f00a2', 'ZZ787 Step 1', 30, 1000, '78700000-0000-0000-0000-00000000000a', false, false, NULL, NULL),
  ('78700000-0000-0000-0000-0000000f00a3', 'ZZ787 Step 2', 30, 1000, '78700000-0000-0000-0000-00000000000a', false, false, NULL, NULL),
  ('78700000-0000-0000-0000-0000000f00c1', 'ZZ787 Combo 10%', 60, 100, '78700000-0000-0000-0000-00000000000a', true, true, 'percent', 10);
INSERT INTO combo_package_components (combo_service_id, service_id, display_order) VALUES
  ('78700000-0000-0000-0000-0000000f00c1', '78700000-0000-0000-0000-0000000f00a2', 0),
  ('78700000-0000-0000-0000-0000000f00c1', '78700000-0000-0000-0000-0000000f00a3', 1);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('78700000-0000-0000-0000-000000000001', '78700000-0000-0000-0000-0000000000a1', 'Asha', 'Female', '78700000-0000-0000-0000-00000000000a', true, true, true);
INSERT INTO auth.users (id, email) VALUES ('78700000-0000-0000-0000-000000000102', 'zz787-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('78700000-0000-0000-0000-000000000102', 'zz787-mgr@example.test', 'ZZ Manager', 'manager', '78700000-0000-0000-0000-0000000000a1', '78700000-0000-0000-0000-00000000000a', 'email', 'all');
INSERT INTO user_branches (user_id, branch_id) VALUES ('78700000-0000-0000-0000-000000000102', '78700000-0000-0000-0000-0000000000a1');

CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3 + n $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('78700000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;
CREATE FUNCTION pg_temp.owner(p uuid) RETURNS text LANGUAGE sql AS $$ SELECT marketplace_owner_email FROM bookings WHERE id = p $$;
-- the staff reschedule, as the manager
CREATE FUNCTION pg_temp.rs(n int) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '78700000-0000-0000-0000-000000000102', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.reschedule_booking(pg_temp.b(n), pg_temp.day(n), '15:00', '78700000-0000-0000-0000-000000000001', NULL, 'zz787 test');
  RESET ROLE;
  RETURN (r ->> 'id')::uuid;
END $$;

-- 1: a plain marketplace booking (a trusted writer inserts it; created_by = the manager so the online-only guards stay out of the way)
INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time,
                      base_amount, discount_amount, created_by, booking_source)
VALUES (pg_temp.b(1), '78700000-0000-0000-0000-0000000000a1', '78700000-0000-0000-0000-0000000e00a1', '78700000-0000-0000-0000-0000000f00a1',
        '78700000-0000-0000-0000-000000000001', 'ZZ787 guest 1', 'carol@zz787.test', '9800078701', pg_temp.day(1), '10:00', 1000, 0,
        '78700000-0000-0000-0000-000000000102', 'marketplace');
-- 2: a marketplace booking of a combo with a 10% offer (the 487 insert writes the lines, with offer_percent 10)
-- (the combo insert is the signed-in user's own: COMBO_NOT_ALLOWED otherwise)
SELECT set_config('request.jwt.claims', json_build_object('sub', '78700000-0000-0000-0000-000000000102', 'role', 'authenticated')::text, true);
INSERT INTO bookings (id, branch_id, room_id, service_id, customer_name, customer_email, customer_phone, date, start_time,
                      base_amount, discount_amount, created_by, booking_source, combo_items_request)
VALUES (pg_temp.b(2), '78700000-0000-0000-0000-0000000000a1', '78700000-0000-0000-0000-0000000e00a1', '78700000-0000-0000-0000-0000000f00c1',
        'ZZ787 guest 2', 'dave@zz787.test', '9800078702', pg_temp.day(2), '10:00', 100, 0, '78700000-0000-0000-0000-000000000102', 'marketplace',
        jsonb_build_array(
          jsonb_build_object('component_id', NULL, 'service_id', '78700000-0000-0000-0000-0000000f00a2', 'therapist_id', NULL, 'room_id', NULL, 'display_order', 0,
                             'date', pg_temp.day(2)::text, 'start_time', '10:00'),
          jsonb_build_object('component_id', NULL, 'service_id', '78700000-0000-0000-0000-0000000f00a3', 'therapist_id', NULL, 'room_id', NULL, 'display_order', 1,
                             'date', pg_temp.day(2)::text, 'start_time', '10:30')));

-- ── A: a staff reschedule of a marketplace booking keeps the owner + source and links the old row to the new one ──
DO $$
DECLARE v uuid;
BEGIN
  PERFORM pg_temp.eq('A0 the booking starts with its owner', 'carol@zz787.test', pg_temp.owner(pg_temp.b(1)));
  v := pg_temp.rs(1);
  PERFORM pg_temp.eq('A1 the copy keeps the owner', 'carol@zz787.test', pg_temp.owner(v));
  PERFORM pg_temp.eq('A2 the copy keeps the source', 'marketplace', (SELECT booking_source FROM bookings WHERE id = v));
  PERFORM pg_temp.eq('A3 the old row points at the new one (moved_to_id, 519)', v::text, (SELECT moved_to_id::text FROM bookings WHERE id = pg_temp.b(1)));
  PERFORM pg_temp.eq('A4 the old row is Cancelled', 'Cancelled', (SELECT status::text FROM bookings WHERE id = pg_temp.b(1)));
  PERFORM pg_temp.eq('A5 the carry flag is cleared', '', current_setting('app.owner_carry', true));
END $$;

-- ── B: the same for a combo with an offer: owner + moved_to_id (519) AND the offer on every line (522) ──
DO $$
DECLARE v uuid;
BEGIN
  PERFORM pg_temp.eq('B0 the combo lines carry offer_percent 10', '2 10.00', (SELECT count(*) || ' ' || max(offer_percent) FROM booking_combo_items WHERE booking_id = pg_temp.b(2)));
  v := pg_temp.rs(2);
  PERFORM pg_temp.eq('B1 the copy keeps the owner', 'dave@zz787.test', pg_temp.owner(v));
  PERFORM pg_temp.eq('B2 the old row points at the new one', v::text, (SELECT moved_to_id::text FROM bookings WHERE id = pg_temp.b(2)));
  PERFORM pg_temp.eq('B3 the copied lines keep the offer', '2 10.00', (SELECT count(*) || ' ' || min(offer_percent) FROM booking_combo_items WHERE booking_id = v));
  PERFORM pg_temp.eq('B4 the copied booking keeps the discounted total', '1800.00', (SELECT base_amount::text FROM bookings WHERE id = v));
END $$;

SELECT 'FAILS: 0';
ROLLBACK;
