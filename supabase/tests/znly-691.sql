-- ZNLY-691 (migration 512): a payment made against a stale price is refused by the server (PRICE_CHANGED), nothing written.
-- Local / scratch database only. One transaction, ROLLED BACK at the end (nothing is left behind).
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/znly-691.sql      (last line: ZNLY-691 ALL PASSED)
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO organizations (id, name, code, slug, settings) VALUES ('69100000-0000-0000-0000-00000000000a', 'ZZ691 Org', 'ZZ691A', 'zz691-org', '{}'::jsonb);
INSERT INTO branches (id, name, org_id) VALUES ('69100000-0000-0000-0000-0000000000a1', 'ZZ691 Branch', '69100000-0000-0000-0000-00000000000a');
INSERT INTO rooms (id, branch_id, name, capacity) VALUES ('69100000-0000-0000-0000-0000000e0001', '69100000-0000-0000-0000-0000000000a1', 'ZZ691 Room', 9);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id) VALUES ('69100000-0000-0000-0000-0000000f0001', 'ZZ691 Service', 60, 1000, '69100000-0000-0000-0000-00000000000a');
INSERT INTO auth.users (id, email) VALUES ('69100000-0000-0000-0000-000000000101', 'zz691-staff@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access)
  VALUES ('69100000-0000-0000-0000-000000000101', 'zz691-staff@example.test', 'ZZ691 Staff', 'staff', '69100000-0000-0000-0000-0000000000a1', '69100000-0000-0000-0000-00000000000a', 'email');
-- bookings 1..9: 1000 each, Confirmed, one per case
INSERT INTO bookings (id, branch_id, room_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, created_by, status)
SELECT ('69100000-0000-0000-0000-0000000b000' || n)::uuid, '69100000-0000-0000-0000-0000000000a1', '69100000-0000-0000-0000-0000000e0001', '69100000-0000-0000-0000-0000000f0001', 'ZZ691 Service', 60, 1000,
       'ZZ691 b' || n, '9800000691', current_date + 40 + n, '11:00', '12:00',
       ((current_date + 40 + n) + time '11:00') AT TIME ZONE 'Asia/Kathmandu', ((current_date + 40 + n) + time '12:00') AT TIME ZONE 'Asia/Kathmandu',
       1000, 1000, '69100000-0000-0000-0000-000000000101', 'Confirmed'
FROM generate_series(1, 9) n;
-- a product with 5 in stock at the branch (100 each)
INSERT INTO products (id, org_id, name, price_npr, track_stock) VALUES ('69100000-0000-0000-0000-0000000d0001', '69100000-0000-0000-0000-00000000000a', 'ZZ691 Oil', 100, true);
INSERT INTO product_variants (id, org_id, product_id, retail_price) VALUES ('69100000-0000-0000-0000-0000000d0002', '69100000-0000-0000-0000-00000000000a', '69100000-0000-0000-0000-0000000d0001', 100);
INSERT INTO product_branch_stock (product_id, branch_id, variant_id, quantity) VALUES ('69100000-0000-0000-0000-0000000d0001', '69100000-0000-0000-0000-0000000000a1', '69100000-0000-0000-0000-0000000d0002', 5);

-- the price moves on "another device": a base-price change only, done as the table owner; the trigger computes final_amount, so the test proves that path too
CREATE FUNCTION pg_temp.reprice(b int, price numeric) RETURNS void LANGUAGE sql AS $$
  UPDATE bookings SET base_amount = price WHERE id = ('69100000-0000-0000-0000-0000000b000' || b)::uuid $$;

SELECT set_config('request.jwt.claims', '{"sub":"69100000-0000-0000-0000-000000000101","role":"authenticated"}', true);
DO $$
DECLARE
  b1 constant uuid := '69100000-0000-0000-0000-0000000b0001'; b2 constant uuid := '69100000-0000-0000-0000-0000000b0002';
  b3 constant uuid := '69100000-0000-0000-0000-0000000b0003'; b4 constant uuid := '69100000-0000-0000-0000-0000000b0004';
  b5 constant uuid := '69100000-0000-0000-0000-0000000b0005'; b6 constant uuid := '69100000-0000-0000-0000-0000000b0006';
  b7 constant uuid := '69100000-0000-0000-0000-0000000b0007'; b8 constant uuid := '69100000-0000-0000-0000-0000000b0008';
  b9 constant uuid := '69100000-0000-0000-0000-0000000b0009';
  v constant uuid := '69100000-0000-0000-0000-0000000d0002';
  n int; msg text; r jsonb; stock int;
  cash1000 constant jsonb := '[{"amount":1000,"payment_mode":"Cash"}]';
BEGIN
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- T1 group, price unchanged -> pays (expected_final 1000 = final 1000)
  r := record_group_payment(jsonb_build_array(jsonb_build_object('booking_id', b1, 'expected_final', 1000, 'tenders', cash1000)));
  ASSERT (r->0->>'fully_paid')::boolean, 'T1 unchanged price pays';

  -- T2 price UP elsewhere (1000 -> 1200), old screen pays 1000 -> refused, nothing written
  EXECUTE 'RESET ROLE'; PERFORM pg_temp.reprice(2, 1200); EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM record_group_payment(jsonb_build_array(jsonb_build_object('booking_id', b2, 'expected_final', 1000, 'tenders', cash1000)));
    ASSERT false, 'T2 stale price (up) must be refused';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    ASSERT msg LIKE 'PRICE_CHANGED:%', 'T2 wrong error: ' || msg;
    ASSERT msg !~ '[0-9]', 'T2 the refusal carries no amounts (price-restricted staff): ' || msg;
  END;
  SELECT count(*) INTO n FROM payments WHERE booking_id = b2; ASSERT n = 0, 'T2 nothing written';
  -- ... and with the new price from the last server answer it pays
  r := record_group_payment(jsonb_build_array(jsonb_build_object('booking_id', b2, 'expected_final', 1200, 'tenders', '[{"amount":1200,"payment_mode":"Cash"}]'::jsonb)));
  ASSERT (r->0->>'fully_paid')::boolean, 'T2b paying again at the new total pays';

  -- T3 price DOWN elsewhere (1000 -> 800): also refused (the guest would be overcharged by the old screen's idea of the balance)
  EXECUTE 'RESET ROLE'; PERFORM pg_temp.reprice(3, 800); EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM record_group_payment(jsonb_build_array(jsonb_build_object('booking_id', b3, 'expected_final', 1000, 'tenders', '[{"amount":800,"payment_mode":"Cash"}]'::jsonb)));
    ASSERT false, 'T3 stale price (down) must be refused';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'T3 wrong error: ' || msg;
  END;
  SELECT count(*) INTO n FROM payments WHERE booking_id = b3; ASSERT n = 0, 'T3 nothing written';

  -- T4 a part payment from another device is NOT a price change: the balance moved, final_amount did not -> pays
  EXECUTE 'RESET ROLE'; INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (b4, 400, 'Cash', '69100000-0000-0000-0000-000000000101'); EXECUTE 'SET LOCAL ROLE authenticated';
  r := record_group_payment(jsonb_build_array(jsonb_build_object('booking_id', b4, 'expected_final', 1000, 'tenders', '[{"amount":600,"payment_mode":"Card"}]'::jsonb)));
  ASSERT (r->0->>'fully_paid')::boolean, 'T4 part payment elsewhere is not a price change';

  -- T5 a group where the 2nd booking is stale: the whole group is refused, the 1st (fresh) one is not paid either
  EXECUTE 'RESET ROLE'; PERFORM pg_temp.reprice(6, 1500); EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM record_group_payment(jsonb_build_array(
      jsonb_build_object('booking_id', b5, 'expected_final', 1000, 'tenders', cash1000),
      jsonb_build_object('booking_id', b6, 'expected_final', 1000, 'tenders', cash1000)));
    ASSERT false, 'T5 a stale 2nd booking must refuse the whole group';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'T5 wrong error: ' || msg;
  END;
  SELECT count(*) INTO n FROM payments WHERE booking_id IN (b5, b6); ASSERT n = 0, 'T5 neither booking was paid';

  -- T6 an old client (no expected_final) pays as today, even on a repriced booking when the tender fits the balance
  r := record_group_payment(jsonb_build_array(jsonb_build_object('booking_id', b6, 'tenders', '[{"amount":1500,"payment_mode":"Cash"}]'::jsonb)));
  ASSERT (r->0->>'fully_paid')::boolean, 'T6 NULL expected = as today';
  -- JSON null is NULL too
  r := record_group_payment(jsonb_build_array(jsonb_build_object('booking_id', b5, 'expected_final', NULL, 'tenders', cash1000)));
  ASSERT (r->0->>'fully_paid')::boolean, 'T6b JSON null = as today';

  -- T7 checkout with products: stale price -> refused, the product sale, stock and payments are all rolled back
  EXECUTE 'RESET ROLE'; PERFORM pg_temp.reprice(7, 1100); EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM checkout_booking_with_products(b7, '[{"amount":1100,"payment_mode":"Cash"}]'::jsonb, jsonb_build_array(jsonb_build_object('variant_id', v, 'qty', 1)), NULL, NULL, '[]'::jsonb, 1000);
    ASSERT false, 'T7 stale checkout must be refused';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'T7 wrong error: ' || msg;
  END;
  SELECT quantity INTO stock FROM product_branch_stock WHERE variant_id = v; ASSERT stock = 5, 'T7 stock untouched, got ' || stock;
  SELECT count(*) INTO n FROM product_sales WHERE booking_id = b7; ASSERT n = 0, 'T7 no product sale written';
  SELECT count(*) INTO n FROM payments WHERE booking_id = b7; ASSERT n = 0, 'T7 no payment written';
  -- ... fresh price, products + treatment together: pays, stock goes down
  r := checkout_booking_with_products(b7, '[{"amount":1200,"payment_mode":"Cash"}]'::jsonb, jsonb_build_array(jsonb_build_object('variant_id', v, 'qty', 1)), NULL, NULL, '[]'::jsonb, 1100);
  SELECT quantity INTO stock FROM product_branch_stock WHERE variant_id = v; ASSERT stock = 4, 'T7b stock down by one, got ' || stock;
  ASSERT (r->'payments'->0->>'fully_paid')::boolean, 'T7b treatment paid';

  -- T8 checkout, additional booking stale -> whole checkout refused
  EXECUTE 'RESET ROLE'; PERFORM pg_temp.reprice(9, 900); EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM checkout_booking_with_products(b8, '[{"amount":1000,"payment_mode":"Cash"}]'::jsonb, '[]'::jsonb, NULL, NULL,
      jsonb_build_array(jsonb_build_object('booking_id', b9, 'expected_final', 1000, 'tenders', cash1000)), 1000);
    ASSERT false, 'T8 a stale additional booking must refuse the checkout';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'T8 wrong error: ' || msg;
  END;
  SELECT count(*) INTO n FROM payments WHERE booking_id IN (b8, b9); ASSERT n = 0, 'T8 nothing written for either booking';
  -- named args, no p_expected_final, no products: works as before (an old caller)
  r := checkout_booking_with_products(p_booking_id := b8, p_tenders := cash1000, p_products := '[]'::jsonb);
  ASSERT (r->'payments'->0->>'fully_paid')::boolean, 'T8b named call without p_expected_final works';

  -- T9 a garbage expected_final ('abc') is a cast error, NOT treated as NULL (which would skip the price check): nothing written
  BEGIN
    PERFORM record_group_payment(jsonb_build_array(jsonb_build_object('booking_id', b3, 'expected_final', 'abc', 'tenders', cash1000)));
    ASSERT false, 'T9 a non-numeric expected_final must raise, not pass as NULL';
  EXCEPTION WHEN invalid_text_representation THEN
    NULL;
  END;
  SELECT count(*) INTO n FROM payments WHERE booking_id = b3; ASSERT n = 0, 'T9 no payment written, got ' || n;

  RAISE NOTICE 'ZNLY-691 group + checkout cases PASSED';
END $$;

-- the wallet: a stale price is refused BEFORE the membership wallet is touched; the fresh price pays and the balance goes down
DO $$
DECLARE
  w constant uuid := '69100000-0000-0000-0000-0000000b00a1';
  n int; msg text; r jsonb; bal numeric;
BEGIN
  EXECUTE 'RESET ROLE';
  INSERT INTO customers (id, org_id, branch_id, full_name, phone) VALUES ('69100000-0000-0000-0000-0000000c0001', '69100000-0000-0000-0000-00000000000a', '69100000-0000-0000-0000-0000000000a1', 'ZZ691 Member', '9800006910');
  INSERT INTO membership_tiers (id, org_id, name, advance_amount, code_prefix) VALUES ('69100000-0000-0000-0000-0000000d00a1', '69100000-0000-0000-0000-00000000000a', 'ZZ691 Gold', 5000, 'ZQ');
  INSERT INTO memberships (id, org_id, customer_id, tier_id) VALUES ('69100000-0000-0000-0000-0000000a00a1', '69100000-0000-0000-0000-00000000000a', '69100000-0000-0000-0000-0000000c0001', '69100000-0000-0000-0000-0000000d00a1');
  INSERT INTO membership_transactions (membership_id, org_id, kind, amount, payment_mode) VALUES ('69100000-0000-0000-0000-0000000a00a1', '69100000-0000-0000-0000-00000000000a', 'deposit', 9000, 'Cash');
  INSERT INTO bookings (id, branch_id, room_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, customer_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, created_by, status)
  VALUES (w, '69100000-0000-0000-0000-0000000000a1', '69100000-0000-0000-0000-0000000e0001', '69100000-0000-0000-0000-0000000f0001', 'ZZ691 Service', 60, 1000, '69100000-0000-0000-0000-0000000c0001', 'ZZ691 Member', '9800006910',
          current_date + 90, '11:00', '12:00', ((current_date + 90) + time '11:00') AT TIME ZONE 'Asia/Kathmandu', ((current_date + 90) + time '12:00') AT TIME ZONE 'Asia/Kathmandu', 1000, 1000, '69100000-0000-0000-0000-000000000101', 'Confirmed');
  SELECT balance INTO bal FROM memberships WHERE id = '69100000-0000-0000-0000-0000000a00a1'; ASSERT bal = 9000, 'W0 wallet starts at 9000, got ' || bal;
  UPDATE bookings SET base_amount = 1300 WHERE id = w;   -- another device raised the price
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM record_group_payment(jsonb_build_array(jsonb_build_object('booking_id', w, 'expected_final', 1000, 'tenders', '[{"amount":1000,"payment_mode":"Membership"}]'::jsonb)));
    ASSERT false, 'W1 stale price with a wallet tender must be refused';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'W1 wrong error: ' || msg;
  END;
  EXECUTE 'RESET ROLE';
  SELECT balance INTO bal FROM memberships WHERE id = '69100000-0000-0000-0000-0000000a00a1'; ASSERT bal = 9000, 'W1 wallet unchanged, got ' || bal;
  SELECT count(*) INTO n FROM payments WHERE booking_id = w; ASSERT n = 0, 'W1 no payment row';
  SELECT count(*) INTO n FROM membership_transactions WHERE membership_id = '69100000-0000-0000-0000-0000000a00a1'; ASSERT n = 1, 'W1 no wallet transaction, got ' || n;
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := record_group_payment(jsonb_build_array(jsonb_build_object('booking_id', w, 'expected_final', 1300, 'tenders', '[{"amount":1300,"payment_mode":"Membership"}]'::jsonb)));
  ASSERT (r->0->>'fully_paid')::boolean, 'W2 fresh price pays from the wallet';
  EXECUTE 'RESET ROLE';
  SELECT balance INTO bal FROM memberships WHERE id = '69100000-0000-0000-0000-0000000a00a1'; ASSERT bal = 7700, 'W2 wallet down by 1300, got ' || bal;
  RAISE NOTICE 'ZNLY-691 wallet cases PASSED';
END $$;

-- record_booking_payment (single booking): stale refused, fresh pays, 4 positional args still work (visit-close "No Charge" calls it that way)
SELECT set_config('request.jwt.claims', '{"sub":"69100000-0000-0000-0000-000000000101","role":"authenticated"}', true);
DO $$
DECLARE
  n int; msg text; r jsonb;
BEGIN
  EXECUTE 'RESET ROLE';
  INSERT INTO bookings (id, branch_id, room_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, created_by, status)
  SELECT ('69100000-0000-0000-0000-0000000c000' || k)::uuid, '69100000-0000-0000-0000-0000000000a1', '69100000-0000-0000-0000-0000000e0001', '69100000-0000-0000-0000-0000000f0001', 'ZZ691 Service', 60, 1000,
         'ZZ691 c' || k, '9800000691', current_date + 60 + k, '11:00', '12:00',
         ((current_date + 60 + k) + time '11:00') AT TIME ZONE 'Asia/Kathmandu', ((current_date + 60 + k) + time '12:00') AT TIME ZONE 'Asia/Kathmandu',
         1000, 1000, '69100000-0000-0000-0000-000000000101', 'Confirmed'
  FROM generate_series(1, 3) k;
  UPDATE bookings SET discount_amount = 1000, discount_status = 'approved', discount_approved_by = '69100000-0000-0000-0000-000000000101' WHERE id = '69100000-0000-0000-0000-0000000c0003';   -- 100% discount: final_amount 0
  EXECUTE 'SET LOCAL ROLE authenticated';

  BEGIN
    PERFORM record_booking_payment('69100000-0000-0000-0000-0000000c0001', '[{"amount":1000,"payment_mode":"Cash"}]', gen_random_uuid(), NULL, 1200);
    ASSERT false, 'R1 stale price must be refused';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'R1 wrong error: ' || msg;
  END;
  SELECT count(*) INTO n FROM payments WHERE booking_id = '69100000-0000-0000-0000-0000000c0001'; ASSERT n = 0, 'R1 nothing written';
  r := record_booking_payment('69100000-0000-0000-0000-0000000c0001', '[{"amount":1000,"payment_mode":"Cash"}]', gen_random_uuid(), NULL, 1000);
  ASSERT jsonb_array_length(r->'payment_ids') = 1, 'R2 fresh price pays';
  -- 4 positional args, no expected (old callers, e.g. visit close)
  r := record_booking_payment('69100000-0000-0000-0000-0000000c0002', '[{"amount":1000,"payment_mode":"Cash"}]', gen_random_uuid(), 'old client');
  ASSERT jsonb_array_length(r->'payment_ids') = 1, 'R3 four positional args still work';
  -- the visit-close shape: a free booking settled with a zero "No Charge" row, 4 positional args
  r := record_booking_payment('69100000-0000-0000-0000-0000000c0003', '[{"amount":0,"payment_mode":"No Charge"}]', gen_random_uuid(), NULL);
  ASSERT (SELECT payment_status FROM bookings WHERE id = '69100000-0000-0000-0000-0000000c0003') = 'paid', 'R4 No Charge settle with 4 positional args';
  -- named args, no p_expected_final
  r := record_booking_payment(p_booking_id := '69100000-0000-0000-0000-0000000b0001'::uuid, p_rows := '[{"amount":0,"payment_mode":"No Charge"}]'::jsonb, p_idempotency_key := gen_random_uuid());
  RAISE NOTICE 'ZNLY-691 record_booking_payment cases PASSED';
END $$;

-- grants: nobody but signed-in users and the service can run the three functions (anon and PUBLIC cannot), and no stale overload is left
-- ZNLY-691 CodeRabbit round: the wallet and the package session are refused by the SERVER on a stale price (booking lock), before anything is written.
-- Run for multi-service OFF and ON, on single / in-progress / extended / staggered-shared bookings, and on a paid one.
SELECT set_config('request.jwt.claims', '{"sub":"69100000-0000-0000-0000-000000000101","role":"authenticated"}', true);
SELECT set_config('app.extra_ok', 'on', true);
DO $$
DECLARE
  ORG constant uuid := '69100000-0000-0000-0000-00000000000a'; BR constant uuid := '69100000-0000-0000-0000-0000000000a1';
  RM constant uuid := '69100000-0000-0000-0000-0000000e0001'; SV constant uuid := '69100000-0000-0000-0000-0000000f0001';
  CU constant uuid := '69100000-0000-0000-0000-0000000c0001'; MS constant uuid := '69100000-0000-0000-0000-0000000a00a1';
  ST constant uuid := '69100000-0000-0000-0000-000000000101';
  flag boolean; kind text; d date; bk uuid; pk uuid; k int := 0; n int; msg text; bal numeric; bal0 numeric; sess int; tx int; pid uuid;
  ther1 constant uuid := '69100000-0000-0000-0000-0000000f0a01'; ther2 constant uuid := '69100000-0000-0000-0000-0000000f0a02';
BEGIN
  EXECUTE 'RESET ROLE';
  INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active) VALUES (ther1, BR, 'ZZ691 T1', 'Female', ORG, true), (ther2, BR, 'ZZ691 T2', 'Female', ORG, true);
  INSERT INTO membership_transactions (membership_id, org_id, kind, amount, payment_mode) VALUES (MS, ORG, 'deposit', 20000, 'Cash');   -- enough for 8 wallet payments
  INSERT INTO package_types (id, org_id, name) VALUES ('69100000-0000-0000-0000-0000000d00b1', ORG, 'ZZ691 Pack');
  FOREACH flag IN ARRAY ARRAY[false, true] LOOP
    UPDATE organizations SET multi_service_bookings = flag WHERE id = ORG;
    FOREACH kind IN ARRAY ARRAY['single', 'in_progress', 'extended', 'staggered'] LOOP
      k := k + 1; bk := ('69100000-0000-0000-0000-0000000b01' || lpad(k::text, 2, '0'))::uuid;
      d := CASE WHEN kind = 'in_progress' THEN (now() AT TIME ZONE 'Asia/Kathmandu')::date ELSE current_date + 100 + k END;   -- only today may be started
      INSERT INTO bookings (id, branch_id, room_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, customer_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, created_by, status, extra_minutes)
      VALUES (bk, BR, RM, SV, 'ZZ691 Service', 60, 1000, CU, 'ZZ691 Member', '9800006910', d, '11:00', '12:00',
              (d + time '11:00') AT TIME ZONE 'Asia/Kathmandu', (d + time '12:00') AT TIME ZONE 'Asia/Kathmandu',
              1000, 1000, ST, 'Confirmed', CASE WHEN kind = 'extended' THEN 30 ELSE 0 END);
      IF kind = 'staggered' THEN   -- two people, the second starts one hour after the first
        INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time, room_id) VALUES (bk, ther1, '11:00', '12:00', RM), (bk, ther2, '12:00', '13:00', RM)
          ON CONFLICT (booking_id, therapist_id) DO NOTHING;
      END IF;
      IF kind = 'in_progress' THEN UPDATE bookings SET therapist_id = CASE WHEN flag THEN ther2 ELSE ther1 END, status = 'In-Progress' WHERE id = bk; END IF;

      -- wallet: stale refused, wallet untouched
      SELECT balance INTO bal0 FROM memberships WHERE id = MS;
      SELECT count(*) INTO tx FROM membership_transactions WHERE membership_id = MS;
      UPDATE bookings SET base_amount = 1400 WHERE id = bk;   -- another device raised the price
      EXECUTE 'SET LOCAL ROLE authenticated';
      BEGIN
        PERFORM record_membership_payment(bk, 1000, NULL, 1000);
        ASSERT false, 'M1 [' || flag || ',' || kind || '] stale wallet payment must be refused';
      EXCEPTION WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'M1 wrong error: ' || msg;
        ASSERT msg !~ '[0-9]', 'M1 the refusal carries no amounts: ' || msg;
      END;
      EXECUTE 'RESET ROLE';
      SELECT balance INTO bal FROM memberships WHERE id = MS; ASSERT bal = bal0, 'M2 [' || kind || '] wallet untouched, got ' || bal;
      SELECT count(*) INTO n FROM payments WHERE booking_id = bk; ASSERT n = 0, 'M2 [' || kind || '] no payment row';
      SELECT count(*) INTO n FROM membership_transactions WHERE membership_id = MS; ASSERT n = tx, 'M2 [' || kind || '] no wallet transaction';
      -- the fresh price pays and debits the wallet
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM record_membership_payment(bk, 1400, NULL, 1400);
      EXECUTE 'RESET ROLE';
      SELECT balance INTO bal FROM memberships WHERE id = MS; ASSERT bal = bal0 - 1400, 'M3 [' || kind || '] wallet down by 1400, got ' || bal;
      -- a paid booking is still refused as before (and the old 2-arg call still resolves)
      EXECUTE 'SET LOCAL ROLE authenticated';
      BEGIN
        PERFORM record_membership_payment(bk, 100);
        ASSERT false, 'M4 a paid booking takes no more wallet money';
      EXCEPTION WHEN raise_exception THEN NULL; END;
      EXECUTE 'RESET ROLE';
      SELECT balance INTO bal FROM memberships WHERE id = MS; ASSERT bal = bal0 - 1400, 'M4 wallet unchanged after the refused extra payment';
    END LOOP;
  END LOOP;

  -- package session: a stale price is refused BEFORE the session is consumed; the fresh price redeems it
  pk := '69100000-0000-0000-0000-0000000d00b2';
  INSERT INTO packages (id, org_id, branch_id, package_type_id, issued_date, expiry_date, paid_amount, sessions_total) VALUES (pk, ORG, BR, '69100000-0000-0000-0000-0000000d00b1', current_date, current_date + 200, 3000, 3);
  FOREACH flag IN ARRAY ARRAY[false, true] LOOP
    UPDATE organizations SET multi_service_bookings = flag WHERE id = ORG;
    k := k + 1; bk := ('69100000-0000-0000-0000-0000000b01' || lpad(k::text, 2, '0'))::uuid;
    INSERT INTO bookings (id, branch_id, room_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, customer_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, created_by, status)
    VALUES (bk, BR, RM, SV, 'ZZ691 Service', 60, 1000, CU, 'ZZ691 Member', '9800006910', current_date + 100 + k, '11:00', '12:00',
            ((current_date + 100 + k) + time '11:00') AT TIME ZONE 'Asia/Kathmandu', ((current_date + 100 + k) + time '12:00') AT TIME ZONE 'Asia/Kathmandu', 1000, 1000, ST, 'Confirmed');
    SELECT count(*) INTO sess FROM package_redemptions WHERE package_id = pk;
    UPDATE bookings SET base_amount = 1100 WHERE id = bk;
    EXECUTE 'SET LOCAL ROLE authenticated';
    BEGIN
      PERFORM redeem_package_session(pk, bk, BR, NULL, NULL, 1000);
      ASSERT false, 'P1 [' || flag || '] a stale price must refuse the redemption';
    EXCEPTION WHEN raise_exception THEN
      GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'P1 wrong error: ' || msg;
    END;
    EXECUTE 'RESET ROLE';
    SELECT count(*) INTO n FROM package_redemptions WHERE package_id = pk; ASSERT n = sess, 'P2 the session is NOT consumed by a refused price, got ' || n || ' vs ' || sess;
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM redeem_package_session(pk, bk, BR, NULL, NULL, 1100);
    EXECUTE 'RESET ROLE';
    SELECT count(*) INTO n FROM package_redemptions WHERE package_id = pk; ASSERT n = sess + 1, 'P3 the fresh price consumes exactly one session, got ' || n;
    -- no expected price (an older caller): redeems as before
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM redeem_package_session(pk, bk, BR, NULL, NULL);
    EXECUTE 'RESET ROLE';
    SELECT count(*) INTO n FROM package_redemptions WHERE package_id = pk; ASSERT n = sess + 2, 'P4 the 5-arg call still redeems, got ' || n;
    DELETE FROM package_redemptions WHERE package_id = pk AND booking_id = bk;
  END LOOP;
  RAISE NOTICE 'ZNLY-691 wallet / package server-check cases PASSED';
