-- ZNLY-791 (migration 525): assign_combo_line moves ONE step of a combo booking; the start rule is combo-aware.
--   Cases: A assign + sibling untouched   B tier price follows the staff, shares = base   C busy staff (standalone booking)   C2 time-only move onto a standalone booking / a shared booking
--   C3 time-only move overfills the room   C4 time-only move after check-out   D overlap follows the booking's stamp   E paid / partial / zero-final may be staffed, price locked by payment rows; terminal / locked refused
--   F other org / other branch refused (+ staff role allowed)   F2 staff who do not do the service   G time change derives end, booking window unchanged   H unassign reprices
--   I override reason saved then cleared   J start rule (combo of no-staff steps, step needing staff, single service/room combinations)
--   V person / room checks: another org's / inactive staff, another branch's / inactive room refused with nothing saved; null clears; an absent key is not re-validated
--   K access: details-off / prices-off / own-only / view-only / other org / other branch / anon (assign_combo_line + get_combo_steps are SECURITY DEFINER)   M In-Progress keeps a person per step
--   N the stored end is kept unless the start changes   P bad p_changes
-- Scratch / CI database only. ONE transaction, ROLLS BACK. Modelled on znly-787.sql. Last line: FAILS: 0.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ791 test fixture', true);
CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

INSERT INTO organizations (id, name, code, slug, settings, allow_staff_overlap, enforce_staff_availability) VALUES
  ('79100000-0000-0000-0000-00000000000a', 'ZZ791 A', 'ZZ791A', 'zz791-a', '{}', false, false),
  ('79100000-0000-0000-0000-00000000000b', 'ZZ791 B', 'ZZ791B', 'zz791-b', '{}', false, false);
INSERT INTO branches (id, name, org_id, is_active, phone, open_time, close_time) VALUES
  ('79100000-0000-0000-0000-0000000000a1', 'ZZ791 A1', '79100000-0000-0000-0000-00000000000a', true, '015550791', '06:00', '23:00'),
  ('79100000-0000-0000-0000-0000000000a2', 'ZZ791 A2', '79100000-0000-0000-0000-00000000000a', true, '015550792', '06:00', '23:00'),
  ('79100000-0000-0000-0000-0000000000b1', 'ZZ791 B1', '79100000-0000-0000-0000-00000000000b', true, '015550793', '06:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active, requires_therapist) VALUES
  ('79100000-0000-0000-0000-0000000e00a1', '79100000-0000-0000-0000-0000000000a1', 'ZZ791 Big', 20, true, true),
  ('79100000-0000-0000-0000-0000000e00a2', '79100000-0000-0000-0000-0000000000a1', 'ZZ791 One', 1, true, true),
  ('79100000-0000-0000-0000-0000000e00a3', '79100000-0000-0000-0000-0000000000a1', 'ZZ791 Self-service', 20, true, false);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, is_combo, offer_enabled, price_type, requires_therapist) VALUES
  ('79100000-0000-0000-0000-0000000f0001', 'ZZ791 Step a',   30, 1000, '79100000-0000-0000-0000-00000000000a', false, false, 'fixed',  true),
  ('79100000-0000-0000-0000-0000000f0002', 'ZZ791 Step b',   30, 1000, '79100000-0000-0000-0000-00000000000a', false, false, 'fixed',  true),
  ('79100000-0000-0000-0000-0000000f0003', 'ZZ791 Step tiered', 30, 800, '79100000-0000-0000-0000-00000000000a', false, false, 'tiered', true),
  ('79100000-0000-0000-0000-0000000f0004', 'ZZ791 Free 1',   30, 500,  '79100000-0000-0000-0000-00000000000a', false, false, 'fixed',  false),
  ('79100000-0000-0000-0000-0000000f0005', 'ZZ791 Free 2',   30, 500,  '79100000-0000-0000-0000-00000000000a', false, false, 'fixed',  false),
  ('79100000-0000-0000-0000-0000000f0006', 'ZZ791 Step x (T1 only)', 30, 1000, '79100000-0000-0000-0000-00000000000a', false, false, 'fixed', true),
  ('79100000-0000-0000-0000-0000000f0007', 'ZZ791 Single 60', 60, 1000, '79100000-0000-0000-0000-00000000000a', false, false, 'fixed', true),
  ('79100000-0000-0000-0000-0000000f0008', 'ZZ791 Step b2', 30, 1000, '79100000-0000-0000-0000-00000000000b', false, false, 'fixed', true),
  ('79100000-0000-0000-0000-0000000f00c1', 'ZZ791 Combo a+b',      60, 100, '79100000-0000-0000-0000-00000000000a', true, false, 'fixed', true),
  ('79100000-0000-0000-0000-0000000f00c2', 'ZZ791 Combo a+tiered', 60, 100, '79100000-0000-0000-0000-00000000000a', true, false, 'fixed', true),
  ('79100000-0000-0000-0000-0000000f00c3', 'ZZ791 Combo free+free', 60, 100, '79100000-0000-0000-0000-00000000000a', true, false, 'fixed', true),
  ('79100000-0000-0000-0000-0000000f00c4', 'ZZ791 Combo free+a',   60, 100, '79100000-0000-0000-0000-00000000000a', true, false, 'fixed', true),
  ('79100000-0000-0000-0000-0000000f00c5', 'ZZ791 Combo x+a',      60, 100, '79100000-0000-0000-0000-00000000000a', true, false, 'fixed', true),
  ('79100000-0000-0000-0000-0000000f00c6', 'ZZ791 Combo B',        30, 100, '79100000-0000-0000-0000-00000000000b', true, false, 'fixed', true);
INSERT INTO combo_package_components (combo_service_id, service_id, display_order) VALUES
  ('79100000-0000-0000-0000-0000000f00c1', '79100000-0000-0000-0000-0000000f0001', 0), ('79100000-0000-0000-0000-0000000f00c1', '79100000-0000-0000-0000-0000000f0002', 1),
  ('79100000-0000-0000-0000-0000000f00c2', '79100000-0000-0000-0000-0000000f0001', 0), ('79100000-0000-0000-0000-0000000f00c2', '79100000-0000-0000-0000-0000000f0003', 1),
  ('79100000-0000-0000-0000-0000000f00c3', '79100000-0000-0000-0000-0000000f0004', 0), ('79100000-0000-0000-0000-0000000f00c3', '79100000-0000-0000-0000-0000000f0005', 1),
  ('79100000-0000-0000-0000-0000000f00c4', '79100000-0000-0000-0000-0000000f0004', 0), ('79100000-0000-0000-0000-0000000f00c4', '79100000-0000-0000-0000-0000000f0001', 1),
  ('79100000-0000-0000-0000-0000000f00c5', '79100000-0000-0000-0000-0000000f0006', 0), ('79100000-0000-0000-0000-0000000f00c5', '79100000-0000-0000-0000-0000000f0001', 1),
  ('79100000-0000-0000-0000-0000000f00c6', '79100000-0000-0000-0000-0000000f0008', 0);
INSERT INTO price_tiers (id, org_id, name) VALUES ('79100000-0000-0000-0000-0000000a0001', '79100000-0000-0000-0000-00000000000a', 'ZZ791 tier');
INSERT INTO service_tier_prices (service_id, price_tier_id, price_npr) VALUES ('79100000-0000-0000-0000-0000000f0003', '79100000-0000-0000-0000-0000000a0001', 700);
INSERT INTO rooms (id, branch_id, name, capacity, is_active, requires_therapist) VALUES
  ('79100000-0000-0000-0000-0000000e00a4', '79100000-0000-0000-0000-0000000000a1', 'ZZ791 Soon inactive', 20, true, true),   -- switched off after step 44 is booked in it (V)
  ('79100000-0000-0000-0000-0000000e00a5', '79100000-0000-0000-0000-0000000000a2', 'ZZ791 Branch A2 room', 20, true, true);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online, price_tier_id) VALUES
  ('79100000-0000-0000-0000-000000000104', '79100000-0000-0000-0000-0000000000a1', 'ZZ T4 inactive', 'Female', '79100000-0000-0000-0000-00000000000a', false, true, true, NULL),
  ('79100000-0000-0000-0000-000000000105', '79100000-0000-0000-0000-0000000000b1', 'ZZ T5 org B',    'Female', '79100000-0000-0000-0000-00000000000b', true, true, true, NULL),
  ('79100000-0000-0000-0000-000000000101', '79100000-0000-0000-0000-0000000000a1', 'ZZ T1 Asha',  'Female', '79100000-0000-0000-0000-00000000000a', true, true, true, '79100000-0000-0000-0000-0000000a0001'),
  ('79100000-0000-0000-0000-000000000102', '79100000-0000-0000-0000-0000000000a1', 'ZZ T2 Bina',  'Female', '79100000-0000-0000-0000-00000000000a', true, true, true, NULL),
  ('79100000-0000-0000-0000-000000000103', '79100000-0000-0000-0000-0000000000a1', 'ZZ T3 Chitra','Female', '79100000-0000-0000-0000-00000000000a', true, true, true, NULL);
