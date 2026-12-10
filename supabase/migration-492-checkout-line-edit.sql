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
--   4b. update_booking_payment_status: refuses a new payment that would exceed the price (live body + one check).
--   5. get_booking_panel: two more keys on the related rows (discount_reason, is_locked). Rollback: restore the body from migration 469.
-- Idempotent. Rollback: DROP FUNCTION public.edit_checkout_line(uuid, uuid[], numeric, text, text); restore the bodies of 2, 3 and 4b (update_booking_payment_status, from migration 234) from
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
    -- ZNLY-615: the new person's tier price is the booked price again, so a 'Price edited' discount (measured against the old person's price) is void;
    -- left in place it would leave a price nobody typed (same rule as edit_checkout_line when the main person changes).
    IF OLD.discount_reason = 'Price edited' AND NEW.discount_reason IS NOT DISTINCT FROM OLD.discount_reason AND NEW.discount_amount IS NOT DISTINCT FROM OLD.discount_amount THEN
      NEW.discount_amount := 0; NEW.discount_status := 'none'; NEW.discount_reason := NULL; NEW.discount_approved_by := NULL;
    END IF;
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
                            'final_amount', v_final, 'already_paid', v_paid, 'therapist_ids', to_jsonb(v_new_ids));
END;
$fn$;
REVOKE ALL ON FUNCTION public.edit_checkout_line(uuid, uuid[], numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_checkout_line(uuid, uuid[], numeric, text, text) TO authenticated;

-- 4b. A new payment can never push the booking past its price ---------------------------------------------------------------------------------
-- The voucher / membership / wallet payment functions take the amount from the screen and never compare it with the booking's price. After a price
-- edit on another device that is the "pay the old amount" hole (price lowered to 1,000, a wallet pays the 1,500 the screen still shows). One check at the
-- single place every payment row passes through. Only a NEW row of more than 0 is checked, so old overpaid rows and zero 'No Charge' settles are untouched.
-- Body = the live update_booking_payment_status (migration 234 lineage) + the check.
CREATE OR REPLACE FUNCTION public.update_booking_payment_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_paid  numeric;
  v_final numeric;
  v_ref   numeric;
BEGIN
  SELECT COALESCE(SUM(amount), 0) INTO v_paid
  FROM public.payments WHERE booking_id = NEW.booking_id;

  SELECT final_amount INTO v_final
  FROM public.bookings WHERE id = NEW.booking_id;

  IF NEW.amount > 0 THEN
    SELECT COALESCE(SUM(amount), 0) INTO v_ref FROM public.payment_refunds WHERE booking_id = NEW.booking_id;
    IF v_paid - v_ref > v_final THEN
      RAISE EXCEPTION 'OVERPAYMENT_PRICE_CHANGED: The price changed. Reopen checkout to see the new amount.' USING ERRCODE = 'P0001';   -- no amounts in the text: price-restricted staff
    END IF;
  END IF;

  -- ZNLY-234: lets this one payment_status write through on a closed-day booking (see enforce_booking_immutability)
  PERFORM set_config('app.closed_day_payment', 'on', true);
  UPDATE public.bookings
  SET payment_status = CASE
        WHEN v_paid >= v_final THEN 'paid'
        WHEN v_paid > 0        THEN 'partial'
        ELSE 'unpaid'
      END
  WHERE id = NEW.booking_id;
  PERFORM set_config('app.closed_day_payment', 'off', true);

  RETURN NEW;
END;
$function$;

-- 5. get_booking_panel: the related services also return discount_reason + is_locked, and 'line_edits' (the edit history of the visit's services) rides along (checkout shows 'Discount · <reason>' under every service and hides the pencil on a closed day).
--    Body = the live one (migration 468/469 lineage) with only those two keys added to the related-rows builder.
CREATE OR REPLACE FUNCTION public.get_booking_panel(p_booking_id uuid, p_multi boolean DEFAULT false, p_due_branch uuid DEFAULT NULL::uuid, p_due_customer uuid DEFAULT NULL::uuid, p_due_phone text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_r boolean := public._screen_restricted();
  v_bk text := CASE WHEN v_r THEN 'bookings_safe' ELSE 'bookings' END;
  v_pay text := CASE WHEN v_r THEN 'payments_safe' ELSE 'payments' END;
  v_ref text := CASE WHEN v_r THEN 'payment_refunds_safe' ELSE 'payment_refunds' END;
  v_ps text := CASE WHEN v_r THEN 'product_sales_safe' ELSE 'product_sales' END;
  v_tip text := CASE WHEN v_r THEN 'booking_tips_safe' ELSE 'booking_tips' END;
  v_role text; v_ubranch uuid; v_booking jsonb; v_hist jsonb;
  me record;
  v_money text; -- payments / refunds embeds, as payments(amount), payment_refunds(amount)
  v_emb text;   -- service / room / therapist embeds
  v_block jsonb; v_related jsonb; v_sib jsonb; v_due jsonb; v_creator jsonb; v_ref_row jsonb; v_sales jsonb; v_first boolean;
  v_member jsonb; v_mb jsonb; v_mpay jsonb; v_inv boolean := false;
  v_visit_ok boolean; v_cust_pred text;
BEGIN
  EXECUTE format('SELECT id, customer_id, visit_id, booking_group_id, customer_name, date, start_time, payment_status FROM %I WHERE id = $1', v_bk) INTO me USING p_booking_id;
  IF me.id IS NULL THEN RETURN jsonb_build_object('found', false); END IF;

  v_money := format($f$'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', a.amount)) FROM %I a WHERE a.booking_id = r.id), '[]'::jsonb),
      'payment_refunds', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', f.amount)) FROM %I f WHERE f.booking_id = r.id), '[]'::jsonb)$f$, v_pay, v_ref);
  v_emb := $f$'service', (SELECT jsonb_build_object('name', s.name, 'duration_minutes', s.duration_minutes, 'is_couple', s.is_couple) FROM services s WHERE s.id = r.service_id),
      'room', (SELECT jsonb_build_object('name', rm.name) FROM rooms rm WHERE rm.id = r.room_id),
      'therapist', (SELECT jsonb_build_object('name', t.name) FROM therapists t WHERE t.id = r.therapist_id)$f$;
  v_cust_pred := CASE WHEN me.customer_id IS NULL THEN 'true' ELSE format('r.customer_id = %L::uuid', me.customer_id) END;

  -- 1) every row of this booking's visit (fetchBookingServices): the visit's rows, or just this booking when it has no visit
  EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'booking_number', r.booking_number, 'customer_id', r.customer_id, 'date', r.date, 'start_time', r.start_time, 'end_time', r.end_time,
      'base_amount', r.base_amount, 'discount_amount', r.discount_amount, 'final_amount', r.final_amount, 'payment_status', r.payment_status, 'status', r.status,
      'service_id', r.service_id, 'room_id', r.room_id, 'therapist_id', r.therapist_id, 'service_name_snapshot', r.service_name_snapshot,
      %2$s,
      'booking_therapists', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', bt.therapist_id, 'therapist', (SELECT jsonb_build_object('name', t2.name) FROM therapists t2 WHERE t2.id = bt.therapist_id)) ORDER BY bt.start_time, bt.therapist_id)
        FROM booking_therapists bt WHERE bt.booking_id = r.id), '[]'::jsonb),
      %3$s) ORDER BY r.start_time, r.id), '[]'::jsonb)
    FROM %1$I r WHERE (CASE WHEN $2 IS NOT NULL THEN r.visit_id = $2 ELSE r.id = $1 END) AND %4$s$q$, v_bk, v_emb, v_money, v_cust_pred)
    INTO v_block USING p_booking_id, me.visit_id;

  -- 2) related services (fetchVisitRelatedUnpaidBookings / fetchRelatedUnpaidBookings) BEFORE the "nothing paid" filter, which stays in JS (paidPaisa)
  -- 3) siblings, for display (fetchVisitSiblings / fetchGroupBookings)
  v_visit_ok := me.visit_id IS NOT NULL;
  IF (p_multi AND NOT v_visit_ok)
     -- ZNLY-538: no group, no customer, names masked for this login: the name + date guess would match other people. None.
     OR (NOT p_multi AND me.booking_group_id IS NULL AND me.customer_id IS NULL AND (SELECT public.caller_hides_details())) THEN
    v_related := '[]'::jsonb; v_sib := '[]'::jsonb;
  ELSE
    DECLARE v_scope text := CASE
      WHEN p_multi THEN 'r.visit_id = $2'
      WHEN me.booking_group_id IS NOT NULL THEN 'r.booking_group_id = $3'
      ELSE 'r.customer_name = $4 AND r.date = $5' END;
    BEGIN
      EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', r.id, 'booking_number', r.booking_number, 'customer_id', r.customer_id, 'customer_name', r.customer_name, 'date', r.date, 'start_time', r.start_time, 'end_time', r.end_time,
          'base_amount', r.base_amount, 'discount_amount', r.discount_amount, 'discount_reason', r.discount_reason, 'is_locked', r.is_locked, 'final_amount', r.final_amount, 'payment_status', r.payment_status, 'status', r.status,
          'service', (SELECT jsonb_build_object('name', s.name, 'duration_minutes', s.duration_minutes) FROM services s WHERE s.id = r.service_id),
          'room', (SELECT jsonb_build_object('name', rm.name) FROM rooms rm WHERE rm.id = r.room_id),
          'therapist', (SELECT jsonb_build_object('name', t.name) FROM therapists t WHERE t.id = r.therapist_id),
          %3$s) ORDER BY r.start_time, r.id), '[]'::jsonb)
        FROM %1$I r WHERE r.status NOT IN ('Cancelled', 'No Show') AND r.id <> $1 AND %2$s AND %4$s$q$, v_bk, v_scope, v_money, v_cust_pred)
        INTO v_related USING p_booking_id, me.visit_id, me.booking_group_id, me.customer_name, me.date;
      -- legacy rule: no group and no name + date = no siblings
      IF NOT p_multi AND me.booking_group_id IS NULL AND (coalesce(me.customer_name, '') = '' OR me.date IS NULL) THEN
        v_sib := '[]'::jsonb;
      ELSE
        EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', r.id, 'booking_number', r.booking_number, 'payment_status', r.payment_status, 'status', r.status, 'final_amount', r.final_amount,
            'service', (SELECT jsonb_build_object('name', s.name) FROM services s WHERE s.id = r.service_id)) ORDER BY r.booking_number), '[]'::jsonb)
          FROM %1$I r WHERE r.status NOT IN ('Cancelled', 'No Show') AND r.id <> $1 AND %2$s AND %3$s$q$, v_bk, v_scope, v_cust_pred)
          INTO v_sib USING p_booking_id, me.visit_id, me.booking_group_id, me.customer_name, me.date;
      END IF;
    END;
  END IF;

  -- 4) the customer's earlier dues (getCustomerOutstandingBalance's rows; summarizeMoney / dueSummary stay in JS). Same key rule: the customer, else a phone on rows with no customer.
  IF p_due_customer IS NULL AND p_due_phone IS NULL THEN
    v_due := '[]'::jsonb;
  ELSE
    EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'booking_number', r.booking_number, 'customer_id', r.customer_id, 'customer_name', r.customer_name, 'customer_phone', r.customer_phone, 'date', r.date,
        'status', r.status, 'final_amount', r.final_amount, 'payment_status', r.payment_status, 'is_locked', r.is_locked, 'service_name_snapshot', r.service_name_snapshot,
        %2$s) ORDER BY r.id), '[]'::jsonb)
      FROM %1$I r WHERE r.status IN ('In-Progress', 'Completed') AND r.id <> $1
        AND (CASE WHEN $2 IS NOT NULL THEN r.customer_id = $2 ELSE r.customer_phone = $3 AND r.customer_id IS NULL END)
        AND ($4 IS NULL OR r.branch_id = $4)$q$, v_bk, v_money)
      INTO v_due USING p_booking_id, p_due_customer, p_due_phone, p_due_branch;
  END IF;

  -- 5) who created / acknowledged it (fetchBookingCreator)
  EXECUTE format($q$SELECT jsonb_build_object('created_at', r.created_at, 'acknowledged_at', r.acknowledged_at,
      'creator', (SELECT jsonb_build_object('full_name', u.full_name) FROM users u WHERE u.id = r.created_by),
      'acknowledger', (SELECT jsonb_build_object('full_name', u.full_name) FROM users u WHERE u.id = r.acknowledged_by))
    FROM %1$I r WHERE r.id = $1$q$, v_bk) INTO v_creator USING p_booking_id;

  -- 6) customer-to-customer referral on this booking (fetchCustomerReferralForBooking; the flag check stays in JS). The referrer embed is a hinted embed: not rewritten to the safe view before either.
  SELECT jsonb_build_object('id', cr.id, 'reward_type', cr.reward_type, 'reward_status', cr.reward_status, 'reward_amount', cr.reward_amount,
      'requested_reward_amount', cr.requested_reward_amount, 'reward_label', cr.reward_label, 'requires_manual_reward', cr.requires_manual_reward,
      'referrer', (SELECT jsonb_build_object('id', c.id, 'full_name', c.full_name, 'phone', c.phone) FROM customers c WHERE c.id = cr.referring_customer_id))
    INTO v_ref_row FROM customer_referrals cr WHERE cr.booking_id = p_booking_id LIMIT 1;

  -- 7) product sales of this booking (fetchBookingProductSales)
  EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'product_name', r.product_name, 'variant_name', r.variant_name, 'quantity', r.quantity, 'unit_price_npr', r.unit_price_npr, 'total_amount', r.total_amount,
      'payment_mode', r.payment_mode, 'created_at', r.created_at, 'refunded_at', r.refunded_at, 'sold_by_therapist_id', r.sold_by_therapist_id,
      'therapists', (SELECT jsonb_build_object('name', t.name) FROM therapists t WHERE t.id = r.sold_by_therapist_id),
      'product_sale_payments', coalesce((SELECT jsonb_agg(jsonb_build_object('payment_mode', sp.payment_mode, 'amount', sp.amount) ORDER BY sp.created_at, sp.id)
        FROM product_sale_payments sp WHERE sp.sale_id = r.id), '[]'::jsonb)) ORDER BY r.created_at, r.id), '[]'::jsonb)
    FROM %1$I r WHERE r.booking_id = $1$q$, v_ps) INTO v_sales USING p_booking_id;

  -- 8) is there an earlier visit (getCustomerFirstBookingFlag's predicate; the walk-in rule for "no customer" stays in JS)
  IF me.customer_id IS NULL THEN
    v_first := NULL;
  ELSE
    EXECUTE format($q$SELECT NOT EXISTS (SELECT 1 FROM %1$I r WHERE r.customer_id = $2 AND r.id <> $1 AND r.status <> 'Cancelled'
      AND (CASE WHEN $4 IS NOT NULL THEN (r.date < $3 OR (r.date = $3 AND r.start_time < $4)) ELSE r.date <= $3 END))$q$, v_bk)
      INTO v_first USING p_booking_id, me.customer_id, me.date, me.start_time;
  END IF;

  -- 9) the customer's latest membership (fetchMembershipForCustomer's row; tier embedded). The customer embed reads the BASE table under the caller's RLS, as the old select did (its
  --    'customer:customers ( ...' embed was never rewritten to the view): a restricted login's RLS returns no customer there, so no customer contact data is added for them.
  IF me.customer_id IS NOT NULL THEN
    EXECUTE format($q$SELECT jsonb_build_object('id', m.id, 'org_id', m.org_id, 'customer_id', m.customer_id, 'tier_id', m.tier_id, 'membership_number', m.membership_number,
        'total_deposited', m.total_deposited, 'balance', m.balance, 'activation_date', m.activation_date, 'expiry_date', m.expiry_date,
        'birthday_perk_used_at', m.birthday_perk_used_at, 'notes', m.notes, 'created_by', m.created_by, 'created_at', m.created_at,
        'customer', (SELECT jsonb_build_object('id', c.id, 'full_name', c.full_name, 'phone', c.phone, 'email', c.email, 'gender', c.gender, 'date_of_birth', c.date_of_birth) FROM customers c WHERE c.id = m.customer_id),
        'tier', (SELECT jsonb_build_object('id', t.id, 'name', t.name, 'code_prefix', t.code_prefix, 'advance_amount', t.advance_amount, 'validity_days', t.validity_days, 'discount_rules', t.discount_rules)
                 FROM membership_tiers t WHERE t.id = m.tier_id))
      FROM memberships m WHERE m.customer_id = $1 ORDER BY m.created_at DESC LIMIT 1$q$) INTO v_member USING me.customer_id;
  END IF;

  -- 10) member-discount context (fetchMemberDiscountContext): this booking's row + its payments; the membership above is the same latest row
  EXECUTE format($q$SELECT jsonb_build_object('id', r.id, 'customer_id', r.customer_id, 'status', r.status, 'is_locked', r.is_locked, 'payment_status', r.payment_status,
      'base_amount', r.base_amount, 'discount_amount', r.discount_amount, 'discount_status', r.discount_status, 'discount_reason', r.discount_reason,
      'discount_approved_by', r.discount_approved_by, 'updated_at', r.updated_at, 'member_discount', r.member_discount, 'final_amount', r.final_amount,
      'approver', (SELECT jsonb_build_object('id', u.id, 'full_name', u.full_name) FROM users u WHERE u.id = r.discount_approved_by),
      'service', (SELECT jsonb_build_object('id', s.id, 'name', s.name, 'category', s.category, 'duration_minutes', s.duration_minutes) FROM services s WHERE s.id = r.service_id))
    FROM %1$I r WHERE r.id = $1$q$, v_bk) INTO v_mb USING p_booking_id;
  EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object('booking_id', a.booking_id, 'amount', a.amount)), '[]'::jsonb) FROM %1$I a WHERE a.booking_id = $1$q$, v_pay)
    INTO v_mpay USING p_booking_id;

  -- 11) does an invoice exist (only the panel's "paid booking" warning asks; the invoice itself, with its amounts, is not returned)
  IF me.payment_status = 'paid' THEN
    SELECT EXISTS (SELECT 1 FROM invoices i WHERE i.booking_id = p_booking_id) INTO v_inv;
  END IF;


  -- 12) the booking itself, as fetchBookingById selected it (`*` + embeds). The browser applies the same role redaction after (finishBookingRow), so the calendar opens a booking from this one request.
  EXECUTE format($q$SELECT to_jsonb(r) || jsonb_build_object(
      'service', (SELECT jsonb_build_object('id', s.id, 'name', s.name, 'duration_minutes', s.duration_minutes, 'price_npr', s.price_npr) FROM services s WHERE s.id = r.service_id),
      'therapist', (SELECT jsonb_build_object('id', t.id, 'name', t.name, 'gender', t.gender) FROM therapists t WHERE t.id = r.therapist_id),
      'room', (SELECT jsonb_build_object('id', rm.id, 'name', rm.name) FROM rooms rm WHERE rm.id = r.room_id),
      'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'amount', a.amount, 'payment_mode', a.payment_mode, 'created_at', a.created_at) ORDER BY a.created_at, a.id) FROM %2$I a WHERE a.booking_id = r.id), '[]'::jsonb),
      'payment_refunds', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'amount', f.amount, 'reason', f.reason, 'created_at', f.created_at) ORDER BY f.created_at, f.id) FROM %3$I f WHERE f.booking_id = r.id), '[]'::jsonb),
      'booking_tips', coalesce((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'amount', k.amount, 'created_at', k.created_at,
          'receiver', (SELECT jsonb_build_object('full_name', u.full_name) FROM users u WHERE u.id = k.received_by)) ORDER BY k.created_at, k.id) FROM %4$I k WHERE k.booking_id = r.id), '[]'::jsonb),
      'booking_therapists', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', bt.therapist_id, 'start_time', bt.start_time, 'end_time', bt.end_time, 'room_id', bt.room_id,
          'therapist', (SELECT jsonb_build_object('id', t2.id, 'name', t2.name, 'gender', t2.gender) FROM therapists t2 WHERE t2.id = bt.therapist_id),
          'room', (SELECT jsonb_build_object('id', r2.id, 'name', r2.name) FROM rooms r2 WHERE r2.id = bt.room_id)) ORDER BY bt.start_time, bt.therapist_id)
        FROM booking_therapists bt WHERE bt.booking_id = r.id), '[]'::jsonb))
    FROM %1$I r WHERE r.id = $1$q$, v_bk, v_pay, v_ref, v_tip) INTO v_booking USING p_booking_id;

  -- 13) the booking's history (fetchAuditLogs for the booking + each of its payments, with changed_by_name). Same rule as fetchAuditLogs: staff get none, a manager only their own branch;
  --     the table's RLS still applies on top.
  SELECT u.role, u.branch_id INTO v_role, v_ubranch FROM users u WHERE u.id = auth.uid();
  IF v_role IS NULL OR v_role = 'staff' THEN
    v_hist := '[]'::jsonb;
  ELSE
    EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'branch_id', h.branch_id, 'table_name', h.table_name, 'record_id', h.record_id, 'action_type', h.action_type,
        'old_data', h.old_data, 'new_data', h.new_data, 'changed_by', h.changed_by, 'changed_at', h.changed_at,
        'changed_by_name', coalesce(nullif((SELECT u.full_name FROM users u WHERE u.id = h.changed_by), ''), CASE WHEN h.changed_by IS NOT NULL THEN 'Unknown' ELSE 'System' END)) ORDER BY h.changed_at DESC, h.id), '[]'::jsonb)
      FROM (
        (SELECT a.* FROM audit_logs a WHERE a.table_name = 'bookings' AND a.record_id = $1 AND ($2 IS NULL OR a.branch_id = $2) ORDER BY a.changed_at DESC LIMIT 30)
        UNION ALL
        SELECT x.* FROM %1$I pm, LATERAL (SELECT a.* FROM audit_logs a WHERE a.table_name = 'payments' AND a.record_id = pm.id AND ($2 IS NULL OR a.branch_id = $2) ORDER BY a.changed_at DESC LIMIT 10) x
        WHERE pm.booking_id = $1
      ) h$q$, v_pay) INTO v_hist USING p_booking_id, CASE WHEN v_role = 'manager' THEN v_ubranch END;
  END IF;

  RETURN jsonb_build_object(
    'found', true, 'booking', v_booking, 'history', v_hist, 'block', v_block, 'related', v_related, 'siblings', v_sib, 'due_rows', v_due, 'creator', v_creator, 'referral', v_ref_row,
    'product_sales', v_sales, 'first_booking', v_first, 'membership', v_member, 'member_booking', v_mb, 'member_payments', v_mpay, 'has_invoice', v_inv,
    'customer_dob', CASE WHEN v_r OR me.customer_id IS NULL THEN NULL ELSE (SELECT c.date_of_birth FROM customers c WHERE c.id = me.customer_id) END,
    -- ZNLY-615: who changed a service's price / staff on this booking, when and why (newest first). Not for a "no prices" login.
    'line_edits', CASE WHEN v_r THEN NULL ELSE (SELECT jsonb_agg(jsonb_build_object('booking_id', e.booking_id, 'by', e.edited_by_name, 'at', e.edited_at,
        'old_base', e.old_base, 'new_base', e.new_base, 'old_discount', e.old_discount, 'new_discount', e.new_discount, 'booked_price', e.booked_price,
        'old_staff', e.old_staff_names, 'new_staff', e.new_staff_names, 'reason', e.reason) ORDER BY e.edited_at DESC)
      FROM public.booking_line_edits e WHERE e.booking_id IN (SELECT (x ->> 'id')::uuid FROM jsonb_array_elements(COALESCE(v_block, '[]'::jsonb)) x)) END);
END;
$function$;

INSERT INTO public.schema_migrations (version, name) VALUES ('492', 'checkout-line-edit') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
