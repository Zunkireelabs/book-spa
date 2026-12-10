-- ZNLY-618 (migration 493): a wallet / voucher / membership payment can never push a booking past its price, in every tax mode.
-- The check is the same "remaining due" record_booking_payment uses: final_amount - SUM(payments). It lives in the payment functions (not a trigger
-- on payments), so a checkout that legitimately collects more than final_amount (VAT add-on: tax and products on top) still settles.
-- Scratch / CI database only. ONE transaction, ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ618P test fixture', true);
INSERT INTO organizations (id, name, code, slug, settings) VALUES ('61900000-0000-0000-0000-00000000000a', 'ZZ618P Org', 'ZZ618PA', 'zz618p-org',
  '{"billing_enabled": true, "billing_legal_name": "ZZ618P Pvt Ltd", "billing_pan": "123456789", "billing_tax_mode": "inclusive", "billing_vat_rate": 13}'::jsonb);
INSERT INTO branches (id, name, org_id) VALUES ('61900000-0000-0000-0000-0000000000a1', 'ZZ618P Branch', '61900000-0000-0000-0000-00000000000a');
INSERT INTO rooms (id, branch_id, name, capacity) VALUES ('61900000-0000-0000-0000-0000000e0001', '61900000-0000-0000-0000-0000000000a1', 'ZZ618P Room', 9);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id) VALUES ('61900000-0000-0000-0000-0000000f0001', 'ZZ618P Massage', 60, 1000, '61900000-0000-0000-0000-00000000000a');
INSERT INTO auth.users (id, email) VALUES ('61900000-0000-0000-0000-000000000101', 'zz618p-admin@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access)
  VALUES ('61900000-0000-0000-0000-000000000101', 'zz618p-admin@example.test', 'ZZ618P Admin', 'admin', '61900000-0000-0000-0000-0000000000a1', '61900000-0000-0000-0000-00000000000a', 'email');
INSERT INTO customers (id, org_id, branch_id, full_name, phone) VALUES ('61900000-0000-0000-0000-0000000c0001', '61900000-0000-0000-0000-00000000000a', '61900000-0000-0000-0000-0000000000a1', 'ZZ618P Guest', '9800000619');
INSERT INTO membership_tiers (id, org_id, name, advance_amount, code_prefix) VALUES ('61900000-0000-0000-0000-0000000d0001', '61900000-0000-0000-0000-00000000000a', 'ZZ618P Gold', 5000, 'ZP');
INSERT INTO memberships (id, org_id, customer_id, tier_id) VALUES ('61900000-0000-0000-0000-0000000a0001', '61900000-0000-0000-0000-00000000000a', '61900000-0000-0000-0000-0000000c0001', '61900000-0000-0000-0000-0000000d0001');
INSERT INTO membership_transactions (membership_id, org_id, kind, amount, payment_mode) VALUES ('61900000-0000-0000-0000-0000000a0001', '61900000-0000-0000-0000-00000000000a', 'deposit', 9000, 'Cash');   -- the balance is the sum of its transactions
-- five bookings (final 1000) of the same guest, one per day
INSERT INTO bookings (id, branch_id, room_id, service_id, service_duration_snapshot, service_price_snapshot, service_name_snapshot, customer_id, customer_name, customer_phone,
                      date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, created_by, status)
SELECT ('61900000-0000-0000-0000-0000000b000' || n)::uuid, '61900000-0000-0000-0000-0000000000a1', '61900000-0000-0000-0000-0000000e0001', '61900000-0000-0000-0000-0000000f0001',
       60, 1000, 'ZZ618P Massage', '61900000-0000-0000-0000-0000000c0001', 'ZZ618P Guest', '9800000619', current_date - 10 + n, '11:00', '12:00',
       ((current_date - 10 + n) + time '11:00') AT TIME ZONE 'Asia/Kathmandu', ((current_date - 10 + n) + time '12:00') AT TIME ZONE 'Asia/Kathmandu',
       1000, 1000, '61900000-0000-0000-0000-000000000101', 'Confirmed'::booking_status
FROM generate_series(1, 5) n;
COMMIT;

CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('61900000-0000-0000-0000-0000000b000' || n)::uuid $$;
CREATE FUNCTION pg_temp.set_mode(m text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  EXECUTE 'RESET ROLE';
  ALTER TABLE organizations DISABLE TRIGGER trg_org_billing_no_addon;   -- ZNLY-218 refuses addon: the money rules of an add-on tenant are still tested
  UPDATE organizations SET settings = jsonb_set(settings, '{billing_tax_mode}', to_jsonb(m)) WHERE id = '61900000-0000-0000-0000-00000000000a';
  ALTER TABLE organizations ENABLE TRIGGER trg_org_billing_no_addon;
  EXECUTE 'SET LOCAL ROLE authenticated';
END $f$;
-- Pay from the membership wallet as the signed-in admin; returns the refusal text, or 'ok'.
CREATE FUNCTION pg_temp.pay(bk int, amt numeric) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM public.record_membership_payment(pg_temp.b(bk), amt);
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM;
END $f$;

BEGIN;
SELECT set_config('request.jwt.claims', '{"sub":"61900000-0000-0000-0000-000000000101","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE r text; m text; n int := 0;
BEGIN
  -- Same rules in the inclusive and none tax modes (booking 1 and 2): a stale amount above the due is refused, the due settles, nothing more is taken.
  FOREACH m IN ARRAY ARRAY['inclusive', 'none'] LOOP
    n := n + 1;
    PERFORM pg_temp.set_mode(m);
    r := pg_temp.pay(n, 1500);
    ASSERT r LIKE 'OVERPAYMENT_PRICE_CHANGED%', m || ': 1,500 on a 1,000 booking must be refused, got ' || r;
    ASSERT r NOT LIKE '%1500%' AND r NOT LIKE '%1000%', m || ': the refusal names no amount';
    ASSERT pg_temp.pay(n, 600) = 'ok', m || ': 600 is within the due';
    r := pg_temp.pay(n, 500);
    ASSERT r LIKE 'OVERPAYMENT_PRICE_CHANGED%', m || ': 500 when 400 is due must be refused, got ' || r;
    ASSERT pg_temp.pay(n, 400) = 'ok', m || ': exactly the rest settles';
    ASSERT (SELECT payment_status FROM bookings WHERE id = pg_temp.b(n)) = 'paid', m || ': settled';
    ASSERT (SELECT SUM(amount) FROM payments WHERE booking_id = pg_temp.b(n)) = 1000, m || ': exactly the price was taken';
    r := pg_temp.pay(n, 1);
    ASSERT r LIKE 'OVERPAYMENT_PRICE_CHANGED%', m || ': nothing is due after it is paid, got ' || r;
  END LOOP;

  -- The stale-wallet case itself: the price is lowered after the screen showed 1,000 (booking 3 -> 600 due after a 400 payment elsewhere is the same rule).
  RESET ROLE;
  UPDATE bookings SET discount_amount = 400, discount_status = 'approved', discount_approved_by = '61900000-0000-0000-0000-000000000101', final_amount = 600 WHERE id = pg_temp.b(3);
  SET LOCAL ROLE authenticated;
  ASSERT pg_temp.pay(3, 1000) LIKE 'OVERPAYMENT_PRICE_CHANGED%', 'S1 the old 1,000 after the price became 600 is refused';
  ASSERT pg_temp.pay(3, 600) = 'ok', 'S1 the new price settles';

  -- VAT add-on tenant: the checkout collects the price + tax + products (1,195 cash on a 1,000 booking, as znly-207 builds it). That row is written by the cash
  -- path, never refused (the due-check sits only in the wallet functions), and the booking settles; a wallet amount on top of it is refused.
  PERFORM pg_temp.set_mode('addon');
  RESET ROLE;
  INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (pg_temp.b(4), 1195, 'Cash', '61900000-0000-0000-0000-000000000101');
  ASSERT (SELECT payment_status FROM bookings WHERE id = pg_temp.b(4)) = 'paid', 'V1 an add-on VAT checkout settles';
  SET LOCAL ROLE authenticated;
  ASSERT pg_temp.pay(4, 50) LIKE 'OVERPAYMENT_PRICE_CHANGED%', 'V2 a wallet amount on a settled add-on booking is refused';
  -- an add-on booking whose wallet pays within the price still works
  ASSERT pg_temp.pay(5, 1000) = 'ok', 'V3 an add-on booking can be paid from the wallet up to its price';
  RESET ROLE;
  ASSERT (SELECT payment_status FROM bookings WHERE id = pg_temp.b(5)) = 'paid', 'V3 settled';
  RAISE NOTICE 'wallet payments never pass the price, in every tax mode';
END $$;
ROLLBACK;
\echo 'ZNLY-618 pay: ALL PASSED'