-- Step x is done by T1 only (an allow-list exists for it at this branch, so T2 is not eligible)
INSERT INTO service_therapists (service_id, therapist_id) VALUES ('79100000-0000-0000-0000-0000000f0006', '79100000-0000-0000-0000-000000000101');
INSERT INTO auth.users (id, email) VALUES
  ('79100000-0000-0000-0000-000000000201', 'zz791-mgr@example.test'), ('79100000-0000-0000-0000-000000000202', 'zz791-staff@example.test'),
  ('79100000-0000-0000-0000-000000000203', 'zz791-mgr-a2@example.test'), ('79100000-0000-0000-0000-000000000204', 'zz791-mgr-b@example.test'),
  ('79100000-0000-0000-0000-000000000205', 'zz791-admin@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('79100000-0000-0000-0000-000000000201', 'zz791-mgr@example.test',    'ZZ Manager A1', 'manager', '79100000-0000-0000-0000-0000000000a1', '79100000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('79100000-0000-0000-0000-000000000202', 'zz791-staff@example.test',  'ZZ Staff A1',   'staff',   '79100000-0000-0000-0000-0000000000a1', '79100000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('79100000-0000-0000-0000-000000000203', 'zz791-mgr-a2@example.test', 'ZZ Manager A2', 'manager', '79100000-0000-0000-0000-0000000000a2', '79100000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('79100000-0000-0000-0000-000000000204', 'zz791-mgr-b@example.test',  'ZZ Manager B1', 'manager', '79100000-0000-0000-0000-0000000000b1', '79100000-0000-0000-0000-00000000000b', 'email', 'all'),
  ('79100000-0000-0000-0000-000000000205', 'zz791-admin@example.test',  'ZZ Admin A',    'admin',   '79100000-0000-0000-0000-0000000000a1', '79100000-0000-0000-0000-00000000000a', 'email', 'all');
INSERT INTO user_branches (user_id, branch_id) VALUES
  ('79100000-0000-0000-0000-000000000201', '79100000-0000-0000-0000-0000000000a1'), ('79100000-0000-0000-0000-000000000202', '79100000-0000-0000-0000-0000000000a1'),
  ('79100000-0000-0000-0000-000000000203', '79100000-0000-0000-0000-0000000000a2'), ('79100000-0000-0000-0000-000000000204', '79100000-0000-0000-0000-0000000000b1'),
  ('79100000-0000-0000-0000-000000000205', '79100000-0000-0000-0000-0000000000a1');
-- extra logins for the access cases (K): 206 staff with customer details hidden, 207 staff with prices hidden, 208 an own-only staff login (is T1), 209 a view-only admin
INSERT INTO auth.users (id, email) VALUES
  ('79100000-0000-0000-0000-000000000206', 'zz791-nodetails@example.test'), ('79100000-0000-0000-0000-000000000207', 'zz791-noprices@example.test'),
  ('79100000-0000-0000-0000-000000000208', 'zz791-own@example.test'), ('79100000-0000-0000-0000-000000000209', 'zz791-viewer@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, can_view_customer_details, can_view_prices) VALUES
  ('79100000-0000-0000-0000-000000000206', 'zz791-nodetails@example.test', 'ZZ Staff no details', 'staff', '79100000-0000-0000-0000-0000000000a1', '79100000-0000-0000-0000-00000000000a', 'email', 'all', false, true),
  ('79100000-0000-0000-0000-000000000207', 'zz791-noprices@example.test',  'ZZ Staff no prices',  'staff', '79100000-0000-0000-0000-0000000000a1', '79100000-0000-0000-0000-00000000000a', 'email', 'all', true, false),
  ('79100000-0000-0000-0000-000000000208', 'zz791-own@example.test',       'ZZ Staff own only',   'staff', '79100000-0000-0000-0000-0000000000a1', '79100000-0000-0000-0000-00000000000a', 'email', 'own', true, true),
  ('79100000-0000-0000-0000-000000000209', 'zz791-viewer@example.test',    'ZZ Viewer A',         'admin_viewer', '79100000-0000-0000-0000-0000000000a1', '79100000-0000-0000-0000-00000000000a', 'email', 'all', true, true);
INSERT INTO user_branches (user_id, branch_id) SELECT ('79100000-0000-0000-0000-000000000' || n)::uuid, '79100000-0000-0000-0000-0000000000a1' FROM unnest(ARRAY[206, 207, 208, 209]) n;
UPDATE therapists SET user_id = '79100000-0000-0000-0000-000000000208' WHERE id = '79100000-0000-0000-0000-000000000101';

-- ids: pg_temp.u(n) = a user (201 manager A1, 202 staff A1, 203 manager A2, 204 manager B1, 205 admin A1), pg_temp.t(n) = a therapist, pg_temp.s(n) = a service, pg_temp.cb(n) = a combo
CREATE FUNCTION pg_temp.u(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79100000-0000-0000-0000-000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.t(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79100000-0000-0000-0000-00000000010' || n)::uuid $$;
CREATE FUNCTION pg_temp.s(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79100000-0000-0000-0000-0000000f000' || n)::uuid $$;
CREATE FUNCTION pg_temp.cb(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79100000-0000-0000-0000-0000000f00c' || n)::uuid $$;
CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3 + n $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79100000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.item(n int, ord int) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM booking_combo_items WHERE booking_id = pg_temp.b(n) AND display_order = ord $$;
CREATE FUNCTION pg_temp.tid(n int, ord int) RETURNS text LANGUAGE sql AS $$ SELECT therapist_id::text FROM booking_combo_items WHERE booking_id = pg_temp.b(n) AND display_order = ord $$;
CREATE FUNCTION pg_temp.ln(p_svc uuid, p_tid uuid, p_room uuid, p_ord int, p_day int, p_start text) RETURNS jsonb LANGUAGE sql AS
$$ SELECT jsonb_build_object('component_id', NULL, 'service_id', p_svc, 'therapist_id', p_tid, 'room_id', p_room, 'display_order', p_ord, 'date', pg_temp.day(p_day)::text, 'start_time', p_start) $$;
-- a combo booking n on day d, made by a trusted writer as user p_who (created_by = that user, as the staff create flow)
CREATE FUNCTION pg_temp.mk(n int, d int, p_combo uuid, p_branch uuid, p_who uuid, p_lines jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  INSERT INTO bookings (id, branch_id, service_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by, combo_items_request)
  VALUES (pg_temp.b(n), p_branch, p_combo, 'ZZ791 guest ' || n, '98000791' || lpad(n::text, 2, '0'), pg_temp.day(d), '10:00', 100, 0, p_who, p_lines);
END $$;
-- the usual combo a+b at branch A1 by the manager: step 0 (service a) at 10:00 with person p0, step 1 (service b) at 10:30 with person p1
CREATE FUNCTION pg_temp.mkab(n int, d int, p0 uuid, p1 uuid, p_room uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.mk(n, d, pg_temp.cb(1), '79100000-0000-0000-0000-0000000000a1', pg_temp.u(201), jsonb_build_array(
    pg_temp.ln(pg_temp.s(1), p0, p_room, 0, d, '10:00'), pg_temp.ln(pg_temp.s(2), p1, NULL, 1, d, '10:30'))) $$;
-- a plain one-service booking (optionally with a person / room)
CREATE FUNCTION pg_temp.mk1(n int, d int, p_svc uuid, p_tid uuid, p_room uuid, p_start text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(201), 'role', 'authenticated')::text, true);
  INSERT INTO bookings (id, branch_id, service_id, therapist_id, room_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by)
  VALUES (pg_temp.b(n), '79100000-0000-0000-0000-0000000000a1', p_svc, p_tid, p_room, 'ZZ791 single ' || n, '98000791' || lpad(n::text, 2, '0'), pg_temp.day(d), p_start::time, 1000, 0, pg_temp.u(201));
END $$;
-- call assign_combo_line as user p_who: 'OK' or 'SQLSTATE message'
CREATE FUNCTION pg_temp.call(p_who uuid, p_item uuid, p_changes jsonb, p_ovr text DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.assign_combo_line(p_item, p_changes, p_ovr);
    RESET ROLE; RETURN 'OK';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE; RETURN SQLSTATE || ' ' || SQLERRM;
  END;
END $$;
-- set a booking's status as user p_who: 'OK' or 'SQLSTATE message'
CREATE FUNCTION pg_temp.setst(p_who uuid, p_n int, p_status text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE bookings SET status = 'Confirmed' WHERE id = pg_temp.b(p_n) AND status = 'Pending';   -- the state machine: Pending -> Confirmed -> In-Progress
    UPDATE bookings SET status = p_status::booking_status WHERE id = pg_temp.b(p_n);
    RESET ROLE; RETURN 'OK';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE; RETURN SQLSTATE || ' ' || SQLERRM;
  END;
END $$;

-- get_combo_steps as user p_who (role authenticated): the jsonb list; and how many step rows that user can read straight from the table (RLS)
CREATE FUNCTION pg_temp.gcs(p_who uuid, p_n int) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.get_combo_steps(pg_temp.b(p_n));
  RESET ROLE; RETURN r;
END $$;
CREATE FUNCTION pg_temp.direct(p_who uuid, p_n int) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO c FROM public.booking_combo_items WHERE booking_id = pg_temp.b(p_n);
  RESET ROLE; RETURN c;
END $$;

-- ── fixture bookings (Pending; a case changes what it needs) ──
SELECT pg_temp.mkab(1, 1, NULL, NULL);                                                       -- A: both steps unassigned
SELECT pg_temp.mk(2, 2, pg_temp.cb(2), '79100000-0000-0000-0000-0000000000a1', pg_temp.u(201), jsonb_build_array(     -- B: a + tiered step (800 unassigned / 700 on T1's tier)
  pg_temp.ln(pg_temp.s(1), NULL, NULL, 0, 2, '10:00'), pg_temp.ln(pg_temp.s(3), NULL, NULL, 1, 2, '10:30')));
SELECT pg_temp.mk1(3, 3, pg_temp.s(7), pg_temp.t(1), NULL, '10:00');                         -- C: T1 has a standalone booking 10:00-11:00 on day 3
SELECT pg_temp.mkab(4, 3, NULL, NULL);                                                       --    and a combo of unassigned steps the same day
SELECT pg_temp.mkab(5, 4, pg_temp.t(1), pg_temp.t(2));                                       -- C2: step 0 is T1's at 10:00
SELECT pg_temp.mk1(6, 4, pg_temp.s(7), pg_temp.t(1), NULL, '14:00');                         --     T1 standalone 14:00-15:00
SELECT pg_temp.mk1(7, 4, pg_temp.s(7), pg_temp.t(3), NULL, '15:00');                         --     T3's booking at 15:00 with T1 as a second person 15:00-16:00
INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time) VALUES (pg_temp.b(7), pg_temp.t(1), '15:00', '16:00');
SELECT pg_temp.mkab(8, 5, pg_temp.t(1), NULL, '79100000-0000-0000-0000-0000000e00a2');      -- C3: step 0 (T1) is in the one-place room at 10:00
SELECT pg_temp.mk1(9, 5, pg_temp.s(7), pg_temp.t(3), '79100000-0000-0000-0000-0000000e00a2', '13:00');   -- the same room is taken by another booking at 13:00
SELECT pg_temp.mkab(10, 6, pg_temp.t(1), NULL);                                              -- C4: T1 checks out at 12:00
SELECT set_config('zenly.attendance_sync', 'on', true);   -- the derived-times guard lets this fixture write a check-out
INSERT INTO therapist_attendance (branch_id, therapist_id, date, status, check_in_time, check_out_time)
  VALUES ('79100000-0000-0000-0000-0000000000a1', pg_temp.t(1), pg_temp.day(6), 'Present', (pg_temp.day(6) + time '09:00') AT TIME ZONE 'Asia/Kathmandu', (pg_temp.day(6) + time '12:00') AT TIME ZONE 'Asia/Kathmandu');
SELECT pg_temp.mkab(11, 7, pg_temp.t(1), pg_temp.t(1));                                      -- D: overlap OFF (stamped false): T1 on both steps, back to back
UPDATE organizations SET allow_staff_overlap = true WHERE id = '79100000-0000-0000-0000-00000000000a';
SELECT pg_temp.mkab(12, 8, pg_temp.t(1), pg_temp.t(1));                                      --    overlap ON (stamped true)
UPDATE organizations SET allow_staff_overlap = false WHERE id = '79100000-0000-0000-0000-00000000000a';
SELECT pg_temp.mkab(15, 11, NULL, NULL);   -- E: Cancelled (13 / 14 / 41 are paid / partial / zero-final tiered combos, built just below)
SELECT pg_temp.mkab(16, 12, NULL, NULL); SELECT pg_temp.mkab(17, 13, NULL, NULL); SELECT pg_temp.mkab(18, 14, NULL, NULL);  --    No Show / Completed / day locked
SELECT pg_temp.mkab(19, 15, NULL, NULL);                                                     -- F: other org / other branch / staff role
SELECT pg_temp.mk(20, 16, pg_temp.cb(5), '79100000-0000-0000-0000-0000000000a1', pg_temp.u(201), jsonb_build_array(    -- F2: step x is done by T1 only
  pg_temp.ln(pg_temp.s(6), NULL, NULL, 0, 16, '10:00'), pg_temp.ln(pg_temp.s(1), NULL, NULL, 1, 16, '10:30')));
SELECT pg_temp.mkab(21, 17, pg_temp.t(1), NULL);                                             -- I: T1 is blocked 12:00-13:00
INSERT INTO manual_blocks (org_id, branch_id, therapist_id, block_date, start_time, duration_minutes, description)
  VALUES ('79100000-0000-0000-0000-00000000000a', '79100000-0000-0000-0000-0000000000a1', pg_temp.t(1), pg_temp.day(17), '12:00', 60, 'ZZ791 block');
SELECT pg_temp.mkab(22, 18, NULL, NULL);                                                     -- G
SELECT pg_temp.mk(23, 19, pg_temp.cb(2), '79100000-0000-0000-0000-0000000000a1', pg_temp.u(201), jsonb_build_array(    -- H: tiered step already on T1 (700, base 1700)
  pg_temp.ln(pg_temp.s(1), NULL, NULL, 0, 19, '10:00'), pg_temp.ln(pg_temp.s(3), pg_temp.t(1), NULL, 1, 19, '10:30')));
SELECT pg_temp.mk(24, -3, pg_temp.cb(3), '79100000-0000-0000-0000-0000000000a1', pg_temp.u(201), jsonb_build_array(    -- J (all dated today: a booking cannot be started ahead of its day): two steps that need no staff
  pg_temp.ln(pg_temp.s(4), NULL, NULL, 0, -3, '10:00'), pg_temp.ln(pg_temp.s(5), NULL, NULL, 1, -3, '10:30')));
SELECT pg_temp.mk(25, -3, pg_temp.cb(4), '79100000-0000-0000-0000-0000000000a1', pg_temp.u(201), jsonb_build_array(    --    one step needs no staff, one does
  pg_temp.ln(pg_temp.s(4), NULL, NULL, 0, -3, '10:00'), pg_temp.ln(pg_temp.s(1), NULL, NULL, 1, -3, '10:30')));
SELECT pg_temp.mk1(26, -3, pg_temp.s(4), NULL, '79100000-0000-0000-0000-0000000e00a1', '10:00');   -- single, service needs no staff, room does
SELECT pg_temp.mk1(27, -3, pg_temp.s(7), NULL, '79100000-0000-0000-0000-0000000e00a1', '10:00');   -- single, service and room need staff
SELECT pg_temp.mk1(28, -3, pg_temp.s(7), NULL, '79100000-0000-0000-0000-0000000e00a3', '10:00');   -- single, service needs staff, room does not
-- org B: its own combo booking (made by B's manager)
SELECT pg_temp.mk(29, 25, pg_temp.cb(6), '79100000-0000-0000-0000-0000000000b1', pg_temp.u(204), jsonb_build_array(
  pg_temp.ln('79100000-0000-0000-0000-0000000f0008', NULL, NULL, 0, 25, '10:00')));
-- K (access): 30 = a booking T1 is on (so the own-only login may open it), 31 = nobody's, 32 / 33 / 34 for the details-off / prices-off / view-only logins
SELECT pg_temp.mkab(30, 26, NULL, NULL); UPDATE bookings SET therapist_id = pg_temp.t(1) WHERE id = pg_temp.b(30);
SELECT pg_temp.mkab(31, 27, NULL, NULL); SELECT pg_temp.mkab(32, 28, NULL, NULL); SELECT pg_temp.mkab(33, 29, NULL, NULL); SELECT pg_temp.mkab(34, 30, NULL, NULL);
-- M (a booking that has started keeps a person on every step that needs one): all dated today, started with a person on each step
SELECT pg_temp.mkab(35, -3, pg_temp.t(2), pg_temp.t(3));
SELECT pg_temp.mk(36, -3, pg_temp.cb(1), '79100000-0000-0000-0000-0000000000a1', pg_temp.u(201), jsonb_build_array(    -- step 0 sits in the self-service room (12:00, other times than 35 so nobody clashes)
  pg_temp.ln(pg_temp.s(1), pg_temp.t(2), '79100000-0000-0000-0000-0000000e00a3', 0, -3, '12:00'), pg_temp.ln(pg_temp.s(2), pg_temp.t(3), NULL, 1, -3, '12:30')));
SELECT pg_temp.mk(37, -3, pg_temp.cb(4), '79100000-0000-0000-0000-0000000000a1', pg_temp.u(201), jsonb_build_array(    -- step 0 needs no staff, step 1 does
  pg_temp.ln(pg_temp.s(4), NULL, NULL, 0, -3, '14:00'), pg_temp.ln(pg_temp.s(1), pg_temp.t(3), NULL, 1, -3, '14:30')));
-- N (end time is kept unless the start changes) and P (bad p_changes)
SELECT pg_temp.mkab(39, 31, NULL, NULL); SELECT pg_temp.mkab(40, 32, NULL, NULL);
-- E (paid / partial / zero-final): a + tiered step, both steps unassigned (the tiered step is 800 unassigned / 700 on T1's tier; base 1800)
SELECT pg_temp.mk(13, 9, pg_temp.cb(2), '79100000-0000-0000-0000-0000000000a1', pg_temp.u(201), jsonb_build_array(
  pg_temp.ln(pg_temp.s(1), NULL, NULL, 0, 9, '10:00'), pg_temp.ln(pg_temp.s(3), NULL, NULL, 1, 9, '10:30')));
SELECT pg_temp.mk(14, 10, pg_temp.cb(2), '79100000-0000-0000-0000-0000000000a1', pg_temp.u(201), jsonb_build_array(
  pg_temp.ln(pg_temp.s(1), NULL, NULL, 0, 10, '10:00'), pg_temp.ln(pg_temp.s(3), NULL, NULL, 1, 10, '10:30')));
SELECT pg_temp.mk(41, 33, pg_temp.cb(2), '79100000-0000-0000-0000-0000000000a1', pg_temp.u(201), jsonb_build_array(
  pg_temp.ln(pg_temp.s(1), NULL, NULL, 0, 33, '10:00'), pg_temp.ln(pg_temp.s(3), NULL, NULL, 1, 33, '10:30')));
-- V (person / room checks): 42 = unassigned steps; 43 = steps with a person and a room; 44 = step 0 in a room that is then switched off
SELECT pg_temp.mkab(42, 34, NULL, NULL); SELECT pg_temp.mkab(43, 35, pg_temp.t(1), pg_temp.t(2), '79100000-0000-0000-0000-0000000e00a2');
SELECT pg_temp.mkab(44, 36, NULL, NULL, '79100000-0000-0000-0000-0000000e00a4');
UPDATE rooms SET is_active = false WHERE id = '79100000-0000-0000-0000-0000000e00a4';
CREATE TEMP TABLE snap AS SELECT b.id, b.start_time, b.end_time, b.base_amount, b.therapist_id FROM bookings b WHERE b.id IN (pg_temp.b(22), pg_temp.b(2));
GRANT ALL ON res, snap TO authenticated;

-- ── A: assign an unassigned step; the sibling is untouched ──
DO $$ DECLARE r text; BEGIN
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(1, 0), jsonb_build_object('therapist_id', pg_temp.t(1)));
  PERFORM pg_temp.rec('A1', 'assign step 0 to a free person', r = 'OK' AND pg_temp.tid(1, 0) = pg_temp.t(1)::text, r);
  PERFORM pg_temp.rec('A2', 'the sibling step is untouched', pg_temp.tid(1, 1) IS NULL
    AND (SELECT start_time FROM booking_combo_items WHERE id = pg_temp.item(1, 1)) = '10:30', COALESCE(pg_temp.tid(1, 1), 'null'));
END $$;

-- ── B: a tiered step: the price follows the new person and the shares still add up ──
DO $$ DECLARE r text; BEGIN
  PERFORM pg_temp.rec('B0', 'tiered step unassigned = 800, base 1800', (SELECT base_amount FROM bookings WHERE id = pg_temp.b(2)) = 1800, (SELECT base_amount::text FROM bookings WHERE id = pg_temp.b(2)));
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(2, 1), jsonb_build_object('therapist_id', pg_temp.t(1)));
  PERFORM pg_temp.rec('B1', 'assigning the tier-700 person: share 700, base 1700 = SUM(shares)',
    r = 'OK' AND (SELECT base_share_amount FROM booking_combo_items WHERE id = pg_temp.item(2, 1)) = 700
    AND (SELECT base_amount FROM bookings WHERE id = pg_temp.b(2)) = 1700
    AND (SELECT sum(base_share_amount) FROM booking_combo_items WHERE booking_id = pg_temp.b(2)) = 1700, r || ' / ' || (SELECT base_amount::text FROM bookings WHERE id = pg_temp.b(2)));
  PERFORM pg_temp.rec('B2', 'the booking window (start_time / end_time) did not move',
    (SELECT (b.start_time, b.end_time) = (s.start_time, s.end_time) FROM bookings b JOIN snap s ON s.id = b.id WHERE b.id = pg_temp.b(2)), '');
END $$;

-- ── C: the person is busy with another booking ──
DO $$ DECLARE r text; BEGIN
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(4, 0), jsonb_build_object('therapist_id', pg_temp.t(1)));
  PERFORM pg_temp.rec('C1', 'T1 has a standalone booking at 10:00: refused with the existing conflict code', r LIKE '%THERAPIST_CONFLICT%', r);
  PERFORM pg_temp.rec('C1b', 'nothing was saved', pg_temp.tid(4, 0) IS NULL, '');
END $$;

-- ── C2: a TIME-ONLY move must still run the staff conflict check (fails if the UPDATE's SET list omits therapist_id) ──
DO $$ DECLARE r text; BEGIN
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(5, 0), jsonb_build_object('start_time', '14:00'));
  PERFORM pg_temp.rec('C2a', 'time-only move onto T1''s standalone booking: THERAPIST_CONFLICT', r LIKE '%THERAPIST_CONFLICT%', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(5, 0), jsonb_build_object('start_time', '15:00'));
  PERFORM pg_temp.rec('C2b', 'time-only move onto a booking where T1 is a second person: THERAPIST_CONFLICT', r LIKE '%THERAPIST_CONFLICT%', r);
  PERFORM pg_temp.rec('C2c', 'the step stayed at 10:00', (SELECT start_time FROM booking_combo_items WHERE id = pg_temp.item(5, 0)) = '10:00', '');
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(5, 0), jsonb_build_object('start_time', '12:00'));
  PERFORM pg_temp.rec('C2d', 'control: a time-only move to a free time works', r = 'OK' AND (SELECT start_time FROM booking_combo_items WHERE id = pg_temp.item(5, 0)) = '12:00', r);
END $$;

-- ── C3: a time-only move that overfills the step's room (fails if the SET list omits room_id) ──
DO $$ DECLARE r text; BEGIN
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(8, 0), jsonb_build_object('start_time', '13:00'));
  PERFORM pg_temp.rec('C3a', 'time-only move into a room that is full at 13:00: ROOM_AT_CAPACITY', r LIKE '%ROOM_AT_CAPACITY%', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(8, 0), jsonb_build_object('start_time', '15:00'));
  PERFORM pg_temp.rec('C3b', 'control: a free time in the same room works', r = 'OK', r);
END $$;

-- ── C4: a time-only move after the person checked out ──
DO $$ DECLARE r text; BEGIN
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(10, 0), jsonb_build_object('start_time', '15:00'));
  PERFORM pg_temp.rec('C4a', 'time-only move after T1 checked out at 12:00: THERAPIST_CHECKED_OUT', r LIKE '%THERAPIST_CHECKED_OUT%', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(10, 0), jsonb_build_object('start_time', '11:00'));
  PERFORM pg_temp.rec('C4b', 'control: before check-out works', r = 'OK', r);
END $$;

-- ── D: overlap follows the booking's stamp ──
DO $$ DECLARE r text; BEGIN
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(11, 1), jsonb_build_object('start_time', '10:00'));
  PERFORM pg_temp.rec('D1', 'overlap off: a step onto its sibling''s time with the same person is refused', r <> 'OK' AND (r LIKE '23P01%' OR r LIKE '%CONFLICT%'), r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(12, 1), jsonb_build_object('start_time', '10:00'));
  PERFORM pg_temp.rec('D2', 'booking stamped overlap-allowed: the same move works', r = 'OK' AND (SELECT start_time FROM booking_combo_items WHERE id = pg_temp.item(12, 1)) = '10:00', r);
END $$;

-- ── E: a paid / part-paid / zero-final booking MAY be staffed (the price lock follows payments ROWS, 382); terminal and day-locked bookings may not ──
-- 13 paid and 14 partly paid by real payments rows (the trigger sets payment_status); a person change must leave the amounts and every step's base_share_amount where they were.
SELECT set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(201), 'role', 'authenticated')::text, true);
INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES
  (pg_temp.b(13), (SELECT final_amount FROM bookings WHERE id = pg_temp.b(13)), 'cash', pg_temp.u(201)),
  (pg_temp.b(14), 500, 'cash', pg_temp.u(201));
CREATE TEMP TABLE esnap AS SELECT b.id, b.base_amount, b.final_amount, b.payment_status::text AS ps,
  (SELECT string_agg(ci.base_share_amount::text, ',' ORDER BY ci.display_order) FROM booking_combo_items ci WHERE ci.booking_id = b.id) AS shares
  FROM bookings b WHERE b.id IN (pg_temp.b(13), pg_temp.b(14));
SET LOCAL session_replication_role = replica;   -- fixture only: put bookings in states the app reaches through the day close / the future-status guards
-- 41: a 100% discount (the only way to be 'paid' with NO payments rows: paid >= final is true for final = 0)
UPDATE bookings SET discount_amount = base_amount, final_amount = 0, payment_status = 'paid' WHERE id = pg_temp.b(41);
UPDATE bookings SET status = 'Cancelled' WHERE id = pg_temp.b(15);
UPDATE bookings SET status = 'No Show' WHERE id = pg_temp.b(16);
UPDATE bookings SET status = 'Completed' WHERE id = pg_temp.b(17);
UPDATE bookings SET is_locked = true WHERE id = pg_temp.b(18);
SET LOCAL session_replication_role = origin;
CREATE TEMP TABLE esnap3 AS SELECT b.id, b.base_amount, b.final_amount,
  (SELECT string_agg(ci.base_share_amount::text, ',' ORDER BY ci.display_order) FROM booking_combo_items ci WHERE ci.booking_id = b.id) AS shares
  FROM bookings b WHERE b.id = pg_temp.b(41);
DO $$ DECLARE r text; n int; s0 record; b record; sh text; BEGIN
  PERFORM pg_temp.rec('E0', 'fixture: 13 is paid and 14 partial through real payments rows', (SELECT ps FROM esnap WHERE id = pg_temp.b(13)) = 'paid'
    AND (SELECT ps FROM esnap WHERE id = pg_temp.b(14)) = 'partial'
    AND (SELECT count(*) FROM payments WHERE booking_id IN (pg_temp.b(13), pg_temp.b(14))) = 2, (SELECT string_agg(id::text || ':' || ps, ',') FROM esnap));
  -- E1 / E2: the tiered step moves to T1 (700 on T1's tier): allowed, and the money does not move
  FOREACH n IN ARRAY ARRAY[13, 14] LOOP
    r := pg_temp.call(pg_temp.u(201), pg_temp.item(n, 1), jsonb_build_object('therapist_id', pg_temp.t(1)));
    SELECT * INTO b FROM bookings WHERE id = pg_temp.b(n);
    SELECT * INTO s0 FROM esnap WHERE id = pg_temp.b(n);
    SELECT string_agg(ci.base_share_amount::text, ',' ORDER BY ci.display_order) INTO sh FROM booking_combo_items ci WHERE ci.booking_id = pg_temp.b(n);
    PERFORM pg_temp.rec('E' || (n - 12), CASE n WHEN 13 THEN 'paid' ELSE 'part-paid' END || ' booking (real payments row): the step is staffed, base / final / every step share unchanged',
      r = 'OK' AND pg_temp.tid(n, 1) = pg_temp.t(1)::text AND b.base_amount = s0.base_amount AND b.final_amount = s0.final_amount AND b.payment_status::text = s0.ps AND sh = s0.shares,
      r || ' | base ' || s0.base_amount || '->' || b.base_amount || ' final ' || s0.final_amount || '->' || b.final_amount || ' shares ' || s0.shares || '->' || sh);
  END LOOP;
  -- E3: 'paid' with NO payments rows (100% discount): nothing is locked, so the price re-derives from T1's tier (base 1800 -> 1700); the discount is capped at the new base, so final stays 0.
  --     Pinned so a change to this behaviour is visible.
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(41, 1), jsonb_build_object('therapist_id', pg_temp.t(1)));
  SELECT * INTO b FROM bookings WHERE id = pg_temp.b(41);
  SELECT string_agg(ci.base_share_amount::text, ',' ORDER BY ci.display_order) INTO sh FROM booking_combo_items ci WHERE ci.booking_id = pg_temp.b(41);
  SELECT * INTO s0 FROM esnap3;
  PERFORM pg_temp.rec('E3', 'zero-final booking (paid, NO payments rows): staffed; base re-derives to the new tier (1800 -> 1700), final stays 0',
    r = 'OK' AND pg_temp.tid(41, 1) = pg_temp.t(1)::text AND s0.base_amount = 1800 AND b.base_amount = 1700 AND b.final_amount = 0 AND b.payment_status::text = 'paid' AND NOT EXISTS (SELECT 1 FROM payments WHERE booking_id = pg_temp.b(41)),
    r || ' | base ' || s0.base_amount || '->' || b.base_amount || ' final ' || s0.final_amount || '->' || b.final_amount || ' shares ' || s0.shares || '->' || sh);
  FOREACH n IN ARRAY ARRAY[15, 16, 17, 18] LOOP
    r := pg_temp.call(pg_temp.u(201), pg_temp.item(n, 0), jsonb_build_object('therapist_id', pg_temp.t(2)));
    PERFORM pg_temp.rec('E' || (n - 11), CASE n WHEN 15 THEN 'Cancelled' WHEN 16 THEN 'No Show' WHEN 17 THEN 'Completed' ELSE 'day-locked' END || ' booking: refused, nothing saved',
      r <> 'OK' AND pg_temp.tid(n, 0) IS NULL AND CASE n WHEN 18 THEN r LIKE '%DAY_LOCKED%' ELSE r LIKE '%cannot move a step of a%' END, r);
  END LOOP;
END $$;

-- ── V: the person must be an active member of the caller's org, the room an active room of the booking's branch (a refusal saves nothing; the start_time sent with it is not saved either) ──
DO $$ DECLARE r text; BEGIN
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(42, 0), jsonb_build_object('therapist_id', pg_temp.t(5), 'start_time', '11:00'));
  PERFORM pg_temp.rec('V1', 'staff from ANOTHER org: INVALID_STAFF, nothing saved', r LIKE '%INVALID_STAFF%' AND pg_temp.tid(42, 0) IS NULL AND (SELECT start_time FROM booking_combo_items WHERE id = pg_temp.item(42, 0)) = '10:00', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(42, 0), jsonb_build_object('therapist_id', pg_temp.t(4), 'start_time', '11:00'));
  PERFORM pg_temp.rec('V2', 'inactive staff: THERAPIST_INACTIVE, nothing saved', r LIKE '%THERAPIST_INACTIVE%' AND pg_temp.tid(42, 0) IS NULL AND (SELECT start_time FROM booking_combo_items WHERE id = pg_temp.item(42, 0)) = '10:00', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(42, 0), jsonb_build_object('room_id', '79100000-0000-0000-0000-0000000e00a5', 'start_time', '11:00'));
  PERFORM pg_temp.rec('V3', 'a room of ANOTHER branch: INVALID_ROOM, nothing saved', r LIKE '%INVALID_ROOM%' AND (SELECT room_id FROM booking_combo_items WHERE id = pg_temp.item(42, 0)) IS NULL AND (SELECT start_time FROM booking_combo_items WHERE id = pg_temp.item(42, 0)) = '10:00', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(42, 0), jsonb_build_object('room_id', '79100000-0000-0000-0000-0000000e00a4', 'start_time', '11:00'));
  PERFORM pg_temp.rec('V4', 'an inactive room: ROOM_INACTIVE, nothing saved', r LIKE '%ROOM_INACTIVE%' AND (SELECT room_id FROM booking_combo_items WHERE id = pg_temp.item(42, 0)) IS NULL AND (SELECT start_time FROM booking_combo_items WHERE id = pg_temp.item(42, 0)) = '10:00', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(42, 0), jsonb_build_object('room_id', '79100000-0000-0000-0000-0000000e00b9'));
  PERFORM pg_temp.rec('V5', 'a room id that does not exist: INVALID_ROOM', r LIKE '%INVALID_ROOM%', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(43, 0), jsonb_build_object('therapist_id', NULL, 'room_id', NULL));
  PERFORM pg_temp.rec('V6', 'null person and null room still clear the step (nothing to check)', r = 'OK' AND pg_temp.tid(43, 0) IS NULL AND (SELECT room_id FROM booking_combo_items WHERE id = pg_temp.item(43, 0)) IS NULL, r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(44, 0), jsonb_build_object('start_time', '09:00'));
  PERFORM pg_temp.rec('V7', 'a time-only move of a step whose room was switched off later still works (an absent key is not re-validated)', r = 'OK' AND (SELECT start_time FROM booking_combo_items WHERE id = pg_temp.item(44, 0)) = '09:00', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(42, 0), jsonb_build_object('therapist_id', pg_temp.t(2), 'room_id', '79100000-0000-0000-0000-0000000e00a1'));
  PERFORM pg_temp.rec('V8', 'an active same-org person and an active same-branch room are saved', r = 'OK' AND pg_temp.tid(42, 0) = pg_temp.t(2)::text AND (SELECT room_id FROM booking_combo_items WHERE id = pg_temp.item(42, 0)) = '79100000-0000-0000-0000-0000000e00a1', r);
END $$;

-- ── F: another org, another branch, and the staff role ──
DO $$ DECLARE r text; BEGIN
  r := pg_temp.call(pg_temp.u(204), pg_temp.item(19, 0), jsonb_build_object('therapist_id', pg_temp.t(2)));
  PERFORM pg_temp.rec('F1', 'a manager of ANOTHER org cannot assign the step by id (COMBO_LINE_NOT_FOUND)', r LIKE '%COMBO_LINE_NOT_FOUND%' AND pg_temp.tid(19, 0) IS NULL, r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(29, 0), jsonb_build_object('therapist_id', pg_temp.t(2)));
  PERFORM pg_temp.rec('F1b', 'and the reverse: org A''s manager cannot touch org B''s step', r LIKE '%COMBO_LINE_NOT_FOUND%', r);
  r := pg_temp.call(pg_temp.u(203), pg_temp.item(19, 0), jsonb_build_object('therapist_id', pg_temp.t(2)));
  PERFORM pg_temp.rec('F2a', 'a manager at ANOTHER BRANCH of the same org is refused (branch check)', (r LIKE '%not at one of your branches%' OR r LIKE '%COMBO_LINE_NOT_FOUND%') AND pg_temp.tid(19, 0) IS NULL, r);   -- bookings'' own read policy already hides it (COMBO_LINE_NOT_FOUND); the explicit check is the second line
  r := pg_temp.call(pg_temp.u(202), pg_temp.item(19, 0), jsonb_build_object('therapist_id', pg_temp.t(2)));
  PERFORM pg_temp.rec('F3', 'the staff role at the booking''s branch may assign (same as reschedule_booking)', r = 'OK' AND pg_temp.tid(19, 0) = pg_temp.t(2)::text, r);
  r := pg_temp.call(pg_temp.u(205), pg_temp.item(19, 1), jsonb_build_object('therapist_id', pg_temp.t(3)));
  PERFORM pg_temp.rec('F4', 'an admin may assign', r = 'OK', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(19, 1), jsonb_build_object('colour', 'red'));
  PERFORM pg_temp.rec('F5', 'an unknown key in p_changes is refused', r LIKE '%COMBO_LINE_BAD_CHANGES%', r);
END $$;
-- anon cannot call it at all
DO $$ BEGIN
  PERFORM pg_temp.rec('F6', 'anon has no EXECUTE on assign_combo_line; authenticated does',
    NOT has_function_privilege('anon', 'public.assign_combo_line(uuid, jsonb, text)', 'EXECUTE') AND has_function_privilege('authenticated', 'public.assign_combo_line(uuid, jsonb, text)', 'EXECUTE'), '');
END $$;

-- ── F2: staff who do not perform that step's service ──
DO $$ DECLARE r text; BEGIN
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(20, 0), jsonb_build_object('therapist_id', pg_temp.t(2)));
  PERFORM pg_temp.rec('F2-1', 'T2 does not do step x: refused with the existing eligibility error', r LIKE '%NOT_ELIGIBLE%' AND pg_temp.tid(20, 0) IS NULL, r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(20, 0), jsonb_build_object('therapist_id', pg_temp.t(1)));
  PERFORM pg_temp.rec('F2-2', 'T1 does: works', r = 'OK', r);
END $$;

-- ── G: a start-time change derives the step's end; the booking's own window stays ──
DO $$ DECLARE r text; BEGIN
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(22, 1), jsonb_build_object('therapist_id', pg_temp.t(2), 'start_time', '12:00'));
  PERFORM pg_temp.rec('G1', 'step 1 moved to 12:00 with T2: end = 12:30 (start + the service''s 30 min)',
    r = 'OK' AND (SELECT (start_time, end_time) FROM booking_combo_items WHERE id = pg_temp.item(22, 1)) = ('12:00'::time, '12:30'::time), r);
  PERFORM pg_temp.rec('G2', 'bookings.start_time / end_time are unchanged',
    (SELECT (b.start_time, b.end_time) = (s.start_time, s.end_time) FROM bookings b JOIN snap s ON s.id = b.id WHERE b.id = pg_temp.b(22)), '');
  PERFORM pg_temp.rec('G3', 'step 0 did not move', (SELECT start_time FROM booking_combo_items WHERE id = pg_temp.item(22, 0)) = '10:00', '');
