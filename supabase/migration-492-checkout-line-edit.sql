-- Migration 492 (ZNLY-615): edit one service line at checkout (team member + price), in ONE all-or-nothing call.
--
-- Owner rules (10 Dec 2026, final):
--   * Price is compared with the BOOKED price (the booked staff member's tier price for a tiered service, else the price the booking was made at).
--     Higher = base_amount goes up for this bill. Lower = the difference is this booking's discount, reason 'Price edited', within the role's
--     direct-apply limit measured against the booked price. Equal = back to normal. services.price_npr never changes.
--   * An edit replaces any other discount on the booking. A member discount survives a raise (same % on the new price); a lower price replaces it
--     (member_discount reset, exactly like applyDiscount), so checkout's existing "Use N% instead" choice can bring it back.
--   * A new team member's tier price becomes the booked price (a cheaper tier is the right price: no limit check, but audited).
--   * Combo: price only (staff are changed in the booking). Lower = discount, shares unchanged. Raise = every base_share_amount scales by the same %,
--     rounding remainder on the last share, so SUM(shares) = base_amount still holds for issue_invoice.
--   * Completed bookings can be edited here (and only here) while not fully paid and the day is not closed. Never below what is already paid.
--   * Availability: every existing guard still runs (lead decision 10 Dec): an overlap / leave / absent / checked-out person is refused; off shift,
--     break, blocked, other branch needs p_override_reason and a manager/admin (the guards enforce that, as on the booking screen).
--   * Access mirrors the bookings UPDATE policy: staff/manager/admin of the caller's org, a branch they work at (admins: any branch of the org);
--     restricted ("own bookings only") staff only on bookings they can see. Role comes from the caller's profile, never a parameter.
-- Pieces:
--   1. booking_line_edits: append-only audit (RLS: read = can read the booking; no write policy, no write grant; the RPC is the only writer).
--   2. enforce_booking_immutability: new transaction-local 'app.checkout_line_edit' hatch (set only by edit_checkout_line) for a not-closed, not
--      fully paid booking whose status does not change. Rest of the function is the live body (migration 449), unchanged.
--   3. trg_bookings_tier_reprice: returns early under the same flag (the RPC sets the price itself). Rest = live body (migration 382).
--   4. edit_checkout_line(...): the RPC.
-- Idempotent. Rollback: DROP FUNCTION public.edit_checkout_line(uuid, uuid[], numeric, text, text); restore the bodies of 2 and 3 from
-- migrations 449 / 382; DROP TABLE public.booking_line_edits (loses the edit history).

BEGIN;

-- 1. Audit table ------------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.booking_line_edits (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id         uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  org_id             uuid NOT NULL,
  branch_id          uuid NOT NULL,
  edited_by          uuid NOT NULL,
  edited_by_name     text,
  edited_at          timestamptz NOT NULL DEFAULT now(),
  booked_price       numeric(10,2) NOT NULL,   -- the price the edit is measured against (after a staff change: the new person's price)
  new_price          numeric(10,2) NOT NULL,   -- the line price set (before any member discount)
  old_base           numeric(10,2) NOT NULL,
  new_base           numeric(10,2) NOT NULL,
  old_discount       numeric(10,2) NOT NULL,
  new_discount       numeric(10,2) NOT NULL,
  old_therapist_ids  uuid[] NOT NULL DEFAULT '{}',
  new_therapist_ids  uuid[] NOT NULL DEFAULT '{}',
  old_staff_names    text,
  new_staff_names    text,
  reason             text,
  override_reason    text
);
CREATE INDEX IF NOT EXISTS idx_booking_line_edits_booking ON public.booking_line_edits (booking_id, edited_at);
ALTER TABLE public.booking_line_edits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_line_edits FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.booking_line_edits TO authenticated;
DROP POLICY IF EXISTS booking_line_edits_read ON public.booking_line_edits;
-- Read = the caller can read the booking (the bookings SELECT policies run inside this subquery).
CREATE POLICY booking_line_edits_read ON public.booking_line_edits FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = booking_line_edits.booking_id));

