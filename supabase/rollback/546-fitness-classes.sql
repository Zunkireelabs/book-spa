-- Rollback of migration 546 (fitness classes). DESTRUCTIVE: drops every class and schedule. Roll back the app first.
-- Refused by the database if a class type already has bookings (PR 2 onwards).
BEGIN;
SET LOCAL lock_timeout = '5s';

SELECT cron.unschedule('class-extend-all') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'class-extend-all');

-- the previous function bodies first, so nothing refers to a class table when it goes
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
  ORDER BY category_display_order, s.category, s.name;
$$;

CREATE OR REPLACE FUNCTION public.can_delete_room(p_room_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM bookings WHERE room_id = p_room_id LIMIT 1
  );
$$;

CREATE OR REPLACE FUNCTION public.can_delete_service(p_service_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM bookings WHERE service_id = p_service_id LIMIT 1
  );
$$;

CREATE OR REPLACE FUNCTION public.can_delete_therapist(p_therapist_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM bookings WHERE therapist_id = p_therapist_id LIMIT 1
  );
$$;

DROP TRIGGER IF EXISTS trg_guard_class_type_update ON public.services;
DROP FUNCTION IF EXISTS public._class_clash(uuid, uuid, timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public._class_block_clash(uuid, uuid, uuid, date, timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public._class_problem(uuid, uuid, uuid, uuid, date, time, integer);
DROP FUNCTION IF EXISTS public._class_lock(uuid, date[]);
DROP FUNCTION IF EXISTS public._class_validate(uuid, uuid, uuid, uuid, time, integer);
DROP FUNCTION IF EXISTS public.class_type_save(uuid, text, integer, numeric, text, text);
DROP FUNCTION IF EXISTS public.guard_class_type_update();
DROP FUNCTION IF EXISTS public.class_create(uuid, uuid, integer[], date, date, time, uuid, uuid, integer, date, boolean);
DROP FUNCTION IF EXISTS public.class_change(uuid, date, time, uuid, uuid, integer);
DROP FUNCTION IF EXISTS public.class_change_weekly(uuid, boolean, integer, time, uuid, uuid, integer, boolean);
DROP FUNCTION IF EXISTS public.class_cancel(uuid, text);
DROP FUNCTION IF EXISTS public.class_stop_weekly(uuid, boolean, boolean);
DROP FUNCTION IF EXISTS public.class_extend_all();
DROP FUNCTION IF EXISTS public.get_class_sessions(uuid, date, date);
DROP FUNCTION IF EXISTS public._room_has_class(uuid, timestamptz, timestamptz);
DROP TABLE IF EXISTS public.class_sessions;
DROP TABLE IF EXISTS public.class_schedules;
-- class types would otherwise come back as ordinary services
DELETE FROM public.services WHERE is_class;
ALTER TABLE public.services DROP CONSTRAINT IF EXISTS services_class_shape_check;
ALTER TABLE public.services DROP COLUMN IF EXISTS is_class;
DELETE FROM public.industries i WHERE i.id = 'fitness'
   AND NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.industry_type = i.id);

NOTIFY pgrst, 'reload schema';
DELETE FROM public.schema_migrations WHERE version = '546';
COMMIT;