END $$;

-- ── H: unassign reprices to the Unassigned rate ──
DO $$ DECLARE r text; BEGIN
  PERFORM pg_temp.rec('H0', 'start: tiered step on T1 = 700, base 1700', (SELECT base_amount FROM bookings WHERE id = pg_temp.b(23)) = 1700, '');
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(23, 1), jsonb_build_object('therapist_id', NULL));
  PERFORM pg_temp.rec('H1', 'unassign (JSON null): step has no person, share 800, base 1800 = SUM(shares)',
    r = 'OK' AND pg_temp.tid(23, 1) IS NULL AND (SELECT base_amount FROM bookings WHERE id = pg_temp.b(23)) = 1800
    AND (SELECT sum(base_share_amount) FROM booking_combo_items WHERE booking_id = pg_temp.b(23)) = 1800, r);
END $$;

-- ── I: override reason: an unavailable person is refused without it, saved with it (manager), and the reason is cleared afterwards ──
UPDATE organizations SET enforce_staff_availability = true WHERE id = '79100000-0000-0000-0000-00000000000a';
DO $$ DECLARE r text; BEGIN
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(21, 0), jsonb_build_object('start_time', '12:00'));
  PERFORM pg_temp.rec('I1', 'T1 is blocked at 12:00: refused (BLOCKED)', r LIKE '%BLOCKED%', r);
  r := pg_temp.call(pg_temp.u(202), pg_temp.item(21, 0), jsonb_build_object('start_time', '12:00'), 'cover');
  PERFORM pg_temp.rec('I2', 'the staff role cannot override', r LIKE '%OVERRIDE_NOT_ALLOWED%', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(21, 0), jsonb_build_object('start_time', '12:00'), 'cover for Bina');
  PERFORM pg_temp.rec('I3', 'a manager with a reason: saved, and the reason is cleared afterwards',
    r = 'OK' AND (SELECT start_time FROM booking_combo_items WHERE id = pg_temp.item(21, 0)) = '12:00'
    AND (SELECT availability_override_reason FROM booking_combo_items WHERE id = pg_temp.item(21, 0)) IS NULL, r);
