-- Migration 547: fitness studios, Part 1 PR 2 -- customers in classes, attendance, cancelling and a simple waitlist.
-- A person's spot is a normal booking with class_session_id set and no instructor or studio, so payments, refunds, bills and
-- day close work as they are. Replaced functions start from their newest definition and change only the class lines:
-- class_change, class_change_weekly, class_cancel, class_stop_weekly, get_class_sessions (546), enforce_no_future_status (403),
-- merge_customers, get_calendar_screen, get_dashboard_screen, _booking_is_unassigned, get_public_bill (436)
-- and the view bookings_safe (450).
-- g2-ok: get_public_bill keeps its settings from migration 436 (no plan_cache_mode); every new jsonb function here is plpgsql + force_custom_plan.
-- An "active" spot everywhere here = not Cancelled and not No Show.
-- Applied: stage <pending> / prod <pending>.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- columns and tables
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS class_session_id uuid REFERENCES public.class_sessions(id);
CREATE INDEX IF NOT EXISTS idx_bookings_class_session ON public.bookings (class_session_id) WHERE class_session_id IS NOT NULL;

-- Restricted logins read bookings through this view, so it needs the new column too. The definition of 450 + class_session_id as the last column;
-- CREATE OR REPLACE keeps its owner, options and grants (498: read-only).
CREATE OR REPLACE VIEW public.bookings_safe AS
SELECT id,
    booking_number,
    branch_id,
    room_id,
    service_id,
    therapist_id,
        CASE
            WHEN (SELECT public.caller_hides_details()) THEN public.mask_person_name(customer_name)
            ELSE customer_name
        END AS customer_name,
        CASE
            WHEN (SELECT public.caller_hides_details()) THEN NULL::text
            ELSE customer_email
        END AS customer_email,
        CASE
            WHEN (SELECT public.caller_hides_details()) THEN public.mask_phone_digits(customer_phone)
            ELSE customer_phone
        END AS customer_phone,
    customer_gender,
    date,
    start_time,
    end_time,
    start_datetime,
    end_datetime,
    status,
    special_requests,
    referred_by,
    payment_status,
        CASE
            WHEN (SELECT public.caller_hides_prices()) THEN NULL::numeric
            ELSE base_amount
        END AS base_amount,
        CASE
            WHEN (SELECT public.caller_hides_prices()) THEN NULL::numeric
            ELSE discount_amount
        END AS discount_amount,
        CASE
            WHEN (SELECT public.caller_hides_prices()) THEN NULL::numeric
            ELSE final_amount
        END AS final_amount,
    discount_status,
    discount_approved_by,
    discount_requested_by,
    discount_requested_to,
    discount_reason,
    service_name_snapshot,
    service_duration_snapshot,
        CASE
            WHEN (SELECT public.caller_hides_prices()) THEN NULL::numeric
            ELSE service_price_snapshot
        END AS service_price_snapshot,
    therapist_name_snapshot,
    room_name_snapshot,
    is_locked,
    booking_group_id,
    created_by,
    created_at,
    updated_at,
    customer_id,
    client_request_id,
    due_holder_name,
    referral_commission_type,
        CASE
            WHEN (SELECT public.caller_hides_prices()) THEN NULL::numeric
            ELSE referral_commission_value
        END AS referral_commission_value,
    customer_account_id,
    referral_source,
    referral_source_detail,
    cancellation_reason,
        CASE
            WHEN (SELECT public.caller_hides_details()) THEN public.mask_person_name(companion_name)
            ELSE companion_name
        END AS companion_name,
        CASE
            WHEN (SELECT public.caller_hides_details()) THEN public.mask_phone_digits(companion_phone)
            ELSE companion_phone
        END AS companion_phone,
    service_category_snapshot,
    gender_preference,
    acknowledged_at,
    acknowledged_by,
        CASE
            WHEN (SELECT public.caller_hides_prices()) THEN NULL::text
            ELSE member_discount
        END AS member_discount,
    availability_override_reason,
    is_walk_in,
        CASE
            WHEN (SELECT public.caller_hides_details()) THEN public.mask_person_name(walk_in_label)
            ELSE walk_in_label
        END AS walk_in_label,
    visit_id,
    class_session_id
   FROM public.bookings b
  WHERE b.branch_id IN (SELECT br.id FROM public.branches br WHERE br.org_id = (SELECT public.get_user_org_id()))
    AND (
      b.branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])
      OR b.branch_id = (SELECT public.get_user_branch_id())
      OR (SELECT public.get_user_role()) IN ('admin'::user_role, 'admin_viewer'::user_role)
    )
    AND (NOT (SELECT public.is_own_bookings_only()) OR b.id IN (SELECT id FROM private.own_bookings_v));

ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS class_cancel_hours integer NOT NULL DEFAULT 12;
ALTER TABLE public.organizations DROP CONSTRAINT IF EXISTS organizations_class_cancel_hours_check;
ALTER TABLE public.organizations ADD CONSTRAINT organizations_class_cancel_hours_check CHECK (class_cancel_hours BETWEEN 0 AND 168);
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS class_drop_ins boolean NOT NULL DEFAULT true;

-- No unique index on (class, customer): merging two customers could break one, so duplicates are refused under the class lock.
CREATE TABLE IF NOT EXISTS public.class_waitlist (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  branch_id         uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  class_session_id  uuid NOT NULL REFERENCES public.class_sessions(id) ON DELETE CASCADE,
  customer_id       uuid NOT NULL REFERENCES public.customers(id),
  status            text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'booked', 'removed')),
  client_request_id uuid,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  closed_at         timestamptz
);
CREATE INDEX IF NOT EXISTS idx_class_waitlist_session ON public.class_waitlist (class_session_id) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS idx_class_waitlist_customer ON public.class_waitlist (customer_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_class_waitlist_request ON public.class_waitlist (client_request_id) WHERE client_request_id IS NOT NULL;
ALTER TABLE public.class_waitlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.class_waitlist FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.class_waitlist FROM authenticated;
GRANT SELECT ON public.class_waitlist TO authenticated;
CREATE OR REPLACE TRIGGER "_00_view_only" BEFORE INSERT OR UPDATE OR DELETE ON public.class_waitlist FOR EACH ROW EXECUTE FUNCTION public.refuse_view_only();
DROP POLICY IF EXISTS "Staff read branch class waitlist" ON public.class_waitlist;
CREATE POLICY "Staff read branch class waitlist" ON public.class_waitlist FOR SELECT TO authenticated USING (
  (SELECT public.get_user_role()) IN ('staff', 'manager', 'admin', 'admin_viewer')
  AND (branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])
       OR ((SELECT public.get_user_role()) IN ('admin', 'admin_viewer') AND org_id = (SELECT public.get_user_org_id())))
  AND (NOT (SELECT public.is_own_bookings_only())
       OR EXISTS (SELECT 1 FROM public.class_sessions c WHERE c.id = class_session_id AND c.therapist_id = (SELECT public.current_therapist_id()))));

-- ---------------------------------------------------------------- settings
CREATE OR REPLACE FUNCTION public.class_settings_save(p_cancel_hours integer DEFAULT NULL, p_drop_ins boolean DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  IF public.get_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'NOT_ALLOWED: Only an admin can change class settings.' USING ERRCODE = 'PT403';
  END IF;
  IF p_cancel_hours NOT BETWEEN 0 AND 168 THEN RAISE EXCEPTION 'HOURS_INVALID: Enter 0 to 168 hours.'; END IF;
  UPDATE public.organizations SET class_cancel_hours = COALESCE(p_cancel_hours, class_cancel_hours),
         class_drop_ins = COALESCE(p_drop_ins, class_drop_ins)
   WHERE id = public.get_user_org_id();
END $f$;
REVOKE ALL ON FUNCTION public.class_settings_save(integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_settings_save(integer, boolean) TO authenticated;

-- ---------------------------------------------------------------- the guard on bookings
-- Class spots change only through the class functions below, which raise the transaction-local flag app.class_write around
-- their own writes. Payments, customer, discount and day-lock changes pass. SECURITY DEFINER: anon cannot read every service.
CREATE OR REPLACE FUNCTION public.guard_class_spot()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(current_setting('app.class_write', true), '') <> 'on'
       AND (NEW.class_session_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.services WHERE id = NEW.service_id AND is_class)) THEN
      RAISE EXCEPTION 'CLASS_SPOT: Open the class in the calendar to add someone to it.';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.class_session_id IS NULL AND (TG_OP = 'DELETE' OR (NEW.class_session_id IS NULL AND NEW.service_id IS NOT DISTINCT FROM OLD.service_id)) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;                                                   -- an ordinary booking: nothing to check
  END IF;
  IF current_setting('app.class_write', true) = 'on'
     OR (current_setting('app.admin_correction', true) = 'on' AND public.get_user_role() IS NOT DISTINCT FROM 'admin'::user_role) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CLASS_SPOT: Open the class in the calendar to change this booking.';
  END IF;
  IF OLD.class_session_id IS NULL AND NEW.class_session_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.services WHERE id = NEW.service_id AND is_class) THEN
    RETURN NEW;                                                   -- an ordinary booking changing to another ordinary service
  END IF;
  IF NEW.class_session_id IS DISTINCT FROM OLD.class_session_id OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.date IS DISTINCT FROM OLD.date OR NEW.start_time IS DISTINCT FROM OLD.start_time OR NEW.end_time IS DISTINCT FROM OLD.end_time
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id OR NEW.service_id IS DISTINCT FROM OLD.service_id
     OR NEW.therapist_id IS DISTINCT FROM OLD.therapist_id OR NEW.room_id IS DISTINCT FROM OLD.room_id THEN
    RAISE EXCEPTION 'CLASS_SPOT: Open the class in the calendar to change this booking.';
  END IF;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.guard_class_spot() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER trg_zzz_class_spot_guard BEFORE INSERT OR UPDATE OR DELETE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.guard_class_spot();

-- A kept late cancellation is stored as No Show the evening before a morning class; nothing else may be No Show early.
CREATE OR REPLACE FUNCTION public.enforce_no_future_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
  v_verb  text;
BEGIN
  IF NEW.status NOT IN ('In-Progress', 'Completed', 'No Show') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;
  IF NEW.date <= v_today THEN
    RETURN NEW;
  END IF;
  IF NEW.status = 'No Show' AND NEW.class_session_id IS NOT NULL AND NEW.cancellation_reason = 'Late cancellation'
     AND current_setting('app.class_write', true) = 'on' THEN
    RETURN NEW;
  END IF;
  v_verb := CASE NEW.status WHEN 'In-Progress' THEN 'start it now' WHEN 'Completed' THEN 'complete it now' ELSE 'mark it as no-show' END;
  RAISE EXCEPTION 'FUTURE_BOOKING: This booking is for %. Move it to today to %.', to_char(NEW.date, 'FMDy FMDD FMMon'), v_verb
    USING ERRCODE = 'P0275', HINT = 'FUTURE_BOOKING_STATUS';
END;
$function$;

-- ---------------------------------------------------------------- helpers
-- Who may put people in a class, cancel, tick and close: active staff of the location, not a "can only look" login; an own-only
-- login just the classes it teaches.
CREATE OR REPLACE FUNCTION public._class_staff_ok(p_branch uuid, p_therapist uuid)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.users u JOIN public.branches br ON br.id = p_branch AND br.org_id = u.org_id
     WHERE u.id = auth.uid() AND u.is_active AND u.role IN ('staff', 'manager', 'admin')
       AND (u.role <> 'staff' OR COALESCE(u.calendar_visibility, 'all') NOT IN ('own_view', 'all_view'))
       AND (u.role = 'admin' OR p_branch = ANY (public.get_user_branch_ids())))
    AND (NOT public.is_own_bookings_only() OR COALESCE(p_therapist = public.current_therapist_id(), false));
END $f$;
REVOKE ALL ON FUNCTION public._class_staff_ok(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The read policy of class_sessions, for the functions that read as definer.
CREATE OR REPLACE FUNCTION public._class_can_read(p_branch uuid, p_therapist uuid)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE v_role text := COALESCE(public.get_user_role()::text, '');
BEGIN
  RETURN v_role IN ('staff', 'manager', 'admin', 'admin_viewer')
    AND (p_branch = ANY (public.get_user_branch_ids())
         OR (v_role IN ('admin', 'admin_viewer')
             AND EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch AND org_id = public.get_user_org_id())))
    AND (NOT public.is_own_bookings_only() OR COALESCE(p_therapist = public.current_therapist_id(), false));
