-- Migration 525 (ZNLY-793, customer reschedule 2/3: the MOVE). Needs 518, 519 and 524 (the check, the request table); the AC5 property test also needs 521. Spec: temp_ss/SPEC-customer-reschedule-slices-2-3.md.
--   * _reschedule_booking_impl(..., p_actor, p_customer): the whole body of reschedule_booking WITHOUT its role / organization / branch checks. REVOKED from PUBLIC, anon, authenticated AND service_role
--     (a free p_actor would be a spoof): only the two wrappers call it. The customer path (p_customer = true) writes created_by NULL (the "online booking" marker, so the online caps still apply),
--     keeps the status the booking had (Confirmed stays Confirmed), and gives a NULL-visit booking's new row a FRESH visit_id; the request row stores it as visit_key, so the cap key survives every move.
--     The staff path is unchanged: a new Pending row, created_by = auth.uid(), visit_id carried as is.
--   * reschedule_booking (staff): keeps its role / org / branch checks and calls the impl. Same signature, grants, errors and order of errors as 522. The price rule is now ONE function
--     (_reschedule_base_amount) used by the impl and by the customer's move for its price promise: a tiered, non-combo service takes the NEW person's tier price, anything else keeps its base.
--   * notify_new_online_booking (361): returns early when app.skip_online_notify = 'on' (set by the impl's customer path only), so a move gives ONE inbox item ("Customer rescheduled"), not two.
--   * marketplace_reschedule_booking(slug, number, email, key, new date, new start, professional, expected price, expected starts, now): service_role only. 519's skeleton. Lock order: the visit's rows by id,
--     then every day key (old and new day of each open row) in _bookings_day_lock's own order (key text), then ownership/replay/check/price/writes, the clock read after the locks.
--     One shift for the whole visit (430). Writes inside BEGIN..EXCEPTION: time-taken SQLSTATEs -> TIME_GONE, the beyond-window trigger -> TOO_FAR_AHEAD, a failed price promise -> PRICE_CHANGED;
--     everything else (40001, 23505, ...) is raised. Only the customer's own moves are counted (marketplace_reschedule_requests, by visit_key); a staff move never uses a move.
--     History text: cancellation_reason 'Rescheduled by customer on Zennly' (the actor reads "System" until ZNLY-781). Inbox: booking_rescheduled_by_guest, same recipients as the cancel's item.
-- Idempotent. Rollback: supabase/rollback/525-customer-reschedule-move.sql.
-- g2-ok: every jsonb-returning function here is plpgsql with plan_cache_mode = force_custom_plan (the refusal helper is plain sql over constants).
-- Applied: stage - / prod -.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. small helpers (internal; nobody but the functions below calls them) ──
CREATE OR REPLACE FUNCTION public._reschedule_refusal(p_code text, p_message text, p_extra jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $f$
  SELECT jsonb_build_object('success', false, 'error_code', p_code, 'message', p_message) || COALESCE(p_extra, '{}'::jsonb);
$f$;
-- the base price a rescheduled row is written with: a tiered, non-combo service takes the NEW person's tier price (nobody / no tier = the standard price); anything else keeps its base
CREATE OR REPLACE FUNCTION public._reschedule_base_amount(p_booking_id uuid, p_service_id uuid, p_orig_base numeric, p_therapist_id uuid)
RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public' AS $f$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.services s WHERE s.id = p_service_id AND s.price_type = 'tiered')
               AND NOT EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = p_booking_id)
              THEN public.service_price_for_therapist(p_service_id, p_therapist_id)
              ELSE p_orig_base END;
$f$;
REVOKE ALL ON FUNCTION public._reschedule_refusal(text, text, jsonb), public._reschedule_base_amount(uuid, uuid, numeric, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- ── 2. the inbox trigger: stay quiet for a customer's own reschedule (body = the live one + the early return) ──
CREATE OR REPLACE FUNCTION public.notify_new_online_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_org   uuid;
  v_body  text;
BEGIN
  -- 525: a customer's own reschedule (marketplace_reschedule_booking) writes one "Customer rescheduled" item; the moved row must not also announce a NEW online booking
  IF current_setting('app.skip_online_notify', true) = 'on' THEN
    RETURN NEW;
  END IF;

  -- A multi-service visit is one row per service sharing a booking_group_id: notify once, on the first row.
  IF NEW.booking_group_id IS NOT NULL AND EXISTS (
    SELECT 1
      FROM public.notifications n
      JOIN public.bookings b2 ON b2.id = n.booking_id
     WHERE n.type = 'new_online_booking'
       AND b2.booking_group_id = NEW.booking_group_id
  ) THEN
    RETURN NEW;
  END IF;

  SELECT br.org_id INTO v_org FROM public.branches br WHERE br.id = NEW.branch_id;
  IF v_org IS NULL THEN
    RETURN NEW;
  END IF;

  v_body := concat_ws(' · ',
    NULLIF(NEW.customer_name, ''),
    NULLIF(NEW.service_name_snapshot, ''),
    to_char(NEW.date, 'Dy FMDD Mon') || ', ' || lower(to_char(NEW.start_time, 'FMHH12:MIAM'))
  );

  INSERT INTO public.notifications (user_id, type, title, body, booking_id)
  SELECT u.id, 'new_online_booking', 'New online booking', v_body, NEW.id
    FROM public.users u
   WHERE u.org_id = v_org
     AND u.is_active
     AND (
       u.role = 'admin'
       OR (
         u.role IN ('manager', 'staff')
         AND (
           (u.role = 'manager' AND u.branch_id = NEW.branch_id)
           OR (u.role = 'staff' AND public._user_effective_branch(u.id) = NEW.branch_id)  -- ZNLY-113: lent staff follow the window
           OR EXISTS (SELECT 1 FROM public.user_branches ub WHERE ub.user_id = u.id AND ub.branch_id = NEW.branch_id)
         )
       )
     );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never let a notification problem fail a customer's booking.
  RAISE WARNING 'notify_new_online_booking failed for booking %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$function$;

-- ── 3. the shared body, and the staff wrapper on top of it ──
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
  v_base := public._reschedule_base_amount(v_orig.id, v_orig.service_id, v_orig.base_amount, p_therapist_id);   -- 525: the one pricing rule, shared with the customer's move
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
  -- 525: the customer's move keeps the status it had (Confirmed stays Confirmed) and, for a booking with no visit_id, gives the new row a FRESH visit_id (later copies carry it), and the
  -- request row stores THAT as its visit_key, so the cap key COALESCE(visit_id, id) is the same on every later move and the cap cannot reset. A fresh uuid, NOT the old booking's id: visit
  -- functions resolve a key that equals a booking id as that booking (_visit_rows, 430), so a visit_id equal to the cancelled old row's id would make a staff visit edit land on the cancelled row.
  -- The staff path stays as it was: a new Pending row, visit_id carried as is.
  v_status := CASE WHEN p_customer AND v_orig.status IN ('Pending', 'Confirmed') THEN v_orig.status ELSE 'Pending' END;
  v_visit  := CASE WHEN p_customer AND v_orig.visit_id IS NULL THEN gen_random_uuid() ELSE v_orig.visit_id END;
  IF p_customer THEN PERFORM set_config('app.skip_online_notify', 'on', true); END IF;   -- the move writes ONE "Customer rescheduled" item itself; the new row must not also say "New online booking"

  -- New booking: same branch/service/customer/pricing/discount as the original;
  -- date/start_time/therapist/room take the new values. Status starts Pending (staff) or as before (customer, 525) —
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

  -- 525: everything after the caller's role / organization / branch is _reschedule_booking_impl (the same body the customer's move runs)
  RETURN public._reschedule_booking_impl(p_booking_id, p_date, p_start_time, p_therapist_id, p_room_id, p_reason, p_override_reason, auth.uid(), false);
END;
$function$;
-- ── 5. the customer's move ──
-- p_expected_starts: the start of every open service the customer was looking at, 'YYYY-MM-DDTHH:MM' Kathmandu, any order (as 519). NULL = not checked.
-- p_now is for tests (the deadline cases). The edge function never sends it: the clock is read AFTER the row locks are held.
-- Reply: success with the new booking, or {success:false, error_code, message, ...} with nothing written. Only a serialization failure (40001) and a lost key race (23505) are RAISED:
-- the edge function answers 503 RETRY, and the retry sees the winner's rows (or its key).
CREATE OR REPLACE FUNCTION public.marketplace_reschedule_booking(
  p_org_slug text, p_booking_number text, p_email text, p_idempotency_key uuid, p_new_date date, p_new_start time without time zone,
  p_professional uuid, p_expected_price numeric, p_expected_starts text[], p_now timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $fn$
DECLARE
  v_org      uuid;
  v_cfg      jsonb;
  v_email    text := lower(btrim(COALESCE(p_email, '')));
  v_id       uuid;
  v_visit    uuid;
  v_visit2   uuid;
  v_branch   uuid;
  v_ids      uuid[];
  v_owned    boolean;
  v_other    boolean;
  v_key      uuid;
  v_req      record;
  v_check    jsonb;
  v_mode     text;
  v_reason   text;
  v_clock    timestamptz;
  v_today    date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
  v_adv      int;
  v_first    timestamptz;
  v_delta    interval;
  v_new_dt   timestamptz;
  v_rows     record;
  v_lock     record;
  v_chk      jsonb;
  v_any_day  record;
  v_nd       date;
  v_nt       time;
  v_open     time;
  v_close    time;
  v_wh       record;
  v_who      uuid;
  v_who_row  record;
  v_old_tot  numeric := 0;
  v_new_tot  numeric := 0;
  v_written  numeric;
  v_base     numeric;
  v_res      jsonb;
  v_new_ids  uuid[] := '{}';
  v_out      jsonb;
  v_cur      text[];
  v_body     text;
  v_moves    int;
  v_missing  jsonb := jsonb_build_object('success', false, 'error_code', 'BOOKING_NOT_FOUND', 'message', 'We could not find this booking.');   -- unknown, not theirs, desk-made, other studio, cancelled, two owners
BEGIN
  -- 1. input
  IF p_idempotency_key IS NULL THEN RETURN public._reschedule_refusal('BAD_INPUT', 'Something is missing from this request.', jsonb_build_object('field', 'idempotency_key')); END IF;
  IF v_email = '' THEN RETURN public._reschedule_refusal('BAD_INPUT', 'Something is missing from this request.', jsonb_build_object('field', 'email')); END IF;
  IF COALESCE(btrim(p_booking_number), '') = '' THEN RETURN public._reschedule_refusal('BAD_INPUT', 'Something is missing from this request.', jsonb_build_object('field', 'booking_number')); END IF;
  IF p_new_date IS NULL OR NOT isfinite(p_new_date) THEN RETURN public._reschedule_refusal('BAD_INPUT', 'Choose a real date.', jsonb_build_object('field', 'new_date')); END IF;
  IF p_new_start IS NULL THEN RETURN public._reschedule_refusal('BAD_INPUT', 'Choose a start time.', jsonb_build_object('field', 'new_start')); END IF;
  IF p_expected_price IS NULL OR p_expected_price < 0 THEN RETURN public._reschedule_refusal('BAD_INPUT', 'The price you were shown is missing.', jsonb_build_object('field', 'expected_price')); END IF;

  -- 2. the studio
  SELECT o.id, public._customer_reschedule_settings(o.settings) INTO v_org, v_cfg
  FROM public.organizations o WHERE o.slug = p_org_slug AND o.is_active = true AND o.marketplace_booking_enabled = true;
  IF v_org IS NULL THEN RETURN public._reschedule_refusal('ORG_NOT_ENABLED', 'This business is not available.', '{}'); END IF;

  -- 3. the booking the number stands for NOW (staff, or an earlier move of the customer's own, may have moved it since the customer got this number)
  SELECT b.id INTO v_id
  FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id AND br.org_id = v_org
  WHERE b.booking_number = btrim(p_booking_number);
  IF v_id IS NULL THEN RETURN v_missing; END IF;
  WITH RECURSIVE chain (id, depth) AS (
    SELECT v_id, 0
    UNION ALL
    SELECT n.id, c.depth + 1 FROM chain c JOIN public.bookings b ON b.id = c.id JOIN public.bookings n ON n.id = b.moved_to_id WHERE c.depth < 1000)
  SELECT b.id, b.visit_id, b.branch_id INTO v_id, v_visit, v_branch
  FROM chain c JOIN public.bookings b ON b.id = c.id ORDER BY c.depth DESC LIMIT 1;

  -- 4. LOCKS. First the visit's rows, by id (a staff edit and a second move queue here); then the day keys (below), the trigger's own order.
  SELECT array_agg(x.id) INTO v_ids FROM (
    SELECT b.id FROM public.bookings b WHERE b.id = v_id OR b.visit_id = v_visit ORDER BY b.id FOR UPDATE) x;
  IF v_ids IS NULL THEN RETURN v_missing; END IF;
  SELECT b.visit_id INTO v_visit2 FROM public.bookings b WHERE b.id = v_id;
  IF v_visit2 IS DISTINCT FROM v_visit THEN
    RAISE EXCEPTION 'marketplace_reschedule_booking: the visit changed while waiting' USING ERRCODE = '40001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bookings b JOIN public.bookings n ON n.id = b.moved_to_id WHERE b.id = ANY (v_ids) AND n.id <> ALL (v_ids)) THEN
    RAISE EXCEPTION 'marketplace_reschedule_booking: a booking was moved while waiting' USING ERRCODE = '40001';
  END IF;

  -- 5. whose it is: rows with no owner (staff added them) go with the visit; a second owner makes it nobody's
  SELECT COALESCE(bool_or(b.marketplace_owner_email = v_email), false), COALESCE(bool_or(b.marketplace_owner_email <> v_email), false)
  INTO v_owned, v_other FROM public.bookings b WHERE b.id = ANY (v_ids);
  IF NOT v_owned OR v_other THEN RETURN v_missing; END IF;
  v_key := COALESCE(v_visit, v_id);   -- the move cap's key (524): a booking with no visit_id is keyed by its own id; the impl keeps it on every new row

  -- 6. where the open rows go: ONE shift for the whole visit (430: the first open row lands on the chosen time, the others keep their distance)
  SELECT min(b.start_datetime) INTO v_first FROM public.bookings b WHERE b.id = ANY (v_ids) AND b.status IN ('Pending', 'Confirmed');
  v_new_dt := (p_new_date + p_new_start) AT TIME ZONE 'Asia/Kathmandu';
  v_delta := CASE WHEN v_first IS NULL THEN interval '0' ELSE v_new_dt - v_first END;

  -- 7. the day locks: the old day of every open row and the new day of every open row, once each, in the order _bookings_day_lock takes them (key text). Past days are not locked by the trigger either.
  FOR v_lock IN
    SELECT DISTINCT 'online:' || b.branch_id::text || ':' || d.d::text AS k
      FROM public.bookings b CROSS JOIN LATERAL (VALUES (b.date), (((b.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::date)) d(d)
     WHERE b.id = ANY (v_ids) AND b.status IN ('Pending', 'Confirmed') AND d.d >= v_today ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext(v_lock.k));
  END LOOP;

  -- 8. a retry gets the first answer, whatever the switch or the clock say now. Same visit = the request's visit key, or an overlap of the rows it moved.
  SELECT r.visit_key, r.old_booking_ids, r.new_booking_ids, r.response INTO v_req FROM public.marketplace_reschedule_requests r WHERE r.idempotency_key = p_idempotency_key;
  IF FOUND AND (v_req.visit_key = v_key OR (v_req.old_booking_ids || v_req.new_booking_ids) && v_ids) THEN
    RETURN v_req.response || jsonb_build_object('replayed', true);
  END IF;

  -- 9. the one rule (524), the clock read after the locks
  v_clock := COALESCE(p_now, clock_timestamp());
  v_check := public.marketplace_reschedule_check(v_id, v_email, v_clock);
  v_mode := v_check->>'mode';
  v_reason := CASE WHEN v_req.response IS NOT NULL THEN 'IDEMPOTENCY_KEY_CONFLICT' ELSE v_check->>'reason' END;
  IF v_reason IN ('NOT_MARKETPLACE', 'ALREADY_CANCELLED') THEN RETURN v_missing; END IF;
  v_reason := CASE v_reason WHEN 'SELF_SERVICE_OFF' THEN 'RESCHEDULE_OFF' ELSE v_reason END;

  v_cur := ARRAY(SELECT to_char(b.date + b.start_time, 'YYYY-MM-DD"T"HH24:MI') AS s FROM public.bookings b WHERE b.id = ANY (v_ids) AND b.status IN ('Pending', 'Confirmed') ORDER BY s);
  IF v_reason IS DISTINCT FROM 'IDEMPOTENCY_KEY_CONFLICT' AND p_expected_starts IS NOT NULL
     AND ARRAY(SELECT e FROM unnest(p_expected_starts) e ORDER BY e) IS DISTINCT FROM v_cur THEN
    RETURN public._reschedule_refusal('BOOKING_CHANGED', 'The studio changed this booking, so it was not moved.', jsonb_build_object('current_starts', to_jsonb(v_cur)));
  END IF;
  IF v_reason IS NOT NULL THEN
    RETURN public._reschedule_refusal(v_reason,
      CASE v_reason
        WHEN 'IDEMPOTENCY_KEY_CONFLICT' THEN 'This request key was already used for another booking.'
        WHEN 'RESCHEDULE_OFF' THEN 'This business does not take online reschedules. Please contact them to change this booking.'
        WHEN 'STARTED'        THEN 'This visit has already started. Please contact the business.'
        WHEN 'NOT_UPCOMING'   THEN 'This booking is no longer upcoming, so it cannot be moved online.'
        WHEN 'PAID'           THEN 'A payment has been taken for this booking. Please contact the business to change it.'
        WHEN 'LOCKED'         THEN 'This booking can no longer be changed online. Please contact the business.'
        WHEN 'TOO_LATE'       THEN 'It is too late to move this booking online. Please contact the business.'
        WHEN 'MOVE_LIMIT'     THEN 'This booking has already been moved twice. Please contact the business.'
        ELSE 'This booking cannot be moved online.' END,
      CASE v_reason WHEN 'TOO_LATE' THEN jsonb_build_object('deadline', v_check->'deadline') ELSE '{}'::jsonb END);
  END IF;
  IF p_professional IS NOT NULL AND v_mode = 'date_time_only' THEN
    RETURN public._reschedule_refusal('DATE_TIME_ONLY', 'This booking can change its date and time only, not the person.', '{}');
  END IF;

  -- 10. can the new time stand? (the triggers judge the rest at the write: a taken slot, a busy person, the Any capacity)
  --     The online-only triggers do not all fire for service_role (the closed-date one), so the rules the booking page enforces are repeated here, per row.
  SELECT br.advance_booking_days INTO v_adv FROM public.branches br WHERE br.id = v_branch;
  IF p_professional IS NOT NULL THEN
    SELECT t.id, t.is_active, t.show_online, t.branch_id, t.org_id INTO v_who_row FROM public.therapists t WHERE t.id = p_professional;
    IF NOT FOUND OR v_who_row.org_id IS DISTINCT FROM v_org OR NOT v_who_row.is_active OR NOT v_who_row.show_online
       OR (v_who_row.branch_id IS DISTINCT FROM v_branch AND public._therapist_open_window_branch(p_professional, v_new_dt) IS DISTINCT FROM v_branch) THEN
      RETURN public._reschedule_refusal('BAD_INPUT', 'That person is not available for online booking.', jsonb_build_object('field', 'professional'));
    END IF;
  END IF;
  FOR v_rows IN SELECT b.* FROM public.bookings b WHERE b.id = ANY (v_ids) AND b.status IN ('Pending', 'Confirmed') ORDER BY b.start_datetime, b.id LOOP
    v_nd := ((v_rows.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::date;
    v_nt := ((v_rows.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::time;
    IF v_rows.start_datetime + v_delta < v_clock OR v_nd < v_today OR EXISTS (SELECT 1 FROM public._closed_online_dates(v_branch, v_nd, v_nd)) THEN
      RETURN public._reschedule_refusal('TIME_GONE', 'That time is no longer available. Please choose another.', '{}');
    END IF;
    IF v_nd > v_today + COALESCE(v_adv, 30) THEN
      RETURN public._reschedule_refusal('TOO_FAR_AHEAD', 'That date is further ahead than this business takes bookings. Please choose an earlier day.', '{}');
    END IF;
    SELECT * INTO v_wh FROM public.branch_working_hours WHERE branch_id = v_branch AND day_of_week = (extract(isodow FROM v_nd)::int - 1)::smallint;
    IF FOUND THEN
      IF v_wh.is_day_off OR v_wh.start_time IS NULL OR v_wh.end_time IS NULL THEN
        RETURN public._reschedule_refusal('TIME_GONE', 'That time is no longer available. Please choose another.', '{}');
      END IF;
      v_open := v_wh.start_time; v_close := v_wh.end_time;
    ELSE
      SELECT br.open_time, br.close_time INTO v_open, v_close FROM public.branches br WHERE br.id = v_branch;
    END IF;
    IF v_open IS NULL OR v_close IS NULL OR v_nt < v_open OR v_nt >= v_close OR (v_nt - '00:00'::time) + (v_rows.end_time - v_rows.start_time) > (v_close - '00:00'::time) THEN
      RETURN public._reschedule_refusal('TIME_GONE', 'That time is no longer available. Please choose another.', '{}');
    END IF;

    -- the price: what the move will write (the impl's own rule), on the FINAL amount (base minus the discount, never below zero)
    v_who := CASE WHEN v_mode = 'date_time_only' THEN v_rows.therapist_id ELSE p_professional END;
    -- a combo booking is written as the sum of its line shares (the impl's own last step); anything else by the shared rule
    v_base := CASE WHEN EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = v_rows.id)
                   THEN (SELECT sum(ci.base_share_amount) FROM public.booking_combo_items ci WHERE ci.booking_id = v_rows.id)
                   ELSE public._reschedule_base_amount(v_rows.id, v_rows.service_id, v_rows.base_amount, v_who) END;
    v_old_tot := v_old_tot + v_rows.final_amount;
    v_new_tot := v_new_tot + (v_base - LEAST(v_rows.discount_amount, v_base));
  END LOOP;
  -- the Any rule (514), the same search the free-time reader and a NEW online booking use: an unassigned row needs a free person at the new time, with the visit's own rows left out of the busy day.
  -- (trg_online_capacity_check, below at the write, is a second and different guard: the branch's own cap on unassigned online rows.)
  FOR v_any_day IN
    SELECT q.d, jsonb_agg(jsonb_build_object('row_index', q.rn - 1, 'sv', q.service_id, 'g', q.g, 'off', q.off, 'dur', q.dur, 't', q.who) ORDER BY q.rn) AS units,
           (extract(epoch FROM min(q.nt)) / 60)::int AS start_min, bool_or(q.who IS NULL) AS has_any
      FROM (SELECT ((x.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::date AS d, x.service_id,
                   CASE lower(btrim(COALESCE(x.gender_preference, ''))) WHEN 'male' THEN 'male' WHEN 'female' THEN 'female' END AS g,
                   ((x.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::time AS nt,
                   (extract(epoch FROM (x.start_datetime + v_delta) - min(x.start_datetime + v_delta) OVER (PARTITION BY ((x.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::date)) / 60)::int AS off,
                   (extract(epoch FROM (x.end_time - x.start_time)) / 60)::int AS dur,
                   CASE WHEN v_mode = 'date_time_only' THEN x.therapist_id ELSE p_professional END AS who,
                   row_number() OVER (PARTITION BY ((x.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::date ORDER BY x.start_datetime, x.id) AS rn
              FROM public.bookings x WHERE x.id = ANY (v_ids) AND x.status IN ('Pending', 'Confirmed')) q
     GROUP BY q.d
  LOOP
    IF v_any_day.has_any THEN
      v_chk := public._online_any_eval(p_org_slug, v_branch, v_any_day.d, v_any_day.units, ARRAY[v_any_day.start_min], true, public._online_busy_day(p_org_slug, v_branch, v_any_day.d, v_key));
      IF (v_chk->'i'->>0) IS NOT NULL THEN
        RETURN public._reschedule_refusal('TIME_GONE', 'That time is no longer available. Please choose another.', '{}');
      END IF;
    END IF;
  END LOOP;
  IF v_new_tot IS DISTINCT FROM p_expected_price THEN
    RETURN public._reschedule_refusal('PRICE_CHANGED', 'The price is different for this choice. Please check it and confirm.', jsonb_build_object('new_price', v_new_tot, 'old_price', v_old_tot));
  END IF;

  -- 11. the writes: all or nothing. A time somebody else took meanwhile is TIME_GONE; anything unexpected (and a serialization failure) is raised, not swallowed.
  BEGIN
    FOR v_rows IN SELECT b.* FROM public.bookings b WHERE b.id = ANY (v_ids) AND b.status IN ('Pending', 'Confirmed')
                  ORDER BY CASE WHEN v_delta > interval '0' THEN -extract(epoch FROM b.start_datetime) ELSE extract(epoch FROM b.start_datetime) END, b.id LOOP   -- later: last row first (430)
      v_res := public._reschedule_booking_impl(v_rows.id, ((v_rows.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::date, ((v_rows.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::time,
                 CASE WHEN v_mode = 'date_time_only' THEN v_rows.therapist_id ELSE p_professional END, v_rows.room_id, 'Rescheduled by customer on Zennly', NULL, NULL, true);
      v_new_ids := v_new_ids || (v_res->>'id')::uuid;
    END LOOP;
    SELECT sum(b.final_amount) INTO v_written FROM public.bookings b WHERE b.id = ANY (v_new_ids);
    IF v_written IS DISTINCT FROM v_new_tot THEN   -- the tier trigger or a combo share priced it differently from what we promised
      RAISE EXCEPTION 'marketplace_reschedule_booking: written price % is not the promised %', v_written, v_new_tot USING ERRCODE = 'P0993';
    END IF;
  EXCEPTION
    WHEN SQLSTATE 'P0993' THEN
      RETURN public._reschedule_refusal('PRICE_CHANGED', 'The price is different for this choice. Please check it and confirm.', jsonb_build_object('new_price', v_written, 'old_price', v_old_tot));
    WHEN SQLSTATE '23P01' OR SQLSTATE 'P0003' OR SQLSTATE 'P0005' OR SQLSTATE 'PT409' OR SQLSTATE 'P0706' THEN
      RETURN public._reschedule_refusal('TIME_GONE', 'That time is no longer available. Please choose another.', '{}');
    WHEN SQLSTATE 'P0006' THEN
      IF SQLERRM LIKE 'THERAPIST_NOT_ELIGIBLE%' OR SQLERRM LIKE 'THERAPIST_NOT_FOUND%' THEN
        RETURN public._reschedule_refusal('BAD_INPUT', 'That person is not available for this service.', jsonb_build_object('field', 'professional'));
      END IF;
      RETURN public._reschedule_refusal('TIME_GONE', 'That time is no longer available. Please choose another.', '{}');
    WHEN SQLSTATE 'P0007' THEN
      RETURN public._reschedule_refusal('TOO_FAR_AHEAD', 'That date is further ahead than this business takes bookings. Please choose an earlier day.', '{}');
  END;

  -- 12. the answer (what the marketplace's email needs), the key's record, ONE inbox item
  SELECT count(*) + 1 INTO v_moves FROM public.marketplace_reschedule_requests r WHERE r.visit_key = v_key;
  WITH n AS (SELECT b.*, row_number() OVER (ORDER BY b.start_datetime, b.id) AS rn FROM public.bookings b WHERE b.id = ANY (v_new_ids)),
       steps AS (
         -- a combo booking = one step per line; 2+ people on one service (a couple) = one step per person with their own slice; everything else = one step per row
         SELECT n.rn, 0 AS so, s.name AS svc, n.start_datetime AS st, t.name AS who FROM n
           JOIN public.services s ON s.id = n.service_id LEFT JOIN public.therapists t ON t.id = n.therapist_id
          WHERE NOT EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = n.id)
            AND (SELECT count(*) FROM public.booking_therapists bt WHERE bt.booking_id = n.id) <= 1
         UNION ALL
         SELECT n.rn, 0, s.name, ((n.date + COALESCE(bt.start_time, n.start_time)) AT TIME ZONE 'Asia/Kathmandu'), t.name FROM n
           JOIN public.services s ON s.id = n.service_id JOIN public.booking_therapists bt ON bt.booking_id = n.id JOIN public.therapists t ON t.id = bt.therapist_id
          WHERE NOT EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = n.id)
            AND (SELECT count(*) FROM public.booking_therapists bt2 WHERE bt2.booking_id = n.id) > 1
         UNION ALL
         SELECT n.rn, ci.display_order, s.name, ci.start_datetime, t.name FROM n
           JOIN public.booking_combo_items ci ON ci.booking_id = n.id JOIN public.services s ON s.id = ci.service_id LEFT JOIN public.therapists t ON t.id = ci.therapist_id)
  SELECT jsonb_build_object(
           'success', true,
           'booking_number', (SELECT n.booking_number FROM n ORDER BY n.rn LIMIT 1),
           'previous_booking_number', btrim(p_booking_number),
           'visit_id', COALESCE((SELECT n.visit_id FROM n ORDER BY n.rn LIMIT 1), (SELECT n.id FROM n ORDER BY n.rn LIMIT 1)),
           'start', to_char((SELECT min(n.start_datetime) FROM n) AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM-DD"T"HH24:MI:SS') || '+05:45',
           'end', to_char((SELECT max(n.end_datetime) FROM n) AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM-DD"T"HH24:MI:SS') || '+05:45',
           'professional', (SELECT jsonb_build_object('id', n.therapist_id, 'name', n.therapist_name_snapshot) FROM n ORDER BY n.rn LIMIT 1),
           'services', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', st.svc, 'start', to_char(st.st AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM-DD"T"HH24:MI:SS') || '+05:45', 'professional', st.who)
                                                  ORDER BY st.st, st.rn, st.so) FROM steps st), '[]'::jsonb),
           'price', jsonb_build_object('old', v_old_tot, 'new', v_written, 'changed', v_old_tot IS DISTINCT FROM v_written),
           'moves_left', GREATEST(0, 2 - v_moves),
           'replayed', false)
  INTO v_out FROM n LIMIT 1;

  INSERT INTO public.marketplace_reschedule_requests (idempotency_key, visit_key, old_booking_ids, new_booking_ids, response)
  VALUES (p_idempotency_key, (SELECT COALESCE(b.visit_id, b.id) FROM public.bookings b WHERE b.id = v_new_ids[1]), (SELECT array_agg(b.id) FROM public.bookings b WHERE b.moved_to_id = ANY (v_new_ids)), v_new_ids, v_out);

  BEGIN
    SELECT concat_ws(' · ',
             NULLIF((array_agg(b.customer_name ORDER BY b.start_datetime))[1], ''),
             NULLIF(string_agg(b.service_name_snapshot, ', ' ORDER BY b.start_datetime), ''),
             to_char(min(b.date + b.start_time), 'Dy FMDD Mon') || ', ' || lower(to_char(min(b.date + b.start_time), 'FMHH12:MIAM')))
    INTO v_body FROM public.bookings b WHERE b.id = ANY (v_new_ids);
    -- recipients = notify_new_online_booking (361), the same as the cancel's booking_cancelled_by_guest (519): change both together
    INSERT INTO public.notifications (user_id, type, title, body, booking_id)
    SELECT u.id, 'booking_rescheduled_by_guest', 'Customer rescheduled', v_body,
           (SELECT b.id FROM public.bookings b WHERE b.id = ANY (v_new_ids) ORDER BY b.start_datetime, b.id LIMIT 1)
      FROM public.users u
     WHERE u.org_id = v_org AND u.is_active
       AND (u.role = 'admin'
            OR (u.role IN ('manager', 'staff')
                AND ((u.role = 'manager' AND u.branch_id = v_branch)
                     OR (u.role = 'staff' AND public._user_effective_branch(u.id) = v_branch)
                     OR EXISTS (SELECT 1 FROM public.user_branches ub WHERE ub.user_id = u.id AND ub.branch_id = v_branch))));
  EXCEPTION WHEN OTHERS THEN
    -- never let a notification problem fail a customer's move
    RAISE WARNING 'marketplace_reschedule_booking: notification failed for booking %: %', v_id, SQLERRM;
  END;

  RETURN v_out;
END;
$fn$;

REVOKE ALL ON FUNCTION public.marketplace_reschedule_booking(text, text, text, uuid, date, time without time zone, uuid, numeric, text[], timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_reschedule_booking(text, text, text, uuid, date, time without time zone, uuid, numeric, text[], timestamptz) TO service_role;
COMMENT ON FUNCTION public.marketplace_reschedule_booking(text, text, text, uuid, date, time without time zone, uuid, numeric, text[], timestamptz) IS 'ZNLY-793: the customer''s own move. service_role only (the edge function marketplace-reschedule). Refusals are returned, only 40001 / 23505 are raised.';

INSERT INTO public.schema_migrations (version, name) VALUES ('525', 'customer-reschedule-move') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
