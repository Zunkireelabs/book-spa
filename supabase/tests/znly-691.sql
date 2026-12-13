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

-- the price moves on "another device": a base-price change, done as the table owner (the trigger keeps final_amount = base - discount)
CREATE FUNCTION pg_temp.reprice(b int, price numeric) RETURNS void LANGUAGE sql AS $$
  UPDATE bookings SET base_amount = price, final_amount = price WHERE id = ('69100000-0000-0000-0000-0000000b000' || b)::uuid $$;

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
  UPDATE bookings SET base_amount = 1300, final_amount = 1300 WHERE id = w;   -- another device raised the price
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
DO $$
DECLARE f text; n int;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.record_booking_payment(uuid,jsonb,uuid,text,numeric)', 'public.checkout_booking_with_products(uuid,jsonb,jsonb,text,text,jsonb,numeric)', 'public.record_group_payment(jsonb)'] LOOP
    ASSERT NOT has_function_privilege('anon', f, 'EXECUTE'), 'G1 anon must not execute ' || f;
    ASSERT NOT has_function_privilege('public', f, 'EXECUTE'), 'G1 PUBLIC must not execute ' || f;
    ASSERT has_function_privilege('authenticated', f, 'EXECUTE'), 'G2 authenticated can execute ' || f;
    ASSERT has_function_privilege('service_role', f, 'EXECUTE'), 'G2 service_role can execute ' || f;
  END LOOP;
  SELECT count(*) INTO n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('record_booking_payment', 'checkout_booking_with_products', 'record_group_payment');
  ASSERT n = 3, 'G3 exactly one overload of each, got ' || n;
END $$;
SELECT 'ZNLY-691 ALL PASSED' AS result;
ROLLBACK;
