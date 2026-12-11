-- ZNLY-639 (migration 497): a staff / customer login can no longer PATCH booking money or state columns the app never writes that way.
-- Before: the UPDATE policy "Staff can update branch bookings" allows every column and the INSERT policies check none, so a staff REST token could
-- set base_amount=1, payment_status='paid', service_price_snapshot=1, skip the status machine, or unlock a closed day.
-- Now: one BEFORE trigger on bookings checks every write made by a client login (current_user authenticated / anon; same rule as migration 496).
-- Skipped for trusted writers: definer functions, service_role, migrations (current_user), and the one invoker function that writes bookings from a
-- trigger, _combo_write_lines, which marks itself with the transaction flag app.booking_guard_skip = 'combo_lines' (a REST call cannot set it).
-- Rules (UPDATE):
--   * booking_number, branch_id, created_by, client_request_id never change.  service_price_snapshot changes only with service/therapist/room.
--   * base_amount changes only together with service_id or therapist_id.  final_amount must equal base_amount - discount_amount.
--   * payment_status may only be set to the value the payments sum implies (one formula: booking_implied_payment_status, also used by the payment trigger).
--   * status follows the state machine (booking_status_transition_ok = VALID_TRANSITIONS in api.js; a vitest keeps them equal).
--   * Cancelled / No Show rows take no money write.
--   * is_locked only false -> true, manager/admin only.
-- Rules (INSERT): status Pending, payment_status unpaid, not locked, no cancellation reason (the app sets none of these; defaults apply).
-- Known gap (ticket follow-up): a service change / create can still carry any base_amount (no price lookup here on purpose).
-- Idempotent. Rollback: DROP TRIGGER trg_zzz_bookings_column_guard ON public.bookings; DROP FUNCTION public.enforce_booking_column_guard(); DROP TRIGGER trg_zzz_combo_item_column_guard ON public.booking_combo_items; DROP FUNCTION public.enforce_combo_item_column_guard(); restore _combo_write_lines from migration 487;
--   then restore update_booking_payment_status() from migration 493; DROP FUNCTION booking_implied_payment_status(uuid, numeric), booking_status_transition_ok(text, text);
BEGIN;
SET LOCAL lock_timeout = '5s';

-- One formula for "what payment_status the payments imply" (moved out of the payment trigger, same CASE).
CREATE OR REPLACE FUNCTION public.booking_implied_payment_status(p_booking_id uuid, p_final numeric)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
  SELECT CASE WHEN s.paid >= p_final THEN 'paid' WHEN s.paid > 0 THEN 'partial' ELSE 'unpaid' END
  FROM (SELECT COALESCE(SUM(amount), 0) AS paid FROM public.payments WHERE booking_id = p_booking_id) s;
