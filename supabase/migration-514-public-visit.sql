-- Migration 514 (ZNLY-748): the marketplace books 1..N services for one person as ONE visit, back to back, all or nothing.
--   New (all SECURITY DEFINER, search_path = public):
--     _online_row_price(service, therapist)        the visit quote's price: MIRRORS public_create_booking step 5 (tiered + named therapist = service_price_for_therapist, else
--                                                  effective_price_npr). public_create_booking is NOT redefined; the AC2 test (quote = written) guards the pair.
--     _booking_is_unassigned(booking_id, therapist_id)  the ONE "unassigned" predicate (therapist_id NULL AND no booking_therapists row). Used by the
--                                                  capacity rule below AND by the is_unassigned column of public_check_branch_bookings_range.
--     public_get_online_booking_settings(org_slug) anon. {multi_service_bookings, max_online_services}; max = 1 when OFF, else settings.max_online_services clamped 2..10, default 3.
--     public_quote_visit(...)                      anon, read only, no locks. Chained times + prices. Does NOT check staff/slot availability.
--     public_create_visit(...)                     service_role ONLY. Lock first, then idempotency replay, then the settings rules, then per row: B2 (Any rows)
--                                                  + public_create_booking. Any refusal rolls EVERYTHING back (no booking, no customer) and returns
--                                                  {success:false, error_code, message, row_index}. Success sets ONE visit_id on all rows.
--   Changed: _public_check_therapist_bookings_range_impl, branch c) 'unassigned' only: its WHERE is now _booking_is_unassigned + not Cancelled/No Show (drops created_by IS NULL so
--     desk-made unassigned bookings count; drops junction bookings, already listed per person in branch b). Rest of the body = migration 483, signature and grants kept.
--   B2 / ZNLY-757 (the rule for "Any" rows): ONE exact assignment search (section 4): accept iff every unassigned booking of the day (a couple = 2) plus this visit's Any rows can be given a
--        real person: bookable for that unit's service (show_online), matching its gender preference, free for its WHOLE span in exact minutes. Per-cluster backtracking, cap 5000 tries
--        (hit -> ANY_CHECK_LIMIT, refuse). Create runs it once for the whole visit before writing (row_index = the first Any row that cannot be served); public_get_open_any_times runs
--        the SAME helper for every grid start of a day; _online_any_slot_open is a one-row wrapper. Codes: ANY_CAPACITY_FULL, ANY_CHECK_LIMIT, INVALID_DATE (not a real date).
--   New: public_get_open_any_times(slug, branch, date, rows) anon read (see its comment). Changed: _online_visit_plan(+ p_read), _online_busy_day (unassigned rows carry service, couple, gender).
--   Error row_index: 0-based index of the failing row; null for whole-visit refusals (NO_SERVICES, MULTI_SERVICE_OFF, TOO_MANY_SERVICES, ORG_NOT_ENABLED, INVALID_BRANCH...).
--   Changed: update_org_profile_settings (body = migration 442): +'max_online_services', refused unless a JSON whole number 2..10.
--   Changed: public_get_bookable_services (+ last column is_couple; DROP + CREATE, grants kept); public_get_marketplace_studio (alias list gets is_couple, body = m475).
--   Not touched: marketplace-create-booking, visit_create, the single online path's rules (the B2 rule is NOT added to public_create_booking: follow-up).
--   CodeRabbit review of PR #632 (fixed here, tests F1..F7 in supabase/tests/znly-748.sql + F6 in znly-748-concurrent.sh):
--     F2/F3 _online_busy_day: + 'elsewhere' (the branch's people booked at other branches) and 'away' (a visitor outside their transfer windows into this branch).
--     F4/F5 _online_any_eval: the verdict is the whole-visit search (prefixes only name the failing row); named rows reserve their person in a visit with an Any row.
--     F6 new trigger functions _bookings_day_lock / _booking_therapists_day_lock: every booking write on a branch-day (today or later) takes the visit's lock.
--     F7 new table online_visit_requests (RLS on, no policy, no grants): the visit's request key, kept even if its bookings are deleted.
--   CodeRabbit round 2 (tests R2-A..E in znly-748.sql): A _online_busy_day: a home person lent OUT is 'away' at home during the lend (enforce on or off).
--     B public_create_visit: row 0 no longer passes the key to public_create_booking (whose replay adopted a booking committed after step 2); the key is written
--       with the visit stamp, a clash = 23505, retried by the edge into step 2. C a replay reads rows + answer in one call; no rows = IDEMPOTENCY_KEY_CONFLICT.
--     D _online_visit_plan: a start that is not whole minutes = INVALID_TIME (was rounded). E max_online_services: 4.0 reads as 4; the writer stores an integer.
-- LOCK ORDER (QE, deadlock fix): every path takes online:<branch>:<date> BEFORE any other lock. Postgres fires same-timing triggers in name (byte) order, so the
--   day-lock triggers are named _01_* : after _00_view_only (no lock, refuses a view-only login first), before every trg_* and bookings_normalize_phone.
--   Before this they were trg_bookings_day_lock, which fired AFTER trg_booking_number: a desk insert took booking_number:<date> then online, a visit took online
--   then booking_number (its own inserts) -> 77/80 desk inserts "deadlock detected" when started within 30 ms.
--   Advisory locks on a booking write, in the order they fire:
--     bookings  BEFORE I, U OF (who/when/where cols)  _01_bookings_day_lock         online:<branch>:<date> (and the old day on a move; keys sorted)
--               BEFORE I                              trg_booking_number            booking_number:<date>          (generate_booking_number)
--               BEFORE I,U OF branch,therapist,date.. trg_online_capacity_check     online:<branch>:<date>  re-entrant (check_branch_online_capacity, online rows only)
--               BEFORE I,U OF room_id,date,..         trg_room_capacity_check       <room><date>                   (check_room_capacity)
--               AFTER  I                              trg_zz_booking_combo_items_from_request -> booking_combo_items inserts (below)
--               AFTER  I                              trg_sync_booking_therapists   -> booking_therapists insert (below)
--     booking_therapists  BEFORE I,U,D  _01_booking_therapists_day_lock  online:<branch>:<date> of its booking;  BEFORE I,U OF room_id  trg_booking_therapist_room_capacity_check  <room><date>
--     booking_combo_items BEFORE I,U,D  _01_combo_items_day_lock         online:<branch>:<date> of its booking;  BEFORE I,U OF room_id  trg_booking_combo_item_room_capacity_check <room><date>
--   No other trigger on these tables takes an advisory lock, FOR UPDATE or LOCK TABLE. public_create_visit: online lock FIRST (step 1), then its inserts (same order as above).
--   The bookings day lock's column list covers every column a lock-taking trigger fires on (room_id, extra_minutes added), so no statement takes a room or
--   number lock without the day lock first. Row locks (reschedule_booking, extend_booking ... SELECT .. FOR UPDATE of an existing booking, then UPDATE -> online)
--   do not cycle: a visit only inserts new rows and never waits on an existing booking's row lock.
-- g2-ok: update_org_profile_settings keeps migration 442's settings (plpgsql, no plan_cache_mode; a one-row admin write). The new jsonb functions are plpgsql + force_custom_plan.
-- Idempotent (CREATE OR REPLACE throughout; the one DROP + CREATE is _online_visit_plan, a service_role-only helper, and public_get_bookable_services, grants re-applied below).
-- Rollback (manual), EVERY function this migration creates or replaces:
--   re-run from their previous migration: _public_check_therapist_bookings_range_impl (483), update_org_profile_settings (442), public_get_bookable_services (489, DROP + CREATE),
--   public_get_marketplace_studio (475);
--   DROP: _online_row_price(uuid,uuid), _booking_is_unassigned(uuid,uuid), _online_max_services(boolean,jsonb), _online_busy_day(text,uuid,date), _online_any_elig(...), _online_any_search(...),
--   _online_any_eval(text,uuid,date,jsonb,int[],boolean,jsonb), _online_any_slot_open(text,uuid,uuid,date,time,time,jsonb), _online_visit_plan(text,uuid,date,time,jsonb,boolean),
--   _online_visit_result(uuid), public_get_online_booking_settings(text), public_quote_visit(text,uuid,date,time,jsonb), public_get_open_any_times(text,uuid,date,jsonb,int),
--   public_create_visit(text,uuid,date,time,jsonb,jsonb,text,text,uuid); DROP TRIGGER _01_bookings_day_lock ON bookings, _01_booking_therapists_day_lock ON
--   booking_therapists, _01_combo_items_day_lock ON booking_combo_items, then DROP FUNCTION _bookings_day_lock(), _booking_therapists_day_lock(); DROP TABLE online_visit_requests.  Drop the callers first (create, quote, read) or use DROP ... CASCADE with care.

BEGIN;

-- ── 1. shared rules ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._online_row_price(p_service_id uuid, p_therapist_id uuid)
 RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public'
AS $$
  SELECT CASE WHEN s.price_type = 'tiered' AND p_therapist_id IS NOT NULL
              THEN COALESCE(public.service_price_for_therapist(s.id, p_therapist_id), s.effective_price_npr)
              ELSE s.effective_price_npr END
  FROM public.services_with_offer_pricing s WHERE s.id = p_service_id;
$$;

-- Deliberately NOT SECURITY DEFINER and with no SET clause: either one stops Postgres inlining a SQL function, and this runs once per booking row in the
-- range read (PE review MJ1). Its callers are all SECURITY DEFINER, so it reads booking_therapists with their rights.
CREATE OR REPLACE FUNCTION public._booking_is_unassigned(p_booking_id uuid, p_therapist_id uuid)
 RETURNS boolean LANGUAGE sql STABLE
AS $$
  SELECT p_therapist_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.booking_therapists bt WHERE bt.booking_id = p_booking_id);
