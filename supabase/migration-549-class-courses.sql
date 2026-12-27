-- Migration 549: fitness studios, Part 1 PR 4 -- full courses: a class with a set number of dates, sold as one and paid once.
-- A place in a course is a class pack (migration 548) that works only for that course: one spot and one redemption for every date left.
-- Replaced functions start from their newest definition: class_create, class_extend_all (546), class_change, class_change_weekly, get_class_sessions, class_wait_add (547),
-- copy_pack_classes, guard_pack_redemption, _class_pack_problem, class_pack_type_save, _class_end, _class_add_spot, class_book, class_cancel_spot, get_class,
-- class_give_back, _sales_rows (548) and the view package_balances (141).
-- g2-ok: _sales_rows is a SQL function as in 548 (only two labels change); every new jsonb function here is plpgsql + force_custom_plan.
-- Applied: stage <pending> / prod <pending>.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- tables and columns
-- The package type of a course. It is sold only through course_enrol and shown in no list of packs.
ALTER TABLE public.package_types ADD COLUMN IF NOT EXISTS is_course boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.class_courses (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  branch_id       uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  package_type_id uuid NOT NULL UNIQUE REFERENCES public.package_types(id),
  name            text NOT NULL,
  price           numeric(10,2) NOT NULL CHECK (price > 0),
  allow_makeups   boolean NOT NULL DEFAULT false,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_class_courses_branch ON public.class_courses (branch_id);

-- NULL = sold class by class. Fixed when the class is created.
ALTER TABLE public.class_schedules ADD COLUMN IF NOT EXISTS course_id uuid REFERENCES public.class_courses(id);
ALTER TABLE public.class_sessions ADD COLUMN IF NOT EXISTS course_id uuid REFERENCES public.class_courses(id);
ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS course_id uuid REFERENCES public.class_courses(id);
CREATE INDEX IF NOT EXISTS idx_class_schedules_course ON public.class_schedules (course_id) WHERE course_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_class_sessions_course ON public.class_sessions (course_id) WHERE course_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_packages_course ON public.packages (course_id) WHERE course_id IS NOT NULL;

ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS course_left_at timestamptz;
ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS client_request_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS idx_packages_client_request ON public.packages (client_request_id) WHERE client_request_id IS NOT NULL;

-- The cancelled date this class makes up. Unique: a cancelled date is made up once.
ALTER TABLE public.class_sessions ADD COLUMN IF NOT EXISTS makes_up uuid REFERENCES public.class_sessions(id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_class_sessions_makes_up ON public.class_sessions (makes_up) WHERE makes_up IS NOT NULL;
-- The missed spot this redemption came from. Set = a make-up class, which is never made up again.
ALTER TABLE public.package_redemptions ADD COLUMN IF NOT EXISTS makeup_of uuid REFERENCES public.bookings(id);
CREATE INDEX IF NOT EXISTS idx_package_redemptions_makeup ON public.package_redemptions (makeup_of) WHERE makeup_of IS NOT NULL;

ALTER TABLE public.class_courses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.class_courses FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.class_courses FROM authenticated;
GRANT SELECT ON public.class_courses TO authenticated;
CREATE OR REPLACE TRIGGER "_00_view_only" BEFORE INSERT OR UPDATE OR DELETE ON public.class_courses FOR EACH ROW EXECUTE FUNCTION public.refuse_view_only();
-- The rule of class_schedules; an own-only login sees the courses it teaches. No write policies.
DROP POLICY IF EXISTS "Staff read branch class courses" ON public.class_courses;
CREATE POLICY "Staff read branch class courses" ON public.class_courses FOR SELECT TO authenticated USING (
  (SELECT public.get_user_role()) IN ('staff', 'manager', 'admin', 'admin_viewer')
  AND (branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])
       OR ((SELECT public.get_user_role()) IN ('admin', 'admin_viewer') AND org_id = (SELECT public.get_user_org_id())))
  AND (NOT (SELECT public.is_own_bookings_only())
       OR EXISTS (SELECT 1 FROM public.class_sessions c WHERE c.course_id = class_courses.id AND c.therapist_id = (SELECT public.current_therapist_id()))));

-- A course books every date at the sale, so its later dates count as left until their day. Packages that are not a course read as before.
CREATE OR REPLACE VIEW public.package_balances WITH (security_invoker = true) AS
 SELECT p.id AS package_id,
    p.org_id,
    p.branch_id,
    p.package_type_id,
    p.service_id,
    p.customer_id,
    p.guest_name,
    p.guest_info,
    p.expiry_date,
    p.sessions_total,
    u.used AS sessions_used,
    p.sessions_total - u.used AS sessions_remaining,
        CASE
            WHEN p.expiry_date < (now() AT TIME ZONE 'Asia/Kathmandu'::text)::date AND (p.sessions_total - u.used) > 0 THEN 'expired'::text
            WHEN u.used = 0 THEN 'unused'::text
            WHEN (p.sessions_total - u.used) <= 0 THEN 'fully_redeemed'::text
            ELSE 'partially_used'::text
        END AS status,
    r.last_redeemed_date
   FROM public.packages p
     LEFT JOIN ( SELECT package_redemptions.package_id,
            count(*) AS sessions_used,
            max(package_redemptions.redeemed_date) AS last_redeemed_date
           FROM public.package_redemptions
          GROUP BY package_redemptions.package_id) r ON r.package_id = p.id
     CROSS JOIN LATERAL ( SELECT COALESCE(r.sessions_used, 0::bigint) -
                CASE WHEN p.course_id IS NULL THEN 0::bigint
                     ELSE ( SELECT count(*) FROM public.package_redemptions x JOIN public.bookings b ON b.id = x.booking_id
                             WHERE x.package_id = p.id AND b.status = 'Confirmed' AND b.date > (now() AT TIME ZONE 'Asia/Kathmandu'::text)::date)
                END AS used) u;

