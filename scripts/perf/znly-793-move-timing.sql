-- ZNLY-793 AC11: speed of the customer move on a largest-tenant-sized day table (22,400 bookings in one branch). Scratch database only, ends in ROLLBACK.
-- Run after migrations 521, 524 and 525:  psql -v ON_ERROR_STOP=1 -f scripts/perf/znly-793-move-timing.sql   (it starts with the same fixtures and helpers as supabase/tests/znly-793.sql)
-- ZNLY-793 (migration 525): customer reschedule 2/3, the MOVE: _reschedule_booking_impl + marketplace_reschedule_booking. Spec: temp_ss/SPEC-customer-reschedule-slices-2-3.md.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
-- Needs 524 (the check and the requests table) and 521 (the free-time readers, for the AC5 property test).
-- Two-session cases (two keys at once, a desk insert racing a move) need committed data: supabase/tests/znly-793-concurrent.sh.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ793 test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone) VALUES
  ('79300000-0000-0000-0000-00000000000a', 'ZZ793 A', 'ZZ793A', 'zz793-a', '{"customer_reschedule_enabled": true, "customer_reschedule_cutoff_hours": 2}', true, false),
  ('79300000-0000-0000-0000-00000000000b', 'ZZ793 B', 'ZZ793B', 'zz793-b', '{"customer_reschedule_enabled": true}', true, false);
INSERT INTO branches (id, name, org_id, is_active, phone, open_time, close_time, online_booking_capacity, advance_booking_days) VALUES
  ('79300000-0000-0000-0000-0000000000a1', 'ZZ793 A1', '79300000-0000-0000-0000-00000000000a', true, '015550793', '06:00', '23:00', 2, 200),
  ('79300000-0000-0000-0000-0000000000a2', 'ZZ793 A2', '79300000-0000-0000-0000-00000000000a', true, '015550794', '06:00', '23:00', NULL, 90),
  ('79300000-0000-0000-0000-0000000000b1', 'ZZ793 B1', '79300000-0000-0000-0000-00000000000b', true, NULL, '06:00', '23:00', NULL, 90);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('79300000-0000-0000-0000-0000000e00a1', '79300000-0000-0000-0000-0000000000a1', 'ZZ793 Room A', 20, true),
  ('79300000-0000-0000-0000-0000000e00a2', '79300000-0000-0000-0000-0000000000a1', 'ZZ793 Room A2', 20, true),
  ('79300000-0000-0000-0000-0000000e00b1', '79300000-0000-0000-0000-0000000000b1', 'ZZ793 Room B', 20, true);
INSERT INTO price_tiers (id, org_id, name) VALUES
  ('79300000-0000-0000-0000-0000000a0001', '79300000-0000-0000-0000-00000000000a', 'ZZ793 Senior'),
  ('79300000-0000-0000-0000-0000000a0002', '79300000-0000-0000-0000-00000000000a', 'ZZ793 Junior');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, is_couple, price_type) VALUES
  ('79300000-0000-0000-0000-0000000f00a1', 'ZZ793 Cut', 60, 1000, '79300000-0000-0000-0000-00000000000a', false, 'fixed'),
  ('79300000-0000-0000-0000-0000000f00a2', 'ZZ793 Couple', 60, 2000, '79300000-0000-0000-0000-00000000000a', true, 'fixed'),
  ('79300000-0000-0000-0000-0000000f00a3', 'ZZ793 Tiered', 60, 1000, '79300000-0000-0000-0000-00000000000a', false, 'tiered'),
  ('79300000-0000-0000-0000-0000000f00b1', 'ZZ793 Cut B', 60, 1000, '79300000-0000-0000-0000-00000000000b', false, 'fixed');
INSERT INTO service_tier_prices (service_id, price_tier_id, price_npr) VALUES
  ('79300000-0000-0000-0000-0000000f00a3', '79300000-0000-0000-0000-0000000a0001', 1500),
  ('79300000-0000-0000-0000-0000000f00a3', '79300000-0000-0000-0000-0000000a0002', 800);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online, price_tier_id) VALUES
  ('79300000-0000-0000-0000-000000000001', '79300000-0000-0000-0000-0000000000a1', 'Asha',   'Female', '79300000-0000-0000-0000-00000000000a', true, true, true, '79300000-0000-0000-0000-0000000a0001'),
  ('79300000-0000-0000-0000-000000000002', '79300000-0000-0000-0000-0000000000a1', 'Bina',   'Female', '79300000-0000-0000-0000-00000000000a', true, true, true, '79300000-0000-0000-0000-0000000a0002'),
  ('79300000-0000-0000-0000-000000000003', '79300000-0000-0000-0000-0000000000a1', 'Chitra', 'Female', '79300000-0000-0000-0000-00000000000a', true, true, true, NULL),
  ('79300000-0000-0000-0000-000000000004', '79300000-0000-0000-0000-0000000000a1', 'Dev',    'Male',   '79300000-0000-0000-0000-00000000000a', true, true, false, NULL),
  ('79300000-0000-0000-0000-000000000005', '79300000-0000-0000-0000-0000000000a1', 'Esha',   'Female', '79300000-0000-0000-0000-00000000000a', false, true, true, NULL);