END $$;
UPDATE organizations SET enforce_staff_availability = false WHERE id = '79100000-0000-0000-0000-00000000000a';

-- ── J: the start rule ──
DO $$ DECLARE r text; BEGIN
  r := pg_temp.setst(pg_temp.u(201), 24, 'In-Progress');
  PERFORM pg_temp.rec('J1', 'combo of two steps that need no staff, none assigned: starts', r = 'OK', r);
  r := pg_temp.setst(pg_temp.u(201), 25, 'In-Progress');
  PERFORM pg_temp.rec('J2', 'a step that needs staff has none: THERAPIST_REQUIRED', r LIKE '%THERAPIST_REQUIRED%', r);
  PERFORM pg_temp.call(pg_temp.u(201), pg_temp.item(25, 1), jsonb_build_object('therapist_id', pg_temp.t(1)));
  r := pg_temp.setst(pg_temp.u(201), 25, 'In-Progress');
  PERFORM pg_temp.rec('J3', 'after that step is assigned the combo starts', r = 'OK', r);
  r := pg_temp.setst(pg_temp.u(201), 26, 'In-Progress');
  PERFORM pg_temp.rec('J4', 'single booking, service needs no staff, room does: starts', r = 'OK', r);
  r := pg_temp.setst(pg_temp.u(201), 27, 'In-Progress');
  PERFORM pg_temp.rec('J5', 'single booking, service AND room need staff, none: THERAPIST_REQUIRED (P0003)', r LIKE '03%' AND r LIKE '%THERAPIST_REQUIRED%' OR r LIKE 'P0003%', r);
  r := pg_temp.setst(pg_temp.u(201), 28, 'In-Progress');
  PERFORM pg_temp.rec('J6', 'single booking, service needs staff, room does not: starts (as before)', r = 'OK', r);
