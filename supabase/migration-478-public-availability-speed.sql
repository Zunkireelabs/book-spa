-- Migration 478 (ZNLY-574): the public availability checks are fast, same output.
-- public_check_branch_bookings_range / public_check_therapist_bookings_range ran 276 ms mean, ~20 k buffer hits per call on prod.
-- Cause: both call therapist_unavailable_ranges once per staff x day, and its "overlapping bookings" read
--   (therapist_id = X AND start_datetime < day_end AND end_datetime > day_start) could only use idx_bookings_therapist_start for the
--   upper bound, so every call walked that person's whole booking history (local, 39 staff x 2 years: ~1,080 buffers a call, 95 % of all).
-- Fix: a GiST index on (therapist_id, the booking's span) and one extra, looser predicate that it can use for both ends. The exact
--   predicate stays, so every caller (public readers, guards, staff screens) gets the same rows. Signatures, grants, SECURITY DEFINER and
--   search_path are unchanged; the public RPCs themselves are not touched.
-- GREATEST(start, end): a row with end < start never errors (a plain tstzrange(start, end) would make such an INSERT fail).
-- Plus plan_cache_mode = force_generic_plan on therapist_unavailable_ranges: it runs once per staff x day (1,170 calls for 39 staff x 30 days)
--   and some of its statements were re-planned on every call (custom plans). Every statement is a keyed lookup (therapist id, date, booking id),
--   so the generic plan is the right one; the overlap read's generic plan uses idx_bookings_therapist_span.
-- g2-ok: the opposite case of rule P7. p_exclude_booking_id IS NULL OR only drops one row (b.id <> x) and never picks the index; a custom plan
--   per call is what cost the time here.
-- Idempotent: CREATE INDEX IF NOT EXISTS + CREATE OR REPLACE. Rollback (manual): re-run therapist_unavailable_ranges from migration 424;
--   DROP INDEX public.idx_bookings_therapist_span.

BEGIN;
SET LOCAL lock_timeout = '5s';   -- the CREATE INDEX fails cleanly instead of queueing bookings writes behind a long reader

CREATE INDEX IF NOT EXISTS idx_bookings_therapist_span ON public.bookings
  USING gist (therapist_id, tstzrange(start_datetime, GREATEST(start_datetime, end_datetime), '[]'))
  WHERE therapist_id IS NOT NULL AND status NOT IN ('Cancelled', 'No Show');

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

INSERT INTO public.schema_migrations (version, name)
VALUES ('478', 'public-availability-speed')
ON CONFLICT (version) DO NOTHING;

COMMIT;