END $f$;
REVOKE ALL ON FUNCTION public._class_can_read(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Permission, day locks, then the class row, in the one lock order every class function uses. p_other: a second day it will write.
CREATE OR REPLACE FUNCTION public._class_take(p_session uuid, p_manage boolean, p_other date DEFAULT NULL)
RETURNS public.class_sessions
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE c public.class_sessions%ROWTYPE; v_date date;
BEGIN
  SELECT * INTO c FROM public.class_sessions WHERE id = p_session;
  IF NOT FOUND OR (CASE WHEN p_manage THEN public._can_manage_branch(c.branch_id) ELSE public._class_staff_ok(c.branch_id, c.therapist_id) END) IS NOT TRUE THEN
    RAISE EXCEPTION '%', CASE WHEN p_manage THEN 'NOT_ALLOWED: Only a manager or admin of this location can change this class.'
                              ELSE 'NOT_ALLOWED: You cannot change this class.' END USING ERRCODE = 'PT403';
  END IF;
  v_date := c.date;
  PERFORM public._class_lock(c.branch_id, ARRAY[c.date, p_other]);
  SELECT * INTO c FROM public.class_sessions WHERE id = p_session FOR UPDATE;
  IF c.date IS DISTINCT FROM v_date THEN RAISE EXCEPTION 'CLASS_MOVED: This class was just moved. Try again.'; END IF;
  RETURN c;
END $f$;
REVOKE ALL ON FUNCTION public._class_take(uuid, boolean, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._class_day_closed(p_branch uuid, p_date date)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  RETURN EXISTS (SELECT 1 FROM public.daily_reports WHERE branch_id = p_branch AND report_date = p_date AND is_locked);
END $f$;
REVOKE ALL ON FUNCTION public._class_day_closed(uuid, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._class_booked(p_session uuid)
RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  RETURN (SELECT count(*) FROM public.bookings WHERE class_session_id = p_session AND status NOT IN ('Cancelled', 'No Show'));
END $f$;
REVOKE ALL ON FUNCTION public._class_booked(uuid) FROM PUBLIC, anon, authenticated;

-- Everyone booked or waiting in these classes, for staff to call. Masked like bookings_safe.
CREATE OR REPLACE FUNCTION public._class_people(p_sessions uuid[])
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE v_hide boolean := public.caller_hides_details();
BEGIN
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'name', CASE WHEN v_hide THEN public.mask_person_name(x.name) ELSE x.name END,
      'phone', CASE WHEN v_hide THEN public.mask_phone_digits(x.phone) ELSE x.phone END,
      'email', CASE WHEN v_hide THEN NULL ELSE x.email END,
      'date', x.date, 'start_time', x.start_time, 'waiting', x.waiting) ORDER BY x.date, x.start_time, x.waiting, x.at)
    FROM (
      SELECT b.customer_name AS name, b.customer_phone AS phone, b.customer_email AS email, c.date, c.start_time, false AS waiting, b.created_at AS at
        FROM public.bookings b JOIN public.class_sessions c ON c.id = b.class_session_id
       WHERE c.id = ANY (p_sessions) AND b.status NOT IN ('Cancelled', 'No Show')
      UNION ALL
      SELECT cu.full_name, cu.phone, cu.email, c.date, c.start_time, true, w.created_at
        FROM public.class_waitlist w JOIN public.class_sessions c ON c.id = w.class_session_id JOIN public.customers cu ON cu.id = w.customer_id
       WHERE c.id = ANY (p_sessions) AND w.status = 'waiting') x), '[]'::jsonb);
END $f$;
REVOKE ALL ON FUNCTION public._class_people(uuid[]) FROM PUBLIC, anon, authenticated;

