-- Migration 516 (ZNLY-738): a combo's second-step person is busy everywhere.
--   Bug: combo 10:00, step 1 Asha 10-11, step 2 Bina 11-12; a normal 60-min booking for Bina at 11:00 was SAVED (only the reverse direction and the main
--   person were refused), and the online range read did not list Bina as busy 11-12.
--   Changed (CREATE OR REPLACE, signatures / grants / return shape kept):
--     enforce_therapist_junction_overlap                      +booking_combo_items, both branches (a booking's person, a companion row): THERAPIST_CONFLICT for a step window of
--                                                             ANOTHER booking. Honours the new row's allows_overlap exactly as before; the combo line side follows excl_combo_item_therapist_overlap
--                                                             (booking_active AND NOT allows_overlap), so the gist index serves the check. Cancelled / No Show bookings do not block (booking_active, migration 511).
--     _public_check_therapist_bookings_range_impl             +branch b2: second-step people, their own step window, source 'booking'. Body = migration 514, same RETURNS TABLE.
--   CodeRabbit PR #633: enforce_therapist_junction_overlap also checks a REVIVED booking's companion rows against other bookings' combo steps (an admin
--     status-only revival never writes booking_therapists, so that table's trigger does not run). _online_busy_day (body = migration 514's final one, which is
--     applied and never edited again) + combo steps at OTHER branches in 'elsewhere', by the step's own date with the booking within a day either side.
--   Not replaced: enforce_booking_therapist_guards. It calls check_therapist_booking_guards -> therapist_unavailable_ranges, which ALREADY lists combo lines as OVERLAP
--     (when the org enforces staff availability, honouring allow_staff_overlap); the enforce-off case is the junction trigger above (the repro's path).
-- Rollback: supabase/rollback/516-combo-step-busy.sql (restores enforce_therapist_junction_overlap from 424, _public_check_therapist_bookings_range_impl and
--   _online_busy_day from 514, and deletes the 516 ledger row, in one transaction).
-- g2-ok: the range impl stays plpgsql with its migration-514 settings (STABLE SECURITY DEFINER, search_path = public); the new branch only adds one indexed join.

BEGIN;

-- ── 1. the trigger function for bookings + booking_therapists ──
CREATE OR REPLACE FUNCTION public.enforce_therapist_junction_overlap()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c_cutoff constant timestamptz := '2026-11-21 18:15:00+00';
  v_bid uuid; v_tid uuid; v_start timestamptz; v_end timestamptz;
  b record;
BEGIN
  IF TG_TABLE_NAME = 'bookings' THEN
    IF NEW.status IN ('Cancelled', 'No Show') OR NEW.date IS NULL OR NEW.start_time IS NULL OR NEW.end_time IS NULL THEN
      RETURN NEW;
    END IF;
    IF NEW.allows_overlap THEN  -- ZNLY org setting: this booking was created while its org allowed staff overlap
      RETURN NEW;
    END IF;
    -- from date + time (the source of truth), not start_datetime: the compute trigger that fills it may fire after this one
    v_start := (NEW.date + NEW.start_time) AT TIME ZONE 'Asia/Kathmandu';
    v_end   := (NEW.date + NEW.end_time) AT TIME ZONE 'Asia/Kathmandu';
    IF v_start < c_cutoff THEN
      RETURN NEW;
    END IF;
    -- ZNLY-738 (CodeRabbit PR #633): a revival (Cancelled / No Show -> active) takes the companions' slots back too. A status-only update (admin_correct_booking)
    -- never writes booking_therapists, so its trigger does not run: check the companion rows against other bookings' active combo steps here.
    IF TG_OP = 'UPDATE' AND OLD.status IN ('Cancelled', 'No Show') AND EXISTS (
      SELECT 1 FROM public.booking_therapists bt JOIN public.booking_combo_items bci ON bci.therapist_id = bt.therapist_id
      WHERE bt.booking_id = NEW.id AND bci.booking_id <> NEW.id AND bci.booking_active AND NOT bci.allows_overlap AND bci.start_datetime IS NOT NULL
        AND tstzrange(bci.start_datetime, bci.end_datetime)
            && tstzrange((NEW.date + COALESCE(bt.start_time, NEW.start_time)) AT TIME ZONE 'Asia/Kathmandu',
                         (NEW.date + COALESCE(bt.end_time, NEW.end_time)) AT TIME ZONE 'Asia/Kathmandu')
    ) THEN
      RAISE EXCEPTION 'THERAPIST_CONFLICT: This therapist already has a booking at that time. Pick another time or person.'
        USING ERRCODE = '23P01', CONSTRAINT = 'excl_therapist_overlap';
    END IF;
    -- a booking's own therapist against companions of OTHER bookings
    IF NEW.therapist_id IS NULL THEN
      RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.therapist_id IS NOT DISTINCT FROM OLD.therapist_id
       AND NEW.date IS NOT DISTINCT FROM OLD.date AND NEW.start_time IS NOT DISTINCT FROM OLD.start_time
       AND NEW.end_time IS NOT DISTINCT FROM OLD.end_time AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
      RETURN NEW;
    END IF;
    v_bid := NEW.id; v_tid := NEW.therapist_id;
    IF EXISTS (
      SELECT 1 FROM public.booking_therapists bt JOIN public.bookings b2 ON b2.id = bt.booking_id
      WHERE bt.therapist_id = v_tid AND b2.id <> v_bid AND b2.status NOT IN ('Cancelled', 'No Show')
        AND tstzrange((b2.date + COALESCE(bt.start_time, b2.start_time)) AT TIME ZONE 'Asia/Kathmandu',
                      (b2.date + COALESCE(bt.end_time, b2.end_time)) AT TIME ZONE 'Asia/Kathmandu') && tstzrange(v_start, v_end)
    ) THEN
      RAISE EXCEPTION 'THERAPIST_CONFLICT: This therapist already has a booking at that time. Pick another time or person.'
        USING ERRCODE = '23P01', CONSTRAINT = 'excl_therapist_overlap';
    END IF;
    -- ZNLY-738: a combo's second-step person is busy for their own step window (never against the booking's own lines).
    -- Only when the person or the window moves, or the booking comes back from Cancelled / No Show (revival takes the slot again): a status / payment / notes update of a booking saved before this check must not be blocked.
    IF (TG_OP = 'INSERT' OR NEW.therapist_id IS DISTINCT FROM OLD.therapist_id OR NEW.date IS DISTINCT FROM OLD.date
        OR NEW.start_time IS DISTINCT FROM OLD.start_time OR NEW.end_time IS DISTINCT FROM OLD.end_time
        OR (OLD.status IN ('Cancelled', 'No Show') AND NEW.status NOT IN ('Cancelled', 'No Show'))) AND EXISTS (
      SELECT 1 FROM public.booking_combo_items bci
      WHERE bci.therapist_id = v_tid AND bci.booking_id <> v_bid AND bci.booking_active AND NOT bci.allows_overlap
        AND bci.start_datetime IS NOT NULL AND tstzrange(bci.start_datetime, bci.end_datetime) && tstzrange(v_start, v_end)
    ) THEN
      RAISE EXCEPTION 'THERAPIST_CONFLICT: This therapist already has a booking at that time. Pick another time or person.'
        USING ERRCODE = '23P01', CONSTRAINT = 'excl_therapist_overlap';
    END IF;
    RETURN NEW;
  END IF;

  -- booking_therapists row against other bookings (primary) and other junction rows
  SELECT id, date, start_time, end_time, status, allows_overlap INTO b FROM public.bookings WHERE id = NEW.booking_id;
  IF b.id IS NULL OR b.status IN ('Cancelled', 'No Show') OR b.allows_overlap THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.booking_id IS NOT DISTINCT FROM OLD.booking_id
     AND NEW.therapist_id IS NOT DISTINCT FROM OLD.therapist_id
     AND NEW.start_time IS NOT DISTINCT FROM OLD.start_time
     AND NEW.end_time IS NOT DISTINCT FROM OLD.end_time THEN
    RETURN NEW;
  END IF;
  v_start := (b.date + COALESCE(NEW.start_time, b.start_time)) AT TIME ZONE 'Asia/Kathmandu';
  v_end   := (b.date + COALESCE(NEW.end_time, b.end_time)) AT TIME ZONE 'Asia/Kathmandu';
  IF v_start IS NULL OR v_end IS NULL OR v_start < c_cutoff THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.bookings b2
    WHERE b2.therapist_id = NEW.therapist_id AND b2.id <> NEW.booking_id AND b2.status NOT IN ('Cancelled', 'No Show')
      AND tstzrange(b2.start_datetime, b2.end_datetime) && tstzrange(v_start, v_end)
  ) OR EXISTS (
    SELECT 1 FROM public.booking_therapists bt JOIN public.bookings b2 ON b2.id = bt.booking_id
    WHERE bt.therapist_id = NEW.therapist_id AND bt.booking_id <> NEW.booking_id AND b2.status NOT IN ('Cancelled', 'No Show')
      AND tstzrange((b2.date + COALESCE(bt.start_time, b2.start_time)) AT TIME ZONE 'Asia/Kathmandu',
                    (b2.date + COALESCE(bt.end_time, b2.end_time)) AT TIME ZONE 'Asia/Kathmandu') && tstzrange(v_start, v_end)
  ) OR EXISTS (  -- ZNLY-738: a combo's second-step person, for their own step window
    SELECT 1 FROM public.booking_combo_items bci
    WHERE bci.therapist_id = NEW.therapist_id AND bci.booking_id <> NEW.booking_id AND bci.booking_active AND NOT bci.allows_overlap
      AND bci.start_datetime IS NOT NULL AND tstzrange(bci.start_datetime, bci.end_datetime) && tstzrange(v_start, v_end)
  ) THEN
    RAISE EXCEPTION 'THERAPIST_CONFLICT: This therapist already has a booking at that time. Pick another time or person.'
      USING ERRCODE = '23P01', CONSTRAINT = 'excl_therapist_overlap';
  END IF;
  RETURN NEW;