$$;

CREATE OR REPLACE FUNCTION public._online_max_services(p_multi boolean, p_settings jsonb)
 RETURNS int LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $$
  SELECT CASE WHEN NOT COALESCE(p_multi, false) THEN 1
              WHEN COALESCE(p_settings->>'max_online_services', '') ~ '^[0-9]{1,4}(\.0+)?$'   -- 4.0 is 4 (CodeRabbit r2)
                THEN GREATEST(2, LEAST(10, (p_settings->>'max_online_services')::numeric::int))
              ELSE 3 END;
$$;

-- ── 2. pricing: public_create_booking keeps its inline price (migration 476, step 5). It is NOT redefined here (PE review M3);
--      _online_row_price mirrors it for the quote, and the AC2 test (quote total = written total) is the guard. Each names the other: ──
COMMENT ON FUNCTION public._online_row_price(uuid, uuid) IS 'ZNLY-748: online price of one row for the visit quote. MIRRORS public_create_booking step 5 (tiered + named therapist = service_price_for_therapist, else effective_price_npr). Change both together; supabase/tests/znly-748.sql AC2 compares them.';
COMMENT ON FUNCTION public.public_create_booking(text, uuid, uuid, date, time without time zone, text, text, text, text, text, text, uuid[], uuid, jsonb, uuid) IS 'ZNLY-748: step 5 (price) is MIRRORED by _online_row_price, which the visit quote uses. Change both together; supabase/tests/znly-748.sql AC2 compares them.';

-- ── 3. the "Any professional" read counts unassigned bookings by the same predicate (branch c only; rest of the body = migration 483) ──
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

-- ── 4. The "Any" rule (ZNLY-757): one exact assignment search, used by create, by the day read and by the one-slot wrapper ───────────────
-- Can every unassigned booking of the day, plus the Any rows of this visit, still be given a real person?  Accept iff an assignment exists.
--   Units    = the day's unassigned bookings at the branch (a couple booking = 2 units) + this visit's Any rows (new units).
--   Eligible = bookable for the unit's service (public_get_bookable_therapists, show_online), matching the unit's gender preference,
--              and free for the unit's WHOLE span in exact minutes (no non-unassigned busy row of theirs overlaps it).
--   Cluster  = units connected to a new unit through chains of overlaps; each cluster is searched on its own (backtracking, most constrained first).
--   A pre-existing unassigned booking nobody can serve is a desk problem: it is left out, so it cannot block the afternoon (the new units still must fit).
--   Cap      = 5000 tries per call; over it -> ANY_CHECK_LIMIT (refuse, never double-book).
-- Busy source = _public_check_therapist_bookings_range_impl (the same read the marketplace and the customer flow use), via _online_busy_day.
-- check_therapist_booking_guards is NOT used: with enforce OFF it skips overlap, so a booked person would count as free (PE review B1).
-- Named rows of a visit are not units: a named person is chained, so never busy for the same visit's Any rows.
DROP FUNCTION IF EXISTS public._online_any_slot_open(text, uuid, uuid, date, time, time);

-- The day's busy list, read ONCE per visit: [{t, src, s, e}] with s/e in minutes of the day.
-- Person rows come from the shared range read. Unassigned rows are read here (second query) because the search needs more than the range read returns:
-- sv = service (nil uuid when none), c = couple service, g = the booking's gender preference. The range read's own 'unassigned' rows are not used.
-- The branch's people = home here, or with a transfer into here (a superset of who public_get_bookable_therapists can list). For them, also:
--   'elsewhere' (CodeRabbit F2): their bookings at OTHER branches that day (direct and companion rows): a lent person booked at home is not free here.
--   'away'      (CodeRabbit F3): a person whose home is another branch is busy outside their temporary transfer windows into this branch;
--               (CodeRabbit r2) a person whose home is THIS branch is busy during their temporary windows to another branch
--               (the same windows the named writer checks, _therapist_open_window_branch): lent next week, or from 12:00, is not free at 10:00 today.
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

-- The people of a unit: candidate person numbers p_cand (1-based, into the people list), kept when the gender matches ('male' / 'female'; anything else = no
-- preference) and no busy interval [bs,be) of theirs overlaps [p_s,p_e). A person's busy intervals are bs/be[bo+1 .. bo+bn].
CREATE OR REPLACE FUNCTION public._online_any_elig(p_cand int[], p_gender text, p_tg text[], p_bo int[], p_bn int[], p_bs int[], p_be int[], p_s int, p_e int)
 RETURNS int[] LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public'
AS $$
DECLARE v_out int[] := '{}'; c int; j int; v_ok boolean;
BEGIN
  FOREACH c IN ARRAY COALESCE(p_cand, '{}') LOOP
    IF p_gender IN ('male', 'female') AND lower(COALESCE(p_tg[c], '')) <> p_gender THEN CONTINUE; END IF;
    v_ok := true;
    FOR j IN p_bo[c] + 1 .. p_bo[c] + p_bn[c] LOOP
      IF p_bs[j] < p_e AND p_be[j] > p_s THEN v_ok := false; EXIT; END IF;
    END LOOP;
    IF v_ok THEN v_out := v_out || c; END IF;
  END LOOP;
  RETURN v_out;
END $$;

-- The search. Unit i spans [p_s[i], p_e[i]); p_new[i] = it is one of this visit's rows; its people are p_flat[p_off[i]+1 .. p_off[i]+p_len[i]].
-- Returns 1 = an assignment exists, 0 = none (some new unit, or its cluster, cannot be served), -1 = the cap was hit.
CREATE OR REPLACE FUNCTION public._online_any_search(p_s int[], p_e int[], p_new boolean[], p_off int[], p_len int[], p_flat int[], p_cap int DEFAULT 5000)
 RETURNS int LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public'
AS $$
DECLARE
  n int := COALESCE(cardinality(p_s), 0);
  comp int[]; ord int[]; pos int[]; asg int[];
  nc int := 0; c int; a int; b int; m int; k int; u int; pp int; steps int := 0; v_changed boolean; v_found boolean; v_clash boolean;
