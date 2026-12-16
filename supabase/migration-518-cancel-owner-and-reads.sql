-- Migration 518 (ZNLY-777, customer cancel 1/3): who owns a marketplace booking, and what the marketplace can read about cancelling it.
-- The cancel action itself is ZNLY-778.
--   * bookings.marketplace_owner_email: the verified email a marketplace booking was made with. customer_email cannot answer this (migration 449 copies
--     customers.email onto upcoming bookings on a staff edit). Set on insert, carried by reschedule_booking, moved by marketplace_update_customer_email,
--     never set or changed by a client login. No backfill: older bookings have no owner.
--   * marketplace_cancel_check(booking, email): the ONE rule for "can this visit be cancelled by its customer". ZNLY-778 calls it under row locks.
--   * marketplace_lookup_customer (410): + owned bookings, + self_service, visit_id, service_id, therapist_id, branch. Existing keys unchanged.
--   * public_get_online_booking_settings (514): + customer_cancel.  update_org_profile_settings (514): + the two settings keys.
--   * enforce_booking_immutability: the new column joins migration 449's copy-sync hatch (the email move reaches closed-day rows).
--   * reschedule_booking (515): carries booking_source and marketplace_owner_email.
-- Idempotent. Rollback (manual): re-run reschedule_booking from 515, marketplace_lookup_customer from 410, marketplace_update_customer_email from 411,
--   update_org_profile_settings and public_get_online_booking_settings from 514, enforce_booking_immutability without 'marketplace_owner_email';
--   then DROP TRIGGER trg_zzz_bookings_marketplace_owner ON public.bookings; DROP FUNCTION public.bookings_marketplace_owner(),
--   public.marketplace_cancel_check(uuid, text, timestamptz), public._customer_cancel_settings(jsonb); ALTER TABLE public.bookings DROP COLUMN marketplace_owner_email;
-- g2-ok: update_org_profile_settings keeps migration 514's settings (plpgsql, no plan_cache_mode; a one-row admin write). The other redefined functions keep theirs.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. the column, and who may write it ────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS marketplace_owner_email text NULL;
COMMENT ON COLUMN public.bookings.marketplace_owner_email IS
  'ZNLY-777: lower-cased email a marketplace booking was made with = who may see and cancel it on the marketplace. Not a contact field: does not follow customer edits or merges.';
-- the lookup reads by owner; without it that read is a scan of every tenant's bookings
CREATE INDEX IF NOT EXISTS idx_bookings_marketplace_owner_email ON public.bookings (marketplace_owner_email) WHERE marketplace_owner_email IS NOT NULL;

CREATE OR REPLACE FUNCTION public.bookings_marketplace_owner()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $fn$
BEGIN
  -- same "is this the client API" test as migration 497; definer functions, service_role and migrations pass
  IF current_user IN ('authenticated', 'anon') THEN
    IF NEW.marketplace_owner_email IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.marketplace_owner_email END) THEN
      RAISE EXCEPTION '%', 'COLUMN_NOT_ALLOWED: This part of a booking cannot be changed.' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;   -- a client insert tagged 'marketplace' gets no owner
  END IF;
  IF TG_OP = 'INSERT' AND NEW.booking_source = 'marketplace' AND current_setting('app.owner_carry', true) IS DISTINCT FROM 'on' THEN
    NEW.marketplace_owner_email := NULLIF(lower(btrim(NEW.customer_email)), '');
  END IF;
  RETURN NEW;
END;
$fn$;
DROP TRIGGER IF EXISTS trg_zzz_bookings_marketplace_owner ON public.bookings;
CREATE TRIGGER trg_zzz_bookings_marketplace_owner
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.bookings_marketplace_owner();

