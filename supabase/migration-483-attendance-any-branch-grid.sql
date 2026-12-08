-- Migration 483 (ZNLY-586): the public grid counts leave and checkout at ANY branch, like the booking guard.
-- Bug (marketplace ZMKT-61): public_check_therapist_bookings_range (body: _public_check_therapist_bookings_range_impl, migration 361 renamed
--   by 385) read therapist_attendance only WHERE ta.branch_id = p_branch_id. check_therapist_booking_guards (433) reads the person's one row
--   for the day wherever it was recorded (THERAPIST_ABSENT / THERAPIST_CHECKED_OUT). So a lent therapist on leave or checked out at home showed
--   free on the grid and the customer was refused at Confirm. Section (g) covered leave at any branch only with enforce_staff_availability on.
-- Fix: one rule, two readers.
--   _attendance_off_day(status): the leave-like statuses (Absent, Leave, Annual Leave, Sick Leave, Day Off), now read by BOTH the guard and the grid.
--   _impl (f)/(f2): attendance of this org's people listed for this branch (home staff, lent staff on window days) at any branch, plus rows
--   recorded at this branch (as before). Same output columns and sources; no leave reason; whatever enforce_staff_availability is.
--   check_therapist_booking_guards: 433's body, only the status line now calls the helper (same statuses, same codes).
-- Only _impl is redefined (385: never CREATE OR REPLACE the public wrapper). Grants kept (CREATE OR REPLACE keeps ACLs); the helper is internal.
-- P7: none of these is a screen/panel/jsonb function or has a `p_x IS NULL OR` filter; plan settings unchanged (as 361/433).
-- Idempotent. Rollback (manual): re-run the _impl body from migration 361 (renamed) and the guard from 433; DROP FUNCTION public._attendance_off_day(text).

BEGIN;

CREATE OR REPLACE FUNCTION public._attendance_off_day(p_status text)
RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$   -- no SET: a SET stops the planner inlining it; the body names no object
  SELECT p_status IN ('Absent', 'Leave', 'Annual Leave', 'Sick Leave', 'Day Off');
