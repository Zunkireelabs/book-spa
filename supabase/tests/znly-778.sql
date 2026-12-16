-- ZNLY-778 (migration 519): the customer's cancel of a marketplace visit. The two-session races are in znly-778-concurrent.sh.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ778 test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone) VALUES
  ('77800000-0000-0000-0000-00000000000a', 'ZZ778 A', 'ZZ778A', 'zz778-a', '{}', true, false),
  ('77800000-0000-0000-0000-00000000000b', 'ZZ778 B', 'ZZ778B', 'zz778-b', '{"customer_cancel_enabled": true}', true, false);
INSERT INTO branches (id, name, org_id, is_active, phone, open_time, close_time) VALUES
  ('77800000-0000-0000-0000-0000000000a1', 'ZZ778 A1', '77800000-0000-0000-0000-00000000000a', true, '015550778', '06:00', '23:00'),
  ('77800000-0000-0000-0000-0000000000b1', 'ZZ778 B1', '77800000-0000-0000-0000-00000000000b', true, NULL, '06:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('77800000-0000-0000-0000-0000000e00a1', '77800000-0000-0000-0000-0000000000a1', 'ZZ778 Room A', 1, true),
  ('77800000-0000-0000-0000-0000000e00b1', '77800000-0000-0000-0000-0000000000b1', 'ZZ778 Room B', 1, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id) VALUES
  ('77800000-0000-0000-0000-0000000f00a1', 'ZZ778 Cut', 60, 1000, '77800000-0000-0000-0000-00000000000a'),
  ('77800000-0000-0000-0000-0000000f00b1', 'ZZ778 Cut B', 60, 1000, '77800000-0000-0000-0000-00000000000b');
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('77800000-0000-0000-0000-000000000001', '77800000-0000-0000-0000-0000000000a1', 'Asha', 'Female', '77800000-0000-0000-0000-00000000000a', true, true, true);
INSERT INTO auth.users (id, email) VALUES
  ('77800000-0000-0000-0000-000000000101', 'zz778-admin@example.test'), ('77800000-0000-0000-0000-000000000102', 'zz778-mgr@example.test'),
  ('77800000-0000-0000-0000-000000000103', 'zz778-off@example.test'), ('77800000-0000-0000-0000-000000000104', 'zz778-b@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES
  ('77800000-0000-0000-0000-000000000101', 'zz778-admin@example.test', 'ZZ Admin', 'admin', '77800000-0000-0000-0000-0000000000a1', '77800000-0000-0000-0000-00000000000a', 'email', 'all', true),
  ('77800000-0000-0000-0000-000000000102', 'zz778-mgr@example.test', 'ZZ Manager', 'manager', '77800000-0000-0000-0000-0000000000a1', '77800000-0000-0000-0000-00000000000a', 'email', 'all', true),
  ('77800000-0000-0000-0000-000000000103', 'zz778-off@example.test', 'ZZ Gone', 'manager', '77800000-0000-0000-0000-0000000000a1', '77800000-0000-0000-0000-00000000000a', 'email', 'all', false),
  ('77800000-0000-0000-0000-000000000104', 'zz778-b@example.test', 'ZZ Other org', 'admin', '77800000-0000-0000-0000-0000000000b1', '77800000-0000-0000-0000-00000000000b', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('77800000-0000-0000-0000-000000000102', '77800000-0000-0000-0000-0000000000a1');

CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3 + n $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('77800000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.v(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('77800000-0000-0000-0000-0000000a' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.k(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('77800000-0000-0000-0000-0000000d' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.num(n int) RETURNS text LANGUAGE sql AS $$ SELECT booking_number FROM bookings WHERE id = pg_temp.b(n) $$;
CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;
-- booking n on day(d) at t, visit v(vis); src NULL = a desk booking
CREATE FUNCTION pg_temp.mk(n int, d int, vis int DEFAULT NULL, t time DEFAULT '10:00', email text DEFAULT 'alice@zz778.test', src text DEFAULT 'marketplace') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time,
                        base_amount, discount_amount, created_by, booking_source, visit_id)
  VALUES (pg_temp.b(n), '77800000-0000-0000-0000-0000000000a1', '77800000-0000-0000-0000-0000000e00a1', '77800000-0000-0000-0000-0000000f00a1',
          '77800000-0000-0000-0000-000000000001', 'ZZ778 guest', email, '98000778' || lpad(n::text, 2, '0'), pg_temp.day(d), t, 1000, 0,
          '77800000-0000-0000-0000-000000000102', src, CASE WHEN vis IS NOT NULL THEN pg_temp.v(vis) END);
END $$;
-- put a row into a state a test needs, without the business triggers
CREATE FUNCTION pg_temp.force(n int, st text, pay text DEFAULT 'unpaid', locked boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  ALTER TABLE bookings DISABLE TRIGGER USER;
  UPDATE bookings SET status = st::booking_status, payment_status = pay, is_locked = locked WHERE id = pg_temp.b(n);
  ALTER TABLE bookings ENABLE TRIGGER USER;
END $$;
CREATE FUNCTION pg_temp.cx(n int, key int, email text DEFAULT 'alice@zz778.test', slug text DEFAULT 'zz778-a', at timestamptz DEFAULT NULL, seen text[] DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.marketplace_cancel_booking(slug, pg_temp.num(n), email, pg_temp.k(key), at, seen) $$;
CREATE FUNCTION pg_temp.switch(on_ boolean) RETURNS void LANGUAGE sql AS $$
  UPDATE organizations SET settings = jsonb_build_object('customer_cancel_enabled', on_) WHERE slug = 'zz778-a' $$;
CREATE FUNCTION pg_temp.inbox() RETURNS text LANGUAGE sql AS $$ SELECT count(*)::text FROM notifications WHERE type = 'booking_cancelled_by_guest' $$;
-- the call must be refused with `code`, the full refusal shape, and change nothing: no status change, no stored key, no inbox item
CREATE FUNCTION pg_temp.no(label text, code text, n int, key int, at timestamptz DEFAULT NULL, seen text[] DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r jsonb; before_ text; after_ text;
BEGIN
  SELECT string_agg(id::text || status::text || COALESCE(cancellation_reason, ''), ',' ORDER BY id) || pg_temp.inbox() INTO before_ FROM bookings;
  r := pg_temp.cx(n, key, at => at, seen => seen);
  PERFORM pg_temp.eq(label, code, r->>'error_code');
  PERFORM pg_temp.eq(label || ': success false', 'false', r->>'success');
  PERFORM pg_temp.eq(label || ': keys', 'branch,cancel_deadline,cutoff_hours,error_code,message,success', (SELECT string_agg(x, ',' ORDER BY x) FROM jsonb_object_keys(r) x));
  PERFORM pg_temp.eq(label || ': branch', '{"id": "77800000-0000-0000-0000-0000000000a1", "name": "ZZ778 A1", "phone": "015550778"}', (r->'branch')::text);
  PERFORM pg_temp.eq(label || ': cutoff_hours', '2', r->>'cutoff_hours');
  SELECT string_agg(id::text || status::text || COALESCE(cancellation_reason, ''), ',' ORDER BY id) || pg_temp.inbox() INTO after_ FROM bookings;
  PERFORM pg_temp.eq(label || ': nothing changed', before_, after_);
END $$;

-- ── AC1: who may call it; AC10: the key table ──
DO $$
DECLARE role_ text;
BEGIN
  FOREACH role_ IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    PERFORM pg_temp.eq('AC1 ' || role_ || ' cannot execute', 'false', has_function_privilege(role_, 'public.marketplace_cancel_booking(text,text,text,uuid,timestamptz,text[])', 'EXECUTE')::text);
    PERFORM pg_temp.eq('AC10 ' || role_ || ' no table access', 'false', has_table_privilege(role_, 'public.marketplace_cancel_requests', 'SELECT,INSERT,UPDATE,DELETE')::text);
  END LOOP;
  PERFORM pg_temp.eq('AC1 service_role can execute', 'true', has_function_privilege('service_role', 'public.marketplace_cancel_booking(text,text,text,uuid,timestamptz,text[])', 'EXECUTE')::text);
  PERFORM pg_temp.eq('no overload left', '1', (SELECT count(*)::text FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'marketplace_cancel_booking'));
  PERFORM pg_temp.eq('AC10 RLS on', 'true', (SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.marketplace_cancel_requests'::regclass));
END $$;

-- ── AC7: the switch is off by default ──
SELECT pg_temp.mk(1, 1, 1, '10:00');
DO $$ BEGIN
  PERFORM pg_temp.eq('AC7 settings are empty', '{}', (SELECT settings::text FROM organizations WHERE slug = 'zz778-a'));
  PERFORM pg_temp.no('AC7 default', 'SELF_SERVICE_OFF', 1, 1);
  PERFORM pg_temp.switch(false);
  PERFORM pg_temp.no('AC7 explicit off', 'SELF_SERVICE_OFF', 1, 1);
END $$;
SELECT pg_temp.switch(true);

-- ── AC2: one identical BOOKING_NOT_FOUND ──
DO $$
DECLARE nf jsonb := '{"success": false, "error_code": "BOOKING_NOT_FOUND", "message": "We could not find this booking.", "cutoff_hours": 2, "cancel_deadline": null, "branch": null}';
BEGIN
  PERFORM pg_temp.eq('AC2 unknown number', nf::text, public.marketplace_cancel_booking('zz778-a', 'BK-NOPE', 'alice@zz778.test', pg_temp.k(2))::text);
  PERFORM pg_temp.eq('AC2 someone else''s', nf::text, pg_temp.cx(1, 2, 'mallory@zz778.test')::text);
  PERFORM pg_temp.eq('AC2 another org''s slug', nf::text, pg_temp.cx(1, 2, slug => 'zz778-b')::text);
  PERFORM pg_temp.mk(2, 2, NULL, '10:00', 'alice@zz778.test', NULL);
  PERFORM pg_temp.eq('AC2 desk booking', nf::text, pg_temp.cx(2, 2)::text);
  PERFORM pg_temp.mk(3, 3);
  UPDATE bookings SET marketplace_owner_email = NULL WHERE id = pg_temp.b(3);
  PERFORM pg_temp.eq('AC2 pre-518 booking', nf::text, pg_temp.cx(3, 2)::text);
  PERFORM pg_temp.mk(4, 4, 4, '10:00');
  PERFORM pg_temp.mk(5, 4, 4, '12:00', 'bob@zz778.test');
  PERFORM pg_temp.eq('AC2 two owners, asked by the first', nf::text, pg_temp.cx(4, 2)::text);
  PERFORM pg_temp.eq('AC2 two owners, asked by the second', nf::text, pg_temp.cx(5, 2, 'bob@zz778.test')::text);
  PERFORM pg_temp.eq('AC2 nothing was cancelled', '0', (SELECT count(*)::text FROM bookings WHERE status = 'Cancelled' AND branch_id = '77800000-0000-0000-0000-0000000000a1'));
  PERFORM pg_temp.eq('AC10 no refusal stored a key', '0', (SELECT count(*)::text FROM marketplace_cancel_requests WHERE idempotency_key = pg_temp.k(2)));
  PERFORM pg_temp.eq('unknown slug', 'ORG_NOT_ENABLED', public.marketplace_cancel_booking('zz778-nope', 'BK-NOPE', 'a@b.c', pg_temp.k(2))->>'error_code');
  UPDATE organizations SET is_active = false WHERE slug = 'zz778-b';
  PERFORM pg_temp.eq('inactive slug', 'ORG_NOT_ENABLED', pg_temp.cx(1, 2, slug => 'zz778-b')->>'error_code');
END $$;

-- ── AC4: one test per refusal code ──
DO $$
DECLARE dl timestamptz;
BEGIN
  -- STARTED: one service under way, one still open
  PERFORM pg_temp.mk(10, 10, 10, '10:00'); PERFORM pg_temp.mk(11, 10, 10, '12:00');
  PERFORM pg_temp.force(10, 'In-Progress');
  PERFORM pg_temp.no('AC4 STARTED', 'STARTED', 11, 10);
  -- NOT_UPCOMING: completed; no show; open but its time has passed
  PERFORM pg_temp.mk(12, 12);
  PERFORM pg_temp.force(12, 'Completed');
  PERFORM pg_temp.no('AC4 NOT_UPCOMING completed', 'NOT_UPCOMING', 12, 10);
  PERFORM pg_temp.force(12, 'No Show');
  PERFORM pg_temp.no('AC4 NOT_UPCOMING no show', 'NOT_UPCOMING', 12, 10);
  PERFORM pg_temp.force(12, 'Confirmed');
  PERFORM pg_temp.no('AC4 NOT_UPCOMING in the past', 'NOT_UPCOMING', 12, 10, (SELECT start_datetime + interval '1 second' FROM bookings WHERE id = pg_temp.b(12)));
  -- PAID, on any row of the visit, part-paid too
  PERFORM pg_temp.mk(13, 13, 13, '10:00'); PERFORM pg_temp.mk(14, 13, 13, '12:00');
  PERFORM pg_temp.force(14, 'Confirmed', 'paid');
  PERFORM pg_temp.no('AC4 PAID', 'PAID', 13, 10);
  PERFORM pg_temp.force(14, 'Confirmed', 'partial');
  PERFORM pg_temp.no('AC4 PAID partial', 'PAID', 13, 10);
  -- LOCKED
  PERFORM pg_temp.mk(15, 15);
  PERFORM pg_temp.force(15, 'Confirmed', 'unpaid', true);
  PERFORM pg_temp.no('AC4 LOCKED', 'LOCKED', 15, 10);
  -- TOO_LATE, and the deadline itself is allowed (default cut-off: 2 hours)
  PERFORM pg_temp.mk(16, 16);
  SELECT start_datetime - interval '2 hours' INTO dl FROM bookings WHERE id = pg_temp.b(16);
  PERFORM pg_temp.no('AC4 TOO_LATE one second after', 'TOO_LATE', 16, 16, dl + interval '1 second');
  PERFORM pg_temp.eq('AC4 TOO_LATE carries the deadline', to_jsonb(dl)::text, (pg_temp.cx(16, 16, at => dl + interval '1 second')->'cancel_deadline')::text);
  PERFORM pg_temp.eq('AC4 exactly at the deadline', 'true', pg_temp.cx(16, 16, at => dl)->>'success');
  -- IDEMPOTENCY_KEY_CONFLICT: that key already cancelled booking 16's visit
  PERFORM pg_temp.mk(17, 17);
  PERFORM pg_temp.no('AC10 IDEMPOTENCY_KEY_CONFLICT', 'IDEMPOTENCY_KEY_CONFLICT', 17, 16);
  PERFORM pg_temp.eq('AC10 same booking, another key still cancels', 'true', pg_temp.cx(17, 17)->>'success');
END $$;

-- ── AC10: a refusal stores nothing, so the same key works next with another email ──
DO $$ BEGIN
  PERFORM pg_temp.mk(18, 18, NULL, '10:00', 'bob@zz778.test');
  PERFORM pg_temp.eq('AC10 wrong email first', 'BOOKING_NOT_FOUND', pg_temp.cx(18, 18)->>'error_code');
  PERFORM pg_temp.eq('AC10 same key, the owner', 'true', pg_temp.cx(18, 18, ' Bob@ZZ778.test ')->>'success');
END $$;

-- ── AC3, AC5, AC6, AC8, AC9, AC11: a visit of three rows, one added by staff later (no owner), one with a combo line ──
DO $$
DECLARE r jsonb; r2 jsonb; n0 int; rows_ jsonb;
BEGIN
  PERFORM pg_temp.mk(20, 20, 20, '10:00');
  PERFORM pg_temp.mk(21, 20, 20, '11:00');
  PERFORM pg_temp.mk(22, 20, 20, '13:00', 'walkin@zz778.test', NULL);
  PERFORM pg_temp.eq('AC11 the staff-added row has no owner', NULL, (SELECT marketplace_owner_email FROM bookings WHERE id = pg_temp.b(22)));
  UPDATE bookings SET status = 'Confirmed' WHERE id = pg_temp.b(21);
  INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, room_id, display_order, date, start_time, commission_weight, base_share_amount)
    SELECT id, service_id, therapist_id, room_id, 1, date, start_time, 1, 1000 FROM bookings WHERE id = pg_temp.b(21);
  PERFORM pg_temp.eq('AC5 (the combo line holds the time before)', 'true', (SELECT booking_active::text FROM booking_combo_items WHERE booking_id = pg_temp.b(21)));
  BEGIN
    PERFORM pg_temp.mk(29, 20, NULL, '10:00', 'x@zz778.test', NULL);
    RAISE EXCEPTION 'FAIL AC5 fixture: the slot was not held before the cancel';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
  END;
  n0 := pg_temp.inbox()::int;

  -- asked with the number of the staff-added row: any service of the visit works
  r := pg_temp.cx(22, 20);
  SELECT jsonb_agg(jsonb_build_object('row_index', i - 1, 'booking_number', b.booking_number, 'service_id', b.service_id, 'service_name_snapshot', b.service_name_snapshot,
           'therapist_id', b.therapist_id, 'therapist_name_snapshot', b.therapist_name_snapshot, 'date', b.date, 'start_time', b.start_time, 'end_time', b.end_time, 'final_amount', b.final_amount) ORDER BY i)
    INTO rows_ FROM unnest(ARRAY[20, 21, 22]) WITH ORDINALITY x(n, i) JOIN bookings b ON b.id = pg_temp.b(x.n);
  PERFORM pg_temp.eq('AC8 the whole answer',
    jsonb_build_object('success', true, 'already_cancelled', false, 'visit_id', pg_temp.v(20),
      'booking_numbers', jsonb_build_array(pg_temp.num(20), pg_temp.num(21), pg_temp.num(22)), 'total', 3000.00, 'rows', rows_,
      'branch', '{"id": "77800000-0000-0000-0000-0000000000a1", "name": "ZZ778 A1", "phone": "015550778"}'::jsonb)::text, r::text);
  PERFORM pg_temp.eq('AC3/AC11 every row is cancelled', '3', (SELECT count(*)::text FROM bookings WHERE visit_id = pg_temp.v(20) AND status = 'Cancelled'));
  PERFORM pg_temp.eq('AC5 reason on every row', '3', (SELECT count(*)::text FROM bookings WHERE visit_id = pg_temp.v(20) AND cancellation_reason = 'Cancelled by customer on Zennly'));
  PERFORM pg_temp.eq('AC5 the combo line is released', 'false', (SELECT booking_active::text FROM booking_combo_items WHERE booking_id = pg_temp.b(21)));
  -- same person, same capacity-1 room, same times as each cancelled row
  PERFORM pg_temp.mk(23, 20, NULL, '10:00', 'x@zz778.test', NULL);
  PERFORM pg_temp.mk(24, 20, NULL, '11:00', 'x@zz778.test', NULL);
  PERFORM pg_temp.mk(25, 20, NULL, '13:00', 'x@zz778.test', NULL);
  INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, room_id, display_order, date, start_time, commission_weight, base_share_amount)
    SELECT id, service_id, therapist_id, room_id, 1, date, start_time, 1, 1000 FROM bookings WHERE id = pg_temp.b(24);

  -- AC6: once per visit, to the branch's active admin and manager, nobody else
  PERFORM pg_temp.eq('AC6 one item per recipient', (n0 + 2)::text, pg_temp.inbox());
  PERFORM pg_temp.eq('AC6 recipients', 'zz778-admin@example.test,zz778-mgr@example.test',
    (SELECT string_agg(u.email, ',' ORDER BY u.email) FROM notifications n JOIN users u ON u.id = n.user_id
      WHERE n.type = 'booking_cancelled_by_guest' AND n.booking_id IN (pg_temp.b(20), pg_temp.b(21), pg_temp.b(22))));
  PERFORM pg_temp.eq('AC6 it points at the first service, category bookings', '2',
    (SELECT count(*)::text FROM notifications WHERE type = 'booking_cancelled_by_guest' AND booking_id = pg_temp.b(20) AND category = 'bookings' AND branch_id = '77800000-0000-0000-0000-0000000000a1'));

  -- AC9: same key = the first answer verbatim, before the switch and the cut-off are looked at
  PERFORM pg_temp.switch(false);
  PERFORM pg_temp.eq('AC9 replay, switch off, long after', r::text, pg_temp.cx(20, 20, at => now() + interval '400 days')::text);
  -- ...but after the ownership check
  PERFORM pg_temp.eq('AC9 replay needs the owner', 'BOOKING_NOT_FOUND', pg_temp.cx(20, 20, 'mallory@zz778.test')->>'error_code');
  PERFORM pg_temp.switch(true);
  r2 := pg_temp.cx(21, 21);
  PERFORM pg_temp.eq('AC9 another key: already_cancelled', jsonb_set(r, '{already_cancelled}', 'true')::text, r2::text);
  PERFORM pg_temp.eq('AC9 another key: no new inbox item', (n0 + 2)::text, pg_temp.inbox());
  PERFORM pg_temp.eq('AC10 another key on a cancelled visit stored nothing', '0', (SELECT count(*)::text FROM marketplace_cancel_requests WHERE idempotency_key = pg_temp.k(21)));
  PERFORM pg_temp.eq('AC9 the rebooked slots are untouched', '3', (SELECT count(*)::text FROM bookings WHERE id IN (pg_temp.b(23), pg_temp.b(24), pg_temp.b(25)) AND status = 'Pending'));
END $$;

-- ── R1-R4: staff moved the booking; the customer still holds the old number ──
-- the real staff move, as the branch manager; returns the new row's id
CREATE FUNCTION pg_temp.rs(p uuid, d int, t time) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub": "77800000-0000-0000-0000-000000000102", "role": "authenticated"}', true);
  SET LOCAL ROLE authenticated;
  r := public.reschedule_booking(p, pg_temp.day(d), t, '77800000-0000-0000-0000-000000000001', NULL, 'zz778 move');
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN (r ->> 'id')::uuid;
END $$;
CREATE FUNCTION pg_temp.st(p uuid) RETURNS text LANGUAGE sql AS $$ SELECT status::text FROM bookings WHERE id = p $$;
DO $$
DECLARE r jsonb; a uuid; b2 uuid; n0 int;
BEGIN
  -- R1: moved once
  PERFORM pg_temp.mk(40, 40);
  a := pg_temp.rs(pg_temp.b(40), 41, '15:00');
  PERFORM pg_temp.eq('R1 the old row points at the new one', a::text, (SELECT moved_to_id::text FROM bookings WHERE id = pg_temp.b(40)));
  n0 := pg_temp.inbox()::int;
  r := pg_temp.cx(40, 40);
  PERFORM pg_temp.eq('R1 success', 'true', r->>'success');
  PERFORM pg_temp.eq('R1 already_cancelled', 'false', r->>'already_cancelled');
  PERFORM pg_temp.eq('R1 the new row is cancelled', 'Cancelled', pg_temp.st(a));
  PERFORM pg_temp.eq('R1 rows = the new row', (SELECT jsonb_build_array(booking_number)::text FROM bookings WHERE id = a), (r->'booking_numbers')::text);
  PERFORM pg_temp.eq('R1 one row, the new time', '1 15:00:00 ' || pg_temp.day(41), jsonb_array_length(r->'rows') || ' ' || (r->'rows'->0->>'start_time') || ' ' || (r->'rows'->0->>'date'));
  PERFORM pg_temp.eq('R1 total', '1000.00', r->>'total');
  PERFORM pg_temp.eq('R1 one inbox item per recipient, on the new row', (n0 + 2) || ' 2',
    pg_temp.inbox() || ' ' || (SELECT count(DISTINCT user_id) FROM notifications WHERE type = 'booking_cancelled_by_guest' AND booking_id = a));
  PERFORM pg_temp.eq('R1 same key replays', r::text, pg_temp.cx(40, 40)::text);
  RAISE WARNING 'R1 pass';

  -- R2: moved twice
  PERFORM pg_temp.mk(42, 42);
  a := pg_temp.rs(pg_temp.b(42), 43, '15:00');
  b2 := pg_temp.rs(a, 44, '16:00');
  r := pg_temp.cx(42, 42);
  PERFORM pg_temp.eq('R2 success, not already', 'true false', (r->>'success') || ' ' || (r->>'already_cancelled'));
  PERFORM pg_temp.eq('R2 the last row is cancelled', 'Cancelled', pg_temp.st(b2));
  PERFORM pg_temp.eq('R2 rows = the last row only', (SELECT jsonb_build_array(booking_number)::text FROM bookings WHERE id = b2), (r->'booking_numbers')::text);
  PERFORM pg_temp.eq('R2 another key, old number: the last row only', (SELECT jsonb_build_array(booking_number)::text FROM bookings WHERE id = b2), (pg_temp.cx(42, 43)->'booking_numbers')::text);
  RAISE WARNING 'R2 pass';

  -- R3: moved to an earlier day; one hour before the NEW time is too late (the old time would still allow it)
  PERFORM pg_temp.mk(46, 47);
  a := pg_temp.rs(pg_temp.b(46), 46, '15:00');
  PERFORM pg_temp.no('R3 TOO_LATE on the new time', 'TOO_LATE', 46, 46, (SELECT start_datetime - interval '1 hour' FROM bookings WHERE id = a));
  PERFORM pg_temp.eq('R3 nothing cancelled', 'Pending', pg_temp.st(a));
  UPDATE bookings SET status = 'Cancelled', cancellation_reason = 'staff' WHERE id = a;
  r := pg_temp.cx(46, 46);
  PERFORM pg_temp.eq('R3 moved, then staff cancelled: already_cancelled', 'true true', (r->>'success') || ' ' || (r->>'already_cancelled'));
  PERFORM pg_temp.eq('R3 rows = the new row only', (SELECT jsonb_build_array(booking_number)::text FROM bookings WHERE id = a), (r->'booking_numbers')::text);
  RAISE WARNING 'R3 pass';

  -- R4: a visit with one service moved, everything cancelled, then another key
  PERFORM pg_temp.mk(48, 48, 48, '10:00'); PERFORM pg_temp.mk(49, 48, 48, '12:00');
  a := pg_temp.rs(pg_temp.b(49), 48, '17:00');
  r := pg_temp.cx(48, 48);
  PERFORM pg_temp.eq('R4 first cancel: two services', '2 2000.00', jsonb_array_length(r->'rows') || ' ' || (r->>'total'));
  r := pg_temp.cx(48, 49);
  PERFORM pg_temp.eq('R4 new key: already_cancelled', 'true', r->>'already_cancelled');
  PERFORM pg_temp.eq('R4 new key: the moved service once', (SELECT jsonb_agg(booking_number ORDER BY start_time)::text FROM bookings WHERE id IN (pg_temp.b(48), a)), (r->'booking_numbers')::text);
  PERFORM pg_temp.eq('R4 new key: total counts it once', '2 2000.00', jsonb_array_length(r->'rows') || ' ' || (r->>'total'));
  RAISE WARNING 'R4 pass';
END $$;

-- ── moved_to_id is not the client's to write ──
DO $$
BEGIN
  PERFORM pg_temp.mk(50, 50);
  PERFORM set_config('request.jwt.claims', '{"sub": "77800000-0000-0000-0000-000000000102", "role": "authenticated"}', true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE bookings SET moved_to_id = gen_random_uuid() WHERE id = pg_temp.b(50);
    RAISE EXCEPTION 'FAIL a signed-in user set moved_to_id';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'COLUMN_NOT_ALLOWED:%' THEN RAISE; END IF;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
END $$;

-- ── S1-S5: expected_starts, the starts the customer was looking at ──
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('77800000-0000-0000-0000-000000000002', '77800000-0000-0000-0000-0000000000a1', 'Bina', 'Female', '77800000-0000-0000-0000-00000000000a', true, true, true);
CREATE FUNCTION pg_temp.at_(d int, t text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.day(d)::text || 'T' || t $$;
DO $$
DECLARE r jsonb; a uuid;
BEGIN
  -- S1
  PERFORM pg_temp.mk(60, 60);
  a := pg_temp.rs(pg_temp.b(60), 61, '15:00');
  PERFORM pg_temp.no('S1 moved, old time seen', 'BOOKING_CHANGED', 60, 60, seen => ARRAY[pg_temp.at_(60, '10:00')]);
  PERFORM pg_temp.eq('S1 message', 'The studio changed this booking, so it was not cancelled.', pg_temp.cx(60, 60, seen => ARRAY[pg_temp.at_(60, '10:00')])->>'message');
  PERFORM pg_temp.eq('S1 the new row is still live', 'Pending', pg_temp.st(a));
  PERFORM pg_temp.eq('S1 no key stored', '0', (SELECT count(*)::text FROM marketplace_cancel_requests WHERE idempotency_key = pg_temp.k(60)));
  PERFORM pg_temp.eq('S1 same key, new time seen', 'true', pg_temp.cx(60, 60, seen => ARRAY[pg_temp.at_(61, '15:00')])->>'success');
  PERFORM pg_temp.eq('S1 the new row is cancelled', 'Cancelled', pg_temp.st(a));
  RAISE WARNING 'S1 pass';

  -- S2: same start, another person
  PERFORM pg_temp.mk(62, 62);
  PERFORM set_config('request.jwt.claims', '{"sub": "77800000-0000-0000-0000-000000000102", "role": "authenticated"}', true);
  SET LOCAL ROLE authenticated;
  a := (public.reschedule_booking(pg_temp.b(62), pg_temp.day(62), '10:00', '77800000-0000-0000-0000-000000000002', NULL, 'zz778 other person')->>'id')::uuid;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM pg_temp.eq('S2 same start still cancels', 'true', pg_temp.cx(62, 62, seen => ARRAY[pg_temp.at_(62, '10:00')])->>'success');
  PERFORM pg_temp.eq('S2 the new row is cancelled', 'Cancelled', pg_temp.st(a));
  RAISE WARNING 'S2 pass';

  -- S3
  PERFORM pg_temp.mk(63, 63);
  a := pg_temp.rs(pg_temp.b(63), 64, '15:00');
  PERFORM pg_temp.eq('S3 no expected_start', 'true', pg_temp.cx(63, 63)->>'success');
  PERFORM pg_temp.eq('S3 the new row is cancelled', 'Cancelled', pg_temp.st(a));
  RAISE WARNING 'S3 pass';

  -- S4: where it sits among the other answers
  PERFORM pg_temp.mk(65, 65);
  PERFORM pg_temp.eq('S4 other email first', 'BOOKING_NOT_FOUND', pg_temp.cx(65, 65, 'mallory@zz778.test', seen => ARRAY[pg_temp.at_(65, '09:00')])->>'error_code');
  PERFORM pg_temp.switch(false);
  PERFORM pg_temp.no('S4 before the switch', 'BOOKING_CHANGED', 65, 65, seen => ARRAY[pg_temp.at_(65, '09:00')]);
  PERFORM pg_temp.no('S4 (right time, switch off)', 'SELF_SERVICE_OFF', 65, 65, seen => ARRAY[pg_temp.at_(65, '10:00')]);
  PERFORM pg_temp.switch(true);
  PERFORM pg_temp.no('S4 before TOO_LATE', 'BOOKING_CHANGED', 65, 65, at => now() + interval '400 days', seen => ARRAY[pg_temp.at_(65, '09:00')]);
  r := pg_temp.cx(65, 65, seen => ARRAY[pg_temp.at_(65, '10:00')]);
  PERFORM pg_temp.eq('S4 right time cancels', 'true', r->>'success');
  PERFORM pg_temp.eq('S4 replay of a stored key', r::text, pg_temp.cx(65, 65, seen => ARRAY[pg_temp.at_(65, '09:00')])::text);
  PERFORM pg_temp.eq('S4 all cancelled', 'true', pg_temp.cx(65, 66, seen => ARRAY[pg_temp.at_(65, '09:00')])->>'already_cancelled');
  PERFORM pg_temp.mk(67, 67);
  PERFORM pg_temp.no('S4 key conflict first', 'IDEMPOTENCY_KEY_CONFLICT', 67, 65, seen => ARRAY[pg_temp.at_(67, '09:00')]);
  RAISE WARNING 'S4 pass';

  -- S5: staff cancelled the first service of a visit
  PERFORM pg_temp.mk(68, 68, 68, '10:00'); PERFORM pg_temp.mk(69, 68, 68, '12:00');
  UPDATE bookings SET status = 'Cancelled', cancellation_reason = 'staff' WHERE id = pg_temp.b(68);
  PERFORM pg_temp.no('S5 first service gone', 'BOOKING_CHANGED', 69, 68, seen => ARRAY[pg_temp.at_(68, '10:00')]);
  PERFORM pg_temp.eq('S5 the other service is still live', 'Pending', pg_temp.st(pg_temp.b(69)));
  PERFORM pg_temp.eq('S5 with what is left', 'true', pg_temp.cx(69, 68, seen => ARRAY[pg_temp.at_(68, '12:00')])->>'success');
  RAISE WARNING 'S5 pass';
END $$;

-- ── S7: the lookup lists a moved booking once ──
CREATE FUNCTION pg_temp.listed(email text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(x->>'booking_number', ',' ORDER BY x->>'booking_number') FROM jsonb_array_elements(public.marketplace_lookup_customer('zz778-a', 'email', email)->'bookings') x $$;
DO $$
DECLARE a uuid; b2 uuid;
BEGIN
  PERFORM pg_temp.mk(70, 70, NULL, '10:00', 'carol@zz778.test');
  PERFORM pg_temp.eq('S7 before the move', pg_temp.num(70), pg_temp.listed('carol@zz778.test'));
  a := pg_temp.rs(pg_temp.b(70), 71, '15:00');
  PERFORM pg_temp.eq('S7 moved once', (SELECT booking_number FROM bookings WHERE id = a), pg_temp.listed('carol@zz778.test'));
  b2 := pg_temp.rs(a, 72, '16:00');
  PERFORM pg_temp.eq('S7 moved twice', (SELECT booking_number FROM bookings WHERE id = b2), pg_temp.listed('carol@zz778.test'));
  PERFORM pg_temp.mk(73, 73, NULL, '10:00', 'dave@zz778.test');
  a := pg_temp.rs(pg_temp.b(73), 74, '15:00');
  DELETE FROM bookings WHERE id = a;
  PERFORM pg_temp.eq('S7 (the link now points at nothing)', a::text || ' 0', (SELECT moved_to_id::text FROM bookings WHERE id = pg_temp.b(73)) || ' ' || (SELECT count(*) FROM bookings WHERE id = a));
  PERFORM pg_temp.eq('S7 replacement deleted: the old row is listed', pg_temp.num(73), pg_temp.listed('dave@zz778.test'));
  RAISE WARNING 'S7 pass';
END $$;

-- ── T1-T5: every service's start is compared, not just the first ──
DO $$
DECLARE r jsonb; a uuid; seen text[];
BEGIN
  -- T1: service 2 of 3 moved to another day while the cancel screen is open
  PERFORM pg_temp.mk(80, 80, 80, '10:00'); PERFORM pg_temp.mk(81, 80, 80, '12:00'); PERFORM pg_temp.mk(82, 80, 80, '14:00');
  seen := ARRAY[pg_temp.at_(80, '10:00'), pg_temp.at_(80, '12:00'), pg_temp.at_(80, '14:00')];
  a := pg_temp.rs(pg_temp.b(81), 81, '12:00');
  PERFORM pg_temp.no('T1 service 2 moved', 'BOOKING_CHANGED', 80, 80, seen => seen);
  PERFORM pg_temp.eq('T1 all three still live', '3', (SELECT count(*)::text FROM bookings WHERE visit_id = pg_temp.v(80) AND status = 'Pending'));
  PERFORM pg_temp.eq('T1 no key stored', '0', (SELECT count(*)::text FROM marketplace_cancel_requests WHERE idempotency_key = pg_temp.k(80)));
  RAISE WARNING 'T1 pass';

  -- T2: a 4th service added
  PERFORM pg_temp.mk(83, 83, 83, '10:00'); PERFORM pg_temp.mk(84, 83, 83, '12:00'); PERFORM pg_temp.mk(85, 83, 83, '14:00');
  seen := ARRAY[pg_temp.at_(83, '10:00'), pg_temp.at_(83, '12:00'), pg_temp.at_(83, '14:00')];
  PERFORM pg_temp.mk(86, 83, 83, '16:00', 'walkin@zz778.test', NULL);
  PERFORM pg_temp.no('T2 4th service added', 'BOOKING_CHANGED', 83, 83, seen => seen);
  RAISE WARNING 'T2 pass';

  -- T3: staff cancelled one of them
  UPDATE bookings SET status = 'Cancelled', cancellation_reason = 'staff' WHERE id = pg_temp.b(86);
  UPDATE bookings SET status = 'Cancelled', cancellation_reason = 'staff' WHERE id = pg_temp.b(84);
  PERFORM pg_temp.no('T3 one service cancelled by staff', 'BOOKING_CHANGED', 83, 83, seen => seen);
  r := pg_temp.cx(83, 83, seen => ARRAY[pg_temp.at_(83, '10:00'), pg_temp.at_(83, '14:00')]);
  PERFORM pg_temp.eq('T3 with the remaining starts', 'true 2', (r->>'success') || ' ' || jsonb_array_length(r->'rows'));
  RAISE WARNING 'T3 pass';

  -- T5: the stored answer, whatever is sent with the key now
  PERFORM pg_temp.eq('T5 replay, other starts', r::text, pg_temp.cx(83, 83, seen => ARRAY[pg_temp.at_(83, '09:00')])::text);
  RAISE WARNING 'T5 pass';

  -- T4: any order; two services at the same start are two entries
  PERFORM pg_temp.mk(87, 87, 87, '12:00'); PERFORM pg_temp.mk(88, 87, 87, '10:00');
  PERFORM pg_temp.eq('T4 any order', 'true', pg_temp.cx(87, 87, seen => ARRAY[pg_temp.at_(87, '12:00'), pg_temp.at_(87, '10:00')])->>'success');
  PERFORM pg_temp.mk(89, 89, 89, '10:00'); PERFORM pg_temp.mk(90, 89, 89, '12:00');
  -- two people at once needs two staff and two rooms; the state is what matters here
  ALTER TABLE bookings DISABLE TRIGGER USER;
  UPDATE bookings SET start_time = '10:00', therapist_id = NULL, room_id = (SELECT id FROM rooms WHERE branch_id = '77800000-0000-0000-0000-0000000000b1'),
                      start_datetime = (date + time '10:00') AT TIME ZONE 'Asia/Kathmandu', end_datetime = (date + time '11:00') AT TIME ZONE 'Asia/Kathmandu', end_time = '11:00'
   WHERE id = pg_temp.b(90);
  ALTER TABLE bookings ENABLE TRIGGER USER;
  PERFORM pg_temp.no('T4 same start twice, one entry', 'BOOKING_CHANGED', 89, 89, seen => ARRAY[pg_temp.at_(89, '10:00')]);
  PERFORM pg_temp.eq('T4 same start twice, both entries', 'true', pg_temp.cx(89, 89, seen => ARRAY[pg_temp.at_(89, '10:00'), pg_temp.at_(89, '10:00')])->>'success');
  RAISE WARNING 'T4 pass';
END $$;

-- ── T6-T7: the owner sees what staff added to their visit ──
INSERT INTO customers (id, org_id, branch_id, full_name, phone, email) VALUES
  ('77800000-0000-0000-0000-0000000c0001', '77800000-0000-0000-0000-00000000000a', '77800000-0000-0000-0000-0000000000a1', 'ZZ Husband', '9800077891', 'husband@zz778.test'),
  ('77800000-0000-0000-0000-0000000c0002', '77800000-0000-0000-0000-00000000000a', '77800000-0000-0000-0000-0000000000a1', 'ZZ Fay', '9800077892', 'fay@zz778.test');
DO $$
DECLARE l jsonb; seen text[];
BEGIN
  -- T6: erin's booking sits on a customer record with another email; staff added a service to the visit
  PERFORM pg_temp.mk(91, 91, 91, '10:00', 'erin@zz778.test');
  PERFORM pg_temp.mk(92, 91, 91, '12:00', 'walkin@zz778.test', NULL);
  UPDATE bookings SET customer_id = '77800000-0000-0000-0000-0000000c0001', special_requests = 'note ' || right(id::text, 2), customer_gender = 'Female' WHERE visit_id = pg_temp.v(91);
  l := public.marketplace_lookup_customer('zz778-a', 'email', 'erin@zz778.test')->'bookings';
  PERFORM pg_temp.eq('T6 both rows', (SELECT string_agg(booking_number, ',' ORDER BY booking_number) FROM bookings WHERE visit_id = pg_temp.v(91)),
    (SELECT string_agg(x->>'booking_number', ',' ORDER BY x->>'booking_number') FROM jsonb_array_elements(l) x));
  PERFORM pg_temp.eq('T6 her own row keeps notes and gender', 'note 91 Female',
    (SELECT (x->>'special_requests') || ' ' || (x->>'customer_gender') FROM jsonb_array_elements(l) x WHERE x->>'booking_number' = pg_temp.num(91)));
  PERFORM pg_temp.eq('T6 the staff-added row has neither', 'null null',
    (SELECT (x->'special_requests')::text || ' ' || (x->'customer_gender')::text FROM jsonb_array_elements(l) x WHERE x->>'booking_number' = pg_temp.num(92)));
  SELECT array_agg((x->>'date') || 'T' || left(x->>'start_time', 5)) INTO seen FROM jsonb_array_elements(l) x WHERE x->>'status' <> 'Cancelled';
  PERFORM pg_temp.eq('T6 the lookup''s starts cancel it', 'true', pg_temp.cx(91, 91, 'erin@zz778.test', seen => seen)->>'success');
  -- the same kind of row on fay's OWN customer record comes through the old path, whole
  PERFORM pg_temp.mk(93, 93, 93, '10:00', 'fay@zz778.test');
  PERFORM pg_temp.mk(94, 93, 93, '12:00', 'walkin@zz778.test', NULL);
  UPDATE bookings SET customer_id = '77800000-0000-0000-0000-0000000c0002', special_requests = 'fay note' WHERE visit_id = pg_temp.v(93);
  l := public.marketplace_lookup_customer('zz778-a', 'email', 'fay@zz778.test')->'bookings';
  PERFORM pg_temp.eq('T6 own customer record: both rows, once each, notes kept', '2 2',
    jsonb_array_length(l) || ' ' || (SELECT count(*) FROM jsonb_array_elements(l) x WHERE x->>'special_requests' = 'fay note'));
  RAISE WARNING 'T6 pass';

  -- T7: a visit with a second owner
  PERFORM pg_temp.mk(95, 95, 95, '10:00', 'gina@zz778.test');
  PERFORM pg_temp.mk(96, 95, 95, '12:00', 'hari@zz778.test');
  PERFORM pg_temp.mk(97, 95, 95, '14:00', 'walkin@zz778.test', NULL);
  UPDATE bookings SET customer_id = '77800000-0000-0000-0000-0000000c0001' WHERE visit_id = pg_temp.v(95);
  PERFORM pg_temp.eq('T7 gina gets her row only', pg_temp.num(95), pg_temp.listed('gina@zz778.test'));
  PERFORM pg_temp.eq('T7 hari gets theirs only', pg_temp.num(96), pg_temp.listed('hari@zz778.test'));
  PERFORM pg_temp.eq('T7 an unrelated email gets nothing', NULL, pg_temp.listed('nobody@zz778.test'));
  RAISE WARNING 'T7 pass';
END $$;

-- ── AC6: a failing notification does not fail the cancel ──
CREATE FUNCTION public.zz778_boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'zz778 inbox is broken'; END $$;
CREATE TRIGGER zz778_boom BEFORE INSERT ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.zz778_boom();
SET LOCAL client_min_messages = error;
DO $$ BEGIN
  PERFORM pg_temp.mk(30, 30);
  PERFORM pg_temp.eq('AC6 broken inbox: cancel succeeds', 'true', pg_temp.cx(30, 30)->>'success');
  PERFORM pg_temp.eq('AC6 broken inbox: the row is cancelled', 'Cancelled', (SELECT status::text FROM bookings WHERE id = pg_temp.b(30)));
END $$;
DROP TRIGGER zz778_boom ON public.notifications;

-- ── AC12: a studio that stopped taking marketplace bookings ──
DO $$ BEGIN
  PERFORM pg_temp.mk(31, 31);
  UPDATE organizations SET marketplace_booking_enabled = false WHERE slug = 'zz778-a';
  PERFORM pg_temp.eq('AC12 marketplace_booking_enabled off', 'true', pg_temp.cx(31, 31)->>'success');
END $$;

-- ── AC1: the real caller's role, without the test-only p_now ──
SELECT pg_temp.mk(32, 32);
SELECT set_config('zz778.num', pg_temp.num(32), true);
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);   -- as PostgREST runs the edge function's call: no sub, no signed-in user
SET LOCAL ROLE service_role;
SELECT set_config('zz778.res', public.marketplace_cancel_booking('zz778-a', current_setting('zz778.num'), 'alice@zz778.test', '77800000-0000-0000-0000-0000000d0032')::text, true);
RESET ROLE;
SELECT pg_temp.eq('AC1 service_role cancels', 'true', current_setting('zz778.res')::jsonb->>'success');
SELECT pg_temp.eq('AC1 the key is stored, past the view-only guard', '1', (SELECT count(*)::text FROM marketplace_cancel_requests WHERE idempotency_key = '77800000-0000-0000-0000-0000000d0032'));
SELECT pg_temp.eq('AC1 visit_id null for a single booking', 'null', (current_setting('zz778.res')::jsonb->'visit_id')::text);

\echo 'znly-778: all passed'
ROLLBACK;
