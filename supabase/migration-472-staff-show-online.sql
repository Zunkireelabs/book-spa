-- Migration 472 (ZNLY-539): per-staff "Show on online booking" switch.
--   therapists.show_online boolean NOT NULL DEFAULT true. Default true = no change for any existing staff.
--   Off = not bookable online at all. The three public readers that choose or count staff for an online booking leave them out:
--     * public_get_bookable_therapists                : the professionals list (marketplace + booking page).
--     * public_check_branch_bookings_range ('no_staff'): an "any professional" start is offered only if a SHOWN eligible person is free.
--     * public_get_service_eligible_gender_headcount  : male/female counts behind the online gender-preference reserve.
--   Since migration 385 their bodies live in _<name>_impl (the public names are the inactive-branch guards), so the _impl functions are replaced here.
--   Bodies are the latest on stage (376, 376, 307), with only the show_online filter added. Grants on _impl are kept by CREATE OR REPLACE.
--   Not changed: public_check_therapist_bookings_range / public_check_slot_availability (read bookings of people already picked),
--   check_branch_online_capacity (branch number), check_therapist_booking_guards and every staff-side path (staff can still book them in bookX).
--   Known limit (lead, 7 Dec): public_create_booking / public_create_combo_booking_items still accept a hidden person's id sent directly
--   (no client sends one: ids come from the list). Follow-up ticket to refuse it on both create paths before any write.
--   _staff_profile_gate (465) also returns show_online so the staff profile shows and edits it. Writes go through the existing therapists
--   UPDATE (RLS unchanged: the same admin/manager rule as every other staff setting).
-- Idempotent: ADD COLUMN IF NOT EXISTS + CREATE OR REPLACE.
-- g2-ok: the _impl bodies are 376/376/307 unchanged apart from one boolean filter (lead: no other body change in 472); public_get_bookable_therapists
--   runs in ~1 ms on the largest local branch before and after. Moving them to plpgsql + force_custom_plan is a separate change.
-- Rollback (manual): re-run the _impl bodies from 376 / 376 / 307 (as _<name>_impl) and _staff_profile_gate from 465, then
--   ALTER TABLE public.therapists DROP COLUMN show_online.

BEGIN;

ALTER TABLE public.therapists ADD COLUMN IF NOT EXISTS show_online boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.therapists.show_online IS 'ZNLY-539: false = not offered for online booking (list, any-professional slots, gender headcount). Staff can still book them.';

