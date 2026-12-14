-- Migration 502 (ZNLY-673): the 497 column guard lets the cancel of a paid booking through. Rides release #583 (needs 497 and 500).
-- Needs migration 501 first (the refund trigger as definer). With 501 only, a cancel of a paid / part-paid booking on a 497 database still fails:
--   the refund trigger sets NEW.payment_status := 'refunded', and the guard refuses it (PAYMENT_STATUS_PROTECTED), because the shared formula
--   booking_implied_payment_status only knew paid / partial / unpaid.
-- Now:
--   1. booking_implied_payment_status takes p_cancelling (default false): when the write is the cancel of a paid / part-paid booking and money
--      was taken, the payments imply 'refunded'. That is exactly the refund trigger's own condition, so the guard and the trigger agree, and the
--      payment trigger (two arguments) is unchanged. 'refunded' by hand anywhere else (a live booking, a no-show, an unpaid cancel) is still refused.
--      Not built on payment_refunds rows on purpose: until 501 a staff token could insert those itself.
--   2a. The guard passes p_cancelling.
--   2b. (CodeRabbit note on migration 500) the guard reads the booking by OLD.id, and an id change is refused.
-- No-show keeps the money (unchanged: 099/398 refund only on Cancelled).
-- Idempotent. Rollback: DROP FUNCTION public.booking_implied_payment_status(uuid, numeric, boolean); re-run migration 500 section 1 and the guard
--   body of migration 497; DELETE FROM public.schema_migrations WHERE version = '502';
-- Applied: stage - / prod -.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1 -------------------------------------------------------------------------------------------------------------------------------------------
-- A third parameter with a default: the old two-argument function must go, or every two-argument call would be ambiguous.
DROP FUNCTION IF EXISTS public.booking_implied_payment_status(uuid, numeric);
CREATE OR REPLACE FUNCTION public.booking_implied_payment_status(p_booking_id uuid, p_final numeric, p_cancelling boolean DEFAULT false)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
  SELECT CASE WHEN p_cancelling AND s.paid > 0 THEN 'refunded'   -- = handle_booking_cancellation_refund: a cancel refunds every payment
              WHEN s.paid >= p_final THEN 'paid' WHEN s.paid > 0 THEN 'partial' ELSE 'unpaid' END
  FROM (SELECT COALESCE(SUM(amount), 0) AS paid FROM public.payments WHERE booking_id = p_booking_id) s
  WHERE pg_trigger_depth() > 0;   -- (500) a direct /rpc call gets NULL: the payments sum is only for the booking triggers
$fn$;
REVOKE ALL ON FUNCTION public.booking_implied_payment_status(uuid, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.booking_implied_payment_status(uuid, numeric, boolean) TO authenticated;

-- 2 -------------------------------------------------------------------------------------------------------------------------------------------
-- Body = migration 497, except the id rule (2b) and the payment_status rule (2a).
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

  IF NEW.id IS DISTINCT FROM OLD.id   -- 2b: an id never changes (and every lookup below reads the stored row's own id)
     OR NEW.booking_number IS DISTINCT FROM OLD.booking_number OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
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

  -- 2a: the cancel of a paid / part-paid booking implies 'refunded' (the refund trigger, which ran before this one, wrote the refund row)
  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
     AND NEW.payment_status IS DISTINCT FROM public.booking_implied_payment_status(OLD.id, NEW.final_amount,
           NEW.status::text = 'Cancelled' AND OLD.status::text <> 'Cancelled' AND OLD.payment_status IN ('paid', 'partial')) THEN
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

INSERT INTO public.schema_migrations (version, name) VALUES ('502', 'cancel-paid-guard') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
