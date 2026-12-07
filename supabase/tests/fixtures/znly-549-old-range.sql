-- ZNLY-549 golden check only: the "any professional" reader exactly as migration 472 left it (per staff x day x start), as pg_temp.znly549_old_range.
-- Generated from supabase/migration-472-staff-show-online.sql; never applied to a database.
CREATE OR REPLACE FUNCTION pg_temp.znly549_old_range(
  p_branch_id uuid,
  p_start_date date,
  p_end_date date,
  p_service_id uuid DEFAULT NULL,
  p_duration_minutes integer DEFAULT NULL
)
RETURNS TABLE (
  booking_date date,
  start_time time,
  duration_minutes int,
  room_id uuid,
  therapist_gender text,
  gender_preference text,
  counts_as_online_capacity boolean,
  source text
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path TO 'public'
AS $$
  SELECT
    b.date AS booking_date,
    b.start_time,
    GREATEST(1, (EXTRACT(EPOCH FROM (b.end_time - b.start_time)) / 60)::int) AS duration_minutes,
    b.room_id,
    t.gender AS therapist_gender,
    b.gender_preference,
    -- Same predicate as check_branch_online_capacity()'s occupied-count query.
    (b.therapist_id IS NULL AND b.created_by IS NULL) AS counts_as_online_capacity,
    'booking'::text AS source
  FROM public.bookings b
  LEFT JOIN public.therapists t ON t.id = b.therapist_id
  WHERE b.branch_id = p_branch_id
    AND b.date BETWEEN p_start_date AND p_end_date
    AND b.status NOT IN ('Cancelled', 'No Show')

  UNION ALL

  -- Room-scoped blocks: one row per capacity unit, so the room reads as fully occupied for the block's whole span.
  SELECT
    occ.occ_date AS booking_date,
    mb.start_time,
    mb.duration_minutes,
    mb.room_id,
    NULL::text AS therapist_gender,
    NULL::text AS gender_preference,
    false AS counts_as_online_capacity,
    'block'::text AS source
  FROM public.manual_blocks mb
  JOIN public.rooms r ON r.id = mb.room_id
  CROSS JOIN LATERAL (
    SELECT public.manual_block_occurrence_date(mb.block_date, mb.recurrence_freq, mb.recurrence_interval, n) AS occ_date
    FROM generate_series(0, CASE WHEN mb.recurrence_freq IS NULL THEN 0 ELSE LEAST(COALESCE(mb.recurrence_count, 500) - 1, 500) END) AS n
  ) occ
  CROSS JOIN LATERAL generate_series(1, GREATEST(1, r.capacity)) AS unit
  WHERE mb.branch_id = p_branch_id
    AND mb.room_id IS NOT NULL
    AND mb.prevent_online_booking = true
    AND mb.is_cancelled = false
    AND occ.occ_date BETWEEN p_start_date AND p_end_date
    AND (mb.recurrence_end_date IS NULL OR occ.occ_date <= mb.recurrence_end_date)
    AND NOT EXISTS (
      SELECT 1 FROM public.manual_block_exceptions mbe
      WHERE mbe.series_id = mb.series_id AND mbe.exception_date = occ.occ_date
    )

  UNION ALL

  -- Whole-location blocks (no room, no therapist): same full-capacity treatment, for every active room in the branch.
  SELECT
    occ.occ_date AS booking_date,
    mb.start_time,
    mb.duration_minutes,
    r.id AS room_id,
    NULL::text AS therapist_gender,
    NULL::text AS gender_preference,
    false AS counts_as_online_capacity,
    'block'::text AS source
  FROM public.manual_blocks mb
  JOIN public.rooms r ON r.branch_id = mb.branch_id AND r.is_active = true
  CROSS JOIN LATERAL (
    SELECT public.manual_block_occurrence_date(mb.block_date, mb.recurrence_freq, mb.recurrence_interval, n) AS occ_date
    FROM generate_series(0, CASE WHEN mb.recurrence_freq IS NULL THEN 0 ELSE LEAST(COALESCE(mb.recurrence_count, 500) - 1, 500) END) AS n
  ) occ
  CROSS JOIN LATERAL generate_series(1, GREATEST(1, r.capacity)) AS unit
  WHERE mb.branch_id = p_branch_id
    AND mb.room_id IS NULL
    AND mb.therapist_id IS NULL
    AND mb.prevent_online_booking = true
    AND mb.is_cancelled = false
    AND occ.occ_date BETWEEN p_start_date AND p_end_date
    AND (mb.recurrence_end_date IS NULL OR occ.occ_date <= mb.recurrence_end_date)
    AND NOT EXISTS (
      SELECT 1 FROM public.manual_block_exceptions mbe
      WHERE mbe.series_id = mb.series_id AND mbe.exception_date = occ.occ_date
    )

  UNION ALL

  -- "Any professional": a start is offered only if at least one eligible therapist is on shift and free for the whole
  -- duration (shift, breaks, leave, blocks, transfers and other bookings all count). One row per start time that must NOT be
  -- offered; match on equality, never overlap.
  SELECT
    d.d::date AS booking_date,
    make_time(s.s / 60, s.s % 60, 0) AS start_time,
    15 AS duration_minutes,
    NULL::uuid AS room_id,
    NULL::text AS therapist_gender,
    NULL::text AS gender_preference,
    false AS counts_as_online_capacity,
    'no_staff'::text AS source
  FROM public.branches br
  JOIN public.organizations o ON o.id = br.org_id AND o.enforce_staff_availability
  CROSS JOIN generate_series(p_start_date::timestamp, LEAST(p_end_date, p_start_date + 90)::timestamp, interval '1 day') AS d(d)
  CROSS JOIN LATERAL generate_series(
    COALESCE((EXTRACT(EPOCH FROM br.open_time) / 60)::int, 0),
    COALESCE((EXTRACT(EPOCH FROM br.close_time) / 60)::int, 1440) - p_duration_minutes, 15) AS s(s)
  WHERE br.id = p_branch_id
    AND p_service_id IS NOT NULL AND p_duration_minutes IS NOT NULL AND p_duration_minutes > 0
    AND NOT EXISTS (
      SELECT 1
      FROM public.therapists t
      WHERE t.org_id = br.org_id AND t.is_active = true AND t.is_service_staff = true
        AND t.show_online = true   -- ZNLY-539: a hidden person never makes an "any professional" start available
        AND (
          (t.branch_id = br.id
           AND (NOT EXISTS (SELECT 1 FROM public.service_therapists st JOIN public.therapists tt ON tt.id = st.therapist_id
                             WHERE st.service_id = p_service_id AND tt.branch_id = br.id)
                OR EXISTS (SELECT 1 FROM public.service_therapists st WHERE st.service_id = p_service_id AND st.therapist_id = t.id)))
          -- ZNLY-113: a lent therapist counts only on window days and only for services they do at home
          OR (t.branch_id <> br.id AND public._therapist_visits_branch_on(t.id, br.id, d.d::date)
              AND public._visitor_service_ok(t.id, p_service_id))
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.therapist_unavailable_ranges(t.id, d.d::date, br.id) u
          WHERE u.start_min < s.s + p_duration_minutes AND u.end_min > s.s)
    );
$$;
