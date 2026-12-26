-- ZNLY-828 (migration 540): a service switched off for online booking (bookable_online = false) or calendar only is not listed to online customers.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK. Prints "znly-828: all passed".
-- AC9 runs first on purpose: it must pass with AND without 540 (an existing booking of a switched-off service can still be moved), so a run without 540 shows that before it fails at AC1.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ828 test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone) VALUES
  ('82800000-0000-0000-0000-00000000000a', 'ZZ828 A', 'ZZ828A', 'zz828-a', '{"customer_reschedule_enabled": true, "customer_reschedule_cutoff_hours": 2, "show_staff_selection": true}', true, false);
INSERT INTO branches (id, name, org_id, is_active, phone, open_time, close_time, advance_booking_days) VALUES
  ('82800000-0000-0000-0000-0000000000a1', 'ZZ828 A1', '82800000-0000-0000-0000-00000000000a', true, '015550828', '06:00', '23:00', 200);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES ('82800000-0000-0000-0000-0000000e00a1', '82800000-0000-0000-0000-0000000000a1', 'ZZ828 Room', 20, true);
-- f1 Shown (never touched), f2 Toggled (switched off / on), f3 Calendar only, a1/a2 combo steps, c1 combo with a 10% offer (switched off / on), c2 combo with an offer (never touched)
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_combo, offer_enabled, offer_type, offer_value) VALUES
  ('82800000-0000-0000-0000-0000000000f1', 'ZZ828 Shown',     60, 1000, '82800000-0000-0000-0000-00000000000a', 'fixed', false, false, NULL, NULL),
  ('82800000-0000-0000-0000-0000000000f2', 'ZZ828 Toggled',   60, 1000, '82800000-0000-0000-0000-00000000000a', 'fixed', false, false, NULL, NULL),
  ('82800000-0000-0000-0000-0000000000f3', 'ZZ828 Desk only', 60, 1000, '82800000-0000-0000-0000-00000000000a', 'calendar_only', false, false, NULL, NULL),
  ('82800000-0000-0000-0000-0000000000a1', 'ZZ828 Step 1',    30,  500, '82800000-0000-0000-0000-00000000000a', 'fixed', false, false, NULL, NULL),
  ('82800000-0000-0000-0000-0000000000a2', 'ZZ828 Step 2',    30,  500, '82800000-0000-0000-0000-00000000000a', 'fixed', false, false, NULL, NULL),
  ('82800000-0000-0000-0000-0000000000c1', 'ZZ828 Combo off', 60,  100, '82800000-0000-0000-0000-00000000000a', 'fixed', true,  true, 'percent', 10),
  ('82800000-0000-0000-0000-0000000000c2', 'ZZ828 Combo on',  60,  100, '82800000-0000-0000-0000-00000000000a', 'fixed', true,  true, 'percent', 20);
INSERT INTO combo_package_components (combo_service_id, service_id, display_order) VALUES
  ('82800000-0000-0000-0000-0000000000c1', '82800000-0000-0000-0000-0000000000a1', 0), ('82800000-0000-0000-0000-0000000000c1', '82800000-0000-0000-0000-0000000000a2', 1),
  ('82800000-0000-0000-0000-0000000000c2', '82800000-0000-0000-0000-0000000000a1', 0), ('82800000-0000-0000-0000-0000000000c2', '82800000-0000-0000-0000-0000000000a2', 1);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('82800000-0000-0000-0000-000000000001', '82800000-0000-0000-0000-0000000000a1', 'Asha', 'Female', '82800000-0000-0000-0000-00000000000a', true, true, true);
