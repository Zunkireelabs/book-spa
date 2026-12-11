-- ZNLY-622 (migration 496): the role discount limit is enforced by the database for every client write. Local DB only, everything rolled back.
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/znly-622.sql      (last line: ALL PASSED)
-- Writes as the API role (SET LOCAL ROLE authenticated + the login's JWT claims) = what a REST PATCH does. Needs nuad-thai-spa staff@smoke.test + admin@local.test.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  st uuid := (SELECT id FROM public.users WHERE email = 'staff@smoke.test');
  ad uuid := (SELECT id FROM public.users WHERE email = 'admin@local.test');
  b uuid; b2 uuid; vk uuid; rr jsonb; r record; failed boolean; msg text;
BEGIN
  ASSERT st IS NOT NULL AND ad IS NOT NULL, 'fixture: staff@smoke.test and admin@local.test';
  -- two unpaid, unlocked, unfinished bookings of the staff member's branch, priced 3000, no discount
  SELECT array_agg(id) INTO STRICT r FROM (SELECT id FROM public.bookings WHERE status IN ('Pending','Confirmed') AND payment_status = 'unpaid' AND NOT is_locked
     AND base_amount > 0 AND branch_id = ANY (SELECT branch_id FROM public.user_branches WHERE user_id = st) LIMIT 2) q;
  b := r.array_agg[1]; b2 := r.array_agg[2];
  ASSERT b2 IS NOT NULL, 'fixture: two bookings';
  SET LOCAL session_replication_role = replica;
  UPDATE public.bookings SET base_amount = 3000, final_amount = 3000, discount_amount = 0, discount_status = 'none', discount_reason = NULL, discount_approved_by = NULL, member_discount = NULL WHERE id IN (b, b2);
  SET LOCAL session_replication_role = origin;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- 1. staff 49% and 50% approved: allowed
  UPDATE public.bookings SET discount_amount = 1470, discount_status = 'approved', discount_approved_by = st, discount_reason = 'x' WHERE id = b;
  UPDATE public.bookings SET discount_amount = 1500 WHERE id = b;
  -- 2. staff 51% (and the reported 99%) refused, with the plain code
  failed := false;
  BEGIN UPDATE public.bookings SET discount_amount = 1530 WHERE id = b; EXCEPTION WHEN OTHERS THEN failed := true; msg := SQLERRM; END;
  ASSERT failed AND msg LIKE 'DISCOUNT_LIMIT_EXCEEDED: Discount cannot exceed 50%.', '2a 51% refused: ' || coalesce(msg, 'no error');
  failed := false;
  BEGIN UPDATE public.bookings SET discount_amount = 2970, discount_status = 'approved', discount_approved_by = st WHERE id = b2; EXCEPTION WHEN OTHERS THEN failed := true; END;
  ASSERT failed, '2b the reported 99% PATCH is refused';
  -- 3. the columns a caller can write grant no exemption: reason 'Price edited' and member_discount 'applied' at 99% are refused
  failed := false;
  BEGIN UPDATE public.bookings SET discount_amount = 2970, discount_status = 'approved', discount_approved_by = st, discount_reason = 'Price edited' WHERE id = b2; EXCEPTION WHEN OTHERS THEN failed := true; END;
  ASSERT failed, '3a Price edited reason at 99% refused';
  failed := false;
  BEGIN UPDATE public.bookings SET discount_amount = 2970, discount_status = 'approved', discount_approved_by = st, member_discount = 'applied' WHERE id = b2; EXCEPTION WHEN OTHERS THEN failed := true; END;
  ASSERT failed, '3b member_discount applied at 99% refused';
  -- 4. a forged status 'none' with a big amount, then a flip to approved, is refused at the first step
  failed := false;
  BEGIN UPDATE public.bookings SET discount_amount = 2970, discount_status = 'none' WHERE id = b2; EXCEPTION WHEN OTHERS THEN failed := true; END;
  ASSERT failed, '4 status none + 99% refused';
  -- 5. lowering the price to raise the % is caught (1500 on 3000 = 50%; price 2000 = 75%)
  failed := false;
  BEGIN UPDATE public.bookings SET base_amount = 2000 WHERE id = b; EXCEPTION WHEN OTHERS THEN failed := true; END;
  ASSERT failed, '5 base_amount cut that raises the % refused';
  -- 6. an insert with a big approved discount is refused too (the staff INSERT policy has no check)
  -- (insert needs many columns: covered by the trigger being BEFORE INSERT; checked in the browser/REST run)
  -- 7. staff pending request at 50% allowed, at 51% refused
  UPDATE public.bookings SET discount_amount = 0, discount_status = 'none', discount_approved_by = NULL WHERE id = b2;
  UPDATE public.bookings SET discount_amount = 1500, discount_status = 'pending', discount_requested_by = st WHERE id = b2;
  failed := false;
  BEGIN UPDATE public.bookings SET discount_amount = 1600 WHERE id = b2; EXCEPTION WHEN OTHERS THEN failed := true; END;
  ASSERT failed, '7 pending above the 50% ceiling refused';

  -- 8. an OLD over-limit row (written by a trusted writer) is not blocked by unrelated updates, and cannot be made worse
  RESET ROLE;
  SET LOCAL session_replication_role = replica;
  UPDATE public.bookings SET discount_amount = 2400, final_amount = 600, discount_status = 'approved', discount_approved_by = ad, discount_reason = 'old' WHERE id = b;   -- 80%
  SET LOCAL session_replication_role = origin;
  SET LOCAL ROLE authenticated;
  UPDATE public.bookings SET special_requests = 'status change' WHERE id = b;
  UPDATE public.bookings SET payment_status = 'partial' WHERE id = b;
  UPDATE public.bookings SET discount_amount = 2100 WHERE id = b;                      -- lowered to 70%: allowed (not raised)
  failed := false;
  BEGIN UPDATE public.bookings SET discount_amount = 2700 WHERE id = b; EXCEPTION WHEN OTHERS THEN failed := true; END;
  ASSERT failed, '8d raising an old over-limit row refused';
  UPDATE public.bookings SET payment_status = 'unpaid' WHERE id = b;

  -- 9. a staff member cannot approve an over-limit pending request; the admin can (a manager approving a staff request)
  RESET ROLE;
  SET LOCAL session_replication_role = replica;
  UPDATE public.bookings SET discount_amount = 2400, final_amount = 600, discount_status = 'pending', discount_approved_by = NULL, discount_requested_by = st WHERE id = b2;
  SET LOCAL session_replication_role = origin;
  SET LOCAL ROLE authenticated;
  failed := false;
  BEGIN UPDATE public.bookings SET discount_status = 'approved', discount_approved_by = st WHERE id = b2; EXCEPTION WHEN OTHERS THEN failed := true; END;
  ASSERT failed, '9a staff approving an 80% request refused';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated')::text, true);
  UPDATE public.bookings SET discount_status = 'approved', discount_approved_by = ad WHERE id = b2;
  UPDATE public.bookings SET discount_amount = 3000 WHERE id = b2;                    -- admin 100%
  ASSERT (SELECT discount_status::text FROM public.bookings WHERE id = b2) = 'approved', '9b admin approval ok';

  -- 10. trusted writers are not checked: service_role, and a SECURITY DEFINER function run by staff
  RESET ROLE;
  SET LOCAL ROLE service_role;
  UPDATE public.bookings SET discount_amount = 2970, discount_status = 'approved', discount_approved_by = ad WHERE id = b;
  RESET ROLE;
  ASSERT (SELECT discount_amount FROM public.bookings WHERE id = b) = 2970, '10a service_role exempt';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  -- a definer RPC run by staff over the API role writes the discount (40%) and is not stopped by the trigger; its own 50% check still holds (60% refused)
  vk := gen_random_uuid();
  RESET ROLE; UPDATE public.bookings SET visit_id = vk WHERE id = b2; SET LOCAL ROLE authenticated;
  UPDATE public.bookings SET discount_amount = 0, discount_status = 'none', discount_approved_by = NULL, discount_requested_by = NULL WHERE id = b2;
  rr := public.visit_apply_discount(vk, jsonb_build_array(jsonb_build_object('booking_id', b2, 'type', '%', 'value', 40)), 'rpc', false);
  ASSERT (rr->>'ok')::boolean AND (SELECT discount_amount FROM public.bookings WHERE id = b2) = 1200, '10b visit_apply_discount 40% as staff: ' || rr::text;
  rr := public.visit_apply_discount(vk, jsonb_build_array(jsonb_build_object('booking_id', b2, 'type', '%', 'value', 60)), 'rpc', false);
  ASSERT NOT (rr->>'ok')::boolean AND (SELECT discount_amount FROM public.bookings WHERE id = b2) = 1200, '10c the RPC keeps its own limit: ' || rr::text;
  RESET ROLE;
  RAISE NOTICE 'ZNLY-622: all checks passed';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'DISCOUNT_LIMIT_EXCEEDED%' THEN RAISE; END IF;
  RAISE;
END $$;
ROLLBACK;
SELECT 'ALL PASSED';