END $$;


-- ── K: who may assign a step and read a booking's steps (assign_combo_line / get_combo_steps are SECURITY DEFINER with explicit checks) ──
DO $$ DECLARE r text; g jsonb; BEGIN
  -- the restricted logins cannot read the steps from the table (migration 393), but both functions work for them
  PERFORM pg_temp.rec('K1', 'staff with customer details OFF: no direct read of the steps (the reason for the DEFINER functions)', pg_temp.direct(pg_temp.u(206), 32) = 0 AND pg_temp.direct(pg_temp.u(202), 32) = 2, '');
  g := pg_temp.gcs(pg_temp.u(206), 32);
  PERFORM pg_temp.rec('K2', 'details-OFF staff: get_combo_steps returns both steps', jsonb_array_length(g) = 2, g::text);
  r := pg_temp.call(pg_temp.u(206), pg_temp.item(32, 0), jsonb_build_object('therapist_id', pg_temp.t(2)));
  PERFORM pg_temp.rec('K3', 'details-OFF staff: assign succeeds', r = 'OK' AND pg_temp.tid(32, 0) = pg_temp.t(2)::text, r);
  g := pg_temp.gcs(pg_temp.u(207), 33);
  PERFORM pg_temp.rec('K4', 'prices-OFF staff: steps visible', jsonb_array_length(g) = 2 AND pg_temp.direct(pg_temp.u(207), 33) = 0, g::text);
  r := pg_temp.call(pg_temp.u(207), pg_temp.item(33, 1), jsonb_build_object('therapist_id', pg_temp.t(3)));
  PERFORM pg_temp.rec('K5', 'prices-OFF staff: assign succeeds', r = 'OK' AND pg_temp.tid(33, 1) = pg_temp.t(3)::text, r);
  -- own-only login (T1): its own booking only
  g := pg_temp.gcs(pg_temp.u(208), 30);
  PERFORM pg_temp.rec('K6', 'own-only login: the steps of a booking it is on are returned', jsonb_array_length(g) = 2, g::text);
  r := pg_temp.call(pg_temp.u(208), pg_temp.item(30, 0), jsonb_build_object('therapist_id', pg_temp.t(1)));
  PERFORM pg_temp.rec('K7', 'own-only login: may assign a step of its own booking', r = 'OK', r);
  g := pg_temp.gcs(pg_temp.u(208), 31);
  PERFORM pg_temp.rec('K8', 'own-only login: someone else''s booking returns no steps', g = '[]'::jsonb, g::text);
  r := pg_temp.call(pg_temp.u(208), pg_temp.item(31, 0), jsonb_build_object('therapist_id', pg_temp.t(1)));
  PERFORM pg_temp.rec('K9', 'own-only login: someone else''s booking is refused (COMBO_LINE_NOT_FOUND), nothing written', r LIKE '%COMBO_LINE_NOT_FOUND%' AND pg_temp.tid(31, 0) IS NULL, r);
  -- other org / other branch
  g := pg_temp.gcs(pg_temp.u(204), 19);
  PERFORM pg_temp.rec('K10', 'a manager of ANOTHER org reads no steps', g = '[]'::jsonb, g::text);
  g := pg_temp.gcs(pg_temp.u(203), 19);
  PERFORM pg_temp.rec('K11', 'a manager of ANOTHER BRANCH of the same org reads no steps', g = '[]'::jsonb, g::text);
  PERFORM pg_temp.rec('K12', 'the same-branch manager reads them', jsonb_array_length(pg_temp.gcs(pg_temp.u(201), 19)) = 2, '');
  -- view-only admin: reads, cannot write
  g := pg_temp.gcs(pg_temp.u(209), 34);
  PERFORM pg_temp.rec('K13', 'a view-only admin may read the steps', jsonb_array_length(g) = 2, g::text);
  r := pg_temp.call(pg_temp.u(209), pg_temp.item(34, 0), jsonb_build_object('therapist_id', pg_temp.t(2)));
  PERFORM pg_temp.rec('K14', 'a view-only admin cannot assign (role refused), nothing written', r LIKE '%role required%' AND pg_temp.tid(34, 0) IS NULL, r);
  -- no login at all
  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE authenticated;
  g := public.get_combo_steps(pg_temp.b(34));
  RESET ROLE;
  PERFORM pg_temp.rec('K15', 'no signed-in user: get_combo_steps returns no steps', g = '[]'::jsonb, g::text);
  PERFORM pg_temp.rec('K16', 'anon has no EXECUTE on either function; authenticated has it',
    NOT has_function_privilege('anon', 'public.assign_combo_line(uuid,jsonb,text)', 'EXECUTE') AND NOT has_function_privilege('anon', 'public.get_combo_steps(uuid)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.assign_combo_line(uuid,jsonb,text)', 'EXECUTE') AND has_function_privilege('authenticated', 'public.get_combo_steps(uuid)', 'EXECUTE'), '');
  -- what get_combo_steps returns: only the step fields, no customer / price / note fields
  g := pg_temp.gcs(pg_temp.u(201), 19) -> 0;
  PERFORM pg_temp.rec('K17', 'get_combo_steps returns only step fields (no customer, price or notes)',
    (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(g) k) = ARRAY['display_order','end_time','id','room','room_id','service','service_id','start_time','therapist','therapist_id']
    AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(g -> 'service') k) = ARRAY['duration_minutes','name','requires_therapist'], g::text);