INSERT INTO auth.users (id, email) VALUES ('82800000-0000-0000-0000-000000000102', 'zz828-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES
  ('82800000-0000-0000-0000-000000000102', 'zz828-mgr@example.test', 'ZZ Manager', 'manager', '82800000-0000-0000-0000-0000000000a1', '82800000-0000-0000-0000-00000000000a', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('82800000-0000-0000-0000-000000000102', '82800000-0000-0000-0000-0000000000a1');

CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3 + n $$;
CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;
-- the three online reads, in the order returned, as anon
CREATE FUNCTION pg_temp.listed() RETURNS text[] LANGUAGE sql AS $$
  SELECT COALESCE(array_agg(t.name ORDER BY t.ordinality), '{}') FROM public.public_get_bookable_services('zz828-a') WITH ORDINALITY AS t $$;
CREATE FUNCTION pg_temp.studio() RETURNS text[] LANGUAGE sql AS $$
  SELECT COALESCE(array_agg(e->>'name' ORDER BY n), '{}') FROM jsonb_array_elements(public.public_get_marketplace_studio('zz828-a')->'services') WITH ORDINALITY AS t(e, n) $$;
CREATE FUNCTION pg_temp.offers() RETURNS text LANGUAGE sql AS $$ SELECT COALESCE(string_agg(right(combo_id::text, 2), ',' ORDER BY combo_id), '') FROM public.public_get_combo_offers('zz828-a') $$;

-- an existing online booking of Toggled, then the service is switched off
INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time, base_amount, discount_amount, created_by, booking_source)
VALUES ('82800000-0000-0000-0000-00000000b001', '82800000-0000-0000-0000-0000000000a1', '82800000-0000-0000-0000-0000000e00a1', '82800000-0000-0000-0000-0000000000f2',
        '82800000-0000-0000-0000-000000000001', 'ZZ828 guest', 'gina@zz828.test', '9800082801', pg_temp.day(1), '10:00', 1000, 0, NULL, 'marketplace');
UPDATE services SET bookable_online = false WHERE id IN ('82800000-0000-0000-0000-0000000000f2', '82800000-0000-0000-0000-0000000000c1');

-- ── AC9: the customer can still move that booking ──
DO $$
DECLARE v_num text; v_row text; r jsonb; v_new record;
BEGIN
  SELECT booking_number, concat_ws('|', status, date, start_time, base_amount, final_amount) INTO v_num, v_row FROM bookings WHERE id = '82800000-0000-0000-0000-00000000b001';
  PERFORM pg_temp.eq('AC9 therapists still answer for the switched-off service', 'Asha',
    (SELECT string_agg(t.name, ',') FROM public.public_get_bookable_therapists('zz828-a', '82800000-0000-0000-0000-0000000000a1', ARRAY['82800000-0000-0000-0000-0000000000f2']::uuid[]) t));
  -- the two busy reads the customer's time grid is built from answer (their own booking excluded, so no rows here is correct: check they do not refuse)
  PERFORM count(*) FROM public.marketplace_reschedule_busy_times('zz828-a', v_num, 'gina@zz828.test', '82800000-0000-0000-0000-0000000000a1', pg_temp.day(1), pg_temp.day(2));
  PERFORM count(*) FROM public.marketplace_reschedule_branch_busy('zz828-a', v_num, 'gina@zz828.test', '82800000-0000-0000-0000-0000000000a1', pg_temp.day(1), pg_temp.day(2));
  -- NOT asserted: the "any professional" free times refuse a switched-off service (INVALID_SERVICE from _online_visit_plan, 514), with or without 540. Printed only.
  r := public.marketplace_reschedule_open_times('zz828-a', v_num, 'gina@zz828.test', '82800000-0000-0000-0000-0000000000a1', pg_temp.day(2),
         '[{"service_id": "82800000-0000-0000-0000-0000000000f2"}]');
  RAISE WARNING 'AC9 any-professional free times (existing behaviour): %', r;
  r := public.marketplace_reschedule_booking('zz828-a', v_num, 'gina@zz828.test', '82800000-0000-0000-0000-00000000d001', pg_temp.day(2), '14:00', NULL, 1000, NULL, NULL);
  PERFORM pg_temp.eq('AC9 the move succeeds: ' || r::text, 'true', r->>'success');
  SELECT n.* INTO v_new FROM bookings o JOIN bookings n ON n.id = o.moved_to_id WHERE o.id = '82800000-0000-0000-0000-00000000b001';
  PERFORM pg_temp.eq('AC9 new time, same service, price unchanged', concat_ws('|', pg_temp.day(2), '14:00:00', '82800000-0000-0000-0000-0000000000f2', '1000.00', '1000.00'),
    concat_ws('|', v_new.date, v_new.start_time, v_new.service_id, v_new.base_amount, v_new.final_amount));
  RAISE WARNING 'AC9 ok: the existing booking of a switched-off service was moved';
END $$;

-- ── AC1 / AC2: hidden from all three reads; AC3: everything else unchanged and in order ──
SET LOCAL ROLE anon;
DO $$
BEGIN
  PERFORM pg_temp.eq('AC1/AC2 list', '{"ZZ828 Combo on","ZZ828 Shown","ZZ828 Step 1","ZZ828 Step 2"}', pg_temp.listed()::text);
  PERFORM pg_temp.eq('AC1/AC2 studio', pg_temp.listed()::text, pg_temp.studio()::text);
  PERFORM pg_temp.eq('AC1 offers: only the combo still online', 'c2', pg_temp.offers());
END $$;
RESET ROLE;

-- ── AC5: signed-in staff still read the service and book it at the desk; the existing booking is untouched ──
CREATE TEMP TABLE before_row AS SELECT to_jsonb(b) AS j FROM bookings b WHERE b.id = (SELECT moved_to_id FROM bookings WHERE id = '82800000-0000-0000-0000-00000000b001');
SELECT set_config('request.jwt.claims', json_build_object('sub', '82800000-0000-0000-0000-000000000102', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.eq('AC5 staff read the switched-off and calendar-only services', '3',
    (SELECT count(*)::text FROM public.services WHERE id IN ('82800000-0000-0000-0000-0000000000f2', '82800000-0000-0000-0000-0000000000f3', '82800000-0000-0000-0000-0000000000c1')));
END $$;
INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by)
VALUES ('82800000-0000-0000-0000-00000000b002', '82800000-0000-0000-0000-0000000000a1', '82800000-0000-0000-0000-0000000e00a1', '82800000-0000-0000-0000-0000000000f2',
        '82800000-0000-0000-0000-000000000001', 'ZZ828 desk', '9800082802', pg_temp.day(3), '10:00', 1000, 0, '82800000-0000-0000-0000-000000000102');
RESET ROLE;
DO $$
BEGIN
  PERFORM pg_temp.eq('AC5 the desk booking was written', '1000.00', (SELECT final_amount::text FROM bookings WHERE id = '82800000-0000-0000-0000-00000000b002'));
  PERFORM pg_temp.eq('AC5 the existing booking is unchanged', (SELECT j::text FROM before_row),
    (SELECT to_jsonb(b)::text FROM bookings b WHERE b.id = (SELECT moved_to_id FROM bookings WHERE id = '82800000-0000-0000-0000-00000000b001')));
END $$;

-- ── AC4: switching back on returns it ──
UPDATE services SET bookable_online = true WHERE id IN ('82800000-0000-0000-0000-0000000000f2', '82800000-0000-0000-0000-0000000000c1');
SET LOCAL ROLE anon;
DO $$
BEGIN
  PERFORM pg_temp.eq('AC4 list', '{"ZZ828 Combo off","ZZ828 Combo on","ZZ828 Shown","ZZ828 Step 1","ZZ828 Step 2","ZZ828 Toggled"}', pg_temp.listed()::text);
  PERFORM pg_temp.eq('AC4 studio', pg_temp.listed()::text, pg_temp.studio()::text);
  PERFORM pg_temp.eq('AC4 offers', 'c1,c2', pg_temp.offers());
END $$;
RESET ROLE;

-- ── AC6: who may call ──
DO $$
DECLARE f text; role_ text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.public_get_bookable_services(text)', 'public.public_get_combo_offers(text)'] LOOP
    FOREACH role_ IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      PERFORM pg_temp.eq('AC6 ' || role_ || ' executes ' || f, 'true', has_function_privilege(role_, f, 'EXECUTE')::text);
    END LOOP;
    PERFORM pg_temp.eq('AC6 definer + search_path ' || f, 'true', (SELECT (prosecdef AND provolatile = 's' AND proconfig @> ARRAY['search_path=public'])::text FROM pg_proc WHERE oid = f::regprocedure));
  END LOOP;
  RAISE WARNING 'znly-828: all passed';
END $$;
ROLLBACK;