-- 2. Immutability hatch -----------------------------------------------------------------------------------------------------------------------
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
  -- staff on a Completed booking while the day is open and the booking is not fully paid; the status itself never changes here.
  IF current_setting('app.checkout_line_edit', true) = 'on'
     AND OLD.is_locked = false AND OLD.payment_status <> 'paid'
     AND NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.is_locked IS NOT DISTINCT FROM OLD.is_locked THEN
    RETURN NEW;
  END IF;

  -- Name/contact copies follow their source record (ZNLY-472, migration 449): the sync functions set this transaction-local flag around their own
  -- UPDATE, and the UPDATE may change the six copy columns and nothing else. Works on closed-day rows too; money, status and staff stay blocked.
  IF current_setting('app.copy_sync', true) = 'on'
     AND (to_jsonb(NEW) - 'customer_name' - 'customer_phone' - 'customer_email' - 'service_name_snapshot' - 'therapist_name_snapshot' - 'room_name_snapshot' - 'updated_at')
         = (to_jsonb(OLD) - 'customer_name' - 'customer_phone' - 'customer_email' - 'service_name_snapshot' - 'therapist_name_snapshot' - 'room_name_snapshot' - 'updated_at') THEN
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

-- 3. Tier reprice: the RPC prices the line itself ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_bookings_tier_reprice() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tiered boolean;
BEGIN
  IF NEW.therapist_id IS NOT DISTINCT FROM OLD.therapist_id THEN RETURN NEW; END IF;
  IF current_setting('app.admin_correction', true) = 'on' THEN RETURN NEW; END IF;
  IF current_setting('app.checkout_line_edit', true) = 'on' THEN RETURN NEW; END IF;   -- ZNLY-615: edit_checkout_line sets base/discount itself
  SELECT (s.price_type = 'tiered') INTO v_tiered FROM public.services s WHERE s.id = NEW.service_id;
  IF NOT COALESCE(v_tiered, false) THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = NEW.id) THEN RETURN NEW; END IF;   -- combos: per-part prices
  IF public._booking_price_locked(NEW.id) THEN
    NEW.base_amount := OLD.base_amount;                      -- paid (or part-paid): the price is locked
  ELSIF NEW.base_amount IS NOT DISTINCT FROM OLD.base_amount THEN
    NEW.base_amount := public.service_price_for_therapist(NEW.service_id, NEW.therapist_id);
  END IF;
  NEW.discount_amount := LEAST(NEW.discount_amount, NEW.base_amount);
  NEW.final_amount := NEW.base_amount - NEW.discount_amount;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.trg_bookings_tier_reprice() FROM PUBLIC, anon, authenticated;

-- 4. The RPC ----------------------------------------------------------------------------------------------------------------------------------
-- p_therapist_ids: the full new staff list, main person first (NULL = keep). p_price: the line price staff typed (NULL = follow the booked price).
-- p_reason: required when the line ends up priced away from the booked price, or with p_override_reason. Returns the new amounts.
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
  i           int;
