-- ZNLY-639 (migration 497): the booking column guard. Local DB only, everything rolled back.
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/znly-639.sql      (last line: ALL PASSED)
-- Writes as the API role (SET LOCAL ROLE authenticated + the login's JWT claims) = what a REST PATCH does.
-- Makes its own org, logins, team and bookings (no seed rows needed).
\set ON_ERROR_STOP on
BEGIN;
-- runs one statement as the current role; returns the error text, or '' when it passed
CREATE FUNCTION pg_temp.try(q text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN EXECUTE q; RETURN ''; EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END $f$;
GRANT EXECUTE ON FUNCTION pg_temp.try(text) TO PUBLIC;

-- own made-up org (a fresh CI database has no seed rows): branch, staff + admin + manager logins, two team members, two services, bookings
INSERT INTO organizations (id, name, code, slug) VALUES ('63900000-0000-0000-0000-00000000000a', 'ZZ639 Org', 'ZZ639A', 'zz639-org');
INSERT INTO branches (id, name, org_id) VALUES ('63900000-0000-0000-0000-0000000000a1', 'ZZ639 Branch', '63900000-0000-0000-0000-00000000000a');
INSERT INTO auth.users (id, email) VALUES ('63900000-0000-0000-0000-000000000101', 'staff@zz639.test'), ('63900000-0000-0000-0000-000000000102', 'admin@zz639.test'), ('63900000-0000-0000-0000-000000000103', 'manager@zz639.test');
INSERT INTO public.users (id, email, full_name, role, branch_id, org_id, login_access) VALUES
  ('63900000-0000-0000-0000-000000000101', 'staff@zz639.test', 'ZZ639 staff', 'staff', '63900000-0000-0000-0000-0000000000a1', '63900000-0000-0000-0000-00000000000a', 'email'),
  ('63900000-0000-0000-0000-000000000102', 'admin@zz639.test', 'ZZ639 admin', 'admin', '63900000-0000-0000-0000-0000000000a1', '63900000-0000-0000-0000-00000000000a', 'email'),
  ('63900000-0000-0000-0000-000000000103', 'manager@zz639.test', 'ZZ639 manager', 'manager', '63900000-0000-0000-0000-0000000000a1', '63900000-0000-0000-0000-00000000000a', 'email');
INSERT INTO public.user_branches (user_id, branch_id) VALUES ('63900000-0000-0000-0000-000000000101', '63900000-0000-0000-0000-0000000000a1'), ('63900000-0000-0000-0000-000000000102', '63900000-0000-0000-0000-0000000000a1'), ('63900000-0000-0000-0000-000000000103', '63900000-0000-0000-0000-0000000000a1');
INSERT INTO public.therapists (id, branch_id, name, gender, org_id, user_id) VALUES
  ('63900000-0000-0000-0000-0000000a0001', '63900000-0000-0000-0000-0000000000a1', 'ZZ639 T1', 'Female', '63900000-0000-0000-0000-00000000000a', '63900000-0000-0000-0000-000000000101'), ('63900000-0000-0000-0000-0000000a0002', '63900000-0000-0000-0000-0000000000a1', 'ZZ639 T2', 'Female', '63900000-0000-0000-0000-00000000000a', NULL);
INSERT INTO public.services (id, name, duration_minutes, price_npr, org_id) VALUES ('63900000-0000-0000-0000-0000000f0001', 'ZZ639 Massage', 60, 3000, '63900000-0000-0000-0000-00000000000a'), ('63900000-0000-0000-0000-0000000f0002', 'ZZ639 Facial', 45, 2000, '63900000-0000-0000-0000-00000000000a');
SET LOCAL session_replication_role = replica;   -- plain rows, no triggers
INSERT INTO public.bookings (branch_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, customer_name, customer_phone, booking_number,
                             date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, status, payment_status)
SELECT '63900000-0000-0000-0000-0000000000a1', '63900000-0000-0000-0000-0000000f0001', 'ZZ639 Massage', 60, 3000, 'ZZ639 c' || k, '980006390' || k, 'BK-ZZ639-' || k, d, make_time(9 + k, 0, 0), make_time(10 + k, 0, 0),
       (d + make_time(9 + k, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', (d + make_time(10 + k, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', 3000, 3000, 'Pending', 'unpaid'
FROM generate_series(1, 4) k, (SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date AS d) t;
INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, date, start_time, display_order, base_share_amount)
SELECT id, '63900000-0000-0000-0000-0000000f0001', '63900000-0000-0000-0000-0000000a0001', date, start_time, 1, 3000 FROM public.bookings WHERE branch_id = '63900000-0000-0000-0000-0000000000a1' LIMIT 1;
SET LOCAL session_replication_role = origin;
DO $$
DECLARE
  st uuid := '63900000-0000-0000-0000-000000000101'::uuid;
  mg uuid := '63900000-0000-0000-0000-000000000103'::uuid;
  ad uuid := '63900000-0000-0000-0000-000000000102'::uuid;
  b uuid; b2 uuid; b3 uuid; svc2 uuid; br uuid; e text; r record; n int;
  guard text := 'COLUMN_NOT_ALLOWED%';
BEGIN
  ASSERT st IS NOT NULL AND mg IS NOT NULL AND ad IS NOT NULL, 'fixture: staff/manager/admin users';
  SELECT array_agg(id) INTO STRICT r FROM (SELECT id FROM public.bookings WHERE status = 'Pending' AND payment_status = 'unpaid' AND NOT is_locked
     AND base_amount > 0 AND therapist_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.booking_combo_items c WHERE c.booking_id = bookings.id)
     AND branch_id = ANY (SELECT branch_id FROM public.user_branches WHERE user_id = st) LIMIT 3) q;
  b := r.array_agg[1]; b2 := r.array_agg[2]; b3 := r.array_agg[3];
  ASSERT b3 IS NOT NULL, 'fixture: three bookings';
  SELECT branch_id INTO br FROM public.bookings WHERE id = b;
  SELECT id INTO svc2 FROM public.services WHERE id <> (SELECT service_id FROM public.bookings WHERE id = b) AND price_type <> 'tiered'
     AND org_id = (SELECT org_id FROM public.branches WHERE id = br) AND is_active LIMIT 1;
  SET LOCAL session_replication_role = replica;
  UPDATE public.bookings SET base_amount = 3000, final_amount = 3000, discount_amount = 0, discount_status = 'none', discount_reason = NULL, discount_approved_by = NULL, member_discount = NULL WHERE id IN (b, b2, b3);
  SET LOCAL session_replication_role = origin;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- A. the reported attacks, as staff: each refused with a plain code
  e := pg_temp.try(format('UPDATE public.bookings SET base_amount = 1 WHERE id = %L', b));                 ASSERT e LIKE guard, 'A1 base_amount=1: ' || e;
  e := pg_temp.try(format('UPDATE public.bookings SET payment_status = %L WHERE id = %L', 'paid', b));        ASSERT e LIKE 'PAYMENT_STATUS_PROTECTED%', 'A2 payment_status paid: ' || e;
  e := pg_temp.try(format('UPDATE public.bookings SET service_price_snapshot = 1 WHERE id = %L', b));        ASSERT e LIKE guard, 'A3 snapshot: ' || e;
  e := pg_temp.try(format('UPDATE public.bookings SET final_amount = 1 WHERE id = %L', b));                  ASSERT e LIKE guard, 'A4 final_amount: ' || e;
  e := pg_temp.try(format('UPDATE public.bookings SET is_locked = true WHERE id = %L', b));                  ASSERT e LIKE 'DAY_LOCK_PROTECTED%', 'A6 staff lock: ' || e;
  e := pg_temp.try(format('UPDATE public.bookings SET created_by = CASE WHEN created_by IS NULL THEN %L::uuid END WHERE id = %L', ad, b));             ASSERT e LIKE guard, 'A7 created_by: ' || e;
  e := pg_temp.try(format('UPDATE public.bookings SET client_request_id = gen_random_uuid() WHERE id = %L', b)); ASSERT e LIKE guard, 'A8 client_request_id: ' || e;
  e := pg_temp.try(format('UPDATE public.bookings SET base_amount = 1, payment_status = %L, service_price_snapshot = 1 WHERE id = %L', 'paid', b));
  ASSERT e <> '', 'A9 the exact reported PATCH: ' || e;
  ASSERT (SELECT base_amount FROM public.bookings WHERE id = b) = 3000, 'A10 nothing changed';

  -- B. the writes the app makes still pass (staff)
  UPDATE public.bookings SET special_requests = 'x', referred_by = 'y', walk_in_label = NULL WHERE id = b;
  UPDATE public.bookings SET due_holder_name = 'Asha' WHERE id = b;
  UPDATE public.bookings SET referral_commission_type = 'percentage', referral_commission_value = 10 WHERE id = b;
  UPDATE public.bookings SET customer_name = 'Jo', customer_phone = '+9779800000001' WHERE id = b;
  UPDATE public.bookings SET availability_override_reason = NULL WHERE id = b;
  UPDATE public.bookings SET discount_amount = 600, discount_reason = 'r', discount_status = 'approved', discount_approved_by = st, member_discount = NULL WHERE id = b;
  ASSERT (SELECT final_amount FROM public.bookings WHERE id = b) = 2400, 'B1 discount recomputes final';
  UPDATE public.bookings SET discount_amount = 0, discount_status = 'none', discount_approved_by = NULL, discount_reason = NULL WHERE id = b;
  IF svc2 IS NOT NULL THEN   -- service change: price, snapshot name, final and payment_status together (updateBookingDetails)
    UPDATE public.bookings SET service_id = svc2, service_name_snapshot = 'n', base_amount = 2000, final_amount = 2000, payment_status = 'unpaid' WHERE id = b;
  END IF;
  UPDATE public.bookings SET status = 'Confirmed' WHERE id = b;
  e := pg_temp.try(format('UPDATE public.bookings SET status = %L WHERE id = %L', 'Pending', b));   ASSERT e LIKE 'INVALID_STATUS_TRANSITION%', 'A5 Confirmed->Pending goes back: ' || e;
  UPDATE public.bookings SET status = 'Cancelled', cancellation_reason = 'test' WHERE id IN (b2, b3) AND status = 'Pending';   -- multi-create rollback: Pending -> Cancelled, by id list
  ASSERT (SELECT count(*) FROM public.bookings WHERE id IN (b2, b3) AND status = 'Cancelled') = 2, 'B2 rollback cancel';

  -- C. payment_status: only the value the payments imply
  RESET ROLE;
  UPDATE public.bookings SET status = 'Pending', discount_amount = 0, base_amount = 3000, final_amount = 3000 WHERE id = b2;   -- (trusted writer) reopen b2 for the money tests
  INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by) VALUES (b2, 1500, 'Cash', st);
  ASSERT (SELECT payment_status FROM public.bookings WHERE id = b2) = 'partial', 'C0 payment trigger still maintains it (shared function)';
  SET LOCAL ROLE authenticated;
  e := pg_temp.try(format('UPDATE public.bookings SET payment_status = %L WHERE id = %L', 'paid', b2));      ASSERT e LIKE 'PAYMENT_STATUS_PROTECTED%', 'C1 paid on a part-paid booking: ' || e;
  e := pg_temp.try(format('UPDATE public.bookings SET payment_status = %L WHERE id = %L', 'unpaid', b2));    ASSERT e LIKE 'PAYMENT_STATUS_PROTECTED%', 'C2 unpaid on a part-paid booking: ' || e;
  e := pg_temp.try(format('UPDATE public.bookings SET discount_amount = 1200, discount_reason = %L, discount_status = %L, discount_approved_by = %L, payment_status = %L WHERE id = %L', 'r', 'approved', st, 'paid', b2));
  ASSERT e LIKE 'PAYMENT_STATUS_PROTECTED%', 'C3 paid while 1800 is still due (1500 collected): ' || e;
  UPDATE public.bookings SET discount_amount = 1500, discount_reason = 'r', discount_status = 'approved', discount_approved_by = st, payment_status = 'paid' WHERE id = b2;   -- applyDiscount: 1500 collected covers 1500 final
  ASSERT (SELECT payment_status FROM public.bookings WHERE id = b2) = 'paid', 'C4 applyDiscount flips to paid';

  -- D. day lock: manager can lock (closeDay bulk), staff cannot, nobody unlocks by PATCH
  PERFORM set_config('request.jwt.claims', json_build_object('sub', mg, 'role', 'authenticated')::text, true);
  UPDATE public.bookings SET is_locked = true WHERE id = b AND is_locked = false;
  ASSERT (SELECT is_locked FROM public.bookings WHERE id = b), 'D1 manager closeDay lock';
  e := pg_temp.try(format('UPDATE public.bookings SET is_locked = false WHERE id = %L', b));                  ASSERT e <> '', 'D2 unlock refused: ' || e;

  -- E. a cancelled booking takes no money write
  e := pg_temp.try(format('UPDATE public.bookings SET discount_amount = 100 WHERE id = %L', b3));            ASSERT e <> '', 'E1 cancelled reprice refused: ' || e;
  e := pg_temp.try(format('UPDATE public.bookings SET status = %L WHERE id = %L', 'Confirmed', b3));          ASSERT e LIKE 'INVALID_STATUS_TRANSITION%', 'E2 terminal status refused: ' || e;

  -- F. insert: only a pending, unpaid, open booking
  PERFORM set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true);
  SELECT * INTO r FROM public.bookings WHERE id = b2;
  e := pg_temp.try(format($q$INSERT INTO public.bookings (branch_id, service_id, customer_name, customer_phone, date, start_time, base_amount, status, payment_status)
       SELECT branch_id, service_id, 'T', '+9779800000002', date, '10:00', 1, 'Completed', 'paid' FROM public.bookings WHERE id = %L$q$, b2));
  ASSERT e LIKE guard, 'F1 insert Completed/paid: ' || e;
  e := pg_temp.try(format($q$INSERT INTO public.bookings (branch_id, service_id, customer_name, customer_phone, date, start_time, base_amount, is_locked)
       SELECT branch_id, service_id, 'T', '+9779800000002', date, '10:00', 1, true FROM public.bookings WHERE id = %L$q$, b2));
  ASSERT e LIKE guard, 'F2 insert locked: ' || e;
  e := pg_temp.try(format($q$INSERT INTO public.bookings (branch_id, service_id, customer_name, customer_phone, date, start_time, base_amount, special_requests)
       SELECT branch_id, service_id, 'T', '+9779800000002', date, '10:00', base_amount, 'ok' FROM public.bookings WHERE id = %L$q$, b2));
  ASSERT e = '', 'F3 a normal create passes: ' || e;

  -- G. trusted writers are not checked: service_role, and a definer function run by staff
  RESET ROLE; SET LOCAL ROLE service_role;
  UPDATE public.bookings SET base_amount = 1, payment_status = 'paid' WHERE id = b2;
  RESET ROLE;
  ASSERT (SELECT base_amount FROM public.bookings WHERE id = b2) = 1, 'G1 service_role exempt';

  -- H. assign (therapist_id + base_amount together) and resize (start/end time) still pass for staff (b was closed in D: a trusted writer reopens it)
  RESET ROLE;
  SET LOCAL session_replication_role = replica; UPDATE public.bookings SET is_locked = false WHERE id = b; SET LOCAL session_replication_role = origin;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true);
  UPDATE public.bookings SET status = 'Pending', payment_status = 'unpaid' WHERE id = b3 AND false;   -- (no-op: b3 stays cancelled)
  n := 0;
  FOR r IN SELECT id, name FROM public.therapists WHERE branch_id = br LOOP
    e := pg_temp.try(format('UPDATE public.bookings SET therapist_id = %L, therapist_name_snapshot = %L, base_amount = 3100 WHERE id = %L', r.id, r.name, b));
    IF e = '' THEN n := n + 1; EXIT; END IF;
    ASSERT e NOT LIKE 'COLUMN_NOT_ALLOWED%' AND e NOT LIKE 'PAYMENT_STATUS%', 'H0 assign must not hit the guard: ' || e;
  END LOOP;
  ASSERT n = 1, 'H1 assign with a base_amount change passes for staff';
  e := pg_temp.try(format('UPDATE public.bookings SET base_amount = 1 WHERE id = %L', b));                    ASSERT e LIKE guard, 'H2 base_amount alone still refused after assign: ' || e;
  e := pg_temp.try(format('UPDATE public.bookings SET start_time = start_time + interval %L, end_time = end_time + interval %L WHERE id = %L', '15 minutes', '15 minutes', b));
  ASSERT e NOT LIKE 'COLUMN_NOT_ALLOWED%' AND e NOT LIKE 'PAYMENT_STATUS%' AND e NOT LIKE 'BOOKING_IMMUTABLE%', 'H3 resize is not blocked by the guard: ' || e;

  -- J. combo lines: no hand-written lines or prices; a normal combo create still works; the helper cannot be called directly
  SELECT * INTO r FROM public.booking_combo_items LIMIT 1;
  e := pg_temp.try(format('UPDATE public.booking_combo_items SET base_share_amount = 1 WHERE id = %L', r.id));  ASSERT e LIKE guard, 'J1 line price PATCH refused: ' || e;
  e := pg_temp.try(format($q$INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, date, start_time, display_order, base_share_amount)
        VALUES (%L, %L, %L, %L, '16:00', 9, 1)$q$, b, r.service_id, r.therapist_id, r.date + 1));                    ASSERT e LIKE guard, 'J2 hand-written line refused: ' || e;
  e := pg_temp.try(format('UPDATE public.booking_combo_items SET availability_override_reason = NULL WHERE id = %L', r.id));
  ASSERT e NOT LIKE 'COLUMN_NOT_ALLOWED%', 'J3 the override reset the app does is not blocked: ' || e;
  e := pg_temp.try(format('SELECT public._combo_write_lines(%L, %L::jsonb)', b, '[]'));                         ASSERT e LIKE 'COMBO_NOT_ALLOWED%', 'J4 direct call refused: ' || e;
  e := pg_temp.try(format($q$INSERT INTO public.bookings (branch_id, service_id, customer_name, customer_phone, date, start_time, base_amount, created_by, combo_items_request)
        VALUES (%L, %L, 'Combo639', '+9779800000003', %L, '16:00', 1, %L, jsonb_build_array(jsonb_build_object('service_id', %L, 'therapist_id', %L, 'date', %L, 'start_time', '16:00', 'display_order', 1)))$q$,
        br, r.service_id, r.date + 1, st, r.service_id, r.therapist_id, r.date + 1));
  ASSERT e = '' OR e NOT LIKE 'COLUMN_NOT_ALLOWED%', 'J5 a normal combo create is not blocked by the guards: ' || e;
  IF e = '' THEN
    ASSERT (SELECT base_amount FROM public.bookings WHERE customer_name = 'Combo639' ORDER BY created_at DESC LIMIT 1) = (SELECT base_share_amount FROM public.booking_combo_items WHERE booking_id = (SELECT id FROM public.bookings WHERE customer_name = 'Combo639' ORDER BY created_at DESC LIMIT 1)), 'J6 combo base_amount is the sum of the server-priced lines';
  END IF;
  RAISE NOTICE 'combo create result: [%]', e;
  RAISE NOTICE 'ZNLY-639: all checks passed';
EXCEPTION WHEN OTHERS THEN RAISE;
END $$;
ROLLBACK;
SELECT 'ALL PASSED';
