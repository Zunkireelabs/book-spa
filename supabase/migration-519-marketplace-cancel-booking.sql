-- Migration 519 (ZNLY-778, customer cancel 2/3): the cancel itself. Needs 518 (owner column + marketplace_cancel_check).
--   * marketplace_cancel_booking(slug, booking_number, email, key): service_role only, called by the marketplace-cancel-booking edge function.
--     One transaction: lock the visit's rows, check ownership, replay the key, run marketplace_cancel_check, cancel every Pending/Confirmed row.
--     Business refusals are returned ({success:false, error_code, ...}) and write nothing.
--   * marketplace_cancel_requests: the request keys of cancels that changed rows, with the answer given (a retry gets it verbatim).
--   * booking_cancelled_by_guest: one inbox item per cancel, to the recipients of notify_new_online_booking (361). Change both together.
--   * bookings.moved_to_id: the row a reschedule replaced this one with. reschedule_booking (body = 518 + that one assignment; visit_reschedule goes
--     through it) writes it, the cancel follows it: the customer's old booking number cancels the booking as it stands now. No backfill.
--   * marketplace_lookup_customer (body = 518 otherwise): a booking that was moved is listed once, as its new row; the owner also sees the rows staff added
--     to their visit (no owner), without special_requests / customer_gender unless the row is theirs another way. Otherwise they could never cancel it.
-- LOCK ORDER (see 514's note): booking row locks FIRST (by id), then online:<branch>:<date>, which _01_bookings_day_lock takes on the status UPDATE.
--   That is the order of a staff check-in / cancel / reschedule (row, then the trigger). Do NOT take the day lock up front: it would deadlock with them.
--   A staff payment (record_booking_payment) takes the row lock only.
-- Idempotent. Rollback (manual): DROP FUNCTION public.marketplace_cancel_booking(text, text, text, uuid, timestamptz, text[]); DROP TABLE public.marketplace_cancel_requests;
--   re-run reschedule_booking, bookings_marketplace_owner and marketplace_lookup_customer from 518, then ALTER TABLE public.bookings DROP COLUMN moved_to_id.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. a moved row points at its replacement. No FK: the replacement may be deleted later, readers join and treat a dead link as "not moved". ──
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS moved_to_id uuid NULL;
COMMENT ON COLUMN public.bookings.moved_to_id IS 'ZNLY-778: the booking reschedule_booking replaced this one with. No FK; a link to a deleted row means nothing.';

-- body = migration 518 + moved_to_id in the client rule
CREATE OR REPLACE FUNCTION public.bookings_marketplace_owner()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $fn$
BEGIN
  -- same "is this the client API" test as migration 497; definer functions, service_role and migrations pass
  IF current_user IN ('authenticated', 'anon') THEN
    IF NEW.marketplace_owner_email IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.marketplace_owner_email END)
       OR NEW.moved_to_id IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.moved_to_id END) THEN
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
      -- ZNLY-778: a row the caller sees only as "staff added this to my visit" keeps its notes and gender to itself
      CASE WHEN bk.marketplace_owner_email = v_owner OR bk.customer_id = v_customer_id THEN bk.special_requests END AS special_requests,
      CASE WHEN bk.marketplace_owner_email = v_owner OR bk.customer_id = v_customer_id THEN bk.customer_gender END AS customer_gender,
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
    -- index reads (customer, owner, the owner's visits) instead of an OR over all bookings
    WHERE bk.id IN (SELECT x.id FROM public.bookings x WHERE x.customer_id = v_customer_id
                    UNION ALL
                    SELECT x.id FROM public.bookings x WHERE x.marketplace_owner_email = v_owner
                    UNION ALL
                    -- ZNLY-778: rows with no owner in a visit this email owns, unless the visit has a second owner (the cancel's own rule)
                    SELECT x.id FROM public.bookings o JOIN public.bookings x ON x.visit_id = o.visit_id AND x.marketplace_owner_email IS NULL
                    WHERE o.marketplace_owner_email = v_owner
                      AND NOT EXISTS (SELECT 1 FROM public.bookings z WHERE z.visit_id = o.visit_id AND z.marketplace_owner_email <> v_owner))
      AND NOT EXISTS (SELECT 1 FROM public.bookings nx WHERE nx.id = bk.moved_to_id)   -- ZNLY-778: a moved booking is listed once, as its new row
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

-- ── 2. the cancel ──
CREATE TABLE IF NOT EXISTS public.marketplace_cancel_requests (
  idempotency_key uuid        PRIMARY KEY,
  booking_ids     uuid[]      NOT NULL,   -- the visit's rows at the time; "same visit" = overlaps the visit's rows now
  response        jsonb       NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.marketplace_cancel_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marketplace_cancel_requests FROM PUBLIC, anon, authenticated, service_role;
-- a view-only login writes nothing (migration 505's guard, same trigger every table carries; the znly-697 C1 check)
CREATE OR REPLACE TRIGGER "_00_view_only" BEFORE INSERT OR UPDATE OR DELETE ON public.marketplace_cancel_requests FOR EACH ROW EXECUTE FUNCTION public.refuse_view_only();

-- p_now is for tests (the exact-deadline case). The edge function never sends it: the time is read AFTER the row locks are held.
-- p_expected_starts: the start of every service the customer was looking at, 'YYYY-MM-DDTHH:MM' Kathmandu, any order. If staff moved, added or removed one since, nothing is cancelled.
DROP FUNCTION IF EXISTS public.marketplace_cancel_booking(text, text, text, uuid, timestamptz);
DROP FUNCTION IF EXISTS public.marketplace_cancel_booking(text, text, text, uuid, timestamptz, text);
CREATE OR REPLACE FUNCTION public.marketplace_cancel_booking(
  p_org_slug text, p_booking_number text, p_email text, p_idempotency_key uuid, p_now timestamptz DEFAULT NULL, p_expected_starts text[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $fn$
DECLARE
  v_org     uuid;
  v_cfg     jsonb;
  v_email   text := lower(btrim(p_email));
  v_id      uuid;
  v_visit   uuid;
  v_visit2  uuid;
  v_branch  uuid;
  v_ids     uuid[];
  v_done    uuid[];
  v_owned   boolean;
  v_other   boolean;
  v_req     record;
  v_check   jsonb;
  v_reason  text;
  v_out     jsonb;
  v_branchj jsonb;
  v_body    text;
  -- one answer for: unknown number, another org's, someone else's, a desk booking, a pre-518 booking, a visit with two owners
  v_missing jsonb;
BEGIN
  IF p_idempotency_key IS NULL OR COALESCE(v_email, '') = '' THEN
    RAISE EXCEPTION 'marketplace_cancel_booking: email and idempotency key are required' USING ERRCODE = '22023';
  END IF;

  SELECT o.id, public._customer_cancel_settings(o.settings) INTO v_org, v_cfg
  FROM public.organizations o WHERE o.slug = p_org_slug AND o.is_active = true;
  IF v_org IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'ORG_NOT_ENABLED', 'message', 'This business is not available.',
                              'cutoff_hours', NULL, 'cancel_deadline', NULL, 'branch', NULL);
  END IF;
  v_missing := jsonb_build_object('success', false, 'error_code', 'BOOKING_NOT_FOUND', 'message', 'We could not find this booking.',
                                  'cutoff_hours', v_cfg->'cutoff_hours', 'cancel_deadline', NULL, 'branch', NULL);

  SELECT b.id, b.visit_id, b.branch_id INTO v_id, v_visit, v_branch
  FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id AND br.org_id = v_org
  WHERE b.booking_number = btrim(p_booking_number);
  IF v_id IS NULL THEN RETURN v_missing; END IF;

  -- staff may have moved it since the customer got this number: go to the row that stands for it now
  WITH RECURSIVE chain (id, depth) AS (
    SELECT v_id, 0
    UNION ALL
    SELECT n.id, c.depth + 1 FROM chain c JOIN public.bookings b ON b.id = c.id JOIN public.bookings n ON n.id = b.moved_to_id WHERE c.depth < 1000)
  SELECT b.id, b.visit_id, b.branch_id INTO v_id, v_visit, v_branch
  FROM chain c JOIN public.bookings b ON b.id = c.id ORDER BY c.depth DESC LIMIT 1;

  SELECT array_agg(x.id) INTO v_ids FROM (
    SELECT b.id FROM public.bookings b
    WHERE b.id = v_id OR b.visit_id = v_visit
    ORDER BY b.id FOR UPDATE) x;
  IF v_ids IS NULL THEN RETURN v_missing; END IF;
  -- staff put this booking into a visit (or took it out) while we waited: what we locked is no longer the visit
  SELECT b.visit_id INTO v_visit2 FROM public.bookings b WHERE b.id = v_id;
  IF v_visit2 IS DISTINCT FROM v_visit THEN
    RAISE EXCEPTION 'marketplace_cancel_booking: the visit changed while waiting' USING ERRCODE = '40001';
  END IF;

  -- staff moved this booking, or another service of the visit, while we waited: its new row is not among the locked ones
  IF EXISTS (SELECT 1 FROM public.bookings b JOIN public.bookings n ON n.id = b.moved_to_id
              WHERE b.id = ANY (v_ids) AND n.id <> ALL (v_ids)) THEN
    RAISE EXCEPTION 'marketplace_cancel_booking: a booking was moved while waiting' USING ERRCODE = '40001';
  END IF;

  -- rows with no owner (staff added them) go with the visit; a second owner makes it nobody's to cancel
  SELECT COALESCE(bool_or(b.marketplace_owner_email = v_email), false),
         COALESCE(bool_or(b.marketplace_owner_email <> v_email), false)
  INTO v_owned, v_other
  FROM public.bookings b WHERE b.id = ANY (v_ids);
  IF NOT v_owned OR v_other THEN RETURN v_missing; END IF;

  -- a retry gets the first answer, whatever the switch or the clock say now
  SELECT booking_ids, response INTO v_req FROM public.marketplace_cancel_requests WHERE idempotency_key = p_idempotency_key;
  IF FOUND AND v_req.booking_ids && v_ids THEN RETURN v_req.response; END IF;

  SELECT jsonb_build_object('id', br.id, 'name', br.name, 'phone', br.phone) INTO v_branchj
  FROM public.branches br WHERE br.id = v_branch;

  v_check := public.marketplace_cancel_check(v_id, v_email, COALESCE(p_now, clock_timestamp()));
  v_reason := CASE WHEN v_req.response IS NOT NULL THEN 'IDEMPOTENCY_KEY_CONFLICT' ELSE v_check->>'reason' END;

  IF v_reason = 'NOT_MARKETPLACE' THEN RETURN v_missing; END IF;
  IF p_expected_starts IS NOT NULL AND COALESCE(v_reason, '') NOT IN ('IDEMPOTENCY_KEY_CONFLICT', 'ALREADY_CANCELLED')
     AND ARRAY(SELECT e FROM unnest(p_expected_starts) e ORDER BY e) IS DISTINCT FROM
         ARRAY(SELECT to_char(b.date + b.start_time, 'YYYY-MM-DD"T"HH24:MI') AS s FROM public.bookings b
               WHERE b.id = ANY (v_ids) AND b.status <> 'Cancelled' ORDER BY s) THEN
    v_reason := 'BOOKING_CHANGED';
  END IF;
  IF v_reason IS NOT NULL AND v_reason <> 'ALREADY_CANCELLED' THEN
    RETURN jsonb_build_object('success', false, 'error_code', v_reason,
      'message', CASE v_reason
        WHEN 'IDEMPOTENCY_KEY_CONFLICT' THEN 'This request key was already used for another booking.'
        WHEN 'BOOKING_CHANGED'  THEN 'The studio changed this booking, so it was not cancelled.'
        WHEN 'SELF_SERVICE_OFF' THEN 'This business does not take online cancellations. Please contact them to cancel.'
        WHEN 'STARTED'          THEN 'This visit has already started. Please contact the business.'
        WHEN 'NOT_UPCOMING'     THEN 'This booking is no longer upcoming, so it cannot be cancelled online.'
        WHEN 'PAID'             THEN 'A payment has been taken for this booking. Please contact the business to cancel.'
        WHEN 'LOCKED'           THEN 'This booking can no longer be changed online. Please contact the business.'
        WHEN 'TOO_LATE'         THEN 'It is too late to cancel this booking online. Please contact the business.'
        ELSE 'This booking cannot be cancelled online.' END,
      'cutoff_hours', v_cfg->'cutoff_hours', 'cancel_deadline', v_check->'cancel_deadline', 'branch', v_branchj);
  END IF;

  IF v_reason IS NULL THEN
    WITH u AS (
      UPDATE public.bookings SET status = 'Cancelled', cancellation_reason = 'Cancelled by customer on Zennly'
      WHERE id = ANY (v_ids) AND status IN ('Pending', 'Confirmed')
      RETURNING id)
    SELECT array_agg(u.id) INTO v_done FROM u;
  ELSE
    -- a row that was moved away is not a cancelled service: its replacement is
    SELECT array_agg(b.id) INTO v_done FROM public.bookings b
    WHERE b.id = ANY (v_ids) AND b.status = 'Cancelled' AND NOT EXISTS (SELECT 1 FROM public.bookings n WHERE n.id = b.moved_to_id);
  END IF;

  WITH r AS (
    SELECT row_number() OVER (ORDER BY b.date, b.start_time, b.created_at) - 1 AS row_index, b.*
    FROM public.bookings b WHERE b.id = ANY (v_done))
  SELECT jsonb_build_object('success', true, 'already_cancelled', v_reason IS NOT NULL, 'visit_id', v_visit,
           'booking_numbers', jsonb_agg(r.booking_number ORDER BY r.row_index),
           'total', COALESCE(sum(r.final_amount), 0),
           'rows', jsonb_agg(jsonb_build_object('row_index', r.row_index, 'booking_number', r.booking_number, 'service_id', r.service_id,
                     'service_name_snapshot', r.service_name_snapshot, 'therapist_id', r.therapist_id, 'therapist_name_snapshot', r.therapist_name_snapshot,
                     'date', r.date, 'start_time', r.start_time, 'end_time', r.end_time, 'final_amount', r.final_amount) ORDER BY r.row_index),
           'branch', v_branchj)
  INTO v_out FROM r;

  IF v_reason = 'ALREADY_CANCELLED' THEN RETURN v_out; END IF;

  -- two visits racing on one key: the loser gets 23505 here, rolls back, and the edge function answers 503 RETRY
  INSERT INTO public.marketplace_cancel_requests (idempotency_key, booking_ids, response) VALUES (p_idempotency_key, v_ids, v_out);

  BEGIN
    SELECT concat_ws(' · ',
             NULLIF((array_agg(b.customer_name ORDER BY b.start_datetime))[1], ''),
             NULLIF(string_agg(b.service_name_snapshot, ', ' ORDER BY b.start_datetime), ''),
             to_char(min(b.date + b.start_time), 'Dy FMDD Mon') || ', ' || lower(to_char(min(b.date + b.start_time), 'FMHH12:MIAM')))
    INTO v_body
    FROM public.bookings b WHERE b.id = ANY (v_done);

    -- recipients = notify_new_online_booking (361)
    INSERT INTO public.notifications (user_id, type, title, body, booking_id)
    SELECT u.id, 'booking_cancelled_by_guest', 'Booking cancelled by guest', v_body,
           (SELECT b.id FROM public.bookings b WHERE b.id = ANY (v_done) ORDER BY b.start_datetime LIMIT 1)
      FROM public.users u
     WHERE u.org_id = v_org
       AND u.is_active
       AND (
         u.role = 'admin'
         OR (
           u.role IN ('manager', 'staff')
           AND (
             (u.role = 'manager' AND u.branch_id = v_branch)
             OR (u.role = 'staff' AND public._user_effective_branch(u.id) = v_branch)
             OR EXISTS (SELECT 1 FROM public.user_branches ub WHERE ub.user_id = u.id AND ub.branch_id = v_branch)
           )
         )
       );
  EXCEPTION WHEN OTHERS THEN
    -- Never let a notification problem fail a customer's cancel.
    RAISE WARNING 'marketplace_cancel_booking: notification failed for booking %: %', v_id, SQLERRM;
  END;

  RETURN v_out;
END;
$fn$;
REVOKE ALL ON FUNCTION public.marketplace_cancel_booking(text, text, text, uuid, timestamptz, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_cancel_booking(text, text, text, uuid, timestamptz, text[]) TO service_role;

INSERT INTO public.schema_migrations (version, name) VALUES ('519', 'marketplace-cancel-booking') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
