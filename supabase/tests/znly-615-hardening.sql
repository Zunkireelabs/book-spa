-- ZNLY-615 (migration 494): release hardening — NULL branch refused, hidden prices stay hidden, stale edit reference after a reassign.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ494 test fixture', true);

-- ---------- fixtures ----------
INSERT INTO organizations (id, name, code, slug, settings) VALUES
  ('49400000-0000-0000-0000-00000000000a', 'ZZ494 A', 'ZZ494A', 'zz494-a', '{}'::jsonb),
  ('49400000-0000-0000-0000-00000000000b', 'ZZ494 B', 'ZZ494B', 'zz494-b', '{}'::jsonb);
INSERT INTO branches (id, name, org_id, is_active) VALUES
  ('49400000-0000-0000-0000-0000000000a1', 'ZZ494 A1', '49400000-0000-0000-0000-00000000000a', true),
  ('49400000-0000-0000-0000-0000000000a2', 'ZZ494 A2', '49400000-0000-0000-0000-00000000000a', true),
  ('49400000-0000-0000-0000-0000000000b1', 'ZZ494 B1', '49400000-0000-0000-0000-00000000000b', true);
INSERT INTO rooms (id, branch_id, name, capacity) VALUES ('49400000-0000-0000-0000-0000000e0001', '49400000-0000-0000-0000-0000000000a1', 'ZZ494 Room', 9);
INSERT INTO price_tiers (id, org_id, name) VALUES
  ('49400000-0000-0000-0000-0000000d0001', '49400000-0000-0000-0000-00000000000a', 'Master'),
  ('49400000-0000-0000-0000-0000000d0002', '49400000-0000-0000-0000-00000000000a', 'Junior');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type) VALUES
  ('49400000-0000-0000-0000-0000000f0001', 'ZZ494 Fixed', 60, 1500, '49400000-0000-0000-0000-00000000000a', 'fixed'),
  ('49400000-0000-0000-0000-0000000f0002', 'ZZ494 Tiered', 60, 1500, '49400000-0000-0000-0000-00000000000a', 'tiered'),
  ('49400000-0000-0000-0000-0000000f0003', 'ZZ494 Combo', 60, 6000, '49400000-0000-0000-0000-00000000000a', 'fixed');
INSERT INTO service_tier_prices (service_id, price_tier_id, price_npr) VALUES
  ('49400000-0000-0000-0000-0000000f0002', '49400000-0000-0000-0000-0000000d0001', 1800),
  ('49400000-0000-0000-0000-0000000f0002', '49400000-0000-0000-0000-0000000d0002', 500);
-- T1 Nilisha (no tier), T2 Sita (Master), T3 Pratima (Junior), T4 Absent, T5 org B
INSERT INTO therapists (id, branch_id, name, gender, org_id, price_tier_id, is_active) VALUES
  ('49400000-0000-0000-0000-000000000001', '49400000-0000-0000-0000-0000000000a1', 'ZZ Nilisha', 'Female', '49400000-0000-0000-0000-00000000000a', NULL, true),
  ('49400000-0000-0000-0000-000000000002', '49400000-0000-0000-0000-0000000000a1', 'ZZ Sita', 'Female', '49400000-0000-0000-0000-00000000000a', '49400000-0000-0000-0000-0000000d0001', true),
  ('49400000-0000-0000-0000-000000000003', '49400000-0000-0000-0000-0000000000a1', 'ZZ Pratima', 'Female', '49400000-0000-0000-0000-00000000000a', '49400000-0000-0000-0000-0000000d0002', true),
  ('49400000-0000-0000-0000-000000000004', '49400000-0000-0000-0000-0000000000a1', 'ZZ Absent', 'Female', '49400000-0000-0000-0000-00000000000a', NULL, true),
  ('49400000-0000-0000-0000-000000000005', '49400000-0000-0000-0000-0000000000b1', 'ZZ OrgB', 'Female', '49400000-0000-0000-0000-00000000000b', NULL, true);