END $$;

-- ZNLY-691 CodeRabbit round 2: the voucher / referral tenders are checked by the server too (stale -> refused and untouched, fresh -> pays,
-- the old-arity call still resolves), and the package redemption + its payment row are ONE transaction.
CREATE FUNCTION pg_temp.mkbk(bk uuid, day int) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO bookings (id, branch_id, room_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, customer_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, created_by, status)
  VALUES (bk, '69100000-0000-0000-0000-0000000000a1', '69100000-0000-0000-0000-0000000e0001', '69100000-0000-0000-0000-0000000f0001', 'ZZ691 Service', 60, 1000, '69100000-0000-0000-0000-0000000c0001', 'ZZ691 Member', '9800006910', current_date + day, '11:00', '12:00',
          ((current_date + day) + time '11:00') AT TIME ZONE 'Asia/Kathmandu', ((current_date + day) + time '12:00') AT TIME ZONE 'Asia/Kathmandu', 1000, 1000, '69100000-0000-0000-0000-000000000101', 'Confirmed') $f$;
SELECT set_config('request.jwt.claims', '{"sub":"69100000-0000-0000-0000-000000000101","role":"authenticated"}', true);
DO $$
DECLARE
  ORG constant uuid := '69100000-0000-0000-0000-00000000000a'; BR constant uuid := '69100000-0000-0000-0000-0000000000a1';
  RM constant uuid := '69100000-0000-0000-0000-0000000e0001'; SV constant uuid := '69100000-0000-0000-0000-0000000f0001';
  CU constant uuid := '69100000-0000-0000-0000-0000000c0001'; ST constant uuid := '69100000-0000-0000-0000-000000000101';
  CU2 constant uuid := '69100000-0000-0000-0000-0000000c0002'; CU3 constant uuid := '69100000-0000-0000-0000-0000000c0003';
  CU4 constant uuid := '69100000-0000-0000-0000-0000000c0004';
  V1 constant uuid := '69100000-0000-0000-0000-0000000d00c1'; VT constant uuid := '69100000-0000-0000-0000-0000000d00c0';
  R1 constant uuid := '69100000-0000-0000-0000-0000000d00e1'; R2 constant uuid := '69100000-0000-0000-0000-0000000d00e2'; R3 constant uuid := '69100000-0000-0000-0000-0000000d00e3';
  PK constant uuid := '69100000-0000-0000-0000-0000000d00b2'; PK2 constant uuid := '69100000-0000-0000-0000-0000000d00b3';
  bk uuid; k int := 0; n int; n0 int; msg text; flag boolean; red jsonb; red2 jsonb; key uuid;