$fn$;
REVOKE ALL ON FUNCTION public.booking_implied_payment_status(uuid, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.booking_implied_payment_status(uuid, numeric) TO authenticated, anon;

-- VALID_TRANSITIONS of src/services/api.js.
CREATE OR REPLACE FUNCTION public.booking_status_transition_ok(p_from text, p_to text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $fn$
  SELECT CASE p_from
    WHEN 'Pending'     THEN p_to IN ('Confirmed', 'Cancelled', 'No Show')
    WHEN 'Confirmed'   THEN p_to IN ('In-Progress', 'Cancelled', 'No Show')
    WHEN 'In-Progress' THEN p_to IN ('Completed')
    ELSE false
  END;
$fn$;
GRANT EXECUTE ON FUNCTION public.booking_status_transition_ok(text, text) TO authenticated, anon;

-- The payment trigger now asks the shared function (body otherwise as migration 493).
CREATE OR REPLACE FUNCTION public.update_booking_payment_status()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_final numeric;
BEGIN
  SELECT final_amount INTO v_final FROM public.bookings WHERE id = NEW.booking_id;

  -- ZNLY-234: lets this one payment_status write through on a closed-day booking (see enforce_booking_immutability)
  PERFORM set_config('app.closed_day_payment', 'on', true);
  UPDATE public.bookings SET payment_status = public.booking_implied_payment_status(NEW.booking_id, v_final) WHERE id = NEW.booking_id;
  PERFORM set_config('app.closed_day_payment', 'off', true);

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_booking_column_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $fn$
BEGIN
  -- Trusted writers are not the client API: definer functions / service_role / migrations (current_user), and _combo_write_lines (flag).
  IF current_user NOT IN ('authenticated', 'anon') OR current_setting('app.booking_guard_skip', true) = 'combo_lines' THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status::text <> 'Pending' OR NEW.payment_status <> 'unpaid' OR NEW.is_locked OR NEW.cancellation_reason IS NOT NULL THEN
      RAISE EXCEPTION '%', 'COLUMN_NOT_ALLOWED: A new booking starts as pending, unpaid and open.' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.booking_number IS DISTINCT FROM OLD.booking_number OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.client_request_id IS DISTINCT FROM OLD.client_request_id
     OR (NEW.service_price_snapshot IS DISTINCT FROM OLD.service_price_snapshot AND NEW.service_id IS NOT DISTINCT FROM OLD.service_id
         AND NEW.therapist_id IS NOT DISTINCT FROM OLD.therapist_id AND NEW.room_id IS NOT DISTINCT FROM OLD.room_id) THEN
    RAISE EXCEPTION '%', 'COLUMN_NOT_ALLOWED: This part of a booking cannot be changed.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.base_amount IS DISTINCT FROM OLD.base_amount AND NEW.service_id IS NOT DISTINCT FROM OLD.service_id
     AND NEW.therapist_id IS NOT DISTINCT FROM OLD.therapist_id THEN
    RAISE EXCEPTION '%', 'COLUMN_NOT_ALLOWED: The price can only change together with the service or the staff member.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.final_amount IS DISTINCT FROM OLD.final_amount AND NEW.final_amount IS DISTINCT FROM NEW.base_amount - NEW.discount_amount THEN
    RAISE EXCEPTION '%', 'COLUMN_NOT_ALLOWED: The amount to pay is worked out from the price and the discount.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
     AND NEW.payment_status IS DISTINCT FROM public.booking_implied_payment_status(NEW.id, NEW.final_amount) THEN
    RAISE EXCEPTION '%', 'PAYMENT_STATUS_PROTECTED: Payment status follows the payments recorded and cannot be set by hand.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT public.booking_status_transition_ok(OLD.status::text, NEW.status::text) THEN
    RAISE EXCEPTION '%', 'INVALID_STATUS_TRANSITION: Cannot change a booking from ' || OLD.status || ' to ' || NEW.status || '.' USING ERRCODE = 'P0001';
  END IF;

  IF OLD.status::text IN ('Cancelled', 'No Show') AND (
       NEW.base_amount IS DISTINCT FROM OLD.base_amount OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
       OR NEW.discount_status IS DISTINCT FROM OLD.discount_status OR NEW.final_amount IS DISTINCT FROM OLD.final_amount
       OR NEW.member_discount IS DISTINCT FROM OLD.member_discount OR NEW.payment_status IS DISTINCT FROM OLD.payment_status) THEN
    RAISE EXCEPTION '%', 'BOOKING_IMMUTABLE: A cancelled or no-show booking cannot be repriced.' USING ERRCODE = 'P0002';
  END IF;

  IF NEW.is_locked IS DISTINCT FROM OLD.is_locked
     AND NOT (OLD.is_locked = false AND NEW.is_locked = true AND public.get_user_role() IN ('manager', 'admin')) THEN
    RAISE EXCEPTION '%', 'DAY_LOCK_PROTECTED: Only a manager can close a day, and a closed day cannot be reopened here.' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$fn$;

-- Named zzz so it fires after the compute / snapshot / reprice / discount-limit triggers and sees the finished row.
DROP TRIGGER IF EXISTS trg_zzz_bookings_column_guard ON public.bookings;
CREATE TRIGGER trg_zzz_bookings_column_guard
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_column_guard();

-- _combo_write_lines is the only SECURITY INVOKER function that writes bookings (all others are definer, so skipped by current_user).
-- Its base_amount comes from the lines it writes with server prices. It marks itself so the guards let it through.
CREATE OR REPLACE FUNCTION public._combo_write_lines(p_booking_id uuid, p_items jsonb, p_override text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Callable only from the insert trigger when the caller is a signed-in role. The grant to authenticated exists so the trigger (which runs as
  -- the inserting staff) can reach this, but PostgREST would expose it as /rpc too: a direct call has pg_trigger_depth() = 0 and is refused, so
  -- it can never write lines onto, or reprice, an existing booking. (Chosen over "xmin = current transaction": a row inserted inside a
  -- subtransaction, e.g. a plpgsql EXCEPTION block, carries the subtransaction's xid, so an xmin test is fragile; trigger depth is not.)
  -- The online RPC is SECURITY DEFINER, so its current_user is the owner and it keeps its own guards (created_by NULL, no lines, not paid).
  IF current_user IN ('authenticated', 'anon') THEN
    IF pg_trigger_depth() = 0
       OR EXISTS (SELECT 1 FROM public.booking_combo_items WHERE booking_id = p_booking_id)
       OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = p_booking_id AND created_by IS NOT DISTINCT FROM auth.uid()) THEN
      RAISE EXCEPTION 'COMBO_NOT_ALLOWED: Combo steps can only be written while the booking is being created.';
    END IF;
  END IF;

  -- ZNLY-639: from here the column guards (bookings / booking_combo_items) let this function's own writes through; nothing else can set the flag.
  PERFORM set_config('app.booking_guard_skip', 'combo_lines', true);

  -- A step without a price is refused, never saved at 0 (service_price_for_therapist is NULL only for an unknown service).
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) AS item
             WHERE public.service_price_for_therapist((item->>'service_id')::uuid, NULLIF(item->>'therapist_id', '')::uuid) IS NULL) THEN
    RAISE EXCEPTION 'COMBO_PRICE_MISSING: A step in this combo has no price set. Set the service price first.';
  END IF;

  -- ZNLY-582: a combo's lines are checked as a set before any is written. For an online booking every line's staff is the one copied from the booking. The same rule as
  -- comboInheritProblems (src/utils/comboLines.js): a copied staff can't take a line overlapping an earlier line of this booking they
  -- are already on (unless the booking allows overlap), and can't take a line whose service they don't do. Refused with a clear code;
  -- the booking is written in the same statement (migration 481), so nothing is half-written. Set-based, before any line is written.
  IF NOT COALESCE((SELECT b.allows_overlap FROM public.bookings b WHERE b.id = p_booking_id), false) AND EXISTS (
    WITH it AS (
      SELECT (item->>'display_order')::int AS ord, NULLIF(item->>'therapist_id', '')::uuid AS tid,
             (item->>'date')::date + (item->>'start_time')::time AS s,
             (item->>'date')::date + (item->>'start_time')::time + s.duration_minutes * interval '1 minute' AS e
      FROM jsonb_array_elements(p_items) AS item
      JOIN public.services s ON s.id = (item->>'service_id')::uuid
    )
    SELECT 1 FROM it a JOIN it b ON b.tid = a.tid AND b.ord < a.ord AND b.s < a.e AND a.s < b.e
  ) THEN
    RAISE EXCEPTION 'COMBO_STAFF_CLASH: Two steps of this combo run at the same time, so they need two staff members.';
  END IF;

  -- ZNLY-583: the booking's own lines alone need more places in one room than it has (most lines running at one instant > capacity).
  -- Same counting as _room_places_used for sibling lines. Other bookings in the room are the line trigger's job (ROOM_AT_CAPACITY).
  IF EXISTS (
    WITH it AS (
      SELECT x.n, NULLIF(x.item->>'room_id', '')::uuid AS rid,
             (x.item->>'date')::date + (x.item->>'start_time')::time AS s,
             (x.item->>'date')::date + (x.item->>'start_time')::time + s.duration_minutes * interval '1 minute' AS e
      FROM jsonb_array_elements(p_items) WITH ORDINALITY AS x(item, n)
      JOIN public.services s ON s.id = (x.item->>'service_id')::uuid
    )
    -- per line a: how many lines (a included) are running in its room at the instant a starts
    SELECT 1 FROM it a JOIN it b ON b.rid = a.rid AND b.s <= a.s AND a.s < b.e
    JOIN public.rooms r ON r.id = a.rid
    GROUP BY a.n, r.capacity
    HAVING count(*) > COALESCE(r.capacity, 1)
  ) THEN
    RAISE EXCEPTION 'COMBO_ROOM_FULL: Steps of this combo running at the same time need more places than the room has.';
  END IF;

  -- Eligibility is judged by the line's own guard (check_therapist_booking_guards, via trg_0_d_combo_item_availability_check), the one
  -- authority for it: its refusal is renamed for a combo line. Any other refusal passes through unchanged.
  -- ORDER BY room: every combo writer takes the room locks in the same order (see header).
  BEGIN
    INSERT INTO public.booking_combo_items (
      booking_id, component_id, service_id, therapist_id, room_id,
      display_order, date, start_time, commission_weight, base_share_amount, availability_override_reason
    )
    SELECT
      p_booking_id,
      NULLIF(item->>'component_id', '')::uuid,
      (item->>'service_id')::uuid,
      NULLIF(item->>'therapist_id', '')::uuid,
      NULLIF(item->>'room_id', '')::uuid,
      (item->>'display_order')::int,
      (item->>'date')::date,
      (item->>'start_time')::time,
      1,
      public.service_price_for_therapist(
        (item->>'service_id')::uuid,
        NULLIF(item->>'therapist_id', '')::uuid
      ),
      p_override
    FROM jsonb_array_elements(p_items) AS item
    ORDER BY NULLIF(item->>'room_id', '')::uuid NULLS LAST;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'THERAPIST_NOT_ELIGIBLE:%' THEN
      RAISE EXCEPTION 'COMBO_STAFF_NOT_ELIGIBLE: %', split_part(SQLERRM, 'THERAPIST_NOT_ELIGIBLE: ', 2);
    END IF;
    RAISE;
  END;

  UPDATE public.bookings
  SET base_amount = (
    SELECT COALESCE(SUM(base_share_amount), 0)
    FROM public.booking_combo_items
    WHERE booking_id = p_booking_id
  )
  WHERE id = p_booking_id;

  IF p_override IS NOT NULL THEN
    UPDATE public.booking_combo_items SET availability_override_reason = NULL
     WHERE booking_id = p_booking_id AND availability_override_reason IS NOT NULL;
  END IF;
  PERFORM set_config('app.booking_guard_skip', 'off', true);
END;
$function$;

-- The combo lines carry the money of a combo booking (trg_combo_item_tier_reprice sums base_share_amount into bookings.base_amount), and the
-- staff policy on booking_combo_items allows every column: so a client cannot set a line price or write lines by hand either.
CREATE OR REPLACE FUNCTION public.enforce_combo_item_column_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $fn$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') OR current_setting('app.booking_guard_skip', true) = 'combo_lines' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' OR NEW.base_share_amount IS DISTINCT FROM OLD.base_share_amount THEN
    RAISE EXCEPTION '%', 'COLUMN_NOT_ALLOWED: The price of a combo step is set by the system.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$fn$;
DROP TRIGGER IF EXISTS trg_zzz_combo_item_column_guard ON public.booking_combo_items;
CREATE TRIGGER trg_zzz_combo_item_column_guard BEFORE INSERT OR UPDATE ON public.booking_combo_items
  FOR EACH ROW EXECUTE FUNCTION public.enforce_combo_item_column_guard();

INSERT INTO public.schema_migrations (version, name) VALUES ('497', 'booking-column-guard') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
