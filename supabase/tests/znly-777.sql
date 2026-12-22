-- ZNLY-777 (migration 518): who owns a marketplace booking, "can the customer cancel it", and what the marketplace can read.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ777 test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone) VALUES
  ('77700000-0000-0000-0000-00000000000a', 'ZZ777 A', 'ZZ777A', 'zz777-a', '{}', true, false),
  ('77700000-0000-0000-0000-00000000000b', 'ZZ777 B', 'ZZ777B', 'zz777-b', '{}', true, false);
INSERT INTO branches (id, name, org_id, is_active, phone, open_time, close_time) VALUES
  ('77700000-0000-0000-0000-0000000000a1', 'ZZ777 A1', '77700000-0000-0000-0000-00000000000a', true, '015550777', '06:00', '23:00'),
  ('77700000-0000-0000-0000-0000000000b1', 'ZZ777 B1', '77700000-0000-0000-0000-00000000000b', true, NULL, '06:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('77700000-0000-0000-0000-0000000e00a1', '77700000-0000-0000-0000-0000000000a1', 'ZZ777 Room A', 20, true),
  ('77700000-0000-0000-0000-0000000e00b1', '77700000-0000-0000-0000-0000000000b1', 'ZZ777 Room B', 20, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id) VALUES
  ('77700000-0000-0000-0000-0000000f00a1', 'ZZ777 Cut', 60, 1000, '77700000-0000-0000-0000-00000000000a'),
  ('77700000-0000-0000-0000-0000000f00b1', 'ZZ777 Cut B', 60, 1000, '77700000-0000-0000-0000-00000000000b');
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('77700000-0000-0000-0000-000000000001', '77700000-0000-0000-0000-0000000000a1', 'Asha', 'Female', '77700000-0000-0000-0000-00000000000a', true, true, true);
INSERT INTO auth.users (id, email) VALUES
  ('77700000-0000-0000-0000-000000000101', 'zz777-admin@example.test'), ('77700000-0000-0000-0000-000000000102', 'zz777-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('77700000-0000-0000-0000-000000000101', 'zz777-admin@example.test', 'ZZ Admin', 'admin', '77700000-0000-0000-0000-0000000000a1', '77700000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('77700000-0000-0000-0000-000000000102', 'zz777-mgr@example.test', 'ZZ Manager', 'manager', '77700000-0000-0000-0000-0000000000a1', '77700000-0000-0000-0000-00000000000a', 'email', 'all');
INSERT INTO user_branches (user_id, branch_id) VALUES ('77700000-0000-0000-0000-000000000102', '77700000-0000-0000-0000-0000000000a1');
INSERT INTO customers (id, org_id, branch_id, full_name, phone, email) VALUES
  ('77700000-0000-0000-0000-0000000c0001', '77700000-0000-0000-0000-00000000000a', '77700000-0000-0000-0000-0000000000a1', 'ZZ Alice', '9800077701', 'alice@zz777.test'),
  ('77700000-0000-0000-0000-0000000c0002', '77700000-0000-0000-0000-00000000000a', '77700000-0000-0000-0000-0000000000a1', 'ZZ Bob', '9800077702', 'bob@zz777.test');

CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3 + n $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('77700000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;
CREATE FUNCTION pg_temp.owner(p uuid) RETURNS text LANGUAGE sql AS $$ SELECT marketplace_owner_email FROM bookings WHERE id = p $$;
-- booking n on day(n), inserted by a trusted writer (created_by = the manager, so the online-only guards stay out of the way)
CREATE FUNCTION pg_temp.mk(n int, src text, email text, cust int DEFAULT NULL, visit uuid DEFAULT NULL, t time DEFAULT '10:00') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_id, customer_name, customer_email, customer_phone, date, start_time,
                        base_amount, discount_amount, created_by, booking_source, visit_id)
  VALUES (pg_temp.b(n), '77700000-0000-0000-0000-0000000000a1', '77700000-0000-0000-0000-0000000e00a1', '77700000-0000-0000-0000-0000000f00a1',
          '77700000-0000-0000-0000-000000000001', CASE WHEN cust IS NOT NULL THEN ('77700000-0000-0000-0000-0000000c000' || cust)::uuid END,
          'ZZ777 guest ' || n, email, '98000777' || lpad(n::text, 2, '0'), pg_temp.day(n), t, 1000, 0, '77700000-0000-0000-0000-000000000102', src, visit);
END $$;
-- put a row into a state a test needs (past statuses on future rows etc.), without the business triggers
CREATE FUNCTION pg_temp.force(n int, st text, pay text DEFAULT 'unpaid', locked boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  ALTER TABLE bookings DISABLE TRIGGER USER;
  UPDATE bookings SET status = st::booking_status, payment_status = pay, is_locked = locked WHERE id = pg_temp.b(n);
  ALTER TABLE bookings ENABLE TRIGGER USER;
END $$;
CREATE FUNCTION pg_temp.as_user(u int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM set_config('request.jwt.claims', json_build_object('sub', '77700000-0000-0000-0000-000000000' || u, 'role', 'authenticated')::text, true); END $$;
CREATE FUNCTION pg_temp.rs(n int) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.as_user(102);
  SET LOCAL ROLE authenticated;
  r := public.reschedule_booking(pg_temp.b(n), pg_temp.day(n), '15:00', '77700000-0000-0000-0000-000000000001', NULL, 'zz777 test');
  RESET ROLE;
  RETURN (r ->> 'id')::uuid;
END $$;

-- ── AC1: set on insert, by the real marketplace writer ──
DO $$
DECLARE r jsonb; v uuid;
BEGIN
  r := public.public_create_booking('zz777-a', '77700000-0000-0000-0000-0000000000a1', '77700000-0000-0000-0000-0000000f00a1', pg_temp.day(0), '11:00',
         'ZZ Alice', 'Alice@ZZ777.Test', '9800077701', 'Female', NULL, NULL, ARRAY['77700000-0000-0000-0000-000000000001'::uuid], NULL, NULL, NULL);
  IF NOT COALESCE((r->>'success')::boolean, false) THEN RAISE EXCEPTION 'FAIL AC1 create: %', r; END IF;
  v := (r->'booking'->>'id')::uuid;
  PERFORM pg_temp.eq('AC1 owner is the lower-cased email', 'alice@zz777.test', pg_temp.owner(v));
  -- staff edits the customer record: migration 449 rewrites customer_email, the owner stays
  UPDATE customers SET email = 'front-desk-typo@zz777.test' WHERE id = '77700000-0000-0000-0000-0000000c0001';
  PERFORM pg_temp.eq('AC1 (449 did copy the new email)', 'front-desk-typo@zz777.test', (SELECT customer_email FROM bookings WHERE id = v));
  PERFORM pg_temp.eq('AC1 owner survives a customer edit', 'alice@zz777.test', pg_temp.owner(v));
  -- merge
  UPDATE bookings SET customer_id = '77700000-0000-0000-0000-0000000c0002' WHERE id = v;
  PERFORM pg_temp.eq('AC1 (merge did copy the other email)', 'bob@zz777.test', (SELECT customer_email FROM bookings WHERE id = v));
  PERFORM pg_temp.eq('AC1 owner survives a merge', 'alice@zz777.test', pg_temp.owner(v));
  UPDATE customers SET email = 'alice@zz777.test' WHERE id = '77700000-0000-0000-0000-0000000c0001';
  PERFORM set_config('zz777.created', v::text, true);
END $$;
SELECT pg_temp.mk(1, NULL, 'alice@zz777.test');
SELECT pg_temp.eq('AC1 a desk booking has no owner', NULL, pg_temp.owner(pg_temp.b(1)));

-- ── AC2: reschedule carries source + owner ──
DO $$
DECLARE v uuid; n_notes bigint;
BEGIN
  PERFORM pg_temp.mk(2, 'marketplace', 'carol@zz777.test');
  -- the contact email has drifted from the owner: the copy must take the owner, not re-derive it
  UPDATE bookings SET customer_email = 'drifted@zz777.test' WHERE id = pg_temp.b(2);
  SELECT count(*) INTO n_notes FROM notifications;
  v := pg_temp.rs(2);
  PERFORM pg_temp.eq('AC2 source carried', 'marketplace', (SELECT booking_source FROM bookings WHERE id = v));
  PERFORM pg_temp.eq('AC2 owner carried', 'carol@zz777.test', pg_temp.owner(v));
  PERFORM pg_temp.eq('AC2 created_by is still the staff user', '77700000-0000-0000-0000-000000000102', (SELECT created_by::text FROM bookings WHERE id = v));
  PERFORM pg_temp.eq('AC2 no "new online booking" notification', '0', (SELECT count(*)::text FROM notifications WHERE type::text ILIKE '%online%' AND (to_jsonb(notifications)::text LIKE '%' || v || '%')));
  -- a marketplace booking from before this migration has no owner and must not gain one by being moved
  PERFORM pg_temp.mk(3, 'marketplace', 'old@zz777.test');
  UPDATE bookings SET marketplace_owner_email = NULL WHERE id = pg_temp.b(3);
  v := pg_temp.rs(3);
  PERFORM pg_temp.eq('AC2 pre-release: source carried', 'marketplace', (SELECT booking_source FROM bookings WHERE id = v));
  PERFORM pg_temp.eq('AC2 pre-release: still no owner', NULL, pg_temp.owner(v));
  v := pg_temp.rs(1);
  PERFORM pg_temp.eq('AC2 desk: no source', NULL, (SELECT booking_source FROM bookings WHERE id = v));
  PERFORM pg_temp.eq('AC2 desk: no owner', NULL, pg_temp.owner(v));
  PERFORM pg_temp.eq('AC2 the carry flag is cleared', '', current_setting('app.owner_carry', true));
END $$;

-- ── AC3: the marketplace email change ──
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.mk(4, 'marketplace', 'dan@zz777.test');
  PERFORM pg_temp.force(4, 'Completed', 'paid', true);   -- a closed-day row must move too
  PERFORM pg_temp.mk(5, 'marketplace', 'dan@zz777.test');
  INSERT INTO bookings (id, branch_id, room_id, service_id, customer_name, customer_email, customer_phone, date, start_time, base_amount, discount_amount, created_by, booking_source)
  VALUES (pg_temp.b(99), '77700000-0000-0000-0000-0000000000b1', '77700000-0000-0000-0000-0000000e00b1', '77700000-0000-0000-0000-0000000f00b1', 'ZZ777 other org', 'dan@zz777.test', '9800077799',
          pg_temp.day(5), '10:00', 1000, 0, '77700000-0000-0000-0000-000000000102', 'marketplace');
  INSERT INTO customers (id, org_id, branch_id, full_name, phone, email) VALUES
    ('77700000-0000-0000-0000-0000000c0003', '77700000-0000-0000-0000-00000000000a', '77700000-0000-0000-0000-0000000000a1', 'ZZ Dan', '9800077703', 'dan@zz777.test');

  r := public.marketplace_update_customer_email('zz777-a', ' Dan@ZZ777.test ', 'Dan2@ZZ777.test');   -- contact sync is off by default
  PERFORM pg_temp.eq('AC3 flag off: answer', '{"matched": false, "updated": false}', r::text);
  PERFORM pg_temp.eq('AC3 flag off: locked row moved', 'dan2@zz777.test', pg_temp.owner(pg_temp.b(4)));
  PERFORM pg_temp.eq('AC3 flag off: open row moved', 'dan2@zz777.test', pg_temp.owner(pg_temp.b(5)));
  PERFORM pg_temp.eq('AC3 other org untouched', 'dan@zz777.test', pg_temp.owner(pg_temp.b(99)));
  PERFORM pg_temp.eq('AC3 flag off: customers row untouched', 'dan@zz777.test', (SELECT email FROM customers WHERE id = '77700000-0000-0000-0000-0000000c0003'));

  UPDATE organizations SET marketplace_contact_sync_enabled = true WHERE slug = 'zz777-a';
  UPDATE customers SET email = 'dan2@zz777.test' WHERE id = '77700000-0000-0000-0000-0000000c0003';
  r := public.marketplace_update_customer_email('zz777-a', 'dan2@zz777.test', 'dan3@zz777.test');
  PERFORM pg_temp.eq('AC3 flag on: answer', '{"matched": true, "updated": true}', r::text);
  PERFORM pg_temp.eq('AC3 flag on: owner moved', 'dan3@zz777.test', pg_temp.owner(pg_temp.b(5)));
  PERFORM pg_temp.eq('AC3 flag on: customers row moved', 'dan3@zz777.test', (SELECT email FROM customers WHERE id = '77700000-0000-0000-0000-0000000c0003'));

  -- the hatch is for this column only: a locked row still refuses anything else
  BEGIN
    UPDATE bookings SET special_requests = 'x' WHERE id = pg_temp.b(4);
    RAISE EXCEPTION 'FAIL AC3 a locked row was edited';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'DAY_LOCKED:%' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.marketplace_update_customer_email('zz777-nope', 'a@b.c', 'd@e.f');
    RAISE EXCEPTION 'FAIL AC3 unknown slug did not raise';
  EXCEPTION WHEN SQLSTATE 'BSNF1' THEN NULL;
  END;
  UPDATE organizations SET is_active = false WHERE slug = 'zz777-b';
  BEGIN
    PERFORM public.marketplace_update_customer_email('zz777-b', 'dan@zz777.test', 'd@e.f');
    RAISE EXCEPTION 'FAIL AC3 inactive slug did not raise';
  EXCEPTION WHEN SQLSTATE 'BSNF1' THEN NULL;
  END;
  PERFORM pg_temp.eq('AC3 inactive: nothing moved', 'dan@zz777.test', pg_temp.owner(pg_temp.b(99)));
END $$;

-- ── AC5: the rule. Visit = row 10 (owned, 10:00) + row 11 (added by staff later, no owner, 12:00), same day. ──
DO $$
DECLARE
  v uuid := '77700000-0000-0000-0000-0000000d0010'; t0 timestamptz; e text := 'erin@zz777.test';
BEGIN
  PERFORM pg_temp.mk(10, 'marketplace', e, NULL, v);
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by, visit_id)
  VALUES (pg_temp.b(11), '77700000-0000-0000-0000-0000000000a1', '77700000-0000-0000-0000-0000000e00a1', '77700000-0000-0000-0000-0000000f00a1', '77700000-0000-0000-0000-000000000001',
          'ZZ777 added', '9800077711', pg_temp.day(10), '12:00', 1000, 0, '77700000-0000-0000-0000-000000000102', v);
  t0 := (pg_temp.day(10) + time '10:00') AT TIME ZONE 'Asia/Kathmandu';

  CREATE TEMP TABLE zz_at (t0 timestamptz);
  INSERT INTO zz_at VALUES (t0);
  -- reason of row n for an email at (first start + p_off)
  CREATE FUNCTION pg_temp.why(n int, p_email text DEFAULT 'erin@zz777.test', p_off interval DEFAULT '-1 day') RETURNS text LANGUAGE sql AS
    $f$ SELECT COALESCE(x->>'reason', 'OK') FROM (SELECT public.marketplace_cancel_check(pg_temp.b(n), p_email, (SELECT t0 FROM zz_at) + p_off) x) q $f$;
  CREATE FUNCTION pg_temp.cfg(p jsonb) RETURNS void LANGUAGE sql AS
    $f$ UPDATE organizations SET settings = p WHERE slug = 'zz777-a' $f$;

  PERFORM pg_temp.eq('AC5 switch missing = off', 'SELF_SERVICE_OFF', pg_temp.why(10));
  PERFORM pg_temp.cfg('{"customer_cancel_enabled": true}');
  PERFORM pg_temp.eq('AC5 can cancel', 'OK', pg_temp.why(10));
  PERFORM pg_temp.eq('AC5 asked by the staff-added row', 'OK', pg_temp.why(11));
  PERFORM pg_temp.eq('AC5 email case', 'OK', pg_temp.why(10, ' ERIN@zz777.test '));
  PERFORM pg_temp.eq('AC5 someone else', 'NOT_MARKETPLACE', pg_temp.why(10, 'eve@zz777.test'));
  PERFORM pg_temp.eq('AC5 null email', 'NOT_MARKETPLACE', pg_temp.why(10, NULL));
  PERFORM pg_temp.eq('AC5 unknown booking', 'NOT_MARKETPLACE', pg_temp.why(77));
  PERFORM pg_temp.eq('AC5 pre-release / desk', 'NOT_MARKETPLACE', pg_temp.why(3, 'old@zz777.test'));
  PERFORM pg_temp.eq('AC5 deadline = earliest - 2h by default', (t0 - interval '2 hours')::text,
    ((public.marketplace_cancel_check(pg_temp.b(11), e)->>'cancel_deadline')::timestamptz)::text);
  PERFORM pg_temp.eq('AC5 exactly at the deadline', 'OK', pg_temp.why(10, e, '-2 hours'));
  PERFORM pg_temp.eq('AC5 a second after it', 'TOO_LATE', pg_temp.why(10, e, '-2 hours +1 second'));
  PERFORM pg_temp.eq('AC5 earliest start passed', 'NOT_UPCOMING', pg_temp.why(10, e, '1 second'));
  PERFORM pg_temp.cfg('{"customer_cancel_enabled": true, "customer_cancel_cutoff_hours": 0}');
  PERFORM pg_temp.eq('AC5 cutoff 0: at the start', 'OK', pg_temp.why(10, e, '0'));
  PERFORM pg_temp.cfg('{"customer_cancel_enabled": true, "customer_cancel_cutoff_hours": 48}');
  PERFORM pg_temp.eq('AC5 cutoff 48', 'TOO_LATE', pg_temp.why(10, e, '-1 day'));

  -- order of the reasons
  PERFORM pg_temp.force(11, 'Pending', 'unpaid', true);
  PERFORM pg_temp.eq('AC5 LOCKED beats TOO_LATE', 'LOCKED', pg_temp.why(10, e, '-1 day'));
  PERFORM pg_temp.force(11, 'Pending', 'partial', true);
  PERFORM pg_temp.eq('AC5 PAID (part) beats LOCKED', 'PAID', pg_temp.why(10, e, '-1 day'));
  PERFORM pg_temp.force(11, 'Confirmed', 'paid', false);
  PERFORM pg_temp.eq('AC5 PAID (full)', 'PAID', pg_temp.why(10, e, '-3 days'));
  PERFORM pg_temp.eq('AC5 NOT_UPCOMING beats PAID', 'NOT_UPCOMING', pg_temp.why(10, e, '1 second'));
  PERFORM pg_temp.force(11, 'Completed', 'paid', true);
  PERFORM pg_temp.eq('AC5 STARTED: Completed + Pending', 'STARTED', pg_temp.why(10, e, '1 second'));
  PERFORM pg_temp.force(11, 'No Show');
  PERFORM pg_temp.eq('AC5 STARTED: No Show + Pending', 'STARTED', pg_temp.why(10, e, '-3 days'));
  PERFORM pg_temp.force(11, 'In-Progress');
  PERFORM pg_temp.eq('AC5 STARTED: In-Progress + Pending', 'STARTED', pg_temp.why(10, e, '-3 days'));
  PERFORM pg_temp.force(10, 'In-Progress');
  PERFORM pg_temp.eq('AC5 only In-Progress, before its start time', 'NOT_UPCOMING', pg_temp.why(10, e, '-3 days'));
  PERFORM pg_temp.force(10, 'Completed'); PERFORM pg_temp.force(11, 'Cancelled');
  PERFORM pg_temp.eq('AC5 nothing left', 'NOT_UPCOMING', pg_temp.why(10, e, '-3 days'));
  PERFORM pg_temp.force(10, 'Pending'); PERFORM pg_temp.force(11, 'Cancelled', 'paid', true);
  PERFORM pg_temp.eq('AC5 a cancelled row''s money and lock do not count', 'OK', pg_temp.why(10, e, '-3 days'));
  PERFORM pg_temp.cfg('{"customer_cancel_enabled": false}');
  PERFORM pg_temp.force(11, 'In-Progress');
  PERFORM pg_temp.eq('AC5 SELF_SERVICE_OFF beats STARTED', 'SELF_SERVICE_OFF', pg_temp.why(10));
  PERFORM pg_temp.force(10, 'Cancelled'); PERFORM pg_temp.force(11, 'Cancelled');
  PERFORM pg_temp.eq('AC5 ALREADY_CANCELLED beats SELF_SERVICE_OFF', 'ALREADY_CANCELLED', pg_temp.why(10));
  PERFORM pg_temp.eq('AC5 NOT_MARKETPLACE beats ALREADY_CANCELLED', 'NOT_MARKETPLACE', pg_temp.why(10, 'eve@zz777.test'));
  -- single row, no visit_id
  PERFORM pg_temp.cfg('{"customer_cancel_enabled": true}');
  PERFORM pg_temp.mk(12, 'marketplace', e);
  PERFORM pg_temp.eq('AC5 single row without a visit', 'true',
    public.marketplace_cancel_check(pg_temp.b(12), e)->>'can_cancel');
  PERFORM pg_temp.force(10, 'Pending'); PERFORM pg_temp.force(11, 'Pending');
END $$;

-- ── AC6: the lookup ──
DO $$
DECLARE r jsonb; row_ jsonb; num text; e text := 'erin@zz777.test';
BEGIN
  -- no customer record holds erin's email
  r := public.marketplace_lookup_customer('zz777-a', 'email', 'Erin@zz777.test');
  PERFORM pg_temp.eq('AC6 found without a customer record', 'true', r->>'found');
  PERFORM pg_temp.eq('AC6 top-level self_service', '{"cutoff_hours": 2, "cancel_enabled": true, "reschedule_enabled": false, "reschedule_cutoff_hours": 2}', (r->'self_service')::text);  -- 524 adds the two reschedule keys
  SELECT booking_number INTO num FROM bookings WHERE id = pg_temp.b(10);
  SELECT x INTO row_ FROM jsonb_array_elements(r->'bookings') x WHERE x->>'booking_number' = num;
  PERFORM pg_temp.eq('AC6 visit_id', '77700000-0000-0000-0000-0000000d0010', row_->>'visit_id');
  PERFORM pg_temp.eq('AC6 service_id', '77700000-0000-0000-0000-0000000f00a1', row_->>'service_id');
  PERFORM pg_temp.eq('AC6 therapist_id', '77700000-0000-0000-0000-000000000001', row_->>'therapist_id');
  PERFORM pg_temp.eq('AC6 branch', '{"id": "77700000-0000-0000-0000-0000000000a1", "name": "ZZ777 A1", "phone": "015550777"}', (row_->'branch')::text);
  PERFORM pg_temp.eq('AC6 per booking self_service', 'true', row_->'self_service'->>'can_cancel');
  PERFORM pg_temp.eq('AC6 per booking self_service keys', 'can_cancel,cancel_deadline,reason', (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(row_->'self_service') k));
  PERFORM pg_temp.eq('AC6 owned rows + the staff-added row of the owned visit (ZNLY-778)', '3', jsonb_array_length(r->'bookings')::text);
  PERFORM pg_temp.eq('AC6 every old booking key is still there',
    'booking_number,customer_gender,date,discount_amount,end_time,final_amount,paid_amount,payment_status,room_name_snapshot,service_category_snapshot,service_duration_snapshot,service_name_snapshot,service_price_snapshot,special_requests,start_time,status,therapist_name_snapshot',
    (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(row_) k WHERE k NOT IN ('visit_id', 'service_id', 'therapist_id', 'branch', 'self_service', 'reschedule', 'previous_booking_number')));  -- the last two: 524

  r := public.marketplace_lookup_customer('zz777-a', 'email', 'nobody@zz777.test');
  PERFORM pg_temp.eq('AC6 nobody: not found', 'false', r->>'found');
  PERFORM pg_temp.eq('AC6 nobody: no bookings', '[]', (r->'bookings')::text);
  PERFORM pg_temp.eq('AC6 nobody: self_service is still there', 'true', (r ? 'self_service')::text);

  -- alice owns the booking that now sits on bob's record, and has a desk booking on her own record
  PERFORM pg_temp.mk(13, NULL, NULL, 1);
  r := public.marketplace_lookup_customer('zz777-a', 'email', 'alice@zz777.test');
  PERFORM pg_temp.eq('AC6 own record + owned on another record', '2', jsonb_array_length(r->'bookings')::text);
  PERFORM pg_temp.eq('AC6 the desk row is NOT_MARKETPLACE', 'NOT_MARKETPLACE',
    (SELECT x->'self_service'->>'reason' FROM jsonb_array_elements(r->'bookings') x JOIN bookings b ON b.booking_number = x->>'booking_number' WHERE b.id = pg_temp.b(13)));
  -- bob's lookup is what it was: the booking is attached to his record
  r := public.marketplace_lookup_customer('zz777-a', 'email', 'bob@zz777.test');
  PERFORM pg_temp.eq('AC6 the record holder still sees it', 'true',
    (r->'bookings' @> jsonb_build_array(jsonb_build_object('booking_number', (SELECT booking_number FROM bookings WHERE id = current_setting('zz777.created')::uuid))))::text);

  UPDATE organizations SET marketplace_booking_enabled = false WHERE slug = 'zz777-a';
  r := public.marketplace_lookup_customer('zz777-a', 'email', e);
  PERFORM pg_temp.eq('AC6 switched off: owned bookings and their visit still come back', '3', jsonb_array_length(r->'bookings')::text);
  r := public.marketplace_lookup_customer('zz777-a', 'email', 'alice@zz777.test');
  PERFORM pg_temp.eq('AC6 switched off: only the owned one, not the desk row on her record', '1', jsonb_array_length(r->'bookings')::text);
  PERFORM pg_temp.eq('AC6 switched off: found', 'true', r->>'found');
  BEGIN
    PERFORM public.marketplace_lookup_customer('zz777-a', 'email', 'nobody@zz777.test');
    RAISE EXCEPTION 'FAIL AC6 switched off + owns nothing did not raise';
  EXCEPTION WHEN SQLSTATE 'BSNF1' THEN NULL;
  END;
  UPDATE organizations SET marketplace_booking_enabled = true WHERE slug = 'zz777-a';
END $$;

-- ── AC7: booking page settings, both return paths ──
DO $$
BEGIN
  UPDATE organizations SET multi_service_bookings = false, settings = '{"customer_cancel_enabled": true, "customer_cancel_cutoff_hours": 6}' WHERE slug = 'zz777-a';
  PERFORM pg_temp.eq('AC7 single path', '{"enabled": true, "cutoff_hours": 6}', (public.public_get_online_booking_settings('zz777-a')->'customer_cancel')::text);
  UPDATE organizations SET multi_service_bookings = true WHERE slug = 'zz777-a';
  PERFORM pg_temp.eq('AC7 multi path', '{"enabled": true, "cutoff_hours": 6}', (public.public_get_online_booking_settings('zz777-a')->'customer_cancel')::text);
  PERFORM pg_temp.eq('AC7 unknown slug = defaults', '{"enabled": false, "cutoff_hours": 2}', (public.public_get_online_booking_settings('zz777-nope')->'customer_cancel')::text);
END $$;

-- ── AC8: the settings writer ──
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
DECLARE bad text; en constant text := 'customer_cancel_enabled'; cu constant text := 'customer_cancel_cutoff_hours'; p text := 'refused: update_org_profile_settings: ';
BEGIN
  PERFORM pg_temp.eq('AC8 enabled', 'false', pg_temp.set_as(101, en, 'false'));
  PERFORM pg_temp.eq('AC8 cutoff 0', '0', pg_temp.set_as(101, cu, '0'));
  PERFORM pg_temp.eq('AC8 cutoff 168', '168', pg_temp.set_as(101, cu, '168'));
  PERFORM pg_temp.eq('AC8 cutoff 4.0 is stored as 4', '4', pg_temp.set_as(101, cu, '4.0'));
  FOREACH bad IN ARRAY ARRAY['-1', '169', '2.5', '"3"', 'true', 'null'] LOOP
    PERFORM pg_temp.eq('AC8 cutoff ' || bad, p || cu || ' must be a whole number from 0 to 168', pg_temp.set_as(101, cu, bad::jsonb));
  END LOOP;
  FOREACH bad IN ARRAY ARRAY['"true"', '1', 'null'] LOOP
    PERFORM pg_temp.eq('AC8 enabled ' || bad, p || en || ' must be a boolean', pg_temp.set_as(101, en, bad::jsonb));
  END LOOP;
  PERFORM pg_temp.eq('AC8 manager', p || 'admin only', pg_temp.set_as(102, en, 'true'));
END $$;

-- ── AC10: a client login cannot set or change the owner ──
CREATE FUNCTION pg_temp.try_as(who text, q text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n bigint; r text;
BEGIN
  PERFORM pg_temp.as_user(102);
  EXECUTE 'SET LOCAL ROLE ' || who;
  BEGIN
    EXECUTE q;
    GET DIAGNOSTICS n = ROW_COUNT;
    r := 'rows ' || n;
  EXCEPTION WHEN OTHERS THEN
    r := split_part(SQLERRM, ':', 1);
  END;
  RESET ROLE;
  RETURN r;
END $$;
DO $$
DECLARE
  upd text := format('UPDATE public.bookings SET marketplace_owner_email = %L WHERE id = %L', 'thief@zz777.test', pg_temp.b(12));
  clr text := format('UPDATE public.bookings SET marketplace_owner_email = NULL WHERE id = %L', pg_temp.b(12));
  ins text := 'INSERT INTO public.bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time, base_amount, discount_amount, created_by, booking_source%s)
    VALUES (%L, ''77700000-0000-0000-0000-0000000000a1'', ''77700000-0000-0000-0000-0000000e00a1'', ''77700000-0000-0000-0000-0000000f00a1'', ''77700000-0000-0000-0000-000000000001'', ''ZZ777 rest'', ''victim@zz777.test'', ''9800077720'', %L, ''10:00'', 1000, 0, ''77700000-0000-0000-0000-000000000102'', ''marketplace''%s)';
BEGIN
  PERFORM pg_temp.eq('AC10 staff change', 'COLUMN_NOT_ALLOWED', pg_temp.try_as('authenticated', upd));
  PERFORM pg_temp.eq('AC10 staff clear', 'COLUMN_NOT_ALLOWED', pg_temp.try_as('authenticated', clr));
  PERFORM pg_temp.eq('AC10 staff insert with an owner', 'COLUMN_NOT_ALLOWED',
    pg_temp.try_as('authenticated', format(ins, ', marketplace_owner_email', pg_temp.b(20), pg_temp.day(20), ', ''thief@zz777.test''')));
  PERFORM pg_temp.eq('AC10 staff insert tagged marketplace goes in', 'rows 1', pg_temp.try_as('authenticated', format(ins, '', pg_temp.b(21), pg_temp.day(21), '')));
  PERFORM pg_temp.eq('AC10 ... and gets no owner', NULL, pg_temp.owner(pg_temp.b(21)));
  -- anon: stopped by a grant, by RLS or by the guard; the outcome is what matters
  PERFORM pg_temp.try_as('anon', upd);
  PERFORM pg_temp.try_as('anon', format(ins, ', marketplace_owner_email', pg_temp.b(22), pg_temp.day(22), ', ''thief@zz777.test'''));
  PERFORM pg_temp.eq('AC10 owner unchanged after all of it', 'erin@zz777.test', pg_temp.owner(pg_temp.b(12)));
  PERFORM pg_temp.eq('AC10 nobody owns anything as thief', '0', (SELECT count(*)::text FROM bookings WHERE marketplace_owner_email = 'thief@zz777.test'));
  PERFORM pg_temp.eq('AC10 not in any public view', '0',
    (SELECT count(*)::text FROM information_schema.columns WHERE column_name = 'marketplace_owner_email' AND table_name <> 'bookings'));
  PERFORM pg_temp.eq('AC10 the rule and the writers are server-side only', 'false',
    (SELECT bool_or(has_function_privilege(r, f, 'execute'))::text FROM unnest(ARRAY['anon', 'authenticated']) r,
       unnest(ARRAY['public.marketplace_cancel_check(uuid, text, timestamptz)', 'public.marketplace_lookup_customer(text, text, text)', 'public.marketplace_update_customer_email(text, text, text)']) f));
END $$;

ROLLBACK;
