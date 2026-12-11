-- ZNLY-639 (migration 497): a staff / customer login can no longer PATCH booking money or state columns the app never writes that way.
-- Before: the UPDATE policy "Staff can update branch bookings" allows every column and the INSERT policies check none, so a staff REST token could
-- set base_amount=1, payment_status='paid', service_price_snapshot=1, skip the status machine, or unlock a closed day.
-- Now: one BEFORE trigger on bookings checks every write made by a client login (current_user authenticated / anon; same rule as migration 496).
-- Skipped for trusted writers: definer functions, service_role, migrations, and nested writes made by other triggers (pg_trigger_depth() > 1).
-- Rules (UPDATE):
--   * booking_number, branch_id, created_by, client_request_id never change.  service_price_snapshot changes only with service/therapist/room.
--   * base_amount changes only together with service_id or therapist_id.  final_amount must equal base_amount - discount_amount.
--   * payment_status may only be set to the value the payments sum implies (one formula: booking_implied_payment_status, also used by the payment trigger).
--   * status follows the state machine (booking_status_transition_ok = VALID_TRANSITIONS in api.js; a vitest keeps them equal).
--   * Cancelled / No Show rows take no money write.
--   * is_locked only false -> true, manager/admin only.
-- Rules (INSERT): status Pending, payment_status unpaid, not locked, no cancellation reason (the app sets none of these; defaults apply).
-- Known gap (ticket follow-up): a service change / create can still carry any base_amount (no price lookup here on purpose).
-- Idempotent. Rollback: DROP TRIGGER trg_zzz_bookings_column_guard ON public.bookings; DROP FUNCTION public.enforce_booking_column_guard();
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
  -- Trusted writers are not the client API: definer functions / service_role / migrations (current_user), and writes made by other triggers.
  IF current_user NOT IN ('authenticated', 'anon') OR pg_trigger_depth() > 1 THEN RETURN NEW; END IF;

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

INSERT INTO public.schema_migrations (version, name) VALUES ('497', 'booking-column-guard') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