BEGIN
  IF n = 0 THEN RETURN 1; END IF;
  comp := array_fill(0, ARRAY[n]);
  FOR a IN 1..n LOOP
    IF p_new[a] AND p_len[a] = 0 THEN RETURN 0; END IF;   -- a row of this visit nobody can do
  END LOOP;
  -- clusters: start from each new unit, add every servable unit that overlaps one already in it, until nothing changes
  FOR a IN 1..n LOOP
    IF p_new[a] AND comp[a] = 0 THEN
      nc := nc + 1; comp[a] := nc; v_changed := true;
      WHILE v_changed LOOP
        v_changed := false;
        FOR u IN 1..n LOOP
          IF comp[u] = nc THEN
            FOR b IN 1..n LOOP
              IF comp[b] = 0 AND p_len[b] > 0 AND p_s[b] < p_e[u] AND p_e[b] > p_s[u] THEN comp[b] := nc; v_changed := true; END IF;
            END LOOP;
          END IF;
        END LOOP;
      END LOOP;
    END IF;
  END LOOP;

  FOR c IN 1..nc LOOP
    ord := '{}';
    FOR a IN 1..n LOOP IF comp[a] = c THEN ord := ord || a; END IF; END LOOP;
    m := cardinality(ord);
    -- fewest people first, then earliest start (insertion sort: m is small)
    FOR a IN 2..m LOOP
      u := ord[a]; b := a - 1;
      WHILE b >= 1 AND (p_len[ord[b]] > p_len[u] OR (p_len[ord[b]] = p_len[u] AND p_s[ord[b]] > p_s[u])) LOOP
        ord[b + 1] := ord[b]; b := b - 1;
      END LOOP;
      ord[b + 1] := u;
    END LOOP;
    pos := array_fill(0, ARRAY[m]); asg := array_fill(0, ARRAY[m]);
    k := 1;
    WHILE k >= 1 AND k <= m LOOP
      u := ord[k]; v_found := false;
      WHILE pos[k] < p_len[u] LOOP
        pos[k] := pos[k] + 1; steps := steps + 1;
        IF steps > p_cap THEN RETURN -1; END IF;
        pp := p_flat[p_off[u] + pos[k]]; v_clash := false;
        FOR b IN 1..k - 1 LOOP
          IF asg[b] = pp AND p_s[ord[b]] < p_e[u] AND p_e[ord[b]] > p_s[u] THEN v_clash := true; EXIT; END IF;
        END LOOP;
        IF NOT v_clash THEN asg[k] := pp; v_found := true; EXIT; END IF;
      END LOOP;
      IF v_found THEN
        k := k + 1;
        IF k <= m THEN pos[k] := 0; END IF;
      ELSE
        asg[k] := 0; k := k - 1;
      END IF;
    END LOOP;
    IF k < 1 THEN RETURN 0; END IF;
  END LOOP;
  RETURN 1;
END $$;

