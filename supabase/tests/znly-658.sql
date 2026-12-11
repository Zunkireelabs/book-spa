-- ZNLY-658 (migration 500): payment-status probe closed, waitlist scope refuses NULL, line-edit context returns the service name.
-- Local DB only, everything rolled back. Makes its own orgs, logins, bookings and waitlist entry (a fresh CI database has no seed rows).
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/znly-658.sql      (last line: ALL PASSED)
-- Logins: 01 staff of A, prices hidden · 02 admin of A · 03 staff of B with NO branch · 04 staff of B (branch B1) · 05 admin of B, no branch · 06 staff of A
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.try(q text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN EXECUTE q; RETURN ''; EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END $f$;
GRANT EXECUTE ON FUNCTION pg_temp.try(text) TO PUBLIC;
-- payment_status as the table owner sees it (a hidden-price login reads bookings_safe, not the base table)
CREATE FUNCTION pg_temp.pay_status(b uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS $f$ SELECT payment_status FROM public.bookings WHERE id = b $f$;
GRANT EXECUTE ON FUNCTION pg_temp.pay_status(uuid) TO PUBLIC;
CREATE FUNCTION pg_temp.as_login(n int) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN PERFORM set_config('request.jwt.claims', json_build_object('sub', ('65800000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0')), 'role', 'authenticated')::text, true); END $f$;
GRANT EXECUTE ON FUNCTION pg_temp.as_login(int) TO PUBLIC;

INSERT INTO organizations (id, name, code, slug) VALUES
  ('65800000-0000-0000-0000-00000000000a', 'ZZ658 A', 'ZZ658A', 'zz658-a'), ('65800000-0000-0000-0000-00000000000b', 'ZZ658 B', 'ZZ658B', 'zz658-b');
INSERT INTO branches (id, name, org_id) VALUES
  ('65800000-0000-0000-0000-0000000000a1', 'ZZ658 A1', '65800000-0000-0000-0000-00000000000a'), ('65800000-0000-0000-0000-0000000000b1', 'ZZ658 B1', '65800000-0000-0000-0000-00000000000b');
INSERT INTO auth.users (id, email) SELECT ('65800000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'zz658-u' || n || '@example.test' FROM generate_series(1, 6) n;
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, can_view_prices)
SELECT ('65800000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'zz658-u' || n || '@example.test', 'ZZ658 U' || n,
       (CASE WHEN n IN (2, 5) THEN 'admin' ELSE 'staff' END)::user_role,
       (CASE WHEN n IN (1, 2, 6) THEN '65800000-0000-0000-0000-0000000000a1' WHEN n = 4 THEN '65800000-0000-0000-0000-0000000000b1' END)::uuid,
       (CASE WHEN n IN (1, 2, 6) THEN '65800000-0000-0000-0000-00000000000a' ELSE '65800000-0000-0000-0000-00000000000b' END)::uuid, 'email', n <> 1
FROM generate_series(1, 6) n;
INSERT INTO user_branches (user_id, branch_id) VALUES
  ('65800000-0000-0000-0000-000000000101', '65800000-0000-0000-0000-0000000000a1'), ('65800000-0000-0000-0000-000000000102', '65800000-0000-0000-0000-0000000000a1'),
  ('65800000-0000-0000-0000-000000000106', '65800000-0000-0000-0000-0000000000a1'), ('65800000-0000-0000-0000-000000000104', '65800000-0000-0000-0000-0000000000b1');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id) VALUES ('65800000-0000-0000-0000-0000000f0001', 'Classic Manicure', 60, 3000, '65800000-0000-0000-0000-00000000000a');
INSERT INTO waitlist_entries (id, org_id, branch_id, customer_name, customer_phone, notes) VALUES
  ('65800000-0000-0000-0000-0000000e0001', '65800000-0000-0000-0000-00000000000a', '65800000-0000-0000-0000-0000000000a1', 'Anisha Thakuri', '+9779801000001', 'Call after 5');
SET LOCAL session_replication_role = replica;   -- plain rows, no triggers: three confirmed, unpaid NPR 3000 bookings in A1
INSERT INTO bookings (id, branch_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, customer_name, customer_phone, booking_number,
                      date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, status, payment_status)
SELECT ('65800000-0000-0000-0000-0000000b000' || k)::uuid, '65800000-0000-0000-0000-0000000000a1', '65800000-0000-0000-0000-0000000f0001', 'Classic Manicure', 60, 3000,
       'ZZ658 c' || k, '980006580' || k, 'BK-ZZ658-' || k, d, make_time(9 + k, 0, 0), make_time(10 + k, 0, 0),
       (d + make_time(9 + k, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', (d + make_time(10 + k, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', 3000, 3000, 'Confirmed', 'unpaid'
FROM generate_series(1, 3) k, (SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date AS d) t;
SET LOCAL session_replication_role = origin;

DO $$
DECLARE
  b1 uuid := '65800000-0000-0000-0000-0000000b0001'; b2 uuid := '65800000-0000-0000-0000-0000000b0002'; b3 uuid := '65800000-0000-0000-0000-0000000b0003';
  wl uuid := '65800000-0000-0000-0000-0000000e0001';
  e text; s text; j jsonb; n int;
BEGIN
  -- 1b. a hidden-price staff login collects at checkout (record_booking_payment, definer) and the payment trigger sets the status
  PERFORM pg_temp.as_login(1);
  SET LOCAL ROLE authenticated;
  ASSERT public.caller_hides_prices(), 'fixture: login 01 has prices hidden';
  PERFORM public.record_booking_payment(b1, '[{"amount": 1000, "payment_mode": "Cash"}]'::jsonb, gen_random_uuid());
  ASSERT pg_temp.pay_status(b1) = 'partial', 'P1 part payment -> partial';
  PERFORM public.record_booking_payment(b1, '[{"amount": 2000, "payment_mode": "Cash"}]'::jsonb, gen_random_uuid());
  ASSERT pg_temp.pay_status(b1) = 'paid', 'P2 the rest -> paid';
  PERFORM public.record_booking_payment(b2, '[{"amount": 1500, "payment_mode": "Cash"}]'::jsonb, gen_random_uuid());
  ASSERT pg_temp.pay_status(b2) = 'partial', 'P3 b2 part paid';
  -- a hidden-price login cannot PATCH the base table at all (restrictive SELECT policy: the UPDATE sees no row), so it never reaches the invoker guard
  UPDATE public.bookings SET payment_status = 'paid' WHERE id = b2;
  ASSERT pg_temp.pay_status(b2) = 'partial', 'P4 hidden-price PATCH touched nothing';
  -- the invoker guard path (runs as authenticated, calls the definer sum inside the trigger): staff applyDiscount that settles it, payment_status=paid
  PERFORM pg_temp.as_login(6);
  e := pg_temp.try(format('UPDATE public.bookings SET discount_amount = 1500, discount_reason = %L, discount_status = %L, discount_approved_by = %L, payment_status = %L WHERE id = %L',
                          'r', 'approved', '65800000-0000-0000-0000-000000000106', 'paid', b2));
  ASSERT e = '', 'P5 applyDiscount -> paid passes the guard (true sum seen): ' || e;
  ASSERT pg_temp.pay_status(b2) = 'paid', 'P6 b2 paid';

  -- 1c. the 639 guard still refuses a forged payment_status PATCH (same staff login)
  e := pg_temp.try(format('UPDATE public.bookings SET payment_status = %L WHERE id = %L', 'paid', b3));
  ASSERT e LIKE 'PAYMENT_STATUS_PROTECTED%', 'G1 forged paid on an unpaid booking: ' || e;
  ASSERT pg_temp.pay_status(b3) = 'unpaid', 'G2 b3 still unpaid';

  -- 1a. the direct RPC gives no answer: own org, another org's login, anon
  s := public.booking_implied_payment_status(b2, 1);
  ASSERT s IS NULL, 'R1 own-org login direct call answered: ' || coalesce(s, '');
  PERFORM pg_temp.as_login(4);
  s := public.booking_implied_payment_status(b2, 1600);
  ASSERT s IS NULL, 'R2 other-org login direct call answered: ' || coalesce(s, '');
  RESET ROLE; SET LOCAL ROLE anon;
  e := pg_temp.try(format('SELECT public.booking_implied_payment_status(%L, 1)', b2));
  ASSERT e LIKE 'permission denied%', 'R3 anon may not call it: ' || e;
  RESET ROLE;

  -- 2. waitlist: no-branch login, other-org login, other-org admin with no branch -> not found, row unchanged; own staff and admin succeed
  SET LOCAL ROLE authenticated;
  FOREACH n IN ARRAY ARRAY[3, 4, 5] LOOP
    PERFORM pg_temp.as_login(n);
    e := pg_temp.try(format('SELECT public.restricted_update_waitlist_entry(%L, %L::jsonb)', wl, '{"status": "removed", "customer_name": "Hacked", "notes": "x"}'));
    ASSERT e = 'Waitlist entry not found', 'W' || n || ' login ' || n || ' refused: ' || e;
  END LOOP;
  RESET ROLE;
  ASSERT (SELECT status = 'waiting' AND customer_name = 'Anisha Thakuri' AND notes = 'Call after 5' FROM public.waitlist_entries WHERE id = wl), 'W6 row unchanged';
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.as_login(6);
  PERFORM public.restricted_update_waitlist_entry(wl, '{"notes": "Call after 6"}'::jsonb);
  PERFORM pg_temp.as_login(2);
  PERFORM public.restricted_update_waitlist_entry(wl, '{"customer_name": "Anisha T Thakuri"}'::jsonb);
  RESET ROLE;
  ASSERT (SELECT customer_name = 'Anisha T Thakuri' AND notes = 'Call after 6' FROM public.waitlist_entries WHERE id = wl), 'W7 branch staff and admin edits landed';

  -- 3. get_line_edit_context returns the service name (sheet title "Edit Classic Manicure"), for a normal and a hidden-price login
  SET LOCAL ROLE authenticated;
  FOREACH n IN ARRAY ARRAY[6, 1] LOOP
    PERFORM pg_temp.as_login(n);
    j := public.get_line_edit_context(b3);
    ASSERT j #>> '{booking,service,name}' = 'Classic Manicure', 'L' || n || ' service name: ' || j::text;
  END LOOP;
  PERFORM pg_temp.as_login(4);
  ASSERT public.get_line_edit_context(b3) = '{"found": false}'::jsonb, 'L4 another org sees nothing';
  RESET ROLE;
  RAISE NOTICE 'ZNLY-658: all checks passed';
END $$;
ROLLBACK;
SELECT 'ALL PASSED';