CREATE OR REPLACE FUNCTION public._public_get_bookable_therapists_impl(
  p_org_slug text,
  p_branch_id uuid,
  p_service_ids uuid[] DEFAULT NULL,
  p_for_group_booking boolean DEFAULT false
)
RETURNS TABLE (
  id                uuid,
  name              text,
  "position"        text,
  photo_url         text,
  rating            numeric,
  experience_years  integer,
  bio               text,
  display_order     integer
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path TO 'public'
AS $$
  SELECT
    t.id,
    CASE WHEN show_sel THEN t.name             ELSE NULL END AS name,
    CASE WHEN show_sel THEN t.position         ELSE NULL END AS "position",
    CASE WHEN show_sel THEN t.photo_url        ELSE NULL END AS photo_url,
    CASE WHEN show_sel THEN t.rating           ELSE NULL END AS rating,
    CASE WHEN show_sel THEN t.experience_years ELSE NULL END AS experience_years,
    CASE WHEN show_sel THEN t.bio              ELSE NULL END AS bio,
    CASE WHEN show_sel THEN t.display_order    ELSE NULL END AS display_order
  FROM public.therapists t
  JOIN public.branches b ON b.id = t.branch_id
  JOIN public.organizations o ON o.id = b.org_id
  CROSS JOIN LATERAL (
    SELECT COALESCE((o.settings->>'show_staff_selection')::boolean, false) AS show_sel
  ) flags
  WHERE o.slug = p_org_slug
    AND o.is_active = true
    AND (flags.show_sel = true OR p_for_group_booking = true)
    -- ZNLY-113: lent staff count too (per-slot rules live in public_check_therapist_bookings_range)
    AND (t.branch_id = p_branch_id OR public._therapist_has_window_into(t.id, p_branch_id))
    AND t.is_active = true
    AND t.is_service_staff = true
    AND t.show_online = true   -- ZNLY-539: per-staff switch, off = not listed online
    -- Eligible for every selected service. A service with no allow-list rows AT THIS BRANCH stays unrestricted here.
    AND (
      p_service_ids IS NULL
      OR cardinality(p_service_ids) = 0
      OR (t.branch_id = p_branch_id AND NOT EXISTS (
        SELECT 1
        FROM unnest(p_service_ids) AS sid
        WHERE EXISTS (
          SELECT 1
          FROM public.service_therapists st
          JOIN public.therapists st_t ON st_t.id = st.therapist_id
          WHERE st.service_id = sid AND st_t.branch_id = p_branch_id
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.service_therapists st
          WHERE st.service_id = sid AND st.therapist_id = t.id
        )
      ))
      OR (t.branch_id <> p_branch_id AND NOT EXISTS (   -- visitor: judged on the HOME allow-list, by service name
        SELECT 1 FROM unnest(p_service_ids) AS sid WHERE NOT public._visitor_service_ok(t.id, sid)
      ))
    )
  ORDER BY COALESCE(t.display_order, 2147483647), t.name;
$$;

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

CREATE OR REPLACE FUNCTION public._public_get_service_eligible_gender_headcount_impl(
  p_org_slug text,
  p_branch_id uuid,
  p_service_id uuid
)
RETURNS TABLE (
  male_count   integer,
  female_count integer
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path TO 'public'
AS $$
  SELECT
    COUNT(*) FILTER (WHERE t.gender = 'Male')::int AS male_count,
    COUNT(*) FILTER (WHERE t.gender = 'Female')::int AS female_count
  FROM public.therapists t
  JOIN public.branches b ON b.id = t.branch_id
  JOIN public.organizations o ON o.id = b.org_id
  WHERE o.slug = p_org_slug
    AND o.is_active = true
    AND t.branch_id = p_branch_id
    AND t.is_active = true
    AND t.is_service_staff = true
    AND t.show_online = true   -- ZNLY-539: a hidden person does not open gender-preference slots online
    -- Unrestricted unless this service has an allow-list row at this branch, in
    -- which case only allow-listed therapists count — same convention as
    -- public_get_bookable_therapists (migration-257).
    AND (
      NOT EXISTS (
        SELECT 1
        FROM public.service_therapists st
        JOIN public.therapists st_t ON st_t.id = st.therapist_id
        WHERE st.service_id = p_service_id AND st_t.branch_id = p_branch_id
      )
      OR EXISTS (
        SELECT 1 FROM public.service_therapists st
        WHERE st.service_id = p_service_id AND st.therapist_id = t.id
      )
    );
$$;

CREATE OR REPLACE FUNCTION public._staff_profile_gate(p_therapist_id uuid, p_today date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $$
DECLARE
  v_role text := public.get_user_role();
  v_th public.therapists%ROWTYPE;
  v_own uuid;
  v_visit jsonb := NULL;
  b uuid;
  w record;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'admin_viewer') THEN RETURN NULL; END IF;
  SELECT * INTO v_th FROM public.therapists WHERE id = p_therapist_id;   -- RLS: own org
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_role = 'manager' THEN
    SELECT branch_id INTO v_own FROM public.users WHERE id = auth.uid();
    IF v_th.branch_id IS DISTINCT FROM v_own THEN
      FOR b IN SELECT x FROM (SELECT v_own AS x UNION SELECT branch_id FROM public.user_branches WHERE user_id = auth.uid()) q WHERE x IS NOT NULL LOOP
        SELECT r.* INTO w FROM public.therapists_at_branch(b, (p_today::timestamp AT TIME ZONE 'Asia/Kathmandu'), ((p_today + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu')) r
         WHERE r.therapist_id = p_therapist_id AND r.role_here = 'visiting' LIMIT 1;
        IF FOUND THEN
          v_visit := jsonb_build_object('branchId', b, 'window', jsonb_build_object('from', w.window_from, 'to', w.window_to), 'transferId', w.transfer_id);
          EXIT;
        END IF;
      END LOOP;
      IF v_visit IS NULL THEN RETURN NULL; END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('role', v_role, 'visiting', v_visit, 'therapist', jsonb_build_object(
    'id', v_th.id, 'name', v_th.name, 'gender', v_th.gender, 'specialties', v_th.specialties, 'position', v_th.position, 'is_service_staff', v_th.is_service_staff,
    'branch_id', v_th.branch_id, 'is_active', v_th.is_active, 'created_at', v_th.created_at, 'display_order', v_th.display_order, 'photo_url', v_th.photo_url,
    'bio', v_th.bio, 'experience_years', v_th.experience_years, 'rating', v_th.rating, 'phone', v_th.phone, 'address', v_th.address, 'city', v_th.city,
    'email', v_th.email, 'pronouns', v_th.pronouns, 'show_online', v_th.show_online));
END;
$$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('472', 'staff-show-online')
ON CONFLICT (version) DO NOTHING;

COMMIT;
