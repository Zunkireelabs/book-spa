-- Migration 510: a completed-but-UNPAID booking can be re-priced at checkout (the pencil on a service row).
-- Before: enforce_booking_immutability froze base_amount the moment a booking was Completed, so "Save price" failed with
--   "BOOKING_IMMUTABLE: Completed bookings cannot be modified." (setBookingPrice, src/services/api.js). Discounts were already open until paid (migration 026).
-- Now: base_amount may change on a Completed booking until payment_status = 'paid'. Status, staff and everything on a paid or closed-day booking stay frozen.
-- Body = migration 449's, with that one condition changed. Idempotent. Rollback: re-run migration 449's section 1.
-- Number 510: claim it in the Plane ticket after checking stage and open PRs (509 = product-line discount, not yet merged).

BEGIN;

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
    -- Status and staff are always immutable once completed; the base price too once it is paid
    IF (
      NEW.status IS DISTINCT FROM OLD.status
      OR (NEW.base_amount IS DISTINCT FROM OLD.base_amount AND OLD.payment_status = 'paid') -- migration 510: re-pricing stays open until it is paid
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

INSERT INTO public.schema_migrations (version, name)
VALUES ('510', 'reprice-completed-unpaid') ON CONFLICT (version) DO NOTHING;

COMMIT;