-- The engine. p_units = this visit's rows, in order: [{row_index, sv, g, off, dur, t}] (off = minutes after the visit start, g = 'male' | 'female' | null,
-- t = the named person of a named row, else null). An Any row is searched; a named row is a unit fixed to its person (CodeRabbit F5): it reserves that person,
-- so an existing unassigned booking cannot be counted on them. Its own availability stays the writer's check. Named rows count only in a visit with an Any row
-- (a named-only visit has no Any check, like a single named booking).
-- p_starts = candidate visit starts (minutes of the day). Everything is read ONCE (busy, unassigned units, who does which service), then each start is a search in memory.
-- Returns {"c": [1|0|-1 per start], "i": [row_index of the first row that cannot be served, or null]}.
-- The verdict c is ALWAYS the search of the whole visit (CodeRabbit F4: the read and create give the same answer). Only when it is not 1 and p_detail, prefixes
-- (rows 1..k) are searched to name the first row that cannot be served; a prefix that is proven impossible (0) makes c = 0 (a cap hit on the whole visit then
-- becomes a plain "full"). Without p_detail i = the last row.
CREATE OR REPLACE FUNCTION public._online_any_eval(p_org_slug text, p_branch_id uuid, p_date date, p_units jsonb, p_starts int[], p_detail boolean DEFAULT false, p_busy jsonb DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
DECLARE
  v_nil constant uuid := '00000000-0000-0000-0000-000000000000';
  v_busy jsonb := COALESCE(p_busy, public._online_busy_day(p_org_slug, p_branch_id, p_date));
  x record; i int; j int; v_si int; v_last int;
  u_s int[] := '{}'; u_e int[] := '{}'; u_sv uuid[] := '{}'; u_g text[] := '{}';
  n_row int[] := '{}'; n_sv uuid[] := '{}'; n_g text[] := '{}'; n_off int[] := '{}'; n_dur int[] := '{}'; n_si int[] := '{}'; n_t uuid[] := '{}'; n_pl int[];
  v_any boolean := false; v_pr int;
  svs uuid[]; sid uuid; v_map jsonb := '{}'::jsonb; v_ids uuid[]; svo int[] := '{}'; svn int[] := '{}'; svf int[] := '{}';
  tids uuid[]; tg text[]; bo int[]; bn int[]; bs int[] := '{}'; be int[] := '{}';
  pe_s int[] := '{}'; pe_e int[] := '{}'; pe_off int[] := '{}'; pe_len int[] := '{}'; pe_flat int[] := '{}'; el int[];
  a_s int[]; a_e int[]; a_new boolean[]; a_off int[]; a_len int[]; a_flat int[];
  v_c int[] := '{}'; v_i int[] := '{}'; v_res int; v_fail int; v_st int; ss int; r int;
BEGIN
  FOR x IN SELECT * FROM jsonb_to_recordset(p_units) AS u(row_index int, sv uuid, g text, off int, dur int, t uuid) ORDER BY u.row_index LOOP
    n_row := n_row || x.row_index; n_sv := n_sv || COALESCE(x.sv, v_nil); n_g := n_g || COALESCE(x.g, ''); n_off := n_off || x.off; n_dur := n_dur || x.dur;
    n_t := n_t || x.t; v_any := v_any OR x.t IS NULL;
  END LOOP;
  -- unassigned units (a couple booking is two)
  FOR x IN SELECT * FROM jsonb_to_recordset(v_busy) AS b(src text, s int, e int, sv uuid, c boolean, g text) WHERE b.src = 'unassigned' LOOP
    FOR j IN 1..CASE WHEN x.c THEN 2 ELSE 1 END LOOP
      u_s := u_s || x.s; u_e := u_e || x.e; u_sv := u_sv || COALESCE(x.sv, v_nil); u_g := u_g || COALESCE(x.g, '');
    END LOOP;
  END LOOP;
  -- who does which service (nil uuid = a booking with no service: any bookable person)
  svs := ARRAY(SELECT DISTINCT s FROM unnest(u_sv || ARRAY(SELECT n_sv[q.k] FROM generate_subscripts(n_sv, 1) q(k) WHERE n_t[q.k] IS NULL)) s ORDER BY 1);
  FOREACH sid IN ARRAY svs LOOP
    v_ids := ARRAY(SELECT el2.id FROM public.public_get_bookable_therapists(p_org_slug, p_branch_id, CASE WHEN sid = v_nil THEN NULL ELSE ARRAY[sid] END, true) el2);
    v_map := v_map || jsonb_build_object(sid::text, to_jsonb(v_ids));
  END LOOP;
  tids := ARRAY(SELECT DISTINCT e::uuid FROM jsonb_each(v_map) m, jsonb_array_elements_text(m.value) e ORDER BY 1);
  tg := ARRAY(SELECT t.gender FROM unnest(tids) WITH ORDINALITY k(id, o) LEFT JOIN public.therapists t ON t.id = k.id ORDER BY k.o);
  FOREACH sid IN ARRAY svs LOOP
    v_ids := ARRAY(SELECT jsonb_array_elements_text(v_map -> sid::text)::uuid);
    svo := svo || cardinality(svf); svn := svn || cardinality(v_ids);
    svf := svf || ARRAY(SELECT array_position(tids, id) FROM unnest(v_ids) id);
  END LOOP;
  -- each person's busy intervals, grouped by person
  bo := array_fill(0, ARRAY[COALESCE(cardinality(tids), 0)]); bn := array_fill(0, ARRAY[COALESCE(cardinality(tids), 0)]);
  v_last := 0;
  FOR x IN SELECT array_position(tids, b.t) AS pn, b.s, b.e FROM jsonb_to_recordset(v_busy) AS b(t uuid, src text, s int, e int)
           WHERE b.src <> 'unassigned' AND b.t = ANY (tids) ORDER BY 1, 2 LOOP
    IF x.pn <> v_last THEN bo[x.pn] := cardinality(bs); v_last := x.pn; END IF;
    bs := bs || x.s; be := be || x.e; bn[x.pn] := bn[x.pn] + 1;
  END LOOP;
  -- the existing unassigned units: their people never depend on the candidate start
  FOR i IN 1..COALESCE(cardinality(u_s), 0) LOOP
    v_si := array_position(svs, u_sv[i]);
    el := public._online_any_elig(svf[svo[v_si] + 1 : svo[v_si] + svn[v_si]], u_g[i], tg, bo, bn, bs, be, u_s[i], u_e[i]);
    IF cardinality(el) = 0 THEN CONTINUE; END IF;   -- nobody can serve it: a desk problem, left out
    pe_s := pe_s || u_s[i]; pe_e := pe_e || u_e[i]; pe_off := pe_off || cardinality(pe_flat); pe_len := pe_len || cardinality(el); pe_flat := pe_flat || el;
  END LOOP;
  FOR i IN 1..COALESCE(cardinality(n_sv), 0) LOOP n_si := n_si || array_position(svs, n_sv[i]); END LOOP;

  FOREACH v_st IN ARRAY COALESCE(p_starts, '{}') LOOP
    a_s := pe_s; a_e := pe_e; a_off := pe_off; a_len := pe_len; a_flat := pe_flat;
    a_new := array_fill(false, ARRAY[COALESCE(cardinality(pe_s), 0)]);
    v_res := 1; v_fail := NULL; n_pl := '{}';
    FOR i IN 1..COALESCE(cardinality(n_row), 0) LOOP
      ss := v_st + n_off[i];
      IF n_t[i] IS NULL THEN
        v_si := n_si[i];
        el := public._online_any_elig(svf[svo[v_si] + 1 : svo[v_si] + svn[v_si]], n_g[i], tg, bo, bn, bs, be, ss, ss + n_dur[i]);
      ELSE
        -- named: fixed to its person, only if someone else's unit could use them (else it cannot change any answer); none in a named-only visit
        v_pr := array_position(tids, n_t[i]);
        el := CASE WHEN v_any AND v_pr IS NOT NULL THEN ARRAY[v_pr] END;
      END IF;
      IF el IS NOT NULL THEN
        a_s := a_s || ss; a_e := a_e || (ss + n_dur[i]); a_new := a_new || true;
        a_off := a_off || cardinality(a_flat); a_len := a_len || cardinality(el); a_flat := a_flat || el;
      END IF;
      n_pl := n_pl || cardinality(a_s);   -- the units of rows 1..i
    END LOOP;
    -- the verdict: the whole visit
    v_res := public._online_any_search(a_s, a_e, a_new, a_off, a_len, a_flat);
    IF v_res <> 1 THEN
      v_fail := n_row[cardinality(n_row)];
      IF p_detail THEN   -- diagnose only: the first row whose prefix cannot be served
        FOR i IN 1..cardinality(n_row) LOOP
          r := public._online_any_search(a_s[1:n_pl[i]], a_e[1:n_pl[i]], a_new[1:n_pl[i]], a_off[1:n_pl[i]], a_len[1:n_pl[i]], a_flat);
          IF r <> 1 THEN
            v_fail := n_row[i];
            IF r = 0 THEN v_res := 0; END IF;
            EXIT;
          END IF;
        END LOOP;
      END IF;
    END IF;
    v_c := v_c || v_res; v_i := v_i || v_fail;
  END LOOP;
  RETURN jsonb_build_object('c', to_jsonb(v_c), 'i', to_jsonb(v_i));
END $$;

-- One Any row on one span: the same search, for callers that ask about a single slot (and for the tests).
CREATE OR REPLACE FUNCTION public._online_any_slot_open(p_org_slug text, p_branch_id uuid, p_service_id uuid, p_date date, p_start time, p_end time, p_busy jsonb DEFAULT NULL)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
  SELECT (public._online_any_eval(p_org_slug, p_branch_id, p_date,
            jsonb_build_array(jsonb_build_object('row_index', 0, 'sv', p_service_id, 'g', NULL, 'off', (extract(epoch FROM p_start) / 60)::int,
                                                 'dur', ((extract(epoch FROM p_end) - extract(epoch FROM p_start)) / 60)::int)),
            ARRAY[0], false, p_busy) -> 'c' ->> 0)::int = 1;
$$;

-- ── 4b. CodeRabbit F6: booking writes join the visit's lock. ─────────────────────────────────────────────────────────────────────────────────
-- public_create_visit checks the day (who is free, who is needed) under pg_advisory_xact_lock('online:<branch>:<date>') and then writes. A desk booking
-- (created_by set) took no lock, so one committed between the check and the write and both stood. Now every insert, and every update that changes who is
-- needed when, takes the same lock for its branch-day (both days when it moves): it waits for a visit in progress, and a visit waits for it.
-- The triggers are named _01_* so they fire before every other lock-taking trigger (see LOCK ORDER in the header). Past days are skipped (online visits are never in the past; imports of history would only fill the lock table). Locks are taken in key order (no deadlock
-- between two moves). The lock is re-entrant, so the visit's own inserts and check_branch_online_capacity (same key) do not block themselves.
CREATE OR REPLACE FUNCTION public._bookings_day_lock()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $$
DECLARE v_today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date; k text;
BEGIN
  FOR k IN
    SELECT DISTINCT x.k FROM (
      SELECT 'online:' || NEW.branch_id::text || ':' || NEW.date::text AS k WHERE NEW.branch_id IS NOT NULL AND NEW.date >= v_today
      UNION ALL
      SELECT 'online:' || OLD.branch_id::text || ':' || OLD.date::text WHERE TG_OP = 'UPDATE' AND OLD.branch_id IS NOT NULL AND OLD.date >= v_today
    ) x ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext(k));
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._bookings_day_lock() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_bookings_day_lock ON public.bookings;   -- the earlier name (fired after trg_booking_number: deadlock)
DROP TRIGGER IF EXISTS "_01_bookings_day_lock" ON public.bookings;
-- room_id, extra_minutes: trg_room_capacity_check fires on them, so they must take the day lock first too
CREATE TRIGGER "_01_bookings_day_lock" BEFORE INSERT OR UPDATE OF branch_id, date, start_time, end_time, therapist_id, service_id, status, gender_preference, room_id, extra_minutes
  ON public.bookings FOR EACH ROW EXECUTE FUNCTION public._bookings_day_lock();
-- an assignment change (a companion / step person added or removed, a combo line moved) changes who is needed too: same lock, through the booking's branch-day.
-- Used by booking_therapists AND booking_combo_items (both carry booking_id; both take a room lock after it).
CREATE OR REPLACE FUNCTION public._booking_therapists_day_lock()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE k text;
BEGIN
  FOR k IN
    SELECT DISTINCT 'online:' || b.branch_id::text || ':' || b.date::text FROM public.bookings b
    WHERE b.id IN (CASE WHEN TG_OP <> 'DELETE' THEN NEW.booking_id END, CASE WHEN TG_OP <> 'INSERT' THEN OLD.booking_id END)
      AND b.date >= (now() AT TIME ZONE 'Asia/Kathmandu')::date
    ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext(k));
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public._booking_therapists_day_lock() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_booking_therapists_day_lock ON public.booking_therapists;   -- the earlier name
DROP TRIGGER IF EXISTS "_01_booking_therapists_day_lock" ON public.booking_therapists;
CREATE TRIGGER "_01_booking_therapists_day_lock" BEFORE INSERT OR UPDATE OR DELETE ON public.booking_therapists
  FOR EACH ROW EXECUTE FUNCTION public._booking_therapists_day_lock();