END $$;

-- ── M: a booking that has started keeps a person on every step that needs one ──
DO $$ DECLARE r text; BEGIN
  PERFORM pg_temp.setst(pg_temp.u(201), 35, 'In-Progress'); PERFORM pg_temp.setst(pg_temp.u(201), 36, 'In-Progress'); PERFORM pg_temp.setst(pg_temp.u(201), 37, 'In-Progress');
  PERFORM pg_temp.rec('M0', 'the three fixtures are In-Progress', (SELECT count(*) FROM bookings WHERE id IN (pg_temp.b(35), pg_temp.b(36), pg_temp.b(37)) AND status = 'In-Progress') = 3, '');
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(35, 0), jsonb_build_object('therapist_id', NULL));
  PERFORM pg_temp.rec('M1', 'In-Progress: unassigning a step whose service and room need staff is refused (COMBO_LINE_STAFF_REQUIRED), person kept', r LIKE '%COMBO_LINE_STAFF_REQUIRED%' AND r LIKE 'P0003%' AND pg_temp.tid(35, 0) = pg_temp.t(2)::text, r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(35, 0), jsonb_build_object('therapist_id', pg_temp.t(1)));
  PERFORM pg_temp.rec('M2', 'In-Progress: moving the step to another person is fine', r = 'OK' AND pg_temp.tid(35, 0) = pg_temp.t(1)::text, r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(36, 0), jsonb_build_object('therapist_id', NULL));
  PERFORM pg_temp.rec('M3', 'In-Progress: a step in a self-service room may lose its person', r = 'OK' AND pg_temp.tid(36, 0) IS NULL, r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(36, 0), jsonb_build_object('room_id', '79100000-0000-0000-0000-0000000e00a1'));
  PERFORM pg_temp.rec('M4', 'In-Progress: moving that person-less step into a room that needs staff is refused', r LIKE '%COMBO_LINE_STAFF_REQUIRED%', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(37, 0), jsonb_build_object('room_id', '79100000-0000-0000-0000-0000000e00a1'));
  PERFORM pg_temp.rec('M5', 'In-Progress: a step whose SERVICE needs no staff may stay person-less in a staffed room', r = 'OK', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(1, 0), jsonb_build_object('therapist_id', NULL));
  PERFORM pg_temp.rec('M6', 'a Pending booking may still unassign (assign-later model)', r = 'OK', r);