BEGIN
  EXECUTE 'RESET ROLE';
  INSERT INTO customers (id, org_id, branch_id, full_name, phone) VALUES
    (CU2, ORG, BR, 'ZZ691 Ref 2', '9800006912'), (CU3, ORG, BR, 'ZZ691 Ref 3', '9800006913'), (CU4, ORG, BR, 'ZZ691 Ref 4', '9800006914');
  INSERT INTO voucher_types (id, org_id, name, code_prefix, standard_price) VALUES (VT, ORG, 'ZZ691 VT', 'ZV', 100);
  INSERT INTO vouchers (id, org_id, branch_id, voucher_type_id, voucher_code, issued_date, expiry_date, guest_name, actual_price, total_amount_issued, amount_paid, customer_id)
    VALUES (V1, ORG, BR, VT, 'ZV-691-1', current_date, current_date + 300, 'ZZ691 Member', 20000, 20000, 20000, CU);
  -- a wallet referral reward worth 5000 for CU (credited), and two voucher rewards worth 300 each
  INSERT INTO customer_referrals (id, org_id, referring_customer_id, referred_customer_id, booking_id, reward_status, reward_type, reward_amount, requested_reward_amount)
    VALUES (R1, ORG, CU, CU2, '69100000-0000-0000-0000-0000000b0001', 'credited', 'wallet', 5000, 5000),
           (R2, ORG, CU, CU3, '69100000-0000-0000-0000-0000000b0002', 'credited', 'voucher', NULL, 300),
           (R3, ORG, CU, CU4, '69100000-0000-0000-0000-0000000b0003', 'credited', 'voucher', NULL, 300);
  INSERT INTO customer_referral_credits (org_id, referral_id, customer_id, amount) VALUES (ORG, R1, CU, 5000);

  -- one fresh 1000 booking per case; the price is raised to 1500 on "another device" before the stale call
  FOR k IN 1..8 LOOP
    INSERT INTO bookings (id, branch_id, room_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, customer_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, created_by, status)
    VALUES (('69100000-0000-0000-0000-0000000b02' || lpad(k::text, 2, '0'))::uuid, BR, RM, SV, 'ZZ691 Service', 60, 1000, CU, 'ZZ691 Member', '9800006910', current_date + 200 + k, '11:00', '12:00',
            ((current_date + 200 + k) + time '11:00') AT TIME ZONE 'Asia/Kathmandu', ((current_date + 200 + k) + time '12:00') AT TIME ZONE 'Asia/Kathmandu', 1000, 1000, ST, 'Confirmed');
  END LOOP;
  UPDATE bookings SET base_amount = 1500 WHERE id::text LIKE '69100000-0000-0000-0000-0000000b02%' AND right(id::text, 2) IN ('01','02','03','04');

  -- referral wallet (booking 1)
  bk := '69100000-0000-0000-0000-0000000b0201';
  SELECT count(*) INTO n0 FROM customer_referral_debits WHERE customer_id = CU;
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM record_referral_wallet_payment(bk, 1000, NULL, 1000); ASSERT false, 'F1 stale price must be refused';
  EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'F1 wrong error: ' || msg; END;
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO n FROM customer_referral_debits WHERE customer_id = CU; ASSERT n = n0, 'F1 referral wallet untouched';
  SELECT count(*) INTO n FROM payments WHERE booking_id = bk; ASSERT n = 0, 'F1 no payment row';
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM record_referral_wallet_payment(bk, 1500, NULL, 1500);
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO n FROM customer_referral_debits WHERE customer_id = CU; ASSERT n = n0 + 1, 'F2 fresh price debits the referral wallet';

  -- voucher by id (booking 2)
  bk := '69100000-0000-0000-0000-0000000b0202';
  SELECT count(*) INTO n0 FROM voucher_claims WHERE voucher_id = V1;
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM record_voucher_wallet_payment(bk, V1, 1000, NULL, 1000); ASSERT false, 'V1 stale price must be refused';
  EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'V1 wrong error: ' || msg; END;
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO n FROM voucher_claims WHERE voucher_id = V1; ASSERT n = n0, 'V1 voucher untouched';
  SELECT count(*) INTO n FROM payments WHERE booking_id = bk; ASSERT n = 0, 'V1 no payment row';
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM record_voucher_wallet_payment(bk, V1, 1500, NULL, 1500);
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO n FROM voucher_claims WHERE voucher_id = V1; ASSERT n = n0 + 1, 'V2 fresh price claims the voucher';

  -- pooled voucher draw (booking 3)
  bk := '69100000-0000-0000-0000-0000000b0203';
  SELECT count(*) INTO n0 FROM voucher_claims WHERE voucher_id = V1;
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM record_voucher_wallet_payment_pooled(bk, 1000, NULL, 1000); ASSERT false, 'P1 stale price must be refused';
  EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'P1 wrong error: ' || msg; END;
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO n FROM voucher_claims WHERE voucher_id = V1; ASSERT n = n0, 'P1 pool untouched';
  SELECT count(*) INTO n FROM payments WHERE booking_id = bk; ASSERT n = 0, 'P1 no payment row';
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM record_voucher_wallet_payment_pooled(bk, 1500, NULL, 1500);
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO n FROM voucher_claims WHERE voucher_id = V1; ASSERT n = n0 + 1, 'P2 fresh price draws from the pool';

  -- referral voucher (booking 4, reward R2): stale -> not redeemed
  bk := '69100000-0000-0000-0000-0000000b0204';
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM redeem_referral_voucher(R2, bk, 1000); ASSERT false, 'RV1 stale price must be refused';
  EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'RV1 wrong error: ' || msg; END;
  EXECUTE 'RESET ROLE';
  ASSERT (SELECT redeemed_at FROM customer_referrals WHERE id = R2) IS NULL, 'RV1 reward not redeemed';
  SELECT count(*) INTO n FROM payments WHERE booking_id = bk; ASSERT n = 0, 'RV1 no payment row';
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM redeem_referral_voucher(R2, bk, 1500);
  EXECUTE 'RESET ROLE';
  ASSERT (SELECT redeemed_at FROM customer_referrals WHERE id = R2) IS NOT NULL, 'RV2 fresh price redeems';

  -- the old-arity calls still resolve (record_group_payment and older clients)
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM record_referral_wallet_payment('69100000-0000-0000-0000-0000000b0205', 100);
  PERFORM record_voucher_wallet_payment('69100000-0000-0000-0000-0000000b0206', V1, 100);
  PERFORM record_voucher_wallet_payment_pooled('69100000-0000-0000-0000-0000000b0207', 100);
  PERFORM redeem_referral_voucher(R3, '69100000-0000-0000-0000-0000000b0208');
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO n FROM payments WHERE booking_id::text LIKE '69100000-0000-0000-0000-0000000b020%' AND right(booking_id::text, 2) IN ('05','06','07','08'); ASSERT n = 4, 'O1 the old-arity calls still pay, got ' || n;

  -- package session + its payment in ONE transaction
  INSERT INTO packages (id, org_id, branch_id, package_type_id, issued_date, expiry_date, paid_amount, sessions_total) VALUES (PK2, ORG, BR, '69100000-0000-0000-0000-0000000d00b1', current_date, current_date + 200, 3000, 3);
  FOREACH flag IN ARRAY ARRAY[false, true] LOOP
    UPDATE organizations SET multi_service_bookings = flag WHERE id = ORG;
    k := k + 1; bk := ('69100000-0000-0000-0000-0000000b03' || lpad(k::text, 2, '0'))::uuid; key := gen_random_uuid();
    INSERT INTO bookings (id, branch_id, room_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, customer_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, created_by, status)
    VALUES (bk, BR, RM, SV, 'ZZ691 Service', 60, 1000, CU, 'ZZ691 Member', '9800006910', current_date + 300 + k, '11:00', '12:00',
            ((current_date + 300 + k) + time '11:00') AT TIME ZONE 'Asia/Kathmandu', ((current_date + 300 + k) + time '12:00') AT TIME ZONE 'Asia/Kathmandu', 1000, 1000, ST, 'Confirmed');
    SELECT count(*) INTO n0 FROM package_redemptions WHERE package_id = PK2;
    -- the price changes between the screen and the call: nothing consumed, nothing written
    UPDATE bookings SET base_amount = 1200 WHERE id = bk;
    EXECUTE 'SET LOCAL ROLE authenticated';
    BEGIN PERFORM redeem_package_session(PK2, bk, BR, NULL, NULL, 1000, 1000, key, NULL); ASSERT false, 'S1 stale price must be refused';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'S1 wrong error: ' || msg; END;
    EXECUTE 'RESET ROLE';
    SELECT count(*) INTO n FROM package_redemptions WHERE package_id = PK2; ASSERT n = n0, 'S1 session not consumed';
    SELECT count(*) INTO n FROM payments WHERE booking_id = bk; ASSERT n = 0, 'S1 no payment row';
    -- the PAYMENT is refused after the redemption row was written (amount above the balance): both roll back together
    EXECUTE 'SET LOCAL ROLE authenticated';
    BEGIN PERFORM redeem_package_session(PK2, bk, BR, NULL, NULL, 1200, 5000, key, NULL); ASSERT false, 'S2 an over-payment must be refused';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'OVERPAYMENT:%', 'S2 wrong error: ' || msg; END;
    EXECUTE 'RESET ROLE';
    SELECT count(*) INTO n FROM package_redemptions WHERE package_id = PK2; ASSERT n = n0, 'S2 the redemption rolled back with the refused payment, got ' || n;
    SELECT count(*) INTO n FROM payments WHERE booking_id = bk; ASSERT n = 0, 'S2 no payment row';
    -- fresh price: one session AND one SessionPackage row of the amount
    EXECUTE 'SET LOCAL ROLE authenticated';
    red := redeem_package_session(PK2, bk, BR, NULL, NULL, 1200, 1200, key, 'pkg note');
    EXECUTE 'RESET ROLE';
    SELECT count(*) INTO n FROM package_redemptions WHERE package_id = PK2; ASSERT n = n0 + 1, 'S3 exactly one session consumed';
    ASSERT (SELECT count(*) FROM payments WHERE booking_id = bk AND payment_mode = 'SessionPackage' AND amount = 1200) = 1, 'S3 one SessionPackage payment of 1200';
    ASSERT (SELECT payment_status FROM bookings WHERE id = bk) = 'paid', 'S3 the booking is paid';
    -- a retry of the same attempt (same key): the first redemption comes back, no second session, no second payment
    EXECUTE 'SET LOCAL ROLE authenticated';
    red2 := redeem_package_session(PK2, bk, BR, NULL, NULL, 1200, 1200, key, 'pkg note');
    EXECUTE 'RESET ROLE';
    ASSERT red2->>'id' = red->>'id', 'S4 the retry returns the first redemption';
    SELECT count(*) INTO n FROM package_redemptions WHERE package_id = PK2; ASSERT n = n0 + 1, 'S4 no second session on a retry';
    SELECT count(*) INTO n FROM payments WHERE booking_id = bk; ASSERT n = 1, 'S4 no second payment on a retry';
    -- S5: the response was lost and the price moved since: the replay at the OLD price is refused (checked BEFORE the replay), never counted
    EXECUTE 'RESET ROLE'; UPDATE bookings SET base_amount = 1500 WHERE id = bk; EXECUTE 'SET LOCAL ROLE authenticated';
    BEGIN PERFORM redeem_package_session(PK2, bk, BR, NULL, NULL, 1200, 1200, key, 'pkg note'); ASSERT false, 'S5 a replay at a stale price must be refused';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'S5 wrong error: ' || msg; END;
    -- ... a replay quoting the current price still returns the original (the client drops its key after PRICE_CHANGED, so it never does this)
    red2 := redeem_package_session(PK2, bk, BR, NULL, NULL, 1500, 1200, key, 'pkg note');
    ASSERT red2->>'id' = red->>'id', 'S5 a replay at the current price returns the original redemption';
    -- ... and a NEW key at the old price is refused as before
    BEGIN PERFORM redeem_package_session(PK2, bk, BR, NULL, NULL, 1200, 100, gen_random_uuid(), NULL); ASSERT false, 'S5 a new request at a stale price must be refused';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'S5 wrong error: ' || msg; END;
    EXECUTE 'RESET ROLE';
    -- S10: the same key with ANOTHER amount is not a replay: refused (nothing written)
    BEGIN PERFORM redeem_package_session(PK2, bk, BR, NULL, NULL, 1500, 600, key, NULL); ASSERT false, 'S10 a different amount under the same key must be refused';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'REPLAY_AMOUNT_MISMATCH:%', 'S10 wrong error: ' || msg; END;
    -- the call returns the payment ids (first call and replay alike)
    EXECUTE 'RESET ROLE';
    ASSERT jsonb_array_length(red->'payment_ids') = 1 AND red->'payment_ids' = red2->'payment_ids'
       AND (red->'payment_ids'->>0)::uuid = (SELECT id FROM payments WHERE booking_id = bk AND payment_mode = 'SessionPackage'), 'S10 the payment id comes back';
    -- S6: two payments of one booking made with two keys: each retry returns ITS redemption
    DECLARE bk2 uuid := ('69100000-0000-0000-0000-0000000b04' || lpad(k::text, 2, '0'))::uuid; ka uuid := gen_random_uuid(); kb uuid := gen_random_uuid(); ra jsonb; rb jsonb; ra2 jsonb;
    BEGIN
      PERFORM pg_temp.mkbk(bk2, 400 + k);
      EXECUTE 'SET LOCAL ROLE authenticated';
      ra := redeem_package_session(PK2, bk2, BR, NULL, NULL, 1000, 300, ka, NULL);
      rb := redeem_package_session(PK2, bk2, BR, NULL, NULL, 1000, 300, kb, NULL);
      ra2 := redeem_package_session(PK2, bk2, BR, NULL, NULL, 1000, 300, ka, NULL);
      ASSERT ra->>'id' <> rb->>'id' AND ra2->>'id' = ra->>'id', 'S6 a retry of key A returns redemption A, not B';
      -- S7: a key of ANOTHER booking's payment is refused, nothing consumed
      BEGIN PERFORM redeem_package_session(PK2, bk, BR, NULL, NULL, 1500, 100, ka, NULL); ASSERT false, 'S7 a key of another payment must be refused';
      EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE '%another payment%', 'S7 wrong error: ' || msg; END;
      EXECUTE 'RESET ROLE';
      SELECT count(*) INTO n FROM package_redemptions WHERE booking_id = bk2; ASSERT n = 2, 'S6 two sessions, no third, got ' || n;
      SELECT count(*) INTO n FROM package_redemptions WHERE booking_id = bk; ASSERT n = 1, 'S7 no session consumed by the foreign key, got ' || n;
      DELETE FROM package_redemptions WHERE booking_id = bk2;
    END;
    -- S11: a booking repriced AND paid elsewhere answers PRICE_CHANGED from the group payment (not "already paid")
    DECLARE bk4 uuid := ('69100000-0000-0000-0000-0000000b06' || lpad(k::text, 2, '0'))::uuid;
    BEGIN
      PERFORM pg_temp.mkbk(bk4, 500 + k);
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM record_booking_payment(bk4, '[{"amount":1000,"payment_mode":"Cash"}]'::jsonb, gen_random_uuid(), NULL, 1000);
      EXECUTE 'RESET ROLE';
      UPDATE bookings SET base_amount = 1300 WHERE id = bk4;
      ASSERT (SELECT payment_status FROM bookings WHERE id = bk4) = 'paid', 'S11 fixture: the booking is paid and repriced';
      EXECUTE 'SET LOCAL ROLE authenticated';
      BEGIN PERFORM record_group_payment(jsonb_build_array(jsonb_build_object('booking_id', bk4, 'expected_final', 1000, 'tenders', jsonb_build_array(jsonb_build_object('amount', 100, 'payment_mode', 'Cash')))));
        ASSERT false, 'S11 must be refused';
      EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED:%', 'S11 wrong error: ' || msg; END;
      EXECUTE 'RESET ROLE';
    END;
    -- S8: the key of a STANDARD payment on a booking is refused (it used to burn a session with no package payment); S9: a zero package payment too
    DECLARE bk3 uuid := ('69100000-0000-0000-0000-0000000b05' || lpad(k::text, 2, '0'))::uuid; kc uuid := gen_random_uuid();
    BEGIN
      PERFORM pg_temp.mkbk(bk3, 450 + k);
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM record_booking_payment(bk3, '[{"amount":100,"payment_mode":"Cash"}]'::jsonb, kc, NULL, 1000);
      SELECT count(*) INTO n0 FROM package_redemptions WHERE package_id = PK2;
      BEGIN PERFORM redeem_package_session(PK2, bk3, BR, NULL, NULL, 1000, 100, kc, NULL); ASSERT false, 'S8 a standard payment key must be refused';
      EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE '%another payment%', 'S8 wrong error: ' || msg; END;
      BEGIN PERFORM redeem_package_session(PK2, bk3, BR, NULL, NULL, 1000, 0, gen_random_uuid(), NULL); ASSERT false, 'S9 zero must be refused';
      EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE '%more than zero%', 'S9 wrong error: ' || msg; END;
      EXECUTE 'RESET ROLE';
      SELECT count(*) INTO n FROM package_redemptions WHERE package_id = PK2; ASSERT n = n0, 'S8/S9 no session consumed, got ' || n || ' vs ' || n0;
    END;
    -- S12 (CodeRabbit): a replay of a lost-response package payment AFTER the price rose is refused (PRICE_CHANGED), never counted; a fresh submit with new keys
    -- then ends with the stored payments equal to final_amount
    DECLARE bk4 uuid := ('69100000-0000-0000-0000-0000000b09' || lpad(k::text, 2, '0'))::uuid; kA uuid := gen_random_uuid(); kN uuid := gen_random_uuid(); tot numeric;
    BEGIN
      PERFORM pg_temp.mkbk(bk4, 500 + k);
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM redeem_package_session(PK2, bk4, BR, NULL, NULL, 1000, 500, kA, NULL);   -- A commits (its answer is "lost")
      EXECUTE 'RESET ROLE'; UPDATE bookings SET base_amount = 1500 WHERE id = bk4; EXECUTE 'SET LOCAL ROLE authenticated';   -- the price rises on another device
      BEGIN PERFORM redeem_package_session(PK2, bk4, BR, NULL, NULL, 1000, 500, kA, NULL); ASSERT false, 'S12 a replay at the old price must be refused';
      EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ASSERT msg LIKE 'PRICE_CHANGED%', 'S12 wrong error: ' || msg; END;
      PERFORM redeem_package_session(PK2, bk4, BR, NULL, NULL, 1500, 1000, kN, NULL);   -- new key, the stored balance already holds A
      EXECUTE 'RESET ROLE';
      SELECT sum(amount) INTO tot FROM payments WHERE booking_id = bk4;
      ASSERT tot = (SELECT final_amount FROM bookings WHERE id = bk4) AND tot = 1500, 'S12 stored payments must equal final_amount, got ' || tot;
      DELETE FROM package_redemptions WHERE booking_id = bk4;
    END;
    DELETE FROM package_redemptions WHERE package_id = PK2 AND booking_id = bk;
  END LOOP;
  RAISE NOTICE 'ZNLY-691 voucher / referral / atomic package cases PASSED';