DROP TRIGGER IF EXISTS "_01_combo_items_day_lock" ON public.booking_combo_items;
CREATE TRIGGER "_01_combo_items_day_lock" BEFORE INSERT OR UPDATE OR DELETE ON public.booking_combo_items
  FOR EACH ROW EXECUTE FUNCTION public._booking_therapists_day_lock();

-- ── 4c. CodeRabbit F7: the visit's request key, kept apart from the booking rows (deleting a booking must not free the key for a second visit). ─────
-- Server-side only: RLS on with no policy, no grants to anon / authenticated; public_create_visit (SECURITY DEFINER) reads and writes it.
CREATE TABLE IF NOT EXISTS public.online_visit_requests (
  idempotency_key uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  visit_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.online_visit_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.online_visit_requests FROM PUBLIC, anon, authenticated;
-- a view-only login writes nothing (migration 505's guard, same trigger every table carries; the znly-697 C1 check)
CREATE OR REPLACE TRIGGER "_00_view_only" BEFORE INSERT OR UPDATE OR DELETE ON public.online_visit_requests FOR EACH ROW EXECUTE FUNCTION public.refuse_view_only();
COMMENT ON TABLE public.online_visit_requests IS 'ZNLY-748: idempotency key of each marketplace visit (public_create_visit). Outlives its booking rows so a retry never books twice.';

-- ── 5. the plan: settings rules + chained times + prices. Shared by quote and create so they cannot drift. ──────────────
-- Returns {success:true, org_id, total, rows:[...]} or {success:false, error_code, message, row_index}.
-- p_read = the Any day read (public_get_open_any_times) asks for the same rows + chain: it also serves orgs that are not marketplace-enabled (bookX's own booking page)
-- and a single service, so it skips the marketplace and multi-service switches and allows up to 10 rows.
DROP FUNCTION IF EXISTS public._online_visit_plan(text, uuid, date, time, jsonb);
CREATE OR REPLACE FUNCTION public._online_visit_plan(p_org_slug text, p_branch_id uuid, p_date date, p_start_time time, p_rows jsonb, p_read boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
DECLARE
  v_org uuid; v_multi boolean; v_settings jsonb; v_max int;
  v_branch record; v_n int; v_i int := 0; r jsonb; s record;
  v_sid uuid; v_tid uuid; v_min int; v_acc int; v_start time; v_end time; v_price numeric;
  v_out jsonb := '[]'::jsonb; v_total numeric := 0;
  v_row jsonb;
BEGIN
  SELECT o.id, COALESCE(o.multi_service_bookings, false), COALESCE(o.settings, '{}'::jsonb) INTO v_org, v_multi, v_settings
  FROM public.organizations o WHERE o.slug = p_org_slug AND o.is_active = true AND (p_read OR o.marketplace_booking_enabled = true);
  IF v_org IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'ORG_NOT_ENABLED', 'message', 'This business is not accepting marketplace bookings.', 'row_index', NULL);
  END IF;
  SELECT * INTO v_branch FROM public.branches WHERE id = p_branch_id AND org_id = v_org;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_BRANCH', 'message', 'Selected branch is not available for this business.', 'row_index', NULL);
  END IF;
  IF v_branch.is_active IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'LOCATION_INACTIVE', 'message', 'This location is not taking new appointments.', 'row_index', NULL);
  END IF;
  IF p_date IS NOT NULL AND NOT isfinite(p_date) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_DATE', 'message', 'Choose a real date.', 'row_index', NULL);
  END IF;
  IF p_date IS NULL OR p_start_time IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_TIME', 'message', 'Choose a date and a start time.', 'row_index', NULL);
  END IF;

  v_n := CASE WHEN jsonb_typeof(p_rows) = 'array' THEN jsonb_array_length(p_rows) ELSE 0 END;
  IF v_n = 0 THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'NO_SERVICES', 'message', 'Select at least one service.', 'row_index', NULL);
  END IF;
  v_max := CASE WHEN p_read THEN 10 ELSE public._online_max_services(v_multi, v_settings) END;
  IF v_n > 1 AND NOT v_multi AND NOT p_read THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'MULTI_SERVICE_OFF', 'message', 'This business takes one service per online booking.', 'row_index', NULL);
  END IF;
  IF v_n > v_max THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'TOO_MANY_SERVICES', 'message', format('You can book up to %s services at once.', v_max), 'row_index', NULL);
  END IF;

  IF p_start_time <> date_trunc('minute', p_start_time::interval)::time THEN   -- 10:00:45 is refused, never rounded (CodeRabbit r2)
    RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_TIME', 'message', 'Choose a start time in whole minutes.', 'row_index', NULL);
  END IF;
  v_acc := (extract(epoch FROM p_start_time) / 60)::int;
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    BEGIN
      v_sid := NULLIF(r->>'service_id', '')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN v_sid := NULL;
    END;
    BEGIN
      v_tid := NULLIF(r->>'therapist_id', '')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_THERAPIST', 'message', 'One or more selected therapists are not available in this branch.', 'row_index', v_i);
    END;

    SELECT wp.id, wp.name, wp.duration_minutes, wp.category, wp.org_id, wp.is_active, wp.bookable_online, wp.is_combo, wp.is_couple INTO s
    FROM public.services_with_offer_pricing wp WHERE wp.id = v_sid;
    IF NOT FOUND OR s.org_id IS DISTINCT FROM v_org OR s.is_active IS NOT TRUE OR s.bookable_online IS FALSE THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_SERVICE', 'message', 'Selected service is not available for this business.', 'row_index', v_i);
    END IF;
    IF COALESCE(s.is_combo, false) THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'COMBO_NOT_ALONE', 'message', 'A combo package is booked on its own, not together with other services.', 'row_index', v_i);
    END IF;
    IF COALESCE(s.is_couple, false) THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'COUPLE_NOT_ALONE', 'message', 'A couple service is booked on its own, not together with other services.', 'row_index', v_i);
    END IF;
    IF (EXISTS (SELECT 1 FROM public.branch_service_links l WHERE l.service_id = s.id)
        AND NOT EXISTS (SELECT 1 FROM public.branch_service_links l WHERE l.service_id = s.id AND l.branch_id = p_branch_id))
       OR (s.category IS NOT NULL AND s.category = ANY (COALESCE(v_branch.excluded_service_categories, '{}'))) THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'SERVICE_NOT_AT_LOCATION',
        'message', 'That service isn''t offered at this location. Please choose another location or service.', 'row_index', v_i);
    END IF;

    v_min := s.duration_minutes;
    IF v_acc + v_min >= 1440 THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'BOOKING_CROSSES_MIDNIGHT',
        'message', 'This time would extend past midnight — please choose an earlier start time.', 'row_index', v_i);
    END IF;
    v_start := make_time(v_acc / 60, v_acc % 60, 0);
    v_end := make_time((v_acc + v_min) / 60, (v_acc + v_min) % 60, 0);
    v_price := COALESCE(public._online_row_price(s.id, v_tid), 0);
    v_total := v_total + v_price;
    v_out := v_out || jsonb_build_object('row_index', v_i, 'service_id', s.id, 'service_name', s.name, 'therapist_id', v_tid,
                                         'date', p_date, 'start_time', v_start, 'end_time', v_end, 'final_amount', v_price);
    v_acc := v_acc + v_min;
    v_i := v_i + 1;
  END LOOP;
  RETURN jsonb_build_object('success', true, 'org_id', v_org, 'total', v_total, 'rows', v_out);
END $$;