END $$;

-- ── N: assigning a person / room keeps the stored end; only a start change derives it ──
UPDATE services SET duration_minutes = 45 WHERE id = pg_temp.s(1);    -- the service got longer AFTER booking 39 was made (its step 0 is stored 10:00-10:30)
DO $$ DECLARE r text; BEGIN
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(39, 0), jsonb_build_object('therapist_id', pg_temp.t(2)));
  PERFORM pg_temp.rec('N1', 'assigning a person keeps the stored end (10:30, not re-stretched to 10:45)',
    r = 'OK' AND (SELECT (start_time, end_time) FROM booking_combo_items WHERE id = pg_temp.item(39, 0)) = ('10:00'::time, '10:30'::time), r);
  PERFORM pg_temp.rec('N2', 'and the end_datetime is unchanged too', (SELECT end_datetime = (pg_temp.day(31) + time '10:30') AT TIME ZONE 'Asia/Kathmandu' FROM booking_combo_items WHERE id = pg_temp.item(39, 0)), '');
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(39, 0), jsonb_build_object('room_id', '79100000-0000-0000-0000-0000000e00a1'));
  PERFORM pg_temp.rec('N3', 'a room-only change keeps the end', r = 'OK' AND (SELECT end_time FROM booking_combo_items WHERE id = pg_temp.item(39, 0)) = '10:30', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(39, 0), jsonb_build_object('start_time', '11:00'));
  PERFORM pg_temp.rec('N4', 'a real start change derives the end from the service''s current length (11:00 + 45)',
    r = 'OK' AND (SELECT (start_time, end_time) FROM booking_combo_items WHERE id = pg_temp.item(39, 0)) = ('11:00'::time, '11:45'::time), r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(39, 1), jsonb_build_object('start_time', '10:30:00'));
  PERFORM pg_temp.rec('N5', 'the SAME start sent again (HH:MM:SS) counts as no change: end kept', r = 'OK' AND (SELECT end_time FROM booking_combo_items WHERE id = pg_temp.item(39, 1)) = '11:00', r);