INSERT INTO auth.users (id, email) VALUES
  ('79300000-0000-0000-0000-000000000101', 'zz793-admin@example.test'), ('79300000-0000-0000-0000-000000000102', 'zz793-mgr@example.test'),
  ('79300000-0000-0000-0000-000000000103', 'zz793-staff@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES
  ('79300000-0000-0000-0000-000000000101', 'zz793-admin@example.test', 'ZZ Admin', 'admin', '79300000-0000-0000-0000-0000000000a1', '79300000-0000-0000-0000-00000000000a', 'email', 'all', true),
  ('79300000-0000-0000-0000-000000000102', 'zz793-mgr@example.test', 'ZZ Manager', 'manager', '79300000-0000-0000-0000-0000000000a1', '79300000-0000-0000-0000-00000000000a', 'email', 'all', true),
  ('79300000-0000-0000-0000-000000000103', 'zz793-staff@example.test', 'ZZ Staff', 'staff', '79300000-0000-0000-0000-0000000000a1', '79300000-0000-0000-0000-00000000000a', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('79300000-0000-0000-0000-000000000102', '79300000-0000-0000-0000-0000000000a1');

CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3 + n $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79300000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.v(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79300000-0000-0000-0000-0000000a' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.k(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79300000-0000-0000-0000-0000000d' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.th(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT CASE WHEN n > 0 THEN ('79300000-0000-0000-0000-00000000000' || n)::uuid END $$;   -- 1 Asha, 2 Bina, 3 Chitra, 4 Dev (not online), 5 Esha (inactive), 0 = none
CREATE FUNCTION pg_temp.th_n(t uuid) RETURNS text LANGUAGE sql AS $$ SELECT right(t::text, 1) $$;
CREATE FUNCTION pg_temp.num(n int) RETURNS text LANGUAGE sql AS $$ SELECT booking_number FROM bookings WHERE id = pg_temp.b(n) $$;
CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;
-- booking n on day(d) at t, visit v(vis) (NULL = no visit_id), by therapist th (0 = Any), in status st. src NULL = a desk booking (made by the manager); else a customer's (created_by NULL, like the online flow).
CREATE FUNCTION pg_temp.mk(n int, d int, vis int DEFAULT NULL, t time DEFAULT '10:00', email text DEFAULT 'alice@zz793.test', src text DEFAULT 'marketplace', svc int DEFAULT 1,
                           th int DEFAULT 1, st text DEFAULT 'Pending', disc numeric DEFAULT 0) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time, status,
                        base_amount, discount_amount, created_by, booking_source, visit_id)
  VALUES (pg_temp.b(n), '79300000-0000-0000-0000-0000000000a1', '79300000-0000-0000-0000-0000000e00a1', ('79300000-0000-0000-0000-0000000f00a' || svc)::uuid,
          pg_temp.th(th), 'ZZ793 guest', email, '98000793' || lpad(n::text, 2, '0'), pg_temp.day(d), t, st::booking_status,
          CASE WHEN svc = 3 THEN public.service_price_for_therapist('79300000-0000-0000-0000-0000000f00a3', pg_temp.th(th)) WHEN svc = 2 THEN 2000 ELSE 1000 END, disc,
          CASE WHEN src IS NULL THEN '79300000-0000-0000-0000-000000000102'::uuid END, src, CASE WHEN vis IS NOT NULL THEN pg_temp.v(vis) END);
END $$;
-- put a row into a state a test needs, without the business triggers
CREATE FUNCTION pg_temp.force(n int, st text, pay text DEFAULT 'unpaid', locked boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  ALTER TABLE bookings DISABLE TRIGGER USER;
  UPDATE bookings SET status = st::booking_status, payment_status = pay, is_locked = locked WHERE id = pg_temp.b(n);
  ALTER TABLE bookings ENABLE TRIGGER USER;
END $$;
-- the row that stands for booking n now (follow moved_to_id to its end)
CREATE FUNCTION pg_temp.cur(n int) RETURNS bookings LANGUAGE sql AS $$
  WITH RECURSIVE c (id, d) AS (SELECT pg_temp.b(n), 0 UNION ALL SELECT x.moved_to_id, c.d + 1 FROM c JOIN bookings x ON x.id = c.id WHERE x.moved_to_id IS NOT NULL)
  SELECT b.* FROM c JOIN bookings b ON b.id = c.id ORDER BY c.d DESC LIMIT 1 $$;
-- what the customer would pay for the open rows of booking n's visit now
CREATE FUNCTION pg_temp.price(n int) RETURNS numeric LANGUAGE sql AS $$
  SELECT sum(b.final_amount) FROM bookings b, (SELECT (pg_temp.cur(n)).id AS id, (pg_temp.cur(n)).visit_id AS visit_id) c
   WHERE (b.id = c.id OR (c.visit_id IS NOT NULL AND b.visit_id = c.visit_id)) AND b.status IN ('Pending', 'Confirmed') $$;
-- the move. prof: 0 = none sent, else therapist n. d/t: the new day and start. price NULL = what the visit costs now. at = "now" (NULL = the real clock).
CREATE FUNCTION pg_temp.mv(n int, d int, t time, prof int DEFAULT 0, key int DEFAULT 1, price numeric DEFAULT NULL, starts text[] DEFAULT NULL,
                           email text DEFAULT 'alice@zz793.test', at timestamptz DEFAULT NULL, num text DEFAULT NULL, slug text DEFAULT 'zz793-a') RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.marketplace_reschedule_booking(slug, COALESCE(num, pg_temp.num(n)), email, pg_temp.k(key), pg_temp.day(d), t, pg_temp.th(prof),
                                               COALESCE(price, pg_temp.price(n)), starts, at) $$;
-- everything a refused move must leave alone: bookings (ids, state, time, person, links), the requests, the inbox, money
CREATE FUNCTION pg_temp.snap() RETURNS text LANGUAGE sql AS $$
  SELECT md5(COALESCE((SELECT string_agg(concat_ws('|', b.id, b.status, b.date, b.start_time, b.therapist_id, b.moved_to_id, b.payment_status, b.final_amount, b.visit_id), ',' ORDER BY b.id)
                         FROM bookings b WHERE b.branch_id IN ('79300000-0000-0000-0000-0000000000a1', '79300000-0000-0000-0000-0000000000b1')), ''))
    || '/' || (SELECT count(*) FROM marketplace_reschedule_requests) || '/' || (SELECT count(*) FROM notifications) || '/' || (SELECT count(*) FROM payments)
    || '/' || (SELECT count(*) FROM payment_refunds) || '/' || (SELECT count(*) FROM booking_therapists) || '/' || (SELECT count(*) FROM booking_combo_items) $$;
-- a refused move: the code is the one asked for, and nothing at all changed
CREATE FUNCTION pg_temp.refused(label text, code text, r jsonb, before_ text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.eq(label || ': success false', 'false', r->>'success');
  PERFORM pg_temp.eq(label || ': code', code, r->>'error_code');
  PERFORM pg_temp.eq(label || ': a message is given', 'true', (COALESCE(r->>'message', '') <> '')::text);
  PERFORM pg_temp.eq(label || ': nothing written', before_, pg_temp.snap());
  RETURN r;
END $$;
CREATE FUNCTION pg_temp.as_user(u int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', ('79300000-0000-0000-0000-000000000' || u)::text, 'role', 'authenticated')::text, true);
END $$;
CREATE FUNCTION pg_temp.switch(on_ boolean, hours int DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  UPDATE organizations SET settings = jsonb_strip_nulls(jsonb_build_object('customer_reschedule_enabled', on_, 'customer_reschedule_cutoff_hours', hours)) WHERE slug = 'zz793-a' $$;
CREATE FUNCTION pg_temp.starts(n int) RETURNS text[] LANGUAGE sql AS $$   -- 'YYYY-MM-DDTHH:MM' of every open row of booking n's visit (what the marketplace sends back)
  SELECT array_agg(to_char(b.date + b.start_time, 'YYYY-MM-DD"T"HH24:MI')) FROM bookings b, (SELECT (pg_temp.cur(n)).id AS id, (pg_temp.cur(n)).visit_id AS visit_id) c
   WHERE (b.id = c.id OR (c.visit_id IS NOT NULL AND b.visit_id = c.visit_id)) AND b.status IN ('Pending', 'Confirmed') $$;

-- ===== AC11: speed on a largest-tenant-sized day table (rolled back) =====
\timing on
-- 22,400 bookings for the branch over 400 days, 8 named people + ~15% unassigned online rows; triggers off for the bulk load only (times and numbers set by hand)
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online)
SELECT ('79300000-0000-0000-0000-0000000c' || lpad(g::text, 4, '0'))::uuid, '79300000-0000-0000-0000-0000000000a1', 'Perf ' || g, 'Female', '79300000-0000-0000-0000-00000000000a', true, true, true FROM generate_series(1, 8) g;
ALTER TABLE bookings DISABLE TRIGGER USER;
INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, discount_amount, final_amount, created_by, booking_source, booking_number, service_name_snapshot, service_duration_snapshot, service_price_snapshot)
SELECT gen_random_uuid(), '79300000-0000-0000-0000-0000000000a1', '79300000-0000-0000-0000-0000000e00a1', '79300000-0000-0000-0000-0000000f00a1',
       CASE WHEN g % 7 = 0 THEN NULL ELSE ('79300000-0000-0000-0000-0000000c' || lpad((1 + (g / 2800) % 8)::text, 4, '0'))::uuid END,
       'Perf ' || g, 'perf' || (g % 3000) || '@zz793.test', '9700' || lpad(g::text, 6, '0'),
       (now() AT TIME ZONE 'Asia/Kathmandu')::date - 100 + (g % 400), (time '07:00' + (g % 14) * interval '1 hour')::time, (time '08:00' + (g % 14) * interval '1 hour')::time,
       (((now() AT TIME ZONE 'Asia/Kathmandu')::date - 100 + (g % 400)) + (time '07:00' + (g % 14) * interval '1 hour')) AT TIME ZONE 'Asia/Kathmandu',
       (((now() AT TIME ZONE 'Asia/Kathmandu')::date - 100 + (g % 400)) + (time '08:00' + (g % 14) * interval '1 hour')) AT TIME ZONE 'Asia/Kathmandu',
       CASE WHEN g % 400 < 100 THEN 'Completed' ELSE 'Confirmed' END::booking_status, 1000, 0, 1000, CASE WHEN g % 5 = 0 THEN '79300000-0000-0000-0000-000000000102'::uuid END, CASE WHEN g % 5 = 0 THEN NULL ELSE 'marketplace' END,
       'PERF-' || g, 'ZZ793 Cut', 60, 1000
FROM generate_series(1, 22400) g;
ALTER TABLE bookings ENABLE TRIGGER USER;
ANALYZE bookings;
SELECT count(*) AS bookings_in_branch FROM bookings WHERE branch_id = '79300000-0000-0000-0000-0000000000a1';
-- the customer's bookings (real triggers): a named-person one, an Any one, a three-service visit, all 20 days ahead where the day is busy
SELECT pg_temp.mk(1, 20, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
SELECT pg_temp.mk(2, 22, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 0, 'Confirmed');
SELECT pg_temp.mk(3, 24, 3, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed'), pg_temp.mk(4, 24, 3, '11:00', 'alice@zz793.test', 'marketplace', 1, 2, 'Confirmed'), pg_temp.mk(5, 24, 3, '12:00', 'alice@zz793.test', 'marketplace', 1, 3, 'Confirmed');
\echo === check (alone) ===
EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, SUMMARY ON) SELECT public.marketplace_reschedule_check(pg_temp.b(1), 'alice@zz793.test', now());
\echo === move, named person, new day ===
EXPLAIN (ANALYZE, BUFFERS, SUMMARY ON) SELECT pg_temp.mv(1, 21, '15:00', 1, 1);
\echo === move, Any ===
EXPLAIN (ANALYZE, BUFFERS, SUMMARY ON) SELECT pg_temp.mv(2, 23, '15:00', 0, 2);
\echo === move, three-service visit ===
EXPLAIN (ANALYZE, BUFFERS, SUMMARY ON) SELECT pg_temp.mv(3, 25, '15:00', 0, 3, 3000);
\echo === a refused move (price changed) ===
EXPLAIN (ANALYZE, SUMMARY ON) SELECT pg_temp.mv(3, 26, '15:00', 0, 4, 1);
\echo === repeat, 20 named-person moves, mean ms ===
DO $$
DECLARE t0 timestamptz; i int; n int := 20;
BEGIN
  t0 := clock_timestamp();
  FOR i IN 1..n LOOP
    PERFORM pg_temp.mk(100 + i, 30 + i, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  END LOOP;
  RAISE WARNING 'fixture rows: % ms each', round((extract(epoch FROM clock_timestamp() - t0) * 1000 / n)::numeric, 1);
  t0 := clock_timestamp();
  FOR i IN 1..n LOOP
    PERFORM pg_temp.mv(100 + i, 130 + i, '15:00', 1, 200 + i);
  END LOOP;
  RAISE WARNING 'move, named person: % ms each (mean of %)', round((extract(epoch FROM clock_timestamp() - t0) * 1000 / n)::numeric, 1), n;
END $$;
ROLLBACK;