INSERT INTO auth.users (id, email) SELECT ('49400000-0000-0000-0000-00000000010' || n)::uuid, 'zz494-' || n || '@example.test' FROM generate_series(1, 6) n;
-- 101 staff A1, 102 manager A1, 103 admin, 104 staff A2 only, 105 staff org B, 106 restricted staff A1 (own bookings only, is Nilisha)
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('49400000-0000-0000-0000-000000000101', 'zz494-1@example.test', 'ZZ Staff', 'staff', '49400000-0000-0000-0000-0000000000a1', '49400000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('49400000-0000-0000-0000-000000000102', 'zz494-2@example.test', 'ZZ Manager', 'manager', '49400000-0000-0000-0000-0000000000a1', '49400000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('49400000-0000-0000-0000-000000000103', 'zz494-3@example.test', 'ZZ Admin', 'admin', '49400000-0000-0000-0000-0000000000a1', '49400000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('49400000-0000-0000-0000-000000000104', 'zz494-4@example.test', 'ZZ Staff A2', 'staff', '49400000-0000-0000-0000-0000000000a2', '49400000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('49400000-0000-0000-0000-000000000105', 'zz494-5@example.test', 'ZZ Staff B', 'staff', '49400000-0000-0000-0000-0000000000b1', '49400000-0000-0000-0000-00000000000b', 'email', 'all'),
  ('49400000-0000-0000-0000-000000000106', 'zz494-6@example.test', 'ZZ Restricted', 'staff', '49400000-0000-0000-0000-0000000000a1', '49400000-0000-0000-0000-00000000000a', 'email', 'own');
UPDATE therapists SET user_id = '49400000-0000-0000-0000-000000000106' WHERE id = '49400000-0000-0000-0000-000000000001';

-- One booking per case, each on its own day (no staff overlap between cases): booking n is on today - n, 11:00-12:00.
CREATE FUNCTION pg_temp.mk(n int, svc text, ther text, base numeric, st text DEFAULT 'Confirmed', locked boolean DEFAULT false, t time DEFAULT '11:00')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := ('49400000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid;
        v_d date := (now() AT TIME ZONE 'Asia/Kathmandu')::date - n;
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time,
                        start_datetime, end_datetime, base_amount, discount_amount, final_amount, created_by, status, is_locked, payment_status)
  VALUES (v_id, '49400000-0000-0000-0000-0000000000a1', '49400000-0000-0000-0000-0000000e0001', ('49400000-0000-0000-0000-0000000f000' || svc)::uuid,
          ('49400000-0000-0000-0000-00000000000' || ther)::uuid, 'ZZ494 guest ' || n, '9800000494', v_d, t, t + interval '1 hour',
          (v_d + t) AT TIME ZONE 'Asia/Kathmandu', (v_d + t + interval '1 hour') AT TIME ZONE 'Asia/Kathmandu',
          base, 0, base, '49400000-0000-0000-0000-000000000102', st::booking_status, locked, 'unpaid');
  RETURN v_id;
END $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('49400000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.t(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('49400000-0000-0000-0000-00000000000' || n)::uuid $$;
-- Call the RPC as a signed-in user (role authenticated, auth.uid() = user).
CREATE FUNCTION pg_temp.ed(u int, bk int, ids uuid[], price numeric, reason text DEFAULT NULL, ovr text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '49400000-0000-0000-0000-000000000' || (100 + u), 'role', 'authenticated')::text, true);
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

-- users: 107 staff with NO branch at all (A org), 108 staff with prices hidden (A1)
INSERT INTO auth.users (id, email) VALUES ('49400000-0000-0000-0000-000000000107', 'zz494-7@example.test'), ('49400000-0000-0000-0000-000000000108', 'zz494-8@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('49400000-0000-0000-0000-000000000107', 'zz494-7@example.test', 'ZZ NoBranch', 'staff', NULL, '49400000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('49400000-0000-0000-0000-000000000108', 'zz494-8@example.test', 'ZZ HiddenPrices', 'staff', '49400000-0000-0000-0000-0000000000a1', '49400000-0000-0000-0000-00000000000a', 'email', 'all');
UPDATE users SET can_view_prices = false WHERE id = '49400000-0000-0000-0000-000000000108';
SELECT pg_temp.mk(1, '1', '1', 1500), pg_temp.mk(2, '1', '1', 1500), pg_temp.mk(3, '2', '2', 1800), pg_temp.mk(4, '2', '1', 1500), pg_temp.mk(5, '1', '1', 1500);
-- a reassign RPC call as a user
CREATE FUNCTION pg_temp.as_asg(u int, bk int, ids uuid[]) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '49400000-0000-0000-0000-000000000' || (100 + u), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.assign_booking_staff(pg_temp.b(bk), ids);
  RESET ROLE;
  RETURN r;
END $$;

DO $$
DECLARE r jsonb;
BEGIN
  -- Fix 2: a user with no branch is refused (NULL must not pass), by both RPCs
  PERFORM pg_temp.no('no-branch edit', 'LINE_EDIT_FORBIDDEN', 7, 1, NULL, 1600, 'Other');
  BEGIN PERFORM pg_temp.as_asg(7, 1, ARRAY[pg_temp.t(2)]); RAISE EXCEPTION 'FAIL no-branch assign: saved';
  EXCEPTION WHEN others THEN RESET ROLE; IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF; IF SQLERRM NOT LIKE 'LINE_EDIT_FORBIDDEN%' THEN RAISE EXCEPTION 'FAIL no-branch assign: %', SQLERRM; END IF; END;
  -- the normal staff of that branch still works
  r := pg_temp.ed(1, 1, NULL, 1600, 'Other');
  ASSERT (r->>'final_amount')::numeric = 1600, 'staff of the branch can still edit';

  -- Fix 3: hidden-price staff get no amount back from assign, and can't set a price; assigning stays allowed
  r := pg_temp.as_asg(8, 2, ARRAY[pg_temp.t(2)]);
  ASSERT (r->>'success')::boolean AND r->'base_amount' = 'null'::jsonb AND r->'final_amount' = 'null'::jsonb AND r->'discount_amount' = 'null'::jsonb, 'hidden prices: assign returns no amounts: ' || r::text;
  ASSERT (SELECT therapist_id FROM bookings WHERE id = pg_temp.b(2)) = pg_temp.t(2), 'hidden prices: the assign still happened';
  r := pg_temp.as_asg(1, 5, ARRAY[pg_temp.t(2)]);
  ASSERT (r->>'final_amount') IS NOT NULL, 'staff who see prices still get amounts back';
  PERFORM pg_temp.no('hidden price set', 'LINE_EDIT_FORBIDDEN', 8, 4, NULL, 1700, 'Other');
  r := pg_temp.ed(8, 4, ARRAY[pg_temp.t(2)], NULL);   -- staff-only change on a tiered service: allowed, amounts hidden
  ASSERT r->>'changed' = 'true' AND NOT (r ? 'final_amount') AND NOT (r ? 'base_amount') AND NOT (r ? 'price') AND NOT (r ? 'booked_price') AND NOT (r ? 'already_paid'), 'hidden prices: edit returns no amounts: ' || r::text;
  r := pg_temp.ed(8, 4, ARRAY[pg_temp.t(2)], NULL);   -- no-op path hides them too
  ASSERT r->>'changed' = 'false' AND NOT (r ? 'final_amount'), 'hidden prices: no-op returns no amounts: ' || r::text;
  RAISE NOTICE 'fix 2 + 3 passed';
END $$;

-- Fix 8: raise 1,500 -> 2,500 (booked 1,500), plain reassign to a person whose tier is also 2,500, then edit to 2,000: the reference is 2,500 (a 500 discount).
UPDATE service_tier_prices SET price_npr = 2500 WHERE service_id = '49400000-0000-0000-0000-0000000f0002' AND price_tier_id = '49400000-0000-0000-0000-0000000d0001';
SELECT pg_temp.mk(6, '2', '3', 500);
UPDATE bookings SET base_amount = 1500, final_amount = 1500, therapist_id = pg_temp.t(1) WHERE id = pg_temp.b(6);
DO $$
DECLARE r jsonb;
BEGIN
  r := pg_temp.ed(2, 6, NULL, 2500, 'Other');                        -- raise 1,500 -> 2,500 (Nilisha has no tier: the service's own 1,500 is the reference)
  ASSERT (r->>'base_amount')::numeric = 2500 AND (r->>'booked_price')::numeric = 1500, 'raise ' || r::text;
  PERFORM pg_temp.as_asg(2, 6, ARRAY[pg_temp.t(2)]);                 -- plain reassign to Sita (Master tier = 2,500): base is 2,500 either way
  ASSERT (SELECT base_amount FROM bookings WHERE id = pg_temp.b(6)) = 2500, 'reassign base ' || pg_temp.amt(6);
  r := pg_temp.ed(2, 6, NULL, 2000, 'Other');
  ASSERT (r->>'booked_price')::numeric = 2500 AND (r->>'base_amount')::numeric = 2500 AND (r->>'discount_amount')::numeric = 500, 'after a reassign the reference is the new tier price: ' || r::text;
  RAISE NOTICE 'fix 8 passed';
END $$;

ROLLBACK;
\echo 'ZNLY-615 (494): ALL PASSED'