-- Cancels these classes with everyone in them (the refund trigger pays paid people back) and empties their waitlists.
-- Returns who to call. The caller holds the day locks and the class rows.
CREATE OR REPLACE FUNCTION public._class_end(p_sessions uuid[], p_reason text, p_spot_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE v_people jsonb := public._class_people(p_sessions);
BEGIN
  PERFORM set_config('app.class_write', 'on', true);
  UPDATE public.bookings SET status = 'Cancelled', cancellation_reason = p_spot_reason
   WHERE class_session_id = ANY (p_sessions) AND status NOT IN ('Cancelled', 'No Show');
  PERFORM set_config('app.class_write', 'off', true);
  UPDATE public.class_waitlist SET status = 'removed', closed_at = now() WHERE class_session_id = ANY (p_sessions) AND status = 'waiting';
  UPDATE public.class_sessions SET status = 'cancelled', cancel_reason = p_reason WHERE id = ANY (p_sessions) AND status = 'open';
  RETURN v_people;
END $f$;
REVOKE ALL ON FUNCTION public._class_end(uuid[], text, text) FROM PUBLIC, anon, authenticated;

-- Active spots follow their class to its new day and time (end time and timestamps come from the booking triggers).
CREATE OR REPLACE FUNCTION public._class_move_spots(p_session uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  PERFORM set_config('app.class_write', 'on', true);
  UPDATE public.bookings b SET date = c.date, start_time = c.start_time
    FROM public.class_sessions c
   WHERE c.id = p_session AND b.class_session_id = c.id AND b.status NOT IN ('Cancelled', 'No Show');
  PERFORM set_config('app.class_write', 'off', true);
END $f$;
REVOKE ALL ON FUNCTION public._class_move_spots(uuid) FROM PUBLIC, anon, authenticated;

-- The picked customer, or an existing one with this phone or email, or a new one. Gender fills a blank and never overwrites.
CREATE OR REPLACE FUNCTION public._class_customer(c public.class_sessions, p_customer uuid, p_name text, p_phone text, p_email text, p_gender text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE v_id uuid; v_gender text := lower(NULLIF(btrim(COALESCE(p_gender, '')), ''));
BEGIN
  IF v_gender NOT IN ('male', 'female') THEN RAISE EXCEPTION 'GENDER_INVALID: Pick male or female.'; END IF;
  IF p_customer IS NOT NULL THEN
    SELECT id INTO v_id FROM public.customers WHERE id = p_customer AND org_id = c.org_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'CUSTOMER_NOT_FOUND: That customer is not part of this business.'; END IF;
  ELSE
    IF btrim(COALESCE(p_name, '')) = '' THEN RAISE EXCEPTION 'CUSTOMER_REQUIRED: Pick a customer or enter a name.'; END IF;
    v_id := public.create_customer_for_booking(c.org_id, c.branch_id, p_name, p_phone, p_email, v_gender);
    IF v_id IS NULL THEN RAISE EXCEPTION 'PHONE_REQUIRED: Enter the customer''s phone number.'; END IF;
  END IF;
  IF v_gender IS NOT NULL THEN
    UPDATE public.customers SET gender = v_gender WHERE id = v_id AND NULLIF(btrim(gender), '') IS NULL;
  END IF;
  RETURN v_id;
END $f$;
REVOKE ALL ON FUNCTION public._class_customer(public.class_sessions, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;

-- The one place a spot is made (class_book and class_wait_book), so every rule holds for both. p_customer NULL = a walk-in.
CREATE OR REPLACE FUNCTION public._class_add_spot(c public.class_sessions, p_customer uuid, p_walk_in_name text, p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  cu public.customers%ROWTYPE;
  v_label text := left(NULLIF(btrim(COALESCE(p_walk_in_name, '')), ''), 60);
  v_name text;
  v_price numeric;
  v_drop_ins boolean;
  v_need_phone boolean;
  v_id uuid;
  v_number text;
BEGIN
  IF c.status <> 'open' THEN RAISE EXCEPTION 'CLASS_NOT_OPEN: This class is closed, so no one can be added.'; END IF;
  IF public._class_day_closed(c.branch_id, c.date) THEN RAISE EXCEPTION 'DAY_LOCKED: This day has been closed, so no one can be added.'; END IF;
  SELECT class_drop_ins, require_customer_phone INTO v_drop_ins, v_need_phone FROM public.organizations WHERE id = c.org_id;
  IF NOT v_drop_ins THEN RAISE EXCEPTION 'DROP_INS_OFF: This studio does not sell drop-ins.'; END IF;
  IF p_customer IS NOT NULL THEN
    SELECT * INTO cu FROM public.customers WHERE id = p_customer;
    IF COALESCE(v_need_phone, true) AND NULLIF(btrim(COALESCE(cu.phone, '')), '') IS NULL THEN
      RAISE EXCEPTION 'PHONE_REQUIRED: Add a phone number to this customer first.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.bookings WHERE class_session_id = c.id AND customer_id = p_customer AND status NOT IN ('Cancelled', 'No Show')) THEN
      RAISE EXCEPTION 'ALREADY_IN_CLASS: This customer is already booked in this class.';
    END IF;
  END IF;
  IF public._class_booked(c.id) >= c.spots THEN RAISE EXCEPTION 'CLASS_FULL: This class is full.'; END IF;

  SELECT price_npr INTO v_price FROM public.services WHERE id = c.service_id;
  v_name := CASE WHEN p_customer IS NOT NULL THEN cu.full_name ELSE 'Walk-in' || COALESCE(' · ' || v_label, '') END;
  PERFORM set_config('app.class_write', 'on', true);
  INSERT INTO public.bookings (branch_id, service_id, class_session_id, customer_id, customer_name, customer_phone, customer_email, customer_gender,
                               is_walk_in, walk_in_label, date, start_time, status, base_amount, discount_amount, created_by, client_request_id)
  VALUES (c.branch_id, c.service_id, c.id, p_customer, v_name, cu.phone, cu.email, cu.gender,
          p_customer IS NULL, CASE WHEN p_customer IS NULL THEN v_label END, c.date, c.start_time, 'Confirmed', v_price, 0, auth.uid(), p_request_id)
  RETURNING id, booking_number INTO v_id, v_number;
  PERFORM set_config('app.class_write', 'off', true);

  UPDATE public.class_waitlist SET status = 'booked', closed_at = now()
   WHERE class_session_id = c.id AND customer_id = p_customer AND status = 'waiting';
  RETURN jsonb_build_object('booking_id', v_id, 'booking_number', v_number, 'customer_id', p_customer);
END $f$;
REVOKE ALL ON FUNCTION public._class_add_spot(public.class_sessions, uuid, text, uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- booking and cancelling a spot
CREATE OR REPLACE FUNCTION public.class_book(
  p_session uuid, p_customer uuid DEFAULT NULL, p_name text DEFAULT NULL, p_phone text DEFAULT NULL, p_email text DEFAULT NULL,
  p_gender text DEFAULT NULL, p_walk_in boolean DEFAULT false, p_request_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE c public.class_sessions; b public.bookings%ROWTYPE;
BEGIN
  c := public._class_take(p_session, false);
  IF p_request_id IS NOT NULL THEN
    SELECT * INTO b FROM public.bookings WHERE client_request_id = p_request_id;
    IF FOUND THEN
      IF b.class_session_id IS DISTINCT FROM c.id OR (p_customer IS NOT NULL AND b.customer_id IS DISTINCT FROM p_customer) THEN
        RAISE EXCEPTION 'REQUEST_ID_USED: This was already used for another booking. Try again.';
      END IF;
      RETURN jsonb_build_object('booking_id', b.id, 'booking_number', b.booking_number, 'customer_id', b.customer_id);
    END IF;
  END IF;
  RETURN public._class_add_spot(c,
    CASE WHEN COALESCE(p_walk_in, false) THEN NULL ELSE public._class_customer(c, p_customer, p_name, p_phone, p_email, p_gender) END,
    p_name, p_request_id);
END $f$;
REVOKE ALL ON FUNCTION public.class_book(uuid, uuid, text, text, text, text, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_book(uuid, uuid, text, text, text, text, boolean, uuid) TO authenticated;

-- Late = less than the studio's hours before the start; someone booked before the class was moved cancels free up to the start.
-- Late and paid: staff choose. Kept money stays on a No Show row, which is how every kept payment is already counted as income.
CREATE OR REPLACE FUNCTION public.class_cancel_spot(p_booking uuid, p_reason text DEFAULT NULL, p_keep_payment boolean DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  c public.class_sessions;
  b public.bookings%ROWTYPE;
  v_session uuid;
  v_hours int;
  v_late boolean;
  v_paid boolean;
  v_keep boolean;
BEGIN
  SELECT class_session_id INTO v_session FROM public.bookings WHERE id = p_booking;
  c := public._class_take(v_session, false);
  SELECT * INTO b FROM public.bookings WHERE id = p_booking FOR UPDATE;
  IF c.status <> 'open' OR b.status IN ('Cancelled', 'No Show') THEN
    RAISE EXCEPTION 'SPOT_NOT_ACTIVE: This booking can no longer be cancelled.';
  END IF;
  SELECT class_cancel_hours INTO v_hours FROM public.organizations WHERE id = c.org_id;
  v_late := c.start_datetime - now() < make_interval(hours => v_hours)
            AND NOT (c.moved_at IS NOT NULL AND b.created_at < c.moved_at AND now() < c.start_datetime);
  v_paid := b.payment_status IN ('paid', 'partial');
  IF v_late AND v_paid AND p_keep_payment IS NULL THEN
    RAISE EXCEPTION 'CHOOSE_REFUND: This is a late cancellation and money was taken. Refund it or keep it?';
  END IF;
  v_keep := COALESCE(p_keep_payment, false);
  IF v_keep AND NOT (v_late AND v_paid) THEN
    RAISE EXCEPTION 'KEEP_NOT_ALLOWED: A payment can only be kept for a late cancellation that was paid.';
  END IF;

  PERFORM set_config('app.class_write', 'on', true);
  UPDATE public.bookings SET status = CASE WHEN v_keep THEN 'No Show' ELSE 'Cancelled' END::booking_status,
         cancellation_reason = CASE WHEN v_late THEN 'Late cancellation' ELSE COALESCE(NULLIF(btrim(p_reason), ''), 'Cancelled by customer') END
   WHERE id = b.id;
  PERFORM set_config('app.class_write', 'off', true);
  RETURN jsonb_build_object('success', true, 'late', v_late, 'kept', v_keep, 'refunded', v_paid AND NOT v_keep,
    'waiting', (SELECT count(*) FROM public.class_waitlist WHERE class_session_id = c.id AND status = 'waiting'));
END $f$;
REVOKE ALL ON FUNCTION public.class_cancel_spot(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_cancel_spot(uuid, text, boolean) TO authenticated;

-- Attendance: ticked people came, everyone else is a no-show. All or nothing.
CREATE OR REPLACE FUNCTION public.class_close(p_session uuid, p_came uuid[])
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE c public.class_sessions; v_came uuid[] := COALESCE(p_came, '{}'); v_n int; v_missed int;
BEGIN
  c := public._class_take(p_session, false);
  IF c.status <> 'open' THEN RAISE EXCEPTION 'CLASS_NOT_OPEN: This class is already closed.'; END IF;
  IF c.start_datetime > now() THEN RAISE EXCEPTION 'CLASS_NOT_STARTED: A class can be closed once it has started.'; END IF;
  PERFORM 1 FROM public.bookings WHERE class_session_id = c.id ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM unnest(v_came) x WHERE NOT EXISTS (
       SELECT 1 FROM public.bookings b WHERE b.id = x AND b.class_session_id = c.id AND b.status NOT IN ('Cancelled', 'No Show'))) THEN
    RAISE EXCEPTION 'SPOT_NOT_IN_CLASS: The list of people changed. Check it and close the class again.';
  END IF;
  PERFORM set_config('app.class_write', 'on', true);
  UPDATE public.bookings SET status = 'Completed' WHERE class_session_id = c.id AND id = ANY (v_came);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  UPDATE public.bookings SET status = 'No Show' WHERE class_session_id = c.id AND status NOT IN ('Cancelled', 'No Show', 'Completed');
  GET DIAGNOSTICS v_missed = ROW_COUNT;
  PERFORM set_config('app.class_write', 'off', true);
  UPDATE public.class_waitlist SET status = 'removed', closed_at = now() WHERE class_session_id = c.id AND status = 'waiting';
  UPDATE public.class_sessions SET status = 'closed', closed_at = now(), closed_by = auth.uid() WHERE id = c.id;
  RETURN jsonb_build_object('success', true, 'came', v_n, 'no_show', v_missed);
END $f$;
REVOKE ALL ON FUNCTION public.class_close(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_close(uuid, uuid[]) TO authenticated;

-- ---------------------------------------------------------------- waitlist
CREATE OR REPLACE FUNCTION public.class_wait_add(
  p_session uuid, p_customer uuid DEFAULT NULL, p_name text DEFAULT NULL, p_phone text DEFAULT NULL, p_email text DEFAULT NULL,
  p_gender text DEFAULT NULL, p_request_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE c public.class_sessions; w public.class_waitlist%ROWTYPE; v_customer uuid;
BEGIN
  c := public._class_take(p_session, false);
  IF p_request_id IS NOT NULL THEN
    SELECT * INTO w FROM public.class_waitlist WHERE client_request_id = p_request_id;
    IF FOUND THEN
      IF w.class_session_id IS DISTINCT FROM c.id OR (p_customer IS NOT NULL AND w.customer_id IS DISTINCT FROM p_customer) THEN
        RAISE EXCEPTION 'REQUEST_ID_USED: This was already used for another entry. Try again.';
      END IF;
      RETURN jsonb_build_object('id', w.id, 'customer_id', w.customer_id);
    END IF;
  END IF;
  IF c.status <> 'open' OR c.start_datetime <= now() THEN
    RAISE EXCEPTION 'CLASS_NOT_OPEN: Only a class that has not started has a waitlist.';
  END IF;
  IF public._class_booked(c.id) < c.spots THEN RAISE EXCEPTION 'SPOT_FREE: This class has a free spot. Book them instead.'; END IF;
  v_customer := public._class_customer(c, p_customer, p_name, p_phone, p_email, p_gender);
  IF EXISTS (SELECT 1 FROM public.bookings WHERE class_session_id = c.id AND customer_id = v_customer AND status NOT IN ('Cancelled', 'No Show')) THEN
    RAISE EXCEPTION 'ALREADY_IN_CLASS: This customer is already booked in this class.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.class_waitlist WHERE class_session_id = c.id AND customer_id = v_customer AND status = 'waiting') THEN
    RAISE EXCEPTION 'ALREADY_WAITING: This customer is already on the waitlist.';
  END IF;
  INSERT INTO public.class_waitlist (org_id, branch_id, class_session_id, customer_id, client_request_id, created_by)
  VALUES (c.org_id, c.branch_id, c.id, v_customer, p_request_id, auth.uid()) RETURNING * INTO w;
  RETURN jsonb_build_object('id', w.id, 'customer_id', v_customer);
END $f$;
REVOKE ALL ON FUNCTION public.class_wait_add(uuid, uuid, text, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_wait_add(uuid, uuid, text, text, text, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.class_wait_book(p_wait uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE c public.class_sessions; w public.class_waitlist%ROWTYPE;
BEGIN
  SELECT * INTO w FROM public.class_waitlist WHERE id = p_wait;
  c := public._class_take(w.class_session_id, false);
  SELECT * INTO w FROM public.class_waitlist WHERE id = p_wait FOR UPDATE;
  IF w.status <> 'waiting' THEN RAISE EXCEPTION 'NOT_WAITING: This person is no longer on the waitlist.'; END IF;
  RETURN public._class_add_spot(c, w.customer_id, NULL, NULL);   -- also marks the row booked
END $f$;
REVOKE ALL ON FUNCTION public.class_wait_book(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_wait_book(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.class_wait_remove(p_wait uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE v_session uuid;
BEGIN
  SELECT class_session_id INTO v_session FROM public.class_waitlist WHERE id = p_wait;
  PERFORM public._class_take(v_session, false);
  UPDATE public.class_waitlist SET status = 'removed', closed_at = now() WHERE id = p_wait AND status = 'waiting';
END $f$;
REVOKE ALL ON FUNCTION public.class_wait_remove(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_wait_remove(uuid) TO authenticated;

-- ---------------------------------------------------------------- the class functions of 546, now with people in them
CREATE OR REPLACE FUNCTION public.class_change(p_session uuid, p_date date, p_start time, p_therapist uuid, p_room uuid, p_spots integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  c public.class_sessions;
  v_minutes int;
  v_start timestamptz;
  v_reason text;
  v_booked int;
  v_moved boolean;
BEGIN
  IF p_date IS NULL THEN RAISE EXCEPTION 'DATES_INVALID: Pick a date.'; END IF;
  c := public._class_take(p_session, true, p_date);
  IF c.status <> 'open' THEN RAISE EXCEPTION 'CLASS_NOT_OPEN: This class is no longer open.'; END IF;
  v_minutes := public._class_validate(c.branch_id, c.service_id, p_therapist, p_room, p_start, p_spots);
  v_start := (p_date + p_start) AT TIME ZONE 'Asia/Kathmandu';
  IF v_start <= now() THEN RAISE EXCEPTION 'DATE_PASSED: That time has passed.'; END IF;
  v_moved := p_date IS DISTINCT FROM c.date OR p_start IS DISTINCT FROM c.start_time;
  IF v_moved AND public._class_day_closed(c.branch_id, p_date) THEN RAISE EXCEPTION 'DAY_LOCKED: That day has already been closed.'; END IF;
  v_booked := public._class_booked(c.id);
  IF p_spots < v_booked THEN RAISE EXCEPTION 'SPOTS_BELOW_BOOKED: % already booked. Spots cannot go below that.', v_booked; END IF;

  -- out of its own way while it is checked (instructor and studio cannot be cleared: the table needs them unless cancelled)
  UPDATE public.class_sessions SET status = 'cancelled' WHERE id = c.id;
  v_reason := public._class_problem(c.branch_id, c.service_id, p_therapist, p_room, p_date, p_start, v_minutes);
  IF v_reason IS NOT NULL THEN
    UPDATE public.class_sessions SET status = 'open' WHERE id = c.id;
    RETURN jsonb_build_object('success', false, 'clashes', jsonb_build_array(jsonb_build_object('date', p_date, 'reason', v_reason)));
  END IF;
  UPDATE public.class_sessions SET status = 'open', date = p_date, start_time = p_start,
         end_time = p_start + make_interval(mins => v_minutes), start_datetime = v_start,
         end_datetime = v_start + make_interval(mins => v_minutes), therapist_id = p_therapist, room_id = p_room, spots = p_spots,
         moved_at = CASE WHEN v_moved THEN now() ELSE c.moved_at END
   WHERE id = c.id;
  IF v_moved THEN PERFORM public._class_move_spots(c.id); END IF;
  RETURN jsonb_build_object('success', true, 'people', CASE WHEN v_moved THEN public._class_people(ARRAY[c.id]) ELSE '[]'::jsonb END);
END $f$;
REVOKE ALL ON FUNCTION public.class_change(uuid, date, time, uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_change(uuid, date, time, uuid, uuid, integer) TO authenticated;

-- NULL means "keep what each weekday and date has" (546).
CREATE OR REPLACE FUNCTION public.class_change_weekly(
  p_session uuid, p_all_days boolean, p_weekday integer, p_start time, p_therapist uuid, p_room uuid, p_spots integer,
  p_skip_clashes boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  c public.class_sessions%ROWTYPE;
  s public.class_schedules%ROWTYPE;
  r public.class_sessions%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
  v_from date;
  v_series uuid;
  v_line uuid;
  v_ids uuid[];
  v_open uuid[];
  v_dates date[];
  v_minutes int;
  v_capacity int;
  v_shift int;
  v_weekday int;
  v_new uuid;
  v_date date;
  v_time time;
  v_start timestamptz;
  v_th uuid;
  v_rm uuid;
  v_sp int;
  v_reason text;
  v_clashes jsonb := '[]'::jsonb;
  v_changed int := 0;
  v_booked int;
  v_moved boolean;
  v_moved_ids uuid[] := '{}';
  v_dropped jsonb := '[]'::jsonb;  -- people waiting for a date that was skipped, with its old day and time
  v_people_clash boolean := false;  -- a clashing date with people booked is never skipped
BEGIN
  SELECT * INTO c FROM public.class_sessions WHERE id = p_session;
  IF NOT FOUND OR public._can_manage_branch(c.branch_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_ALLOWED: Only a manager or admin of this location can change this class.' USING ERRCODE = 'PT403';
  END IF;
  IF c.schedule_id IS NULL THEN RAISE EXCEPTION 'NOT_WEEKLY: This class does not repeat.'; END IF;
  IF COALESCE(p_all_days, false) AND p_weekday IS NOT NULL THEN
    RAISE EXCEPTION 'DATES_INVALID: The day cannot change for every class day at once.';
  END IF;
  IF p_weekday IS NOT NULL AND (p_weekday < 0 OR p_weekday > 6) THEN RAISE EXCEPTION 'DATES_INVALID: Unknown weekday.'; END IF;
  v_from := c.slot_date;
  SELECT series_id, line_id INTO v_series, v_line FROM public.class_schedules WHERE id = c.schedule_id;
  SELECT array_agg(x.id) INTO v_ids FROM public.class_schedules x
   WHERE x.branch_id = c.branch_id
     AND (x.id = c.schedule_id
          OR ((x.line_id = v_line OR (COALESCE(p_all_days, false) AND x.series_id = v_series))
              AND (x.ends_on IS NULL OR x.ends_on >= v_from)));

  -- every date that will be read or written: where each later class is now and where it would land
  SELECT array_agg(u.d) INTO v_dates
    FROM public.class_sessions cs
    JOIN public.class_schedules x ON x.id = cs.schedule_id
   CROSS JOIN LATERAL (VALUES
     (cs.date),
     (cs.slot_date + CASE WHEN p_weekday IS NULL THEN 0 ELSE (p_weekday - x.weekday + 7) % 7 END)) u(d)
   WHERE cs.schedule_id = ANY (v_ids) AND cs.slot_date >= v_from;
  PERFORM public._class_lock(c.branch_id, v_dates);
  PERFORM 1 FROM public.class_schedules WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.class_sessions WHERE schedule_id = ANY (v_ids) AND slot_date >= v_from ORDER BY id FOR UPDATE;

  SELECT * INTO c FROM public.class_sessions WHERE id = p_session;
  IF EXISTS (SELECT 1 FROM public.class_sessions WHERE schedule_id = ANY (v_ids) AND slot_date >= v_from AND NOT (date = ANY (v_dates))) THEN
    RAISE EXCEPTION 'CLASS_MOVED: This class was just moved. Try again.';
  END IF;
  IF c.status <> 'open' OR c.start_datetime <= now() OR NOT (c.schedule_id = ANY (v_ids)) THEN
    RAISE EXCEPTION 'CLASS_NOT_OPEN: Pick an open class that has not started.';
  END IF;

  BEGIN  -- a clash rolls back everything in this block
    SELECT COALESCE(array_agg(id), '{}') INTO v_open FROM public.class_sessions
     WHERE schedule_id = ANY (v_ids) AND slot_date >= v_from AND status = 'open' AND start_datetime > now();
    UPDATE public.class_sessions SET status = 'cancelled' WHERE id = ANY (v_open);

    FOR s IN SELECT * FROM public.class_schedules WHERE id = ANY (v_ids) ORDER BY weekday LOOP
      v_weekday := COALESCE(p_weekday, s.weekday);
      v_shift := (v_weekday - s.weekday + 7) % 7;
      PERFORM public._class_validate(s.branch_id, s.service_id, COALESCE(p_therapist, s.therapist_id), COALESCE(p_room, s.room_id),
                                     COALESCE(p_start, s.start_time), COALESCE(p_spots, s.spots));
      SELECT duration_minutes INTO v_minutes FROM public.services WHERE id = s.service_id;
      INSERT INTO public.class_schedules (series_id, line_id, org_id, branch_id, service_id, weekday, start_time, therapist_id, room_id, spots, starts_on, ends_on, created_by)
      VALUES (s.series_id, s.line_id, s.org_id, s.branch_id, s.service_id, v_weekday, COALESCE(p_start, s.start_time),
              COALESCE(p_therapist, s.therapist_id), COALESCE(p_room, s.room_id), COALESCE(p_spots, s.spots),
              GREATEST(v_from, s.starts_on) + v_shift, s.ends_on + v_shift, auth.uid())
      RETURNING id INTO v_new;
      UPDATE public.class_schedules SET ends_on = LEAST(COALESCE(ends_on, v_from - 1), v_from - 1) WHERE id = s.id;

      FOR r IN SELECT * FROM public.class_sessions WHERE schedule_id = s.id AND slot_date >= v_from ORDER BY slot_date LOOP
        IF NOT (r.id = ANY (v_open)) THEN
          UPDATE public.class_sessions SET schedule_id = v_new, slot_date = r.slot_date + v_shift WHERE id = r.id;
          CONTINUE;
        END IF;
        -- a date staff moved on its own keeps its day unless the weekday itself changes
        v_date := CASE WHEN v_shift <> 0 THEN r.slot_date + v_shift ELSE r.date END;
        v_time := COALESCE(p_start, r.start_time);
        v_th := COALESCE(p_therapist, r.therapist_id);
        v_rm := COALESCE(p_room, r.room_id);
        v_sp := COALESCE(p_spots, r.spots);
        SELECT capacity INTO v_capacity FROM public.rooms WHERE id = v_rm;  -- this date's studio, which may differ from the schedule's
        v_start := (v_date + v_time) AT TIME ZONE 'Asia/Kathmandu';
        v_moved := v_date IS DISTINCT FROM r.date OR v_time IS DISTINCT FROM r.start_time;
        v_booked := public._class_booked(r.id);
        v_reason := CASE WHEN v_start <= now() THEN 'That time has passed'
                         WHEN v_moved AND public._class_day_closed(r.branch_id, v_date) THEN 'That day has already been closed'
                         WHEN v_sp < v_booked THEN v_booked || ' already booked'
                         WHEN v_sp > v_capacity THEN 'Studio holds only ' || v_capacity
                         ELSE public._class_problem(r.branch_id, r.service_id, v_th, v_rm, v_date, v_time, v_minutes) END;
        IF v_reason IS NOT NULL THEN
          v_clashes := v_clashes || jsonb_build_object('date', v_date, 'reason', v_reason, 'booked', v_booked);
          v_people_clash := v_people_clash OR v_booked > 0;
          v_dropped := v_dropped || public._class_people(ARRAY[r.id]);
        ELSE
          v_changed := v_changed + 1;
          IF v_moved THEN v_moved_ids := v_moved_ids || r.id; END IF;
        END IF;
        UPDATE public.class_sessions SET schedule_id = v_new, slot_date = r.slot_date + v_shift, date = v_date,
               start_time = v_time, end_time = v_time + make_interval(mins => v_minutes), start_datetime = v_start,
               end_datetime = v_start + make_interval(mins => v_minutes), therapist_id = v_th, room_id = v_rm, spots = v_sp,
               status = CASE WHEN v_reason IS NULL THEN 'open' ELSE 'cancelled' END, cancel_reason = v_reason,
               moved_at = CASE WHEN v_moved THEN now() ELSE r.moved_at END
         WHERE id = r.id;
        IF v_reason IS NULL THEN
          IF v_moved THEN PERFORM public._class_move_spots(r.id); END IF;
        ELSE
          UPDATE public.class_waitlist SET status = 'removed', closed_at = now() WHERE class_session_id = r.id AND status = 'waiting';
        END IF;
      END LOOP;
    END LOOP;

    IF jsonb_array_length(v_clashes) > 0 AND (v_people_clash OR NOT COALESCE(p_skip_clashes, false)) THEN
      RAISE EXCEPTION 'CLASS_CLASH' USING ERRCODE = 'ZN001';
    END IF;
  EXCEPTION WHEN SQLSTATE 'ZN001' THEN
    RETURN jsonb_build_object('success', false, 'clashes', v_clashes, 'total', cardinality(v_open));
  END;
  RETURN jsonb_build_object('success', true, 'changed', v_changed, 'clashes', v_clashes, 'people', public._class_people(v_moved_ids) || v_dropped);
END $f$;
REVOKE ALL ON FUNCTION public.class_change_weekly(uuid, boolean, integer, time, uuid, uuid, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_change_weekly(uuid, boolean, integer, time, uuid, uuid, integer, boolean) TO authenticated;

-- "Cancel this date": everyone's spot is cancelled (paid people are refunded) and staff get the list to call.
CREATE OR REPLACE FUNCTION public.class_cancel(p_session uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE c public.class_sessions;
BEGIN
  c := public._class_take(p_session, true);
  IF c.status = 'closed' THEN RAISE EXCEPTION 'CLASS_NOT_OPEN: A closed class cannot be cancelled.'; END IF;
  RETURN jsonb_build_object('success', true,
    'people', public._class_end(ARRAY[c.id], COALESCE(NULLIF(btrim(p_reason), ''), 'Cancelled'), 'Class cancelled'));
END $f$;
REVOKE ALL ON FUNCTION public.class_cancel(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_cancel(uuid, text) TO authenticated;

-- With people booked or waiting and p_confirm = false it writes nothing and says which dates and how many people.
CREATE OR REPLACE FUNCTION public.class_stop_weekly(p_session uuid, p_all_days boolean, p_confirm boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  c public.class_sessions%ROWTYPE;
  v_series uuid;
  v_line uuid;
  v_ids uuid[];
  v_dates date[];
  v_open uuid[];
  v_busy date[];
  v_count int;
BEGIN
  SELECT * INTO c FROM public.class_sessions WHERE id = p_session;
  IF NOT FOUND OR public._can_manage_branch(c.branch_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_ALLOWED: Only a manager or admin of this location can stop this class.' USING ERRCODE = 'PT403';
  END IF;
  IF c.schedule_id IS NULL THEN RAISE EXCEPTION 'NOT_WEEKLY: This class does not repeat.'; END IF;
  SELECT series_id, line_id INTO v_series, v_line FROM public.class_schedules WHERE id = c.schedule_id;
  SELECT array_agg(x.id) INTO v_ids FROM public.class_schedules x
   WHERE x.branch_id = c.branch_id
     AND (x.id = c.schedule_id
          OR ((x.line_id = v_line OR (COALESCE(p_all_days, false) AND x.series_id = v_series))
              AND (x.ends_on IS NULL OR x.ends_on >= c.slot_date)));
  SELECT array_agg(date) INTO v_dates FROM public.class_sessions WHERE schedule_id = ANY (v_ids) AND slot_date >= c.slot_date;
  PERFORM public._class_lock(c.branch_id, v_dates);
  PERFORM 1 FROM public.class_schedules WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;

  PERFORM 1 FROM public.class_sessions WHERE schedule_id = ANY (v_ids) AND slot_date >= c.slot_date ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.class_sessions WHERE schedule_id = ANY (v_ids) AND slot_date >= c.slot_date AND NOT (date = ANY (v_dates))) THEN
    RAISE EXCEPTION 'CLASS_MOVED: This class was just moved. Try again.';
  END IF;
  SELECT COALESCE(array_agg(id), '{}') INTO v_open FROM public.class_sessions
   WHERE schedule_id = ANY (v_ids) AND slot_date >= c.slot_date AND status = 'open' AND start_datetime > now();

  IF NOT COALESCE(p_confirm, false) THEN
    SELECT array_agg(DISTINCT x.date ORDER BY x.date), count(DISTINCT x.who) INTO v_busy, v_count FROM (
      SELECT date, COALESCE(customer_id, id) AS who FROM public.bookings WHERE class_session_id = ANY (v_open) AND status NOT IN ('Cancelled', 'No Show')
      UNION ALL
      SELECT cs.date, w.customer_id FROM public.class_waitlist w JOIN public.class_sessions cs ON cs.id = w.class_session_id
       WHERE cs.id = ANY (v_open) AND w.status = 'waiting') x;
    IF v_count > 0 THEN RETURN jsonb_build_object('success', false, 'dates', to_jsonb(v_busy), 'people', v_count); END IF;
  END IF;

  UPDATE public.class_schedules SET ends_on = LEAST(COALESCE(ends_on, c.slot_date - 1), c.slot_date - 1) WHERE id = ANY (v_ids);
  RETURN jsonb_build_object('success', true, 'stopped', cardinality(v_open), 'people', public._class_end(v_open, 'Class stopped', 'Class stopped'));
END $f$;
REVOKE ALL ON FUNCTION public.class_stop_weekly(uuid, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_stop_weekly(uuid, boolean, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_class_sessions(p_branch uuid, p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  v_role text := public.get_user_role()::text;
  v_org uuid;
  v_own boolean := public.is_own_bookings_only();
  v_mine uuid := public.current_therapist_id();
  v_hide boolean := public.caller_hides_prices();
BEGIN
  SELECT org_id INTO v_org FROM public.branches WHERE id = p_branch;
  IF COALESCE(v_role, '') NOT IN ('staff', 'manager', 'admin', 'admin_viewer')
     OR NOT COALESCE(p_branch = ANY (public.get_user_branch_ids())
                     OR (v_role IN ('admin', 'admin_viewer') AND v_org = public.get_user_org_id()), false) THEN
    RAISE EXCEPTION 'NOT_ALLOWED: You cannot see this location.' USING ERRCODE = 'PT403';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from >= 62 THEN
    RAISE EXCEPTION 'RANGE_INVALID: Ask for at most 62 days.';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', c.id, 'schedule_id', c.schedule_id, 'weekday', x.weekday, 'ends_on', x.ends_on, 'slot_date', c.slot_date,
      'date', c.date, 'start_time', c.start_time, 'end_time', c.end_time, 'start_datetime', c.start_datetime,
      'service_id', c.service_id, 'name', s.name, 'category', s.category, 'minutes', s.duration_minutes,
      'price', CASE WHEN v_hide THEN NULL ELSE s.price_npr END,
      'therapist_id', c.therapist_id, 'therapist_name', t.name, 'room_id', c.room_id, 'room_name', r.name,
      'spots', c.spots, 'booked', public._class_booked(c.id),
      'waiting', (SELECT count(*) FROM public.class_waitlist w WHERE w.class_session_id = c.id AND w.status = 'waiting'), 'status', c.status, 'cancel_reason', c.cancel_reason, 'moved_at', c.moved_at)
      ORDER BY c.date, c.start_time, s.name)
    FROM public.class_sessions c
    JOIN public.services s ON s.id = c.service_id
    LEFT JOIN public.class_schedules x ON x.id = c.schedule_id
    LEFT JOIN public.therapists t ON t.id = c.therapist_id
    LEFT JOIN public.rooms r ON r.id = c.room_id
   WHERE c.branch_id = p_branch AND c.date BETWEEN p_from AND p_to
     AND (NOT v_own OR c.therapist_id = v_mine)), '[]'::jsonb);
END $f$;
REVOKE ALL ON FUNCTION public.get_class_sessions(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_class_sessions(uuid, date, date) TO authenticated;

CREATE OR REPLACE FUNCTION public._class_waiting(p_session uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE v_hide boolean := public.caller_hides_details();
BEGIN
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', w.id, 'customer_id', w.customer_id,
        'name', CASE WHEN v_hide THEN public.mask_person_name(cu.full_name) ELSE cu.full_name END,
        'phone', CASE WHEN v_hide THEN public.mask_phone_digits(cu.phone) ELSE cu.phone END,
        'email', CASE WHEN v_hide THEN NULL ELSE cu.email END) ORDER BY w.created_at, w.id)
      FROM public.class_waitlist w JOIN public.customers cu ON cu.id = w.customer_id
     WHERE w.class_session_id = p_session AND w.status = 'waiting'), '[]'::jsonb);
END $f$;
REVOKE ALL ON FUNCTION public._class_waiting(uuid) FROM PUBLIC, anon, authenticated;

-- One class with its people and waitlist. The class itself comes from get_class_sessions, which also decides who may see it.
-- A cancelled spot stays listed only when money was taken, so the record does not vanish.
CREATE OR REPLACE FUNCTION public.get_class(p_session uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  c public.class_sessions%ROWTYPE;
  v_class jsonb;
  v_hide boolean := public.caller_hides_details();
  v_no_price boolean := public.caller_hides_prices();
BEGIN
  SELECT * INTO c FROM public.class_sessions WHERE id = p_session;
  IF FOUND THEN
    SELECT x INTO v_class FROM jsonb_array_elements(public.get_class_sessions(c.branch_id, c.date, c.date)) x WHERE x->>'id' = p_session::text;
  END IF;
  IF v_class IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED: You cannot see this class.' USING ERRCODE = 'PT403'; END IF;
  RETURN v_class || jsonb_build_object(
    'branch_id', c.branch_id, 'day_closed', public._class_day_closed(c.branch_id, c.date),
    'people', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'booking_id', b.id, 'booking_number', b.booking_number, 'customer_id', b.customer_id,
        'name', CASE WHEN v_hide THEN public.mask_person_name(b.customer_name) ELSE b.customer_name END,
        'phone', CASE WHEN v_hide THEN public.mask_phone_digits(b.customer_phone) ELSE b.customer_phone END,
        'email', CASE WHEN v_hide THEN NULL ELSE b.customer_email END,
        'is_walk_in', b.is_walk_in, 'status', b.status, 'reason', b.cancellation_reason, 'payment_status', b.payment_status,
        'added_after_start', b.created_at >= c.start_datetime,
        'price', CASE WHEN v_no_price THEN NULL ELSE b.final_amount END,
        'paid', CASE WHEN v_no_price THEN NULL ELSE m.paid END,
        'refunded', CASE WHEN v_no_price THEN NULL ELSE m.refunded END,
        'due', CASE WHEN v_no_price THEN NULL WHEN b.status IN ('Cancelled', 'No Show') THEN 0 ELSE GREATEST(b.final_amount - m.paid + m.refunded, 0) END)
        ORDER BY b.created_at, b.id)
      FROM public.bookings b
     CROSS JOIN LATERAL (SELECT
        COALESCE((SELECT sum(amount) FROM public.payments WHERE booking_id = b.id), 0) AS paid,
        COALESCE((SELECT sum(amount) FROM public.payment_refunds WHERE booking_id = b.id), 0) AS refunded) m
     WHERE b.class_session_id = c.id AND (b.status <> 'Cancelled' OR m.paid > 0)), '[]'::jsonb),
    'waitlist', public._class_waiting(c.id));
END $f$;
REVOKE ALL ON FUNCTION public.get_class(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_class(uuid) TO authenticated;

-- Upcoming classes of a location with people waiting.
CREATE OR REPLACE FUNCTION public.get_class_waitlist(p_branch uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE v_own boolean := public.is_own_bookings_only(); v_mine uuid := public.current_therapist_id();
BEGIN
  IF v_own AND v_mine IS NULL THEN RETURN '[]'::jsonb; END IF;   -- an own-only login that teaches nothing
  IF NOT public._class_can_read(p_branch, v_mine) THEN RAISE EXCEPTION 'NOT_ALLOWED: You cannot see this location.' USING ERRCODE = 'PT403'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', s.name, 'date', c.date, 'start_time', c.start_time,
        'spots', c.spots, 'booked', public._class_booked(c.id), 'waitlist', public._class_waiting(c.id)) ORDER BY c.start_datetime, c.id)
      FROM public.class_sessions c JOIN public.services s ON s.id = c.service_id
     WHERE c.branch_id = p_branch AND c.status = 'open' AND c.date >= (now() AT TIME ZONE 'Asia/Kathmandu')::date AND c.start_datetime > now()
       AND (NOT v_own OR c.therapist_id = v_mine)
       AND EXISTS (SELECT 1 FROM public.class_waitlist w WHERE w.class_session_id = c.id AND w.status = 'waiting')), '[]'::jsonb);
END $f$;
REVOKE ALL ON FUNCTION public.get_class_waitlist(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_class_waitlist(uuid) TO authenticated;

-- The class behind a booking, or NULL. For the booking panel and lists, which must send staff to the class instead.
CREATE OR REPLACE FUNCTION public.class_spot_info(p_booking uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
BEGIN
  RETURN (SELECT jsonb_build_object('session_id', c.id, 'branch_id', c.branch_id, 'name', s.name, 'date', c.date, 'start_time', c.start_time, 'end_time', c.end_time)
            FROM public.bookings b JOIN public.class_sessions c ON c.id = b.class_session_id JOIN public.services s ON s.id = c.service_id
           WHERE b.id = p_booking AND public._class_can_read(c.branch_id, c.therapist_id));
END $f$;
REVOKE ALL ON FUNCTION public.class_spot_info(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_spot_info(uuid) TO authenticated;

-- Every payment and refund of one spot, with who took or gave it. Not for logins without prices, nor own-only logins (they take no money).
CREATE OR REPLACE FUNCTION public.class_payment_history(p_booking uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE b public.bookings%ROWTYPE; c public.class_sessions%ROWTYPE;
BEGIN
  SELECT * INTO b FROM public.bookings WHERE id = p_booking;
  SELECT * INTO c FROM public.class_sessions WHERE id = b.class_session_id;
  IF NOT FOUND OR public._class_can_read(c.branch_id, c.therapist_id) IS NOT TRUE OR public.caller_hides_prices() OR public.is_own_bookings_only() THEN
    RAISE EXCEPTION 'NOT_ALLOWED: You cannot see these payments.' USING ERRCODE = 'PT403';
  END IF;
  RETURN jsonb_build_object('due_holder', b.due_holder_name,
    'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'at', p.created_at, 'amount', p.amount, 'mode', p.payment_mode, 'by', u.full_name) ORDER BY p.created_at, p.id)
      FROM public.payments p LEFT JOIN public.users u ON u.id = p.recorded_by WHERE p.booking_id = b.id), '[]'::jsonb),
    'refunds', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'at', r.created_at, 'amount', r.amount, 'by', u.full_name) ORDER BY r.created_at, r.id)
      FROM public.payment_refunds r LEFT JOIN public.users u ON u.id = r.refunded_by WHERE r.booking_id = b.id), '[]'::jsonb));
END $f$;
REVOKE ALL ON FUNCTION public.class_payment_history(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_payment_history(uuid) TO authenticated;

-- ---------------------------------------------------------------- existing functions, class lines only
CREATE OR REPLACE FUNCTION public._booking_is_unassigned(p_booking_id uuid, p_therapist_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  SELECT p_therapist_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.booking_therapists bt WHERE bt.booking_id = p_booking_id)
    AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = p_booking_id AND b.class_session_id IS NOT NULL);  -- a class spot never needs staff
$function$;

CREATE OR REPLACE FUNCTION public.get_calendar_screen(p_branch_id uuid, p_from date, p_to date, p_light boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_restricted boolean := public._screen_restricted();
  v_hides_prices boolean := public.caller_hides_prices();
  v_rows jsonb;
  v_cids uuid[];
  v_notes jsonb;
  v_first jsonb;
  v_out jsonb;
  -- ZNLY-526: previous due per booking (rule in the header). v_mask_contact = the client's !vis.canViewCustomerDetails (resolveVisibility).
  v_prev jsonb;
  v_mask_contact boolean := coalesce((SELECT u.role NOT IN ('manager', 'admin') AND u.can_view_customer_details = false FROM users u WHERE u.id = auth.uid()), false);
  v_multi boolean;
BEGIN
  -- bookings of the visible range, not Cancelled / No Show, in the shape of the old select (embeds included)
  WITH b AS (
    SELECT * FROM public._screen_bookings(p_branch_id, p_from, p_to) x WHERE x.status NOT IN ('Cancelled', 'No Show')
      AND NOT coalesce((SELECT cs.is_class FROM services cs WHERE cs.id = x.service_id), false)   -- class spots show inside their class
  ), pay AS (
    SELECT x.booking_id, x.amount, x.payment_mode, x.created_at, x.id FROM payments x WHERE NOT v_restricted AND NOT v_hides_prices AND x.booking_id IN (SELECT id FROM b)
    UNION ALL
    SELECT x.booking_id, x.amount, x.payment_mode, x.created_at, x.id FROM payments_safe x WHERE v_restricted AND NOT v_hides_prices AND x.booking_id IN (SELECT id FROM b)
  ), ref AS (
    SELECT x.booking_id, x.amount, x.created_at, x.id FROM payment_refunds x WHERE NOT v_restricted AND NOT v_hides_prices AND x.booking_id IN (SELECT id FROM b)
    UNION ALL
    SELECT x.booking_id, x.amount, x.created_at, x.id FROM payment_refunds_safe x WHERE v_restricted AND NOT v_hides_prices AND x.booking_id IN (SELECT id FROM b)
  )
  SELECT coalesce(jsonb_agg(
    (jsonb_build_object(
      'id', r.id, 'booking_number', r.booking_number, 'customer_id', r.customer_id, 'customer_name', r.customer_name, 'is_walk_in', r.is_walk_in, 'walk_in_label', r.walk_in_label,
      'customer_phone', r.customer_phone, 'status', r.status, 'payment_status', r.payment_status, 'date', r.date, 'start_time', r.start_time, 'end_time', r.end_time,
      'start_datetime', r.start_datetime, 'end_datetime', r.end_datetime, 'created_at', r.created_at, 'created_by', r.created_by,
      'therapist_id', r.therapist_id, 'room_id', r.room_id, 'service_id', r.service_id, 'visit_id', r.visit_id, 'booking_group_id', r.booking_group_id,
      'base_amount', r.base_amount, 'discount_amount', r.discount_amount, 'final_amount', r.final_amount, 'special_requests', r.special_requests, 'referred_by', r.referred_by,
      'service', (SELECT jsonb_build_object('name', s.name, 'duration_minutes', s.duration_minutes, 'requires_therapist', s.requires_therapist, 'is_couple', s.is_couple, 'category', s.category) FROM services s WHERE s.id = r.service_id),
      'therapist', (SELECT jsonb_build_object('id', t.id, 'name', t.name) FROM therapists t WHERE t.id = r.therapist_id),
      'room', (SELECT jsonb_build_object('id', rm.id, 'name', rm.name) FROM rooms rm WHERE rm.id = r.room_id),
      'creator', (SELECT jsonb_build_object('full_name', u.full_name) FROM users u WHERE u.id = r.created_by),
      'booking_therapists', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', bt.therapist_id, 'start_time', bt.start_time, 'end_time', bt.end_time, 'room_id', bt.room_id,
           'therapist', (SELECT jsonb_build_object('id', t2.id, 'name', t2.name) FROM therapists t2 WHERE t2.id = bt.therapist_id),
           'room', (SELECT jsonb_build_object('id', r2.id, 'name', r2.name) FROM rooms r2 WHERE r2.id = bt.room_id)) ORDER BY bt.start_time, bt.therapist_id)
         FROM booking_therapists bt WHERE bt.booking_id = r.id), '[]'::jsonb),
      'booking_combo_items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ci.id, 'service_id', ci.service_id, 'therapist_id', ci.therapist_id, 'room_id', ci.room_id, 'start_time', ci.start_time,
           'end_time', ci.end_time, 'display_order', ci.display_order,
           'service', (SELECT jsonb_build_object('name', s3.name, 'duration_minutes', s3.duration_minutes, 'category', s3.category) FROM services s3 WHERE s3.id = ci.service_id),
           'therapist', (SELECT jsonb_build_object('id', t3.id, 'name', t3.name) FROM therapists t3 WHERE t3.id = ci.therapist_id)) ORDER BY ci.display_order, ci.id)
         FROM booking_combo_items ci WHERE ci.booking_id = r.id), '[]'::jsonb),
      'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', a.amount, 'payment_mode', a.payment_mode) ORDER BY a.created_at, a.id) FROM pay a WHERE a.booking_id = r.id), '[]'::jsonb),
      'payment_refunds', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', f.amount) ORDER BY f.created_at, f.id) FROM ref f WHERE f.booking_id = r.id), '[]'::jsonb)
    ) - CASE WHEN v_hides_prices THEN ARRAY['base_amount', 'discount_amount', 'final_amount', 'payments', 'payment_refunds'] ELSE ARRAY[]::text[] END)
    ORDER BY r.start_time, r.id), '[]'::jsonb),
    coalesce(array_agg(DISTINCT r.customer_id) FILTER (WHERE r.customer_id IS NOT NULL), '{}')
  INTO v_rows, v_cids
  FROM b r;

  -- customers.notes of the customers in range (trimmed, non-empty); the masked view for a restricted login
  SELECT coalesce(jsonb_object_agg(n.id, n.note), '{}'::jsonb) INTO v_notes FROM (
    SELECT c.id, regexp_replace(c.notes, '^\s+|\s+$', '', 'g') AS note FROM customers c WHERE NOT v_restricted AND c.id = ANY (v_cids) AND coalesce(btrim(c.notes), '') <> ''
    UNION ALL
    SELECT c.id, regexp_replace(c.notes, '^\s+|\s+$', '', 'g') FROM customers_safe c WHERE v_restricted AND c.id = ANY (v_cids) AND coalesce(btrim(c.notes), '') <> ''
  ) n;

  -- each customer's first non-Cancelled booking up to the end of the range (the "New" tag): (date, start_time, id) order, as the old query
  SELECT coalesce(jsonb_object_agg(f.customer_id, f.id), '{}'::jsonb) INTO v_first FROM (
    SELECT DISTINCT ON (x.customer_id) x.customer_id, x.id FROM (
      SELECT b.customer_id, b.id, b.date, b.start_time FROM bookings b WHERE NOT v_restricted AND b.customer_id = ANY (v_cids) AND b.status <> 'Cancelled' AND b.date <= p_to
      UNION ALL
      SELECT b.customer_id, b.id, b.date, b.start_time FROM bookings_safe b WHERE v_restricted AND b.customer_id = ANY (v_cids) AND b.status <> 'Cancelled' AND b.date <= p_to
    ) x ORDER BY x.customer_id, x.date, x.start_time, x.id
  ) f;

  -- ZNLY-526: previous due for every returned booking (rule in the header), from the rows the client receives. Fail-open: any error -> null (the client then
  -- shows no figure, as its old lookup did on error).
  BEGIN
    v_multi := coalesce((SELECT o.multi_service_bookings = true FROM branches br JOIN organizations o ON o.id = br.org_id WHERE br.id = p_branch_id), false);
    WITH k AS (
      SELECT (e->>'id')::uuid AS id, (e->>'customer_id')::uuid AS cid, (e->>'date')::date AS d, (e->>'visit_id')::uuid AS vid, (e->>'booking_group_id')::uuid AS gid,
             CASE WHEN v_mask_contact THEN public.mask_person_name(e->>'customer_name') ELSE e->>'customer_name' END AS nm,
             CASE WHEN v_mask_contact THEN public.normalize_phone_e164(public.mask_phone_digits(e->>'customer_phone')) ELSE public.normalize_phone_e164(e->>'customer_phone') END AS ph
      FROM jsonb_array_elements(v_rows) e
    ), keyed AS (
      SELECT k.*, (k.cid IS NULL) AS by_phone FROM k WHERE k.cid IS NOT NULL OR length(k.ph) >= 11
    ), c0 AS (
      SELECT o.id, o.customer_id, o.customer_name, o.date, o.visit_id, o.booking_group_id, o.customer_phone, o.final_amount
      FROM (
        SELECT x.id, x.branch_id, x.status, x.customer_id, x.customer_name, x.customer_phone, x.date, x.visit_id, x.booking_group_id, x.final_amount FROM bookings x WHERE NOT v_restricted
        UNION ALL
        SELECT x.id, x.branch_id, x.status, x.customer_id, x.customer_name, x.customer_phone, x.date, x.visit_id, x.booking_group_id, x.final_amount FROM bookings_safe x WHERE v_restricted
      ) o
      WHERE o.branch_id = p_branch_id AND o.status IN ('In-Progress', 'Completed')
        AND (o.customer_id IN (SELECT keyed.cid FROM keyed WHERE NOT keyed.by_phone) OR o.customer_phone IN (SELECT keyed.ph FROM keyed WHERE keyed.by_phone))
    ), mv AS (
      -- ZNLY-575: payments and refunds of the candidates summed in ONE pass each (was a correlated sub-select per candidate, and the *_safe views
      -- re-ran caller_visible_booking_ids() for each one: 2 s for a restricted week). Same sums, same tables / views, same RLS.
      SELECT p.booking_id, round(p.amount * 100) AS p FROM payments p WHERE NOT v_restricted AND p.booking_id IN (SELECT c0.id FROM c0)
      UNION ALL
      SELECT p.booking_id, round(p.amount * 100) FROM payments_safe p WHERE v_restricted AND p.booking_id IN (SELECT c0.id FROM c0)
      UNION ALL
      SELECT f.booking_id, -round(f.amount * 100) FROM payment_refunds f WHERE NOT v_restricted AND f.booking_id IN (SELECT c0.id FROM c0)
      UNION ALL
      SELECT f.booking_id, -round(f.amount * 100) FROM payment_refunds_safe f WHERE v_restricted AND f.booking_id IN (SELECT c0.id FROM c0)
    ), paid AS (
      SELECT mv.booking_id, sum(mv.p) AS net FROM mv GROUP BY mv.booking_id
    ), cand AS (
      SELECT o.id, o.customer_id, o.customer_name, o.date, o.visit_id, o.booking_group_id, public.normalize_phone_e164(o.customer_phone) AS ph,
             round(coalesce(o.final_amount, 0) * 100) AS price_p,
             greatest(coalesce(pd.net, 0), 0) AS paid_p
      FROM c0 o LEFT JOIN paid pd ON pd.booking_id = o.id
    ), due AS (
      SELECT c.*, c.price_p - c.paid_p AS due_p FROM cand c WHERE c.price_p - c.paid_p > 0
    ), per AS (
      SELECT b.id, count(*) AS n, sum(o.due_p) AS due_p
      FROM keyed b JOIN due o ON o.id <> b.id
        AND (CASE WHEN NOT b.by_phone THEN o.customer_id = b.cid ELSE o.customer_id IS NULL AND o.ph = b.ph END)
        AND NOT (CASE WHEN v_multi THEN coalesce(b.vid IS NOT NULL AND o.visit_id = b.vid, false)
                      ELSE o.paid_p = 0 AND (CASE WHEN b.gid IS NOT NULL THEN coalesce(o.booking_group_id = b.gid, false)
                                                  ELSE o.customer_name IS NOT DISTINCT FROM b.nm AND o.date = b.d END) END)
      GROUP BY b.id
    )
    SELECT coalesce(jsonb_object_agg(per.id, jsonb_build_object('count', per.n, 'amount', round(per.due_p / 100.0, 2))), '{}'::jsonb) INTO v_prev FROM per;
  EXCEPTION WHEN OTHERS THEN
    v_prev := NULL;
  END;

  IF p_light THEN
    RETURN jsonb_build_object('bookings', v_rows, 'customer_notes', v_notes, 'first_booking', v_first, 'previous_due', v_prev);
  END IF;

  v_out := jsonb_build_object(
    'bookings', v_rows, 'customer_notes', v_notes, 'first_booking', v_first, 'previous_due', v_prev,
    'branch', (SELECT jsonb_build_object('open_time', br.open_time, 'close_time', br.close_time, 'timezone', br.timezone) FROM branches br WHERE br.id = p_branch_id),
    'therapists', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'gender', t.gender, 'specialties', t.specialties, 'position', t.position,
        'is_service_staff', t.is_service_staff, 'display_order', t.display_order) ORDER BY t.display_order, t.name)
      FROM therapists t WHERE t.branch_id = p_branch_id AND t.is_active), '[]'::jsonb),
    'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', rm.id, 'name', rm.name, 'is_active', rm.is_active, 'display_order', rm.display_order, 'amenities', rm.amenities,
        'floor', rm.floor, 'capacity', rm.capacity) ORDER BY rm.display_order, rm.name)
      FROM rooms rm WHERE rm.branch_id = p_branch_id AND rm.is_active), '[]'::jsonb),
    'checked_out', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', a.therapist_id, 'date', a.date, 'check_out_time', a.check_out_time))
      FROM therapist_attendance a WHERE a.branch_id = p_branch_id AND a.date >= p_from AND a.date <= p_to AND a.check_out_time IS NOT NULL), '[]'::jsonb),
    -- the three staff_transfers reads behind the transfer layer, as fetchCalendarTransferRows
    'transfers_out', coalesce((SELECT jsonb_agg(row_to_json_tr ORDER BY (row_to_json_tr->>'effective_date'), (row_to_json_tr->>'start_time')) FROM (
        SELECT jsonb_build_object('id', st.id, 'therapist_id', st.therapist_id, 'revert_at', st.revert_at, 'effective_date', st.effective_date, 'start_time', st.start_time,
          'from_display_order', st.from_display_order, 'reverted', st.reverted, 'reverted_at', st.reverted_at,
          'toBranch', (SELECT jsonb_build_object('name', b1.name) FROM branches b1 WHERE b1.id = st.to_branch_id),
          'fromBranch', (SELECT jsonb_build_object('name', b2.name) FROM branches b2 WHERE b2.id = st.from_branch_id),
          'therapist', (SELECT jsonb_build_object('id', t.id, 'name', t.name, 'gender', t.gender, 'specialties', t.specialties, 'position', t.position, 'is_service_staff', t.is_service_staff,
                          'display_order', t.display_order, 'branch_id', t.branch_id) FROM therapists t WHERE t.id = st.therapist_id)) AS row_to_json_tr
        FROM staff_transfers st
        WHERE st.from_branch_id = p_branch_id AND st.applied AND NOT st.is_permanent AND NOT st.is_return_leg AND st.revert_at IS NOT NULL
          AND (NOT st.reverted OR (st.effective_date >= p_from AND st.effective_date <= p_to))) q), '[]'::jsonb),
    'transfers_in', coalesce((SELECT jsonb_agg(row_to_json_tr ORDER BY (row_to_json_tr->>'effective_date'), (row_to_json_tr->>'start_time')) FROM (
        SELECT jsonb_build_object('id', st.id, 'therapist_id', st.therapist_id, 'revert_at', st.revert_at, 'effective_date', st.effective_date, 'start_time', st.start_time,
          'from_display_order', st.from_display_order, 'reverted', st.reverted, 'reverted_at', st.reverted_at,
          'toBranch', (SELECT jsonb_build_object('name', b1.name) FROM branches b1 WHERE b1.id = st.to_branch_id),
          'fromBranch', (SELECT jsonb_build_object('name', b2.name) FROM branches b2 WHERE b2.id = st.from_branch_id),
          'therapist', (SELECT jsonb_build_object('id', t.id, 'name', t.name, 'gender', t.gender, 'specialties', t.specialties, 'position', t.position, 'is_service_staff', t.is_service_staff,
                          'display_order', t.display_order, 'branch_id', t.branch_id) FROM therapists t WHERE t.id = st.therapist_id)) AS row_to_json_tr
        FROM staff_transfers st
        WHERE st.to_branch_id = p_branch_id AND st.applied AND NOT st.is_permanent AND NOT st.is_return_leg AND st.revert_at IS NOT NULL
          AND (NOT st.reverted OR (st.effective_date >= p_from AND st.effective_date <= p_to))) q), '[]'::jsonb),
    'transfers_scheduled', coalesce((SELECT jsonb_agg(jsonb_build_object('id', st.id, 'therapist_id', st.therapist_id, 'effective_date', st.effective_date, 'start_time', st.start_time,
          'revert_at', st.revert_at, 'is_permanent', st.is_permanent,
          'toBranch', (SELECT jsonb_build_object('name', b1.name) FROM branches b1 WHERE b1.id = st.to_branch_id),
          'fromBranch', (SELECT jsonb_build_object('name', b2.name) FROM branches b2 WHERE b2.id = st.from_branch_id)) ORDER BY st.effective_date, st.start_time)
      FROM staff_transfers st WHERE st.from_branch_id = p_branch_id AND NOT st.applied AND st.effective_date >= p_from AND st.effective_date <= p_to), '[]'::jsonb),
    -- fetchTransferOccurrences' rows
    'transfer_occurrence_rows', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', st.therapist_id, 'from_branch_id', st.from_branch_id, 'to_branch_id', st.to_branch_id,
          'effective_date', st.effective_date, 'start_time', st.start_time, 'revert_at', st.revert_at, 'reverted', st.reverted, 'reverted_at', st.reverted_at,
          'fromBranch', (SELECT jsonb_build_object('name', b2.name) FROM branches b2 WHERE b2.id = st.from_branch_id),
          'toBranch', (SELECT jsonb_build_object('name', b1.name) FROM branches b1 WHERE b1.id = st.to_branch_id)))
      FROM staff_transfers st WHERE (st.from_branch_id = p_branch_id OR st.to_branch_id = p_branch_id) AND st.applied AND NOT st.is_permanent AND NOT st.is_return_leg
        AND st.revert_at IS NOT NULL AND st.effective_date <= p_to), '[]'::jsonb),
    -- manual blocks of the range (fetchBlocksForRange) + their series exceptions
    'blocks', coalesce((SELECT jsonb_agg(to_jsonb(mb)) FROM manual_blocks mb WHERE mb.branch_id = p_branch_id AND NOT mb.is_cancelled AND mb.block_date <= p_to
        AND (mb.recurrence_freq IS NOT NULL OR mb.block_date >= p_from)), '[]'::jsonb),
    'block_exceptions', coalesce((SELECT jsonb_agg(jsonb_build_object('series_id', e.series_id, 'exception_date', e.exception_date)) FROM manual_block_exceptions e
        WHERE e.series_id IN (SELECT mb.series_id FROM manual_blocks mb WHERE mb.branch_id = p_branch_id AND NOT mb.is_cancelled AND mb.block_date <= p_to
          AND (mb.recurrence_freq IS NOT NULL OR mb.block_date >= p_from) AND mb.series_id IS NOT NULL)), '[]'::jsonb),
    -- fetchAttendance for the first visible day: the branch's active staff + that day's attendance rows (not branch-scoped, as before)
    'attendance_staff', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'is_service_staff', t.is_service_staff, 'position', t.position) ORDER BY t.name)
      FROM therapists t WHERE t.branch_id = p_branch_id AND t.is_active), '[]'::jsonb),
    'attendance', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', a.therapist_id, 'status', a.status, 'check_in_time', a.check_in_time, 'check_out_time', a.check_out_time,
        'notes', a.notes, 'off_start', a.off_start, 'off_end', a.off_end, 'worked_at_branch_id', a.worked_at_branch_id))
      FROM therapist_attendance a WHERE a.date = p_from), '[]'::jsonb),
    'shifts', coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM public.therapist_shifts_for_range(p_branch_id, p_from, p_to) s), '[]'::jsonb),
    -- the waitlist: a COUNT only, never a row
    'waitlist_count', (SELECT count(*) FROM waitlist_entries_safe w WHERE w.branch_id = p_branch_id AND w.status = 'waiting')
  );
  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_dashboard_screen(p_branch_ids uuid[], p_date date DEFAULT NULL::date, p_limit integer DEFAULT 50, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone, p_with_needs boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_now timestamptz := coalesce(p_now, now());
  v_today date := coalesce(p_date, (coalesce(p_now, now()) AT TIME ZONE 'Asia/Kathmandu')::date);
  v_lim integer := greatest(least(coalesce(p_limit, 50), 200), 1);
  v_needs jsonb;
  v_hours jsonb := NULL;
  v_first date := NULL;
BEGIN
  IF array_length(p_branch_ids, 1) = 1 THEN
    SELECT jsonb_build_object('open_time', br.open_time, 'close_time', br.close_time) INTO v_hours FROM branches br WHERE br.id = p_branch_ids[1];
    SELECT min(b.date) INTO v_first FROM bookings b WHERE b.branch_id = p_branch_ids[1];
  END IF;

  IF NOT p_with_needs THEN
    RETURN jsonb_build_object('today', v_today, 'hours', v_hours, 'first_booking_date', v_first, 'needs', NULL);   -- Front desk / My day: only the hours and the new-tenant date
  END IF;

  IF public._screen_restricted() THEN
    RETURN jsonb_build_object('today', v_today, 'hours', v_hours, 'first_booking_date', NULL, 'needs', '{}'::jsonb);
  END IF;

  WITH c0 AS MATERIALIZED (
    SELECT b.id, b.booking_number, b.branch_id, b.customer_name, b.date, b.start_time, b.end_time, b.created_at, b.final_amount, b.base_amount, b.discount_amount,
           b.discount_reason, b.status::text AS status, b.payment_status, b.discount_status::text AS discount_status, b.service_name_snapshot, b.discount_requested_by,
           (SELECT coalesce(sum(p.amount), 0) FROM payments p WHERE p.booking_id = b.id) AS paid,
           -- per-booking probe, not EXISTS (planned as a scan of every booking_therapists row with RLS on each); coalesce: has_staff feeds NOT p_has_staff, NULL would hide 'unassigned'
           b.class_session_id IS NOT NULL OR coalesce((SELECT true FROM booking_therapists bt WHERE bt.booking_id = b.id LIMIT 1), false) AS has_staff
    FROM bookings b
    WHERE b.branch_id = ANY (p_branch_ids) AND b.date <= v_today
      AND (b.status IN ('Pending', 'Confirmed', 'In-Progress') OR (b.status = 'Completed' AND b.payment_status <> 'paid') OR b.discount_status = 'pending')
  ), c AS MATERIALIZED (
    SELECT c0.*, public._screen_need_kind(c0.status, c0.discount_status, c0.payment_status, c0.final_amount, c0.paid, c0.date, c0.start_time, c0.end_time, c0.created_at, c0.has_staff, v_now, v_today) AS kind
    FROM c0
  ), n AS MATERIALIZED (
    SELECT c.*, br.name AS branch_name,
      CASE WHEN c.kind IN ('discount', 'unconfirmed') THEN c.created_at
           WHEN c.kind = 'unassigned' THEN ((c.date + c.start_time) AT TIME ZONE 'Asia/Kathmandu')
           ELSE ((c.date + coalesce(c.end_time, c.start_time)) AT TIME ZONE 'Asia/Kathmandu') END AS since_ts
    FROM c JOIN branches br ON br.id = c.branch_id WHERE c.kind IS NOT NULL
  ), w AS MATERIALIZED (
    SELECT n.*, CASE WHEN n.since_ts IS NULL THEN 0 ELSE greatest(0, round(extract(epoch FROM (v_now - n.since_ts)) / 60))::int END AS wait_min,
           (extract(epoch FROM n.since_ts) * 1000)::bigint AS since_ms,
           CASE WHEN n.kind = 'owed' THEN greatest(coalesce(n.final_amount, 0) - n.paid, 0) END AS amount_due
    FROM n
  ), ranked AS (
    SELECT w.*, row_number() OVER (PARTITION BY w.kind ORDER BY w.wait_min DESC, w.date, w.start_time, w.id) AS rk FROM w WHERE w.kind IN ('owed', 'unconfirmed', 'unassigned', 'discount')
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM w),
    'counts', jsonb_build_object('discount', (SELECT count(*) FROM w WHERE kind = 'discount'), 'owed', (SELECT count(*) FROM w WHERE kind = 'owed'),
        'not_closed', (SELECT count(*) FROM w WHERE kind = 'not_closed'), 'unconfirmed', (SELECT count(*) FROM w WHERE kind = 'unconfirmed'), 'unassigned', (SELECT count(*) FROM w WHERE kind = 'unassigned')),
    'oldest_not_closed', (SELECT min(date) FROM w WHERE kind = 'not_closed'),
    'by_branch', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', x.branch_id, 'branch_name', x.branch_name, 'total', x.total, 'counts', x.counts) ORDER BY x.total DESC, x.branch_name) FROM (
        SELECT branch_id, branch_name, count(*) AS total, jsonb_build_object('discount', count(*) FILTER (WHERE kind = 'discount'), 'owed', count(*) FILTER (WHERE kind = 'owed'),
          'not_closed', count(*) FILTER (WHERE kind = 'not_closed'), 'unconfirmed', count(*) FILTER (WHERE kind = 'unconfirmed'), 'unassigned', count(*) FILTER (WHERE kind = 'unassigned')) AS counts
        FROM w GROUP BY branch_id, branch_name) x), '[]'::jsonb),
    'waiting', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', y.branch_id, 'branch_name', y.branch_name, 'kind', y.kind, 'count', y.cnt, 'amount', y.amount, 'oldest_date', y.oldest,
        'since_ms', y.since_ms, 'max_wait_min', y.max_wait) ORDER BY y.branch_name, y.kind) FROM (
        SELECT branch_id, branch_name, kind, count(*) AS cnt, CASE WHEN kind = 'owed' THEN sum(amount_due) END AS amount, min(date) AS oldest, min(since_ms) AS since_ms, max(wait_min) AS max_wait
        FROM w WHERE kind IN ('owed', 'not_closed', 'unconfirmed', 'unassigned') GROUP BY branch_id, branch_name, kind) y), '[]'::jsonb),
    -- ZNLY-544: the discounts the CALLER can approve, by the header's rule (fetchPendingDiscounts): pending, routed to me, not locked, any date. Oldest first, cap 200.
    'discounts', coalesce((SELECT jsonb_agg(public._dashboard_screen_need_row(d.id, 'discount', (extract(epoch FROM d.created_at) * 1000)::bigint,
          greatest(0, round(extract(epoch FROM (v_now - d.created_at)) / 60))::int, NULL, NULL, br.name, d.discount_requested_by) ORDER BY d.created_at, d.id)
        FROM (SELECT b.id, b.branch_id, b.created_at, b.discount_requested_by FROM bookings b
               WHERE b.branch_id = ANY (p_branch_ids) AND b.discount_status = 'pending' AND b.discount_requested_to = auth.uid() AND b.is_locked = false
               ORDER BY b.created_at, b.id LIMIT 200) d JOIN branches br ON br.id = d.branch_id), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(public._dashboard_screen_need_row(r.id, r.kind, r.since_ms, r.wait_min, r.amount_due, r.paid, r.branch_name, r.discount_requested_by) ORDER BY r.date, r.start_time, r.id)
        FROM ranked r WHERE r.kind <> 'discount' AND r.rk <= v_lim), '[]'::jsonb)
  ) INTO v_needs;

  RETURN jsonb_build_object('today', v_today, 'hours', v_hours, 'first_booking_date', v_first, 'needs', v_needs);
