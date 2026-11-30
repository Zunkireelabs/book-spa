-- Migration 443 (ZNLY-452, step A of ZNLY-412): therapist_shifts_for_range computed set-based.
-- Before: loop of therapist x day, each calling therapist_shift_for (6-8 lookups) and therapist_unavailable_ranges (which calls
-- therapist_shift_for again). 551 ms per 4 days / 4.4 s per 30 days on prod, 11.6k calls = 37 min of DB time.
-- Now: ONE query per branch x range. Roster overrides, weekly hours, breaks, half-day leave, full-day leave, manual blocks and
-- transfer windows are each read once for the whole range and joined. Same signature, same return shape, same SECURITY DEFINER
-- / search_path / grants. therapist_shift_for and therapist_unavailable_ranges are NOT touched (booking guards and the public
-- slot RPCs still use them per day).
-- Rules reproduced from mig 363 (shift) and mig 424 (unavailable ranges), see the comments in the body.
-- Only tie-break change: the `off` array is ordered by start_min then end_min/code/reason/label (was start_min only, ties undefined).
-- Idempotent. Applied: stage - / prod -.

BEGIN;

CREATE OR REPLACE FUNCTION public.therapist_shifts_for_range(p_branch_id uuid, p_from_date date, p_to_date date)
 RETURNS TABLE(therapist_id uuid, shift_date date, works boolean, start_time time without time zone, end_time time without time zone, source text, breaks jsonb, off jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_to_date - p_from_date > 92 THEN
    RAISE EXCEPTION 'therapist_shifts_for_range: range may not exceed 92 days';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches br WHERE br.id = p_branch_id AND br.org_id = (SELECT get_user_org_id())) THEN
    RETURN;  -- not this caller's organization
  END IF;

  RETURN QUERY
  WITH
  br AS (
    SELECT (EXTRACT(EPOCH FROM b.open_time) / 60)::int AS o, (EXTRACT(EPOCH FROM b.close_time) / 60)::int AS c
      FROM public.branches b WHERE b.id = p_branch_id
  ),
  -- Everyone who can appear: home here, or a transfer into here exists. Narrowed to the real visit days in `cand`.
  th AS (
    SELECT t.id, t.branch_id
      FROM public.therapists t
     WHERE t.is_active = true
       AND (t.branch_id = p_branch_id
            OR EXISTS (SELECT 1 FROM public.staff_transfers st WHERE st.therapist_id = t.id AND st.to_branch_id = p_branch_id))
  ),
  tw AS (SELECT * FROM public._staff_transfer_windows(ARRAY(SELECT th.id FROM th))),
  days AS (
    SELECT g.d::date AS d,
           (g.d AT TIME ZONE 'Asia/Kathmandu') AS day0,
           ((g.d::date + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu') AS day1
      FROM generate_series(p_from_date::timestamp, p_to_date::timestamp, interval '1 day') AS g(d)
  ),
  -- ZNLY-113: visitors only on the days a temporary window into this branch touches.
  cand AS (
    SELECT th.id AS tid, th.branch_id AS home, d.d, d.day0, d.day1,
           (th.branch_id IS DISTINCT FROM p_branch_id) AS visit
      FROM th CROSS JOIN days d
     WHERE th.branch_id = p_branch_id
        OR EXISTS (SELECT 1 FROM tw w
                    WHERE w.therapist_id = th.id AND w.to_branch_id = p_branch_id
                      AND NOT w.is_return_leg AND NOT w.is_permanent
                      AND w.ws < d.day1 AND w.we > d.day0)
  ),
  ov AS (
    SELECT o.id, o.therapist_id, o.override_date, o.is_day_off, o.start_time, o.end_time
      FROM public.staff_roster_overrides o
     WHERE o.override_date BETWEEN p_from_date AND p_to_date AND o.therapist_id IN (SELECT th.id FROM th)
  ),
  ovb AS (
    SELECT b.roster_override_id AS owner_id,
           jsonb_agg(jsonb_build_object('name', b.name, 'start', public.minutes_to_hhmm((EXTRACT(EPOCH FROM b.start_time)/60)::int),
             'end', public.minutes_to_hhmm((EXTRACT(EPOCH FROM b.end_time)/60)::int),
             'start_min', (EXTRACT(EPOCH FROM b.start_time)/60)::int, 'end_min', (EXTRACT(EPOCH FROM b.end_time)/60)::int)
           ORDER BY b.sort_order, b.start_time) AS brk
      FROM public.staff_roster_override_breaks b WHERE b.roster_override_id IN (SELECT ov.id FROM ov) GROUP BY b.roster_override_id
  ),
  wh AS (
    SELECT w.id, w.therapist_id, w.day_of_week, w.is_day_off, w.start_time, w.end_time
      FROM public.therapist_working_hours w WHERE w.therapist_id IN (SELECT th.id FROM th)
  ),
  whb AS (
    SELECT b.working_hours_id AS owner_id,
           jsonb_agg(jsonb_build_object('name', b.name, 'start', public.minutes_to_hhmm((EXTRACT(EPOCH FROM b.start_time)/60)::int),
             'end', public.minutes_to_hhmm((EXTRACT(EPOCH FROM b.end_time)/60)::int),
             'start_min', (EXTRACT(EPOCH FROM b.start_time)/60)::int, 'end_min', (EXTRACT(EPOCH FROM b.end_time)/60)::int)
           ORDER BY b.sort_order, b.start_time) AS brk
      FROM public.therapist_working_hours_breaks b WHERE b.working_hours_id IN (SELECT wh.id FROM wh) GROUP BY b.working_hours_id
  ),
  att AS (
    SELECT a.therapist_id, a.date, a.status::text AS status, a.off_start, a.off_end
      FROM public.therapist_attendance a
     WHERE a.date BETWEEN p_from_date AND p_to_date AND a.therapist_id IN (SELECT th.id FROM th)
  ),
  -- Step 1: raw shift from override / weekly hours (mig 363 therapist_shift_for)
  s1 AS (
    SELECT c.*,
           CASE WHEN o.id IS NOT NULL THEN 'roster' WHEN w.id IS NOT NULL THEN 'weekly' ELSE 'none' END AS src,
           CASE WHEN o.id IS NOT NULL THEN NOT o.is_day_off WHEN w.id IS NOT NULL THEN NOT w.is_day_off ELSE true END AS works0,
           CASE WHEN o.id IS NOT NULL AND NOT o.is_day_off THEN (EXTRACT(EPOCH FROM o.start_time) / 60)::int
                WHEN o.id IS NULL AND w.id IS NOT NULL AND NOT w.is_day_off THEN (EXTRACT(EPOCH FROM w.start_time) / 60)::int END AS s0,
           CASE WHEN o.id IS NOT NULL AND NOT o.is_day_off THEN (EXTRACT(EPOCH FROM o.end_time) / 60)::int
                WHEN o.id IS NULL AND w.id IS NOT NULL AND NOT w.is_day_off THEN (EXTRACT(EPOCH FROM w.end_time) / 60)::int END AS e0,
           COALESCE(CASE WHEN o.id IS NOT NULL THEN ob.brk WHEN w.id IS NOT NULL THEN wb.brk END, '[]'::jsonb) AS brk
      FROM cand c
      LEFT JOIN LATERAL (SELECT x.* FROM ov x WHERE x.therapist_id = c.tid AND x.override_date = c.d LIMIT 1) o ON true
      LEFT JOIN ovb ob ON ob.owner_id = o.id
      LEFT JOIN LATERAL (SELECT x.* FROM wh x WHERE x.therapist_id = c.tid AND x.day_of_week = EXTRACT(ISODOW FROM c.d)::int - 1 LIMIT 1) w ON o.id IS NULL
      LEFT JOIN whb wb ON wb.owner_id = w.id
  ),
  -- Step 2: branch hours clamp / visit window (works, start, end in minutes)
  s2 AS (
    SELECT s1.*,
           CASE WHEN s1.visit THEN 'window' ELSE s1.src END AS src2,
           CASE WHEN s1.visit THEN true
                WHEN s1.works0 AND s1.src = 'none' AND (br.o IS NOT NULL OR br.c IS NOT NULL)
                     AND COALESCE(br.o, 0) >= COALESCE(br.c, 1440) THEN false
                WHEN s1.works0 AND s1.src <> 'none' AND GREATEST(s1.s0, br.o) >= LEAST(s1.e0, br.c) THEN false
                ELSE s1.works0 END AS works1,
           CASE WHEN s1.visit THEN COALESCE(br.o, 0)
                WHEN s1.works0 AND s1.src = 'none' THEN CASE WHEN br.o IS NOT NULL OR br.c IS NOT NULL THEN COALESCE(br.o, 0) END
                WHEN s1.works0 THEN GREATEST(s1.s0, br.o) END AS s,
           CASE WHEN s1.visit THEN COALESCE(br.c, 1440)
                WHEN s1.works0 AND s1.src = 'none' THEN CASE WHEN br.o IS NOT NULL OR br.c IS NOT NULL THEN COALESCE(br.c, 1440) END
                WHEN s1.works0 THEN LEAST(s1.e0, br.c) END AS e
      FROM s1 CROSS JOIN br
  ),
  -- Step 3: half-day leave -> `off` entry (mig 363). Explicit times win over the split rule.
  s3 AS (
    SELECT s2.*,
           CASE
             WHEN a.status IS NOT NULL AND a.off_start IS NOT NULL THEN
               jsonb_build_array(jsonb_build_object(
                 'start_min', (EXTRACT(EPOCH FROM a.off_start) / 60)::int, 'end_min', (EXTRACT(EPOCH FROM a.off_end) / 60)::int,
                 'start', public.minutes_to_hhmm((EXTRACT(EPOCH FROM a.off_start) / 60)::int),
                 'end', public.minutes_to_hhmm((EXTRACT(EPOCH FROM a.off_end) / 60)::int), 'reason', 'leave_half'))
             WHEN a.status IS NOT NULL AND s2.works1 AND s2.s IS NOT NULL AND s2.e IS NOT NULL THEN
               CASE WHEN a.status = '1st-Half Day' THEN
                 jsonb_build_array(jsonb_build_object('start_min', s2.s, 'end_min', sp.v, 'start', public.minutes_to_hhmm(s2.s),
                   'end', public.minutes_to_hhmm(sp.v), 'reason', 'leave_half'))
               ELSE
                 jsonb_build_array(jsonb_build_object('start_min', sp.v, 'end_min', s2.e, 'start', public.minutes_to_hhmm(sp.v),
                   'end', public.minutes_to_hhmm(s2.e), 'reason', 'leave_half'))
               END
             ELSE '[]'::jsonb
           END AS halfoff
      FROM s2
      LEFT JOIN LATERAL (SELECT x.* FROM att x WHERE x.therapist_id = s2.tid AND x.date = s2.d
                            AND x.status IN ('1st-Half Day', '2nd-Half Day') LIMIT 1) a ON true
      LEFT JOIN LATERAL (
        SELECT LEAST(GREATEST(COALESCE(
                 (SELECT (x->>'start_min')::int FROM jsonb_array_elements(s2.brk) x
                   ORDER BY ((x->>'end_min')::int - (x->>'start_min')::int) DESC, (x->>'start_min')::int LIMIT 1),
                 ((s2.s + s2.e) / 2 / 30) * 30), s2.s), s2.e) AS v
         WHERE a.status IS NOT NULL AND s2.works1 AND s2.s IS NOT NULL AND s2.e IS NOT NULL) sp ON true
  ),
  -- Unavailability rows that end up in `off` (ON_LEAVE, BLOCKED, OTHER_BRANCH) (mig 424 therapist_unavailable_ranges)
  blk AS (  -- manual blocks: occurrence dates are generated once per block, not once per therapist-day
    SELECT mb.therapist_id AS b_tid, occ.occ_date,
           (EXTRACT(EPOCH FROM mb.start_time) / 60)::int AS s,
           LEAST(1440, (EXTRACT(EPOCH FROM mb.start_time) / 60)::int + mb.duration_minutes) AS e,
           mb.description AS lbl
      FROM public.manual_blocks mb
     CROSS JOIN LATERAL (
       SELECT public.manual_block_occurrence_date(mb.block_date, mb.recurrence_freq, mb.recurrence_interval, n) AS occ_date
         FROM generate_series(0, CASE WHEN mb.recurrence_freq IS NULL THEN 0 ELSE LEAST(COALESCE(mb.recurrence_count, 500) - 1, 500) END) AS n
     ) occ
     WHERE (mb.therapist_id IN (SELECT th.id FROM th) OR (mb.therapist_id IS NULL AND mb.room_id IS NULL AND mb.branch_id = p_branch_id))
       AND mb.is_cancelled = false
       AND mb.block_date <= p_to_date
       AND occ.occ_date BETWEEN p_from_date AND p_to_date
       AND (mb.recurrence_end_date IS NULL OR occ.occ_date <= mb.recurrence_end_date)
       AND NOT EXISTS (SELECT 1 FROM public.manual_block_exceptions mbe
                        WHERE mbe.series_id = mb.series_id AND mbe.exception_date = occ.occ_date)
  ),
  tw_other AS (  -- windows to another branch (the person is bookable only at the destination while it is open)
    SELECT c.tid, c.d,
           GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (w.ws - c.day0)) / 60)::int) AS s,
           LEAST(1440, CASE WHEN w.we = 'infinity' THEN 1440 ELSE CEIL(EXTRACT(EPOCH FROM (w.we - c.day0)) / 60)::int END) AS e,
           (SELECT name FROM public.branches WHERE id = w.to_branch_id) AS lbl
      FROM cand c JOIN tw w ON w.therapist_id = c.tid
     WHERE w.to_branch_id <> p_branch_id AND w.ws < c.day1 AND w.we > c.day0
  ),
  wins AS (  -- visitor: this branch's windows on the day
    SELECT c.tid, c.d,
           GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (w.ws - c.day0)) / 60)::int) AS s,
           CASE WHEN w.we = 'infinity' THEN 1440 ELSE LEAST(1440, CEIL(EXTRACT(EPOCH FROM (w.we - c.day0)) / 60)::int) END AS e
      FROM cand c JOIN tw w ON w.therapist_id = c.tid
     WHERE c.visit AND w.to_branch_id = p_branch_id AND NOT w.is_return_leg AND NOT w.is_permanent
       AND w.ws < c.day1 AND w.we > c.day0
  ),
  ordered AS (
    SELECT o.tid, o.d, o.s, COALESCE(max(o.e) OVER (PARTITION BY o.tid, o.d ORDER BY o.s, o.e ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS prev_e
      FROM wins o
  ),
  gaps AS (  -- every minute OUTSIDE the union of the windows is OTHER_BRANCH (home)
    SELECT o.tid, o.d, o.prev_e AS s, o.s AS e FROM ordered o WHERE o.s > o.prev_e
    UNION ALL
    SELECT w.tid, w.d, max(w.e), 1440 FROM wins w GROUP BY w.tid, w.d
  ),
  offrows AS (
    SELECT c.tid, c.d, 0 AS s, 1440 AS e, 'ON_LEAVE'::text AS code, 'leave_full'::text AS reason, a.status AS label
      FROM cand c JOIN att a ON a.therapist_id = c.tid AND a.date = c.d
     WHERE a.status IN ('Absent', 'Leave', 'Annual Leave', 'Sick Leave', 'Day Off')
    UNION ALL
    SELECT s3.tid, s3.d, (x->>'start_min')::int, (x->>'end_min')::int, 'ON_LEAVE', 'leave_half', NULL::text
      FROM s3 CROSS JOIN LATERAL jsonb_array_elements(s3.halfoff) x
    UNION ALL
    SELECT c.tid, c.d, k.s, k.e, 'BLOCKED', 'block', k.lbl
      FROM cand c JOIN blk k ON k.occ_date = c.d AND (k.b_tid = c.tid OR k.b_tid IS NULL)
    UNION ALL
    SELECT o.tid, o.d, o.s, o.e, 'OTHER_BRANCH', 'other_branch', o.lbl FROM tw_other o
    UNION ALL
    SELECT g.tid, g.d, g.s, g.e, 'OTHER_BRANCH', 'other_branch',
           (SELECT b.name FROM public.branches b JOIN th ON th.branch_id = b.id WHERE th.id = g.tid)
      FROM gaps g WHERE g.e > g.s
  ),
  offj AS (
    SELECT r.tid, r.d,
           jsonb_agg(jsonb_build_object('code', r.code, 'reason', r.reason, 'label', r.label,
                     'start', public.minutes_to_hhmm(r.s), 'end', public.minutes_to_hhmm(r.e),
                     'start_min', r.s, 'end_min', r.e) ORDER BY r.s, r.e, r.code, r.reason, r.label) AS j
      FROM offrows r GROUP BY r.tid, r.d
  )
  SELECT s3.tid, s3.d, s3.works1,
         CASE WHEN s3.s IS NULL THEN NULL ELSE public.minutes_to_hhmm(s3.s)::time END,
         CASE WHEN s3.e IS NULL THEN NULL WHEN s3.e >= 1440 THEN '23:59:59'::time ELSE public.minutes_to_hhmm(s3.e)::time END,
         s3.src2, s3.brk, COALESCE(oj.j, '[]'::jsonb)
    FROM s3 LEFT JOIN offj oj ON oj.tid = s3.tid AND oj.d = s3.d
   ORDER BY s3.tid, s3.d;
END;
$function$;

REVOKE ALL ON FUNCTION public.therapist_shifts_for_range(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.therapist_shifts_for_range(uuid, date, date) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('443', 'shifts-set-based')
ON CONFLICT (version) DO NOTHING;

COMMIT;