-- ---------------------------------------------------------------- guards of 548, now with courses
CREATE OR REPLACE FUNCTION public.copy_pack_classes()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  SELECT service_ids INTO NEW.service_ids FROM public.package_types WHERE id = NEW.package_type_id;
  SELECT id INTO NEW.course_id FROM public.class_courses WHERE package_type_id = NEW.package_type_id;
  -- course_enrol raises the flag: selling a course any other way would take the money and book nothing
  IF NEW.course_id IS NOT NULL AND current_setting('app.course_sale', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'COURSE_ONLY: Add the customer to the full course from its class in the calendar.';
  END IF;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.copy_pack_classes() FROM PUBLIC, anon, authenticated;

-- Only INSERT is checked, so _course_move_class (make-ups) is the one way a course place pays for another class.
CREATE OR REPLACE FUNCTION public.guard_pack_redemption()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE pk public.packages%ROWTYPE; b public.bookings%ROWTYPE; v_course uuid;
BEGIN
  SELECT * INTO pk FROM public.packages WHERE id = NEW.package_id;
  SELECT * INTO b FROM public.bookings WHERE id = NEW.booking_id;
  SELECT course_id INTO v_course FROM public.class_sessions WHERE id = b.class_session_id;
  IF pk.course_id IS DISTINCT FROM v_course THEN
    RAISE EXCEPTION 'PACK_CLASS_ONLY: A full course is paid with its own place only, and that place pays for nothing else.';
  END IF;
  IF pk.service_ids IS NULL THEN RETURN NEW; END IF;
  IF b.class_session_id IS NULL OR b.status IN ('Cancelled', 'No Show') OR (b.service_id = ANY (pk.service_ids)) IS NOT TRUE
     OR (b.customer_id = pk.customer_id) IS NOT TRUE
     OR EXISTS (SELECT 1 FROM public.package_redemptions WHERE booking_id = b.id)
     OR EXISTS (SELECT 1 FROM public.payments WHERE booking_id = b.id) THEN
    RAISE EXCEPTION 'PACK_CLASS_ONLY: This pack can only pay for its own classes, once, for the customer who bought it.';
  END IF;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.guard_pack_redemption() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._class_pack_problem(c public.class_sessions, pk public.packages, p_customer uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  RETURN CASE
    WHEN pk.service_ids IS NULL OR (c.service_id = ANY (pk.service_ids)) IS NOT TRUE OR pk.course_id IS DISTINCT FROM c.course_id THEN 'PACK_WRONG_CLASS: This pack does not work for this class.'
    WHEN (pk.customer_id = p_customer) IS NOT TRUE THEN 'PACK_WRONG_CUSTOMER: This pack belongs to another customer.'
    WHEN pk.expiry_date < c.date THEN 'PACK_EXPIRED: This pack ends before the day of this class.'
    WHEN (SELECT count(*) FROM public.package_redemptions WHERE package_id = pk.id) >= pk.sessions_total THEN 'PACK_USED_UP: This pack has no classes left.'
  END;
END $f$;
REVOKE ALL ON FUNCTION public._class_pack_problem(public.class_sessions, public.packages, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.class_pack_type_save(
  p_id uuid, p_name text, p_service_ids uuid[], p_sessions integer, p_price numeric, p_days integer, p_active boolean DEFAULT true)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE v_org uuid := public.get_user_org_id(); v_ids uuid[] := ARRAY(SELECT DISTINCT unnest(p_service_ids)); v_id uuid;
BEGIN
  IF public.get_user_role() IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'NOT_ALLOWED: Only an admin can change packs.' USING ERRCODE = 'PT403'; END IF;
  IF btrim(COALESCE(p_name, '')) = '' THEN RAISE EXCEPTION 'NAME_REQUIRED: Enter a name.'; END IF;
  IF cardinality(v_ids) = 0 THEN RAISE EXCEPTION 'CLASSES_REQUIRED: Pick at least one class.'; END IF;
  IF (SELECT count(*) FROM public.services WHERE id = ANY (v_ids) AND org_id = v_org AND is_class) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'CLASS_NOT_FOUND: A pack works for group classes of this business only.';
  END IF;
  IF p_sessions IS NULL OR p_sessions <= 0 THEN RAISE EXCEPTION 'SESSIONS_INVALID: Enter how many classes are in the pack.'; END IF;
  IF p_price IS NULL OR p_price < 0 THEN RAISE EXCEPTION 'PRICE_INVALID: Enter a price.'; END IF;
  IF p_days IS NULL OR p_days <= 0 THEN RAISE EXCEPTION 'DAYS_INVALID: Enter how many days it is valid.'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.package_types (org_id, name, service_ids, default_sessions, standard_price, validity_days, is_active)
    VALUES (v_org, btrim(p_name), v_ids, p_sessions, p_price, p_days, COALESCE(p_active, true)) RETURNING id INTO v_id;
  ELSE
    UPDATE public.package_types SET name = btrim(p_name), service_ids = v_ids, default_sessions = p_sessions, standard_price = p_price,
           validity_days = p_days, is_active = COALESCE(p_active, is_active)
     WHERE id = p_id AND org_id = v_org AND service_ids IS NOT NULL AND NOT is_course RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'PACK_NOT_FOUND: This pack was not found.'; END IF;
  END IF;
  RETURN v_id;
END $f$;
REVOKE ALL ON FUNCTION public.class_pack_type_save(uuid, text, uuid[], integer, numeric, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_pack_type_save(uuid, text, uuid[], integer, numeric, integer, boolean) TO authenticated;

-- ---------------------------------------------------------------- helpers
-- The dates someone joining now is booked into, in date order. p_session: the class staff join from, which may be running or not closed yet.
CREATE OR REPLACE FUNCTION public._course_left(p_course uuid, p_session uuid)
RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  RETURN ARRAY(SELECT id FROM public.class_sessions
                WHERE course_id = p_course AND status = 'open'
                  AND start_datetime >= LEAST(now(), (SELECT start_datetime FROM public.class_sessions WHERE id = p_session AND course_id = p_course AND status = 'open'))
                ORDER BY start_datetime, id);
END $f$;
REVOKE ALL ON FUNCTION public._course_left(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Where "Extend the course" puts a cancelled class: its weekday and time, the first such date after the course ends that has not passed.
CREATE OR REPLACE FUNCTION public._course_extend_date(c public.class_sessions)
RETURNS date
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE v_end date := (SELECT GREATEST(max(date), max(slot_date)) FROM public.class_sessions WHERE course_id = c.course_id);
BEGIN
  RETURN (SELECT min(g::date) FROM generate_series(GREATEST(v_end + 1, (now() AT TIME ZONE 'Asia/Kathmandu')::date), GREATEST(v_end, (now() AT TIME ZONE 'Asia/Kathmandu')::date) + 8, interval '1 day') g
           WHERE EXTRACT(DOW FROM g) = EXTRACT(DOW FROM c.slot_date) AND ((g::date + c.start_time) AT TIME ZONE 'Asia/Kathmandu') > now());
END $f$;
REVOKE ALL ON FUNCTION public._course_extend_date(public.class_sessions) FROM PUBLIC, anon, authenticated;

-- Moves the redemption of one spot to another, with an audit row: to a make-up class, or back when the studio cancels that class.
CREATE OR REPLACE FUNCTION public._course_move_class(p_from uuid, p_to uuid, p_makeup_of uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE v_old public.package_redemptions%ROWTYPE; v_new public.package_redemptions%ROWTYPE;
BEGIN
  SELECT * INTO v_old FROM public.package_redemptions WHERE booking_id = p_from AND (p_makeup_of IS NULL OR makeup_of IS NULL) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MAKEUP_USED: This class was already made up.'; END IF;
  UPDATE public.package_redemptions SET booking_id = p_to, makeup_of = p_makeup_of, branch_id = (SELECT branch_id FROM public.bookings WHERE id = p_to)
   WHERE id = v_old.id RETURNING * INTO v_new;
  INSERT INTO public.audit_logs (branch_id, table_name, record_id, action_type, old_data, new_data, changed_by, reason)
  VALUES (v_new.branch_id, 'package_redemptions', v_old.id, 'ADMIN_CORRECTION', to_jsonb(v_old), to_jsonb(v_new), auth.uid(), p_reason);
END $f$;
REVOKE ALL ON FUNCTION public._course_move_class(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- A course class moved past the last valid day of the course's packs: they stay valid to its new date. Never lowers it.
CREATE OR REPLACE FUNCTION public._course_raise_expiry(p_moved uuid[])
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE
  v_course uuid;
  v_last date;
BEGIN
  -- one change only ever moves classes of one weekly line, so of one course
  SELECT course_id, max(date) INTO v_course, v_last FROM public.class_sessions WHERE id = ANY (p_moved) AND course_id IS NOT NULL GROUP BY course_id;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM public.packages WHERE course_id = v_course ORDER BY id FOR UPDATE;
  UPDATE public.packages SET expiry_date = v_last WHERE course_id = v_course AND course_left_at IS NULL AND expiry_date < v_last;
END $f$;
REVOKE ALL ON FUNCTION public._course_raise_expiry(uuid[]) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- the class functions of 546 to 548, now with courses
DROP FUNCTION IF EXISTS public.class_create(uuid, uuid, integer[], date, date, time, uuid, uuid, integer, date, boolean);
DROP FUNCTION IF EXISTS public._class_add_spot(public.class_sessions, uuid, text, uuid, uuid);

-- p_course_price set = a full course: every date is made at once, with the course and its own package type.
CREATE OR REPLACE FUNCTION public.class_create(
  p_branch uuid, p_service uuid, p_weekdays integer[], p_starts_on date, p_date date, p_start time,
  p_therapist uuid, p_room uuid, p_spots integer, p_ends_on date DEFAULT NULL, p_skip_clashes boolean DEFAULT false,
  p_course_price numeric DEFAULT NULL, p_allow_makeups boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
  v_weekly boolean := p_weekdays IS NOT NULL;
  v_org uuid;
  v_minutes int;
  v_dates date[];
  v_problems jsonb := '{}'::jsonb;
  v_clashes jsonb := '[]'::jsonb;
  v_reason text;
  v_series uuid := gen_random_uuid();
  v_schedule uuid;
  v_type uuid;
  v_course uuid;
  v_created int := 0;
  d date;
  w int;
BEGIN
  IF public._can_manage_branch(p_branch) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_ALLOWED: Only a manager or admin of this location can add classes.' USING ERRCODE = 'PT403';
  END IF;
  IF v_weekly = (p_date IS NOT NULL) THEN RAISE EXCEPTION 'DATES_INVALID: Pick weekdays or one date.'; END IF;
  IF p_course_price IS NOT NULL AND (NOT v_weekly OR p_ends_on IS NULL) THEN RAISE EXCEPTION 'COURSE_DATES_REQUIRED: A full course needs class days and a last date.'; END IF;
  IF round(p_course_price, 2) <= 0 THEN RAISE EXCEPTION 'PRICE_INVALID: The course price must be more than 0.'; END IF;
  v_minutes := public._class_validate(p_branch, p_service, p_therapist, p_room, p_start, p_spots);
  SELECT org_id INTO v_org FROM public.branches WHERE id = p_branch;
  IF NOT EXISTS (SELECT 1 FROM public.services WHERE id = p_service AND is_active) THEN
    RAISE EXCEPTION 'CLASS_TYPE_INACTIVE: This class type is switched off.';
  END IF;

  IF v_weekly THEN
    IF cardinality(p_weekdays) = 0 OR EXISTS (SELECT 1 FROM unnest(p_weekdays) x WHERE x IS NULL OR x < 0 OR x > 6) THEN
      RAISE EXCEPTION 'DATES_INVALID: Pick at least one weekday.';
    END IF;
    IF p_starts_on IS NULL OR p_starts_on < v_today OR p_starts_on > v_today + 365 THEN
      RAISE EXCEPTION 'START_DATE_INVALID: Pick a first day from today to one year ahead.';
    END IF;
    IF p_ends_on IS NOT NULL AND p_ends_on > (p_starts_on + interval '1 year')::date THEN
      RAISE EXCEPTION 'END_DATE_INVALID: A class can run at most one year ahead.';
    END IF;
    SELECT array_agg(g::date ORDER BY g) INTO v_dates
      -- a course is sold whole, so all its dates exist from the start
      FROM generate_series(p_starts_on, LEAST(CASE WHEN p_course_price IS NULL THEN p_starts_on + 55 END, p_ends_on), interval '1 day') g
     WHERE EXTRACT(DOW FROM g)::int = ANY (p_weekdays)
       AND ((g::date + p_start) AT TIME ZONE 'Asia/Kathmandu') > now();
    IF v_dates IS NULL THEN RAISE EXCEPTION 'END_DATE_INVALID: The last day is before the first class.'; END IF;
  ELSE
    IF p_date < v_today OR ((p_date + p_start) AT TIME ZONE 'Asia/Kathmandu') <= now() THEN
      RAISE EXCEPTION 'DATE_PASSED: That time has passed.';
    END IF;
    v_dates := ARRAY[p_date];
  END IF;

  PERFORM public._class_lock(p_branch, v_dates);

  FOREACH d IN ARRAY v_dates LOOP
    v_reason := public._class_problem(p_branch, p_service, p_therapist, p_room, d, p_start, v_minutes);
    IF v_reason IS NOT NULL THEN
      v_problems := v_problems || jsonb_build_object(d::text, v_reason);
      v_clashes := v_clashes || jsonb_build_object('date', d, 'reason', v_reason);
    END IF;
  END LOOP;
  IF jsonb_array_length(v_clashes) > 0 AND NOT COALESCE(p_skip_clashes, false) THEN
    RETURN jsonb_build_object('success', false, 'clashes', v_clashes, 'total', cardinality(v_dates));
  END IF;
  IF jsonb_array_length(v_clashes) = cardinality(v_dates) AND (NOT v_weekly OR p_ends_on IS NOT NULL) THEN
    RAISE EXCEPTION 'NO_FREE_DATES: None of those dates is free.';
  END IF;

  IF p_course_price IS NOT NULL THEN
    -- not active: an app version that does not know is_course must not offer it for sale either
    INSERT INTO public.package_types (org_id, name, service_ids, default_sessions, standard_price, is_active, is_course)
    SELECT v_org, s.name, ARRAY[p_service], cardinality(v_dates) - jsonb_array_length(v_clashes), round(p_course_price, 2), false, true
      FROM public.services s WHERE s.id = p_service RETURNING id INTO v_type;
    INSERT INTO public.class_courses (org_id, branch_id, package_type_id, name, price, allow_makeups, created_by)
    SELECT v_org, p_branch, v_type, name, standard_price, COALESCE(p_allow_makeups, false), auth.uid() FROM public.package_types WHERE id = v_type RETURNING id INTO v_course;
  END IF;

  FOREACH w IN ARRAY CASE WHEN v_weekly THEN ARRAY(SELECT DISTINCT x FROM unnest(p_weekdays) x ORDER BY 1) ELSE ARRAY[NULL::int] END LOOP
    v_schedule := NULL;
    IF v_weekly THEN
      INSERT INTO public.class_schedules (series_id, org_id, branch_id, service_id, weekday, start_time, therapist_id, room_id, spots, starts_on, ends_on, created_by, course_id)
      VALUES (v_series, v_org, p_branch, p_service, w, p_start, p_therapist, p_room, p_spots, p_starts_on, p_ends_on, auth.uid(), v_course)
      RETURNING id INTO v_schedule;
    END IF;
    FOREACH d IN ARRAY v_dates LOOP
      CONTINUE WHEN v_weekly AND EXTRACT(DOW FROM d)::int <> w;
      v_reason := v_problems ->> d::text;
      CONTINUE WHEN v_course IS NOT NULL AND v_reason IS NOT NULL;   -- a left out date was never part of the course, so there is nothing to make up
      INSERT INTO public.class_sessions (org_id, branch_id, schedule_id, slot_date, service_id, date, start_time, end_time,
        start_datetime, end_datetime, therapist_id, room_id, spots, status, cancel_reason, created_by, course_id)
      VALUES (v_org, p_branch, v_schedule, d, p_service, d, p_start, p_start + make_interval(mins => v_minutes),
        (d + p_start) AT TIME ZONE 'Asia/Kathmandu', ((d + p_start) AT TIME ZONE 'Asia/Kathmandu') + make_interval(mins => v_minutes),
        p_therapist, p_room, p_spots, CASE WHEN v_reason IS NULL THEN 'open' ELSE 'cancelled' END, v_reason, auth.uid(), v_course);
      IF v_reason IS NULL THEN v_created := v_created + 1; END IF;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('success', true, 'created', v_created, 'clashes', v_clashes, 'course_id', v_course);
END $f$;
REVOKE ALL ON FUNCTION public.class_create(uuid, uuid, integer[], date, date, time, uuid, uuid, integer, date, boolean, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_create(uuid, uuid, integer[], date, date, time, uuid, uuid, integer, date, boolean, numeric, boolean) TO authenticated;

-- Daily: keep 8 weeks of dates ahead. One bad schedule never stops the others. A course already has all its dates.
CREATE OR REPLACE FUNCTION public.class_extend_all()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
  s public.class_schedules%ROWTYPE;
  v_id uuid;
  v_branch uuid;
  v_dates date[];
  v_minutes int;
  v_reason text;
  v_added int := 0;
  d date;
BEGIN
  -- every lock first, branch by branch and in date order, so the job cannot deadlock a booking move
  FOR v_branch, v_dates IN
    SELECT x.branch_id, array_agg(g::date)
      FROM public.class_schedules x
     CROSS JOIN LATERAL generate_series(GREATEST(v_today, x.starts_on), LEAST(v_today + 55, x.ends_on), interval '1 day') g
     WHERE EXTRACT(DOW FROM g)::int = x.weekday AND x.course_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.class_sessions cs WHERE cs.schedule_id = x.id AND cs.slot_date = g::date)
     GROUP BY x.branch_id ORDER BY x.branch_id
  LOOP
    PERFORM public._class_lock(v_branch, v_dates);
  END LOOP;

  FOR v_id IN SELECT id FROM public.class_schedules WHERE course_id IS NULL AND (ends_on IS NULL OR ends_on >= v_today) ORDER BY id LOOP
    BEGIN
      SELECT * INTO s FROM public.class_schedules WHERE id = v_id FOR UPDATE;
      SELECT duration_minutes INTO v_minutes FROM public.services WHERE id = s.service_id;
      FOR d IN
        SELECT g::date FROM generate_series(GREATEST(v_today, s.starts_on), LEAST(v_today + 55, s.ends_on), interval '1 day') g
         WHERE EXTRACT(DOW FROM g)::int = s.weekday
      LOOP
        CONTINUE WHEN EXISTS (SELECT 1 FROM public.class_sessions WHERE schedule_id = s.id AND slot_date = d);
        CONTINUE WHEN ((d + s.start_time) AT TIME ZONE 'Asia/Kathmandu') <= now();
        v_reason := public._class_problem(s.branch_id, s.service_id, s.therapist_id, s.room_id, d, s.start_time, v_minutes);
        INSERT INTO public.class_sessions (org_id, branch_id, schedule_id, slot_date, service_id, date, start_time, end_time,
          start_datetime, end_datetime, therapist_id, room_id, spots, status, cancel_reason, created_by)
        VALUES (s.org_id, s.branch_id, s.id, d, s.service_id, d, s.start_time, s.start_time + make_interval(mins => v_minutes),
          (d + s.start_time) AT TIME ZONE 'Asia/Kathmandu', ((d + s.start_time) AT TIME ZONE 'Asia/Kathmandu') + make_interval(mins => v_minutes),
          s.therapist_id, s.room_id, s.spots, CASE WHEN v_reason IS NULL THEN 'open' ELSE 'cancelled' END, v_reason, s.created_by)
        ON CONFLICT (schedule_id, slot_date) DO NOTHING;
        v_added := v_added + 1;
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'class_extend_all: schedule % failed: %', v_id, SQLERRM;
    END;
  END LOOP;
  RETURN v_added;
END $f$;
REVOKE ALL ON FUNCTION public.class_extend_all() FROM PUBLIC, anon, authenticated;

-- One date. A moved course class also keeps the course's packs valid to its new date.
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
  IF v_moved THEN
    PERFORM public._class_move_spots(c.id);
    PERFORM public._course_raise_expiry(ARRAY[c.id]);
  END IF;
  RETURN jsonb_build_object('success', true, 'people', CASE WHEN v_moved THEN public._class_people(ARRAY[c.id]) ELSE '[]'::jsonb END);
END $f$;
REVOKE ALL ON FUNCTION public.class_change(uuid, date, time, uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_change(uuid, date, time, uuid, uuid, integer) TO authenticated;

-- NULL means "keep what each weekday and date has" (546). A changed weekday stays in its course.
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
      INSERT INTO public.class_schedules (series_id, line_id, org_id, branch_id, service_id, weekday, start_time, therapist_id, room_id, spots, starts_on, ends_on, created_by, course_id)
      VALUES (s.series_id, s.line_id, s.org_id, s.branch_id, s.service_id, v_weekday, COALESCE(p_start, s.start_time),
              COALESCE(p_therapist, s.therapist_id), COALESCE(p_room, s.room_id), COALESCE(p_spots, s.spots),
              GREATEST(v_from, s.starts_on) + v_shift, s.ends_on + v_shift, auth.uid(), s.course_id)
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
    PERFORM public._course_raise_expiry(v_moved_ids);   -- packs are locked last
  EXCEPTION WHEN SQLSTATE 'ZN001' THEN
    RETURN jsonb_build_object('success', false, 'clashes', v_clashes, 'total', cardinality(v_open));
  END;
  RETURN jsonb_build_object('success', true, 'changed', v_changed, 'clashes', v_clashes, 'people', public._class_people(v_moved_ids) || v_dropped);
END $f$;
REVOKE ALL ON FUNCTION public.class_change_weekly(uuid, boolean, integer, time, uuid, uuid, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_change_weekly(uuid, boolean, integer, time, uuid, uuid, integer, boolean) TO authenticated;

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
      'id', c.id, 'schedule_id', c.schedule_id, 'course_id', c.course_id, 'weekday', x.weekday, 'ends_on', x.ends_on, 'slot_date', c.slot_date,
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

CREATE OR REPLACE FUNCTION public.class_wait_add(
  p_session uuid, p_customer uuid DEFAULT NULL, p_name text DEFAULT NULL, p_phone text DEFAULT NULL, p_email text DEFAULT NULL,
  p_gender text DEFAULT NULL, p_request_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE c public.class_sessions; w public.class_waitlist%ROWTYPE; v_customer uuid;
BEGIN
  c := public._class_take(p_session, false);
  IF c.course_id IS NOT NULL THEN RAISE EXCEPTION 'COURSE_ONLY: This class is part of a full course, which has no waitlist.'; END IF;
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

-- Cancels these classes with everyone in them (paid people are refunded, pack classes go back) and empties their waitlists.
-- Returns who to call. The caller holds the day locks and the class rows.
CREATE OR REPLACE FUNCTION public._class_end(p_sessions uuid[], p_reason text, p_spot_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE v_people jsonb := public._class_people(p_sessions);
BEGIN
  -- a make-up class goes back to the class it made up, so it can be made up again
  PERFORM public._course_move_class(b.id, r.makeup_of, NULL, p_spot_reason)
     FROM public.bookings b JOIN public.package_redemptions r ON r.booking_id = b.id
    WHERE b.class_session_id = ANY (p_sessions) AND b.status NOT IN ('Cancelled', 'No Show') AND r.makeup_of IS NOT NULL;
  PERFORM public._class_return_pack(ARRAY(SELECT id FROM public.bookings WHERE class_session_id = ANY (p_sessions) AND status NOT IN ('Cancelled', 'No Show')), p_spot_reason);
  PERFORM set_config('app.class_write', 'on', true);
  UPDATE public.bookings SET status = 'Cancelled', cancellation_reason = p_spot_reason
   WHERE class_session_id = ANY (p_sessions) AND status NOT IN ('Cancelled', 'No Show');
  PERFORM set_config('app.class_write', 'off', true);
  UPDATE public.class_waitlist SET status = 'removed', closed_at = now() WHERE class_session_id = ANY (p_sessions) AND status = 'waiting';
  UPDATE public.class_sessions SET status = 'cancelled', cancel_reason = p_reason WHERE id = ANY (p_sessions) AND status = 'open';
  RETURN v_people;
END $f$;
REVOKE ALL ON FUNCTION public._class_end(uuid[], text, text) FROM PUBLIC, anon, authenticated;

-- The one place a spot is made, so every rule holds for all. p_customer NULL = a walk-in; p_package NULL = pays at the studio;
-- p_makeup = the missed spot of a course whose class moves here (course_makeup).
CREATE OR REPLACE FUNCTION public._class_add_spot(c public.class_sessions, p_customer uuid, p_walk_in_name text, p_request_id uuid, p_package uuid, p_makeup uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  cu public.customers%ROWTYPE;
  pk public.packages%ROWTYPE;
  v_label text := left(NULLIF(btrim(COALESCE(p_walk_in_name, '')), ''), 60);
  v_name text;
  v_price numeric;
  v_drop_ins boolean;
  v_need_phone boolean;
  v_id uuid;
  v_number text;
  v_problem text;
BEGIN
  IF c.status <> 'open' THEN RAISE EXCEPTION 'CLASS_NOT_OPEN: This class is closed, so no one can be added.'; END IF;
  IF public._class_day_closed(c.branch_id, c.date) THEN RAISE EXCEPTION 'DAY_LOCKED: This day has been closed, so no one can be added.'; END IF;
  SELECT class_drop_ins, require_customer_phone INTO v_drop_ins, v_need_phone FROM public.organizations WHERE id = c.org_id;
  IF p_package IS NOT NULL AND p_customer IS NULL THEN RAISE EXCEPTION 'PACK_NEEDS_CUSTOMER: Pick the customer this pack belongs to.'; END IF;
  IF NOT v_drop_ins AND p_package IS NULL THEN RAISE EXCEPTION 'DROP_INS_OFF: This studio does not sell drop-ins.'; END IF;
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

  IF p_package IS NOT NULL THEN
    -- the package row last, as in redeem_package_session; a refusal rolls the spot back
    SELECT * INTO pk FROM public.packages WHERE id = p_package AND org_id = c.org_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PACK_NOT_FOUND: This pack was not found.'; END IF;
    IF p_makeup IS NOT NULL THEN
      IF pk.course_left_at IS NOT NULL THEN RAISE EXCEPTION 'COURSE_LEFT: This person left the course, so its classes cannot be made up.'; END IF;
      PERFORM public._course_move_class(p_makeup, v_id, p_makeup, 'Make-up class');
    ELSE
      v_problem := public._class_pack_problem(c, pk, p_customer);
      IF v_problem IS NOT NULL THEN RAISE EXCEPTION '%', v_problem; END IF;
      INSERT INTO public.package_redemptions (package_id, org_id, branch_id, booking_id, guest_name_used_by, performed_by)
      VALUES (pk.id, c.org_id, c.branch_id, v_id, v_name, auth.uid());
    END IF;
  END IF;

  UPDATE public.class_waitlist SET status = 'booked', closed_at = now()
   WHERE class_session_id = c.id AND customer_id = p_customer AND status = 'waiting';
  RETURN jsonb_build_object('booking_id', v_id, 'booking_number', v_number, 'customer_id', p_customer);
END $f$;
REVOKE ALL ON FUNCTION public._class_add_spot(public.class_sessions, uuid, text, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.class_book(
  p_session uuid, p_customer uuid DEFAULT NULL, p_name text DEFAULT NULL, p_phone text DEFAULT NULL, p_email text DEFAULT NULL,
  p_gender text DEFAULT NULL, p_walk_in boolean DEFAULT false, p_request_id uuid DEFAULT NULL,
  p_package uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE c public.class_sessions; b public.bookings%ROWTYPE;
BEGIN
  c := public._class_take(p_session, false);
  IF c.course_id IS NOT NULL THEN RAISE EXCEPTION 'COURSE_ONLY: This class is part of a full course. Add them to the full course instead.'; END IF;
  IF p_request_id IS NOT NULL THEN
    SELECT * INTO b FROM public.bookings WHERE client_request_id = p_request_id;
    IF FOUND THEN
      IF b.class_session_id IS DISTINCT FROM c.id OR (p_customer IS NOT NULL AND b.customer_id IS DISTINCT FROM p_customer)
         OR (b.status NOT IN ('Cancelled', 'No Show')
             AND (SELECT r.package_id FROM public.package_redemptions r WHERE r.booking_id = b.id LIMIT 1) IS DISTINCT FROM p_package) THEN
        RAISE EXCEPTION 'REQUEST_ID_USED: This was already used for another booking. Try again.';
      END IF;
      RETURN jsonb_build_object('booking_id', b.id, 'booking_number', b.booking_number, 'customer_id', b.customer_id);
    END IF;
  END IF;
  RETURN public._class_add_spot(c,
    CASE WHEN COALESCE(p_walk_in, false) THEN NULL ELSE public._class_customer(c, p_customer, p_name, p_phone, p_email, p_gender) END,
    p_name, p_request_id, p_package);
END $f$;
REVOKE ALL ON FUNCTION public.class_book(uuid, uuid, text, text, text, text, boolean, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_book(uuid, uuid, text, text, text, text, boolean, uuid, uuid) TO authenticated;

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
  v_pack boolean;
  v_course boolean;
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
  v_pack := EXISTS (SELECT 1 FROM public.package_redemptions WHERE booking_id = b.id);
  -- a place in a full course is paid as a whole: the date is freed, and stays used
  v_course := EXISTS (SELECT 1 FROM public.package_redemptions r JOIN public.packages pk ON pk.id = r.package_id WHERE r.booking_id = b.id AND pk.course_id IS NOT NULL);
  v_paid := b.payment_status IN ('paid', 'partial') AND NOT v_pack;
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
  IF v_pack AND NOT v_late AND NOT v_course THEN PERFORM public._class_return_pack(ARRAY[b.id], 'Cancelled on time'); END IF;   -- late: the class stays used
  RETURN jsonb_build_object('success', true, 'late', v_late, 'kept', v_keep, 'refunded', v_paid AND NOT v_keep,
    'pack_returned', v_pack AND NOT v_late AND NOT v_course, 'pack_used', v_pack AND (v_late OR v_course), 'course', v_course,
    'waiting', (SELECT count(*) FROM public.class_waitlist WHERE class_session_id = c.id AND status = 'waiting'));
END $f$;
REVOKE ALL ON FUNCTION public.class_cancel_spot(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_cancel_spot(uuid, text, boolean) TO authenticated;

-- One class with its people and waitlist. The class itself comes from get_class_sessions, which also decides who may see it.
-- A cancelled spot stays listed only when money was taken, a pack class was used or it was made up, so the record does not vanish.
CREATE OR REPLACE FUNCTION public.get_class(p_session uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  c public.class_sessions%ROWTYPE;
  v_class jsonb;
  v_hide boolean := public.caller_hides_details();
  v_no_price boolean := public.caller_hides_prices();
  v_course jsonb;
BEGIN
  SELECT * INTO c FROM public.class_sessions WHERE id = p_session;
  IF FOUND THEN
    SELECT x INTO v_class FROM jsonb_array_elements(public.get_class_sessions(c.branch_id, c.date, c.date)) x WHERE x->>'id' = p_session::text;
  END IF;
  IF v_class IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED: You cannot see this class.' USING ERRCODE = 'PT403'; END IF;
  IF c.course_id IS NOT NULL THEN
    SELECT jsonb_build_object('id', co.id, 'name', co.name, 'allow_makeups', co.allow_makeups,
        'price', CASE WHEN v_no_price THEN NULL ELSE co.price END,
        'total', (SELECT count(*) FROM public.class_sessions WHERE course_id = co.id AND makes_up IS NULL),
        'left', cardinality(public._course_left(co.id, c.id)),
        'ends_on', (SELECT max(date) FROM public.class_sessions WHERE course_id = co.id AND status <> 'cancelled'),
        'made_up_on', (SELECT date FROM public.class_sessions WHERE makes_up = c.id),
        'extend_on', CASE WHEN c.status = 'cancelled' THEN public._course_extend_date(c) END)
      INTO v_course FROM public.class_courses co WHERE co.id = c.course_id;
  END IF;
  RETURN v_class || jsonb_build_object(
    'course', v_course,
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
        'pack', k.name, 'package_id', COALESCE(k.id, mk.package_id), 'course_pack', k.course_id IS NOT NULL, 'course_left', COALESCE(k.course_left_at, mk.course_left_at) IS NOT NULL,
        'course_due', CASE WHEN v_no_price OR k.course_id IS NULL THEN NULL ELSE GREATEST(k.final_amount - k.paid_amount, 0) END,
        'is_makeup', k.makeup_of IS NOT NULL, 'made_up_on', mk.date,
        'can_make_up', COALESCE(b.status IN ('Cancelled', 'No Show') AND k.course_id = c.course_id AND k.makeup_of IS NULL AND k.course_left_at IS NULL
                                AND (v_course->>'allow_makeups')::boolean, false),
        'due', CASE WHEN v_no_price THEN NULL WHEN b.status IN ('Cancelled', 'No Show') OR k.name IS NOT NULL THEN 0 ELSE GREATEST(b.final_amount - m.paid + m.refunded, 0) END)
        ORDER BY b.created_at, b.id)
      FROM public.bookings b
     CROSS JOIN LATERAL (SELECT
        COALESCE((SELECT sum(amount) FROM public.payments WHERE booking_id = b.id), 0) AS paid,
        COALESCE((SELECT sum(amount) FROM public.payment_refunds WHERE booking_id = b.id), 0) AS refunded) m
      LEFT JOIN LATERAL (SELECT t.name, pk.id, pk.course_id, pk.course_left_at, pk.final_amount, pk.paid_amount, r.makeup_of FROM public.package_redemptions r JOIN public.packages pk ON pk.id = r.package_id
        JOIN public.package_types t ON t.id = pk.package_type_id WHERE r.booking_id = b.id LIMIT 1) k ON true
      LEFT JOIN LATERAL (SELECT b2.date, r2.package_id, pk2.course_left_at FROM public.package_redemptions r2 JOIN public.bookings b2 ON b2.id = r2.booking_id
        JOIN public.packages pk2 ON pk2.id = r2.package_id WHERE r2.makeup_of = b.id LIMIT 1) mk ON true
     WHERE b.class_session_id = c.id AND (b.status <> 'Cancelled' OR m.paid > 0 OR k.name IS NOT NULL OR mk.date IS NOT NULL)), '[]'::jsonb),
    'waitlist', public._class_waiting(c.id));
END $f$;
REVOKE ALL ON FUNCTION public.get_class(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_class(uuid) TO authenticated;

-- A used class goes back to the pack after a late cancellation or a no-show. Asking twice changes nothing.
CREATE OR REPLACE FUNCTION public.class_give_back(p_booking uuid, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE v_session uuid; v_status text;
BEGIN
  SELECT class_session_id INTO v_session FROM public.bookings WHERE id = p_booking;
  PERFORM public._class_take(v_session, false);
  SELECT status::text INTO v_status FROM public.bookings WHERE id = p_booking FOR UPDATE;
  IF v_status NOT IN ('Cancelled', 'No Show') THEN
    RAISE EXCEPTION 'GIVE_BACK_NOT_ALLOWED: Only the class of a late cancellation or a no-show can be given back.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.package_redemptions r JOIN public.packages pk ON pk.id = r.package_id WHERE r.booking_id = p_booking AND pk.course_id IS NOT NULL) THEN
    RAISE EXCEPTION 'COURSE_NO_GIVE_BACK: A class of a full course cannot be given back. Book a make-up class if the course allows it.';
  END IF;
  RETURN jsonb_build_object('success', true, 'returned', public._class_return_pack(ARRAY[p_booking], COALESCE(NULLIF(btrim(p_reason), ''), 'Given back')) > 0);
END $f$;
REVOKE ALL ON FUNCTION public.class_give_back(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_give_back(uuid, text) TO authenticated;

-- ---------------------------------------------------------------- courses
-- One payment books the customer into every class left. All or nothing. p_session: the class staff add them from.
CREATE OR REPLACE FUNCTION public.course_enrol(
  p_course uuid, p_customer uuid DEFAULT NULL, p_name text DEFAULT NULL, p_phone text DEFAULT NULL, p_email text DEFAULT NULL, p_gender text DEFAULT NULL,
  p_price numeric DEFAULT NULL, p_paid numeric DEFAULT NULL, p_tenders jsonb DEFAULT NULL, p_due_holder_name text DEFAULT NULL,
  p_request_id uuid DEFAULT NULL, p_session uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  co public.class_courses%ROWTYPE;
  c public.class_sessions%ROWTYPE;
  cu public.customers%ROWTYPE;
  pk public.packages%ROWTYPE;
  v_ids uuid[];
  v_dates date[];
  v_customer uuid;
  v_price numeric := round(p_price, 2);
  v_paid numeric := round(p_paid, 2);
  v_holder text := NULLIF(btrim(COALESCE(p_due_holder_name, '')), '');
  v_today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
BEGIN
  SELECT * INTO co FROM public.class_courses WHERE id = p_course;
  IF NOT FOUND OR public._can_manage_branch(co.branch_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_ALLOWED: Only a manager or admin of this location can add someone to a full course.' USING ERRCODE = 'PT403';
  END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'REQUEST_ID_REQUIRED: Please try again.'; END IF;

  v_ids := public._course_left(co.id, p_session);
  SELECT array_agg(date) INTO v_dates FROM public.class_sessions WHERE id = ANY (v_ids);
  PERFORM public._class_lock(co.branch_id, v_dates);
  PERFORM 1 FROM public.class_sessions WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;

  SELECT * INTO pk FROM public.packages WHERE client_request_id = p_request_id;
  IF FOUND THEN
    IF pk.course_id IS DISTINCT FROM co.id OR (p_customer IS NOT NULL AND pk.customer_id IS DISTINCT FROM p_customer) THEN
      RAISE EXCEPTION 'REQUEST_ID_USED: This was already used for another sale. Try again.';
    END IF;
    RETURN jsonb_build_object('package_id', pk.id, 'customer_id', pk.customer_id, 'classes', pk.sessions_total);
  END IF;
  IF public._course_left(co.id, p_session) IS DISTINCT FROM v_ids OR EXISTS (SELECT 1 FROM public.class_sessions WHERE id = ANY (v_ids) AND NOT (date = ANY (v_dates))) THEN
    RAISE EXCEPTION 'CLASS_MOVED: The dates of this course just changed. Try again.';
  END IF;
  IF cardinality(v_ids) = 0 THEN RAISE EXCEPTION 'COURSE_OVER: This course has no classes left.'; END IF;

  IF v_price IS NULL OR v_price < 0 THEN RAISE EXCEPTION 'PRICE_INVALID: Enter the course price.'; END IF;
  IF v_price > co.price THEN RAISE EXCEPTION 'PRICE_TOO_HIGH: The price cannot be more than the full course.'; END IF;
  IF v_paid IS NULL OR v_paid < 0 THEN RAISE EXCEPTION 'AMOUNT_REQUIRED: Enter how much they pay now.'; END IF;
  IF v_paid > v_price THEN RAISE EXCEPTION 'TOO_MUCH: That is more than the course price.'; END IF;
  IF v_paid > 0 AND (p_tenders IS NULL OR jsonb_typeof(p_tenders) <> 'array' OR jsonb_array_length(p_tenders) = 0) THEN
    RAISE EXCEPTION 'METHOD_REQUIRED: Pick how they pay.';
  END IF;
  IF v_paid < v_price AND v_holder IS NULL THEN RAISE EXCEPTION 'DUE_HOLDER_REQUIRED: Name who settles what is left.'; END IF;

  SELECT * INTO c FROM public.class_sessions WHERE id = v_ids[1];
  v_customer := public._class_customer(c, p_customer, p_name, p_phone, p_email, p_gender);
  SELECT * INTO cu FROM public.customers WHERE id = v_customer;
  -- the same checks as in _class_add_spot, up front, so staff read which date is in the way
  FOR c IN SELECT * FROM public.class_sessions WHERE id = ANY (v_ids) ORDER BY start_datetime, id LOOP
    IF EXISTS (SELECT 1 FROM public.bookings WHERE class_session_id = c.id AND customer_id = v_customer AND status NOT IN ('Cancelled', 'No Show')) THEN
      RAISE EXCEPTION 'ALREADY_IN_CLASS: This customer is already in this course on %.', to_char(c.date, 'FMDD FMMon');
    END IF;
    IF public._class_booked(c.id) >= c.spots THEN
      RAISE EXCEPTION 'CLASS_FULL: The class on % is full, so nothing was sold.', to_char(c.date, 'FMDD FMMon');
    END IF;
  END LOOP;

  PERFORM set_config('app.course_sale', 'on', true);
  pk := public.issue_package(co.org_id, co.branch_id, co.package_type_id, v_customer, cu.full_name, cu.phone, v_today,
    GREATEST((SELECT max(d) FROM unnest(v_dates) d), v_today),
    v_paid, cardinality(v_ids), NULL, CASE WHEN v_price < co.price THEN 'fixed' END, CASE WHEN v_price < co.price THEN co.price - v_price END,
    CASE WHEN v_paid < v_price THEN v_holder END, NULL, CASE WHEN v_paid > 0 THEN p_tenders END);
  PERFORM set_config('app.course_sale', 'off', true);
  UPDATE public.packages SET client_request_id = p_request_id WHERE id = pk.id;

  FOR c IN SELECT * FROM public.class_sessions WHERE id = ANY (v_ids) ORDER BY start_datetime, id LOOP
    PERFORM public._class_add_spot(c, v_customer, NULL, NULL, pk.id);
  END LOOP;
  RETURN jsonb_build_object('package_id', pk.id, 'customer_id', v_customer, 'classes', cardinality(v_ids));
END $f$;
REVOKE ALL ON FUNCTION public.course_enrol(uuid, uuid, text, text, text, text, numeric, numeric, jsonb, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.course_enrol(uuid, uuid, text, text, text, text, numeric, numeric, jsonb, text, uuid, uuid) TO authenticated;

-- Frees someone's later classes. Their classes stay used, and NO money moves: a refund is between the studio and the customer.
CREATE OR REPLACE FUNCTION public.course_leave(p_package uuid, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  pk public.packages%ROWTYPE;
  v_spots uuid[];
  v_sessions uuid[];
  v_dates date[];
  x record;
  v_n int;
BEGIN
  SELECT * INTO pk FROM public.packages WHERE id = p_package AND course_id IS NOT NULL;
  IF NOT FOUND OR public._can_manage_branch((SELECT branch_id FROM public.class_courses WHERE id = pk.course_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_ALLOWED: Only a manager or admin of this location can take someone off a full course.' USING ERRCODE = 'PT403';
  END IF;

  -- every later spot on this place, make-up classes included
  SELECT array_agg(b.id), array_agg(c.id), array_agg(c.date) INTO v_spots, v_sessions, v_dates
    FROM public.package_redemptions r JOIN public.bookings b ON b.id = r.booking_id JOIN public.class_sessions c ON c.id = b.class_session_id
   WHERE r.package_id = pk.id AND b.status NOT IN ('Cancelled', 'No Show') AND c.status = 'open' AND c.start_datetime > now();
  FOR x IN SELECT branch_id, array_agg(date) AS dates FROM public.class_sessions WHERE id = ANY (v_sessions) GROUP BY branch_id ORDER BY branch_id LOOP
    PERFORM public._class_lock(x.branch_id, x.dates);
  END LOOP;
  PERFORM 1 FROM public.class_sessions WHERE id = ANY (v_sessions) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.bookings WHERE id = ANY (v_spots) ORDER BY id FOR UPDATE;
  SELECT * INTO pk FROM public.packages WHERE id = pk.id FOR UPDATE;
  IF pk.course_left_at IS NOT NULL THEN RETURN jsonb_build_object('success', true, 'changed', false, 'freed', 0); END IF;
  IF EXISTS (SELECT 1 FROM public.package_redemptions r JOIN public.bookings b ON b.id = r.booking_id JOIN public.class_sessions c ON c.id = b.class_session_id
              WHERE r.package_id = pk.id AND b.status NOT IN ('Cancelled', 'No Show') AND c.status = 'open' AND c.start_datetime > now()
                AND (b.id = ANY (v_spots) AND c.date = ANY (v_dates)) IS NOT TRUE) THEN
    RAISE EXCEPTION 'CLASS_MOVED: Their classes just changed. Try again.';
  END IF;

  PERFORM set_config('app.class_write', 'on', true);
  UPDATE public.bookings b SET status = 'Cancelled', cancellation_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'Left the course')
    FROM public.class_sessions c
   WHERE b.id = ANY (v_spots) AND c.id = b.class_session_id AND b.status NOT IN ('Cancelled', 'No Show') AND c.status = 'open' AND c.start_datetime > now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('app.class_write', 'off', true);
  UPDATE public.packages SET course_left_at = now() WHERE id = pk.id;
  RETURN jsonb_build_object('success', true, 'changed', true, 'freed', v_n);
END $f$;
REVOKE ALL ON FUNCTION public.course_leave(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.course_leave(uuid, text) TO authenticated;

-- Makes up one date the studio cancelled, once. p_date NULL = the course runs one class longer (same weekday and time); set = a replacement date.
-- Only people who lost that class are booked on the new date. The rest default to the cancelled class.
CREATE OR REPLACE FUNCTION public.course_add_date(
  p_cancelled_session uuid, p_date date DEFAULT NULL, p_start time DEFAULT NULL, p_therapist uuid DEFAULT NULL, p_room uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  c public.class_sessions%ROWTYPE;
  n public.class_sessions%ROWTYPE;
  v_date date := p_date;
  v_start time;
  v_therapist uuid;
  v_room uuid;
  v_minutes int;
  v_spots int;
  v_schedule uuid;
  v_at timestamptz;
  v_reason text;
  v_booked int := 0;
  x record;
BEGIN
  SELECT * INTO c FROM public.class_sessions WHERE id = p_cancelled_session;
  IF p_date IS NULL AND c.course_id IS NOT NULL THEN v_date := public._course_extend_date(c); END IF;
  c := public._class_take(p_cancelled_session, true, v_date);
  IF c.course_id IS NULL THEN RAISE EXCEPTION 'NOT_A_COURSE: Only a class of a full course can be made up.'; END IF;
  IF c.status <> 'cancelled' THEN RAISE EXCEPTION 'NOT_CANCELLED: Only a cancelled class can be made up.'; END IF;
  IF EXISTS (SELECT 1 FROM public.class_sessions WHERE makes_up = c.id) THEN RAISE EXCEPTION 'ALREADY_MADE_UP: This class was already made up.'; END IF;
  IF p_date IS NULL AND public._course_extend_date(c) IS DISTINCT FROM v_date THEN RAISE EXCEPTION 'CLASS_MOVED: The dates of this course just changed. Try again.'; END IF;

  v_start := CASE WHEN p_date IS NULL THEN c.start_time ELSE COALESCE(p_start, c.start_time) END;
  v_therapist := COALESCE(p_therapist, c.therapist_id);
  v_room := COALESCE(p_room, c.room_id);
  v_spots := LEAST(c.spots, (SELECT capacity FROM public.rooms WHERE id = v_room));   -- a smaller studio is fine while everyone fits
  v_minutes := public._class_validate(c.branch_id, c.service_id, v_therapist, v_room, v_start, v_spots);
  v_at := (v_date + v_start) AT TIME ZONE 'Asia/Kathmandu';
  IF v_at <= now() THEN RAISE EXCEPTION 'DATE_PASSED: That time has passed.'; END IF;
  IF public._class_day_closed(c.branch_id, v_date) THEN RAISE EXCEPTION 'DAY_LOCKED: That day has already been closed.'; END IF;
  v_reason := public._class_problem(c.branch_id, c.service_id, v_therapist, v_room, v_date, v_start, v_minutes);
  IF v_reason IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'clashes', jsonb_build_array(jsonb_build_object('date', v_date, 'reason', v_reason)));
  END IF;

  IF p_date IS NULL THEN   -- part of the weekly run, so a later change or stop of that weekday reaches it
    UPDATE public.class_schedules SET ends_on = GREATEST(ends_on, v_date)
     WHERE id = (SELECT id FROM public.class_schedules WHERE course_id = c.course_id AND weekday = EXTRACT(DOW FROM v_date)::int ORDER BY ends_on DESC, created_at DESC, id LIMIT 1)
    RETURNING id INTO v_schedule;
  END IF;
  INSERT INTO public.class_sessions (org_id, branch_id, schedule_id, slot_date, service_id, date, start_time, end_time,
    start_datetime, end_datetime, therapist_id, room_id, spots, created_by, course_id, makes_up)
  VALUES (c.org_id, c.branch_id, v_schedule, v_date, c.service_id, v_date, v_start, v_start + make_interval(mins => v_minutes),
    v_at, v_at + make_interval(mins => v_minutes), v_therapist, v_room, v_spots, auth.uid(), c.course_id, c.id) RETURNING * INTO n;

  -- one order for every pack of the course; what is left on each is read after this lock
  PERFORM 1 FROM public.packages WHERE course_id = c.course_id ORDER BY id FOR UPDATE;
  UPDATE public.packages SET expiry_date = v_date WHERE course_id = c.course_id AND course_left_at IS NULL AND expiry_date < v_date;
  FOR x IN
    SELECT DISTINCT ON (pk.customer_id) pk.id, pk.customer_id FROM public.packages pk
     WHERE pk.course_id = c.course_id AND pk.course_left_at IS NULL
       AND pk.sessions_total > (SELECT count(*) FROM public.package_redemptions r WHERE r.package_id = pk.id)
       AND EXISTS (SELECT 1 FROM public.bookings b WHERE b.class_session_id = c.id AND b.customer_id = pk.customer_id AND b.status = 'Cancelled'
                     AND b.cancellation_reason IN ('Class cancelled', 'Class stopped') AND b.created_at >= pk.created_at)
     ORDER BY pk.customer_id, pk.created_at, pk.id
  LOOP
    PERFORM public._class_add_spot(n, x.customer_id, NULL, NULL, x.id);
    v_booked := v_booked + 1;
  END LOOP;
  RETURN jsonb_build_object('success', true, 'session_id', n.id, 'date', v_date, 'booked', v_booked, 'people', public._class_people(ARRAY[n.id]));
END $f$;
REVOKE ALL ON FUNCTION public.course_add_date(uuid, date, time, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.course_add_date(uuid, date, time, uuid, uuid) TO authenticated;

-- Books a missed class of a course into another open class, by moving its redemption there. Nothing is paid, and the last valid day does not matter.
-- The person needs the right to work with both classes.
CREATE OR REPLACE FUNCTION public.course_makeup(p_booking uuid, p_session uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  m public.class_sessions%ROWTYPE;   -- the missed class
  c public.class_sessions;
  b public.bookings%ROWTYPE;
  r public.package_redemptions%ROWTYPE;
BEGIN
  SELECT s.* INTO m FROM public.class_sessions s JOIN public.bookings x ON x.class_session_id = s.id WHERE x.id = p_booking;
  IF NOT FOUND OR public._class_staff_ok(m.branch_id, m.therapist_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_ALLOWED: You cannot change this class.' USING ERRCODE = 'PT403';
  END IF;
  c := public._class_take(p_session, false);
  SELECT * INTO b FROM public.bookings WHERE id = p_booking FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.class_courses WHERE id = m.course_id AND allow_makeups) THEN
    RAISE EXCEPTION 'MAKEUPS_OFF: This class has no make-up classes.';
  END IF;
  IF b.status NOT IN ('Cancelled', 'No Show') THEN RAISE EXCEPTION 'NOT_MISSED: Only a missed or cancelled class can be made up.'; END IF;
  SELECT * INTO r FROM public.package_redemptions WHERE booking_id = b.id;
  IF NOT FOUND OR r.makeup_of IS NOT NULL THEN RAISE EXCEPTION 'MAKEUP_USED: This class cannot be made up, or was already made up.'; END IF;
  RETURN public._class_add_spot(c, b.customer_id, NULL, NULL, r.package_id, b.id);
END $f$;
REVOKE ALL ON FUNCTION public.course_makeup(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.course_makeup(uuid, uuid) TO authenticated;

-- The one thing about a course that can change later.
CREATE OR REPLACE FUNCTION public.course_save(p_course uuid, p_allow_makeups boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  IF public._can_manage_branch((SELECT branch_id FROM public.class_courses WHERE id = p_course)) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_ALLOWED: Only a manager or admin of this location can change a full course.' USING ERRCODE = 'PT403';
  END IF;
  UPDATE public.class_courses SET allow_makeups = COALESCE(p_allow_makeups, allow_makeups) WHERE id = p_course;
END $f$;
REVOKE ALL ON FUNCTION public.course_save(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.course_save(uuid, boolean) TO authenticated;

-- ---------------------------------------------------------------- Sales: a course shows its name
CREATE OR REPLACE FUNCTION public._sales_rows(p_ids uuid[], p_from date, p_to date)
 RETURNS TABLE(kind text, sale_key text, ref_id uuid, branch_id uuid, sold_on date, sold_at timestamp with time zone, sale_no text, customer_id uuid, customer_name text, customer_phone text, items text, status text, gross numeric, refunded numeric, amount numeric, paid numeric, due numeric, tips numeric, sold_by uuid, qty integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH w AS (SELECT p_from::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d0, (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d1),
  sb AS (SELECT * FROM public._sales_book(p_ids, p_from, p_to, false) WHERE kind = 'c' OR amount <> 0),
  -- products sold in the range, not refunded (those count as Sales); refunded ones are listed on their own with 0
  pr AS (
    SELECT ps.id, ps.branch_id, ps.created_at, ps.product_name, ps.variant_name, ps.quantity, ps.total_amount, ps.customer_id, ps.sold_by, ps.booking_id, ps.refunded_at,
           COALESCE((SELECT sum(sp.amount) FROM public.product_sale_payments sp WHERE sp.sale_id = ps.id), ps.total_amount) AS paid,
           (SELECT COALESCE(b.visit_id, b.id) FROM public.bookings b WHERE b.id = ps.booking_id) AS bk
      FROM public.product_sales ps, w
     WHERE ps.branch_id = ANY (p_ids) AND ps.created_at >= w.d0 AND ps.created_at < w.d1
  ),
  prj AS (  -- products that join a service bill of this range
    SELECT pr.bk AS bill_key, sum(pr.total_amount) AS amt, sum(pr.paid) AS paid, string_agg(pr.product_name, ', ') AS names
      FROM pr WHERE pr.refunded_at IS NULL AND pr.bk IN (SELECT bill_key FROM sb) GROUP BY pr.bk
  ),
  fb AS (  -- first booking of each bill in the range (customer, who booked)
    SELECT DISTINCT ON (sb.bill_key) sb.bill_key, b.customer_id, b.customer_name, b.customer_phone, b.created_by, b.date, b.start_time
      FROM sb JOIN public.bookings b ON b.id = sb.booking_id
     ORDER BY sb.bill_key, b.date, b.start_time, b.created_at, b.id
  ),
  bills AS (
    SELECT sb.bill_key, (array_agg(sb.branch_id))[1] AS branch_id, min(sb.bdate) AS d,
           bool_or(sb.kind = 'c') AS has_c, bool_or(sb.kind = 'n') AS has_n,
           sum(CASE WHEN sb.kind = 'c' THEN sb.final ELSE sb.pay END) AS gross,
           sum(sb.ref_thru) FILTER (WHERE sb.kind IN ('c', 'x')) AS refunded,
           sum(sb.amount) AS amount, sum(sb.pay) AS paid, COALESCE(sum(GREATEST(sb.final - sb.pay, 0)) FILTER (WHERE sb.kind = 'c'), 0) AS due,
           count(*) FILTER (WHERE sb.kind = 'c')::int AS n_c,
           string_agg(DISTINCT COALESCE(NULLIF(b.service_name_snapshot, ''), 'Service'), ', ') AS items,
           COALESCE(sum(tp.amt), 0) AS tips
      FROM sb JOIN public.bookings b ON b.id = sb.booking_id
      LEFT JOIN LATERAL (SELECT sum(t.amount) AS amt FROM public.booking_tips t, w WHERE t.booking_id = sb.booking_id AND t.created_at >= w.d0 AND t.created_at < w.d1) tp ON true
     GROUP BY sb.bill_key
  )
  -- services (+ products on the bill)
  SELECT 'service'::text, bl.bill_key::text, (SELECT x.id FROM public.bookings x WHERE x.id = bl.bill_key OR x.visit_id = bl.bill_key ORDER BY x.date, x.start_time, x.created_at LIMIT 1),
         bl.branch_id, bl.d, (bl.d::timestamp + COALESCE(fb.start_time, time '00:00')) AT TIME ZONE 'Asia/Kathmandu',
         COALESCE(fn.bill_number, fn.booking_number), fb.customer_id, fb.customer_name, fb.customer_phone,
         bl.items || COALESCE(', ' || prj.names, ''),
         CASE WHEN bl.has_c THEN CASE WHEN COALESCE(bl.refunded, 0) = 0 THEN 'Completed' WHEN bl.amount - COALESCE(prj.amt, 0) <= 0 THEN 'Refunded' ELSE 'Part refunded' END
              WHEN bl.has_n THEN 'No-show fee' ELSE 'Late-cancel fee' END,
         bl.gross + COALESCE(prj.amt, 0), COALESCE(bl.refunded, 0), bl.amount + COALESCE(prj.amt, 0), bl.paid + COALESCE(prj.paid, 0), bl.due,
         bl.tips, fb.created_by, bl.n_c
    FROM bills bl JOIN fb ON fb.bill_key = bl.bill_key
    LEFT JOIN prj ON prj.bill_key = bl.bill_key
    LEFT JOIN LATERAL (
      SELECT f.booking_number, (SELECT bn.bill_number FROM public.bill_numbers bn WHERE bn.anchor_booking_id = f.id) AS bill_number
        FROM public.bookings f WHERE f.id = bl.bill_key OR f.visit_id = bl.bill_key ORDER BY f.date, f.start_time, f.created_at LIMIT 1) fn ON true
  UNION ALL
  -- stand-alone products (not on a bill of this range)
  SELECT 'product', pr.id::text, pr.id, pr.branch_id, (pr.created_at AT TIME ZONE 'Asia/Kathmandu')::date, pr.created_at, upper(left(pr.id::text, 8)),
         pr.customer_id, c.full_name, c.phone,
         pr.product_name || COALESCE(' (' || pr.variant_name || ')', '') || CASE WHEN pr.quantity > 1 THEN ' x' || pr.quantity ELSE '' END,
         CASE WHEN pr.refunded_at IS NOT NULL THEN 'Refunded' ELSE 'Completed' END,
         pr.total_amount, CASE WHEN pr.refunded_at IS NOT NULL THEN pr.total_amount ELSE 0 END,
         CASE WHEN pr.refunded_at IS NOT NULL THEN 0 ELSE pr.total_amount END, pr.paid, 0, 0, pr.sold_by, pr.quantity
    FROM pr LEFT JOIN public.customers c ON c.id = pr.customer_id
   WHERE pr.bk IS NULL OR pr.bk NOT IN (SELECT bill_key FROM sb)
  UNION ALL
  -- vouchers sold (value = the real money paid; free ones count at 0)
  SELECT 'voucher', v.id::text, v.id, v.branch_id, v.issued_date, COALESCE(v.created_at, v.issued_date::timestamp AT TIME ZONE 'Asia/Kathmandu'), v.voucher_code,
         COALESCE(v.buyer_customer_id, v.customer_id), COALESCE(v.buyer_name, v.guest_name), v.buyer_phone,
         'Voucher' || CASE WHEN v.issue_kind = 'free' THEN ' (free)' ELSE '' END,
         'Prepaid', v.total_amount_issued, 0, COALESCE(t.real, 0), COALESCE(t.allm, 0), 0, 0, v.issued_by, 1
    FROM public.vouchers v
    LEFT JOIN LATERAL (SELECT sum(vp.amount) AS allm,
                              sum(vp.amount) FILTER (WHERE public._dashboard_canon_mode(COALESCE(vp.payment_mode, 'Cash')) NOT IN ('Membership', 'SessionPackage', 'VoucherWallet', 'ReferralWallet', 'ReferralVoucher')) AS real
                         FROM public.voucher_payments vp WHERE vp.voucher_id = v.id) t ON true
   WHERE v.branch_id = ANY (p_ids) AND v.issued_date >= p_from AND v.issued_date <= p_to
  UNION ALL
  -- packages sold
  SELECT 'package', pk.id::text, pk.id, pk.branch_id, pk.issued_date, COALESCE(pk.created_at, pk.issued_date::timestamp AT TIME ZONE 'Asia/Kathmandu'), pk.package_code,
         pk.customer_id, COALESCE(c.full_name, pk.guest_name), c.phone, COALESCE((SELECT co.name FROM public.class_courses co WHERE co.id = pk.course_id), 'Package'),
         'Prepaid', pk.final_amount, 0, COALESCE(t.real, 0), COALESCE(t.allm, 0), 0, 0, pk.issued_by, 1
    FROM public.packages pk LEFT JOIN public.customers c ON c.id = pk.customer_id
    LEFT JOIN LATERAL (SELECT sum(pt.amount) AS allm,
                              sum(pt.amount) FILTER (WHERE public._dashboard_canon_mode(pt.payment_mode) NOT IN ('Membership', 'SessionPackage', 'VoucherWallet', 'ReferralWallet', 'ReferralVoucher')) AS real
                         FROM public.package_tenders pt WHERE pt.package_id = pk.id AND pt.issued_date = pk.issued_date) t ON true
   WHERE pk.branch_id = ANY (p_ids) AND pk.issued_date >= p_from AND pk.issued_date <= p_to
  UNION ALL
  -- the rest of a package, paid on a later day (migration 548): only that money, on its own day, and not a second sale (qty 0)
  SELECT 'package', pk.id::text || ':' || pp.received_on, pk.id, pk.branch_id, pp.received_on, max(pp.created_at), pk.package_code,
         pk.customer_id, COALESCE(c.full_name, pk.guest_name), c.phone, COALESCE((SELECT co.name FROM public.class_courses co WHERE co.id = pk.course_id) || ' payment', 'Package payment'),
         'Prepaid', sum(pp.amount), 0, sum(pp.amount), sum(pp.amount), 0, 0, (array_agg(pp.recorded_by ORDER BY pp.created_at DESC, pp.id))[1], 0
    FROM public.package_payments pp JOIN public.packages pk ON pk.id = pp.package_id LEFT JOIN public.customers c ON c.id = pk.customer_id
   WHERE pk.branch_id = ANY (p_ids) AND pp.received_on >= p_from AND pp.received_on <= p_to AND pp.received_on <> pk.issued_date
   GROUP BY pk.id, pp.received_on, c.full_name, c.phone
  UNION ALL
  -- membership top-ups (deposits paid with real money)
  SELECT 'membership', mt.id::text, m.id, mt.branch_id, (mt.created_at AT TIME ZONE 'Asia/Kathmandu')::date, mt.created_at, m.membership_number,
         m.customer_id, c.full_name, c.phone, 'Membership top-up',
         'Prepaid', mt.amount, 0,
         CASE WHEN public._dashboard_canon_mode(COALESCE(mt.payment_mode, 'Cash')) IN ('Membership', 'SessionPackage', 'VoucherWallet', 'ReferralWallet', 'ReferralVoucher') THEN 0 ELSE mt.amount END,
         mt.amount, 0, 0, mt.performed_by, 1
    FROM public.membership_transactions mt CROSS JOIN w
    JOIN public.memberships m ON m.id = mt.membership_id LEFT JOIN public.customers c ON c.id = m.customer_id
   WHERE mt.kind = 'deposit' AND mt.voucher_payment_id IS NULL AND mt.branch_id = ANY (p_ids) AND mt.created_at >= w.d0 AND mt.created_at < w.d1;
$function$;

INSERT INTO public.schema_migrations (version, name) VALUES ('549', 'class-courses') ON CONFLICT (version) DO NOTHING;
NOTIFY pgrst, 'reload schema';
COMMIT;