END;
$function$;

CREATE OR REPLACE FUNCTION public.merge_customers(p_canonical_id uuid, p_duplicate_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role       user_role;
  v_org_can    uuid;
  v_org_dup    uuid;
  v_dup_row    jsonb;
  v_nphone     text;
  v_can_branch uuid;
BEGIN
  IF p_canonical_id = p_duplicate_id THEN
    RAISE EXCEPTION 'merge_customers: canonical and duplicate are the same customer';
  END IF;

  v_role := get_user_role();
  IF v_role NOT IN ('manager', 'admin') THEN
    RAISE EXCEPTION 'merge_customers: requires manager or admin role';
  END IF;

  SELECT org_id INTO v_org_can FROM public.customers WHERE id = p_canonical_id;
  SELECT org_id INTO v_org_dup FROM public.customers WHERE id = p_duplicate_id;

  IF v_org_can IS NULL OR v_org_dup IS NULL THEN
    RAISE EXCEPTION 'merge_customers: canonical or duplicate customer not found';
  END IF;
  IF v_org_can <> v_org_dup THEN
    RAISE EXCEPTION 'merge_customers: canonical and duplicate belong to different orgs';
  END IF;
  IF v_org_can <> get_user_org_id() THEN
    RAISE EXCEPTION 'merge_customers: not authorized for this organization';
  END IF;

  SELECT to_jsonb(c) INTO v_dup_row FROM public.customers c WHERE c.id = p_duplicate_id;
  v_nphone := public.normalize_phone_e164((v_dup_row->>'phone'));

  -- Repoint every table that references customers.id. Order doesn't matter for FK
  -- validity (none of these reference each other), but outreach_messages is CASCADE —
  -- it MUST be repointed before the delete below, or its rows for the duplicate would be
  -- silently deleted instead of preserved.
  UPDATE public.bookings SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.customer_accounts SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.customer_referral_credits SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.customer_referral_debits SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.customer_referrals SET referring_customer_id = p_canonical_id WHERE referring_customer_id = p_duplicate_id;
  UPDATE public.customer_referrals SET referred_customer_id = p_canonical_id WHERE referred_customer_id = p_duplicate_id;
  UPDATE public.memberships SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.outreach_messages SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.vouchers SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.packages SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.product_sales SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  -- class waitlist: moved too; an entry that is now a second one, or for a class they are already booked in, comes off the list
  UPDATE public.class_waitlist SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.class_waitlist w SET status = 'removed', closed_at = now()
   WHERE w.customer_id = p_canonical_id AND w.status = 'waiting'
     AND (EXISTS (SELECT 1 FROM public.class_waitlist w2 WHERE w2.class_session_id = w.class_session_id AND w2.customer_id = p_canonical_id
                    AND w2.status = 'waiting' AND (w2.created_at, w2.id) < (w.created_at, w.id))
          OR EXISTS (SELECT 1 FROM public.bookings b WHERE b.class_session_id = w.class_session_id AND b.customer_id = p_canonical_id
                       AND b.status NOT IN ('Cancelled', 'No Show')));

  -- Coalesce nullable fields onto the canonical row (extends migration-035's
  -- email/notes coalesce with gender and date_of_birth, which didn't exist in April).
  UPDATE public.customers can
     SET email         = COALESCE(can.email, dup.email),
         notes         = COALESCE(can.notes, dup.notes),
         gender        = COALESCE(can.gender, dup.gender),
         date_of_birth = COALESCE(can.date_of_birth, dup.date_of_birth)
    FROM public.customers dup
   WHERE can.id = p_canonical_id AND dup.id = p_duplicate_id;

  -- Snapshot before delete.
  INSERT INTO public.customer_merge_log (merged_id, canonical_id, org_id, nphone, merged_row)
  VALUES (p_duplicate_id, p_canonical_id, v_org_dup, v_nphone, v_dup_row);

  SELECT branch_id INTO v_can_branch FROM public.customers WHERE id = p_canonical_id;
  INSERT INTO public.audit_logs (branch_id, table_name, record_id, action_type, old_data, new_data, changed_by)
  VALUES (
    v_can_branch, 'customers', p_canonical_id, 'MERGE',
    NULL,
    jsonb_build_object('merged_customer_id', p_duplicate_id, 'merged_customer_name', v_dup_row->>'full_name', 'merged_customer_phone', v_dup_row->>'phone'),
    auth.uid()
  );

  DELETE FROM public.customers WHERE id = p_duplicate_id;

  IF EXISTS (SELECT 1 FROM public.customers WHERE id = p_duplicate_id) THEN
    RAISE EXCEPTION 'merge_customers: duplicate row % still present after delete', p_duplicate_id;
  END IF;
END;
$function$;

-- The customer's bill link: 'classSpot' lets the bill print a kept payment as charged, as the staff's bill does (from migration 436).
CREATE OR REPLACE FUNCTION public.get_public_bill(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  l record; v_ids uuid[]; v_fp text; v_first record; v_org record; v_branch record; v_inv jsonb; v_updated timestamptz;
BEGIN
  IF p_token IS NULL OR length(p_token) < 32 THEN RETURN jsonb_build_object('active', false); END IF;
  SELECT * INTO l FROM public.bill_links WHERE token = p_token;
  IF NOT FOUND THEN RETURN jsonb_build_object('active', false); END IF;
  SELECT o.name, o.logo_url, o.settings->>'billing_footer_text' AS footer INTO v_org FROM public.organizations o WHERE o.id = l.org_id;
  IF NOT l.active THEN RETURN jsonb_build_object('active', false, 'businessName', v_org.name); END IF;

  v_ids := CASE WHEN l.visit_id IS NOT NULL THEN ARRAY(SELECT x.id FROM public.bookings x WHERE x.visit_id = l.visit_id) ELSE l.booking_ids END;

  -- "Updated": the money changed since the last time anyone looked
  v_fp := public._bill_fingerprint(v_ids);
  IF v_fp <> l.fingerprint THEN
    UPDATE public.bill_links SET fingerprint = v_fp, updated_at = now() WHERE token = p_token;
    v_updated := now();
  ELSE v_updated := l.updated_at; END IF;

  SELECT b.customer_name, b.customer_phone, b.branch_id INTO v_first FROM public.bookings b WHERE b.id = ANY (v_ids) ORDER BY b.start_time, b.booking_number LIMIT 1;
  SELECT br.name, br.address, br.phone INTO v_branch FROM public.branches br WHERE br.id = v_first.branch_id;
  -- The frozen tax invoice only belongs to a bill of ONE booking (an invoiced booking is its own bill, as in share_bill). Only what the bill prints: no internal ids.
  IF cardinality(v_ids) = 1 THEN
    SELECT (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(to_jsonb(i)) e WHERE e.key !~ '(^id$|_id$|^issued_by$)') INTO v_inv FROM public.invoices i WHERE i.booking_id = v_ids[1];
    IF v_inv IS NOT NULL THEN v_inv := jsonb_set(v_inv, '{buyer_phone}', to_jsonb(public._bill_mask_phone(v_inv->>'buyer_phone'))); END IF;   -- masked on the public page too
  END IF;

  RETURN jsonb_build_object(
    'active', true,
    'billNumber', l.bill_number,
    'createdAt', l.created_at,
    'updatedAt', v_updated,
    'org', jsonb_build_object('name', v_org.name, 'logoUrl', v_org.logo_url, 'footer', COALESCE(v_org.footer, '')),
    'branch', jsonb_build_object('name', v_branch.name, 'address', v_branch.address, 'phone', v_branch.phone),
    'customer', jsonb_build_object('name', v_first.customer_name, 'phone', public._bill_mask_phone(v_first.customer_phone)),
    'invoice', v_inv,
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', b.id, 'visitId', b.visit_id, 'bookingNumber', b.booking_number, 'date', b.date, 'startTime', b.start_time, 'endTime', b.end_time,
        'status', b.status, 'classSpot', b.class_session_id IS NOT NULL, 'service', COALESCE(s.name, b.service_name_snapshot, 'Service'),
        'staff', public._bill_short_name(COALESCE(t.name, b.therapist_name_snapshot)),
        'base', COALESCE(b.base_amount, 0), 'discount', COALESCE(b.discount_amount, 0), 'final', COALESCE(b.final_amount, 0),
        'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object('amount', p.amount, 'mode', p.payment_mode, 'at', p.created_at) ORDER BY p.created_at) FROM payments p WHERE p.booking_id = b.id), '[]'::jsonb),
        'refunds', COALESCE((SELECT jsonb_agg(jsonb_build_object('amount', r.amount, 'at', r.created_at) ORDER BY r.created_at) FROM payment_refunds r WHERE r.booking_id = b.id), '[]'::jsonb),
        'tip', COALESCE((SELECT sum(bt.amount) FROM booking_tips bt WHERE bt.booking_id = b.id), 0)
      ) ORDER BY b.start_time, b.booking_number)
      FROM bookings b LEFT JOIN services s ON s.id = b.service_id LEFT JOIN therapists t ON t.id = b.therapist_id WHERE b.id = ANY (v_ids)), '[]'::jsonb),
    'products', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('bookingId', ps.booking_id,
        'name', ps.product_name || CASE WHEN ps.variant_name IS NOT NULL THEN ' · ' || ps.variant_name ELSE '' END,
        'qty', ps.quantity, 'amount', ps.total_amount,
        'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object('amount', x.amount, 'mode', x.payment_mode, 'at', x.created_at)) FROM product_sale_payments x WHERE x.sale_id = ps.id), '[]'::jsonb)))
      FROM product_sales ps WHERE ps.booking_id = ANY (v_ids) AND ps.refunded_at IS NULL), '[]'::jsonb)
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';

INSERT INTO public.schema_migrations (version, name)
VALUES ('547', 'class-spots')
ON CONFLICT (version) DO NOTHING;

COMMIT;
