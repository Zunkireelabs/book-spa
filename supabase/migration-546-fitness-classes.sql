-- Migration 546: fitness studios, Part 1 PR 1 -- group classes on the calendar, with instructors and studios protected
-- from double booking in both directions. Additive. Replaced functions start from their newest definition and change only
-- the class lines: check_therapist_booking_guards (483), therapist_unavailable_ranges (478), _room_places_used (484),
-- public_get_services and can_delete_room/service/therapist (prod baseline). No organisation has the fitness type yet.
-- Applied: stage <pending> / prod <pending>.
-- g2-ok: therapist_unavailable_ranges keeps the force_generic_plan it has had since 478; every new jsonb function here is plpgsql + force_custom_plan.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- business type
INSERT INTO public.industries (
  id, name, description, staff_label, staff_label_plural, location_label, location_label_plural,
  session_label, session_label_plural, enable_rooms, enable_staff_gender, enable_specialties,
  enable_customer_gender, default_categories, icon, color, product_label, default_product_categories, products_sold_by_default
)
VALUES (
  'fitness', 'Fitness studio', 'Pilates, yoga and other group classes, with private sessions',
  'Instructor', 'Instructors', 'Studio', 'Studios', 'Class', 'Classes',
  true, false, true, true, '["Yoga", "Pilates", "Private"]'::jsonb, 'dumbbell', 'teal', 'Products', '[]'::jsonb, true
)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------- class types
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS is_class boolean NOT NULL DEFAULT false;
ALTER TABLE public.services DROP CONSTRAINT IF EXISTS services_class_shape_check;
ALTER TABLE public.services ADD CONSTRAINT services_class_shape_check CHECK (
  NOT is_class OR (bookable_online IS FALSE AND requires_therapist IS FALSE AND is_combo IS NOT TRUE
                   AND is_couple IS NOT TRUE AND is_addon IS NOT TRUE AND price_type = 'fixed'));

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.class_schedules (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- both survive every weekly change, so a stop or change from an earlier date still reaches the later schedules:
  series_id    uuid NOT NULL,                              -- the whole class (all its weekdays)
  line_id      uuid NOT NULL DEFAULT gen_random_uuid(),    -- one weekday of it, even after it moves to another day
  org_id       uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  branch_id    uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  service_id   uuid NOT NULL REFERENCES public.services(id),
  weekday      integer NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time   time NOT NULL,
  therapist_id uuid NOT NULL REFERENCES public.therapists(id),
  room_id      uuid NOT NULL REFERENCES public.rooms(id),
  spots        integer NOT NULL CHECK (spots > 0),
  starts_on    date NOT NULL,
  -- no CHECK against starts_on: a schedule replaced before its first date ends the day before it starts
  ends_on      date,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_class_schedules_branch ON public.class_schedules (branch_id);
CREATE INDEX IF NOT EXISTS idx_class_schedules_service ON public.class_schedules (service_id);

CREATE TABLE IF NOT EXISTS public.class_sessions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  branch_id      uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  schedule_id    uuid REFERENCES public.class_schedules(id) ON DELETE CASCADE,
  slot_date      date NOT NULL,
  service_id     uuid NOT NULL REFERENCES public.services(id),
  date           date NOT NULL,
  start_time     time NOT NULL,
  end_time       time NOT NULL,
  start_datetime timestamptz NOT NULL,
  end_datetime   timestamptz NOT NULL,
  therapist_id   uuid REFERENCES public.therapists(id),
  room_id        uuid REFERENCES public.rooms(id),
  spots          integer NOT NULL CHECK (spots > 0),
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'cancelled')),
  cancel_reason  text,
  moved_at       timestamptz,
  closed_at      timestamptz,
  closed_by      uuid,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT class_sessions_schedule_slot_key UNIQUE (schedule_id, slot_date),
  CONSTRAINT class_sessions_staffed_check CHECK (status = 'cancelled' OR (therapist_id IS NOT NULL AND room_id IS NOT NULL)),
  CONSTRAINT class_sessions_therapist_excl EXCLUDE USING gist
    (therapist_id WITH =, tstzrange(start_datetime, end_datetime) WITH &&) WHERE (status <> 'cancelled'),
  CONSTRAINT class_sessions_room_excl EXCLUDE USING gist
    (room_id WITH =, tstzrange(start_datetime, end_datetime) WITH &&) WHERE (status <> 'cancelled')
);
CREATE INDEX IF NOT EXISTS idx_class_sessions_branch_date ON public.class_sessions (branch_id, date);
CREATE INDEX IF NOT EXISTS idx_class_sessions_therapist_start ON public.class_sessions (therapist_id, start_datetime);
CREATE INDEX IF NOT EXISTS idx_class_sessions_room_start ON public.class_sessions (room_id, start_datetime);
CREATE INDEX IF NOT EXISTS idx_class_sessions_service ON public.class_sessions (service_id);

ALTER TABLE public.class_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.class_schedules, public.class_sessions FROM anon;
GRANT SELECT ON public.class_schedules, public.class_sessions TO authenticated;
-- the repo rule for every public table (migration 505): a view-only login cannot write, not even through a function
CREATE OR REPLACE TRIGGER "_00_view_only" BEFORE INSERT OR UPDATE OR DELETE ON public.class_schedules FOR EACH ROW EXECUTE FUNCTION public.refuse_view_only();
CREATE OR REPLACE TRIGGER "_00_view_only" BEFORE INSERT OR UPDATE OR DELETE ON public.class_sessions FOR EACH ROW EXECUTE FUNCTION public.refuse_view_only();

-- Same branch rule as the bookings SELECT policies; an own-only login sees only what it teaches. No write policies.
DROP POLICY IF EXISTS "Staff read branch class schedules" ON public.class_schedules;
CREATE POLICY "Staff read branch class schedules" ON public.class_schedules FOR SELECT TO authenticated USING (
  (SELECT public.get_user_role()) IN ('staff', 'manager', 'admin', 'admin_viewer')
  AND (branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])
       OR ((SELECT public.get_user_role()) IN ('admin', 'admin_viewer') AND org_id = (SELECT public.get_user_org_id())))
  AND (NOT (SELECT public.is_own_bookings_only()) OR therapist_id = (SELECT public.current_therapist_id())));

DROP POLICY IF EXISTS "Staff read branch class sessions" ON public.class_sessions;
CREATE POLICY "Staff read branch class sessions" ON public.class_sessions FOR SELECT TO authenticated USING (
  (SELECT public.get_user_role()) IN ('staff', 'manager', 'admin', 'admin_viewer')
  AND (branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])
       OR ((SELECT public.get_user_role()) IN ('admin', 'admin_viewer') AND org_id = (SELECT public.get_user_org_id())))
  AND (NOT (SELECT public.is_own_bookings_only()) OR therapist_id = (SELECT public.current_therapist_id())));

