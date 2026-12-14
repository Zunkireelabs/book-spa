-- Migration 494 (ZNLY-615): release hardening from the PR #579 review. Never edits 492/493 (they already ran on staging): replaces three functions.
--   1. _booking_staff_edit_access: a NULL branch test (user with no branch) is a refusal; before, NOT NULL let it through.
--   2. edit_checkout_line + assign_booking_staff: staff whose prices are hidden (public.caller_hides_prices(), the safe booking view's rule) get no amount back,
--      and can't set a price. Assigning staff stays allowed.
--   3. edit_checkout_line: the "booked price" reference of the last edit is only valid while the main person is still the one that edit left (a reassign
--      to someone with the same tier amount no longer keeps a stale reference).
-- Idempotent (CREATE OR REPLACE, same signatures). Rollback: re-run 493's versions of these three functions.

BEGIN;

CREATE OR REPLACE FUNCTION public._booking_staff_edit_access(p_booking_id uuid)
RETURNS TABLE(role text, full_name text, org_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_me  record;
  v_b   record;
BEGIN
  SELECT u.role::text AS role, u.org_id, u.full_name, u.is_active INTO v_me FROM public.users u WHERE u.id = v_uid;
  IF v_uid IS NULL OR v_me.role IS NULL OR v_me.role NOT IN ('staff', 'manager', 'admin') OR NOT COALESCE(v_me.is_active, false) THEN
    RAISE EXCEPTION 'LINE_EDIT_FORBIDDEN: only staff, managers and admins can change a booking.' USING ERRCODE = '42501';
  END IF;

  SELECT b.branch_id, br.org_id INTO v_b
    FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id
   WHERE b.id = p_booking_id
     FOR UPDATE OF b;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BOOKING_NOT_FOUND: booking not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Same access as the bookings UPDATE policy, plus the "own bookings only" read restriction.
  IF v_b.org_id IS DISTINCT FROM v_me.org_id
     OR (v_b.branch_id = ANY (public.get_user_branch_ids()) OR v_b.branch_id = public.get_user_branch_id() OR v_me.role = 'admin') IS NOT TRUE   -- NULL (no branch on the user) is a refusal, not a pass
     OR (public.is_own_bookings_only() AND NOT EXISTS (SELECT 1 FROM private.own_bookings_v o WHERE o.id = p_booking_id)) THEN
    RAISE EXCEPTION 'LINE_EDIT_FORBIDDEN: this booking is not in your branch.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT v_me.role, v_me.full_name, v_me.org_id;
END $$;
REVOKE ALL ON FUNCTION public._booking_staff_edit_access(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.edit_checkout_line(
  p_booking_id uuid, p_therapist_ids uuid[] DEFAULT NULL, p_price numeric DEFAULT NULL,
  p_reason text DEFAULT NULL, p_override_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET plan_cache_mode TO 'force_custom_plan'
AS $fn$
DECLARE
  v_uid       uuid := auth.uid();
  v_me        record;
  v_b         record;
  v_combo     boolean;
  v_tiered    boolean;
  v_old_ids   uuid[];
  v_new_ids   uuid[];
  v_staff_chg boolean;
  v_paid      numeric := 0;
  v_share_sum numeric;
  v_last      record;
  v_booked    numeric;
  v_cur_price numeric;   -- the line price before this edit (base less a 'Price edited' discount)
  v_price     numeric;
  v_base      numeric;
  v_disc      numeric;
  v_dstatus   discount_status_enum;
  v_dreason   text;
  v_member    text;
  v_limit     numeric;
  v_final     numeric;
  v_reason    text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_override  text := NULLIF(btrim(COALESCE(p_override_reason, '')), '');
  v_old_names text;
  v_new_names text;
  v_n         int;
  v_t         record;
  v_ref       record;
  v_hide      boolean := public.caller_hides_prices();   -- staff whose prices are hidden never see or set an amount
  v_strip     text[] := ARRAY['booked_price', 'price', 'base_amount', 'discount_amount', 'final_amount', 'already_paid'];
  i           int;
BEGIN
  -- Who is calling, the booking row lock and the access rule: one shared check (also used by assign_booking_staff).
  SELECT * INTO v_me FROM public._booking_staff_edit_access(p_booking_id);
  SELECT b.id, b.branch_id, b.service_id, b.therapist_id, b.status::text AS status, b.is_locked, b.payment_status, b.base_amount,
         b.discount_amount, b.discount_status, b.discount_reason, b.discount_approved_by, b.member_discount, b.date, b.start_time, b.end_time,
         br.org_id
    INTO v_b
    FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id
   WHERE b.id = p_booking_id
     FOR UPDATE OF b;
  IF v_b.is_locked THEN
    RAISE EXCEPTION 'DAY_LOCKED: This day has been closed. No further modifications allowed.' USING ERRCODE = 'P0001';
  END IF;
  IF v_b.status IN ('Cancelled', 'No Show') THEN
    RAISE EXCEPTION 'BOOKING_IMMUTABLE: % bookings cannot be modified.', v_b.status USING ERRCODE = 'P0001';
  END IF;
  IF v_b.payment_status IN ('paid', 'refunded') THEN
    RAISE EXCEPTION 'LINE_PAID: this service is already paid.' USING ERRCODE = 'P0001';
  END IF;
  IF v_hide AND p_price IS NOT NULL THEN
    RAISE EXCEPTION 'LINE_EDIT_FORBIDDEN: you can''t change prices.' USING ERRCODE = '42501';
  END IF;
  IF p_price IS NOT NULL AND (p_price < 0 OR p_price > 10000000 OR p_price <> round(p_price, 2)) THEN
    RAISE EXCEPTION 'INVALID_PRICE: enter a price of 0 or more.' USING ERRCODE = '22023';
  END IF;
  IF length(COALESCE(v_reason, '')) > 200 OR length(COALESCE(v_override, '')) > 200 THEN
    RAISE EXCEPTION 'REASON_TOO_LONG: keep the reason under 200 characters.' USING ERRCODE = '22023';
  END IF;

  v_combo  := EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = p_booking_id);
  SELECT (s.price_type = 'tiered') INTO v_tiered FROM public.services s WHERE s.id = v_b.service_id;
  SELECT COALESCE(SUM(p.amount), 0) INTO v_paid FROM public.payments p WHERE p.booking_id = p_booking_id;

  -- Staff: old list = main person first, then the others in the order they were added.
  SELECT COALESCE(array_agg(x.tid ORDER BY x.ord, x.at), '{}') INTO v_old_ids FROM (
    SELECT v_b.therapist_id AS tid, 0 AS ord, NULL::timestamptz AS at WHERE v_b.therapist_id IS NOT NULL
    UNION ALL
    SELECT bt.therapist_id, 1, bt.assigned_at FROM public.booking_therapists bt
     WHERE bt.booking_id = p_booking_id AND bt.therapist_id IS DISTINCT FROM v_b.therapist_id) x;
  v_new_ids := COALESCE(p_therapist_ids, v_old_ids);
  IF array_position(v_new_ids, NULL) IS NOT NULL OR cardinality(v_new_ids) = 0
     OR (SELECT count(DISTINCT t) FROM unnest(v_new_ids) t) <> cardinality(v_new_ids) THEN
    RAISE EXCEPTION 'INVALID_STAFF: pick a different person for each place.' USING ERRCODE = '22023';
  END IF;
  v_staff_chg := v_new_ids IS DISTINCT FROM v_old_ids;
  IF v_staff_chg AND v_combo THEN
    RAISE EXCEPTION 'COMBO_STAFF_IN_BOOKING: change the staff of a package in the booking.' USING ERRCODE = 'P0001';
  END IF;
  IF v_staff_chg THEN
    PERFORM public._assert_staff_pickable(v_new_ids, v_b.org_id);
  END IF;

  -- Booked price: the new main person's tier price (tiered, not a combo, staff changed); else what the last edit measured against, if nothing has
  -- repriced the booking since; else the current price.
  SELECT e.booked_price, e.new_base, e.new_therapist_ids INTO v_last FROM public.booking_line_edits e
   WHERE e.booking_id = p_booking_id ORDER BY e.edited_at DESC, e.id DESC LIMIT 1;
  IF v_staff_chg AND COALESCE(v_tiered, false) AND v_new_ids[1] IS DISTINCT FROM v_old_ids[1] THEN
    v_booked := public.service_price_for_therapist(v_b.service_id, v_new_ids[1]);
  ELSIF v_last.booked_price IS NOT NULL AND v_last.new_base = v_b.base_amount
        AND v_last.new_therapist_ids[1] IS NOT DISTINCT FROM v_b.therapist_id THEN   -- a reassign since that edit voids the reference even when the amount happens to match
    v_booked := v_last.booked_price;
  ELSE
    v_booked := v_b.base_amount;
  END IF;

  v_cur_price := v_b.base_amount - CASE WHEN v_b.discount_reason = 'Price edited' THEN v_b.discount_amount ELSE 0 END;
  v_price := COALESCE(p_price, v_booked);

  -- Work out the new amounts.
  v_member := v_b.member_discount; v_dstatus := v_b.discount_status; v_dreason := v_b.discount_reason;
  IF p_price IS NOT NULL AND v_price = v_cur_price AND NOT v_staff_chg THEN
    -- same price, same staff: the money stays exactly as it is
    v_base := v_b.base_amount; v_disc := v_b.discount_amount;
  ELSIF p_price IS NULL THEN
    -- price not edited: the line follows the booked price and keeps any other discount (a member one at the same %, others capped)
    v_base := v_booked;
    IF v_b.discount_reason = 'Price edited' THEN
      v_disc := 0; v_dstatus := 'none'; v_dreason := NULL;
    ELSIF v_b.member_discount = 'applied' AND v_b.base_amount > 0 THEN
      v_disc := round(v_b.discount_amount * v_base / v_b.base_amount, 2);
    ELSE
      v_disc := LEAST(v_b.discount_amount, v_base);
    END IF;
  ELSIF v_price >= v_booked THEN
    v_base := v_price;
    IF v_b.member_discount = 'applied' AND v_b.base_amount > 0 THEN
      v_disc := round(v_b.discount_amount * v_base / v_b.base_amount, 2);   -- member % worked out on the raised price
    ELSE
      v_disc := 0; v_dstatus := 'none'; v_dreason := NULL; v_member := CASE WHEN v_b.member_discount = 'declined' THEN 'declined' END;
    END IF;
  ELSE
    v_base := v_booked;
    v_disc := v_booked - v_price;
    v_limit := public._visit_discount_limit(v_me.role::user_role);
    IF v_disc > round(v_booked * v_limit, 2) THEN
      RAISE EXCEPTION 'LINE_DISCOUNT_LIMIT: you can lower this by up to NPR % (% percent). Ask a manager.',
        round(v_booked * v_limit, 2), round(v_limit * 100) USING ERRCODE = 'P0001';
    END IF;
    v_dstatus := 'approved'; v_dreason := 'Price edited'; v_member := NULL;   -- replaces a member discount, like applyDiscount
  END IF;
  IF v_base <= 0 THEN
    RAISE EXCEPTION 'INVALID_PRICE: the price must be more than 0.' USING ERRCODE = '22023';
  END IF;
  IF v_dstatus = 'none' THEN v_disc := 0; END IF;
  v_final := v_base - v_disc;
  IF v_final < v_paid THEN
    IF v_member = 'applied' AND v_dreason IS DISTINCT FROM 'Price edited' AND v_base >= v_paid THEN
      v_disc := v_base - v_paid; v_final := v_paid;   -- member discount capped at what is already paid, as apply_member_discount does
    ELSE
      RAISE EXCEPTION 'BELOW_PAID: NPR % is already paid for this service. The price can''t go below NPR %.', v_paid, v_paid USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Nothing to do: no write, no audit row.
  IF NOT v_staff_chg AND v_base = v_b.base_amount AND v_disc = v_b.discount_amount
     AND v_dstatus IS NOT DISTINCT FROM v_b.discount_status AND v_dreason IS NOT DISTINCT FROM v_b.discount_reason THEN
    RETURN jsonb_build_object('changed', false, 'base_amount', v_b.base_amount, 'discount_amount', v_b.discount_amount,
                              'final_amount', v_b.base_amount - v_b.discount_amount) - CASE WHEN v_hide THEN v_strip ELSE '{}'::text[] END;
  END IF;

  IF (v_price <> v_booked OR v_override IS NOT NULL) AND v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: pick a reason.' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('app.checkout_line_edit', 'on', true);

  -- Staff first (every availability / eligibility guard runs on these writes), then the money.
  IF v_staff_chg THEN
    SELECT string_agg(t.name, ' & ' ORDER BY array_position(v_old_ids, t.id)) INTO v_old_names FROM public.therapists t WHERE t.id = ANY (v_old_ids);
    SELECT string_agg(t.name, ' & ' ORDER BY array_position(v_new_ids, t.id)) INTO v_new_names FROM public.therapists t WHERE t.id = ANY (v_new_ids);

    UPDATE public.bookings
       SET therapist_id = v_new_ids[1],
           therapist_name_snapshot = (SELECT t.name FROM public.therapists t WHERE t.id = v_new_ids[1]),
           availability_override_reason = CASE WHEN v_new_ids[1] IS DISTINCT FROM v_old_ids[1] THEN v_override END
     WHERE id = p_booking_id;

    -- Companions: a person who stays keeps their row; a new person takes the times and room of the person they replace (same place in the list).
    FOR i IN 1 .. cardinality(v_new_ids) LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.booking_therapists bt WHERE bt.booking_id = p_booking_id AND bt.therapist_id = v_new_ids[i]);
      SELECT bt.start_time, bt.end_time, bt.room_id INTO v_ref FROM public.booking_therapists bt
       WHERE bt.booking_id = p_booking_id AND bt.therapist_id = v_old_ids[i] AND NOT (v_old_ids[i] = ANY (v_new_ids));
      DELETE FROM public.booking_therapists bt WHERE bt.booking_id = p_booking_id AND bt.therapist_id = v_old_ids[i] AND NOT (v_old_ids[i] = ANY (v_new_ids));
      INSERT INTO public.booking_therapists (booking_id, therapist_id, start_time, end_time, room_id, availability_override_reason)
      VALUES (p_booking_id, v_new_ids[i], COALESCE(v_ref.start_time, v_b.start_time), COALESCE(v_ref.end_time, v_b.end_time), v_ref.room_id,
              CASE WHEN i > 1 THEN v_override END);
      v_ref := NULL;
    END LOOP;
    DELETE FROM public.booking_therapists bt WHERE bt.booking_id = p_booking_id AND NOT (bt.therapist_id = ANY (v_new_ids));
  END IF;

  -- Package: the shares always add up to the price (issue_invoice needs it). A raise scales every share by the same %, the rounding remainder on
  -- the last share; so does going back down to the booked price after a raise (a lower price is a discount, base stays, shares stay).
  IF v_combo THEN
    SELECT COALESCE(SUM(ci.base_share_amount), 0) INTO v_share_sum FROM public.booking_combo_items ci WHERE ci.booking_id = p_booking_id;
    IF v_share_sum <> v_base THEN
      IF v_share_sum <= 0 THEN
        RAISE EXCEPTION 'INVALID_PRICE: this package has no price to scale. Set its price in the booking first.' USING ERRCODE = '22023';
      END IF;
      WITH s AS (
        SELECT ci.id, round(ci.base_share_amount * v_base / v_share_sum, 2) AS amt,
               row_number() OVER (ORDER BY ci.display_order DESC, ci.id DESC) AS rn
          FROM public.booking_combo_items ci WHERE ci.booking_id = p_booking_id
      ), t AS (SELECT SUM(amt) AS total FROM s)
      UPDATE public.booking_combo_items ci
         SET base_share_amount = s.amt + CASE WHEN s.rn = 1 THEN v_base - t.total ELSE 0 END
        FROM s, t WHERE ci.id = s.id;
    END IF;
  END IF;

  UPDATE public.bookings
     SET base_amount           = v_base,
         discount_amount       = v_disc,
         discount_status       = v_dstatus,
         discount_reason       = v_dreason,
         discount_approved_by  = CASE WHEN v_dreason = 'Price edited' THEN v_uid WHEN v_dstatus = 'none' THEN NULL ELSE v_b.discount_approved_by END,
         discount_requested_by = CASE WHEN v_dstatus = 'pending' THEN discount_requested_by END,
         discount_requested_to = CASE WHEN v_dstatus = 'pending' THEN discount_requested_to END,
         member_discount       = v_member,
         payment_status        = CASE WHEN v_paid <= 0 THEN 'unpaid' WHEN v_paid >= v_final THEN 'paid' ELSE 'partial' END
   WHERE id = p_booking_id;

  -- An edit that replaces a pending discount request closes it: the approver's bell item for it is marked read (the queue itself reads the booking).
  IF v_b.discount_status = 'pending' AND v_dstatus IS DISTINCT FROM 'pending' THEN
    UPDATE public.notifications SET read = true WHERE booking_id = p_booking_id AND type = 'discount_request' AND NOT read;
  END IF;

  -- The override reason has been checked and logged by the guards (audit_logs AVAILABILITY_OVERRIDE); clear it so the next change is checked
  -- again, as assignTherapist does.
  IF v_override IS NOT NULL THEN
    UPDATE public.bookings SET availability_override_reason = NULL WHERE id = p_booking_id AND availability_override_reason IS NOT NULL;
    UPDATE public.booking_therapists SET availability_override_reason = NULL WHERE booking_id = p_booking_id AND availability_override_reason IS NOT NULL;
  END IF;

  -- Same as applyDiscount(): a 100% discount with nothing paid settles with a zero 'No Charge' payment.
  IF v_final <= 0 AND v_paid <= 0 THEN
    INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by, notes)
    VALUES (p_booking_id, 0, 'No Charge', v_uid, 'Auto-settled — price edited to 0');
  END IF;

  INSERT INTO public.booking_line_edits (booking_id, org_id, branch_id, edited_by, edited_by_name, booked_price, new_price, old_base, new_base,
    old_discount, new_discount, old_therapist_ids, new_therapist_ids, old_staff_names, new_staff_names, reason, override_reason)
  VALUES (p_booking_id, v_b.org_id, v_b.branch_id, v_uid, v_me.full_name, v_booked, v_price, v_b.base_amount, v_base,
    v_b.discount_amount, v_disc, v_old_ids, v_new_ids, v_old_names, v_new_names, v_reason, v_override);

  PERFORM set_config('app.checkout_line_edit', 'off', true);

  RETURN jsonb_build_object('changed', true, 'booked_price', v_booked, 'price', v_price, 'base_amount', v_base, 'discount_amount', v_disc,
                            'final_amount', v_final, 'already_paid', v_paid, 'therapist_ids', to_jsonb(v_new_ids))
         - CASE WHEN v_hide THEN v_strip ELSE '{}'::text[] END;
END;
$fn$;
REVOKE ALL ON FUNCTION public.edit_checkout_line(uuid, uuid[], numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_checkout_line(uuid, uuid[], numeric, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.assign_booking_staff(
  p_booking_id uuid, p_therapist_ids uuid[] DEFAULT '{}', p_set_room boolean DEFAULT false, p_room_id uuid DEFAULT NULL,
  p_room_overrides jsonb DEFAULT NULL, p_set_companion_name boolean DEFAULT false, p_companion_name text DEFAULT NULL,
  p_set_companion_phone boolean DEFAULT false, p_companion_phone text DEFAULT NULL, p_override_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET plan_cache_mode TO 'force_custom_plan'
AS $fn$
DECLARE
  v_me        record;
  v_b         record;
  v_ids       uuid[] := COALESCE(p_therapist_ids, '{}');
  v_override  text := NULLIF(btrim(COALESCE(p_override_reason, '')), '');
  v_enforced  boolean;
  v_start     timestamptz;
  v_att       record;
  v_name      text;
  v_room_id   uuid;
  v_room_name text;
  v_ov        record;
  v_old       jsonb;   -- the people on the booking now: {person: {s, e, r}} (their own times and room)
  v_res       record;
  v_hide      boolean := public.caller_hides_prices();
  i           int;
BEGIN
  SELECT * INTO v_me FROM public._booking_staff_edit_access(p_booking_id);   -- caller, row lock, access: same as edit_checkout_line

  SELECT b.id, b.branch_id, b.room_id, b.date, b.start_time, b.end_time, b.status::text AS status, b.is_locked, br.org_id
    INTO v_b
    FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id
   WHERE b.id = p_booking_id;

  -- Same lifecycle rule as before on this path: a closed day and finished / cancelled bookings are not changed.
  IF v_b.is_locked THEN
    RAISE EXCEPTION 'DAY_LOCKED: This day has been closed. No further modifications allowed.' USING ERRCODE = 'P0001';
  END IF;
  IF v_b.status IN ('Completed', 'Cancelled', 'No Show') THEN
    RAISE EXCEPTION 'BOOKING_IMMUTABLE: % bookings cannot be modified.', v_b.status USING ERRCODE = 'P0001';
  END IF;
  IF length(COALESCE(v_override, '')) > 200 THEN
    RAISE EXCEPTION 'REASON_TOO_LONG: keep the reason under 200 characters.' USING ERRCODE = '22023';
  END IF;
  IF array_position(v_ids, NULL) IS NOT NULL OR (SELECT count(DISTINCT t) FROM unnest(v_ids) t) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'INVALID_STAFF: pick a different person for each place.' USING ERRCODE = '22023';
  END IF;
  IF cardinality(v_ids) > 0 THEN
    PERFORM public._assert_staff_pickable(v_ids, v_b.org_id);
  END IF;

  -- Who may work this booking, at the booking's date and time. With the tenant's availability switch ON the DB guard (below, on the writes) judges
  -- leave and transfers; OFF, they are judged here, as the app did. A checkout in the past always blocks.
  v_start := (v_b.date + v_b.start_time) AT TIME ZONE 'Asia/Kathmandu';
  SELECT o.enforce_staff_availability INTO v_enforced FROM public.branches br JOIN public.organizations o ON o.id = br.org_id WHERE br.id = v_b.branch_id;
  FOR i IN 1 .. cardinality(v_ids) LOOP
    SELECT t.name INTO v_name FROM public.therapists t WHERE t.id = v_ids[i];
    IF NOT COALESCE(v_enforced, false) THEN
      IF public._therapist_branch_at(v_ids[i], v_start) IS DISTINCT FROM v_b.branch_id THEN
        RAISE EXCEPTION 'INVALID_THERAPIST: % is not available in this branch at this time (transferred elsewhere for this date).', v_name USING ERRCODE = 'P0006';
      END IF;
    END IF;
    SELECT a.status::text AS status, a.check_out_time INTO v_att FROM public.therapist_attendance a WHERE a.therapist_id = v_ids[i] AND a.date = v_b.date;
    IF FOUND THEN
      IF NOT COALESCE(v_enforced, false) AND public._attendance_off_day(v_att.status) THEN
        RAISE EXCEPTION 'THERAPIST_ABSENT: Cannot assign %: marked as % for this date.', v_name, v_att.status USING ERRCODE = 'P0006';
      END IF;
      IF v_att.check_out_time IS NOT NULL AND v_start >= v_att.check_out_time THEN
        RAISE EXCEPTION 'THERAPIST_CHECKED_OUT: Cannot assign %: already checked out for this date.', v_name USING ERRCODE = 'P0006';
      END IF;
    END IF;
  END LOOP;

  -- Rooms: the main room (this booking's own) and any per-person room must be an active room of this branch.
  v_room_id := CASE WHEN p_set_room THEN p_room_id ELSE v_b.room_id END;
  FOR v_ov IN
    SELECT DISTINCT r.v::uuid AS room_id
      FROM (SELECT p_room_id::text AS v WHERE p_set_room AND p_room_id IS NOT NULL
            UNION ALL
            SELECT o.value FROM jsonb_each_text(COALESCE(p_room_overrides, '{}'::jsonb)) o
             WHERE NULLIF(o.value, '') IS NOT NULL AND o.key = ANY (SELECT x::text FROM unnest(v_ids) x)) r
  LOOP
    SELECT rm.name, rm.is_active INTO v_res FROM public.rooms rm WHERE rm.id = v_ov.room_id AND rm.branch_id = v_b.branch_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_ROOM: Selected room is not available in this branch.' USING ERRCODE = '22023';
    END IF;
    IF NOT v_res.is_active THEN
      RAISE EXCEPTION 'ROOM_INACTIVE: % is not active.', v_res.name USING ERRCODE = '22023';
    END IF;
  END LOOP;
  SELECT rm.name INTO v_room_name FROM public.rooms rm WHERE rm.id = v_room_id;

  -- 1. The booking: main person, room, companion, override reason. The guards (overlap, availability, override role) and trg_bookings_tier_reprice
  -- (the charge follows whoever delivers; locked once paid; a 'Price edited' discount is void for a new main person) run on this write.
  UPDATE public.bookings
     SET therapist_id = v_ids[1],
         therapist_name_snapshot = (SELECT t.name FROM public.therapists t WHERE t.id = v_ids[1]),
         room_id = v_room_id,
         room_name_snapshot = v_room_name,
         companion_name = CASE WHEN p_set_companion_name THEN NULLIF(btrim(COALESCE(p_companion_name, '')), '') ELSE companion_name END,
         companion_phone = CASE WHEN p_set_companion_phone THEN NULLIF(btrim(COALESCE(p_companion_phone, '')), '') ELSE companion_phone END,
         availability_override_reason = COALESCE(v_override, availability_override_reason)
   WHERE id = p_booking_id;

  -- 2. The junction rows: keep each person's own times and room where they stay; a room override replaces it; the main person never has one.
  SELECT COALESCE(jsonb_object_agg(bt.therapist_id, jsonb_build_object('s', bt.start_time, 'e', bt.end_time, 'r', bt.room_id)), '{}'::jsonb)
    INTO v_old FROM public.booking_therapists bt WHERE bt.booking_id = p_booking_id;
  DELETE FROM public.booking_therapists WHERE booking_id = p_booking_id;
  FOR i IN 1 .. cardinality(v_ids) LOOP
    INSERT INTO public.booking_therapists (booking_id, therapist_id, start_time, end_time, room_id, availability_override_reason)
    VALUES (p_booking_id, v_ids[i],
            COALESCE((v_old -> v_ids[i]::text ->> 's')::time, v_b.start_time), COALESCE((v_old -> v_ids[i]::text ->> 'e')::time, v_b.end_time),
            CASE WHEN i = 1 THEN NULL
                 WHEN p_room_overrides IS NOT NULL AND p_room_overrides ? v_ids[i]::text THEN NULLIF(p_room_overrides ->> v_ids[i]::text, '')::uuid
                 ELSE (v_old -> v_ids[i]::text ->> 'r')::uuid END,
            CASE WHEN i > 1 THEN v_override END);
  END LOOP;

  -- The reason authorised exactly this write (the guards checked and logged it): clear it so it is never mistaken for a fresh override.
  IF v_override IS NOT NULL THEN
    UPDATE public.bookings SET availability_override_reason = NULL WHERE id = p_booking_id AND availability_override_reason IS NOT NULL;
    UPDATE public.booking_therapists SET availability_override_reason = NULL WHERE booking_id = p_booking_id AND availability_override_reason IS NOT NULL;
    UPDATE public.booking_combo_items SET availability_override_reason = NULL WHERE booking_id = p_booking_id AND availability_override_reason IS NOT NULL;
  END IF;

  SELECT b.room_id, b.base_amount, b.discount_amount, b.final_amount, b.therapist_name_snapshot INTO v_res FROM public.bookings b WHERE b.id = p_booking_id;
  RETURN jsonb_build_object('success', true, 'bookingId', p_booking_id, 'therapistIds', to_jsonb(v_ids), 'roomId', v_res.room_id,
                            'base_amount', CASE WHEN v_hide THEN NULL ELSE v_res.base_amount END,
                            'discount_amount', CASE WHEN v_hide THEN NULL ELSE v_res.discount_amount END,
                            'final_amount', CASE WHEN v_hide THEN NULL ELSE v_res.final_amount END);
END;
$fn$;
REVOKE ALL ON FUNCTION public.assign_booking_staff(uuid, uuid[], boolean, uuid, jsonb, boolean, text, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_booking_staff(uuid, uuid[], boolean, uuid, jsonb, boolean, text, boolean, text, text) TO authenticated;

INSERT INTO public.schema_migrations (version, name) VALUES ('494', 'release-hardening') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
