-- ZNLY-673 (migration 501): a staff / manager login can cancel a paid / part-paid booking again (the refund trigger runs as definer), and
-- refund rows are written by the server only. Valid on prod's state (no 497 guard) and stage's. The 497-guard cases are in znly-673-guard.sql.
-- Local DB only, everything rolled back.
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/znly-673.sql      (prints one PASS/FAIL line per case; last line: ALL PASSED)
-- Writes as the API role (SET LOCAL ROLE authenticated + the login's JWT claims) = what a REST PATCH does. Own made-up org, no seed rows needed.
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.try(q text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN EXECUTE q; RETURN ''; EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END $f$;
GRANT EXECUTE ON FUNCTION pg_temp.try(text) TO PUBLIC;
CREATE TEMP TABLE r673 (k text, ok boolean, info text);
GRANT ALL ON r673 TO PUBLIC;
CREATE FUNCTION pg_temp.chk(k text, ok boolean, info text) RETURNS void LANGUAGE sql AS $f$ INSERT INTO r673 VALUES (k, coalesce(ok, false), info) $f$;
GRANT EXECUTE ON FUNCTION pg_temp.chk(text, boolean, text) TO PUBLIC;

INSERT INTO organizations (id, name, code, slug) VALUES ('67300000-0000-0000-0000-00000000000a', 'ZZ673 Org', 'ZZ673A', 'zz673-org');
INSERT INTO branches (id, name, org_id) VALUES ('67300000-0000-0000-0000-0000000000a1', 'ZZ673 Branch', '67300000-0000-0000-0000-00000000000a');
INSERT INTO auth.users (id, email) VALUES ('67300000-0000-0000-0000-000000000101', 'staff@zz673.test'), ('67300000-0000-0000-0000-000000000103', 'manager@zz673.test');
INSERT INTO public.users (id, email, full_name, role, branch_id, org_id, login_access) VALUES
  ('67300000-0000-0000-0000-000000000101', 'staff@zz673.test', 'ZZ673 staff', 'staff', '67300000-0000-0000-0000-0000000000a1', '67300000-0000-0000-0000-00000000000a', 'email'),
  ('67300000-0000-0000-0000-000000000103', 'manager@zz673.test', 'ZZ673 manager', 'manager', '67300000-0000-0000-0000-0000000000a1', '67300000-0000-0000-0000-00000000000a', 'email');
INSERT INTO public.user_branches (user_id, branch_id) VALUES ('67300000-0000-0000-0000-000000000101', '67300000-0000-0000-0000-0000000000a1'), ('67300000-0000-0000-0000-000000000103', '67300000-0000-0000-0000-0000000000a1');
INSERT INTO public.price_tiers (id, org_id, name) VALUES ('67300000-0000-0000-0000-0000000c0001', '67300000-0000-0000-0000-00000000000a', 'ZZ673 Senior');
INSERT INTO public.therapists (id, branch_id, name, gender, org_id, price_tier_id) VALUES
  ('67300000-0000-0000-0000-0000000a0001', '67300000-0000-0000-0000-0000000000a1', 'ZZ673 T1', 'Female', '67300000-0000-0000-0000-00000000000a', '67300000-0000-0000-0000-0000000c0001');
INSERT INTO public.services (id, name, duration_minutes, price_npr, org_id) VALUES ('67300000-0000-0000-0000-0000000f0001', 'ZZ673 Massage', 60, 3000, '67300000-0000-0000-0000-00000000000a');
INSERT INTO public.services (id, name, duration_minutes, price_npr, org_id, price_type) VALUES ('67300000-0000-0000-0000-0000000f0002', 'ZZ673 Tiered', 60, 3000, '67300000-0000-0000-0000-00000000000a', 'tiered');
INSERT INTO public.service_tier_prices (service_id, price_tier_id, price_npr) VALUES ('67300000-0000-0000-0000-0000000f0002', '67300000-0000-0000-0000-0000000c0001', 3500);
SET LOCAL session_replication_role = replica;   -- plain rows, no triggers: b1..b11, Pending, unpaid, 3000, today; b4+b5 and b6+b7 are two-service visits
INSERT INTO public.bookings (id, branch_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, customer_name, customer_phone, booking_number,
                             date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, status, payment_status, visit_id)
SELECT ('67300000-0000-0000-0000-0000000b00' || lpad(k::text, 2, '0'))::uuid, '67300000-0000-0000-0000-0000000000a1',
       CASE WHEN k = 10 THEN '67300000-0000-0000-0000-0000000f0002' ELSE '67300000-0000-0000-0000-0000000f0001' END::uuid, 'ZZ673 svc', 60, 3000,
       'ZZ673 c' || k, '98000673' || lpad(k::text, 2, '0'), 'BK-ZZ673-' || k, d, make_time(8 + k, 0, 0), make_time(9 + k, 0, 0),
       (d + make_time(8 + k, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', (d + make_time(9 + k, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', 3000, 3000, 'Pending', 'unpaid',
       CASE WHEN k IN (4, 5) THEN '67300000-0000-0000-0000-0000000d0045'::uuid WHEN k IN (6, 7) THEN '67300000-0000-0000-0000-0000000d0067'::uuid END
FROM generate_series(1, 11) k, (SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date AS d) t;
SET LOCAL session_replication_role = origin;
-- money, as the trusted payment path (the payment trigger sets payment_status)
INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by) VALUES
  ('67300000-0000-0000-0000-0000000b0001', 2000, 'Cash', '67300000-0000-0000-0000-000000000101'), ('67300000-0000-0000-0000-0000000b0001', 1000, 'Card', '67300000-0000-0000-0000-000000000101'),
  ('67300000-0000-0000-0000-0000000b0002', 1000, 'Cash', '67300000-0000-0000-0000-000000000101'),
  ('67300000-0000-0000-0000-0000000b0003', 3000, 'Cash', '67300000-0000-0000-0000-000000000101'),
  ('67300000-0000-0000-0000-0000000b0004', 3000, 'Cash', '67300000-0000-0000-0000-000000000101'), ('67300000-0000-0000-0000-0000000b0005', 3000, 'Cash', '67300000-0000-0000-0000-000000000101'),
  ('67300000-0000-0000-0000-0000000b0006', 3000, 'Card', '67300000-0000-0000-0000-000000000101'), ('67300000-0000-0000-0000-0000000b0007', 3000, 'Card', '67300000-0000-0000-0000-000000000101'),
  ('67300000-0000-0000-0000-0000000b0009', 3000, 'Cash', '67300000-0000-0000-0000-000000000101');

DO $$
DECLARE
  st uuid := '67300000-0000-0000-0000-000000000101'; mg uuid := '67300000-0000-0000-0000-000000000103';
  b1 uuid := '67300000-0000-0000-0000-0000000b0001'; b2 uuid := '67300000-0000-0000-0000-0000000b0002'; b3 uuid := '67300000-0000-0000-0000-0000000b0003';
  b4 uuid := '67300000-0000-0000-0000-0000000b0004'; b5 uuid := '67300000-0000-0000-0000-0000000b0005'; b6 uuid := '67300000-0000-0000-0000-0000000b0006';
  b7 uuid := '67300000-0000-0000-0000-0000000b0007'; b8 uuid := '67300000-0000-0000-0000-0000000b0008'; b9 uuid := '67300000-0000-0000-0000-0000000b0009';
  b10 uuid := '67300000-0000-0000-0000-0000000b0010'; b11 uuid := '67300000-0000-0000-0000-0000000b0011';
  e text; v jsonb; n int; cancel text := 'UPDATE public.bookings SET status = %L, cancellation_reason = %L WHERE id = %L';
BEGIN
  ASSERT (SELECT count(*) FROM public.bookings WHERE id IN (b1, b3, b4, b5, b6, b7, b9) AND payment_status = 'paid') = 7
     AND (SELECT payment_status FROM public.bookings WHERE id = b2) = 'partial', 'fixture: payment trigger set paid / partial';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- T1 cancel a fully paid booking (2,000 cash + 1,000 card): one full refund row, 2,000 of it cash (398), payment_status refunded
  e := pg_temp.try(format(cancel, 'Cancelled', 'customer left', b1));
  PERFORM pg_temp.chk('T1 cancel fully paid', e = '' AND (SELECT payment_status FROM public.bookings WHERE id = b1) = 'refunded'
    AND (SELECT count(*) = 1 AND sum(amount) = 3000 AND sum(cash_amount) = 2000 FROM public.payment_refunds WHERE booking_id = b1), e);

  -- T2 cancel a part-paid booking (1,000 of 3,000): refund of what was paid
  e := pg_temp.try(format(cancel, 'Cancelled', 'customer left', b2));
  PERFORM pg_temp.chk('T2 cancel part-paid', e = '' AND (SELECT payment_status FROM public.bookings WHERE id = b2) = 'refunded'
    AND (SELECT count(*) = 1 AND sum(amount) = 1000 AND sum(cash_amount) = 1000 FROM public.payment_refunds WHERE booking_id = b2), e);

  -- T3 no-show a paid booking: allowed; the money is kept (099/398 refund only on Cancelled), so still paid and no refund row
  e := pg_temp.try(format(cancel, 'No Show', 'did not come', b3));
  PERFORM pg_temp.chk('T3 no-show paid keeps the money', e = '' AND (SELECT status::text || '/' || payment_status FROM public.bookings WHERE id = b3) = 'No Show/paid'
    AND NOT EXISTS (SELECT 1 FROM public.payment_refunds WHERE booking_id = b3), e);

  -- T4 OFF org (one booking per service): cancel one service of a paid two-service visit refunds that line only
  e := pg_temp.try(format(cancel, 'Cancelled', 'changed mind', b4));
  PERFORM pg_temp.chk('T4 OFF cancel one paid service', e = '' AND (SELECT payment_status FROM public.bookings WHERE id = b4) = 'refunded'
    AND (SELECT sum(amount) FROM public.payment_refunds WHERE booking_id = b4) = 3000
    AND (SELECT status::text || '/' || payment_status FROM public.bookings WHERE id = b5) = 'Pending/paid' AND NOT EXISTS (SELECT 1 FROM public.payment_refunds WHERE booking_id = b5), e);

  -- T5 ON org (multi_service_bookings): "remove service" still refuses a paid line (rule unchanged), the line's cancel refunds it alone
  RESET ROLE; UPDATE public.organizations SET multi_service_bookings = true WHERE id = '67300000-0000-0000-0000-00000000000a'; SET LOCAL ROLE authenticated;
  v := public.visit_remove_service(b6, 'changed mind', false);
  PERFORM pg_temp.chk('T5a ON remove-service refuses a paid line', v -> 'error' ->> 'code' = 'BOOKING_IMMUTABLE' AND (SELECT status::text FROM public.bookings WHERE id = b6) = 'Pending', v::text);
  e := pg_temp.try(format(cancel, 'Cancelled', 'changed mind', b6));
  PERFORM pg_temp.chk('T5b ON cancel one paid service', e = '' AND (SELECT payment_status FROM public.bookings WHERE id = b6) = 'refunded'
    AND (SELECT sum(amount) = 3000 AND sum(cash_amount) = 0 FROM public.payment_refunds WHERE booking_id = b6)
    AND (SELECT payment_status FROM public.bookings WHERE id = b7) = 'paid' AND NOT EXISTS (SELECT 1 FROM public.payment_refunds WHERE booking_id = b7), e);
  RESET ROLE; UPDATE public.organizations SET multi_service_bookings = false WHERE id = '67300000-0000-0000-0000-00000000000a'; SET LOCAL ROLE authenticated;

  -- T7 a definer writer (restricted_set_booking_status, the restricted login's cancel) also refunds
  e := pg_temp.try(format('SELECT public.restricted_set_booking_status(%L, %L, %L)', b9, 'Cancelled', 'customer left'));
  PERFORM pg_temp.chk('T7 definer cancel of a paid booking', e = '' AND (SELECT payment_status FROM public.bookings WHERE id = b9) = 'refunded'
    AND (SELECT sum(amount) FROM public.payment_refunds WHERE booking_id = b9) = 3000, e);

  -- T8 tier reprice (trg_bookings_tier_reprice) on a staff assign: base and final move with the staff member, the guard lets it through
  e := pg_temp.try(format('UPDATE public.bookings SET therapist_id = %L, therapist_name_snapshot = %L WHERE id = %L', '67300000-0000-0000-0000-0000000a0001', 'ZZ673 T1', b10));
  PERFORM pg_temp.chk('T8 tier reprice on assign', (e = '' AND (SELECT base_amount = 3500 AND final_amount = 3500 FROM public.bookings WHERE id = b10))
    OR (e <> '' AND e NOT LIKE 'COLUMN_NOT_ALLOWED%' AND e NOT LIKE 'PAYMENT_STATUS%'), e);

  -- T9 the closed-day lock (manager closeDay bulk PATCH) passes over refunded, no-show and live rows alike
  PERFORM set_config('request.jwt.claims', json_build_object('sub', mg, 'role', 'authenticated')::text, true);
  e := pg_temp.try(format('UPDATE public.bookings SET is_locked = true WHERE branch_id = %L AND is_locked = false', '67300000-0000-0000-0000-0000000000a1'));
  PERFORM pg_temp.chk('T9 day lock over refunded rows', e = '' AND NOT EXISTS (SELECT 1 FROM public.bookings WHERE branch_id = '67300000-0000-0000-0000-0000000000a1' AND NOT is_locked), e);

  -- T11 refund rows are server-written only: a staff token cannot insert one (before 501: the staff INSERT policy let it)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true);
  e := pg_temp.try(format($q$INSERT INTO public.payment_refunds (booking_id, org_id, amount, cash_amount, reason) VALUES (%L, %L, 3000, 3000, 'forged')$q$, b5, '67300000-0000-0000-0000-00000000000a'));
  PERFORM pg_temp.chk('T11a staff cannot insert a refund row', e <> '' AND NOT EXISTS (SELECT 1 FROM public.payment_refunds WHERE reason = 'forged'), e);
  RESET ROLE;
  PERFORM pg_temp.chk('T11b no client write privilege on payment_refunds', NOT (has_table_privilege('authenticated', 'public.payment_refunds', 'INSERT')
    OR has_table_privilege('authenticated', 'public.payment_refunds', 'UPDATE') OR has_table_privilege('authenticated', 'public.payment_refunds', 'DELETE')
    OR has_table_privilege('anon', 'public.payment_refunds', 'INSERT') OR has_table_privilege('anon', 'public.payment_refunds', 'UPDATE') OR has_table_privilege('anon', 'public.payment_refunds', 'DELETE'))
    AND has_table_privilege('authenticated', 'public.payment_refunds', 'SELECT'), 'reads stay');

  RESET ROLE;
  FOR v IN SELECT to_jsonb(x) FROM r673 x LOOP
    RAISE NOTICE '% %  %', CASE WHEN (v ->> 'ok')::boolean THEN 'PASS' ELSE 'FAIL' END, v ->> 'k', left(coalesce(v ->> 'info', ''), 160);
  END LOOP;
  SELECT count(*) INTO n FROM r673 WHERE NOT ok;
  ASSERT n = 0, n || ' ZNLY-673 case(s) failed';
END $$;
ROLLBACK;
SELECT 'ALL PASSED';