-- ── 2. copy-sync hatch + the new column (body otherwise unchanged) ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.enforce_booking_immutability()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Acknowledgement escape hatch (migration 335): only acknowledge_booking() sets this transaction-local flag, and the
  -- UPDATE must touch nothing but the acknowledgement columns (+ updated_at). Everything else is still fully enforced.
  IF current_setting('app.acknowledging', true) = 'on'
     AND (to_jsonb(NEW) - 'acknowledged_at' - 'acknowledged_by' - 'updated_at')
         = (to_jsonb(OLD) - 'acknowledged_at' - 'acknowledged_by' - 'updated_at') THEN
    RETURN NEW;
  END IF;

  -- Nobody can set or change "who saw it" by a direct UPDATE (bookings UPDATE RLS lets staff PATCH rows): only acknowledge_booking()
  -- may touch these columns. (admin_correct_booking never does.)
  IF NEW.acknowledged_at IS DISTINCT FROM OLD.acknowledged_at
     OR NEW.acknowledged_by IS DISTINCT FROM OLD.acknowledged_by THEN
    RAISE EXCEPTION 'ACKNOWLEDGEMENT_PROTECTED: acknowledged_at / acknowledged_by can only be set by acknowledge_booking().'
      USING ERRCODE = 'P0001';
  END IF;

  -- Admin correction escape hatch. Requires the transaction-local flag set by
  -- admin_correct_booking()/admin_delete_booking() AND an admin role. See the
  -- header of migration 232 for why both are required.
  IF current_setting('app.admin_correction', true) = 'on'
     AND get_user_role() IS NOT DISTINCT FROM 'admin'::user_role THEN
    RETURN NEW;
  END IF;

  -- Checkout line edit (ZNLY-615, migration 492): only edit_checkout_line() sets this transaction-local flag. It may change price, discount and
  -- staff on a Completed booking while the day is open and the booking is not fully paid; status and everything else never change here.
  -- The UPDATE may change ONLY the columns the RPC writes (money, discount, staff + its snapshots, payment_status); date, time, customer, status... stay blocked.
  IF current_setting('app.checkout_line_edit', true) = 'on'
     AND OLD.is_locked = false AND OLD.payment_status <> 'paid'
     AND (to_jsonb(NEW) - 'base_amount' - 'discount_amount' - 'final_amount' - 'discount_status' - 'discount_reason' - 'discount_approved_by' - 'discount_requested_by' - 'discount_requested_to'
          - 'member_discount' - 'payment_status' - 'therapist_id' - 'therapist_name_snapshot' - 'availability_override_reason' - 'service_price_snapshot' - 'service_duration_snapshot'
          - 'service_name_snapshot' - 'service_category_snapshot' - 'room_name_snapshot' - 'updated_at')
         = (to_jsonb(OLD) - 'base_amount' - 'discount_amount' - 'final_amount' - 'discount_status' - 'discount_reason' - 'discount_approved_by' - 'discount_requested_by' - 'discount_requested_to'
          - 'member_discount' - 'payment_status' - 'therapist_id' - 'therapist_name_snapshot' - 'availability_override_reason' - 'service_price_snapshot' - 'service_duration_snapshot'
          - 'service_name_snapshot' - 'service_category_snapshot' - 'room_name_snapshot' - 'updated_at') THEN
    RETURN NEW;
  END IF;

  -- Name/contact copies follow their source record (ZNLY-472, migration 449): the sync functions set this transaction-local flag around their own
  -- UPDATE, and the UPDATE may change the six copy columns and nothing else. Works on closed-day rows too; money, status and staff stay blocked.
  IF current_setting('app.copy_sync', true) = 'on'
     AND (to_jsonb(NEW) - 'customer_name' - 'customer_phone' - 'customer_email' - 'service_name_snapshot' - 'therapist_name_snapshot' - 'room_name_snapshot' - 'marketplace_owner_email' - 'updated_at')
         = (to_jsonb(OLD) - 'customer_name' - 'customer_phone' - 'customer_email' - 'service_name_snapshot' - 'therapist_name_snapshot' - 'room_name_snapshot' - 'marketplace_owner_email' - 'updated_at') THEN
    RETURN NEW;
  END IF;

  -- A balance on a closed-day booking stays collectable (ZNLY-234, owner decision 2026-11-17): the payment trigger
  -- (update_booking_payment_status) sets this transaction-local flag around its own UPDATE, and the UPDATE may change payment_status
  -- and nothing else. Price, discount, status, staff and everything else on a locked booking stay blocked.
  IF OLD.is_locked = true AND current_setting('app.closed_day_payment', true) = 'on'
     AND (to_jsonb(NEW) - 'payment_status' - 'updated_at') = (to_jsonb(OLD) - 'payment_status' - 'updated_at') THEN
    RETURN NEW;
  END IF;

  -- Locked bookings: no changes at all
  IF OLD.is_locked = true THEN
    RAISE EXCEPTION 'DAY_LOCKED: This day has been closed. No further modifications allowed.'
      USING ERRCODE = 'P0001';
  END IF;

  IF OLD.status = 'Completed' THEN
    -- Structural fields are always immutable once completed
    IF (
      NEW.status IS DISTINCT FROM OLD.status
      OR NEW.base_amount IS DISTINCT FROM OLD.base_amount
      OR NEW.therapist_id IS DISTINCT FROM OLD.therapist_id
    ) THEN
      RAISE EXCEPTION 'BOOKING_IMMUTABLE: Completed bookings cannot be modified.'
        USING ERRCODE = 'P0002';
    END IF;

    -- Discounts stay editable until payment is taken; once paid, frozen
    IF OLD.payment_status = 'paid' AND (
      NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
      OR NEW.discount_status IS DISTINCT FROM OLD.discount_status
    ) THEN
      RAISE EXCEPTION 'BOOKING_IMMUTABLE: Cannot modify discount on a paid booking.'
        USING ERRCODE = 'P0002';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- ── 3. reschedule carries source + owner (body = migration 515 otherwise) ──────────────────────────────────────────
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
  PERFORM set_config('app.owner_carry', 'on', true);  -- ZNLY-777: the copy keeps the original's owner, including "no owner" (no backfill)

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
    visit_id, extra_minutes, booking_source, marketplace_owner_email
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
    v_orig.visit_id, v_orig.extra_minutes, v_orig.booking_source, v_orig.marketplace_owner_email
  );

  PERFORM set_config('app.overlap_stamp', '', true);
  PERFORM set_config('app.extra_ok', '', true);
  PERFORM set_config('app.owner_carry', '', true);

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
REVOKE ALL ON FUNCTION public.reschedule_booking(uuid, date, time without time zone, uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reschedule_booking(uuid, date, time without time zone, uuid, uuid, text, text) TO authenticated, service_role;

-- ── 4. the email change moves ownership (body = migration 411 otherwise) ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.marketplace_update_customer_email(
  p_org_slug  text,
  p_old_email text,
  p_new_email text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id      uuid;
  v_customer_id uuid;
  v_old_stored  text;
  v_sync        boolean;
BEGIN
  IF p_old_email IS NULL OR btrim(p_old_email) = ''
     OR p_new_email IS NULL OR btrim(p_new_email) = '' THEN
    RAISE EXCEPTION 'both old and new email are required'
      USING ERRCODE = '22023'; -- invalid_parameter_value
  END IF;

  IF lower(btrim(p_old_email)) = lower(btrim(p_new_email)) THEN
    RAISE EXCEPTION 'old and new email are the same'
      USING ERRCODE = '22023';
  END IF;

  SELECT id, marketplace_contact_sync_enabled INTO v_org_id, v_sync
  FROM public.organizations
  WHERE slug = p_org_slug
    AND is_active = true;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'org not found or not contact-sync-enabled: %', p_org_slug
      USING ERRCODE = 'BSNF1';
  END IF;

  -- ZNLY-777: the bookings this person made stay theirs under the new address, whatever the contact-sync switch says.
  -- copy_sync = migration 449's hatch: this one column may change on closed-day rows too, and writes no per-row audit entry.
  PERFORM set_config('app.copy_sync', 'on', true);
  UPDATE public.bookings
  SET marketplace_owner_email = lower(btrim(p_new_email))
  WHERE marketplace_owner_email = lower(btrim(p_old_email))
    AND branch_id IN (SELECT id FROM public.branches WHERE org_id = v_org_id);
  PERFORM set_config('app.copy_sync', 'off', true);

  IF v_sync IS NOT TRUE THEN
    RETURN jsonb_build_object('matched', false, 'updated', false);
  END IF;

  -- Match on the OLD address, same case-insensitive rule migration-336 uses.
  SELECT c.id, c.email INTO v_customer_id, v_old_stored
  FROM public.customers c
  WHERE c.org_id = v_org_id
    AND lower(c.email) = lower(btrim(p_old_email))
  LIMIT 1;

  -- No row here is the NORMAL case, not an error: the marketplace fans this out to every
  -- connected org without knowing which ones this customer has actually visited.
  IF v_customer_id IS NULL THEN
    INSERT INTO public.marketplace_contact_sync_log (org_id, customer_id, field, old_value, new_value, matched)
    VALUES (v_org_id, NULL, 'email', lower(btrim(p_old_email)), lower(btrim(p_new_email)), false);
    RETURN jsonb_build_object('matched', false, 'updated', false);
  END IF;

  UPDATE public.customers
  SET email = lower(btrim(p_new_email))
  WHERE id = v_customer_id;

  INSERT INTO public.marketplace_contact_sync_log (org_id, customer_id, field, old_value, new_value, matched)
  VALUES (v_org_id, v_customer_id, 'email', v_old_stored, lower(btrim(p_new_email)), true);

  RETURN jsonb_build_object('matched', true, 'updated', true);
END;
$$;
REVOKE ALL ON FUNCTION public.marketplace_update_customer_email(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_update_customer_email(text, text, text) TO service_role;

-- ── 5. settings, read in one place ─────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._customer_cancel_settings(p_settings jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $fn$
  SELECT jsonb_build_object(
    'enabled', COALESCE(p_settings->'customer_cancel_enabled' = 'true'::jsonb, false),
    'cutoff_hours', CASE WHEN jsonb_typeof(p_settings->'customer_cancel_cutoff_hours') = 'number'
                          AND (p_settings->>'customer_cancel_cutoff_hours') ~ '^[0-9]{1,3}$'
                          AND (p_settings->>'customer_cancel_cutoff_hours')::int <= 168
                         THEN (p_settings->>'customer_cancel_cutoff_hours')::int ELSE 2 END);
$fn$;
REVOKE ALL ON FUNCTION public._customer_cancel_settings(jsonb) FROM PUBLIC, anon, authenticated;

-- ── 6. the one rule. p_now: ZNLY-778 passes clock_timestamp() (now() is the transaction's start, before any lock wait). ──
CREATE OR REPLACE FUNCTION public.marketplace_cancel_check(p_booking_id uuid, p_email text, p_now timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $fn$
DECLARE
  v_visit uuid; v_cfg jsonb; v record; v_deadline timestamptz; v_reason text;
BEGIN
  SELECT b.visit_id, public._customer_cancel_settings(o.settings) INTO v_visit, v_cfg
  FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id JOIN public.organizations o ON o.id = br.org_id
  WHERE b.id = p_booking_id;

  SELECT COALESCE(bool_or(b.marketplace_owner_email = lower(btrim(p_email))), false) AS owned,
         bool_and(b.status = 'Cancelled') AS all_cancelled,
         bool_or(b.status IN ('In-Progress', 'Completed', 'No Show')) AS any_started,
         bool_or(b.status IN ('Pending', 'Confirmed')) AS any_open,
         min(b.start_datetime) FILTER (WHERE b.status IN ('Pending', 'Confirmed', 'In-Progress')) AS first_start,
         bool_or(b.payment_status IN ('paid', 'partial')) FILTER (WHERE b.status IN ('Pending', 'Confirmed', 'In-Progress')) AS paid,
         bool_or(b.is_locked) FILTER (WHERE b.status IN ('Pending', 'Confirmed', 'In-Progress')) AS locked
  INTO v
  FROM public.bookings b
  WHERE (v_visit IS NULL AND b.id = p_booking_id) OR b.visit_id = v_visit;

  IF NOT v.owned THEN
    RETURN jsonb_build_object('can_cancel', false, 'reason', 'NOT_MARKETPLACE', 'cancel_deadline', NULL);
  END IF;

  v_deadline := v.first_start - make_interval(hours => (v_cfg->>'cutoff_hours')::int);
  v_reason := CASE
    WHEN v.all_cancelled                                  THEN 'ALREADY_CANCELLED'
    WHEN NOT (v_cfg->>'enabled')::boolean                 THEN 'SELF_SERVICE_OFF'
    WHEN v.any_started AND v.any_open                     THEN 'STARTED'
    -- "no open row" also covers a row started early (In-Progress before its start time): it is never cancellable
    WHEN NOT v.any_open OR p_now > v.first_start          THEN 'NOT_UPCOMING'
    WHEN v.paid                                           THEN 'PAID'
    WHEN v.locked                                         THEN 'LOCKED'
    WHEN p_now > v_deadline                               THEN 'TOO_LATE'
  END;
  RETURN jsonb_build_object('can_cancel', v_reason IS NULL, 'reason', v_reason, 'cancel_deadline', v_deadline);
END;
$fn$;
REVOKE ALL ON FUNCTION public.marketplace_cancel_check(uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_cancel_check(uuid, text, timestamptz) TO service_role;

-- ── 7. lookup (body = migration 410 otherwise) ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.marketplace_lookup_customer(
  p_org_slug text,
  p_identifier_kind text,
  p_identifier_value text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET plan_cache_mode = force_custom_plan
AS $$
DECLARE
  v_org_id uuid;
  v_org_enabled boolean;
  v_staff_label text;
  v_staff_label_plural text;
  v_customer_id uuid;
  v_bookings jsonb;
  v_membership jsonb;
  v_packages jsonb;
  v_vouchers jsonb;
  v_total_visits bigint;
  v_referral_earnings numeric;
  v_owner text := lower(btrim(p_identifier_value));
  v_cancel jsonb;
  v_self_service jsonb;
BEGIN
  IF p_identifier_kind IS DISTINCT FROM 'email' THEN
    RAISE EXCEPTION 'unsupported identifier kind: %', p_identifier_kind
      USING ERRCODE = '22023'; -- invalid_parameter_value
  END IF;

  IF p_identifier_value IS NULL OR btrim(p_identifier_value) = '' THEN
    RAISE EXCEPTION 'identifier value is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT o.id, (o.marketplace_lookup_enabled = true OR o.marketplace_booking_enabled = true),
         COALESCE(i.staff_label, 'Staff'), COALESCE(i.staff_label_plural, 'Staff'),
         public._customer_cancel_settings(o.settings)
  INTO v_org_id, v_org_enabled, v_staff_label, v_staff_label_plural, v_cancel
  FROM public.organizations o
  LEFT JOIN public.industries i ON i.id = o.industry_type
  WHERE o.slug = p_org_slug
    AND o.is_active = true;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'org not found or not marketplace-enabled: %', p_org_slug
      USING ERRCODE = 'BSNF1';
  END IF;

  v_self_service := jsonb_build_object('cancel_enabled', v_cancel->'enabled', 'cutoff_hours', v_cancel->'cutoff_hours');

  SELECT c.id INTO v_customer_id
  FROM public.customers c
  WHERE c.org_id = v_org_id
    AND lower(c.email) = lower(p_identifier_value)
  LIMIT 1;

  -- Studio switched off after the customer booked: they still see what they booked (booking_source
  -- from migration 412, read at call time so apply order does not matter). Anyone else is refused
  -- exactly as before, including "no such customer", so a disabled org leaks nothing.
  IF NOT v_org_enabled AND (
       v_customer_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.bookings bk
                      WHERE bk.customer_id = v_customer_id AND bk.booking_source = 'marketplace'
                        AND bk.branch_id IN (SELECT id FROM public.branches WHERE org_id = v_org_id))
     ) THEN
    IF NOT EXISTS (SELECT 1 FROM public.bookings bk
                   WHERE bk.marketplace_owner_email = v_owner
                     AND bk.branch_id IN (SELECT id FROM public.branches WHERE org_id = v_org_id)) THEN
      RAISE EXCEPTION 'org not found or not marketplace-enabled: %', p_org_slug
        USING ERRCODE = 'BSNF1';
    END IF;
    -- ZNLY-777: let in by ownership only, so only the owned bookings come back: nothing from the customer record holding this email.
    v_customer_id := NULL;
  END IF;

  -- Bookings: this customer's bookings at this org plus the ones this email owns (ZNLY-777: create can attach by phone, so
  -- those can sit on another customer record), most recent first.
  SELECT coalesce(jsonb_agg(row_to_json(b) ORDER BY b.date DESC, b.start_time DESC), '[]'::jsonb)
  INTO v_bookings
  FROM (
    SELECT
      bk.booking_number,
      bk.status,
      bk.date,
      bk.start_time,
      bk.end_time,
      bk.service_name_snapshot,
      bk.service_duration_snapshot,
      bk.service_price_snapshot,
      bk.service_category_snapshot,
      bk.room_name_snapshot,
      bk.therapist_name_snapshot,
      bk.final_amount,
      bk.discount_amount,
      bk.special_requests,
      bk.customer_gender,
      bk.payment_status::text AS payment_status,
      -- what was really paid: payment records minus refunds (migration 099), never below 0, never the base/final price
      GREATEST(0,
        (SELECT COALESCE(SUM(pay.amount), 0) FROM public.payments pay WHERE pay.booking_id = bk.id)
        - (SELECT COALESCE(SUM(rf.amount), 0) FROM public.payment_refunds rf WHERE rf.booking_id = bk.id)) AS paid_amount,
      bk.visit_id,
      bk.service_id,
      bk.therapist_id,
      jsonb_build_object('id', br.id, 'name', br.name, 'phone', br.phone) AS branch,
      public.marketplace_cancel_check(bk.id, p_identifier_value) AS self_service
    FROM public.bookings bk
    JOIN public.branches br ON br.id = bk.branch_id AND br.org_id = v_org_id
    -- two index reads (customer, owner) instead of an OR over all bookings
    WHERE bk.id IN (SELECT x.id FROM public.bookings x WHERE x.customer_id = v_customer_id
                    UNION ALL
                    SELECT x.id FROM public.bookings x WHERE x.marketplace_owner_email = v_owner)
  ) b;

  IF v_customer_id IS NULL THEN
    RETURN jsonb_build_object(
      'found', v_bookings <> '[]'::jsonb,
      'self_service', v_self_service,
      'staff_label', v_staff_label,
      'staff_label_plural', v_staff_label_plural,
      'bookings', v_bookings,
      'membership', NULL,
      'packages', '[]'::jsonb,
      'vouchers', '[]'::jsonb,
      'total_visits', 0,
      'referral_earnings', 0
    );
  END IF;

  -- Total visits: completed bookings only -- "booked" and "visited" aren't the same thing,
  -- and a cross-studio profile tile titled "visits" should count the latter.
  SELECT count(*) INTO v_total_visits
  FROM public.bookings bk
  WHERE bk.customer_id = v_customer_id
    AND bk.status = 'Completed'
    AND bk.branch_id IN (SELECT id FROM public.branches WHERE org_id = v_org_id);

  -- Membership: most recent enrollment, same status computation
  -- list_membership_status_for_org (migration-087) uses, but including balance/dates since
  -- this is the customer reading their OWN record (that function deliberately hides balance
  -- because it's staff-facing).
  SELECT jsonb_build_object(
    'tier_name', t.name,
    'membership_number', m.membership_number,
    'balance', m.balance,
    'total_deposited', m.total_deposited,
    'activation_date', m.activation_date,
    'expiry_date', m.expiry_date,
    'status', CASE
      WHEN m.activation_date IS NULL THEN
        CASE
          WHEN m.balance <= 0 AND m.total_deposited > 0 THEN 'depleted'
          WHEN m.total_deposited >= t.advance_amount THEN 'active'
          ELSE 'pending'
        END
      WHEN m.balance <= 0 THEN 'depleted'
      WHEN m.expiry_date IS NOT NULL AND m.expiry_date < (now() AT TIME ZONE 'Asia/Kathmandu')::date THEN 'lapsed'
      ELSE 'active'
    END
  )
  INTO v_membership
  FROM public.memberships m
  JOIN public.membership_tiers t ON t.id = m.tier_id
  WHERE m.org_id = v_org_id
    AND m.customer_id = v_customer_id
  ORDER BY m.created_at DESC
  LIMIT 1;

  -- Packages: this customer's packages at this org, using the existing package_balances
  -- view for sessions_used/remaining/status.
  SELECT coalesce(jsonb_agg(row_to_json(p) ORDER BY p.issued_date DESC), '[]'::jsonb)
  INTO v_packages
  FROM (
    SELECT
      pk.package_code,
      pt.name AS package_type_name,
      pb.expiry_date,
      pb.sessions_total,
      pb.sessions_used,
      pb.sessions_remaining,
      pb.status,
      pk.issued_date,
      pk.paid_amount
    FROM public.package_balances pb
    JOIN public.packages pk ON pk.id = pb.package_id
    JOIN public.package_types pt ON pt.id = pk.package_type_id
    WHERE pb.org_id = v_org_id
      AND pb.customer_id = v_customer_id
  ) p;

  -- Vouchers: count + remaining balance only (not full redemption history -- a summary
  -- tile, not a ledger). voucher_balances (migration-072) predates vouchers.customer_id
  -- (migration-082) and was never re-created to expose it, so this joins vouchers directly
  -- rather than relying on that view having the column.
  SELECT coalesce(jsonb_agg(row_to_json(v) ORDER BY v.issued_date DESC), '[]'::jsonb)
  INTO v_vouchers
  FROM (
    SELECT
      vo.voucher_code,
      vo.issued_date,
      vo.expiry_date,
      vo.total_amount_issued,
      vo.total_amount_issued - COALESCE(vc.total_claimed, 0) AS remaining_balance
    FROM public.vouchers vo
    LEFT JOIN (
      SELECT voucher_id, SUM(amount_claimed) AS total_claimed
      FROM public.voucher_claims
      GROUP BY voucher_id
    ) vc ON vc.voucher_id = vo.id
    WHERE vo.org_id = v_org_id
      AND vo.customer_id = v_customer_id
  ) v;

  -- Referral earnings: sum of this customer's own referral_credits ledger (migration-067)
  -- at this org -- the reward actually credited, not the pending/not-yet-earned amount.
  SELECT coalesce(SUM(rc.amount), 0) INTO v_referral_earnings
  FROM public.customer_referral_credits rc
  WHERE rc.org_id = v_org_id
    AND rc.customer_id = v_customer_id;

  RETURN jsonb_build_object(
    'found', true,
    'self_service', v_self_service,
    'staff_label', v_staff_label,
    'staff_label_plural', v_staff_label_plural,
    'bookings', v_bookings,
    'membership', v_membership,
    'packages', v_packages,
    'vouchers', v_vouchers,
    'total_visits', v_total_visits,
    'referral_earnings', v_referral_earnings
  );
END;
$$;
REVOKE ALL ON FUNCTION public.marketplace_lookup_customer(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_lookup_customer(text, text, text) TO service_role;

-- ── 8. booking page settings (body = migration 514 + customer_cancel in both return paths) ─────────────────────────
CREATE OR REPLACE FUNCTION public.public_get_online_booking_settings(p_org_slug text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
DECLARE v_multi boolean; v_settings jsonb; v_found boolean := false;
BEGIN
  SELECT true, COALESCE(o.multi_service_bookings, false), COALESCE(o.settings, '{}'::jsonb) INTO v_found, v_multi, v_settings
  FROM public.organizations o WHERE o.slug = p_org_slug AND o.is_active = true AND o.marketplace_booking_enabled = true;
  IF NOT COALESCE(v_found, false) OR NOT v_multi THEN
    RETURN jsonb_build_object('multi_service_bookings', false, 'max_online_services', 1, 'customer_cancel', public._customer_cancel_settings(v_settings));
  END IF;
  RETURN jsonb_build_object('multi_service_bookings', true, 'max_online_services', public._online_max_services(true, v_settings),
                            'customer_cancel', public._customer_cancel_settings(v_settings));
END $$;
REVOKE ALL ON FUNCTION public.public_get_online_booking_settings(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_get_online_booking_settings(text) TO anon, authenticated, service_role;

-- ── 9. settings writer (body = migration 514 + the two keys) ───────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.update_org_profile_settings(p_key text, p_value jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_org_id   uuid := get_user_org_id();
  v_role     text := get_user_role();
  v_settings jsonb;
BEGIN
  IF v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'update_org_profile_settings: admin only';
  END IF;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'update_org_profile_settings: no organization context';
  END IF;

  IF p_key NOT IN (
    'about', 'amenities', 'included_with_visit', 'optional_extras',
    'cancellation_policy', 'use_provider_profile_layout',
    'calendar_start_time', 'calendar_end_time', 'calendar_interval_minutes',
    'calendar_show_full_day', 'cancellation_reasons',
    'billing_legal_name', 'billing_pan', 'billing_address', 'billing_phone',
    'billing_email', 'billing_tax_mode', 'billing_vat_rate',
    'billing_invoice_prefix', 'billing_footer_text', 'billing_enabled',
    'role_access', 'reports_pin_required', 'max_online_services',
    'customer_cancel_enabled', 'customer_cancel_cutoff_hours'
  ) THEN
    RAISE EXCEPTION 'update_org_profile_settings: unknown setting key %', p_key;
  END IF;

  IF p_key = 'billing_tax_mode' AND p_value::text NOT IN ('"inclusive"', '"addon"', '"none"') THEN
    RAISE EXCEPTION 'update_org_profile_settings: billing_tax_mode must be inclusive, addon, or none';
  END IF;
  IF p_key = 'billing_enabled' AND jsonb_typeof(p_value) <> 'boolean' THEN
    RAISE EXCEPTION 'update_org_profile_settings: billing_enabled must be a boolean';
  END IF;

  -- ZNLY-411: role_access holds DENIALS only, e.g. {"manager":{"reports":false}}. Missing = allowed (today's default).
  IF p_key = 'role_access' THEN
    IF jsonb_typeof(p_value) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_each(p_value) r
                  WHERE r.key NOT IN ('manager', 'admin_viewer')
                     OR jsonb_typeof(r.value) <> 'object'
                     OR EXISTS (SELECT 1 FROM jsonb_each(r.value) a
                                WHERE a.key NOT IN ('staff', 'reports', 'settings', 'payroll') OR a.value <> 'false'::jsonb))
    THEN
      RAISE EXCEPTION 'update_org_profile_settings: role_access only takes away staff, reports, settings or payroll from manager or admin_viewer';
    END IF;
  END IF;
  -- ZNLY-748: services per online booking, a whole number 2..10 (a JSON number: "3" as text is refused).
  IF p_key = 'max_online_services'
     AND NOT COALESCE(CASE WHEN jsonb_typeof(p_value) = 'number'
                           THEN (p_value #>> '{}')::numeric BETWEEN 2 AND 10 AND (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric) END, false) THEN
    RAISE EXCEPTION 'update_org_profile_settings: max_online_services must be a whole number from 2 to 10';
  END IF;
  IF p_key = 'max_online_services' THEN p_value := to_jsonb((p_value #>> '{}')::numeric::int); END IF;   -- stored as an integer: 4.0 -> 4
  -- ZNLY-777: customer self-service cancellation
  IF p_key = 'customer_cancel_enabled' AND jsonb_typeof(p_value) IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'update_org_profile_settings: customer_cancel_enabled must be a boolean';
  END IF;
  IF p_key = 'customer_cancel_cutoff_hours' THEN
    IF NOT COALESCE(CASE WHEN jsonb_typeof(p_value) = 'number'
                         THEN (p_value #>> '{}')::numeric BETWEEN 0 AND 168 AND (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric) END, false) THEN
      RAISE EXCEPTION 'update_org_profile_settings: customer_cancel_cutoff_hours must be a whole number from 0 to 168';
    END IF;
    p_value := to_jsonb((p_value #>> '{}')::numeric::int);
  END IF;
  IF p_key = 'reports_pin_required' THEN
    IF jsonb_typeof(p_value) <> 'boolean' THEN
      RAISE EXCEPTION 'update_org_profile_settings: reports_pin_required must be a boolean';
    END IF;
    IF p_value = 'true'::jsonb AND NOT EXISTS (SELECT 1 FROM public.org_report_pins WHERE org_id = v_org_id) THEN
      RAISE EXCEPTION 'update_org_profile_settings: set a Reports PIN first';
    END IF;
  END IF;

  UPDATE public.organizations
  SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), ARRAY[p_key], p_value, true)
  WHERE id = v_org_id
  RETURNING settings INTO v_settings;

  IF v_settings IS NULL THEN
    RAISE EXCEPTION 'update_org_profile_settings: organization % not found', v_org_id;
  END IF;

  RETURN v_settings;
END;
$function$;

INSERT INTO public.schema_migrations (version, name) VALUES ('518', 'cancel-owner-and-reads') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