-- ── 6. public API ──────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.public_get_online_booking_settings(p_org_slug text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
DECLARE v_multi boolean; v_settings jsonb; v_found boolean := false;
BEGIN
  SELECT true, COALESCE(o.multi_service_bookings, false), COALESCE(o.settings, '{}'::jsonb) INTO v_found, v_multi, v_settings
  FROM public.organizations o WHERE o.slug = p_org_slug AND o.is_active = true AND o.marketplace_booking_enabled = true;
  IF NOT COALESCE(v_found, false) OR NOT v_multi THEN
    RETURN jsonb_build_object('multi_service_bookings', false, 'max_online_services', 1);
  END IF;
  RETURN jsonb_build_object('multi_service_bookings', true, 'max_online_services', public._online_max_services(true, v_settings));
END $$;

CREATE OR REPLACE FUNCTION public.public_quote_visit(p_org_slug text, p_branch_id uuid, p_date date, p_start_time time, p_rows jsonb)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
DECLARE v_plan jsonb := public._online_visit_plan(p_org_slug, p_branch_id, p_date, p_start_time, p_rows);
BEGIN
  RETURN v_plan - 'org_id';
END $$;

-- The Any day read: which start times of ONE day can take this whole visit (all rows, chained back to back) with the Any rows given a real person?
-- p_rows = [{service_id, therapist_id?, gender_preference?}] (the same rows as the quote; a row with a therapist_id is a named person: not searched, but it reserves that person).
-- Times = the grid from opening time in steps of p_step_min (15 or 30, else INVALID_STEP; default 30) (the weekday row of branch_working_hours, else branches.open_time/close_time: create's rule), where the visit ends by
-- closing time, is not in the past, and is inside the advance-booking window, on a day that is not a closed date; AND the SAME search as create says yes (_online_any_eval).
-- Rooms and the other booking rules are not part of it (create keeps those). Anon read; reads the day once and searches in memory.
-- Returns {success: true, times: ["10:00", "10:30", ...]} or {success: false, error_code, message}. A cap hit on a start leaves that start out (create would answer ANY_CHECK_LIMIT).
DROP FUNCTION IF EXISTS public.public_get_open_any_times(text, uuid, date, jsonb);
CREATE OR REPLACE FUNCTION public.public_get_open_any_times(p_org_slug text, p_branch_id uuid, p_date date, p_rows jsonb, p_step_min int DEFAULT 30)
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

  v_chk := public._online_any_eval(p_org_slug, p_branch_id, p_date, v_units, v_starts, false, NULL);
  FOR i IN 1..cardinality(v_starts) LOOP
    IF (v_chk->'c'->>(i - 1))::int = 1 THEN
      v_times := v_times || to_jsonb(to_char(make_time(v_starts[i] / 60, v_starts[i] % 60, 0), 'HH24:MI'));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('success', true, 'times', v_times);
END $$;

CREATE OR REPLACE FUNCTION public.public_create_visit(p_org_slug text, p_branch_id uuid, p_date date, p_start_time time, p_rows jsonb, p_customer jsonb,
                                                      p_special_requests text, p_gender_preference text, p_idempotency_key uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
DECLARE
  v_plan jsonb; v_org uuid; v_row jsonb; v_res jsonb; v_idx int := 0; v_ids uuid[] := '{}'; v_visit uuid;
  v_first record; v_out jsonb; v_req record;
  v_c jsonb := COALESCE(p_customer, '{}'::jsonb);
  v_err text; v_full boolean; v_busy jsonb; v_gp text; v_units jsonb; v_chk jsonb; v_fail_idx int; v_fail_code text;
BEGIN
  -- 1. the lock first: same key as check_branch_online_capacity (m159), so visits queue behind each other. Every booking write that changes who is needed when
  --    takes it too (trigger _bookings_day_lock, CodeRabbit F6), so a desk booking cannot slip in between this check and the insert.
  IF p_branch_id IS NOT NULL AND p_date IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('online:' || p_branch_id::text || ':' || p_date::text));
  END IF;

  -- 2. idempotent replay (after the lock, so a double tap cannot make two visits). The key is kept in online_visit_requests (CodeRabbit F7: it survives the
  --    deletion of any booking row); row 0 also carries it as client_request_id, which keeps a key used by a SINGLE booking a conflict here.
  --    A replay returns the visit's rows that still exist; if none is left the key is refused, never booked again.
  IF p_idempotency_key IS NOT NULL THEN
    SELECT vr.visit_id, vr.org_id INTO v_req FROM public.online_visit_requests vr WHERE vr.idempotency_key = p_idempotency_key;
    IF FOUND THEN
      -- one read: the rows and the answer together (a row deleted in between cannot turn into "success, no rows")
      v_out := CASE WHEN v_req.org_id IS NOT DISTINCT FROM (SELECT o.id FROM public.organizations o WHERE o.slug = p_org_slug)
                    THEN public._online_visit_result(v_req.visit_id) END;
      IF jsonb_typeof(v_out->'rows') IS DISTINCT FROM 'array' THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'IDEMPOTENCY_KEY_CONFLICT',
          'message', 'This request id has already been used. Please start the booking again.', 'row_index', NULL);
      END IF;
      RETURN v_out;
    END IF;
    SELECT b.id, b.visit_id, br.org_id INTO v_first
    FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id
    WHERE b.client_request_id = p_idempotency_key LIMIT 1;
    IF FOUND THEN
      IF v_first.visit_id IS NULL OR v_first.org_id IS DISTINCT FROM (SELECT o.id FROM public.organizations o WHERE o.slug = p_org_slug) THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'IDEMPOTENCY_KEY_CONFLICT',
          'message', 'This request id has already been used. Please start the booking again.', 'row_index', NULL);
      END IF;
      v_out := public._online_visit_result(v_first.visit_id);
      IF jsonb_typeof(v_out->'rows') IS DISTINCT FROM 'array' THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'IDEMPOTENCY_KEY_CONFLICT',
          'message', 'This request id has already been used. Please start the booking again.', 'row_index', NULL);
      END IF;
      RETURN v_out;
    END IF;
  END IF;

  -- 3. settings rules, chained times, prices
  v_plan := public._online_visit_plan(p_org_slug, p_branch_id, p_date, p_start_time, p_rows);
  IF NOT (v_plan->>'success')::boolean THEN RETURN v_plan - 'org_id'; END IF;

  -- Two or more rows are one customer only if we can find them again: a phone or an email is needed (else the rows would not link to one customer).
  IF jsonb_array_length(v_plan->'rows') > 1 AND NULLIF(btrim(COALESCE(v_c->>'phone', '')), '') IS NULL AND NULLIF(btrim(COALESCE(v_c->>'email', '')), '') IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'NO_CONTACT_INFO', 'message', 'A phone number or an email is required.', 'row_index', NULL);
  END IF;

  -- 4. The Any rule, once for the whole visit, before any row is written (the day's busy list is read inside the lock): the same search the day read uses.
  -- Rows are then written in order; any refusal raises P0901 so the whole call (bookings, customer) rolls back.
  v_gp := CASE lower(btrim(COALESCE(p_gender_preference, ''))) WHEN 'male' THEN 'male' WHEN 'female' THEN 'female' ELSE NULL END;
  v_busy := public._online_busy_day(p_org_slug, p_branch_id, p_date);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('row_index', (r.value->>'row_index')::int, 'sv', r.value->>'service_id', 'g', v_gp,
           'off', (extract(epoch FROM (r.value->>'start_time')::time) / 60)::int,
           'dur', ((extract(epoch FROM (r.value->>'end_time')::time) - extract(epoch FROM (r.value->>'start_time')::time)) / 60)::int,
           't', NULLIF(r.value->>'therapist_id', '')) ORDER BY r.ord), '[]'::jsonb)
    INTO v_units
  FROM jsonb_array_elements(v_plan->'rows') WITH ORDINALITY r(value, ord);
  v_chk := public._online_any_eval(p_org_slug, p_branch_id, p_date, v_units, ARRAY[0], true, v_busy);
  v_fail_idx := (v_chk->'i'->>0)::int;
  v_fail_code := CASE (v_chk->'c'->>0)::int WHEN -1 THEN 'ANY_CHECK_LIMIT' ELSE 'ANY_CAPACITY_FULL' END;
  BEGIN
    FOR v_row IN SELECT * FROM jsonb_array_elements(v_plan->'rows') LOOP
      v_idx := (v_row->>'row_index')::int;
      v_full := v_fail_idx IS NOT NULL AND v_idx = v_fail_idx;

      v_res := public.public_create_booking(
        p_org_slug, p_branch_id, (v_row->>'service_id')::uuid, p_date, (v_row->>'start_time')::time,
        v_c->>'full_name', v_c->>'email', v_c->>'phone', v_c->>'gender', p_special_requests, p_gender_preference,
        CASE WHEN NULLIF(v_row->>'therapist_id', '') IS NULL THEN NULL ELSE ARRAY[(v_row->>'therapist_id')::uuid] END,
        NULL, NULL, NULL);
      -- No key here (CodeRabbit r2): public_create_booking would REPLAY any committed booking with it, so a standalone booking committed after step 2
      -- would be adopted into this visit. The key goes on row 0 with the visit stamp below; a clash there is a unique violation (23505), which the
      -- edge retries, and the retry's step 2 refuses a standalone booking / replays an existing visit unchanged.
      -- B2 refuses only if the row would otherwise be accepted: the booking rules (hours, closed day, rooms, ...) keep their own error codes.
      -- Either way a refusal rolls the whole call back, so the insert above never survives it.
      IF v_full AND COALESCE((v_res->>'success')::boolean, false) THEN
        RAISE EXCEPTION '%', jsonb_build_object('success', false, 'error_code', v_fail_code,
          'message', CASE v_fail_code WHEN 'ANY_CHECK_LIMIT' THEN 'We could not check that time right now. Please choose another time or pick a person.'
                                      ELSE 'No staff are free for that time. Please choose another time or pick a person.' END, 'row_index', v_idx)::text USING ERRCODE = 'P0901';
      END IF;
      IF NOT COALESCE((v_res->>'success')::boolean, false) THEN
        RAISE EXCEPTION '%', (v_res || jsonb_build_object('row_index', v_idx))::text USING ERRCODE = 'P0901';
      END IF;
      v_ids := v_ids || (v_res->'booking'->>'id')::uuid;
    END LOOP;

    -- every row must belong to ONE customer (create_customer_for_booking finds by phone, then email); anything else is refused, nothing written
    IF (SELECT count(DISTINCT customer_id) <> 1 OR bool_or(customer_id IS NULL) FROM public.bookings WHERE id = ANY (v_ids)) THEN
      RAISE EXCEPTION '%', jsonb_build_object('success', false, 'error_code', 'CUSTOMER_MISMATCH',
        'message', 'We could not link these services to one customer. Please try again.', 'row_index', NULL)::text USING ERRCODE = 'P0901';
    END IF;

    v_visit := gen_random_uuid();
    -- Stamp the visit. app.copy_sync (migration 449's hatch) keeps this bookkeeping UPDATE out of the audit log, so a fresh visit shows no "edited" rows.
    -- Safe: visit_id is not one of the m449 copy columns, so the immutability trigger's hatch does not open for it; it only skips the audit insert.
    PERFORM set_config('app.copy_sync', 'on', true);
    UPDATE public.bookings SET visit_id = v_visit, client_request_id = CASE WHEN id = v_ids[1] THEN p_idempotency_key ELSE client_request_id END
    WHERE id = ANY (v_ids);
    PERFORM set_config('app.copy_sync', 'off', true);
    IF p_idempotency_key IS NOT NULL THEN
      INSERT INTO public.online_visit_requests (idempotency_key, org_id, visit_id) VALUES (p_idempotency_key, (v_plan->>'org_id')::uuid, v_visit)
      ON CONFLICT (idempotency_key) DO NOTHING;
      IF NOT FOUND THEN   -- the same key won a race on another branch / date (a different lock): this call books nothing
        RAISE EXCEPTION '%', jsonb_build_object('success', false, 'error_code', 'IDEMPOTENCY_KEY_CONFLICT',
          'message', 'This request id has already been used. Please start the booking again.', 'row_index', NULL)::text USING ERRCODE = 'P0901';
      END IF;
    END IF;
    RETURN public._online_visit_result(v_visit);
  EXCEPTION WHEN SQLSTATE 'P0901' THEN
    GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
  END;
  RETURN v_err::jsonb;
END $$;

-- The success shape, read back from the rows (also what a replay returns).
CREATE OR REPLACE FUNCTION public._online_visit_result(p_visit_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
BEGIN
  RETURN (
    WITH r AS (
      SELECT row_number() OVER (ORDER BY b.start_time, b.created_at) - 1 AS row_index, b.*
      FROM public.bookings b WHERE b.visit_id = p_visit_id)
    SELECT jsonb_build_object('success', true, 'visit_id', p_visit_id,
             'total', COALESCE(sum(r.final_amount), 0),
             'status', (array_agg(r.status ORDER BY r.row_index))[1],
             'rows', jsonb_agg(jsonb_build_object('row_index', r.row_index, 'booking_number', r.booking_number, 'service_id', r.service_id,
                       'service_name_snapshot', r.service_name_snapshot, 'therapist_id', r.therapist_id, 'date', r.date,
                       'start_time', r.start_time, 'end_time', r.end_time, 'final_amount', r.final_amount) ORDER BY r.row_index))
    FROM r);
END $$;

-- ── 6b. settings writer: allow max_online_services (body = migration 442 + the key and its check) ───────────────────────
CREATE OR REPLACE FUNCTION public.update_org_profile_settings(p_key text, p_value jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_org_id   uuid := get_user_org_id();
  v_role     text := get_user_role();
  v_settings jsonb;
BEGIN
  IF v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'update_org_profile_settings: admin only';
  END IF;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'update_org_profile_settings: no organization context';
  END IF;

  IF p_key NOT IN (
    'about', 'amenities', 'included_with_visit', 'optional_extras',
    'cancellation_policy', 'use_provider_profile_layout',
    'calendar_start_time', 'calendar_end_time', 'calendar_interval_minutes',
    'calendar_show_full_day', 'cancellation_reasons',
    'billing_legal_name', 'billing_pan', 'billing_address', 'billing_phone',
    'billing_email', 'billing_tax_mode', 'billing_vat_rate',
    'billing_invoice_prefix', 'billing_footer_text', 'billing_enabled',
    'role_access', 'reports_pin_required', 'max_online_services'
  ) THEN
    RAISE EXCEPTION 'update_org_profile_settings: unknown setting key %', p_key;
  END IF;

  IF p_key = 'billing_tax_mode' AND p_value::text NOT IN ('"inclusive"', '"addon"', '"none"') THEN
    RAISE EXCEPTION 'update_org_profile_settings: billing_tax_mode must be inclusive, addon, or none';
  END IF;
  IF p_key = 'billing_enabled' AND jsonb_typeof(p_value) <> 'boolean' THEN
    RAISE EXCEPTION 'update_org_profile_settings: billing_enabled must be a boolean';
  END IF;

  -- ZNLY-411: role_access holds DENIALS only, e.g. {"manager":{"reports":false}}. Missing = allowed (today's default).
  IF p_key = 'role_access' THEN
    IF jsonb_typeof(p_value) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_each(p_value) r
                  WHERE r.key NOT IN ('manager', 'admin_viewer')
                     OR jsonb_typeof(r.value) <> 'object'
                     OR EXISTS (SELECT 1 FROM jsonb_each(r.value) a
                                WHERE a.key NOT IN ('staff', 'reports', 'settings', 'payroll') OR a.value <> 'false'::jsonb))
    THEN
      RAISE EXCEPTION 'update_org_profile_settings: role_access only takes away staff, reports, settings or payroll from manager or admin_viewer';
    END IF;
  END IF;
  -- ZNLY-748: services per online booking, a whole number 2..10 (a JSON number: "3" as text is refused).
  IF p_key = 'max_online_services'
     AND NOT COALESCE(CASE WHEN jsonb_typeof(p_value) = 'number'
                           THEN (p_value #>> '{}')::numeric BETWEEN 2 AND 10 AND (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric) END, false) THEN
    RAISE EXCEPTION 'update_org_profile_settings: max_online_services must be a whole number from 2 to 10';
  END IF;
  IF p_key = 'max_online_services' THEN p_value := to_jsonb((p_value #>> '{}')::numeric::int); END IF;   -- stored as an integer: 4.0 -> 4
  IF p_key = 'reports_pin_required' THEN
    IF jsonb_typeof(p_value) <> 'boolean' THEN
      RAISE EXCEPTION 'update_org_profile_settings: reports_pin_required must be a boolean';
    END IF;
    IF p_value = 'true'::jsonb AND NOT EXISTS (SELECT 1 FROM public.org_report_pins WHERE org_id = v_org_id) THEN
      RAISE EXCEPTION 'update_org_profile_settings: set a Reports PIN first';
    END IF;
  END IF;

  UPDATE public.organizations
  SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), ARRAY[p_key], p_value, true)
  WHERE id = v_org_id
  RETURNING settings INTO v_settings;

  IF v_settings IS NULL THEN
    RAISE EXCEPTION 'update_org_profile_settings: organization % not found', v_org_id;
  END IF;

  RETURN v_settings;
END;
$function$;

-- ── 6c. public_get_bookable_services: new LAST column is_couple (marketplace keeps couple services out of a multi-service visit) ──────────────
-- Body = migration 489 + the column. bookX reads this RPC by column name (api.js), so a new last column changes nothing for it.
DROP FUNCTION IF EXISTS public.public_get_bookable_services(text);
CREATE FUNCTION public.public_get_bookable_services(p_org_slug text)
 RETURNS TABLE(id uuid, name text, duration_minutes integer, price_npr numeric, description text, image_url text, category_name text, category_id uuid, category_display_order integer, effective_price_npr numeric, is_on_offer boolean, original_price_npr numeric, active_campaign_name text, is_combo boolean, price_type text, min_price numeric, max_price numeric, is_couple boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    s.id,
    s.name,
    s.duration_minutes,
    CASE WHEN s.price_type = 'calendar_only' THEN NULL WHEN s.is_combo THEN cs.min_total ELSE s.price_npr END AS price_npr,
    s.description,
    s.image_url,
    s.category AS category_name,
    sc.id      AS category_id,
    COALESCE(sc.display_order, 2147483647) AS category_display_order,
    CASE
      WHEN s.price_type = 'calendar_only' THEN NULL
      WHEN s.is_combo THEN cs.min_total
      WHEN camp.discount_percent IS NOT NULL THEN ROUND(s.price_npr * (1 - camp.discount_percent / 100.0), 2)
      ELSE p.effective_price_npr
    END AS effective_price_npr,
    (NOT s.is_combo AND (camp.discount_percent IS NOT NULL OR p.is_on_offer)) AS is_on_offer,
    CASE
      WHEN s.price_type = 'calendar_only' OR s.is_combo THEN NULL
      WHEN camp.discount_percent IS NOT NULL THEN s.price_npr
      ELSE p.original_price_npr
    END AS original_price_npr,
    CASE WHEN s.is_combo THEN NULL ELSE camp.campaign_name END AS active_campaign_name,
    s.is_combo,
    CASE WHEN s.is_combo AND s.price_type <> 'calendar_only' THEN (CASE WHEN cs.min_total IS DISTINCT FROM cs.max_total THEN 'tiered' ELSE 'fixed' END) ELSE s.price_type END AS price_type,
    CASE WHEN s.price_type = 'calendar_only' THEN NULL WHEN s.is_combo THEN cs.min_total ELSE range.min_price END AS min_price,
    CASE WHEN s.price_type = 'calendar_only' THEN NULL WHEN s.is_combo THEN cs.max_total ELSE range.max_price END AS max_price,
    s.is_couple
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
  CROSS JOIN LATERAL public.service_price_range(s.id) range
  -- one call for every combo of the org (uncorrelated: evaluated once), never one per row
  LEFT JOIN public.combo_price_summary(
    (SELECT array_agg(x.id) FROM public.services x WHERE x.org_id = o.id AND x.is_combo)
  ) cs ON cs.combo_id = s.id AND s.is_combo
  WHERE o.slug = p_org_slug
    AND o.is_active = true
    AND s.is_active = true
    -- a combo with no steps, or a step with no price, is not offered online (the same rule the online writer enforces below)
    AND (NOT s.is_combo OR (cs.combo_id IS NOT NULL AND cs.missing_steps = 0))
  ORDER BY category_display_order, s.category, s.name;
$function$;
REVOKE ALL ON FUNCTION public.public_get_bookable_services(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_get_bookable_services(text) TO anon, authenticated, service_role;

-- ── 6d. public_get_marketplace_studio reads public_get_bookable_services WITH ORDINALITY and NAMES its columns positionally: the new last column
--      is_couple must be listed before n, or n lands on is_couple (wrong order, an "ordinality" key). Body = migration 475 + is_couple in the alias list. ──
CREATE OR REPLACE FUNCTION public.public_get_marketplace_studio(p_org_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
BEGIN
  RETURN (
  WITH o AS (
    SELECT org.id, COALESCE(ind.enable_rooms, true) AS enable_rooms
      FROM organizations org LEFT JOIN industries ind ON ind.id = org.industry_type
     WHERE org.slug = p_org_slug AND org.is_active = true
  ), s AS (
    SELECT to_jsonb(r) AS row, r.id, n FROM public_get_bookable_services(p_org_slug) WITH ORDINALITY AS r(
      id, name, duration_minutes, price_npr, description, image_url, category_name, category_id, category_display_order,
      effective_price_npr, is_on_offer, original_price_npr, active_campaign_name, is_combo, price_type, min_price, max_price, is_couple, n)
  )
  SELECT jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'enable_rooms', o.enable_rooms),
    'services', COALESCE((SELECT jsonb_agg(s.row - 'n' ORDER BY s.n) FROM s), '[]'::jsonb),
    'branches', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', b.id, 'name', b.name, 'open_time', b.open_time, 'close_time', b.close_time,
               'excluded_service_categories', b.excluded_service_categories,
               'weekly_hours', COALESCE((SELECT jsonb_agg(jsonb_build_object('day_of_week', h.day_of_week, 'start_time', h.start_time,
                                                  'end_time', h.end_time, 'is_day_off', h.is_day_off) ORDER BY h.day_of_week)
                                           FROM branch_working_hours h WHERE h.branch_id = b.id), '[]'::jsonb),
               'active_room_count', (SELECT count(*) FROM rooms rm WHERE rm.branch_id = b.id AND rm.is_active = true))
             ORDER BY b.name)
        FROM branches b WHERE b.org_id = o.id AND b.is_active = true), '[]'::jsonb),
    'service_branch_links', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('service_id', l.service_id, 'branch_id', l.branch_id) ORDER BY l.service_id, l.branch_id)
        FROM branch_service_links l WHERE l.service_id IN (SELECT s.id FROM s)), '[]'::jsonb))
  FROM o);