BEGIN
  -- Who is calling: role and org from their own profile.
  SELECT u.role::text AS role, u.org_id, u.full_name, u.is_active INTO v_me FROM public.users u WHERE u.id = v_uid;
  IF v_uid IS NULL OR v_me.role IS NULL OR v_me.role NOT IN ('staff', 'manager', 'admin') OR NOT COALESCE(v_me.is_active, false) THEN
    RAISE EXCEPTION 'LINE_EDIT_FORBIDDEN: only staff, managers and admins can edit a checkout line.' USING ERRCODE = '42501';
  END IF;

  SELECT b.id, b.branch_id, b.service_id, b.therapist_id, b.status::text AS status, b.is_locked, b.payment_status, b.base_amount,
         b.discount_amount, b.discount_status, b.discount_reason, b.discount_approved_by, b.member_discount, b.date, b.start_time, b.end_time,
         br.org_id
    INTO v_b
    FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id
   WHERE b.id = p_booking_id
     FOR UPDATE OF b;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BOOKING_NOT_FOUND: booking not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Same access as the bookings UPDATE policy, plus the "own bookings only" read restriction.
  IF v_b.org_id IS DISTINCT FROM v_me.org_id
     OR NOT (v_b.branch_id = ANY (public.get_user_branch_ids()) OR v_b.branch_id = public.get_user_branch_id() OR v_me.role = 'admin')
     OR (public.is_own_bookings_only() AND NOT EXISTS (SELECT 1 FROM private.own_bookings_v o WHERE o.id = p_booking_id)) THEN
    RAISE EXCEPTION 'LINE_EDIT_FORBIDDEN: this booking is not in your branch.' USING ERRCODE = '42501';
  END IF;
  IF v_b.is_locked THEN
    RAISE EXCEPTION 'DAY_LOCKED: This day has been closed. No further modifications allowed.' USING ERRCODE = 'P0001';
  END IF;
  IF v_b.status IN ('Cancelled', 'No Show') THEN
    RAISE EXCEPTION 'BOOKING_IMMUTABLE: % bookings cannot be modified.', v_b.status USING ERRCODE = 'P0001';
  END IF;
  IF v_b.payment_status IN ('paid', 'refunded') THEN
    RAISE EXCEPTION 'LINE_PAID: this service is already paid.' USING ERRCODE = 'P0001';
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
    SELECT count(*) INTO v_n FROM public.therapists t WHERE t.id = ANY (v_new_ids) AND t.org_id = v_b.org_id AND t.is_active;
    IF v_n <> cardinality(v_new_ids) THEN
      RAISE EXCEPTION 'INVALID_STAFF: one of these people is not an active member of your team.' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Booked price: the new main person's tier price (tiered, not a combo, staff changed); else what the last edit measured against, if nothing has
  -- repriced the booking since; else the current price.
  SELECT e.booked_price, e.new_base INTO v_last FROM public.booking_line_edits e
   WHERE e.booking_id = p_booking_id ORDER BY e.edited_at DESC, e.id DESC LIMIT 1;
  IF v_staff_chg AND COALESCE(v_tiered, false) AND v_new_ids[1] IS DISTINCT FROM v_old_ids[1] THEN
    v_booked := public.service_price_for_therapist(v_b.service_id, v_new_ids[1]);
  ELSIF v_last.booked_price IS NOT NULL AND v_last.new_base = v_b.base_amount THEN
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
    v_limit := CASE v_me.role WHEN 'staff' THEN 0.50 WHEN 'manager' THEN 1.00 WHEN 'admin' THEN 1.00 ELSE 0 END;   -- = DISCOUNT_LIMITS (src/services/discountLimits.js)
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
                              'final_amount', v_b.base_amount - v_b.discount_amount);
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

  IF v_combo AND v_base > v_b.base_amount THEN
    -- Raised package: every share moves by the same %, the rounding remainder on the last share, so the shares still add up to the price.
    WITH s AS (
      SELECT ci.id, round(ci.base_share_amount * v_base / v_b.base_amount, 2) AS amt,
             row_number() OVER (ORDER BY ci.display_order DESC, ci.id DESC) AS rn
        FROM public.booking_combo_items ci WHERE ci.booking_id = p_booking_id
    ), t AS (SELECT SUM(amt) AS total FROM s)
    UPDATE public.booking_combo_items ci
       SET base_share_amount = s.amt + CASE WHEN s.rn = 1 THEN v_base - t.total ELSE 0 END
      FROM s, t WHERE ci.id = s.id;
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
                            'final_amount', v_final, 'already_paid', v_paid, 'therapist_ids', to_jsonb(v_new_ids));
END;
$fn$;
REVOKE ALL ON FUNCTION public.edit_checkout_line(uuid, uuid[], numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_checkout_line(uuid, uuid[], numeric, text, text) TO authenticated;

INSERT INTO public.schema_migrations (version, name) VALUES ('492', 'checkout-line-edit') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
