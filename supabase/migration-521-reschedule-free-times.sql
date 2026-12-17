-- Migration 521 (ZNLY-786, customer reschedule 1/3 = bookX side of ZMKT-109): free times that ignore the customer's OWN booking.
--   Cause: the public availability reads count every active booking as busy, so a customer moving their own unpaid marketplace booking finds their old slot taken.
--   Fix (the design the lead decided): NO public function takes an "exclude" argument (anon could probe availability "as if someone else's booking moved").
--     * The internal readers get a variant that takes p_exclude_visit uuid (a visit key = bookings.visit_id, or the booking's own id when it has no visit; the same key
--       _visit_rows(p_key) in migration 430 resolves). The variant has its own signature and NO default; the OLD signature stays, as a one-line call of the variant with NULL,
--       so every existing caller, grant and test (they name the old signatures) is untouched and the old behaviour is the NULL case:
--         _public_check_therapist_bookings_range_impl  (latest def: 516)  branches a) direct, b) junction, b2) combo steps, c) unassigned      (+1 arg, 5 in all)
--         _online_busy_day                             (latest def: 516)  + its own unassigned read and the three 'elsewhere' reads (other branches)   (+1 arg, 4)
--         _public_check_branch_bookings_range_impl     (latest def: 474)  room rows + the 'no_staff' set (the visit's OVERLAP rows, matched by booking number)  (+1 arg, 6)
--         _online_open_any_times                       NEW: the body of public_get_open_any_times (514) with the exclude passed to _online_busy_day;
--                                                      public_get_open_any_times is now a one-line call of it (same signature, grants, settings, results)
--       The new signatures are revoked from PUBLIC, anon and authenticated: an exclude argument is never reachable by them. The old signatures keep their ACLs (CREATE OR REPLACE).
--     * service_role-only wrappers, called by the marketplace's edge function. Each resolves the visit from (org_slug, booking_number, email) with the cancel's ownership rule
--       (519 marketplace_cancel_booking): marketplace_owner_email = the caller's lower(btrim(email)), same org, follow moved_to_id, rows with no owner go with the visit,
--       a second owner makes it nobody's. Anything else answers ONE not-found: unknown number / email / slug, another studio's, a desk booking, all rows cancelled,
--       a row started or done, a visit with nothing open. (Paid / locked / cut-off / the settings switch are NOT decided here: reschedule slice 2 and 3 own those.)
--         marketplace_reschedule_busy_times   = public_check_therapist_bookings_range  (same 5 columns)   not found: exception BOOKING_NOT_FOUND, SQLSTATE PT404
--         marketplace_reschedule_branch_busy  = public_check_branch_bookings_range     (same 8 columns)   not found: the same exception
--         marketplace_reschedule_open_times   = public_get_open_any_times              (same jsonb)       not found: {success:false, error_code:'BOOKING_NOT_FOUND', message}
--       The two table readers raise (PostgREST answers 404) because a table function cannot return an error object and an empty list would read as "nothing is busy".
--     * public_quote_visit is NOT changed: _online_visit_plan has no busy read (it prices and chains rows only), so the customer's own time already quotes. Proven in znly-786.sql.
--   Needs 474, 516, 518, 519. Idempotent (CREATE OR REPLACE throughout). Rollback: supabase/rollback/521-reschedule-free-times.sql.
--   LOCK: wrappers and readers only read (STABLE). No table, no index, no trigger. Speed numbers: EXPLAIN in the ticket / docs/reschedule-free-times-wrappers.md.
-- g2-ok: _public_check_branch_bookings_range_impl stays the LANGUAGE sql reader it was in 474 (its SQL has no `p_x IS NULL OR` filter: the exclude is a WITH ... MATERIALIZED set); every
--   jsonb function here is plpgsql with plan_cache_mode = force_custom_plan; the two table readers keep their 516/474 settings.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. the visit a key stands for: its booking ids and numbers. NULL / unknown key = no rows. Internal. ──
CREATE OR REPLACE FUNCTION public._public_visit_rows(p_key uuid)
 RETURNS TABLE(id uuid, booking_number text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
  SELECT b.id, b.booking_number FROM public.bookings b WHERE p_key IS NOT NULL AND (b.id = p_key OR b.visit_id = p_key);
$fn$;

-- ── 2. who may move which visit: the cancel's ownership rule (519), answering a visit key or NULL (= "not found", whatever the reason) ──
CREATE OR REPLACE FUNCTION public._marketplace_visit_key(p_org_slug text, p_booking_number text, p_email text)
 RETURNS uuid
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $fn$
DECLARE
  v_email text := lower(btrim(p_email));
  v_org uuid; v_id uuid; v_visit uuid;
  v_owned boolean; v_other boolean; v_open boolean; v_started boolean;
BEGIN
  IF COALESCE(v_email, '') = '' OR COALESCE(btrim(p_booking_number), '') = '' THEN RETURN NULL; END IF;
  SELECT o.id INTO v_org FROM public.organizations o WHERE o.slug = p_org_slug AND o.is_active = true;
  IF v_org IS NULL THEN RETURN NULL; END IF;
  SELECT b.id, b.visit_id INTO v_id, v_visit
  FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id AND br.org_id = v_org
  WHERE b.booking_number = btrim(p_booking_number);
  IF v_id IS NULL THEN RETURN NULL; END IF;
  -- staff may have moved it since the customer got this number: go to the row that stands for it now (519)
  WITH RECURSIVE chain (id, depth) AS (
    SELECT v_id, 0
    UNION ALL
    SELECT n.id, c.depth + 1 FROM chain c JOIN public.bookings b ON b.id = c.id JOIN public.bookings n ON n.id = b.moved_to_id WHERE c.depth < 1000)
  SELECT b.id, b.visit_id INTO v_id, v_visit
  FROM chain c JOIN public.bookings b ON b.id = c.id ORDER BY c.depth DESC LIMIT 1;
  -- rows with no owner (staff added them) go with the visit; a second owner makes it nobody's (519)
  SELECT COALESCE(bool_or(b.marketplace_owner_email = v_email), false),
         COALESCE(bool_or(b.marketplace_owner_email <> v_email), false),
         COALESCE(bool_or(b.status IN ('Pending', 'Confirmed')), false),
         COALESCE(bool_or(b.status IN ('In-Progress', 'Completed', 'No Show')), false)
  INTO v_owned, v_other, v_open, v_started
  FROM public.bookings b WHERE b.id = v_id OR b.visit_id = v_visit;
  IF NOT v_owned OR v_other OR NOT v_open OR v_started THEN RETURN NULL; END IF;
  RETURN COALESCE(v_visit, v_id);
END;
$fn$;

-- ── 3. the internal readers: the variant that excludes a visit, then the old signature as a one-line call of it ──
-- body = migration 516 + p_exclude_visit (branches a, b, b2, c)
CREATE OR REPLACE FUNCTION public._public_check_therapist_bookings_range_impl(p_org_slug text, p_branch_id uuid, p_start_date date, p_end_date date, p_exclude_visit uuid)
 RETURNS TABLE(therapist_id uuid, busy_date date, start_time time without time zone, duration_minutes integer, source text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ex uuid[] := CASE WHEN p_exclude_visit IS NULL THEN '{}'::uuid[] ELSE ARRAY(SELECT x.id FROM public._public_visit_rows(p_exclude_visit) x) END;   -- ZNLY-786: the visit the customer is moving (NULL = nothing excluded, no lookup: the public reads stay as fast as before 521)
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
    AND b.id <> ALL (v_ex)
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
    AND b.id <> ALL (v_ex)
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
    AND b.id <> ALL (v_ex)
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
    AND b.id <> ALL (v_ex)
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

-- the old signature: the same reader, nothing excluded (header, settings and ACL as in 516)
CREATE OR REPLACE FUNCTION public._public_check_therapist_bookings_range_impl(p_org_slug text, p_branch_id uuid, p_start_date date, p_end_date date)
 RETURNS TABLE(therapist_id uuid, busy_date date, start_time time without time zone, duration_minutes integer, source text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN QUERY SELECT * FROM public._public_check_therapist_bookings_range_impl(p_org_slug, p_branch_id, p_start_date, p_end_date, NULL::uuid);
END;
$function$;

-- body = migration 516 + p_exclude_visit (own unassigned read, the three 'elsewhere' reads, and the range read above)
CREATE OR REPLACE FUNCTION public._online_busy_day(p_org_slug text, p_branch_id uuid, p_date date, p_exclude_visit uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
DECLARE
  v_ex uuid[] := CASE WHEN p_exclude_visit IS NULL THEN '{}'::uuid[] ELSE ARRAY(SELECT x.id FROM public._public_visit_rows(p_exclude_visit) x) END;   -- ZNLY-786: the visit the customer is moving (NULL = no lookup)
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
      FROM public._public_check_therapist_bookings_range_impl(p_org_slug, p_branch_id, p_date, p_date, p_exclude_visit) r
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
        AND b.id <> ALL (v_ex)
        AND b.status NOT IN ('Cancelled', 'No Show')
      UNION ALL
      SELECT jsonb_build_object('t', x.t, 'src', 'elsewhere', 's', (extract(epoch FROM x.st) / 60)::int,
               'e', (extract(epoch FROM x.st) / 60)::int + GREATEST(1, (extract(epoch FROM (x.et - x.st)) / 60)::int))
      FROM (
        SELECT b.therapist_id AS t, b.start_time AS st, b.end_time AS et
        FROM roster r JOIN public.bookings b ON b.therapist_id = r.id
        WHERE b.branch_id <> p_branch_id AND b.date = p_date AND b.status NOT IN ('Cancelled', 'No Show') AND b.id <> ALL (v_ex)
          AND b.start_datetime >= (p_date::timestamp AT TIME ZONE 'Asia/Kathmandu') - interval '1 day'   -- keeps idx_bookings_therapist_start in play
          AND b.start_datetime < ((p_date + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu')
        UNION ALL
        SELECT bt.therapist_id, bt.start_time, bt.end_time
        FROM roster r JOIN public.booking_therapists bt ON bt.therapist_id = r.id JOIN public.bookings b ON b.id = bt.booking_id
        WHERE b.branch_id <> p_branch_id AND b.date = p_date AND b.status NOT IN ('Cancelled', 'No Show') AND b.id <> ALL (v_ex)
          AND bt.start_time IS NOT NULL AND bt.end_time IS NOT NULL
        UNION ALL
        -- ZNLY-738 (CodeRabbit PR #633): their combo steps at other branches, by the step's own date (a step can fall on the day after its booking),
        -- the booking within a day either side (as branch b2 of the range read does)
        SELECT bci.therapist_id, bci.start_time, bci.end_time
        FROM roster r JOIN public.booking_combo_items bci ON bci.therapist_id = r.id JOIN public.bookings b ON b.id = bci.booking_id
        WHERE b.branch_id <> p_branch_id AND b.date BETWEEN p_date - 1 AND p_date + 1 AND b.status NOT IN ('Cancelled', 'No Show') AND b.id <> ALL (v_ex)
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

-- the old signature: nothing excluded. Keeps migration 516's first two lines of body (znly-748.sql hooks them).
CREATE OR REPLACE FUNCTION public._online_busy_day(p_org_slug text, p_branch_id uuid, p_date date)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
BEGIN
  RETURN COALESCE((SELECT public._online_busy_day(p_org_slug, p_branch_id, p_date, NULL::uuid)), '[]'::jsonb);
END $$;

-- body = migration 474 + p_exclude_visit (the visit's room rows, and its OVERLAP rows in the 'no_staff' set)
CREATE OR REPLACE FUNCTION public._public_check_branch_bookings_range_impl(
  p_branch_id uuid,
  p_start_date date,
  p_end_date date,
  p_service_id uuid,
  p_duration_minutes integer,
  p_exclude_visit uuid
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
  -- ZNLY-786: the visit the customer is moving (only read when p_exclude_visit is not NULL: see the `p_exclude_visit IS NULL OR` guards below)
  WITH ex AS MATERIALIZED (SELECT x.id, x.booking_number FROM public._public_visit_rows(p_exclude_visit) x)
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
    AND (p_exclude_visit IS NULL OR NOT EXISTS (SELECT 1 FROM ex WHERE ex.id = b.id))   -- NULL: no anti-join over the day's bookings (the public read stays as fast as before 521)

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
      -- ZNLY-786: the moving visit's own booked time (OVERLAP rows carry the booking number as label) is not busy (the `ex` lookup only when a visit is excluded)
      WHERE (u.code = 'OVERLAP' AND p_exclude_visit IS NOT NULL AND u.label IN (SELECT ex.booking_number FROM ex)) IS NOT TRUE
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

-- the old signature: nothing excluded (474: a LANGUAGE sql reader, SECURITY DEFINER, STABLE)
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
  SELECT * FROM public._public_check_branch_bookings_range_impl(p_branch_id, p_start_date, p_end_date, p_service_id, p_duration_minutes, NULL::uuid);
$$;


-- the Any day read of public_get_open_any_times (migration 514, body unchanged) + p_exclude_visit, passed to _online_busy_day
CREATE OR REPLACE FUNCTION public._online_open_any_times(p_org_slug text, p_branch_id uuid, p_date date, p_rows jsonb, p_step_min int, p_exclude_visit uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
DECLARE
  v_plan jsonb; v_branch record; v_wh record; v_open time; v_close time; v_open_min int; v_close_min int; v_dur int; v_t int;
  v_starts int[] := '{}'; v_units jsonb; v_chk jsonb; v_times jsonb := '[]'::jsonb; i int; v_today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
BEGIN
  IF p_step_min IS NULL OR p_step_min NOT IN (15, 30) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_STEP', 'message', 'The step between start times must be 15 or 30 minutes.');
  END IF;
  IF p_date IS NULL OR NOT isfinite(p_date) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_DATE', 'message', 'Choose a real date.');
  END IF;
  v_plan := public._online_visit_plan(p_org_slug, p_branch_id, p_date, '00:00'::time, p_rows, true);
  IF NOT (v_plan->>'success')::boolean THEN RETURN v_plan - 'org_id'; END IF;

  SELECT br.open_time, br.close_time, br.advance_booking_days INTO v_branch FROM public.branches br WHERE br.id = p_branch_id;
  IF p_date > v_today + COALESCE(v_branch.advance_booking_days, 30) OR p_date < v_today
     OR EXISTS (SELECT 1 FROM public._closed_online_dates(p_branch_id, p_date, p_date)) THEN
    RETURN jsonb_build_object('success', true, 'times', '[]'::jsonb);
  END IF;
  SELECT * INTO v_wh FROM public.branch_working_hours WHERE branch_id = p_branch_id AND day_of_week = (extract(isodow FROM p_date)::int - 1)::smallint;
  IF FOUND THEN
    IF v_wh.is_day_off OR v_wh.start_time IS NULL OR v_wh.end_time IS NULL THEN RETURN jsonb_build_object('success', true, 'times', '[]'::jsonb); END IF;
    v_open := v_wh.start_time; v_close := v_wh.end_time;
  ELSE
    v_open := v_branch.open_time; v_close := v_branch.close_time;
  END IF;
  IF v_open IS NULL OR v_close IS NULL THEN RETURN jsonb_build_object('success', true, 'times', '[]'::jsonb); END IF;
  v_open_min := (extract(epoch FROM v_open) / 60)::int; v_close_min := (extract(epoch FROM v_close) / 60)::int;
  -- the plan chained the rows from 00:00: the last row's end is the visit's length
  v_dur := (extract(epoch FROM (v_plan->'rows'->(jsonb_array_length(v_plan->'rows') - 1)->>'end_time')::time) / 60)::int;

  v_t := v_open_min;
  WHILE v_t + v_dur <= v_close_min AND v_t + v_dur < 1440 LOOP
    IF ((p_date + make_interval(mins => v_t)) AT TIME ZONE 'Asia/Kathmandu') >= now() THEN v_starts := v_starts || v_t; END IF;
    v_t := v_t + p_step_min;
  END LOOP;
  IF cardinality(v_starts) = 0 THEN RETURN jsonb_build_object('success', true, 'times', '[]'::jsonb); END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('row_index', (r.value->>'row_index')::int, 'sv', r.value->>'service_id',
           'g', CASE lower(btrim(COALESCE(p_rows->((r.value->>'row_index')::int)->>'gender_preference', ''))) WHEN 'male' THEN 'male' WHEN 'female' THEN 'female' END,
           'off', (extract(epoch FROM (r.value->>'start_time')::time) / 60)::int,
           'dur', ((extract(epoch FROM (r.value->>'end_time')::time) - extract(epoch FROM (r.value->>'start_time')::time)) / 60)::int,
           't', NULLIF(r.value->>'therapist_id', '')) ORDER BY r.ord), '[]'::jsonb)
    INTO v_units
  FROM jsonb_array_elements(v_plan->'rows') WITH ORDINALITY r(value, ord);

  v_chk := public._online_any_eval(p_org_slug, p_branch_id, p_date, v_units, v_starts, false, public._online_busy_day(p_org_slug, p_branch_id, p_date, p_exclude_visit));   -- ZNLY-786: the busy day without the moving visit (NULL = as before)
  FOR i IN 1..cardinality(v_starts) LOOP
    IF (v_chk->'c'->>(i - 1))::int = 1 THEN
      v_times := v_times || to_jsonb(to_char(make_time(v_starts[i] / 60, v_starts[i] % 60, 0), 'HH24:MI'));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('success', true, 'times', v_times);
END $$;

-- the public Any day read: same signature, grants, settings and result as 514; the work moved into _online_open_any_times (no exclude)
CREATE OR REPLACE FUNCTION public.public_get_open_any_times(p_org_slug text, p_branch_id uuid, p_date date, p_rows jsonb, p_step_min int DEFAULT 30)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
BEGIN
  RETURN public._online_open_any_times(p_org_slug, p_branch_id, p_date, p_rows, p_step_min, NULL);
END $$;

-- ── 4. the wrappers (service_role only) ──
CREATE OR REPLACE FUNCTION public.marketplace_reschedule_busy_times(p_org_slug text, p_booking_number text, p_email text, p_branch_id uuid, p_start_date date, p_end_date date)
 RETURNS TABLE(therapist_id uuid, busy_date date, start_time time without time zone, duration_minutes integer, source text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_key uuid := public._marketplace_visit_key(p_org_slug, p_booking_number, p_email);
BEGIN
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'PT404', DETAIL = 'We could not find this booking.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches br WHERE br.id = p_branch_id AND br.is_active = true) THEN RETURN; END IF;   -- as public_check_therapist_bookings_range (385)
  RETURN QUERY SELECT * FROM public._public_check_therapist_bookings_range_impl(p_org_slug := p_org_slug, p_branch_id := p_branch_id, p_start_date := p_start_date, p_end_date := p_end_date, p_exclude_visit := v_key);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.marketplace_reschedule_branch_busy(p_org_slug text, p_booking_number text, p_email text, p_branch_id uuid, p_start_date date, p_end_date date,
    p_service_id uuid DEFAULT NULL, p_duration_minutes integer DEFAULT NULL)
 RETURNS TABLE(booking_date date, start_time time without time zone, duration_minutes integer, room_id uuid, therapist_gender text, gender_preference text, counts_as_online_capacity boolean, source text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_key uuid := public._marketplace_visit_key(p_org_slug, p_booking_number, p_email);
BEGIN
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'PT404', DETAIL = 'We could not find this booking.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches br WHERE br.id = p_branch_id AND br.is_active = true) THEN RETURN; END IF;   -- as public_check_branch_bookings_range (385)
  RETURN QUERY SELECT * FROM public._public_check_branch_bookings_range_impl(p_branch_id := p_branch_id, p_start_date := p_start_date, p_end_date := p_end_date,
                                                                              p_service_id := p_service_id, p_duration_minutes := p_duration_minutes, p_exclude_visit := v_key);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.marketplace_reschedule_open_times(p_org_slug text, p_booking_number text, p_email text, p_branch_id uuid, p_date date, p_rows jsonb, p_step_min integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $fn$
DECLARE v_key uuid := public._marketplace_visit_key(p_org_slug, p_booking_number, p_email);
BEGIN
  IF v_key IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'BOOKING_NOT_FOUND', 'message', 'We could not find this booking.');
  END IF;
  RETURN public._online_open_any_times(p_org_slug, p_branch_id, p_date, p_rows, p_step_min, v_key);
END;
$fn$;

COMMENT ON FUNCTION public.marketplace_reschedule_busy_times(text, text, text, uuid, date, date) IS 'ZNLY-786: public_check_therapist_bookings_range without the caller''s own visit. service_role only. Not found / not yours: exception BOOKING_NOT_FOUND (PT404), one answer for every reason.';
COMMENT ON FUNCTION public.marketplace_reschedule_branch_busy(text, text, text, uuid, date, date, uuid, integer) IS 'ZNLY-786: public_check_branch_bookings_range without the caller''s own visit. service_role only. Not found / not yours: exception BOOKING_NOT_FOUND (PT404).';
COMMENT ON FUNCTION public.marketplace_reschedule_open_times(text, text, text, uuid, date, jsonb, integer) IS 'ZNLY-786: public_get_open_any_times without the caller''s own visit. service_role only. Not found / not yours: {success:false, error_code:BOOKING_NOT_FOUND}.';

-- ── 5. grants: nothing new is reachable by anon / authenticated (the old signatures keep the ACLs they had) ──
REVOKE ALL ON FUNCTION public._public_visit_rows(uuid), public._marketplace_visit_key(text, text, text),
  public._public_check_therapist_bookings_range_impl(text, uuid, date, date, uuid), public._public_check_branch_bookings_range_impl(uuid, date, date, uuid, integer, uuid),
  public._online_busy_day(text, uuid, date, uuid), public._online_open_any_times(text, uuid, date, jsonb, integer, uuid),
  public.marketplace_reschedule_busy_times(text, text, text, uuid, date, date),
  public.marketplace_reschedule_branch_busy(text, text, text, uuid, date, date, uuid, integer),
  public.marketplace_reschedule_open_times(text, text, text, uuid, date, jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._public_visit_rows(uuid), public._marketplace_visit_key(text, text, text),
  public._public_check_therapist_bookings_range_impl(text, uuid, date, date, uuid), public._public_check_branch_bookings_range_impl(uuid, date, date, uuid, integer, uuid),
  public._online_busy_day(text, uuid, date, uuid), public._online_open_any_times(text, uuid, date, jsonb, integer, uuid),
  public.marketplace_reschedule_busy_times(text, text, text, uuid, date, date),
  public.marketplace_reschedule_branch_busy(text, text, text, uuid, date, date, uuid, integer),
  public.marketplace_reschedule_open_times(text, text, text, uuid, date, jsonb, integer) TO service_role;

INSERT INTO public.schema_migrations (version, name) VALUES ('521', 'reschedule-free-times') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