END;
$function$;

-- ── 2. the online busy read ──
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

  -- b2) ZNLY-738: a combo's second-step people (booking_combo_items): busy for their own step window, like the junction rows in b).
  -- Driven from the branch's bookings (indexed by branch/date), then the lines by booking_id. Window +-1 day: a step may sit past midnight of the booking's date.
  SELECT
    bci.therapist_id,
    bci.date AS busy_date,
    bci.start_time,
    GREATEST(1, (EXTRACT(EPOCH FROM (bci.end_time - bci.start_time)) / 60)::int) AS duration_minutes,
    'booking'::text AS source
  FROM public.bookings b
  JOIN public.branches br ON br.id = p_branch_id
  JOIN public.organizations org ON org.id = br.org_id AND org.slug = p_org_slug
  JOIN public.booking_combo_items bci ON bci.booking_id = b.id
  WHERE b.branch_id = p_branch_id
    AND b.date BETWEEN p_start_date - 1 AND p_end_date + 1
    AND bci.therapist_id IS NOT NULL
    AND bci.date BETWEEN p_start_date AND p_end_date
    AND bci.start_time IS NOT NULL
    AND bci.end_time IS NOT NULL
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
    -- ZNLY-748: exactly the visit capacity rule's predicate (shared helper): no person, no junction row, any source (desk-made counts too).
    AND public._booking_is_unassigned(b.id, b.therapist_id)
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

