-- ZNLY-637 (migration 495): get_line_edit_context — the edit sheet's whole context in one call.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ495 test fixture', true);

-- ---------- fixtures ----------
INSERT INTO organizations (id, name, code, slug, settings) VALUES
  ('49500000-0000-0000-0000-00000000000a', 'ZZ495 A', 'ZZ495A', 'zz495-a', '{}'::jsonb),
  ('49500000-0000-0000-0000-00000000000b', 'ZZ495 B', 'ZZ495B', 'zz495-b', '{}'::jsonb);
INSERT INTO branches (id, name, org_id, is_active) VALUES
  ('49500000-0000-0000-0000-0000000000a1', 'ZZ495 A1', '49500000-0000-0000-0000-00000000000a', true),
  ('49500000-0000-0000-0000-0000000000b1', 'ZZ495 B1', '49500000-0000-0000-0000-00000000000b', true);
INSERT INTO rooms (id, branch_id, name, capacity) VALUES ('49500000-0000-0000-0000-0000000e0001', '49500000-0000-0000-0000-0000000000a1', 'ZZ495 Room', 9);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type) VALUES
  ('49500000-0000-0000-0000-0000000f0001', 'ZZ495 Fixed', 60, 1500, '49500000-0000-0000-0000-00000000000a', 'fixed'),
  ('49500000-0000-0000-0000-0000000f0002', 'ZZ495 Tiered', 60, 1500, '49500000-0000-0000-0000-00000000000a', 'tiered');
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active) VALUES
  ('49500000-0000-0000-0000-000000000001', '49500000-0000-0000-0000-0000000000a1', 'ZZ Nilisha', 'Female', '49500000-0000-0000-0000-00000000000a', true),
  ('49500000-0000-0000-0000-000000000002', '49500000-0000-0000-0000-0000000000a1', 'ZZ Sita', 'Female', '49500000-0000-0000-0000-00000000000a', true);
INSERT INTO auth.users (id, email) SELECT ('49500000-0000-0000-0000-00000000010' || n)::uuid, 'zz495-' || n || '@example.test' FROM generate_series(1, 5) n;
-- 101 staff A1, 102 manager A1, 103 staff org B, 104 restricted staff A1 (own bookings only, is Nilisha), 105 staff A1 with prices hidden
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('49500000-0000-0000-0000-000000000101', 'zz495-1@example.test', 'ZZ Staff', 'staff', '49500000-0000-0000-0000-0000000000a1', '49500000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('49500000-0000-0000-0000-000000000102', 'zz495-2@example.test', 'ZZ Manager', 'manager', '49500000-0000-0000-0000-0000000000a1', '49500000-0000-0000-0000-00000000000a', 'email', 'all'),
  ('49500000-0000-0000-0000-000000000103', 'zz495-3@example.test', 'ZZ Staff B', 'staff', '49500000-0000-0000-0000-0000000000b1', '49500000-0000-0000-0000-00000000000b', 'email', 'all'),
  ('49500000-0000-0000-0000-000000000104', 'zz495-4@example.test', 'ZZ Restricted', 'staff', '49500000-0000-0000-0000-0000000000a1', '49500000-0000-0000-0000-00000000000a', 'email', 'own'),
  ('49500000-0000-0000-0000-000000000105', 'zz495-5@example.test', 'ZZ HiddenPrices', 'staff', '49500000-0000-0000-0000-0000000000a1', '49500000-0000-0000-0000-00000000000a', 'email', 'all');
UPDATE users SET can_view_prices = false WHERE id = '49500000-0000-0000-0000-000000000105';
UPDATE therapists SET user_id = '49500000-0000-0000-0000-000000000104' WHERE id = '49500000-0000-0000-0000-000000000001';

-- booking n: 1 fixed, 2 tiered + 2nd person + 500 paid, 3 combo (2 parts) with an earlier price edit, 4 Sita's (the restricted login's Nilisha is not on it)
CREATE FUNCTION pg_temp.mk(n int, svc text, ther text, base numeric) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := ('49500000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid;
        v_d date := (now() AT TIME ZONE 'Asia/Kathmandu')::date - n; t time := '11:00';
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time,
                        start_datetime, end_datetime, base_amount, discount_amount, final_amount, created_by, status, is_locked, payment_status)
  VALUES (v_id, '49500000-0000-0000-0000-0000000000a1', '49500000-0000-0000-0000-0000000e0001', ('49500000-0000-0000-0000-0000000f000' || svc)::uuid,
          ('49500000-0000-0000-0000-00000000000' || ther)::uuid, 'ZZ495 guest ' || n, '9800000495', v_d, t, t + interval '1 hour',
          (v_d + t) AT TIME ZONE 'Asia/Kathmandu', (v_d + t + interval '1 hour') AT TIME ZONE 'Asia/Kathmandu',
          base, 0, base, '49500000-0000-0000-0000-000000000102', 'Confirmed', false, 'unpaid');
  RETURN v_id;
END $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('49500000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
SELECT pg_temp.mk(1, '1', '1', 1500), pg_temp.mk(2, '2', '1', 1500), pg_temp.mk(3, '1', '2', 6000), pg_temp.mk(4, '1', '2', 1500);
INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time) VALUES (pg_temp.b(2), '49500000-0000-0000-0000-000000000002', '11:00', '12:00');
INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (pg_temp.b(2), 500, 'Cash', '49500000-0000-0000-0000-000000000102');
INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, display_order, date, start_time, end_time, base_share_amount)
  SELECT b.id, '49500000-0000-0000-0000-0000000f0001', ('49500000-0000-0000-0000-00000000000' || x.th)::uuid, x.ord, b.date, x.st, x.st + interval '30 minutes', x.amt
    FROM bookings b, (VALUES (1, 1, time '11:00', 3500), (2, 2, time '11:30', 2500)) x(th, ord, st, amt) WHERE b.id = pg_temp.b(3);
