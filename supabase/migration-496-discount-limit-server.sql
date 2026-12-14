-- Migration 496 (ZNLY-622): the role discount limit is enforced by the database, not only by the browser.
-- Before: applyDiscount / approveDiscount write `bookings` directly and only JS checked the limit, so a staff login could PATCH a 99% "approved" discount.
-- Now: a trigger on bookings checks every write made by a client login (the API roles authenticated / anon).
--   * Who is checked: only writes whose current_user is `authenticated` or `anon` (a plain REST/client write). The trusted SECURITY DEFINER functions
--     (edit_checkout_line, apply_member_discount, visit_apply_discount, visit_update, reschedule_booking ...) run as their owner, and service_role / migrations
--     run as their own role: none of them is checked here (each definer function keeps its own role check). No column the caller can write grants an exemption.
--   * The check: discount_amount / base_amount > the caller's limit (_visit_discount_limit; a pending request is held to _visit_discount_ceiling). Runs on
--     INSERT and on UPDATE OF discount_amount, discount_status, discount_approved_by, base_amount, so lowering the price to raise the % is caught too.
--   * Old rows: a write that does not raise the % and does not change the status (pct_new <= pct_old) passes, so an old over-limit row never blocks anything;
--     the trigger does not even fire on a status change of the booking, a payment, a reschedule.
--   * Error: "DISCOUNT_LIMIT_EXCEEDED: Discount cannot exceed N%." (the code api.js already maps; plain text, no SQL).
-- The numbers stay in public._visit_discount_limit / _visit_discount_ceiling (migration 430) = the one DB truth; src/services/discountLimits.js mirrors it and a
-- vitest compares the two (the latest migration that defines them). Changing the temporary 50%: one new migration for those two functions + one JS line.
-- Idempotent. Rollback: DROP TRIGGER trg_zz_bookings_discount_limit ON public.bookings; DROP FUNCTION public.enforce_booking_discount_limit();

BEGIN;
SET LOCAL lock_timeout = '5s';

-- The trigger runs as the caller (it must see who the caller is), so the caller needs to read these two constants; they return numbers only.
GRANT EXECUTE ON FUNCTION public._visit_discount_limit(user_role), public._visit_discount_ceiling(user_role) TO authenticated, anon;

CREATE OR REPLACE FUNCTION public.enforce_booking_discount_limit()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $fn$
DECLARE
  v_role public.user_role;
  v_pct  numeric;
  v_cap  numeric;
BEGIN
  -- Trusted writers (definer functions, service_role, migrations) are not the client API: skip. SECURITY INVOKER on purpose: current_user is the caller's role.
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF NEW.discount_amount IS NULL OR NEW.discount_amount <= 0 OR NEW.base_amount IS NULL OR NEW.base_amount <= 0 THEN RETURN NEW; END IF;

  v_pct := NEW.discount_amount / NEW.base_amount;
  -- An old row that this write does not make worse is left alone.
  IF TG_OP = 'UPDATE' AND OLD.base_amount > 0
     AND NEW.discount_status IS NOT DISTINCT FROM OLD.discount_status
     AND v_pct <= OLD.discount_amount / OLD.base_amount + 1e-9 THEN RETURN NEW;
  END IF;

  v_role := public.get_user_role();
  v_cap := CASE WHEN NEW.discount_status = 'pending' THEN public._visit_discount_ceiling(v_role) ELSE public._visit_discount_limit(v_role) END;
  IF v_pct > v_cap + 1e-9 THEN
    RAISE EXCEPTION '%', 'DISCOUNT_LIMIT_EXCEEDED: Discount cannot exceed ' || round(v_cap * 100)::int || '%.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_zz_bookings_discount_limit ON public.bookings;
CREATE TRIGGER trg_zz_bookings_discount_limit
  BEFORE INSERT OR UPDATE OF discount_amount, discount_status, discount_approved_by, base_amount ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_discount_limit();

INSERT INTO public.schema_migrations (version, name) VALUES ('496', 'discount-limit-server') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
