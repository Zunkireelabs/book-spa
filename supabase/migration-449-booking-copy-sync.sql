-- Migration 449 (ZNLY-472): bookings follow the source record's name and contact details while unfinished.
--
-- A booking stores copies: customer_name/phone/email, service/therapist/room name snapshots. Renaming a customer, service, therapist or room
-- never reached them, so the calendar and booking card showed the old name. Rule (owner-approved, every tenant and industry):
--   * Pending / Confirmed / In-Progress bookings follow the current source record. Completed / Cancelled / No Show keep what they had (bills).
--   * Only names and contact details follow. service_price_snapshot, duration and category are never touched.
--   * Bookings with no customer_id (walk-ins) are never touched.
-- Pieces:
--   1. enforce_booking_immutability: new 'app.copy_sync' hatch (transaction-local, set only by the sync functions below). It lets an UPDATE through,
--      even on a closed day, ONLY when nothing but the six copy columns (+ updated_at) differs. Rest of the function is the live body, unchanged.
--   2. fn_insert_audit_log: skips its full-row write for bookings while the flag is on. Trail instead: customers are already audited by
--      log_customer_changes (297); services/therapists/rooms get ONE 'BOOKING_COPIES_SYNCED' audit row per rename (old/new name + count), not one per booking.
--   2b. enforce_therapist_for_active_bookings: same flag, early return (see below).
--   3. AFTER UPDATE triggers on customers(full_name, phone, email), services(name), therapists(name), rooms(name).
--   4. trg_booking_customer_copy: a customer_id change (merge, linking a walk-in, admin correction) refreshes the customer copy on an unfinished booking.
--      populate_booking_snapshots (002) is left exactly as it is (it still re-copies service price/duration on a service/therapist/room change).
-- due_holder_name is deliberately not synced: it keeps the name at the moment it was set.
-- Reversible: drop the triggers/functions below and restore the previous bodies of the two functions in 1 and 2 (migrations 392 / the 002-era audit fn).

BEGIN;

-- 1.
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

-- 2.
CREATE OR REPLACE FUNCTION public.fn_insert_audit_log()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_branch_id uuid;
BEGIN
  -- ZNLY-472: a name/contact copy refresh (one UPDATE per affected booking) is audited once per source change instead; see migration 449.
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'bookings' AND current_setting('app.copy_sync', true) = 'on' THEN
    RETURN NEW;
  END IF;

  -- Extract branch_id from record (works for any table with that column)
  v_branch_id := (to_jsonb(NEW) ->> 'branch_id')::uuid;

  -- For payments, derive branch_id from parent booking
  IF v_branch_id IS NULL AND TG_TABLE_NAME = 'payments' THEN
    SELECT b.branch_id INTO v_branch_id
    FROM bookings b
    WHERE b.id = NEW.booking_id;
  END IF;

  INSERT INTO audit_logs (
    branch_id,
    table_name,
    record_id,
    action_type,
    old_data,
    new_data,
    changed_by,
    changed_at
  ) VALUES (
    v_branch_id,
    TG_TABLE_NAME,
    NEW.id,
    TG_OP,
    CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE NULL END,
    to_jsonb(NEW),
    auth.uid(),
    now()
  );

  RETURN NEW;
END;
$function$;