END $$;

DO $$
DECLARE f text; n int;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.record_booking_payment(uuid,jsonb,uuid,text,numeric)', 'public.checkout_booking_with_products(uuid,jsonb,jsonb,text,text,jsonb,numeric)', 'public.record_group_payment(jsonb)', 'public.record_membership_payment(uuid,numeric,text,numeric)', 'public.redeem_package_session(uuid,uuid,uuid,text,text,numeric,numeric,uuid,text)', 'public.record_referral_wallet_payment(uuid,numeric,text,numeric)', 'public.redeem_referral_voucher(uuid,uuid,numeric)', 'public.record_voucher_wallet_payment(uuid,uuid,numeric,text,numeric)', 'public.record_voucher_wallet_payment_pooled(uuid,numeric,text,numeric)'] LOOP
    ASSERT NOT has_function_privilege('anon', f, 'EXECUTE'), 'G1 anon must not execute ' || f;
    ASSERT NOT has_function_privilege('public', f, 'EXECUTE'), 'G1 PUBLIC must not execute ' || f;
    ASSERT has_function_privilege('authenticated', f, 'EXECUTE'), 'G2 authenticated can execute ' || f;
    ASSERT has_function_privilege('service_role', f, 'EXECUTE'), 'G2 service_role can execute ' || f;
  END LOOP;
  SELECT count(*) INTO n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('record_booking_payment', 'checkout_booking_with_products', 'record_group_payment', 'record_membership_payment', 'redeem_package_session', 'record_referral_wallet_payment', 'redeem_referral_voucher', 'record_voucher_wallet_payment', 'record_voucher_wallet_payment_pooled');
  ASSERT n = 9, 'G3 exactly one overload of each, got ' || n;
END $$;
SELECT 'ZNLY-691 ALL PASSED' AS result;
ROLLBACK;
