-- ZNLY-515: migration 470 (get_dashboard stops computing branches[].needs). ONE transaction, ROLLS BACK. Own fixtures (a fresh CI database has none).
--   a Pending booking today (it WOULD have counted as a need) paid Cash 1000 + Khalti 500, and a 300 refund paid back by card (cash_amount 0)
--   => branches[] has no `needs`, every other branch key and the money are there; cash_expected = cash in - CASH refunds = 1000 (migration 453 kept, not 700)
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO organizations (id, name, code, slug) VALUES ('51500000-0000-0000-0000-00000000000a', 'ZZ515 Org', 'ZZ515A', 'zz515-org');
INSERT INTO branches (id, name, org_id) VALUES ('51500000-0000-0000-0000-0000000000a1', 'ZZ515 Branch', '51500000-0000-0000-0000-00000000000a');
INSERT INTO auth.users (id, email) VALUES ('51500000-0000-0000-0000-000000000101', 'zz515-admin@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access)
  VALUES ('51500000-0000-0000-0000-000000000101', 'zz515-admin@example.test', 'ZZ515 Admin', 'admin', '51500000-0000-0000-0000-0000000000a1', '51500000-0000-0000-0000-00000000000a', 'email');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id) VALUES ('51500000-0000-0000-0000-0000000f0001', 'ZZ515 Massage', 60, 1500, '51500000-0000-0000-0000-00000000000a');
INSERT INTO bookings (id, branch_id, service_id, service_duration_snapshot, service_price_snapshot, service_name_snapshot, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, created_by, status)
VALUES ('51500000-0000-0000-0000-0000000b0001', '51500000-0000-0000-0000-0000000000a1', '51500000-0000-0000-0000-0000000f0001', 60, 1500, 'ZZ515 Massage', 'ZZ515 c', '9800000515',
        (now() AT TIME ZONE 'Asia/Kathmandu')::date, '11:00', '12:00', now(), now() + interval '1 hour', 1500, 1500, '51500000-0000-0000-0000-000000000101', 'Pending');
INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES
  ('51500000-0000-0000-0000-0000000b0001', 1000, 'Cash', '51500000-0000-0000-0000-000000000101'),
  ('51500000-0000-0000-0000-0000000b0001', 500, 'Khalti', '51500000-0000-0000-0000-000000000101');
INSERT INTO payment_refunds (booking_id, org_id, amount, cash_amount) VALUES ('51500000-0000-0000-0000-0000000b0001', '51500000-0000-0000-0000-00000000000a', 300, 0);

SELECT set_config('request.jwt.claims', '{"sub":"51500000-0000-0000-0000-000000000101","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE r jsonb; m jsonb; b jsonb;
BEGIN
  r := public.get_dashboard(ARRAY['51500000-0000-0000-0000-0000000000a1'::uuid], (now() AT TIME ZONE 'Asia/Kathmandu')::date);
  m := r->'money';
  ASSERT jsonb_array_length(r->'branches') = 1, 'one branch row, got ' || coalesce(jsonb_array_length(r->'branches'), -1);
  b := r->'branches'->0;
  ASSERT NOT (b ? 'needs'), 'branches[] has no needs key (migration 470): ' || b::text;
  ASSERT b ? 'branch_id' AND b ? 'name' AND b ? 'revenue' AND b ? 'unpaid' AND b ? 'bookings', 'the other branch keys are still there: ' || b::text;
  ASSERT (m->'by_method'->>'Cash')::numeric = 1000 AND (m->'by_method'->>'Khalti')::numeric = 500, 'money in by method: ' || (m->'by_method')::text;
  ASSERT (m->>'refunds')::numeric = 300, 'refunds 300, got ' || (m->>'refunds');
  ASSERT (m->>'taken')::numeric = 1200, 'taken = 1500 - 300, got ' || (m->>'taken');
  ASSERT (m->>'cash_refunds')::numeric = 0, 'a card refund is not a cash refund, got ' || coalesce(m->>'cash_refunds', 'missing');
  ASSERT (m->>'cash_expected')::numeric = 1000, 'cash expected = cash in 1000 - cash refunds 0 (migration 453 kept), got ' || (m->>'cash_expected');
END $$;
RESET ROLE;
DO $$ BEGIN
  ASSERT position('-- needs someone' IN pg_get_functiondef('public._get_dashboard_unmasked(uuid[], date)'::regprocedure)) = 0, 'the needs block is gone from the definition';
  ASSERT EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '470'), 'migration 470 is recorded';
END $$;
SELECT 'znly-515: PASS';
ROLLBACK;