-- 2b. enforce_therapist_for_active_bookings (live body, migration 168) + one early return: a name/contact refresh must never fail on an old
--     In-Progress booking that has no therapist. Safe: the immutability hatch above already proved only copy columns changed.
CREATE OR REPLACE FUNCTION public.enforce_therapist_for_active_bookings()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF current_setting('app.copy_sync', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF NEW.status IN ('In-Progress', 'Completed')
     AND NEW.therapist_id IS NULL
     AND COALESCE((SELECT r.requires_therapist FROM rooms r WHERE r.id = NEW.room_id), true) THEN
    RAISE EXCEPTION
      'THERAPIST_REQUIRED: Bookings with status "%" must have a therapist assigned.',
      NEW.status
      USING ERRCODE = 'P0003';
  END IF;
  RETURN NEW;
END;
$function$;

-- 3. Source -> bookings. SECURITY DEFINER: the person renaming a room/therapist may not have UPDATE on every booking row.
CREATE OR REPLACE FUNCTION public.sync_booking_copies_from_customer()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM set_config('app.copy_sync', 'on', true);
  UPDATE public.bookings b
     SET customer_name  = COALESCE(NEW.full_name, b.customer_name),
         customer_phone = COALESCE(public.normalize_phone_e164(NEW.phone), b.customer_phone),
         customer_email = NEW.email
   WHERE b.customer_id = NEW.id
     AND b.status IN ('Pending', 'Confirmed', 'In-Progress')
     AND (b.customer_name  IS DISTINCT FROM COALESCE(NEW.full_name, b.customer_name)
       OR b.customer_phone IS DISTINCT FROM COALESCE(public.normalize_phone_e164(NEW.phone), b.customer_phone)
       OR b.customer_email IS DISTINCT FROM NEW.email);
  PERFORM set_config('app.copy_sync', 'off', true);
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.sync_booking_copies_from_service()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  PERFORM set_config('app.copy_sync', 'on', true);
  UPDATE public.bookings SET service_name_snapshot = NEW.name
   WHERE service_id = NEW.id AND status IN ('Pending', 'Confirmed', 'In-Progress') AND service_name_snapshot IS DISTINCT FROM NEW.name;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('app.copy_sync', 'off', true);
  IF n > 0 THEN
    INSERT INTO public.audit_logs (branch_id, table_name, record_id, action_type, old_data, new_data, changed_by)
    VALUES (NULL, 'services', NEW.id, 'BOOKING_COPIES_SYNCED', jsonb_build_object('name', OLD.name), jsonb_build_object('name', NEW.name, 'bookings_updated', n), auth.uid());
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.sync_booking_copies_from_therapist()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  PERFORM set_config('app.copy_sync', 'on', true);
  UPDATE public.bookings SET therapist_name_snapshot = NEW.name
   WHERE therapist_id = NEW.id AND status IN ('Pending', 'Confirmed', 'In-Progress') AND therapist_name_snapshot IS DISTINCT FROM NEW.name;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('app.copy_sync', 'off', true);
  IF n > 0 THEN
    INSERT INTO public.audit_logs (branch_id, table_name, record_id, action_type, old_data, new_data, changed_by)
    VALUES (NEW.branch_id, 'therapists', NEW.id, 'BOOKING_COPIES_SYNCED', jsonb_build_object('name', OLD.name), jsonb_build_object('name', NEW.name, 'bookings_updated', n), auth.uid());
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.sync_booking_copies_from_room()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  PERFORM set_config('app.copy_sync', 'on', true);
  UPDATE public.bookings SET room_name_snapshot = NEW.name
   WHERE room_id = NEW.id AND status IN ('Pending', 'Confirmed', 'In-Progress') AND room_name_snapshot IS DISTINCT FROM NEW.name;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('app.copy_sync', 'off', true);
  IF n > 0 THEN
    INSERT INTO public.audit_logs (branch_id, table_name, record_id, action_type, old_data, new_data, changed_by)
    VALUES (NEW.branch_id, 'rooms', NEW.id, 'BOOKING_COPIES_SYNCED', jsonb_build_object('name', OLD.name), jsonb_build_object('name', NEW.name, 'bookings_updated', n), auth.uid());
  END IF;
  RETURN NEW;
END $$;

-- 4. customer_id changed on a booking (merge, link a walk-in, admin correction): unfinished bookings take the new customer's copy.
CREATE OR REPLACE FUNCTION public.refresh_booking_customer_copy()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.customers%ROWTYPE;
BEGIN
  IF NEW.customer_id IS NOT NULL AND NEW.customer_id IS DISTINCT FROM OLD.customer_id
     AND NEW.status IN ('Pending', 'Confirmed', 'In-Progress') THEN
    SELECT * INTO c FROM public.customers WHERE id = NEW.customer_id;
    IF FOUND THEN
      NEW.customer_name  := COALESCE(c.full_name, NEW.customer_name);
      NEW.customer_phone := COALESCE(public.normalize_phone_e164(c.phone), NEW.customer_phone);
      NEW.customer_email := c.email;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sync_booking_copies ON public.customers;
CREATE TRIGGER trg_sync_booking_copies AFTER UPDATE OF full_name, phone, email ON public.customers
  FOR EACH ROW WHEN (OLD.full_name IS DISTINCT FROM NEW.full_name OR OLD.phone IS DISTINCT FROM NEW.phone OR OLD.email IS DISTINCT FROM NEW.email)
  EXECUTE FUNCTION public.sync_booking_copies_from_customer();
DROP TRIGGER IF EXISTS trg_sync_booking_copies ON public.services;
CREATE TRIGGER trg_sync_booking_copies AFTER UPDATE OF name ON public.services
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name) EXECUTE FUNCTION public.sync_booking_copies_from_service();
DROP TRIGGER IF EXISTS trg_sync_booking_copies ON public.therapists;
CREATE TRIGGER trg_sync_booking_copies AFTER UPDATE OF name ON public.therapists
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name) EXECUTE FUNCTION public.sync_booking_copies_from_therapist();
DROP TRIGGER IF EXISTS trg_sync_booking_copies ON public.rooms;
CREATE TRIGGER trg_sync_booking_copies AFTER UPDATE OF name ON public.rooms
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name) EXECUTE FUNCTION public.sync_booking_copies_from_room();
DROP TRIGGER IF EXISTS trg_booking_customer_copy ON public.bookings;
CREATE TRIGGER trg_booking_customer_copy BEFORE UPDATE OF customer_id ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.refresh_booking_customer_copy();

INSERT INTO public.schema_migrations (version, name)
VALUES ('449', 'booking-copy-sync') ON CONFLICT (version) DO NOTHING;

COMMIT;