-- ---------------------------------------------------------------- busy checks
CREATE OR REPLACE FUNCTION public._class_clash(p_therapist uuid, p_room uuid, p_start timestamptz, p_end timestamptz)
RETURNS TABLE(name text, start_time time, end_time time)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  IF p_therapist IS NOT NULL THEN
    RETURN QUERY SELECT s.name, c.start_time, c.end_time
      FROM public.class_sessions c JOIN public.services s ON s.id = c.service_id
     WHERE c.therapist_id = p_therapist AND c.status <> 'cancelled'
       AND c.start_datetime < p_end AND c.end_datetime > p_start
     ORDER BY c.start_datetime LIMIT 1;
  ELSE
    RETURN QUERY SELECT s.name, c.start_time, c.end_time
      FROM public.class_sessions c JOIN public.services s ON s.id = c.service_id
     WHERE c.room_id = p_room AND c.status <> 'cancelled'
       AND c.start_datetime < p_end AND c.end_datetime > p_start
     ORDER BY c.start_datetime LIMIT 1;
  END IF;
END $f$;
REVOKE ALL ON FUNCTION public._class_clash(uuid, uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;

-- Called by _room_places_used, which runs as whoever writes the booking (anon included), so it MUST stay executable
-- by those roles. It answers only yes or no. SECURITY DEFINER because class_sessions is closed to them.
CREATE OR REPLACE FUNCTION public._room_has_class(p_room uuid, p_start timestamptz, p_end timestamptz)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  RETURN EXISTS (SELECT 1 FROM public.class_sessions c
                  WHERE c.room_id = p_room AND c.status <> 'cancelled'
                    AND c.start_datetime < p_end AND c.end_datetime > p_start);
END $f$;
GRANT EXECUTE ON FUNCTION public._room_has_class(uuid, timestamptz, timestamptz) TO anon, authenticated, service_role;

-- A time block on the instructor, the studio or the whole location, whatever enforce_staff_availability says.
CREATE OR REPLACE FUNCTION public._class_block_clash(p_branch uuid, p_therapist uuid, p_room uuid, p_date date, p_start timestamptz, p_end timestamptz)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE
  v_day0 timestamptz := (p_date::timestamp AT TIME ZONE 'Asia/Kathmandu');
  v_s int := FLOOR(EXTRACT(EPOCH FROM (p_start - v_day0)) / 60)::int;
  v_e int := CEIL(EXTRACT(EPOCH FROM (p_end - v_day0)) / 60)::int;
  v_label text;
BEGIN
  SELECT 'Time is blocked' || COALESCE(' (' || NULLIF(mb.description, '') || ')', '') INTO v_label
    FROM public.manual_blocks mb
   CROSS JOIN LATERAL (
     SELECT public.manual_block_occurrence_date(mb.block_date, mb.recurrence_freq, mb.recurrence_interval, n) AS occ_date
       FROM generate_series(0, CASE WHEN mb.recurrence_freq IS NULL THEN 0 ELSE LEAST(COALESCE(mb.recurrence_count, 500) - 1, 500) END) AS n
   ) occ
   WHERE (mb.therapist_id = p_therapist OR mb.room_id = p_room
          OR (mb.therapist_id IS NULL AND mb.room_id IS NULL AND mb.branch_id = p_branch))
     AND mb.is_cancelled = false
     AND mb.block_date <= p_date
     AND occ.occ_date = p_date
     AND (mb.recurrence_end_date IS NULL OR occ.occ_date <= mb.recurrence_end_date)
     AND NOT EXISTS (SELECT 1 FROM public.manual_block_exceptions mbe
                      WHERE mbe.series_id = mb.series_id AND mbe.exception_date = occ.occ_date)
     AND (EXTRACT(EPOCH FROM mb.start_time) / 60)::int < v_e
     AND (EXTRACT(EPOCH FROM mb.start_time) / 60)::int + mb.duration_minutes > v_s
   LIMIT 1;
  RETURN v_label;
END $f$;
REVOKE ALL ON FUNCTION public._class_block_clash(uuid, uuid, uuid, date, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;

-- The one instructor / studio / block check behind create, change, weekly change and the daily job. NULL = free.
CREATE OR REPLACE FUNCTION public._class_problem(p_branch uuid, p_service uuid, p_therapist uuid, p_room uuid, p_date date, p_start time, p_minutes integer)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE
  v_s timestamptz := ((p_date + p_start) AT TIME ZONE 'Asia/Kathmandu');
  v_e timestamptz := ((p_date + p_start) AT TIME ZONE 'Asia/Kathmandu') + make_interval(mins => p_minutes);
  v_text text;
BEGIN
  BEGIN
    PERFORM public.check_therapist_booking_guards(p_therapist, p_service, p_date, v_s, p_branch, v_e, NULL, NULL, false);
  EXCEPTION WHEN SQLSTATE 'PT409' OR SQLSTATE 'P0006' THEN
    RETURN regexp_replace(SQLERRM, '^[A-Z_]+: ', '');
  END;

  -- the guard reads bookings only when the organisation enforces availability; a class never shares its instructor
  SELECT 'Instructor already has booking ' || COALESCE(x.num, '') INTO v_text FROM (
    SELECT b.booking_number AS num FROM public.bookings b
     WHERE b.therapist_id = p_therapist AND b.status NOT IN ('Cancelled', 'No Show')
       AND b.start_datetime < v_e AND b.end_datetime > v_s
       AND b.date BETWEEN p_date - 1 AND p_date + 1
    UNION ALL
    SELECT b2.booking_number FROM public.booking_therapists bt JOIN public.bookings b2 ON b2.id = bt.booking_id
     WHERE bt.therapist_id = p_therapist AND b2.status NOT IN ('Cancelled', 'No Show')
       AND b2.date BETWEEN p_date - 1 AND p_date + 1
       AND (b2.date + COALESCE(bt.start_time, b2.start_time)) AT TIME ZONE 'Asia/Kathmandu' < v_e
       AND (b2.date + COALESCE(bt.end_time, b2.end_time)) AT TIME ZONE 'Asia/Kathmandu' > v_s
    UNION ALL
    SELECT b3.booking_number FROM public.booking_combo_items i JOIN public.bookings b3 ON b3.id = i.booking_id
     WHERE i.therapist_id = p_therapist AND b3.status NOT IN ('Cancelled', 'No Show')
       AND i.start_datetime < v_e AND i.end_datetime > v_s
  ) x LIMIT 1;
  IF v_text IS NOT NULL THEN RETURN v_text; END IF;

  IF public._room_places_used(p_room, v_s, v_e, NULL) > 0 THEN
    SELECT 'Studio has ' || c.name INTO v_text FROM public._class_clash(NULL, p_room, v_s, v_e) c;
    RETURN COALESCE(v_text, 'Studio is already booked');
  END IF;

  RETURN public._class_block_clash(p_branch, p_therapist, p_room, p_date, v_s, v_e);
END $f$;
REVOKE ALL ON FUNCTION public._class_problem(uuid, uuid, uuid, uuid, date, time, integer) FROM PUBLIC, anon, authenticated;

-- Day locks, in date order, before any class row is locked or written (booking writes take the same lock first).
CREATE OR REPLACE FUNCTION public._class_lock(p_branch uuid, p_dates date[])
RETURNS void
LANGUAGE plpgsql SET search_path TO 'public'
AS $f$
DECLARE d date;
BEGIN
  FOR d IN SELECT DISTINCT x FROM unnest(p_dates) x WHERE x IS NOT NULL ORDER BY 1 LOOP
    PERFORM public._take_day_locks(p_branch, d, d);
  END LOOP;
END $f$;
REVOKE ALL ON FUNCTION public._class_lock(uuid, date[]) FROM PUBLIC, anon, authenticated;

-- Common refusals for a manager writing a class. Returns the class length in minutes.
CREATE OR REPLACE FUNCTION public._class_validate(p_branch uuid, p_service uuid, p_therapist uuid, p_room uuid, p_start time, p_spots integer)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE v_org uuid; v_minutes int; v_capacity int;
BEGIN
  SELECT org_id INTO v_org FROM public.branches WHERE id = p_branch;
  SELECT duration_minutes INTO v_minutes FROM public.services WHERE id = p_service AND org_id = v_org AND is_class;
  IF v_minutes IS NULL THEN RAISE EXCEPTION 'CLASS_TYPE_NOT_FOUND: Pick a class type of this business.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.therapists WHERE id = p_therapist AND org_id = v_org) THEN
    RAISE EXCEPTION 'THERAPIST_NOT_FOUND: That instructor is not part of this business.';
  END IF;
  SELECT capacity INTO v_capacity FROM public.rooms WHERE id = p_room AND branch_id = p_branch;
  IF v_capacity IS NULL THEN RAISE EXCEPTION 'ROOM_NOT_FOUND: That studio is not at this location.'; END IF;
  IF p_spots IS NULL OR p_spots < 1 THEN RAISE EXCEPTION 'SPOTS_INVALID: A class needs at least one spot.'; END IF;
  IF p_spots > v_capacity THEN RAISE EXCEPTION 'SPOTS_OVER_CAPACITY: That studio holds %.', v_capacity; END IF;
  IF p_start IS NULL THEN RAISE EXCEPTION 'START_REQUIRED: Pick a start time.'; END IF;
  IF EXTRACT(EPOCH FROM p_start) / 60 + v_minutes >= 1440 THEN
    RAISE EXCEPTION 'CLASS_CROSSES_MIDNIGHT: A class must end before midnight.';
  END IF;
  RETURN v_minutes;
END $f$;
REVOKE ALL ON FUNCTION public._class_validate(uuid, uuid, uuid, uuid, time, integer) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- class types
CREATE OR REPLACE FUNCTION public.class_type_save(p_id uuid, p_name text, p_minutes integer, p_price numeric, p_category text, p_description text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE
  v_org uuid := public.get_user_org_id();
  v_name text := btrim(COALESCE(p_name, ''));
  v_old public.services%ROWTYPE;
  v_id uuid;
BEGIN
  IF v_org IS NULL OR COALESCE(public.get_user_role()::text, '') NOT IN ('manager', 'admin') THEN
    RAISE EXCEPTION 'NOT_ALLOWED: Only a manager or admin can change class types.' USING ERRCODE = 'PT403';
  END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'NAME_REQUIRED: Give the class a name.'; END IF;
  IF p_minutes IS NULL OR p_minutes < 5 OR p_minutes > 720 THEN RAISE EXCEPTION 'LENGTH_INVALID: Length must be 5 to 720 minutes.'; END IF;
  IF p_price IS NULL OR p_price <= 0 THEN RAISE EXCEPTION 'PRICE_INVALID: Price must be more than 0.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('class-type:' || v_org::text));
  IF p_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.services WHERE id = p_id AND org_id = v_org AND is_class FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CLASS_TYPE_NOT_FOUND: That class type does not exist.'; END IF;
  END IF;
  IF p_category IS NULL OR NOT (
       p_category IS NOT DISTINCT FROM v_old.category
       OR EXISTS (SELECT 1 FROM public.service_categories WHERE org_id = v_org AND name = p_category AND is_active)) THEN
    RAISE EXCEPTION 'CATEGORY_UNKNOWN: Pick one of your categories.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.services WHERE org_id = v_org AND is_class AND lower(name) = lower(v_name)
              AND id IS DISTINCT FROM p_id) THEN
    RAISE EXCEPTION 'CLASS_NAME_TAKEN: You already have a class called %.', v_name;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.services (org_id, name, duration_minutes, price_npr, category, description,
                                 is_class, bookable_online, requires_therapist, price_type, is_active)
    VALUES (v_org, v_name, p_minutes, p_price, p_category, NULLIF(btrim(COALESCE(p_description, '')), ''),
            true, false, false, 'fixed', true)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.services SET name = v_name, duration_minutes = p_minutes, price_npr = p_price,
           category = p_category, description = NULLIF(btrim(COALESCE(p_description, '')), '')
     WHERE id = p_id;
    v_id := p_id;
  END IF;
  RETURN v_id;
END $f$;
REVOKE ALL ON FUNCTION public.class_type_save(uuid, text, integer, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_type_save(uuid, text, integer, numeric, text, text) TO authenticated;

-- Managers can write services directly, so the length lock lives on the table. Category renames still pass.
CREATE OR REPLACE FUNCTION public.guard_class_type_update()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
BEGIN
  IF NEW.is_class IS DISTINCT FROM OLD.is_class THEN
    RAISE EXCEPTION 'CLASS_TYPE_FIXED: A service cannot be turned into a class, or a class into a service.';
  END IF;
  IF OLD.is_class AND NEW.duration_minutes IS DISTINCT FROM OLD.duration_minutes
     AND EXISTS (SELECT 1 FROM public.class_sessions c WHERE c.service_id = OLD.id AND c.status = 'open'
                  AND c.date >= (now() AT TIME ZONE 'Asia/Kathmandu')::date) THEN
    RAISE EXCEPTION 'CLASS_LENGTH_LOCKED: The length cannot change while this class is on the calendar.';
  END IF;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.guard_class_type_update() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_guard_class_type_update ON public.services;
CREATE TRIGGER trg_guard_class_type_update BEFORE UPDATE ON public.services
  FOR EACH ROW EXECUTE FUNCTION public.guard_class_type_update();

-- ---------------------------------------------------------------- manager functions
CREATE OR REPLACE FUNCTION public.class_create(
  p_branch uuid, p_service uuid, p_weekdays integer[], p_starts_on date, p_date date, p_start time,
  p_therapist uuid, p_room uuid, p_spots integer, p_ends_on date DEFAULT NULL, p_skip_clashes boolean DEFAULT false)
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
  v_created int := 0;
  d date;
  w int;
BEGIN
  IF public._can_manage_branch(p_branch) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_ALLOWED: Only a manager or admin of this location can add classes.' USING ERRCODE = 'PT403';
  END IF;
  IF v_weekly = (p_date IS NOT NULL) THEN RAISE EXCEPTION 'DATES_INVALID: Pick weekdays or one date.'; END IF;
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
      FROM generate_series(p_starts_on, LEAST(p_starts_on + 55, p_ends_on), interval '1 day') g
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

  FOREACH w IN ARRAY CASE WHEN v_weekly THEN ARRAY(SELECT DISTINCT x FROM unnest(p_weekdays) x ORDER BY 1) ELSE ARRAY[NULL::int] END LOOP
    v_schedule := NULL;
    IF v_weekly THEN
      INSERT INTO public.class_schedules (series_id, org_id, branch_id, service_id, weekday, start_time, therapist_id, room_id, spots, starts_on, ends_on, created_by)
      VALUES (v_series, v_org, p_branch, p_service, w, p_start, p_therapist, p_room, p_spots, p_starts_on, p_ends_on, auth.uid())
      RETURNING id INTO v_schedule;
    END IF;
    FOREACH d IN ARRAY v_dates LOOP
      CONTINUE WHEN v_weekly AND EXTRACT(DOW FROM d)::int <> w;
      v_reason := v_problems ->> d::text;
      INSERT INTO public.class_sessions (org_id, branch_id, schedule_id, slot_date, service_id, date, start_time, end_time,
        start_datetime, end_datetime, therapist_id, room_id, spots, status, cancel_reason, created_by)
      VALUES (v_org, p_branch, v_schedule, d, p_service, d, p_start, p_start + make_interval(mins => v_minutes),
        (d + p_start) AT TIME ZONE 'Asia/Kathmandu', ((d + p_start) AT TIME ZONE 'Asia/Kathmandu') + make_interval(mins => v_minutes),
        p_therapist, p_room, p_spots, CASE WHEN v_reason IS NULL THEN 'open' ELSE 'cancelled' END, v_reason, auth.uid());
      IF v_reason IS NULL THEN v_created := v_created + 1; END IF;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('success', true, 'created', v_created, 'clashes', v_clashes);
END $f$;
REVOKE ALL ON FUNCTION public.class_create(uuid, uuid, integer[], date, date, time, uuid, uuid, integer, date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_create(uuid, uuid, integer[], date, date, time, uuid, uuid, integer, date, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.class_change(p_session uuid, p_date date, p_start time, p_therapist uuid, p_room uuid, p_spots integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  c public.class_sessions%ROWTYPE;
  v_minutes int;
  v_start timestamptz;
  v_reason text;
BEGIN
  SELECT * INTO c FROM public.class_sessions WHERE id = p_session;
  IF NOT FOUND OR public._can_manage_branch(c.branch_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_ALLOWED: Only a manager or admin of this location can change this class.' USING ERRCODE = 'PT403';
  END IF;
  IF p_date IS NULL THEN RAISE EXCEPTION 'DATES_INVALID: Pick a date.'; END IF;
  PERFORM public._class_lock(c.branch_id, ARRAY[c.date, p_date]);
  SELECT * INTO c FROM public.class_sessions WHERE id = p_session FOR UPDATE;
  IF c.status <> 'open' THEN RAISE EXCEPTION 'CLASS_NOT_OPEN: This class is no longer open.'; END IF;
  v_minutes := public._class_validate(c.branch_id, c.service_id, p_therapist, p_room, p_start, p_spots);
  v_start := (p_date + p_start) AT TIME ZONE 'Asia/Kathmandu';
  IF v_start <= now() THEN RAISE EXCEPTION 'DATE_PASSED: That time has passed.'; END IF;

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
         moved_at = CASE WHEN p_date IS DISTINCT FROM c.date OR p_start IS DISTINCT FROM c.start_time THEN now() ELSE c.moved_at END
   WHERE id = c.id;
  RETURN jsonb_build_object('success', true);
END $f$;
REVOKE ALL ON FUNCTION public.class_change(uuid, date, time, uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_change(uuid, date, time, uuid, uuid, integer) TO authenticated;

-- NULL for p_weekday, p_start, p_therapist, p_room or p_spots means "keep what each weekday and date has", so changing
-- the time of every class day does not flatten different instructors into one.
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
        v_reason := CASE WHEN v_start <= now() THEN 'That time has passed'
                         WHEN v_sp > v_capacity THEN 'Studio holds only ' || v_capacity
                         ELSE public._class_problem(r.branch_id, r.service_id, v_th, v_rm, v_date, v_time, v_minutes) END;
        IF v_reason IS NOT NULL THEN
          v_clashes := v_clashes || jsonb_build_object('date', v_date, 'reason', v_reason);
        ELSE
          v_changed := v_changed + 1;
        END IF;
        UPDATE public.class_sessions SET schedule_id = v_new, slot_date = r.slot_date + v_shift, date = v_date,
               start_time = v_time, end_time = v_time + make_interval(mins => v_minutes), start_datetime = v_start,
               end_datetime = v_start + make_interval(mins => v_minutes), therapist_id = v_th, room_id = v_rm, spots = v_sp,
               status = CASE WHEN v_reason IS NULL THEN 'open' ELSE 'cancelled' END, cancel_reason = v_reason,
               moved_at = CASE WHEN v_date IS DISTINCT FROM r.date OR v_time IS DISTINCT FROM r.start_time THEN now() ELSE r.moved_at END
         WHERE id = r.id;
      END LOOP;
    END LOOP;

    IF jsonb_array_length(v_clashes) > 0 AND NOT COALESCE(p_skip_clashes, false) THEN
      RAISE EXCEPTION 'CLASS_CLASH' USING ERRCODE = 'ZN001';
    END IF;
  EXCEPTION WHEN SQLSTATE 'ZN001' THEN
    RETURN jsonb_build_object('success', false, 'clashes', v_clashes, 'total', cardinality(v_open));
  END;
  RETURN jsonb_build_object('success', true, 'changed', v_changed, 'clashes', v_clashes);
END $f$;
REVOKE ALL ON FUNCTION public.class_change_weekly(uuid, boolean, integer, time, uuid, uuid, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_change_weekly(uuid, boolean, integer, time, uuid, uuid, integer, boolean) TO authenticated;

-- "Cancel this date". No spots exist until migration of PR 2, which replaces this to cancel them and return who to call.
CREATE OR REPLACE FUNCTION public.class_cancel(p_session uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE c public.class_sessions%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.class_sessions WHERE id = p_session;
  IF NOT FOUND OR public._can_manage_branch(c.branch_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_ALLOWED: Only a manager or admin of this location can cancel this class.' USING ERRCODE = 'PT403';
  END IF;
  PERFORM public._class_lock(c.branch_id, ARRAY[c.date]);
  SELECT * INTO c FROM public.class_sessions WHERE id = p_session FOR UPDATE;
  IF c.status = 'closed' THEN RAISE EXCEPTION 'CLASS_NOT_OPEN: A closed class cannot be cancelled.'; END IF;
  UPDATE public.class_sessions SET status = 'cancelled', cancel_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'Cancelled')
   WHERE id = c.id AND status = 'open';
  RETURN jsonb_build_object('success', true);
END $f$;
REVOKE ALL ON FUNCTION public.class_cancel(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_cancel(uuid, text) TO authenticated;

-- p_confirm matters once classes hold people (PR 2); nobody can be booked yet.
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
  v_stopped int;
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

  UPDATE public.class_schedules SET ends_on = LEAST(COALESCE(ends_on, c.slot_date - 1), c.slot_date - 1) WHERE id = ANY (v_ids);
  UPDATE public.class_sessions SET status = 'cancelled', cancel_reason = 'Class stopped'
   WHERE schedule_id = ANY (v_ids) AND slot_date >= c.slot_date AND status = 'open' AND start_datetime > now();
  GET DIAGNOSTICS v_stopped = ROW_COUNT;
  RETURN jsonb_build_object('success', true, 'stopped', v_stopped);
END $f$;
REVOKE ALL ON FUNCTION public.class_stop_weekly(uuid, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_stop_weekly(uuid, boolean, boolean) TO authenticated;

-- Daily: keep 8 weeks of dates ahead. One bad schedule never stops the others.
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
     WHERE EXTRACT(DOW FROM g)::int = x.weekday
       AND NOT EXISTS (SELECT 1 FROM public.class_sessions cs WHERE cs.schedule_id = x.id AND cs.slot_date = g::date)
     GROUP BY x.branch_id ORDER BY x.branch_id
  LOOP
    PERFORM public._class_lock(v_branch, v_dates);
  END LOOP;

  FOR v_id IN SELECT id FROM public.class_schedules WHERE ends_on IS NULL OR ends_on >= v_today ORDER BY id LOOP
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

-- 18:20 UTC = 00:05 Nepal
DO $$
BEGIN
  PERFORM cron.unschedule('class-extend-all') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'class-extend-all');
  PERFORM cron.schedule('class-extend-all', '20 18 * * *', 'SELECT public.class_extend_all()');
END $$;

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
      'spots', c.spots, 'booked', 0, 'status', c.status, 'cancel_reason', c.cancel_reason, 'moved_at', c.moved_at)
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

-- ---------------------------------------------------------------- existing functions, class lines only
CREATE OR REPLACE FUNCTION public.check_therapist_booking_guards(p_therapist_id uuid, p_service_id uuid, p_date date, p_start_datetime timestamp with time zone, p_branch_id uuid, p_end_datetime timestamp with time zone DEFAULT NULL::timestamp with time zone, p_booking_id uuid DEFAULT NULL::uuid, p_override_reason text DEFAULT NULL::text, p_skip_availability boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_therapist_name text;
  v_service_name   text;
  v_has_allowlist  boolean;
  v_visitor        boolean;
  v_on_allowlist   boolean;
  v_attendance     record;
  v_enforce        boolean := false;
  v_day0           timestamptz := (p_date::timestamp AT TIME ZONE 'Asia/Kathmandu');
  v_s              int;
  v_e              int;
  v_reason         text := btrim(COALESCE(p_override_reason, ''));
  v_role           user_role;
  r                record;
  v_msg            text;
  v_detail         jsonb;
  v_ne_msg         text;   -- ZNLY-418: set when the person is not on the service's staff list
BEGIN
  SELECT name INTO v_therapist_name FROM public.therapists WHERE id = p_therapist_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'THERAPIST_NOT_FOUND: therapist % does not exist.', p_therapist_id
      USING ERRCODE = 'P0006';
  END IF;

  SELECT name INTO v_service_name FROM public.services WHERE id = p_service_id;

  -- Branch-scoped by the booking's own branch (p_branch_id), matching
  -- public_get_bookable_therapists -- not the therapist's live branch, which can
  -- legitimately differ from the booking's branch during a staff_transfers window.
  -- ZNLY-113: a lent therapist at the receiving branch (open window at the booking start) is judged on their HOME
  -- allow-list, matched by service name. Everyone else: the booking branch's allow-list, as before.
  v_visitor := p_branch_id IS DISTINCT FROM (SELECT t.branch_id FROM public.therapists t WHERE t.id = p_therapist_id)
               AND public._therapist_open_window_branch(p_therapist_id, p_start_datetime) = p_branch_id;
  IF v_visitor THEN
    IF p_service_id IS NOT NULL AND NOT public._visitor_service_ok(p_therapist_id, p_service_id) THEN
      v_ne_msg := format('%s doesn''t do %s at their home branch, so can''t cover it here.',
        COALESCE(v_therapist_name, 'This therapist'), COALESCE(v_service_name, 'this service'));
    END IF;
  ELSE
    SELECT EXISTS(
      SELECT 1
      FROM public.service_therapists st
      JOIN public.therapists st_t ON st_t.id = st.therapist_id
      WHERE st.service_id = p_service_id AND st_t.branch_id = p_branch_id
    ) INTO v_has_allowlist;
    IF v_has_allowlist THEN
      SELECT EXISTS(
        SELECT 1 FROM public.service_therapists
        WHERE service_id = p_service_id AND therapist_id = p_therapist_id
      ) INTO v_on_allowlist;

      IF NOT v_on_allowlist THEN
        v_ne_msg := format('%s doesn''t usually do %s.', COALESCE(v_therapist_name, 'This therapist'), COALESCE(v_service_name, 'this service'));
      END IF;
    END IF;
  END IF;

  -- ZNLY-418: not on the service's staff list. No reason -> refused exactly as before (same code and SQLSTATE, so the online flow is unchanged).
  -- With a reason: managers/admins may book anyway and it is logged (same audit row as the availability override, distinct code); staff may not.
  IF v_ne_msg IS NOT NULL THEN
    v_detail := jsonb_build_object('code', 'THERAPIST_NOT_ELIGIBLE', 'not_listed', true, 'visitor', v_visitor,
      'therapist_id', p_therapist_id, 'therapist_name', v_therapist_name,
      'service_id', p_service_id, 'service_name', v_service_name, 'date', p_date);
    IF v_reason = '' THEN
      RAISE EXCEPTION 'THERAPIST_NOT_ELIGIBLE: %', v_ne_msg USING ERRCODE = 'P0006', DETAIL = v_detail::text;
    END IF;
    v_role := public.get_user_role();
    IF v_role IS DISTINCT FROM 'manager'::user_role AND v_role IS DISTINCT FROM 'admin'::user_role THEN
      RAISE EXCEPTION 'OVERRIDE_NOT_ALLOWED: Only a manager can book someone for a service they don''t do.'
        USING ERRCODE = 'PT403', DETAIL = v_detail::text;
    END IF;
    INSERT INTO public.audit_logs (branch_id, table_name, record_id, action_type, old_data, new_data, changed_by, reason)
    SELECT p_branch_id, 'bookings', p_booking_id, 'AVAILABILITY_OVERRIDE', NULL,
           v_detail || jsonb_build_object('message', v_ne_msg, 'override_reason', v_reason), auth.uid(), v_reason
     WHERE p_booking_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.audit_logs a
                        WHERE a.record_id = p_booking_id AND a.action_type = 'AVAILABILITY_OVERRIDE'
                          AND a.new_data->>'code' = 'THERAPIST_NOT_ELIGIBLE' AND a.new_data->>'therapist_id' = p_therapist_id::text
                          AND a.changed_at = now());
  END IF;

  -- Fitness: a class holds its instructor whatever the availability switch says, and no reason overrides it.
  IF NOT p_skip_availability THEN
    SELECT k.* INTO r FROM public._class_clash(p_therapist_id, NULL, p_start_datetime,
      COALESCE(p_end_datetime, p_start_datetime + interval '1 minute')) k;
    IF FOUND THEN
      RAISE EXCEPTION 'OVERLAP: % teaches % %', COALESCE(v_therapist_name, 'This staff member'), r.name,
        to_char(r.start_time, 'HH24:MI') || '–' || to_char(r.end_time, 'HH24:MI')
        USING ERRCODE = 'PT409', DETAIL = jsonb_build_object('code', 'OVERLAP', 'reason', 'class', 'therapist_id', p_therapist_id,
          'therapist_name', v_therapist_name, 'date', p_date,
          'start', to_char(p_start_datetime AT TIME ZONE 'Asia/Kathmandu', 'HH24:MI'),
          'end', to_char(COALESCE(p_end_datetime, p_start_datetime) AT TIME ZONE 'Asia/Kathmandu', 'HH24:MI'),
          'range_start', to_char(r.start_time, 'HH24:MI'), 'range_end', to_char(r.end_time, 'HH24:MI'), 'label', r.name)::text;
    END IF;
  END IF;

  -- ---- availability rule (per-tenant switch)
  IF NOT p_skip_availability THEN
    SELECT o.enforce_staff_availability INTO v_enforce
      FROM public.branches br JOIN public.organizations o ON o.id = br.org_id WHERE br.id = p_branch_id;
  END IF;

  IF COALESCE(v_enforce, false) THEN
    v_s := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (p_start_datetime - v_day0)) / 60)::int);
    v_e := LEAST(1440, CEIL(EXTRACT(EPOCH FROM (COALESCE(p_end_datetime, p_start_datetime + interval '1 minute') - v_day0)) / 60)::int);
    IF v_e <= v_s THEN v_e := v_s + 1; END IF;

    FOR r IN
      SELECT x.* FROM (
        SELECT DISTINCT ON (u.code) u.*,
               CASE u.code WHEN 'ON_LEAVE' THEN 1 WHEN 'OVERLAP' THEN 2 WHEN 'OTHER_BRANCH' THEN 3
                           WHEN 'BLOCKED' THEN 4 WHEN 'ON_BREAK' THEN 5 ELSE 6 END AS prio
          FROM public.therapist_unavailable_ranges(p_therapist_id, p_date, p_branch_id, p_booking_id) u
         WHERE u.start_min < v_e AND u.end_min > v_s
         ORDER BY u.code, u.start_min
      ) x ORDER BY x.prio
    LOOP
      v_msg := CASE r.code
        WHEN 'ON_LEAVE' THEN COALESCE(v_therapist_name, 'This staff member') ||
             CASE r.reason WHEN 'leave_half' THEN ' is off ' || public.minutes_to_hhmm(r.start_min) || '–' || public.minutes_to_hhmm(r.end_min)
                           ELSE ' is on leave on this date' END
        WHEN 'OVERLAP' THEN COALESCE(v_therapist_name, 'This staff member') || ' already has a booking ' ||
             public.minutes_to_hhmm(r.start_min) || '–' || public.minutes_to_hhmm(r.end_min)
        WHEN 'OTHER_BRANCH' THEN COALESCE(v_therapist_name, 'This staff member') || ' is at ' || COALESCE(r.label, 'another branch') || ' at this time'
        WHEN 'BLOCKED' THEN COALESCE(v_therapist_name, 'This staff member') || ' is blocked ' ||
             public.minutes_to_hhmm(r.start_min) || '–' || public.minutes_to_hhmm(r.end_min) ||
             CASE WHEN r.label IS NULL OR r.label = '' THEN '' ELSE ' (' || r.label || ')' END
        WHEN 'ON_BREAK' THEN COALESCE(v_therapist_name, 'This staff member') || ' is on a break ' ||
             public.minutes_to_hhmm(r.start_min) || '–' || public.minutes_to_hhmm(r.end_min)
        ELSE COALESCE(v_therapist_name, 'This staff member') ||
             CASE r.reason WHEN 'before_shift' THEN ' is off until ' || public.minutes_to_hhmm(r.end_min)
                           WHEN 'after_shift' THEN '''s shift ends at ' || public.minutes_to_hhmm(r.start_min)
                           ELSE ' is not working on this date' END
      END;
      v_detail := jsonb_build_object('code', r.code, 'reason', r.reason, 'therapist_id', p_therapist_id,
        'therapist_name', v_therapist_name, 'date', p_date,
        'start', public.minutes_to_hhmm(v_s), 'end', public.minutes_to_hhmm(v_e),
        'range_start', public.minutes_to_hhmm(r.start_min), 'range_end', public.minutes_to_hhmm(r.end_min), 'label', r.label);

      IF r.code IN ('ON_LEAVE', 'OVERLAP') OR v_reason = '' THEN
        RAISE EXCEPTION '%: %', r.code, v_msg USING ERRCODE = 'PT409', DETAIL = v_detail::text;
      END IF;

      -- overridable code with a reason supplied: managers/admins only
      v_role := public.get_user_role();
      IF v_role IS DISTINCT FROM 'manager'::user_role AND v_role IS DISTINCT FROM 'admin'::user_role THEN
        RAISE EXCEPTION 'OVERRIDE_NOT_ALLOWED: Only a manager or admin can book outside a staff member''s availability.'
          USING ERRCODE = 'PT403', DETAIL = v_detail::text;
      END IF;
      INSERT INTO public.audit_logs (branch_id, table_name, record_id, action_type, old_data, new_data, changed_by, reason)
      SELECT p_branch_id, 'bookings', p_booking_id, 'AVAILABILITY_OVERRIDE', NULL,
             v_detail || jsonb_build_object('message', v_msg, 'override_reason', v_reason), auth.uid(), v_reason
       WHERE p_booking_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.audit_logs a
                          WHERE a.record_id = p_booking_id AND a.action_type = 'AVAILABILITY_OVERRIDE'
                            AND a.new_data->>'code' = r.code AND a.new_data->>'therapist_id' = p_therapist_id::text
                            AND a.new_data->>'start' = v_detail->>'start' AND a.changed_at = now());
    END LOOP;
  END IF;

  SELECT status, check_out_time INTO v_attendance
  FROM public.therapist_attendance
  WHERE therapist_id = p_therapist_id AND date = p_date;

  IF public._attendance_off_day(v_attendance.status::text) THEN   -- ZNLY-586: the same rule as the public grid
    RAISE EXCEPTION 'THERAPIST_ABSENT: % is marked as % on this date.',
      COALESCE(v_therapist_name, 'This therapist'), v_attendance.status
      USING ERRCODE = 'P0006';
  END IF;

  IF v_attendance.check_out_time IS NOT NULL AND p_start_datetime >= v_attendance.check_out_time THEN
    RAISE EXCEPTION 'THERAPIST_CHECKED_OUT: % already checked out for this date.',
      COALESCE(v_therapist_name, 'This therapist')
      USING ERRCODE = 'P0006';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.therapist_unavailable_ranges(p_therapist_id uuid, p_date date, p_branch_id uuid DEFAULT NULL::uuid, p_exclude_booking_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(start_min integer, end_min integer, code text, reason text, label text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
DECLARE
  v_branch uuid;
  v_shift  jsonb;
  v_day0   timestamptz := (p_date::timestamp AT TIME ZONE 'Asia/Kathmandu');
  v_day1   timestamptz := ((p_date + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu');
  v_allow  boolean;
BEGIN
  SELECT COALESCE(p_branch_id, t.branch_id) INTO v_branch FROM public.therapists t WHERE t.id = p_therapist_id;
  v_shift := public.therapist_shift_for(p_therapist_id, p_date, v_branch);

  -- Staff-overlap rule: an existing booking is judged by its own stamp (bookings.allows_overlap); a booking that does not exist
  -- yet by its org's current setting (which is what the stamp trigger will write). The one place every reader and guard asks.
  v_allow := COALESCE(
    (SELECT b0.allows_overlap FROM public.bookings b0 WHERE b0.id = p_exclude_booking_id),
    (SELECT o.allow_staff_overlap FROM public.branches br JOIN public.organizations o ON o.id = br.org_id WHERE br.id = v_branch),
    false);

  -- full-day leave
  RETURN QUERY SELECT 0, 1440, 'ON_LEAVE'::text, 'leave_full'::text, ta.status::text
    FROM public.therapist_attendance ta
   WHERE ta.therapist_id = p_therapist_id AND ta.date = p_date
     AND ta.status::text IN ('Absent', 'Leave', 'Annual Leave', 'Sick Leave', 'Day Off');
  -- half-day leave
  RETURN QUERY SELECT (x->>'start_min')::int, (x->>'end_min')::int, 'ON_LEAVE'::text, 'leave_half'::text, NULL::text
    FROM jsonb_array_elements(v_shift->'off') x;

  -- shift
  IF NOT (v_shift->>'works')::boolean THEN
    RETURN QUERY SELECT 0, 1440, 'OFF_SHIFT'::text, 'day_off'::text, NULL::text;
  ELSIF v_shift->>'start_min' IS NOT NULL THEN
    IF (v_shift->>'start_min')::int > 0 THEN
      RETURN QUERY SELECT 0, (v_shift->>'start_min')::int, 'OFF_SHIFT'::text, 'before_shift'::text, NULL::text;
    END IF;
    IF (v_shift->>'end_min')::int < 1440 THEN
      RETURN QUERY SELECT (v_shift->>'end_min')::int, 1440, 'OFF_SHIFT'::text, 'after_shift'::text, NULL::text;
    END IF;
  END IF;

  -- breaks
  RETURN QUERY SELECT (x->>'start_min')::int, (x->>'end_min')::int, 'ON_BREAK'::text, 'break'::text, x->>'name'
    FROM jsonb_array_elements(v_shift->'breaks') x
   WHERE (v_shift->>'works')::boolean;

  -- manual blocks: this therapist's, and whole-location ones (no room, no therapist) at the booking branch
  RETURN QUERY
  SELECT (EXTRACT(EPOCH FROM mb.start_time) / 60)::int,
         LEAST(1440, (EXTRACT(EPOCH FROM mb.start_time) / 60)::int + mb.duration_minutes),
         'BLOCKED'::text, 'block'::text, mb.description
    FROM public.manual_blocks mb
   CROSS JOIN LATERAL (
     SELECT public.manual_block_occurrence_date(mb.block_date, mb.recurrence_freq, mb.recurrence_interval, n) AS occ_date
       FROM generate_series(0, CASE WHEN mb.recurrence_freq IS NULL THEN 0 ELSE LEAST(COALESCE(mb.recurrence_count, 500) - 1, 500) END) AS n
   ) occ
   WHERE (mb.therapist_id = p_therapist_id OR (mb.therapist_id IS NULL AND mb.room_id IS NULL AND mb.branch_id = v_branch))
     AND mb.is_cancelled = false
     AND mb.block_date <= p_date
     AND occ.occ_date = p_date
     AND (mb.recurrence_end_date IS NULL OR occ.occ_date <= mb.recurrence_end_date)
     AND NOT EXISTS (SELECT 1 FROM public.manual_block_exceptions mbe
                      WHERE mbe.series_id = mb.series_id AND mbe.exception_date = occ.occ_date);

  -- transfer windows: while a window is open the therapist is bookable only at its destination.
  -- A window ends at revert_at / reverted_at, or when the next transfer of the same therapist starts.
  RETURN QUERY
  WITH w AS (
    SELECT st.to_branch_id, st.revert_at, st.reverted, st.reverted_at,
           ((st.effective_date + COALESCE(st.start_time, '00:00'::time)) AT TIME ZONE 'Asia/Kathmandu') AS ws
      FROM public.staff_transfers st WHERE st.therapist_id = p_therapist_id
  ), w2 AS (
    SELECT w.*, LEAST(COALESCE(w.revert_at, 'infinity'::timestamptz),
                      CASE WHEN w.reverted THEN COALESCE(w.reverted_at, w.ws) ELSE 'infinity'::timestamptz END,
                      COALESCE(lead(w.ws) OVER (ORDER BY w.ws), 'infinity'::timestamptz)) AS we
      FROM w
  )
  SELECT GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (w2.ws - v_day0)) / 60)::int),
         LEAST(1440, CASE WHEN w2.we = 'infinity' THEN 1440 ELSE CEIL(EXTRACT(EPOCH FROM (w2.we - v_day0)) / 60)::int END),
         'OTHER_BRANCH'::text, 'other_branch'::text, (SELECT name FROM public.branches WHERE id = w2.to_branch_id)
    FROM w2
   WHERE w2.to_branch_id <> v_branch AND w2.ws < v_day1 AND w2.we > v_day0;

  -- ZNLY-113: away from home, they are bookable here only inside a window into this branch. Mark every other minute.
  IF v_branch IS DISTINCT FROM (SELECT t.branch_id FROM public.therapists t WHERE t.id = p_therapist_id) THEN
    RETURN QUERY
    -- Every minute of the day OUTSIDE the union of this branch's windows (two visits in one day leave the gap between them marked too).
    WITH wins AS (
      SELECT GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (w.ws - v_day0)) / 60)::int) AS s,
             CASE WHEN w.we = 'infinity' THEN 1440 ELSE LEAST(1440, CEIL(EXTRACT(EPOCH FROM (w.we - v_day0)) / 60)::int) END AS e
        FROM public._staff_transfer_windows(ARRAY[p_therapist_id]) w
       WHERE w.to_branch_id = v_branch AND NOT w.is_return_leg AND NOT w.is_permanent
         AND w.ws < v_day1 AND w.we > v_day0
    ), ordered AS (
      SELECT o.s, COALESCE(max(o.e) OVER (ORDER BY o.s, o.e ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS prev_e FROM wins o
    ), gaps AS (
      SELECT ordered.prev_e AS s, ordered.s AS e FROM ordered WHERE ordered.s > ordered.prev_e
      UNION ALL
      SELECT COALESCE((SELECT max(wins.e) FROM wins), 0), 1440
    ), home AS (SELECT (SELECT name FROM public.branches WHERE id = t.branch_id) AS n FROM public.therapists t WHERE t.id = p_therapist_id)
    SELECT g.s, g.e, 'OTHER_BRANCH'::text, 'other_branch'::text, (SELECT n FROM home)
      FROM gaps g
     WHERE g.e > g.s;
  END IF;

  -- Fitness: classes this person teaches. Outside v_allow: a class is never shared.
  RETURN QUERY
  SELECT GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (c.start_datetime - v_day0)) / 60)::int),
         LEAST(1440, CEIL(EXTRACT(EPOCH FROM (c.end_datetime - v_day0)) / 60)::int),
         'OVERLAP'::text, 'class'::text, sv.name
    FROM public.class_sessions c JOIN public.services sv ON sv.id = c.service_id
   WHERE c.therapist_id = p_therapist_id AND c.status <> 'cancelled'
     AND c.start_datetime < v_day1 AND c.end_datetime > v_day0;

  IF NOT v_allow THEN
    -- overlapping bookings: own, companion (junction) and combo items
    RETURN QUERY
    SELECT GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (b.start_datetime - v_day0)) / 60)::int),
           LEAST(1440, CEIL(EXTRACT(EPOCH FROM (b.end_datetime - v_day0)) / 60)::int),
           'OVERLAP'::text, 'booking'::text, b.booking_number
      FROM public.bookings b
     WHERE b.therapist_id = p_therapist_id AND b.status NOT IN ('Cancelled', 'No Show')
       AND (p_exclude_booking_id IS NULL OR b.id <> p_exclude_booking_id)
       AND b.start_datetime < v_day1 AND b.end_datetime > v_day0
       -- ZNLY-574: same rows (a looser [] overlap, the line above stays the exact test); lets idx_bookings_therapist_span bound BOTH ends,
       -- where (therapist_id, start_datetime) read the person's whole booking history on every call.
       AND tstzrange(b.start_datetime, GREATEST(b.start_datetime, b.end_datetime), '[]') && tstzrange(v_day0, v_day1, '[]');
    RETURN QUERY
    SELECT GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (x.s - v_day0)) / 60)::int),
           LEAST(1440, CEIL(EXTRACT(EPOCH FROM (x.e - v_day0)) / 60)::int),
           'OVERLAP'::text, 'booking'::text, x.num
      FROM (
        SELECT (b2.date + COALESCE(bt.start_time, b2.start_time)) AT TIME ZONE 'Asia/Kathmandu' AS s,
               (b2.date + COALESCE(bt.end_time, b2.end_time)) AT TIME ZONE 'Asia/Kathmandu' AS e,
               b2.booking_number AS num
          FROM public.booking_therapists bt JOIN public.bookings b2 ON b2.id = bt.booking_id
         WHERE bt.therapist_id = p_therapist_id AND b2.status NOT IN ('Cancelled', 'No Show')
           AND (p_exclude_booking_id IS NULL OR bt.booking_id <> p_exclude_booking_id)
           AND b2.date BETWEEN p_date - 1 AND p_date + 1
        UNION ALL
        SELECT bci.start_datetime, bci.end_datetime, b3.booking_number
          FROM public.booking_combo_items bci JOIN public.bookings b3 ON b3.id = bci.booking_id
         WHERE bci.therapist_id = p_therapist_id AND b3.status NOT IN ('Cancelled', 'No Show')
           AND bci.start_datetime IS NOT NULL
           AND (p_exclude_booking_id IS NULL OR bci.booking_id <> p_exclude_booking_id)
      ) x
     WHERE x.s < v_day1 AND x.e > v_day0;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public._room_places_used(p_room uuid, p_start timestamptz, p_end timestamptz, p_booking uuid, p_line uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
STABLE
AS $function$
BEGIN
  -- plpgsql, not sql: its plan is cached per session; a non-inlined sql function is planned again on every trigger call.
  -- No SET search_path (tables are schema-qualified instead): it runs on every booking write, so no per-call settings save/restore.
  -- Timed against the old inline counts: no difference beyond noise (ZNLY-583 report).
  RETURN (
    (SELECT count(*)
       FROM public.bookings b
      WHERE b.room_id = p_room
        AND b.status NOT IN ('Cancelled', 'No Show')
        AND b.id IS DISTINCT FROM p_booking
        AND tstzrange(b.start_datetime, b.end_datetime) && tstzrange(p_start, p_end)
        AND NOT EXISTS (SELECT 1 FROM public.booking_combo_items x
                         WHERE x.booking_id = b.id AND x.room_id = p_room AND x.start_datetime IS NOT NULL))
    +
    (SELECT count(*)
       FROM public.booking_therapists bt
       JOIN public.bookings b2 ON b2.id = bt.booking_id
      WHERE bt.room_id = p_room
        AND b2.status NOT IN ('Cancelled', 'No Show')
        AND bt.booking_id IS DISTINCT FROM p_booking
        AND tstzrange(
              (b2.date + COALESCE(bt.start_time, b2.start_time)) AT TIME ZONE 'Asia/Kathmandu',
              (b2.date + COALESCE(bt.end_time, b2.end_time)) AT TIME ZONE 'Asia/Kathmandu'
            ) && tstzrange(p_start, p_end))
    +
    (SELECT count(*)
       FROM public.booking_combo_items c
       JOIN public.bookings b3 ON b3.id = c.booking_id
      WHERE c.room_id = p_room
        AND b3.status NOT IN ('Cancelled', 'No Show')
        AND c.start_datetime IS NOT NULL
        AND c.start_datetime < p_end
        AND tstzrange(c.start_datetime, c.end_datetime) && tstzrange(p_start, p_end)
        AND CASE WHEN p_line IS NULL THEN c.booking_id IS DISTINCT FROM p_booking ELSE c.id IS DISTINCT FROM p_line END)
    +
    -- a class takes the whole room
    CASE WHEN public._room_has_class(p_room, p_start, p_end) THEN 1000000 ELSE 0 END
  )::integer;
END
$function$;

CREATE OR REPLACE FUNCTION public.public_get_services(p_org_slug text) RETURNS TABLE(name text, duration_minutes integer, price_npr numeric, description text, category_name text, category_id uuid, category_display_order integer, effective_price_npr numeric, is_on_offer boolean, original_price_npr numeric, active_campaign_name text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT
    s.name,
    s.duration_minutes,
    s.price_npr,
    s.description,
    s.category AS category_name,
    sc.id      AS category_id,
    COALESCE(sc.display_order, 2147483647) AS category_display_order,
    CASE
      WHEN camp.discount_percent IS NOT NULL THEN ROUND(s.price_npr * (1 - camp.discount_percent / 100.0), 2)
      ELSE p.effective_price_npr
    END AS effective_price_npr,
    (camp.discount_percent IS NOT NULL OR p.is_on_offer) AS is_on_offer,
    CASE
      WHEN camp.discount_percent IS NOT NULL THEN s.price_npr
      ELSE p.original_price_npr
    END AS original_price_npr,
    camp.campaign_name AS active_campaign_name
  FROM public.services s
  JOIN public.organizations o ON o.id = s.org_id
  LEFT JOIN public.service_categories sc
    ON sc.org_id = s.org_id
   AND sc.name = s.category
  CROSS JOIN LATERAL public.compute_service_offer_pricing(
    s.price_npr, s.offer_enabled, s.offer_type, s.offer_value,
    COALESCE(sc.offer_enabled, false), sc.offer_percent
  ) p
  LEFT JOIN LATERAL public.get_active_campaign_discount_percent(s.id, sc.id, s.org_id) camp ON true
  WHERE o.slug = p_org_slug
    AND o.is_active = true
    AND s.is_active = true
    AND NOT s.is_class
  ORDER BY category_display_order, s.category, s.name;
$$;

CREATE OR REPLACE FUNCTION public.can_delete_room(p_room_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM bookings WHERE room_id = p_room_id LIMIT 1
  )
    AND NOT EXISTS (SELECT 1 FROM public.class_sessions WHERE room_id = p_room_id)
    AND NOT EXISTS (SELECT 1 FROM public.class_schedules WHERE room_id = p_room_id);
$$;

CREATE OR REPLACE FUNCTION public.can_delete_service(p_service_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM bookings WHERE service_id = p_service_id LIMIT 1
  )
    AND NOT EXISTS (SELECT 1 FROM public.class_sessions WHERE service_id = p_service_id)
    AND NOT EXISTS (SELECT 1 FROM public.class_schedules WHERE service_id = p_service_id);
$$;

CREATE OR REPLACE FUNCTION public.can_delete_therapist(p_therapist_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM bookings WHERE therapist_id = p_therapist_id LIMIT 1
  )
    AND NOT EXISTS (SELECT 1 FROM public.class_sessions WHERE therapist_id = p_therapist_id)
    AND NOT EXISTS (SELECT 1 FROM public.class_schedules WHERE therapist_id = p_therapist_id);
$$;


NOTIFY pgrst, 'reload schema';

INSERT INTO public.schema_migrations (version, name)
VALUES ('546', 'fitness-classes')
ON CONFLICT (version) DO NOTHING;

COMMIT;
