-- Migration 511 (ZNLY-710): a Cancelled / No Show combo booking stops holding its people's time.
-- excl_combo_item_therapist_overlap could not see the booking's status (an EXCLUDE only reads its own row), so a cancelled or no-show
-- combo booking's lines kept refusing a new combo line for the same person and slot. Every other combo-line guard already skips those statuses.
-- Fix: each line carries booking_active (its booking is not Cancelled / No Show), and the EXCLUDE only counts active lines.
--   * stamped from the booking when a line is inserted (stamp_combo_item_allows_overlap); a direct change is refused (BOOKING_ACTIVE_PROTECTED)
--   * kept in step by one AFTER UPDATE OF status trigger on bookings, so every cancel / no-show path is covered (cancel RPC, visit_update,
--     reschedule, admin edits). A flip back to an active status goes through the EXCLUDE again and is refused if the slot is now taken.
--   * line times are kept (unlike migration 510's reschedule step, which cleared them). reschedule_booking = the 510 body without that step.
--   * lines 510 already cleared get their times back from their own date / start_time / end_time (the formula of compute_combo_item_datetimes,
--     using the stored end_time instead of the service's current length, so a later change of the service length cannot alter them).
-- Rollback: supabase/rollback/511-combo-cancel-frees-slot.sql
BEGIN;

-- 1. the column -------------------------------------------------------------------------------------------------------------
ALTER TABLE public.booking_combo_items ADD COLUMN IF NOT EXISTS booking_active boolean NOT NULL DEFAULT true;

-- 2. stamped on insert, protected on update (the ALLOWS_OVERLAP_PROTECTED pattern) ---------------------------------------
CREATE OR REPLACE FUNCTION public.stamp_combo_item_allows_overlap()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT COALESCE(b.allows_overlap, false), b.status NOT IN ('Cancelled', 'No Show')
      INTO NEW.allows_overlap, NEW.booking_active
      FROM public.bookings b WHERE b.id = NEW.booking_id;
    NEW.allows_overlap := COALESCE(NEW.allows_overlap, false);
    NEW.booking_active := COALESCE(NEW.booking_active, true);
  ELSE
    IF NEW.allows_overlap IS DISTINCT FROM OLD.allows_overlap THEN
      RAISE EXCEPTION 'ALLOWS_OVERLAP_PROTECTED: allows_overlap is set when a booking is created and cannot be changed.'
        USING ERRCODE = 'P0001';
    END IF;
    IF NEW.booking_active IS DISTINCT FROM OLD.booking_active AND current_setting('app.combo_active_sync', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'BOOKING_ACTIVE_PROTECTED: booking_active follows the booking''s status and cannot be changed directly.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

-- 3. the booking's status drives its lines ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_combo_items_booking_active()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_active boolean := NEW.status NOT IN ('Cancelled', 'No Show');
BEGIN
  IF v_active IS NOT DISTINCT FROM (OLD.status NOT IN ('Cancelled', 'No Show')) THEN
    RETURN NULL;
  END IF;
  -- transaction-local flag, cleared again at once; on an error the subtransaction's abort undoes it as well
  PERFORM set_config('app.combo_active_sync', 'on', true);
  UPDATE public.booking_combo_items SET booking_active = v_active WHERE booking_id = NEW.id AND booking_active IS DISTINCT FROM v_active;
  PERFORM set_config('app.combo_active_sync', '', true);
  RETURN NULL;
END $function$;

REVOKE ALL ON FUNCTION public.sync_combo_items_booking_active() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_bookings_sync_combo_active ON public.bookings;
CREATE TRIGGER trg_bookings_sync_combo_active
  AFTER UPDATE OF status ON public.bookings
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.sync_combo_items_booking_active();

-- 4. backfill, then the EXCLUDE counts active lines only (otherwise identical to migration 424) -----------------------
SELECT set_config('app.combo_active_sync', 'on', true);
UPDATE public.booking_combo_items ci SET booking_active = false
  FROM public.bookings b
 WHERE b.id = ci.booking_id AND b.status IN ('Cancelled', 'No Show') AND ci.booking_active;
SELECT set_config('app.combo_active_sync', '', true);

ALTER TABLE public.booking_combo_items DROP CONSTRAINT IF EXISTS excl_combo_item_therapist_overlap;
ALTER TABLE public.booking_combo_items ADD CONSTRAINT excl_combo_item_therapist_overlap
  EXCLUDE USING gist (therapist_id WITH =, tstzrange(start_datetime, end_datetime) WITH &&)
  WHERE (therapist_id IS NOT NULL AND start_datetime IS NOT NULL AND NOT allows_overlap AND booking_active);

-- 5. give back the times migration 510 cleared on rescheduled bookings' old lines -----------------------------------------
UPDATE public.booking_combo_items
   SET start_datetime = (date + start_time) AT TIME ZONE 'Asia/Kathmandu',
       end_datetime   = (date + end_time)   AT TIME ZONE 'Asia/Kathmandu'
 WHERE start_datetime IS NULL AND date IS NOT NULL AND start_time IS NOT NULL AND end_time IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.booking_combo_items ci JOIN public.bookings b ON b.id = ci.booking_id
              WHERE ci.booking_active = (b.status IN ('Cancelled', 'No Show'))) THEN
    RAISE EXCEPTION 'migration 511: a combo line''s booking_active does not match its booking''s status';
  END IF;
  IF EXISTS (SELECT 1 FROM public.booking_combo_items WHERE start_datetime IS NULL AND date IS NOT NULL AND start_time IS NOT NULL) THEN
    RAISE EXCEPTION 'migration 511: a combo line with a date and start time still has no start_datetime';
  END IF;
END $$;

-- 6. reschedule_booking: the 510 body without the old-line NULLing step ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.reschedule_booking(p_booking_id uuid, p_date date, p_start_time time without time zone, p_therapist_id uuid, p_room_id uuid, p_reason text, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_role            user_role := get_user_role();
  v_org             uuid      := get_user_org_id();
  v_orig            record;
  v_branch_org      uuid;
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
  v_total           numeric(10,2);
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('staff', 'manager', 'admin') THEN
    RAISE EXCEPTION 'reschedule_booking: staff, manager, or admin role required';
  END IF;

  SELECT * INTO v_orig FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'reschedule_booking: booking % not found', p_booking_id;
  END IF;

  SELECT br.org_id INTO v_branch_org FROM public.branches br WHERE br.id = v_orig.branch_id;
  IF v_branch_org IS DISTINCT FROM v_org THEN
    RAISE EXCEPTION 'reschedule_booking: booking does not belong to your organization';
  END IF;

  IF v_role <> 'admin' AND NOT (v_orig.branch_id = ANY (get_user_branch_ids())) THEN
    RAISE EXCEPTION 'reschedule_booking: booking is not at one of your branches';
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
  v_base := v_orig.base_amount;
  IF EXISTS (SELECT 1 FROM public.services s WHERE s.id = v_orig.service_id AND s.price_type = 'tiered')
     AND NOT EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = v_orig.id) THEN
    v_base := public.service_price_for_therapist(v_orig.service_id, p_therapist_id);
  END IF;
  v_discount := LEAST(v_orig.discount_amount, v_base);

  -- Cancel the original BEFORE inserting the new row: this releases its room and
  -- therapist so the new row's INSERT is checked against excl_therapist_overlap /
  -- check_room_capacity without the original still holding the slot it's moving
  -- out of. Same transaction, so atomicity is unchanged.
  UPDATE public.bookings
  SET status = 'Cancelled', cancellation_reason = p_reason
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

  -- New booking: same branch/service/customer/pricing/discount as the original;
  -- date/start_time/therapist/room take the new values. Status starts Pending —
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
    visit_id, extra_minutes
  )
  VALUES (
    v_new_id, v_orig.branch_id, v_room_id, v_orig.service_id, p_therapist_id,
    v_orig.customer_name, v_orig.customer_email, v_orig.customer_phone, v_orig.customer_gender,
    p_date, p_start_time, 'Pending',
    v_orig.special_requests, 'unpaid',
    v_base, v_discount, v_orig.discount_status, v_orig.discount_approved_by,
    v_orig.discount_reason, v_orig.discount_requested_by, v_orig.discount_requested_to,
    v_orig.customer_id, v_orig.service_name_snapshot, v_orig.service_duration_snapshot,
    v_orig.service_price_snapshot, v_orig.service_category_snapshot,
    v_therapist_name, v_room_name,
    auth.uid(), v_orig.booking_group_id, v_orig.referred_by,
    v_orig.referral_commission_type, v_orig.referral_commission_value,
    v_orig.customer_account_id, v_orig.referral_source, v_orig.referral_source_detail,
    v_orig.due_holder_name, v_orig.companion_name, v_orig.companion_phone, v_override,
    v_orig.visit_id, v_orig.extra_minutes
  );

  PERFORM set_config('app.overlap_stamp', '', true);
  PERFORM set_config('app.extra_ok', '', true);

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

  -- ZNLY-709: carry every combo line. The line's person is the original's unless it was the original main person and a new main is named: then the
  -- line is written without a person and the new one is set by an UPDATE, so the tier-reprice trigger prices it. ORDER BY room: combo writers
  -- take room locks in one order (migration 487). end_time / datetimes are computed by trg_0_compute_combo_item_datetimes.
  FOR v_line IN SELECT ci.*, (ci.therapist_id IS NOT NULL AND ci.therapist_id = v_orig.therapist_id
                              AND p_therapist_id IS NOT NULL AND p_therapist_id <> v_orig.therapist_id) AS moves
                  FROM public.booking_combo_items ci WHERE ci.booking_id = p_booking_id
                 ORDER BY ci.room_id NULLS LAST, ci.display_order LOOP
    INSERT INTO public.booking_combo_items (booking_id, component_id, service_id, therapist_id, room_id, display_order, date, start_time,
                                            commission_weight, base_share_amount, availability_override_reason)
    VALUES (v_new_id, v_line.component_id, v_line.service_id,
            CASE WHEN v_line.moves THEN NULL ELSE v_line.therapist_id END,
            CASE WHEN v_line.room_id = v_orig.room_id THEN v_room_id ELSE v_line.room_id END,
            v_line.display_order, p_date, v_line.start_time + v_delta,
            v_line.commission_weight, v_line.base_share_amount, v_override)
    RETURNING id INTO v_line_id;
    IF v_line.moves THEN
      UPDATE public.booking_combo_items SET therapist_id = p_therapist_id WHERE id = v_line_id;
    END IF;
  END LOOP;
  UPDATE public.booking_combo_items SET availability_override_reason = NULL WHERE booking_id = v_new_id AND availability_override_reason IS NOT NULL;
  -- the total of a combo booking is the sum of its line shares (as migration 487 and the reprice trigger keep it): lines copied after a re-priced one must count
  SELECT SUM(base_share_amount) INTO v_total FROM public.booking_combo_items WHERE booking_id = v_new_id;
  IF v_total IS NOT NULL THEN
    UPDATE public.bookings SET base_amount = v_total, discount_amount = LEAST(discount_amount, v_total), final_amount = v_total - LEAST(discount_amount, v_total)
     WHERE id = v_new_id AND base_amount IS DISTINCT FROM v_total;
  END IF;

  -- the reason only authorises THIS insert; never leave it on the row
  UPDATE public.bookings SET availability_override_reason = NULL WHERE id = v_new_id AND availability_override_reason IS NOT NULL;

  SELECT booking_number INTO v_new_number FROM public.bookings WHERE id = v_new_id;

  RETURN jsonb_build_object('id', v_new_id, 'booking_number', v_new_number);
END;
$function$;

REVOKE ALL ON FUNCTION public.reschedule_booking(uuid, date, time without time zone, uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reschedule_booking(uuid, date, time without time zone, uuid, uuid, text, text) TO authenticated, service_role;

INSERT INTO public.schema_migrations (version, name) VALUES ('511', 'combo-cancel-frees-slot') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