$$;
REVOKE ALL ON FUNCTION public._attendance_off_day(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._public_check_therapist_bookings_range_impl(p_org_slug text, p_branch_id uuid, p_start_date date, p_end_date date)
 RETURNS TABLE(therapist_id uuid, busy_date date, start_time time without time zone, duration_minutes integer, source text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_end_date - p_start_date > 90 THEN
    RAISE EXCEPTION 'public_check_therapist_bookings_range: range may not exceed 90 days';
  END IF;

  RETURN QUERY
  -- ZNLY-586: attendance rows of this org's people the grid lists for this branch (own staff, lent staff on their window days) plus
  -- any row recorded at this branch (as before), wherever the row was recorded. One row per person per day (uq_therapist_attendance).
  WITH att AS (
    SELECT ta.therapist_id, ta.date, ta.status, ta.check_out_time
    FROM public.branches br
    JOIN public.organizations org ON org.id = br.org_id AND org.slug = p_org_slug
    JOIN public.therapists t ON t.org_id = br.org_id
    JOIN public.therapist_attendance ta ON ta.therapist_id = t.id
    WHERE br.id = p_branch_id
      AND ta.date BETWEEN p_start_date AND p_end_date
      AND (p_end_date - p_start_date) <= 90
      AND (public._attendance_off_day(ta.status::text) OR ta.check_out_time IS NOT NULL)
      AND (ta.branch_id = p_branch_id OR t.branch_id = p_branch_id
           -- the window check only for people with a transfer into this branch (per row for everyone: 45 ms instead of 1 ms, 40 staff elsewhere)
           OR (t.id IN (SELECT st.therapist_id FROM public.staff_transfers st WHERE st.to_branch_id = p_branch_id)
               AND public._therapist_visits_branch_on(t.id, p_branch_id, ta.date)))
  )
  -- a) Directly-assigned bookings
  SELECT
    b.therapist_id,
    b.date AS busy_date,
    b.start_time,
    GREATEST(1, (EXTRACT(EPOCH FROM (b.end_time - b.start_time)) / 60)::int) AS duration_minutes,
    'booking'::text AS source
  FROM public.bookings b
  JOIN public.branches br ON br.id = p_branch_id
  JOIN public.organizations org ON org.id = br.org_id AND org.slug = p_org_slug
  WHERE b.branch_id = p_branch_id
    AND b.therapist_id IS NOT NULL
    AND b.date BETWEEN p_start_date AND p_end_date
    AND (p_end_date - p_start_date) <= 90
    AND b.status NOT IN ('Cancelled', 'No Show')

  UNION ALL

  -- b) booking_therapists junction rows (couple/companion assignments) — per-therapist
  -- start/end within the booking window.
  SELECT
    bt.therapist_id,
    b.date AS busy_date,
    bt.start_time,
    GREATEST(1, (EXTRACT(EPOCH FROM (bt.end_time - bt.start_time)) / 60)::int) AS duration_minutes,
    'booking'::text AS source
  FROM public.booking_therapists bt
  JOIN public.bookings b ON b.id = bt.booking_id
  JOIN public.branches br ON br.id = p_branch_id
  JOIN public.organizations org ON org.id = br.org_id AND org.slug = p_org_slug
  WHERE b.branch_id = p_branch_id
    AND bt.start_time IS NOT NULL
    AND bt.end_time IS NOT NULL
    AND b.date BETWEEN p_start_date AND p_end_date
    AND (p_end_date - p_start_date) <= 90
    AND b.status NOT IN ('Cancelled', 'No Show')

  UNION ALL

  -- c) Unassigned online bookings — NULL therapist_id on purpose: this is what lets
  -- "Any professional" see pending, not-yet-assigned demand instead of ignoring it.
  SELECT
    NULL::uuid AS therapist_id,
    b.date AS busy_date,
    b.start_time,
    GREATEST(1, (EXTRACT(EPOCH FROM (b.end_time - b.start_time)) / 60)::int) AS duration_minutes,
    'unassigned'::text AS source
  FROM public.bookings b
  JOIN public.branches br ON br.id = p_branch_id
  JOIN public.organizations org ON org.id = br.org_id AND org.slug = p_org_slug
  WHERE b.branch_id = p_branch_id
    AND b.therapist_id IS NULL
    AND b.created_by IS NULL
    AND b.date BETWEEN p_start_date AND p_end_date
    AND (p_end_date - p_start_date) <= 90
    AND b.status NOT IN ('Cancelled', 'No Show')

  UNION ALL

  -- d) Therapist-scoped manual blocks (migration-212's recurrence expansion, reused —
  -- migration-213 explicitly excludes these from the room-capacity RPC).
  SELECT
    mb.therapist_id,
    occ.occ_date AS busy_date,
    mb.start_time,
    mb.duration_minutes,
    'block'::text AS source
  FROM public.manual_blocks mb
  JOIN public.branches br ON br.id = p_branch_id
  JOIN public.organizations org ON org.id = br.org_id AND org.slug = p_org_slug
  CROSS JOIN LATERAL (
    SELECT public.manual_block_occurrence_date(mb.block_date, mb.recurrence_freq, mb.recurrence_interval, n) AS occ_date
    FROM generate_series(0, CASE WHEN mb.recurrence_freq IS NULL THEN 0 ELSE LEAST(COALESCE(mb.recurrence_count, 500) - 1, 500) END) AS n
  ) occ
  WHERE mb.branch_id = p_branch_id
    AND mb.therapist_id IS NOT NULL
    AND mb.prevent_online_booking = true
    AND mb.is_cancelled = false
    AND occ.occ_date BETWEEN p_start_date AND p_end_date
    AND (p_end_date - p_start_date) <= 90
    AND (mb.recurrence_end_date IS NULL OR occ.occ_date <= mb.recurrence_end_date)
    AND NOT EXISTS (
      SELECT 1 FROM public.manual_block_exceptions mbe
      WHERE mbe.series_id = mb.series_id AND mbe.exception_date = occ.occ_date
    )

  UNION ALL

  -- e) Whole-location blocks (no room, no therapist) fanned across every active
  -- service-staff therapist at the branch — same mechanism as (d), different scope.
  SELECT
    t.id AS therapist_id,
    occ.occ_date AS busy_date,
    mb.start_time,
    mb.duration_minutes,
    'block'::text AS source
  FROM public.manual_blocks mb
  JOIN public.branches br ON br.id = p_branch_id
  JOIN public.organizations org ON org.id = br.org_id AND org.slug = p_org_slug
  JOIN public.therapists t
    ON t.org_id = br.org_id AND t.is_active = true AND t.is_service_staff = true
  CROSS JOIN LATERAL (
    SELECT public.manual_block_occurrence_date(mb.block_date, mb.recurrence_freq, mb.recurrence_interval, n) AS occ_date
    FROM generate_series(0, CASE WHEN mb.recurrence_freq IS NULL THEN 0 ELSE LEAST(COALESCE(mb.recurrence_count, 500) - 1, 500) END) AS n
  ) occ
  WHERE mb.branch_id = p_branch_id
    AND (t.branch_id = mb.branch_id OR public._therapist_visits_branch_on(t.id, mb.branch_id, occ.occ_date))  -- ZNLY-113
    AND mb.room_id IS NULL
    AND mb.therapist_id IS NULL
    AND mb.prevent_online_booking = true
    AND mb.is_cancelled = false
    AND occ.occ_date BETWEEN p_start_date AND p_end_date
    AND (p_end_date - p_start_date) <= 90
    AND (mb.recurrence_end_date IS NULL OR occ.occ_date <= mb.recurrence_end_date)
    AND NOT EXISTS (
      SELECT 1 FROM public.manual_block_exceptions mbe
      WHERE mbe.series_id = mb.series_id AND mbe.exception_date = occ.occ_date
    )

  UNION ALL

  -- f) Attendance (ZNLY-586: at ANY branch, like check_therapist_booking_guards): a leave-like status blocks the whole day
  -- (half-day statuses deliberately not modeled).
  SELECT att.therapist_id, att.date AS busy_date, '00:00'::time AS start_time, 1440 AS duration_minutes, 'absence'::text AS source
  FROM att
  WHERE public._attendance_off_day(att.status::text)

  UNION ALL

  -- f2) Checkout tail: from the moment they checked out to the end of that day (the guard refuses a start at or after check_out_time).
  SELECT
    att.therapist_id,
    att.date AS busy_date,
    (att.check_out_time AT TIME ZONE 'Asia/Kathmandu')::time AS start_time,
    GREATEST(1, 1440 - (EXTRACT(HOUR FROM (att.check_out_time AT TIME ZONE 'Asia/Kathmandu')) * 60
      + EXTRACT(MINUTE FROM (att.check_out_time AT TIME ZONE 'Asia/Kathmandu')))::int) AS duration_minutes,
    'checkout'::text AS source
  FROM att
  WHERE att.check_out_time IS NOT NULL

  UNION ALL

  -- g) Staff availability (migration 353's rule), only for tenants with enforce_staff_availability on:
  -- off shift / day off, breaks, half-day leave, other-branch transfer windows and every manual block.
  -- Full-day leave stays on the 'absence' row above; booked time on the booking rows above.
  SELECT
    t.id AS therapist_id,
    d.d::date AS busy_date,
    make_time(u.start_min / 60, u.start_min % 60, 0) AS start_time,
    GREATEST(1, u.end_min - u.start_min) AS duration_minutes,
    CASE u.code WHEN 'OFF_SHIFT' THEN 'off' WHEN 'ON_BREAK' THEN 'break' WHEN 'ON_LEAVE' THEN 'leave'
                WHEN 'OTHER_BRANCH' THEN 'other_branch' ELSE 'block' END AS source
  FROM public.branches br
  JOIN public.organizations org ON org.id = br.org_id AND org.slug = p_org_slug AND org.enforce_staff_availability
  JOIN public.therapists t ON t.org_id = br.org_id AND t.is_active = true AND t.is_service_staff = true
  CROSS JOIN generate_series(p_start_date::timestamp, p_end_date::timestamp, interval '1 day') AS d(d)
  CROSS JOIN LATERAL public.therapist_unavailable_ranges(t.id, d.d::date, br.id) u
  WHERE br.id = p_branch_id
    AND (t.branch_id = br.id OR public._therapist_visits_branch_on(t.id, br.id, d.d::date))  -- ZNLY-113
    AND (p_end_date - p_start_date) <= 90
    AND u.code <> 'OVERLAP'
    AND u.reason <> 'leave_full'
    AND u.start_min < 1440;
END;
$function$;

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

INSERT INTO public.schema_migrations (version, name) VALUES ('483', 'attendance-any-branch-grid') ON CONFLICT (version) DO NOTHING;

COMMIT;