END $function$;

-- ── 7. grants: the helpers and create are server-side only; quote + settings are public reads ──────────────────────────
REVOKE ALL ON FUNCTION public._online_row_price(uuid, uuid), public._booking_is_unassigned(uuid, uuid), public._online_max_services(boolean, jsonb),
  public._online_busy_day(text, uuid, date), public._online_any_slot_open(text, uuid, uuid, date, time, time, jsonb), public._online_visit_plan(text, uuid, date, time, jsonb, boolean),
  public._online_any_elig(int[], text, text[], int[], int[], int[], int[], int, int), public._online_any_search(int[], int[], boolean[], int[], int[], int[], int),
  public._online_any_eval(text, uuid, date, jsonb, int[], boolean, jsonb), public._online_visit_result(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.public_create_visit(text, uuid, date, time, jsonb, jsonb, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.public_create_visit(text, uuid, date, time, jsonb, jsonb, text, text, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.public_get_online_booking_settings(text), public.public_quote_visit(text, uuid, date, time, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_get_online_booking_settings(text), public.public_quote_visit(text, uuid, date, time, jsonb) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.public_get_open_any_times(text, uuid, date, jsonb, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_get_open_any_times(text, uuid, date, jsonb, int) TO anon, authenticated, service_role;

INSERT INTO public.schema_migrations (version, name) VALUES ('514', 'public-visit') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
