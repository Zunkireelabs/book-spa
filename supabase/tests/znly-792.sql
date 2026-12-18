-- ZNLY-792 (migration 524): customer reschedule 3/3 first, the read side: the studio switch + hours, the check, the request table, the lookup marker.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ792 test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone) VALUES
  ('79200000-0000-0000-0000-00000000000a', 'ZZ792 A', 'ZZ792A', 'zz792-a', '{}', true, false),
  ('79200000-0000-0000-0000-00000000000b', 'ZZ792 B', 'ZZ792B', 'zz792-b', '{"customer_reschedule_enabled": true}', true, false);
INSERT INTO branches (id, name, org_id, is_active, phone, open_time, close_time) VALUES
  ('79200000-0000-0000-0000-0000000000a1', 'ZZ792 A1', '79200000-0000-0000-0000-00000000000a', true, '015550792', '06:00', '23:00'),
  ('79200000-0000-0000-0000-0000000000b1', 'ZZ792 B1', '79200000-0000-0000-0000-00000000000b', true, NULL, '06:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('79200000-0000-0000-0000-0000000e00a1', '79200000-0000-0000-0000-0000000000a1', 'ZZ792 Room A', 20, true),
  ('79200000-0000-0000-0000-0000000e00b1', '79200000-0000-0000-0000-0000000000b1', 'ZZ792 Room B', 20, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, is_couple) VALUES
  ('79200000-0000-0000-0000-0000000f00a1', 'ZZ792 Cut', 60, 1000, '79200000-0000-0000-0000-00000000000a', false),
  ('79200000-0000-0000-0000-0000000f00a2', 'ZZ792 Couple', 60, 2000, '79200000-0000-0000-0000-00000000000a', true),
  ('79200000-0000-0000-0000-0000000f00b1', 'ZZ792 Cut B', 60, 1000, '79200000-0000-0000-0000-00000000000b', false);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('79200000-0000-0000-0000-000000000001', '79200000-0000-0000-0000-0000000000a1', 'Asha', 'Female', '79200000-0000-0000-0000-00000000000a', true, true, true),
  ('79200000-0000-0000-0000-000000000002', '79200000-0000-0000-0000-0000000000a1', 'Bina', 'Female', '79200000-0000-0000-0000-00000000000a', true, true, true);
INSERT INTO auth.users (id, email) VALUES
  ('79200000-0000-0000-0000-000000000101', 'zz792-admin@example.test'), ('79200000-0000-0000-0000-000000000102', 'zz792-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES
  ('79200000-0000-0000-0000-000000000101', 'zz792-admin@example.test', 'ZZ Admin', 'admin', '79200000-0000-0000-0000-0000000000a1', '79200000-0000-0000-0000-00000000000a', 'email', 'all', true),
  ('79200000-0000-0000-0000-000000000102', 'zz792-mgr@example.test', 'ZZ Manager', 'manager', '79200000-0000-0000-0000-0000000000a1', '79200000-0000-0000-0000-00000000000a', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('79200000-0000-0000-0000-000000000102', '79200000-0000-0000-0000-0000000000a1');

CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3 + n $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79200000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.v(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79200000-0000-0000-0000-0000000a' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.k(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79200000-0000-0000-0000-0000000d' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.num(n int) RETURNS text LANGUAGE sql AS $$ SELECT booking_number FROM bookings WHERE id = pg_temp.b(n) $$;
CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;
-- booking n on day(d) at t, visit v(vis); src NULL = a desk booking; svc 2 = the couple service
CREATE FUNCTION pg_temp.mk(n int, d int, vis int DEFAULT NULL, t time DEFAULT '10:00', email text DEFAULT 'alice@zz792.test', src text DEFAULT 'marketplace', svc int DEFAULT 1) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time,
                        base_amount, discount_amount, created_by, booking_source, visit_id)
  VALUES (pg_temp.b(n), '79200000-0000-0000-0000-0000000000a1', '79200000-0000-0000-0000-0000000e00a1', ('79200000-0000-0000-0000-0000000f00a' || svc)::uuid,
          '79200000-0000-0000-0000-000000000001', 'ZZ792 guest', email, '98000792' || lpad(n::text, 2, '0'), pg_temp.day(d), t, 1000, 0,
          '79200000-0000-0000-0000-000000000102', src, CASE WHEN vis IS NOT NULL THEN pg_temp.v(vis) END);
END $$;
-- put a row into a state a test needs, without the business triggers
CREATE FUNCTION pg_temp.force(n int, st text, pay text DEFAULT 'unpaid', locked boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  ALTER TABLE bookings DISABLE TRIGGER USER;
  UPDATE bookings SET status = st::booking_status, payment_status = pay, is_locked = locked WHERE id = pg_temp.b(n);
  ALTER TABLE bookings ENABLE TRIGGER USER;
END $$;
CREATE FUNCTION pg_temp.switch(on_ boolean, hours int DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  UPDATE organizations SET settings = jsonb_strip_nulls(jsonb_build_object('customer_reschedule_enabled', on_, 'customer_reschedule_cutoff_hours', hours)) WHERE slug = 'zz792-a' $$;
-- the check for booking n; `at` = "now" for the deadline rules
CREATE FUNCTION pg_temp.ck(n int, email text DEFAULT 'alice@zz792.test', at timestamptz DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.marketplace_reschedule_check(pg_temp.b(n), email, COALESCE(at, now())) $$;
CREATE FUNCTION pg_temp.why(n int, email text DEFAULT 'alice@zz792.test', at timestamptz DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(pg_temp.ck(n, email, at)->>'reason', 'OK') $$;
CREATE FUNCTION pg_temp.st(n int) RETURNS timestamptz LANGUAGE sql AS $$ SELECT start_datetime FROM bookings WHERE id = pg_temp.b(n) $$;
-- a customer move recorded for the visit of booking n (what 525 will write)
CREATE FUNCTION pg_temp.moved(n int, key int) RETURNS void LANGUAGE sql AS $$
  INSERT INTO marketplace_reschedule_requests (idempotency_key, visit_key, old_booking_ids, new_booking_ids, response)
  SELECT pg_temp.k(key), COALESCE(b.visit_id, b.id), ARRAY[b.id], ARRAY[gen_random_uuid()], '{}'::jsonb FROM bookings b WHERE b.id = pg_temp.b(n) $$;

-- ── AC10: who may call it; the request table ──
DO $$
DECLARE role_ text;
BEGIN
  FOREACH role_ IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    PERFORM pg_temp.eq('AC10 ' || role_ || ' cannot execute the check', 'false', has_function_privilege(role_, 'public.marketplace_reschedule_check(uuid,text,timestamptz)', 'EXECUTE')::text);
    PERFORM pg_temp.eq('AC10 ' || role_ || ' cannot execute the lookup', 'false', has_function_privilege(role_, 'public.marketplace_lookup_customer(text,text,text)', 'EXECUTE')::text);
    PERFORM pg_temp.eq('AC10 ' || role_ || ' cannot execute the settings helper', 'false', has_function_privilege(role_, 'public._customer_reschedule_settings(jsonb)', 'EXECUTE')::text);
    PERFORM pg_temp.eq('AC10 ' || role_ || ' no table access', 'false', has_table_privilege(role_, 'public.marketplace_reschedule_requests', 'SELECT,INSERT,UPDATE,DELETE')::text);
  END LOOP;
  PERFORM pg_temp.eq('AC10 service_role can execute the check', 'true', has_function_privilege('service_role', 'public.marketplace_reschedule_check(uuid,text,timestamptz)', 'EXECUTE')::text);
  PERFORM pg_temp.eq('AC10 service_role can execute the lookup', 'true', has_function_privilege('service_role', 'public.marketplace_lookup_customer(text,text,text)', 'EXECUTE')::text);
  PERFORM pg_temp.eq('AC10 service_role has no direct table access', 'false', has_table_privilege('service_role', 'public.marketplace_reschedule_requests', 'SELECT,INSERT,UPDATE,DELETE')::text);
  PERFORM pg_temp.eq('AC10 RLS on', 'true', (SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.marketplace_reschedule_requests'::regclass));
  PERFORM pg_temp.eq('AC10 view-only guard on the table', '1', (SELECT count(*)::text FROM pg_trigger WHERE tgrelid = 'public.marketplace_reschedule_requests'::regclass AND tgname = '_00_view_only'));
  PERFORM pg_temp.eq('no overload of the check', '1', (SELECT count(*)::text FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'marketplace_reschedule_check'));
  PERFORM pg_temp.eq('no overload of the lookup', '1', (SELECT count(*)::text FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'marketplace_lookup_customer'));
  PERFORM pg_temp.eq('the migration recorded itself', '1', (SELECT count(*)::text FROM schema_migrations WHERE version = '524'));
END $$;
-- an actual call as anon / authenticated is refused too
DO $$
DECLARE who text; r text;
BEGIN
  FOREACH who IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    EXECUTE 'SET LOCAL ROLE ' || who;
    BEGIN
      PERFORM public.marketplace_reschedule_check(pg_temp.b(1), 'alice@zz792.test', now());
      r := 'ran';
    EXCEPTION WHEN insufficient_privilege THEN r := 'refused'; END;
    RESET ROLE;
    PERFORM pg_temp.eq('AC10 ' || who || ' call refused', 'refused', r);
  END LOOP;
END $$;

-- ── the switch and the hours: helper, default, validation, both settings readers, the writer ──
DO $$
BEGIN
  PERFORM pg_temp.eq('settings: empty', '{"enabled": false, "cutoff_hours": 2}', public._customer_reschedule_settings('{}')::text);
  PERFORM pg_temp.eq('settings: on, hours 6', '{"enabled": true, "cutoff_hours": 6}', public._customer_reschedule_settings('{"customer_reschedule_enabled": true, "customer_reschedule_cutoff_hours": 6}')::text);
  PERFORM pg_temp.eq('settings: hours 0 and 168 are kept', '0,168', (public._customer_reschedule_settings('{"customer_reschedule_cutoff_hours": 0}')->>'cutoff_hours') || ',' || (public._customer_reschedule_settings('{"customer_reschedule_cutoff_hours": 168}')->>'cutoff_hours'));
  PERFORM pg_temp.eq('settings: 169 / -1 / text / 2.5 fall back to 2', '2,2,2,2', (public._customer_reschedule_settings('{"customer_reschedule_cutoff_hours": 169}')->>'cutoff_hours') || ',' || (public._customer_reschedule_settings('{"customer_reschedule_cutoff_hours": -1}')->>'cutoff_hours') || ',' || (public._customer_reschedule_settings('{"customer_reschedule_cutoff_hours": "5"}')->>'cutoff_hours') || ',' || (public._customer_reschedule_settings('{"customer_reschedule_cutoff_hours": 2.5}')->>'cutoff_hours'));
  PERFORM pg_temp.eq('settings: "true" as text is not on', 'false', public._customer_reschedule_settings('{"customer_reschedule_enabled": "true"}')->>'enabled');
  PERFORM pg_temp.eq('settings: cancel and reschedule are separate', '{"enabled": false, "cutoff_hours": 2}', public._customer_reschedule_settings('{"customer_cancel_enabled": true, "customer_cancel_cutoff_hours": 9}')::text);
  PERFORM pg_temp.eq('settings: cancel helper unchanged by reschedule keys', '{"enabled": false, "cutoff_hours": 2}', public._customer_cancel_settings('{"customer_reschedule_enabled": true, "customer_reschedule_cutoff_hours": 9}')::text);

  UPDATE organizations SET multi_service_bookings = false, settings = '{"customer_reschedule_enabled": true, "customer_reschedule_cutoff_hours": 6, "customer_cancel_enabled": true}' WHERE slug = 'zz792-a';
  PERFORM pg_temp.eq('booking page, single path', '{"enabled": true, "cutoff_hours": 6}', (public.public_get_online_booking_settings('zz792-a')->'customer_reschedule')::text);
  PERFORM pg_temp.eq('booking page, single path: cancel still there', '{"enabled": true, "cutoff_hours": 2}', (public.public_get_online_booking_settings('zz792-a')->'customer_cancel')::text);
  UPDATE organizations SET multi_service_bookings = true WHERE slug = 'zz792-a';
  PERFORM pg_temp.eq('booking page, multi path', '{"enabled": true, "cutoff_hours": 6}', (public.public_get_online_booking_settings('zz792-a')->'customer_reschedule')::text);
  PERFORM pg_temp.eq('booking page, multi path: the rest unchanged', 'true', (public.public_get_online_booking_settings('zz792-a') ? 'max_online_services' AND public.public_get_online_booking_settings('zz792-a')->>'multi_service_bookings' = 'true')::text);
  PERFORM pg_temp.eq('booking page, unknown slug = defaults', '{"enabled": false, "cutoff_hours": 2}', (public.public_get_online_booking_settings('zz792-nope')->'customer_reschedule')::text);
  UPDATE organizations SET multi_service_bookings = false, settings = '{}' WHERE slug = 'zz792-a';
END $$;
CREATE FUNCTION pg_temp.as_user(u int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', ('79200000-0000-0000-0000-000000000' || u)::text, 'role', 'authenticated')::text, true);
END $$;
CREATE FUNCTION pg_temp.set_as(u int, k text, v jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  PERFORM pg_temp.as_user(u);
  SET LOCAL ROLE authenticated;
  BEGIN
    r := public.update_org_profile_settings(k, v) ->> k;
  EXCEPTION WHEN OTHERS THEN
    r := 'refused: ' || SQLERRM;
  END;
  RESET ROLE;
  RETURN r;
END $$;
DO $$
DECLARE bad text; en constant text := 'customer_reschedule_enabled'; cu constant text := 'customer_reschedule_cutoff_hours'; p text := 'refused: update_org_profile_settings: ';
BEGIN
  PERFORM pg_temp.eq('writer: enabled', 'true', pg_temp.set_as(101, en, 'true'));
  PERFORM pg_temp.eq('writer: enabled off', 'false', pg_temp.set_as(101, en, 'false'));
  PERFORM pg_temp.eq('writer: cutoff 0', '0', pg_temp.set_as(101, cu, '0'));
  PERFORM pg_temp.eq('writer: cutoff 168', '168', pg_temp.set_as(101, cu, '168'));
  PERFORM pg_temp.eq('writer: cutoff 4.0 is stored as 4', '4', pg_temp.set_as(101, cu, '4.0'));
  FOREACH bad IN ARRAY ARRAY['-1', '169', '2.5', '"3"', 'true', 'null'] LOOP
    PERFORM pg_temp.eq('writer: cutoff ' || bad, p || cu || ' must be a whole number from 0 to 168', pg_temp.set_as(101, cu, bad::jsonb));
  END LOOP;
  FOREACH bad IN ARRAY ARRAY['"true"', '1', 'null'] LOOP
    PERFORM pg_temp.eq('writer: enabled ' || bad, p || en || ' must be a boolean', pg_temp.set_as(101, en, bad::jsonb));
  END LOOP;
  PERFORM pg_temp.eq('writer: manager is refused', p || 'admin only', pg_temp.set_as(102, en, 'true'));
  PERFORM pg_temp.eq('writer: unknown key still refused', p || 'unknown setting key nope', pg_temp.set_as(101, 'nope', 'true'));
  PERFORM pg_temp.eq('writer: the cancel keys still work', 'true', pg_temp.set_as(101, 'customer_cancel_enabled', 'true'));
  PERFORM pg_temp.eq('writer: cancel hours still validated', p || 'customer_cancel_cutoff_hours must be a whole number from 0 to 168', pg_temp.set_as(101, 'customer_cancel_cutoff_hours', '169'));
  PERFORM pg_temp.eq('writer: stored where the helper reads it', '{"enabled": false, "cutoff_hours": 4}', public._customer_reschedule_settings((SELECT settings FROM organizations WHERE slug = 'zz792-a'))::text);
END $$;
UPDATE organizations SET settings = '{}' WHERE slug = 'zz792-a';

-- ── AC1: one test per reason, and the shape ──
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.mk(1, 1);
  -- default: off
  PERFORM pg_temp.eq('AC1 SELF_SERVICE_OFF (default)', 'SELF_SERVICE_OFF', pg_temp.why(1));
  PERFORM pg_temp.switch(false);
  PERFORM pg_temp.eq('AC1 SELF_SERVICE_OFF (explicit)', 'SELF_SERVICE_OFF', pg_temp.why(1));
  -- cancel being on does not turn reschedule on
  UPDATE organizations SET settings = '{"customer_cancel_enabled": true}' WHERE slug = 'zz792-a';
  PERFORM pg_temp.eq('AC1 cancel on, reschedule still off', 'SELF_SERVICE_OFF', pg_temp.why(1));
  PERFORM pg_temp.switch(true);
  r := pg_temp.ck(1);
  PERFORM pg_temp.eq('AC1 OK', 'OK', pg_temp.why(1));
  PERFORM pg_temp.eq('AC1 shape: keys', 'can_reschedule,deadline,mode,moves_left,reason', (SELECT string_agg(x, ',' ORDER BY x) FROM jsonb_object_keys(r) x));
  PERFORM pg_temp.eq('AC1 shape: can', 'true', r->>'can_reschedule');
  PERFORM pg_temp.eq('AC1 shape: mode', 'full', r->>'mode');
  PERFORM pg_temp.eq('AC1 shape: moves_left', '2', r->>'moves_left');
  PERFORM pg_temp.eq('AC1 shape: deadline = start - 2 h (the default)', (pg_temp.st(1) - interval '2 hours')::text, (r->>'deadline')::timestamptz::text);
  PERFORM pg_temp.eq('AC1 email: case and spaces do not matter', 'OK', pg_temp.why(1, '  ALICE@ZZ792.test '));

  -- NOT_MARKETPLACE: someone else's, a desk booking, a pre-518 booking (no owner); nothing else leaks
  r := pg_temp.ck(1, 'mallory@zz792.test');
  PERFORM pg_temp.eq('AC1 NOT_MARKETPLACE someone else''s', '{"mode": null, "reason": "NOT_MARKETPLACE", "deadline": null, "moves_left": null, "can_reschedule": false}', r::text);
  PERFORM pg_temp.mk(2, 2, NULL, '10:00', 'alice@zz792.test', NULL);
  PERFORM pg_temp.eq('AC1 NOT_MARKETPLACE desk booking', 'NOT_MARKETPLACE', pg_temp.why(2));
  PERFORM pg_temp.mk(3, 3);
  UPDATE bookings SET marketplace_owner_email = NULL WHERE id = pg_temp.b(3);
  PERFORM pg_temp.eq('AC1 NOT_MARKETPLACE pre-518 booking', 'NOT_MARKETPLACE', pg_temp.why(3));
  PERFORM pg_temp.eq('AC1 NOT_MARKETPLACE unknown booking', 'NOT_MARKETPLACE', (public.marketplace_reschedule_check(gen_random_uuid(), 'alice@zz792.test', now()))->>'reason');
  -- (a visit with two different owners: see "QE fixes" below)

  -- ALREADY_CANCELLED
  PERFORM pg_temp.mk(6, 6); PERFORM pg_temp.force(6, 'Cancelled');
  PERFORM pg_temp.eq('AC1 ALREADY_CANCELLED', 'ALREADY_CANCELLED', pg_temp.why(6));
  -- STARTED: one service under way, one still open
  PERFORM pg_temp.mk(10, 10, 10, '10:00'); PERFORM pg_temp.mk(11, 10, 10, '12:00'); PERFORM pg_temp.force(10, 'In-Progress');
  PERFORM pg_temp.eq('AC1 STARTED', 'STARTED', pg_temp.why(11));
  -- NOT_UPCOMING: completed; no show; open but its time has passed
  PERFORM pg_temp.mk(12, 12); PERFORM pg_temp.force(12, 'Completed');
  PERFORM pg_temp.eq('AC1 NOT_UPCOMING completed', 'NOT_UPCOMING', pg_temp.why(12));
  PERFORM pg_temp.force(12, 'No Show');
  PERFORM pg_temp.eq('AC1 NOT_UPCOMING no show', 'NOT_UPCOMING', pg_temp.why(12));
  PERFORM pg_temp.force(12, 'Confirmed');
  PERFORM pg_temp.eq('AC1 NOT_UPCOMING in the past', 'NOT_UPCOMING', pg_temp.why(12, at => pg_temp.st(12) + interval '1 second'));
  -- PAID, on any row of the visit, part-paid too
  PERFORM pg_temp.mk(13, 13, 13, '10:00'); PERFORM pg_temp.mk(14, 13, 13, '12:00'); PERFORM pg_temp.force(14, 'Confirmed', 'paid');
  PERFORM pg_temp.eq('AC1 PAID (other row of the visit)', 'PAID', pg_temp.why(13));
  PERFORM pg_temp.force(14, 'Confirmed', 'partial');
  PERFORM pg_temp.eq('AC1 PAID (part-paid)', 'PAID', pg_temp.why(13));
  -- LOCKED
  PERFORM pg_temp.mk(15, 15); PERFORM pg_temp.force(15, 'Confirmed', 'unpaid', true);
  PERFORM pg_temp.eq('AC1 LOCKED', 'LOCKED', pg_temp.why(15));
  -- TOO_LATE, with the exact deadline still allowed (the cancel's edge)
  PERFORM pg_temp.mk(16, 16);
  PERFORM pg_temp.eq('AC1 TOO_LATE', 'TOO_LATE', pg_temp.why(16, at => pg_temp.st(16) - interval '1 hour'));
  PERFORM pg_temp.eq('AC1 deadline moment itself is still fine', 'OK', pg_temp.why(16, at => pg_temp.st(16) - interval '2 hours'));
  PERFORM pg_temp.eq('AC1 one second after the deadline is late', 'TOO_LATE', pg_temp.why(16, at => pg_temp.st(16) - interval '2 hours' + interval '1 second'));
  PERFORM pg_temp.eq('AC1 TOO_LATE still carries the deadline', (pg_temp.st(16) - interval '2 hours')::text, (pg_temp.ck(16, at => pg_temp.st(16) - interval '1 hour')->>'deadline')::timestamptz::text);
  -- the studio's own hours
  PERFORM pg_temp.switch(true, 24);
  PERFORM pg_temp.eq('AC1 hours 24: late at 23 h before', 'TOO_LATE', pg_temp.why(16, at => pg_temp.st(16) - interval '23 hours'));
  PERFORM pg_temp.eq('AC1 hours 24: fine at 25 h before', 'OK', pg_temp.why(16, at => pg_temp.st(16) - interval '25 hours'));
  PERFORM pg_temp.switch(true, 0);
  PERFORM pg_temp.eq('AC1 hours 0: fine 1 minute before', 'OK', pg_temp.why(16, at => pg_temp.st(16) - interval '1 minute'));
  PERFORM pg_temp.eq('AC1 hours 0: after the start it is NOT_UPCOMING', 'NOT_UPCOMING', pg_temp.why(16, at => pg_temp.st(16) + interval '1 second'));
  PERFORM pg_temp.switch(true);
  -- reschedule's hours are its own: the cancel's hours do not move them
  UPDATE organizations SET settings = '{"customer_reschedule_enabled": true, "customer_cancel_cutoff_hours": 48}' WHERE slug = 'zz792-a';
  PERFORM pg_temp.eq('AC1 cancel hours do not move reschedule hours', 'OK', pg_temp.why(16, at => pg_temp.st(16) - interval '3 hours'));
  PERFORM pg_temp.switch(true);
END $$;

-- ── MOVE_LIMIT and moves_left: counted from the request rows by visit_key; a NULL-visit booking is keyed by its own id ──
DO $$
BEGIN
  PERFORM pg_temp.mk(20, 20);                         -- NULL visit
  PERFORM pg_temp.eq('limit: none used', '2', pg_temp.ck(20)->>'moves_left');
  PERFORM pg_temp.moved(20, 1);
  PERFORM pg_temp.eq('limit: one used -> 1 left', '1', pg_temp.ck(20)->>'moves_left');
  PERFORM pg_temp.eq('limit: one used is still OK', 'OK', pg_temp.why(20));
  PERFORM pg_temp.moved(20, 2);
  PERFORM pg_temp.eq('limit: two used -> 0 left', '0', pg_temp.ck(20)->>'moves_left');
  PERFORM pg_temp.eq('limit: MOVE_LIMIT', 'MOVE_LIMIT', pg_temp.why(20));
  PERFORM pg_temp.eq('limit: MOVE_LIMIT keeps the shape', 'false,0', (pg_temp.ck(20)->>'can_reschedule') || ',' || (pg_temp.ck(20)->>'moves_left'));
  PERFORM pg_temp.moved(20, 3);
  PERFORM pg_temp.eq('limit: three rows never go below 0', '0', pg_temp.ck(20)->>'moves_left');
  -- a visit with an id: keyed by visit_id, seen from either row
  PERFORM pg_temp.mk(21, 21, 21, '10:00'); PERFORM pg_temp.mk(22, 21, 21, '12:00');
  PERFORM pg_temp.moved(21, 4);
  PERFORM pg_temp.eq('limit: visit, row 1', '1', pg_temp.ck(21)->>'moves_left');
  PERFORM pg_temp.eq('limit: visit, row 2 (same count)', '1', pg_temp.ck(22)->>'moves_left');
  -- another booking's moves do not count
  PERFORM pg_temp.eq('limit: other bookings unaffected', '2', pg_temp.ck(1)->>'moves_left');
  -- the move count is per visit, not per customer
  PERFORM pg_temp.mk(23, 23, NULL, '10:00', 'alice@zz792.test');
  PERFORM pg_temp.eq('limit: same customer, another booking, full allowance', '2', pg_temp.ck(23)->>'moves_left');
  -- a request row stored for a moved NULL-visit booking whose NEW row carries visit_id = the old id (525's rule): same key, still counted
  PERFORM pg_temp.mk(24, 24);
  PERFORM pg_temp.moved(24, 5);
  UPDATE bookings SET visit_id = pg_temp.b(24) WHERE id = pg_temp.b(24);
  PERFORM pg_temp.eq('limit: NULL-visit row that later got visit_id = its own id', '1', pg_temp.ck(24)->>'moves_left');
  -- order: not-marketplace beats everything, MOVE_LIMIT is last
  PERFORM pg_temp.eq('order: MOVE_LIMIT is behind TOO_LATE', 'TOO_LATE', pg_temp.why(20, at => pg_temp.st(20) - interval '1 hour'));
  PERFORM pg_temp.eq('order: NOT_MARKETPLACE is ahead of MOVE_LIMIT', 'NOT_MARKETPLACE', pg_temp.why(20, 'mallory@zz792.test'));
END $$;

-- ── the reason order, every adjacent pair, with both reasons true at once ──
DO $$
BEGIN
  PERFORM pg_temp.switch(false);
  PERFORM pg_temp.mk(30, 30); PERFORM pg_temp.force(30, 'Cancelled');
  PERFORM pg_temp.eq('order: ALREADY_CANCELLED before SELF_SERVICE_OFF', 'ALREADY_CANCELLED', pg_temp.why(30));
  PERFORM pg_temp.eq('order: NOT_MARKETPLACE before ALREADY_CANCELLED', 'NOT_MARKETPLACE', pg_temp.why(30, 'mallory@zz792.test'));
  PERFORM pg_temp.mk(31, 31, 31, '10:00'); PERFORM pg_temp.mk(32, 31, 31, '12:00'); PERFORM pg_temp.force(31, 'In-Progress'); PERFORM pg_temp.force(32, 'Confirmed', 'paid');
  PERFORM pg_temp.eq('order: SELF_SERVICE_OFF before STARTED', 'SELF_SERVICE_OFF', pg_temp.why(32));
  PERFORM pg_temp.switch(true);
  PERFORM pg_temp.eq('order: STARTED before NOT_UPCOMING/PAID', 'STARTED', pg_temp.why(32, at => pg_temp.st(32) + interval '1 hour'));
  PERFORM pg_temp.mk(33, 33); PERFORM pg_temp.force(33, 'Confirmed', 'paid', true);
  PERFORM pg_temp.eq('order: NOT_UPCOMING before PAID', 'NOT_UPCOMING', pg_temp.why(33, at => pg_temp.st(33) + interval '1 hour'));
  PERFORM pg_temp.eq('order: PAID before LOCKED', 'PAID', pg_temp.why(33));
  PERFORM pg_temp.mk(34, 34); PERFORM pg_temp.force(34, 'Confirmed', 'unpaid', true);
  PERFORM pg_temp.eq('order: LOCKED before TOO_LATE', 'LOCKED', pg_temp.why(34, at => pg_temp.st(34) - interval '1 hour'));
  PERFORM pg_temp.mk(35, 35); PERFORM pg_temp.moved(35, 6); PERFORM pg_temp.moved(35, 7);
  PERFORM pg_temp.eq('order: MOVE_LIMIT after TOO_LATE', 'TOO_LATE', pg_temp.why(35, at => pg_temp.st(35) - interval '1 hour'));
  PERFORM pg_temp.force(35, 'Confirmed', 'unpaid', true);
  PERFORM pg_temp.eq('order: MOVE_LIMIT after LOCKED', 'LOCKED', pg_temp.why(35));
  PERFORM pg_temp.force(35, 'Confirmed', 'paid');
  PERFORM pg_temp.eq('order: MOVE_LIMIT after PAID', 'PAID', pg_temp.why(35));
END $$;

-- ── the mode rule: date_time_only if ANY open row has combo lines, is a couple service, has 2+ staff rows, or the visit has more than one open row ──
DO $$
BEGIN
  PERFORM pg_temp.mk(40, 40);
  PERFORM pg_temp.eq('mode: single service, one person', 'full', pg_temp.ck(40)->>'mode');
  PERFORM pg_temp.eq('mode: main person has exactly one booking_therapists row', '1', (SELECT count(*)::text FROM booking_therapists WHERE booking_id = pg_temp.b(40)));
  -- combo lines
  PERFORM pg_temp.mk(41, 41);
  INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, room_id, display_order, date, start_time, end_time, commission_weight, base_share_amount)
  VALUES (pg_temp.b(41), '79200000-0000-0000-0000-0000000f00a1', '79200000-0000-0000-0000-000000000001', '79200000-0000-0000-0000-0000000e00a1', 0, pg_temp.day(41), '10:00', '11:00', 1, 1000);
  PERFORM pg_temp.eq('mode: combo lines', 'date_time_only', pg_temp.ck(41)->>'mode');
  -- couple service
  PERFORM pg_temp.mk(42, 42, NULL, '10:00', 'alice@zz792.test', 'marketplace', 2);
  PERFORM pg_temp.eq('mode: couple service', 'date_time_only', pg_temp.ck(42)->>'mode');
  -- 2 staff on one service
  PERFORM pg_temp.mk(43, 43);
  INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time) VALUES (pg_temp.b(43), '79200000-0000-0000-0000-000000000002', '10:00', '11:00');
  PERFORM pg_temp.eq('mode: 2 staff on one service', 'date_time_only', pg_temp.ck(43)->>'mode');
  -- multi-service visit: two open rows
  PERFORM pg_temp.mk(44, 44, 44, '10:00'); PERFORM pg_temp.mk(45, 44, 44, '12:00');
  PERFORM pg_temp.eq('mode: visit with two open rows, asked by row 1', 'date_time_only', pg_temp.ck(44)->>'mode');
  PERFORM pg_temp.eq('mode: visit with two open rows, asked by row 2', 'date_time_only', pg_temp.ck(45)->>'mode');
  -- ANY open row: the asked row is plain, the other one is a couple booking
  PERFORM pg_temp.mk(46, 46, 46, '10:00'); PERFORM pg_temp.mk(47, 46, 46, '12:00', 'alice@zz792.test', 'marketplace', 2);
  PERFORM pg_temp.eq('mode: another row of the visit is a couple booking', 'date_time_only', pg_temp.ck(46)->>'mode');
  -- a visit with one open row and one cancelled row is a single service again
  PERFORM pg_temp.mk(48, 48, 48, '10:00'); PERFORM pg_temp.mk(49, 48, 48, '12:00'); PERFORM pg_temp.force(49, 'Cancelled');
  PERFORM pg_temp.eq('mode: one open + one cancelled row = full', 'full', pg_temp.ck(48)->>'mode');
  -- combo lines on a CANCELLED row of the visit do not count
  INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, room_id, display_order, date, start_time, end_time, commission_weight, base_share_amount)
  VALUES (pg_temp.b(49), '79200000-0000-0000-0000-0000000f00a1', '79200000-0000-0000-0000-000000000001', '79200000-0000-0000-0000-0000000e00a1', 0, pg_temp.day(48), '12:00', '13:00', 1, 1000);
  PERFORM pg_temp.eq('mode: combo lines on a cancelled row do not count', 'full', pg_temp.ck(48)->>'mode');
  -- the mode is reported even when the answer is "no"
  PERFORM pg_temp.force(41, 'Confirmed', 'paid');
  PERFORM pg_temp.eq('mode: reported with a refusal', 'PAID,date_time_only', pg_temp.why(41) || ',' || (pg_temp.ck(41)->>'mode'));
END $$;

-- ── the lookup: additive fields, the marker, previous_booking_number (AC18) ──
CREATE FUNCTION pg_temp.lk(email text DEFAULT 'alice@zz792.test', slug text DEFAULT 'zz792-a') RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.marketplace_lookup_customer(slug, 'email', email) $$;
CREATE FUNCTION pg_temp.row_of(n int, email text DEFAULT 'alice@zz792.test') RETURNS jsonb LANGUAGE sql AS $$
  SELECT x FROM jsonb_array_elements(pg_temp.lk(email)->'bookings') x WHERE x->>'booking_number' = pg_temp.num(n) $$;
DO $$
DECLARE l jsonb; r jsonb; keys text;
BEGIN
  -- a clean org: one booking, switch on at 6 h
  DELETE FROM marketplace_reschedule_requests;
  UPDATE organizations SET settings = '{"customer_cancel_enabled": true, "customer_reschedule_enabled": true, "customer_reschedule_cutoff_hours": 6}' WHERE slug = 'zz792-a';
  l := pg_temp.lk();
  PERFORM pg_temp.eq('lookup: org level adds the reschedule switch + hours, cancel keys untouched',
    '{"cutoff_hours": 2, "cancel_enabled": true, "reschedule_enabled": true, "reschedule_cutoff_hours": 6}', (l->'self_service')::text);
  r := pg_temp.row_of(1);
  PERFORM pg_temp.eq('lookup: booking has reschedule beside self_service', 'true', (r ? 'reschedule' AND r ? 'self_service')::text);
  PERFORM pg_temp.eq('lookup: reschedule shape', 'can_reschedule,deadline,mode,moves_left,reason', (SELECT string_agg(x, ',' ORDER BY x) FROM jsonb_object_keys(r->'reschedule') x));
  PERFORM pg_temp.eq('lookup: reschedule = the check (hours 6)', (public.marketplace_reschedule_check(pg_temp.b(1), 'alice@zz792.test'))::text, (r->'reschedule')::text);
  PERFORM pg_temp.eq('lookup: the deadline follows the studio''s hours', (pg_temp.st(1) - interval '6 hours')::text, ((r->'reschedule')->>'deadline')::timestamptz::text);
  PERFORM pg_temp.eq('lookup: self_service (cancel) is the cancel check, unchanged', (public.marketplace_cancel_check(pg_temp.b(1), 'alice@zz792.test'))::text, (r->'self_service')::text);
  PERFORM pg_temp.eq('lookup: a couple booking says date_time_only', 'date_time_only', pg_temp.row_of(42)->'reschedule'->>'mode');
  PERFORM pg_temp.eq('lookup: a paid booking says PAID', 'PAID', pg_temp.row_of(41)->'reschedule'->>'reason');
  UPDATE organizations SET settings = '{"customer_cancel_enabled": true}' WHERE slug = 'zz792-a';
  PERFORM pg_temp.eq('lookup: switch off says SELF_SERVICE_OFF while cancel stays on', 'SELF_SERVICE_OFF,true',
    (pg_temp.row_of(1)->'reschedule'->>'reason') || ',' || (pg_temp.row_of(1)->'self_service'->>'can_cancel'));
  PERFORM pg_temp.eq('lookup: switch off, org level', '{"cutoff_hours": 2, "cancel_enabled": true, "reschedule_enabled": false, "reschedule_cutoff_hours": 2}', (pg_temp.lk()->'self_service')::text);

  -- every pre-existing field is still there, with the same values (the 519 shape); only `reschedule` and `previous_booking_number` are new
  UPDATE organizations SET settings = '{"customer_cancel_enabled": true, "customer_reschedule_enabled": true}' WHERE slug = 'zz792-a';
  l := pg_temp.lk(); r := pg_temp.row_of(1);
  PERFORM pg_temp.eq('lookup: top-level keys unchanged', 'bookings,found,membership,packages,referral_earnings,self_service,staff_label,staff_label_plural,total_visits,vouchers',
    (SELECT string_agg(x, ',' ORDER BY x) FROM jsonb_object_keys(l) x));
  PERFORM pg_temp.eq('lookup: booking keys = the 519 keys + 2 new', 'booking_number,branch,customer_gender,date,discount_amount,end_time,final_amount,paid_amount,payment_status,previous_booking_number,reschedule,room_name_snapshot,self_service,service_category_snapshot,service_duration_snapshot,service_id,service_name_snapshot,service_price_snapshot,special_requests,start_time,status,therapist_id,therapist_name_snapshot,visit_id',
    (SELECT string_agg(x, ',' ORDER BY x) FROM jsonb_object_keys(r) x));
  PERFORM pg_temp.eq('lookup: pre-existing values', 'Pending|unpaid|0|1000.00|0.00|ZZ792 Cut|{"id": "79200000-0000-0000-0000-0000000000a1", "name": "ZZ792 A1", "phone": "015550792"}|ZZ792 Room A',
    (r->>'status') || '|' || (r->>'payment_status') || '|' || (r->>'paid_amount') || '|' || (r->>'final_amount') || '|' || (r->>'discount_amount') || '|' || (r->>'service_name_snapshot') || '|' || (r->'branch')::text || '|' || (r->>'room_name_snapshot'));
  PERFORM pg_temp.eq('lookup: the other org''s switch is its own', 'true', (public.marketplace_lookup_customer('zz792-b', 'email', 'nobody@zz792.test') ->'self_service'->>'reschedule_enabled'));
  PERFORM pg_temp.eq('lookup: unknown customer still gets the org level', 'false,2', (pg_temp.lk('nobody@zz792.test')->>'found') || ',' || (pg_temp.lk('nobody@zz792.test')->'self_service'->>'reschedule_cutoff_hours'));
END $$;

-- AC18: previous_booking_number = the booking_number of the row whose moved_to_id points at this one
CREATE FUNCTION pg_temp.moveto(a int, b int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  ALTER TABLE bookings DISABLE TRIGGER USER;
  UPDATE bookings SET moved_to_id = pg_temp.b(b) WHERE id = pg_temp.b(a);
  ALTER TABLE bookings ENABLE TRIGGER USER;
END $$;
DO $$
BEGIN
  PERFORM pg_temp.eq('AC18 never moved: the key is there and null', 'true,null', (pg_temp.row_of(1) ? 'previous_booking_number')::text || ',' || jsonb_typeof(pg_temp.row_of(1)->'previous_booking_number'));
END $$;
DO $$
BEGIN
  PERFORM pg_temp.mk(60, 60); PERFORM pg_temp.mk(61, 61);
  PERFORM pg_temp.moveto(60, 61);
  PERFORM pg_temp.eq('AC18 moved once: the old number', pg_temp.num(60), pg_temp.row_of(61)->>'previous_booking_number');
  PERFORM pg_temp.eq('AC18 moved once: the old row is not listed', 'null', COALESCE(pg_temp.row_of(60)::text, 'null'));
  PERFORM pg_temp.mk(62, 62);
  PERFORM pg_temp.moveto(61, 62);
  PERFORM pg_temp.eq('AC18 moved twice: only the immediate one', pg_temp.num(61), pg_temp.row_of(62)->>'previous_booking_number');
  PERFORM pg_temp.eq('AC18 moved twice: not the first number', 'true', (pg_temp.row_of(62)->>'previous_booking_number' <> pg_temp.num(60))::text);
  PERFORM pg_temp.eq('AC18 moved twice: the middle row is not listed', 'null', COALESCE(pg_temp.row_of(61)::text, 'null'));
  -- a row that was never moved stays null next to moved ones
  PERFORM pg_temp.eq('AC18 untouched neighbour still null', 'null', jsonb_typeof(pg_temp.row_of(1)->'previous_booking_number'));
END $$;

-- ── QE fixes (ZNLY-792 QE report): two owners, a NULL clock, paid-then-cancelled, the lookup shortcut ──
-- 1. a visit with two different marketplace owners is nobody's to move (the cancel's rule; 521's reader answers BOOKING_NOT_FOUND for it)
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.switch(true);
  PERFORM pg_temp.mk(70, 70, 70, '10:00', 'alice@zz792.test'); PERFORM pg_temp.mk(71, 70, 70, '12:00', 'bob@zz792.test');
  PERFORM pg_temp.eq('two owners: alice''s row', 'alice@zz792.test,bob@zz792.test', (SELECT string_agg(marketplace_owner_email, ',' ORDER BY start_time) FROM bookings WHERE visit_id = pg_temp.v(70)));
  PERFORM pg_temp.eq('two owners: alice asking about her row', 'NOT_MARKETPLACE', pg_temp.why(70, 'alice@zz792.test'));
  PERFORM pg_temp.eq('two owners: alice asking about bob''s row', 'NOT_MARKETPLACE', pg_temp.why(71, 'alice@zz792.test'));
  PERFORM pg_temp.eq('two owners: bob asking about his row', 'NOT_MARKETPLACE', pg_temp.why(71, 'bob@zz792.test'));
  PERFORM pg_temp.eq('two owners: bob asking about alice''s row', 'NOT_MARKETPLACE', pg_temp.why(70, 'bob@zz792.test'));
  r := pg_temp.ck(70, 'alice@zz792.test');
  PERFORM pg_temp.eq('two owners: nothing leaks', '{"mode": null, "reason": "NOT_MARKETPLACE", "deadline": null, "moves_left": null, "can_reschedule": false}', r::text);
  PERFORM pg_temp.eq('two owners: the lookup says the same to alice', 'NOT_MARKETPLACE', (SELECT x->'reschedule'->>'reason' FROM jsonb_array_elements(public.marketplace_lookup_customer('zz792-a', 'email', 'alice@zz792.test')->'bookings') x WHERE x->>'booking_number' = pg_temp.num(70)));
  -- a row staff added (no owner) does NOT make a second owner: the visit stays alice's
  PERFORM pg_temp.mk(72, 72, 72, '10:00', 'alice@zz792.test'); PERFORM pg_temp.mk(73, 72, 72, '12:00', 'staff-added@zz792.test');
  UPDATE bookings SET marketplace_owner_email = NULL WHERE id = pg_temp.b(73);
  PERFORM pg_temp.eq('one owner + an ownerless row: still alice''s', 'OK', pg_temp.why(72));
  -- the same email on both rows (case / spaces) is one owner
  PERFORM pg_temp.mk(74, 74, 74, '10:00', 'alice@zz792.test'); PERFORM pg_temp.mk(75, 74, 74, '12:00', 'alice@zz792.test');
  PERFORM pg_temp.eq('the same owner on two rows: still alice''s', 'OK', pg_temp.why(74, '  ALICE@zz792.test'));
END $$;

-- 2. a NULL clock means now(): it must not switch NOT_UPCOMING / TOO_LATE off
DO $$
BEGIN
  PERFORM pg_temp.switch(true, 168);
  PERFORM pg_temp.mk(80, 0);                           -- starts in 3 days; 168 h before its start was 4 days ago: too late
  PERFORM pg_temp.eq('NULL p_now: TOO_LATE still fires', 'TOO_LATE', COALESCE(public.marketplace_reschedule_check(pg_temp.b(80), 'alice@zz792.test', NULL)->>'reason', 'OK'));
  PERFORM pg_temp.eq('NULL p_now = the same answer as now()', public.marketplace_reschedule_check(pg_temp.b(80), 'alice@zz792.test', now())::text, public.marketplace_reschedule_check(pg_temp.b(80), 'alice@zz792.test', NULL)::text);
  PERFORM pg_temp.switch(true);
  PERFORM pg_temp.mk(81, 81);
  ALTER TABLE bookings DISABLE TRIGGER USER;           -- a booking whose time has passed (the triggers would refuse the date)
  UPDATE bookings SET date = pg_temp.day(-10), start_datetime = start_datetime - interval '91 days', end_datetime = end_datetime - interval '91 days' WHERE id = pg_temp.b(81);
  ALTER TABLE bookings ENABLE TRIGGER USER;
  PERFORM pg_temp.eq('NULL p_now: NOT_UPCOMING still fires for a booking in the past', 'NOT_UPCOMING', COALESCE(public.marketplace_reschedule_check(pg_temp.b(81), 'alice@zz792.test', NULL)->>'reason', 'OK'));
  PERFORM pg_temp.eq('NULL p_now: a normal future booking is still OK', 'OK', COALESCE(public.marketplace_reschedule_check(pg_temp.b(1), 'alice@zz792.test', NULL)->>'reason', 'OK'));
  PERFORM pg_temp.eq('the default clock (no third argument) is now()', public.marketplace_reschedule_check(pg_temp.b(81), 'alice@zz792.test')::text, public.marketplace_reschedule_check(pg_temp.b(81), 'alice@zz792.test', now())::text);
END $$;

-- 3. only OPEN rows count for PAID: a refunded-and-cancelled service next to an open unpaid one does not block the move
DO $$
DECLARE pay text;
BEGIN
  PERFORM pg_temp.switch(true);
  FOREACH pay IN ARRAY ARRAY['paid', 'partial'] LOOP
    PERFORM pg_temp.mk(90, 90, 90, '10:00'); PERFORM pg_temp.mk(91, 90, 90, '12:00');
    PERFORM pg_temp.force(90, 'Cancelled', pay);       -- paid, then cancelled
    PERFORM pg_temp.eq('paid-then-cancelled (' || pay || ') + an open unpaid row: asked by the open row', 'OK', pg_temp.why(91));
    PERFORM pg_temp.eq('paid-then-cancelled (' || pay || ') + an open unpaid row: asked by the cancelled row', 'OK', pg_temp.why(90));
    PERFORM pg_temp.force(91, 'Pending', pay);         -- now the OPEN row is the paid one
    PERFORM pg_temp.eq('an open ' || pay || ' row still blocks', 'PAID', pg_temp.why(91));
    DELETE FROM bookings WHERE visit_id = pg_temp.v(90);
  END LOOP;
END $$;

-- 4. the lookup answers a single-row Cancelled / Completed / No Show booking from the row: it must equal the check on every such state
--    (status x owned-or-not x switch on/off x 0/1/2 recorded moves)
DO $$
DECLARE st text; own int; sw boolean; mv int; n int := 100; r jsonb; want jsonb; got jsonb; cnt int := 0; reasons text[] := '{}';
BEGIN
  INSERT INTO customers (id, org_id, branch_id, full_name, email, phone)
  VALUES ('79200000-0000-0000-0000-00000000c001', '79200000-0000-0000-0000-00000000000a', '79200000-0000-0000-0000-0000000000a1', 'ZZ792 Alice', 'alice@zz792.test', '9800079299');
  FOREACH st IN ARRAY ARRAY['Cancelled', 'Completed', 'No Show', 'In-Progress'] LOOP   -- In-Progress is NOT shortcut: it has a deadline
    FOREACH own IN ARRAY ARRAY[1, 0] LOOP            -- 1 = alice owns it, 0 = bob owns it but it sits on alice's customer record (listed to her, not hers to move)
      FOREACH mv IN ARRAY ARRAY[0, 1, 2] LOOP
        n := n + 1;
        PERFORM pg_temp.mk(n, 100 + (n - 101) / 12, NULL, (time '08:00' + ((n - 101) % 12) * interval '1 hour')::time, CASE WHEN own = 1 THEN 'alice@zz792.test' ELSE 'bob@zz792.test' END);
        UPDATE bookings SET customer_id = '79200000-0000-0000-0000-00000000c001' WHERE id = pg_temp.b(n);
        PERFORM pg_temp.force(n, st);
        FOR i IN 1..mv LOOP PERFORM pg_temp.moved(n, 1000 + n * 10 + i); END LOOP;
      END LOOP;
    END LOOP;
  END LOOP;
  FOREACH sw IN ARRAY ARRAY[true, false] LOOP
    PERFORM pg_temp.switch(sw, 6);
    FOR n IN 101..124 LOOP
      want := public.marketplace_reschedule_check(pg_temp.b(n), 'alice@zz792.test');
      got := (SELECT x->'reschedule' FROM jsonb_array_elements(pg_temp.lk()->'bookings') x WHERE x->>'booking_number' = pg_temp.num(n));
      PERFORM pg_temp.eq('shortcut = check, booking ' || n || ' (' || (SELECT status FROM bookings WHERE id = pg_temp.b(n)) || ', switch ' || sw || ')', want::text, got::text);
      cnt := cnt + 1; reasons := reasons || (want->>'reason');
    END LOOP;
  END LOOP;
  PERFORM pg_temp.eq('shortcut parity: every state compared', '48', cnt::text);
  PERFORM pg_temp.eq('shortcut parity: all four reasons were seen', 'ALREADY_CANCELLED,NOT_MARKETPLACE,NOT_UPCOMING,SELF_SERVICE_OFF', (SELECT string_agg(DISTINCT x, ',' ORDER BY x) FROM unnest(reasons) x));
  PERFORM pg_temp.eq('shortcut parity: moves_left was seen at 2, 1, 0 and null', '0,1,2,null', (SELECT string_agg(DISTINCT COALESCE(x->'reschedule'->>'moves_left', 'null'), ',' ORDER BY COALESCE(x->'reschedule'->>'moves_left', 'null'))
    FROM jsonb_array_elements(pg_temp.lk()->'bookings') x WHERE x->>'booking_number' IN (SELECT booking_number FROM bookings WHERE id IN (SELECT pg_temp.b(g) FROM generate_series(101, 124) g))));
  -- a terminal row inside a visit is NOT shortcut: it takes the visit's answer (open sibling -> the visit can still move)
  PERFORM pg_temp.switch(true);
  PERFORM pg_temp.mk(160, 120, 160, '10:00'); PERFORM pg_temp.mk(161, 120, 160, '12:00'); PERFORM pg_temp.force(160, 'Completed');
  PERFORM pg_temp.eq('a Completed row of a visit that still has an open row: the lookup gives the check''s answer', public.marketplace_reschedule_check(pg_temp.b(160), 'alice@zz792.test')::text,
    (SELECT x->'reschedule' FROM jsonb_array_elements(pg_temp.lk()->'bookings') x WHERE x->>'booking_number' = pg_temp.num(160))::text);
END $$;

ROLLBACK;