-- ── 3. the Any search's busy day: + combo steps at OTHER branches (CodeRabbit PR #633). Body = migration 514's final _online_busy_day, plus one source in 'elsewhere'.
-- (This branch's own steps already come through the range read's branch b2 above.) Signature, settings and grants unchanged (CREATE OR REPLACE).
CREATE OR REPLACE FUNCTION public._online_busy_day(p_org_slug text, p_branch_id uuid, p_date date)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
BEGIN
  RETURN COALESCE((
    WITH roster AS (
      SELECT t.id, t.branch_id
      FROM public.therapists t JOIN public.organizations o ON o.id = t.org_id AND o.slug = p_org_slug
      WHERE t.is_active AND (t.branch_id = p_branch_id OR t.id IN (SELECT st.therapist_id FROM public.staff_transfers st WHERE st.to_branch_id = p_branch_id))
    ), win AS (
      -- temporary windows that matter here: a visitor's windows INTO this branch (gaps = away), and a home person's windows OUT of it (= away; CodeRabbit r2)
      SELECT w.therapist_id AS t, r.branch_id IS NOT DISTINCT FROM p_branch_id AS home,
             CASE WHEN w.ws <= (p_date::timestamp AT TIME ZONE 'Asia/Kathmandu') THEN 0
                  ELSE (extract(epoch FROM ((w.ws AT TIME ZONE 'Asia/Kathmandu') - p_date::timestamp)) / 60)::int END AS s,
             CASE WHEN w.we >= ((p_date + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu') THEN 1440
                  ELSE (extract(epoch FROM ((w.we AT TIME ZONE 'Asia/Kathmandu') - p_date::timestamp)) / 60)::int END AS e
      FROM public._staff_transfer_windows(ARRAY(SELECT r.id FROM roster r)) w JOIN roster r ON r.id = w.therapist_id
      WHERE NOT w.is_permanent
        AND CASE WHEN r.branch_id IS NOT DISTINCT FROM p_branch_id THEN w.to_branch_id IS DISTINCT FROM p_branch_id
                 ELSE w.to_branch_id = p_branch_id AND NOT w.is_return_leg END
        AND w.ws < ((p_date + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu') AND w.we > (p_date::timestamp AT TIME ZONE 'Asia/Kathmandu')
    )
    SELECT jsonb_agg(q.x) FROM (
      SELECT jsonb_build_object('t', r.therapist_id, 'src', r.source,
               's', (extract(epoch FROM r.start_time) / 60)::int, 'e', (extract(epoch FROM r.start_time) / 60)::int + r.duration_minutes) AS x
      FROM public._public_check_therapist_bookings_range_impl(p_org_slug, p_branch_id, p_date, p_date) r
      WHERE r.source <> 'unassigned'
      UNION ALL
      SELECT jsonb_build_object('t', NULL, 'src', 'unassigned',
               's', (extract(epoch FROM b.start_time) / 60)::int,
               'e', (extract(epoch FROM b.start_time) / 60)::int + GREATEST(1, (extract(epoch FROM (b.end_time - b.start_time)) / 60)::int),
               'sv', COALESCE(b.service_id, '00000000-0000-0000-0000-000000000000'::uuid), 'c', COALESCE(sv.is_couple, false), 'g', b.gender_preference)
      FROM public.bookings b
      JOIN public.branches br ON br.id = b.branch_id
      JOIN public.organizations o ON o.id = br.org_id AND o.slug = p_org_slug
      LEFT JOIN public.services sv ON sv.id = b.service_id
      WHERE b.branch_id = p_branch_id AND b.date = p_date
        AND public._booking_is_unassigned(b.id, b.therapist_id)
        AND b.status NOT IN ('Cancelled', 'No Show')
      UNION ALL
      SELECT jsonb_build_object('t', x.t, 'src', 'elsewhere', 's', (extract(epoch FROM x.st) / 60)::int,
               'e', (extract(epoch FROM x.st) / 60)::int + GREATEST(1, (extract(epoch FROM (x.et - x.st)) / 60)::int))
      FROM (
        SELECT b.therapist_id AS t, b.start_time AS st, b.end_time AS et
        FROM roster r JOIN public.bookings b ON b.therapist_id = r.id
        WHERE b.branch_id <> p_branch_id AND b.date = p_date AND b.status NOT IN ('Cancelled', 'No Show')
          AND b.start_datetime >= (p_date::timestamp AT TIME ZONE 'Asia/Kathmandu') - interval '1 day'   -- keeps idx_bookings_therapist_start in play
          AND b.start_datetime < ((p_date + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu')
        UNION ALL
        SELECT bt.therapist_id, bt.start_time, bt.end_time
        FROM roster r JOIN public.booking_therapists bt ON bt.therapist_id = r.id JOIN public.bookings b ON b.id = bt.booking_id
        WHERE b.branch_id <> p_branch_id AND b.date = p_date AND b.status NOT IN ('Cancelled', 'No Show')
          AND bt.start_time IS NOT NULL AND bt.end_time IS NOT NULL
        UNION ALL
        -- ZNLY-738 (CodeRabbit PR #633): their combo steps at other branches, by the step's own date (a step can fall on the day after its booking),
        -- the booking within a day either side (as branch b2 of the range read does)
        SELECT bci.therapist_id, bci.start_time, bci.end_time
        FROM roster r JOIN public.booking_combo_items bci ON bci.therapist_id = r.id JOIN public.bookings b ON b.id = bci.booking_id
        WHERE b.branch_id <> p_branch_id AND b.date BETWEEN p_date - 1 AND p_date + 1 AND b.status NOT IN ('Cancelled', 'No Show')
          AND bci.date = p_date AND bci.start_time IS NOT NULL AND bci.end_time IS NOT NULL
      ) x
      UNION ALL
      SELECT jsonb_build_object('t', v.id, 'src', 'away', 's', g.s, 'e', g.e)
      FROM roster v
      CROSS JOIN LATERAL (
        -- the gaps between this person's windows into the branch, from 00:00 to 24:00 (the 1440 row closes the last gap; no window = away all day)
        SELECT COALESCE(lag(w.e) OVER (ORDER BY w.s, w.e), 0) AS s, w.s AS e
        FROM (SELECT ww.s, ww.e FROM win ww WHERE ww.t = v.id UNION ALL SELECT 1440, 1440) w
      ) g
      WHERE v.branch_id IS DISTINCT FROM p_branch_id AND g.e > g.s
      UNION ALL
      -- a home person lent out: away for the lend (enforce_staff_availability on or off)
      SELECT jsonb_build_object('t', w.t, 'src', 'away', 's', w.s, 'e', w.e) FROM win w WHERE w.home AND w.e > w.s
    ) q), '[]'::jsonb);
END $$;

INSERT INTO public.schema_migrations (version, name) VALUES ('516', 'combo-step-busy') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
