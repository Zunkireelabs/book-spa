-- Migration 474 (ZNLY-549, URGENT): the online booking page's 90-day slot read no longer times out.
--   public_check_branch_bookings_range with a service + duration adds 'no_staff' rows ("any professional": starts nobody eligible is free for).
--   That block called therapist_unavailable_ranges per staff x day x 15-min start (~55 ms a day): 90 days took 3.4 s for anon on prod (Sami's,
--   8 staff, enforce_staff_availability on) -> statement timeout (57014) -> the customer page showed "No openings found in the next 90 days".
--   Now set-based: the ranges are read ONCE per eligible staff x day and every start is matched against them. Same rule, same rows
--   (golden check old vs new over 7/31/90 days; see supabase/tests/znly-549.sql). Only _public_check_branch_bookings_range_impl changes
--   (body = migration 472's, which kept 376 + the show_online filter; the room / block parts are unchanged). The public name stays the 385 guard.
-- g2-ok: a LANGUAGE sql reader kept as 376/472 had it (no `p_x IS NULL OR` filter); the plpgsql conversion of these readers is the separate
--   speed ticket the lead filed.
--   Index: therapist_unavailable_ranges reads a therapist's bookings by therapist_id + time; the only index on therapist_id was the partial
--   GiST behind excl_therapist_overlap (NOT allows_overlap), which that query cannot use, so every call scanned the whole bookings table.
--   idx_bookings_therapist_start turns it into an index scan (local plan: Seq Scan 1.07 ms -> Bitmap Index 0.05 ms per call). Speeds every
--   availability guard too. Plain CREATE INDEX (migrations run in a transaction): brief write lock while it builds.
-- Idempotent: CREATE OR REPLACE + CREATE INDEX IF NOT EXISTS. Rollback (manual): re-run _public_check_branch_bookings_range_impl from
--   migration 472; DROP INDEX public.idx_bookings_therapist_start.

BEGIN;
SET LOCAL lock_timeout = '5s';   -- the CREATE INDEX fails cleanly instead of queueing bookings writes behind a long reader

CREATE INDEX IF NOT EXISTS idx_bookings_therapist_start ON public.bookings (therapist_id, start_datetime);

CREATE OR REPLACE FUNCTION public._public_check_branch_bookings_range_impl(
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
  -- ZNLY-549: set-based. Each eligible therapist's unavailable ranges are read ONCE per day (days x staff calls), then every 15-min start
  -- is matched against them. Before, therapist_unavailable_ranges ran per staff x day x start: 90 days timed out (57014) for anon.
  SELECT
    ns.d AS booking_date,
    make_time(ns.s / 60, ns.s % 60, 0) AS start_time,
    15 AS duration_minutes,
    NULL::uuid AS room_id,
    NULL::text AS therapist_gender,
    NULL::text AS gender_preference,
    false AS counts_as_online_capacity,
    'no_staff'::text AS source
  FROM (
    WITH br AS MATERIALIZED (
      SELECT br.id, br.org_id, br.open_time, br.close_time
      FROM public.branches br
      JOIN public.organizations o ON o.id = br.org_id AND o.enforce_staff_availability
      WHERE br.id = p_branch_id
        AND p_service_id IS NOT NULL AND p_duration_minutes IS NOT NULL AND p_duration_minutes > 0
    ),
    days AS MATERIALIZED (
      SELECT d.d::date AS d
      FROM br CROSS JOIN generate_series(p_start_date::timestamp, LEAST(p_end_date, p_start_date + 90)::timestamp, interval '1 day') AS d(d)
    ),
    -- who could take the service on each day (the same rule as before, per day instead of per start)
    elig AS MATERIALIZED (
      SELECT days.d, t.id AS tid
      FROM br
      CROSS JOIN days
      JOIN public.therapists t ON t.org_id = br.org_id AND t.is_active = true AND t.is_service_staff = true
        AND t.show_online = true   -- ZNLY-539: a hidden person never makes an "any professional" start available
      WHERE (t.branch_id = br.id
             AND (NOT EXISTS (SELECT 1 FROM public.service_therapists st JOIN public.therapists tt ON tt.id = st.therapist_id
                               WHERE st.service_id = p_service_id AND tt.branch_id = br.id)
                  OR EXISTS (SELECT 1 FROM public.service_therapists st WHERE st.service_id = p_service_id AND st.therapist_id = t.id)))
         -- ZNLY-113: a lent therapist counts only on window days and only for services they do at home
         OR (t.branch_id <> br.id AND public._therapist_visits_branch_on(t.id, br.id, days.d)
             AND public._visitor_service_ok(t.id, p_service_id))
    ),
    busy AS MATERIALIZED (
      SELECT e.d, e.tid, u.start_min, u.end_min
      FROM elig e
      CROSS JOIN br
      CROSS JOIN LATERAL public.therapist_unavailable_ranges(e.tid, e.d, br.id) u
    ),
    starts AS MATERIALIZED (
      SELECT days.d, s.s
      FROM br
      CROSS JOIN days
      CROSS JOIN LATERAL generate_series(
        COALESCE((EXTRACT(EPOCH FROM br.open_time) / 60)::int, 0),
        COALESCE((EXTRACT(EPOCH FROM br.close_time) / 60)::int, 1440) - p_duration_minutes, 15) AS s(s)
    ),
    -- (day, start) pairs at least one eligible person is free for the whole duration
    free AS (
      SELECT DISTINCT st.d, st.s
      FROM starts st
      JOIN elig e ON e.d = st.d
      WHERE NOT EXISTS (
        SELECT 1 FROM busy u
        WHERE u.d = e.d AND u.tid = e.tid AND u.start_min < st.s + p_duration_minutes AND u.end_min > st.s)
    )
    SELECT st.d, st.s FROM starts st
    WHERE NOT EXISTS (SELECT 1 FROM free f WHERE f.d = st.d AND f.s = st.s)
  ) ns;
$$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('474', 'no-staff-set-based')
ON CONFLICT (version) DO NOTHING;

COMMIT;