INSERT INTO booking_line_edits (booking_id, org_id, branch_id, edited_by, booked_price, new_price, old_base, new_base, old_discount, new_discount)
  VALUES (pg_temp.b(3), '49500000-0000-0000-0000-00000000000a', '49500000-0000-0000-0000-0000000000a1', '49500000-0000-0000-0000-000000000102', 5000, 6000, 5000, 6000, 0, 0);

-- Call the RPC as a signed-in user (role authenticated, auth.uid() = user).
CREATE FUNCTION pg_temp.ctx(u int, bk int) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '49500000-0000-0000-0000-000000000' || (100 + u), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.get_line_edit_context(pg_temp.b(bk));
  RESET ROLE;
  RETURN r;
END $$;

DO $$
DECLARE r jsonb; a uuid := '49500000-0000-0000-0000-000000000001'; s uuid := '49500000-0000-0000-0000-000000000002';
BEGIN
  -- a fixed service of the caller's own branch: everything the sheet reads, in the old shape
  r := pg_temp.ctx(1, 1);
  ASSERT (r->>'found')::boolean AND r->>'tiered' = 'false' AND r->'lastEdit' = 'null'::jsonb AND r->'comboItems' = '[]'::jsonb, 'fixed: ' || r::text;
  ASSERT (r->'booking'->>'base_amount')::numeric = 1500 AND r->'booking'->>'branch_id' = '49500000-0000-0000-0000-0000000000a1' AND r->'booking'->>'service_id' IS NOT NULL
     AND r->'booking'->>'date' IS NOT NULL AND r->'booking'->>'start_time' = '11:00:00' AND r->'booking'->'therapist'->>'name' = 'ZZ Nilisha', 'fixed booking fields: ' || r::text;
  ASSERT r->'userIdOf'->>(a::text) = '49500000-0000-0000-0000-000000000104', 'userIdOf maps the team member to the login: ' || r::text;

  -- tiered + a second person + a payment: the flag, both people, the payment amount
  r := pg_temp.ctx(2, 2);
  ASSERT (r->>'tiered')::boolean, 'tiered flag';
  ASSERT jsonb_array_length(r->'booking'->'booking_therapists') = 2 AND r->'booking'->'booking_therapists' @> jsonb_build_array(jsonb_build_object('therapist_id', s)), 'both people (the main person is mirrored into booking_therapists): ' || r::text;
  ASSERT (r->'booking'->'payments'->0->>'amount')::numeric = 500, 'payment amount for a login that sees prices: ' || r::text;
  ASSERT r->'userIdOf' ? a::text AND r->'userIdOf' ? s::text, 'both people are in userIdOf';

  -- a combo booking: its parts in order, with names and shares, and the last price edit
  r := pg_temp.ctx(2, 3);
  ASSERT jsonb_array_length(r->'comboItems') = 2 AND (r->'comboItems'->0->>'display_order')::int = 1 AND (r->'comboItems'->0->>'base_share_amount')::numeric = 3500
     AND r->'comboItems'->0->'service'->>'name' = 'ZZ495 Fixed' AND r->'comboItems'->1->'therapist'->>'name' = 'ZZ Sita', 'combo items: ' || r::text;
  ASSERT (r->'lastEdit'->>'booked_price')::numeric = 5000 AND (r->'lastEdit'->>'new_base')::numeric = 6000, 'last edit: ' || r::text;

  -- another org's booking, and a booking that does not exist: found false (no row, no error text)
  ASSERT pg_temp.ctx(3, 1) = '{"found": false}'::jsonb, 'another org is refused';
  ASSERT (SELECT public.get_line_edit_context('00000000-0000-0000-0000-000000000000')) = '{"found": false}'::jsonb, 'a missing booking is found:false';

  -- an "own bookings only" login: their own booking opens, someone else's does not
  ASSERT (pg_temp.ctx(4, 1)->>'found')::boolean, 'restricted login sees the booking they are on';
  ASSERT pg_temp.ctx(4, 4) = '{"found": false}'::jsonb, 'restricted login does not see another person''s booking';

  -- a login whose prices are hidden: no payment amount, no edit-history price, no combo share, no base amount
  r := pg_temp.ctx(5, 2);
  ASSERT (r->>'found')::boolean AND r->'booking'->'payments'->0->'amount' = 'null'::jsonb AND r->'booking'->'base_amount' = 'null'::jsonb, 'hidden prices: booking amounts: ' || r::text;
  r := pg_temp.ctx(5, 3);
  ASSERT r->'lastEdit' = 'null'::jsonb AND r->'comboItems' = '[]'::jsonb, 'hidden prices: no edit history, no part amounts (the combo table is hidden from this login by RLS): ' || r::text;

  -- not callable without a login
  ASSERT NOT has_function_privilege('anon', 'public.get_line_edit_context(uuid)', 'EXECUTE') AND has_function_privilege('authenticated', 'public.get_line_edit_context(uuid)', 'EXECUTE'), 'grants: authenticated only';
  RAISE NOTICE 'get_line_edit_context passed';
END $$;

ROLLBACK;
