-- Migration 528 (ZNLY-801): day locks in ONE order. A staff reschedule to an EARLIER day against a customer's move (or another staff move) across the same two days deadlocked (40P01).
--   Cause: the customer's move takes the two day locks sorted (online:<branch>:<day>, key text) BEFORE it calls _reschedule_booking_impl; the staff path called the same impl with no pre-lock, so its
--   locks came from _01_bookings_day_lock one statement at a time: the impl cancels the old row (OLD day) and then inserts the new one (NEW day). A move to an earlier day is D2 then D1, the inversion.
--   Staff to a later day happened to match the sort. Not new in 527 (522 had the same cancel-then-insert shape). Two staff moves in opposite directions over the same two days could deadlock the same way.
--   * _take_day_locks(branch, date a, date b): internal helper, a LITERAL copy of _bookings_day_lock's rules (key 'online:'||branch||':'||date, dates before today in Asia/Kathmandu skipped, DISTINCT,
--     ORDER BY key text, pg_advisory_xact_lock(hashtext(key))). Revoked from every API role.
--   * _reschedule_booking_impl: the 527 body with ONE added line, PERFORM _take_day_locks(v_orig.branch_id, v_orig.date, p_date), after the FOR UPDATE row read and the cheap refusals (status, DAY_LOCKED,
--     BOOKING_PAID) and before the first write. Advisory xact locks are re-entrant, so the customer's move (which already holds both keys) is unaffected. Same signature, SECURITY DEFINER, search_path, grants.
--   Untouched on purpose: _bookings_day_lock (hot path of every booking write), the customer function, the staff wrapper, visit_reschedule (a separate ticket), no lock_timeout for staff
--   (the 'SET LOCAL lock_timeout' below is this migration's own scope and does not reach the function calls).
-- Test: supabase/tests/znly-801.sql (lock keys equal the trigger's, refusals leave the row alone); supabase/tests/znly-801-concurrent.sh (the pairs, 0 deadlocks).
-- Idempotent. Rollback: supabase/rollback/528-day-lock-order.sql.
-- g2-ok: _reschedule_booking_impl keeps plan_cache_mode = force_custom_plan; the helper returns void.
-- Applied: stage - / prod -.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public._take_day_locks(p_branch uuid, p_date_a date, p_date_b date)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $f$
DECLARE v_today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date; k text;
BEGIN
  -- the body of _bookings_day_lock (migration 514), with OLD/NEW replaced by the two dates: keep the two in step
  FOR k IN
    SELECT DISTINCT x.k FROM (
      SELECT 'online:' || p_branch::text || ':' || p_date_a::text AS k WHERE p_branch IS NOT NULL AND p_date_a >= v_today
      UNION ALL
      SELECT 'online:' || p_branch::text || ':' || p_date_b::text WHERE p_branch IS NOT NULL AND p_date_b >= v_today
    ) x ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext(k));
  END LOOP;
END $f$;
REVOKE ALL ON FUNCTION public._take_day_locks(uuid, date, date) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public._reschedule_booking_impl(p_booking_id uuid, p_date date, p_start_time time without time zone, p_therapist_id uuid, p_room_id uuid, p_reason text, p_override_reason text, p_actor uuid, p_customer boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_orig            record;
  v_status          booking_status;
  v_visit           uuid;
  v_room_id         uuid;
  v_new_id          uuid := gen_random_uuid();
  v_new_number      text;
  v_therapist_name  text;
  v_room_name       text;
  v_base            numeric(10,2);
  v_discount        numeric(10,2);
  v_override        text := NULLIF(btrim(COALESCE(p_override_reason, '')), '');
  v_delta           interval;
  v_os              interval;
  v_oe              interval;
  x                 record;
  v_line            record;
  v_line_id         uuid;
  v_moved           boolean := false;
  v_total           numeric(10,2);
BEGIN
  SELECT * INTO v_orig FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'reschedule_booking: booking % not found', p_booking_id;
  END IF;

  IF v_orig.status IN ('Completed', 'Cancelled', 'No Show') THEN
    RAISE EXCEPTION 'reschedule_booking: cannot reschedule a % booking', v_orig.status
      USING ERRCODE = 'P0002';
  END IF;

  IF v_orig.is_locked THEN
    RAISE EXCEPTION 'DAY_LOCKED: This day has been closed. No further modifications allowed.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_orig.payment_status IN ('paid', 'partial') THEN
    RAISE EXCEPTION 'BOOKING_PAID: This booking is already paid — cancel and refund it explicitly, or collect the difference, before rescheduling.'
      USING ERRCODE = 'P0006';
  END IF;

  -- ZNLY-801: every day lock of this move, taken ONCE, in ONE order (key text, the order _bookings_day_lock and the customer's move use), after the row lock and the cheap refusals and BEFORE the first write.
  -- Without it the locks came from the trigger one statement at a time (cancel = the OLD day, then insert = the NEW day), so a move to an EARLIER day took them in the opposite order to a customer's move
  -- (or another staff move) across the same two days: 40P01. Advisory xact locks are re-entrant: the customer's move already holds these two keys, and the triggers find them held.
  PERFORM public._take_day_locks(v_orig.branch_id, v_orig.date, p_date);

  -- ZNLY-706: the new main person cannot be one of the extra people already on this booking (they would sit on it twice).
  IF p_therapist_id IS NOT NULL AND p_therapist_id IS DISTINCT FROM v_orig.therapist_id
     AND EXISTS (SELECT 1 FROM public.booking_therapists bt WHERE bt.booking_id = p_booking_id AND bt.therapist_id = p_therapist_id) THEN
    RAISE EXCEPTION 'ALREADY_ON_BOOKING: % is already on this booking. Pick another person, or swap them first.',
      (SELECT name FROM public.therapists WHERE id = p_therapist_id)
      USING ERRCODE = 'P0707';
  END IF;

  -- ZNLY-706: every extra person keeps their own offset and length, so the whole move is shifted by the main person's move. A slice that
  -- would start before 00:00 or end at/after 24:00 is refused here, before anything is written.
  v_delta := p_start_time - v_orig.start_time;
  FOR x IN SELECT bt.therapist_id, COALESCE(bt.start_time, v_orig.start_time) AS s, COALESCE(bt.end_time, v_orig.end_time) AS e
             FROM public.booking_therapists bt
            WHERE bt.booking_id = p_booking_id AND bt.therapist_id IS DISTINCT FROM v_orig.therapist_id LOOP
    v_os := (x.s - '00:00'::time) + v_delta;
    v_oe := (x.e - '00:00'::time) + v_delta;
    IF v_os < interval '0' OR v_oe >= interval '24 hours' THEN
      RAISE EXCEPTION 'SLICE_PAST_MIDNIGHT: % would start before midnight or run past it at that time. Choose an earlier or later start time.',
        (SELECT name FROM public.therapists WHERE id = x.therapist_id)
        USING ERRCODE = 'P0706';
    END IF;
  END LOOP;

  -- ZNLY-709: the same for the combo lines (their own start/end shift by the move too).
  FOR x IN SELECT ci.therapist_id, ci.start_time AS s, ci.end_time AS e
             FROM public.booking_combo_items ci
            WHERE ci.booking_id = p_booking_id AND ci.start_time IS NOT NULL AND ci.end_time IS NOT NULL LOOP
    v_os := (x.s - '00:00'::time) + v_delta;
    v_oe := (x.e - '00:00'::time) + v_delta;
    IF v_os < interval '0' OR v_oe >= interval '24 hours' THEN
      RAISE EXCEPTION 'SLICE_PAST_MIDNIGHT: % would start before midnight or run past it at that time. Choose an earlier or later start time.',
        COALESCE((SELECT name FROM public.therapists WHERE id = x.therapist_id), 'A step of this booking')
        USING ERRCODE = 'P0706';
    END IF;
  END LOOP;

  -- Keep the original's room when the caller doesn't name one (therapist-column
  -- drop), matching createBooking's intent without duplicating its auto-assign
  -- search. bookings.room_id is NOT NULL, so v_orig.room_id is always set.
  v_room_id := COALESCE(p_room_id, v_orig.room_id);

  IF p_therapist_id IS NOT NULL THEN
    SELECT name INTO v_therapist_name FROM public.therapists WHERE id = p_therapist_id;
  END IF;
  IF v_room_id IS NOT NULL THEN
    SELECT name INTO v_room_name FROM public.rooms WHERE id = v_room_id;
  END IF;

  -- ZNLY-208: a tiered service is priced from the NEW team member's tier (nobody assigned / no tier = the standard price). Combo
  -- bookings keep their per-part prices. Nothing is paid here (guard above), so the price is free to move. A rupee discount stays
  -- a discount on top of the new price and never exceeds it.
  v_base := public._reschedule_base_amount(v_orig.id, v_orig.service_id, v_orig.base_amount, p_therapist_id);   -- 527: the one pricing rule, shared with the customer's move
  v_discount := LEAST(v_orig.discount_amount, v_base);

  -- Cancel the original BEFORE inserting the new row: this releases its room and
  -- therapist so the new row's INSERT is checked against excl_therapist_overlap /
  -- check_room_capacity without the original still holding the slot it's moving
  -- out of. Same transaction, so atomicity is unchanged.
  UPDATE public.bookings
  SET status = 'Cancelled', cancellation_reason = p_reason, moved_to_id = v_new_id
  WHERE id = p_booking_id;

  -- ZNLY-710: the status change above makes the old lines booking_active = false (trg_bookings_sync_combo_active), so they leave
  -- excl_combo_item_therapist_overlap and a move that overlaps the old time works. Their times are kept.

  -- Bypass trg_bookings_require_phone (migration-263) for this one copy-forward
  -- INSERT: v_orig.customer_phone may be blank on a pre-migration booking, and
  -- rescheduling it must keep working exactly as before. SET LOCAL is
  -- transaction-scoped and resets automatically — nothing leaks past this call.
  PERFORM set_config('app.skip_phone_check', 'on', true);
  -- the moved booking keeps the staff-overlap stamp of the one it replaces (the stamp trigger honours this, then it is cleared)
  PERFORM set_config('app.overlap_stamp', v_orig.allows_overlap::text, true);
  PERFORM set_config('app.extra_ok', 'on', true);  -- ZNLY-407: the copy keeps the original's extra minutes
  PERFORM set_config('app.owner_carry', 'on', true);  -- ZNLY-777: the copy keeps the original's owner, including "no owner" (no backfill)
  -- 527: the customer's move keeps the status it had (Confirmed stays Confirmed) and, for a booking with no visit_id, gives the new row a FRESH visit_id (later copies carry it), and the
  -- request row stores THAT as its visit_key, so the cap key COALESCE(visit_id, id) is the same on every later move and the cap cannot reset. A fresh uuid, NOT the old booking's id: visit
  -- functions resolve a key that equals a booking id as that booking (_visit_rows, 430), so a visit_id equal to the cancelled old row's id would make a staff visit edit land on the cancelled row.
  -- The staff path stays as it was: a new Pending row, visit_id carried as is.
  v_status := CASE WHEN p_customer AND v_orig.status IN ('Pending', 'Confirmed') THEN v_orig.status ELSE 'Pending' END;
  v_visit  := CASE WHEN p_customer AND v_orig.visit_id IS NULL THEN gen_random_uuid() ELSE v_orig.visit_id END;
  IF p_customer THEN PERFORM set_config('app.skip_online_notify', 'on', true); END IF;   -- the move writes ONE "Customer rescheduled" item itself; the new row must not also say "New online booking"

  -- New booking: same branch/service/customer/pricing/discount as the original;
  -- date/start_time/therapist/room take the new values. Status starts Pending (staff) or as before (customer, 527) —
  -- triggers compute end_time, start/end_datetime, final_amount, booking_number.
  INSERT INTO public.bookings (
    id, branch_id, room_id, service_id, therapist_id,
    customer_name, customer_email, customer_phone, customer_gender,
    date, start_time, status,
    special_requests, payment_status,
    base_amount, discount_amount, discount_status, discount_approved_by,
    discount_reason, discount_requested_by, discount_requested_to,
    customer_id, service_name_snapshot, service_duration_snapshot,
    service_price_snapshot, service_category_snapshot,
    therapist_name_snapshot, room_name_snapshot,
    created_by, booking_group_id, referred_by,
    referral_commission_type, referral_commission_value,
    customer_account_id, referral_source, referral_source_detail,
    due_holder_name, companion_name, companion_phone, availability_override_reason,
    visit_id, extra_minutes, booking_source, marketplace_owner_email
  )
  VALUES (
    v_new_id, v_orig.branch_id, v_room_id, v_orig.service_id, p_therapist_id,
    v_orig.customer_name, v_orig.customer_email, v_orig.customer_phone, v_orig.customer_gender,
    p_date, p_start_time, v_status,
    v_orig.special_requests, 'unpaid',
    v_base, v_discount, v_orig.discount_status, v_orig.discount_approved_by,
    v_orig.discount_reason, v_orig.discount_requested_by, v_orig.discount_requested_to,
    v_orig.customer_id, v_orig.service_name_snapshot, v_orig.service_duration_snapshot,
    v_orig.service_price_snapshot, v_orig.service_category_snapshot,
    v_therapist_name, v_room_name,
    p_actor, v_orig.booking_group_id, v_orig.referred_by,
    v_orig.referral_commission_type, v_orig.referral_commission_value,
    v_orig.customer_account_id, v_orig.referral_source, v_orig.referral_source_detail,
    v_orig.due_holder_name, v_orig.companion_name, v_orig.companion_phone, v_override,
    v_visit, v_orig.extra_minutes, v_orig.booking_source, v_orig.marketplace_owner_email
  );

  PERFORM set_config('app.overlap_stamp', '', true);
  PERFORM set_config('app.extra_ok', '', true);
  PERFORM set_config('app.owner_carry', '', true);
  PERFORM set_config('app.skip_online_notify', '', true);

  -- ZNLY-706: carry every extra person of the original onto the new booking (the main person's row was written by
  -- trg_sync_booking_therapists_from_booking). Time: shifted by the move (same offset and length). Room: the person keeps their own room;
  -- one that followed the booking's room (their room is NULL, or was the booking's own room) follows it to the new room. The junction guards
  -- (availability / overlap) judge each row, so a busy person refuses the whole call and nothing is written.
  INSERT INTO public.booking_therapists (booking_id, therapist_id, start_time, end_time, room_id, availability_override_reason, assigned_at)
  SELECT v_new_id, bt.therapist_id,
         p_start_time + ((COALESCE(bt.start_time, v_orig.start_time) - v_orig.start_time)),
         p_start_time + ((COALESCE(bt.end_time, v_orig.end_time) - v_orig.start_time)),
         CASE WHEN bt.room_id = v_orig.room_id THEN v_room_id ELSE bt.room_id END,
         v_override, bt.assigned_at
    FROM public.booking_therapists bt
   WHERE bt.booking_id = p_booking_id AND bt.therapist_id IS DISTINCT FROM v_orig.therapist_id AND bt.therapist_id IS DISTINCT FROM p_therapist_id
   ORDER BY bt.assigned_at, bt.therapist_id;
  UPDATE public.booking_therapists SET availability_override_reason = NULL WHERE booking_id = v_new_id AND availability_override_reason IS NOT NULL;

  -- ZNLY-709: carry every combo line, with the offer % / flat price it was written with (522), so a later reassign keeps the discounted share (the tier-reprice trigger reads OLD.offer_percent). The line's person is the original's unless it was the original main person and a new main is named: then the
  -- line is written without a person and the new one is set by an UPDATE, so the tier-reprice trigger prices it. ORDER BY room: combo writers
  -- take room locks in one order (migration 487). end_time / datetimes are computed by trg_0_compute_combo_item_datetimes.
  FOR v_line IN SELECT ci.*, (ci.therapist_id IS NOT NULL AND ci.therapist_id = v_orig.therapist_id
                              AND p_therapist_id IS NOT NULL AND p_therapist_id <> v_orig.therapist_id) AS moves
                  FROM public.booking_combo_items ci WHERE ci.booking_id = p_booking_id
                 ORDER BY ci.room_id NULLS LAST, ci.display_order LOOP
    INSERT INTO public.booking_combo_items (booking_id, component_id, service_id, therapist_id, room_id, display_order, date, start_time,
                                            commission_weight, base_share_amount, availability_override_reason, offer_percent, offer_flat, fixed_total)
    VALUES (v_new_id, v_line.component_id, v_line.service_id,
            CASE WHEN v_line.moves THEN NULL ELSE v_line.therapist_id END,
            CASE WHEN v_line.room_id = v_orig.room_id THEN v_room_id ELSE v_line.room_id END,
            v_line.display_order, p_date, v_line.start_time + v_delta,
            v_line.commission_weight, v_line.base_share_amount, v_override, v_line.offer_percent, v_line.offer_flat, v_line.fixed_total)
    RETURNING id INTO v_line_id;
    IF v_line.moves THEN
      v_moved := true;
      UPDATE public.booking_combo_items SET therapist_id = p_therapist_id WHERE id = v_line_id;
    END IF;
  END LOOP;
  UPDATE public.booking_combo_items SET availability_override_reason = NULL WHERE booking_id = v_new_id AND availability_override_reason IS NOT NULL;
  -- 522: a flat price is split over ALL lines, but a re-priced line above ran the split on the lines copied so far: redo it on the complete set (no-op without a flat price).
  -- Only when a person moved: a time-only reschedule keeps the saved shares (a percent booking already does), it must not re-read today's prices.
  IF v_moved THEN PERFORM public._combo_reprice_lines(v_new_id); END IF;
  -- the total of a combo booking is the sum of its line shares (as migration 487 and the reprice trigger keep it): lines copied after a re-priced one must count
  SELECT SUM(base_share_amount) INTO v_total FROM public.booking_combo_items WHERE booking_id = v_new_id;
  -- ZNLY-710b: cap the ORIGINAL discount against the completed total. trg_combo_item_tier_reprice capped it against the lines copied so far,
  -- so a re-priced first line could cut it; run when the base OR the discount is off (the total may end equal to the old one).
  IF v_total IS NOT NULL THEN
    UPDATE public.bookings SET base_amount = v_total, discount_amount = LEAST(v_orig.discount_amount, v_total), final_amount = v_total - LEAST(v_orig.discount_amount, v_total)
     WHERE id = v_new_id AND (base_amount IS DISTINCT FROM v_total OR discount_amount IS DISTINCT FROM LEAST(v_orig.discount_amount, v_total));
  END IF;

  -- the reason only authorises THIS insert; never leave it on the row
  UPDATE public.bookings SET availability_override_reason = NULL WHERE id = v_new_id AND availability_override_reason IS NOT NULL;

  SELECT booking_number INTO v_new_number FROM public.bookings WHERE id = v_new_id;

  RETURN jsonb_build_object('id', v_new_id, 'booking_number', v_new_number);
END;
$function$;

REVOKE ALL ON FUNCTION public._reschedule_booking_impl(uuid, date, time without time zone, uuid, uuid, text, text, uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO public.schema_migrations (version, name) VALUES ('528', 'day-lock-order') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