END $$;
UPDATE services SET duration_minutes = 30 WHERE id = pg_temp.s(1);

-- ── P: a bad p_changes is refused with COMBO_LINE_BAD_CHANGES (never a raw cast error, never a silent clear) ──
DO $$ DECLARE r text; BEGIN
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(40, 0), jsonb_build_object('therapist_id', pg_temp.t(2)));   -- give step 0 someone to lose
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(40, 0), jsonb_build_object('start_time', ''));
  PERFORM pg_temp.rec('P1', 'start_time "" is COMBO_LINE_BAD_CHANGES', r LIKE '%COMBO_LINE_BAD_CHANGES%', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(40, 0), jsonb_build_object('start_time', '25:99'));
  PERFORM pg_temp.rec('P2', 'start_time "25:99" is COMBO_LINE_BAD_CHANGES (not a 22007 / 22008 cast error)', r LIKE '%COMBO_LINE_BAD_CHANGES%', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(40, 0), jsonb_build_object('start_time', 'abc'));
  PERFORM pg_temp.rec('P3', 'start_time "abc" is COMBO_LINE_BAD_CHANGES', r LIKE '%COMBO_LINE_BAD_CHANGES%', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(40, 0), jsonb_build_object('start_time', 1030));
  PERFORM pg_temp.rec('P4', 'start_time as a number is COMBO_LINE_BAD_CHANGES', r LIKE '%COMBO_LINE_BAD_CHANGES%', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(40, 0), jsonb_build_object('therapist_id', ''));
  PERFORM pg_temp.rec('P5', 'therapist_id "" is COMBO_LINE_BAD_CHANGES and does NOT clear the person', r LIKE '%COMBO_LINE_BAD_CHANGES%' AND pg_temp.tid(40, 0) = pg_temp.t(2)::text, r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(40, 0), jsonb_build_object('therapist_id', 'not-a-uuid'));
  PERFORM pg_temp.rec('P6', 'therapist_id "not-a-uuid" is COMBO_LINE_BAD_CHANGES (not a 22P02)', r LIKE '%COMBO_LINE_BAD_CHANGES%', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(40, 0), jsonb_build_object('room_id', ''));
  PERFORM pg_temp.rec('P7', 'room_id "" is COMBO_LINE_BAD_CHANGES', r LIKE '%COMBO_LINE_BAD_CHANGES%', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(40, 0), jsonb_build_object('room_id', 5));
  PERFORM pg_temp.rec('P8', 'room_id as a number is COMBO_LINE_BAD_CHANGES', r LIKE '%COMBO_LINE_BAD_CHANGES%', r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(40, 0), jsonb_build_object('room_id', NULL, 'therapist_id', NULL));
  PERFORM pg_temp.rec('P9', 'JSON null still clears the person and the room (Pending booking)', r = 'OK' AND pg_temp.tid(40, 0) IS NULL, r);
  r := pg_temp.call(pg_temp.u(201), pg_temp.item(40, 0), jsonb_build_object('start_time', '09:15'));
  PERFORM pg_temp.rec('P10', 'a well-formed HH:MM works', r = 'OK' AND (SELECT start_time FROM booking_combo_items WHERE id = pg_temp.item(40, 0)) = '09:15', r);
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
