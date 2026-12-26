-- Migration 541 (ZNLY-833): online booking is refused in a part-day location block and in a blocked room.
--   Before: public_create_booking and marketplace_reschedule_booking checked only whole-location full-day blocks (_closed_online_dates, 390). The free-times read (521) already
--   showed part-day and room blocks as busy, so only the write was missing the rule.
--   * _online_blocks(branch, date, start, minutes): the blocks over that time, one room_id each (NULL = the whole location). Same conditions and recurrence as the block parts of
--     _public_check_branch_bookings_range_impl (521). Like that read, a block is judged on its own date only: one running past midnight does not reach into the next day.
--   * public_create_booking (body = migration 476 + the check; public_create_visit saves every row through it): location block -> ROOMS_FULL; a chosen blocked room -> ROOM_FULL;
--     auto-assign skips a blocked room (ROOMS_FULL when none is left).
--   * marketplace_reschedule_booking (body = migration 527 + the check): TIME_GONE.
--   Desk bookings, staff blocks / shifts (ZNLY-357), the free-times reads and the old /:orgSlug/book insert are unchanged. Signatures and grants unchanged (CREATE OR REPLACE).
-- g2-ok: public_create_booking is re-created only to add the check; its settings stay as migration 476 had them (no plan_cache_mode) on purpose.
-- Idempotent. Rollback: supabase/rollback/541-online-blocks.sql.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public._online_blocks(p_branch_id uuid, p_date date, p_start time without time zone, p_minutes integer)
RETURNS TABLE(room_id uuid)
LANGUAGE sql STABLE SET search_path TO 'public' AS $f$
  SELECT mb.room_id
  FROM public.manual_blocks mb
  WHERE mb.branch_id = p_branch_id
    AND (mb.room_id IS NOT NULL OR mb.therapist_id IS NULL)   -- a staff block is the staff guard's job
    AND mb.prevent_online_booking = true
    AND mb.is_cancelled = false
    -- minutes of the day, not time + interval (which wraps past midnight); touching edges do not overlap
    AND extract(epoch FROM mb.start_time) / 60 < extract(epoch FROM p_start) / 60 + p_minutes
    AND extract(epoch FROM mb.start_time) / 60 + mb.duration_minutes > extract(epoch FROM p_start) / 60
    AND mb.block_date <= p_date
    AND (mb.recurrence_freq IS NOT NULL OR mb.block_date = p_date)
    AND (mb.recurrence_end_date IS NULL OR p_date <= mb.recurrence_end_date)
    AND EXISTS (
      SELECT 1 FROM generate_series(0, CASE WHEN mb.recurrence_freq IS NULL THEN 0 ELSE LEAST(COALESCE(mb.recurrence_count, 500) - 1, 500) END) AS n
      WHERE public.manual_block_occurrence_date(mb.block_date, mb.recurrence_freq, mb.recurrence_interval, n) = p_date)
    AND NOT EXISTS (
      SELECT 1 FROM public.manual_block_exceptions mbe
      WHERE mbe.series_id = mb.series_id AND mbe.exception_date = p_date);
$f$;
REVOKE ALL ON FUNCTION public._online_blocks(uuid, date, time without time zone, integer) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.public_create_booking(p_org_slug text, p_branch_id uuid, p_service_id uuid, p_date date, p_start_time time without time zone, p_customer_name text, p_customer_email text, p_customer_phone text, p_customer_gender text, p_special_requests text, p_gender_preference text, p_therapist_ids uuid[] DEFAULT NULL::uuid[], p_room_id uuid DEFAULT NULL::uuid, p_therapist_room_overrides jsonb DEFAULT NULL::jsonb, p_idempotency_key uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_org_id uuid;
  v_industry_type text;
  v_enable_rooms boolean;
  v_service record;
  v_branch record;
  v_end_time time;
  v_room record;
  v_available_room_id uuid;
  v_available_room_name text;
  v_customer_id uuid;
  v_phone text;
  v_email text;
  v_existing record;
  v_primary_therapist_id uuid;
  v_all_therapist_ids uuid[];
  v_therapist_name_snapshot text;
  v_at_dt timestamptz;
  v_therapist_count int;
  v_resolved_base_amount numeric;
  v_tier_price numeric;
  v_booking record;
  v_existing_booking record;
  v_room_count int;
  v_idx int;
  v_tid uuid;
  v_override_room uuid;
  v_junction_room uuid;
  rec record;
  v_dow smallint;
  v_wh record;
  v_open time;
  v_close time;
  v_start_at timestamptz;
  v_gender_pref text;
  v_blocked uuid[];
BEGIN
  ----------------------------------------------------------------
  -- 0. Idempotent replay: an existing row with this key wins outright.
  ----------------------------------------------------------------
  IF p_idempotency_key IS NOT NULL THEN
    -- Scoped to the caller's org (resolved without the opt-in flag, so a replay still works if the org was switched
    -- off after the booking). A key that belongs to another org's booking is refused without returning any of its data.
    SELECT o.id INTO v_org_id FROM public.organizations o WHERE o.slug = p_org_slug AND o.is_active = true;

    IF v_org_id IS NOT NULL THEN
      SELECT b.* INTO v_existing_booking
      FROM public.bookings b
      JOIN public.branches br ON br.id = b.branch_id
      WHERE b.client_request_id = p_idempotency_key AND br.org_id = v_org_id
      LIMIT 1;

      IF FOUND THEN
        RETURN jsonb_build_object(
          'success', true,
          'booking', jsonb_build_object(
            'id', v_existing_booking.id,
            'booking_number', v_existing_booking.booking_number,
            'status', v_existing_booking.status,
            'date', v_existing_booking.date,
            'start_time', v_existing_booking.start_time,
            'end_time', v_existing_booking.end_time,
            'service_name_snapshot', v_existing_booking.service_name_snapshot,
            'room_name_snapshot', v_existing_booking.room_name_snapshot,
            'therapist_name_snapshot', v_existing_booking.therapist_name_snapshot,
            'final_amount', v_existing_booking.final_amount
          )
        );
      END IF;
    END IF;

    IF EXISTS (SELECT 1 FROM public.bookings b WHERE b.client_request_id = p_idempotency_key) THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'IDEMPOTENCY_KEY_CONFLICT',
        'message', 'This request id has already been used. Please start the booking again.');
    END IF;
    v_org_id := NULL;
  END IF;

  ----------------------------------------------------------------
  -- 0b. Phone required — same gate as createBooking's top-level check (the
  --     knownCustomerId exemption there is a staff-only waitlist-conversion path with no
  --     equivalent here). Normalized once, up front, so it's always available for the
  --     insert below even if the dedup block further down hits its own exception.
  ----------------------------------------------------------------
  IF (p_customer_phone IS NULL OR btrim(p_customer_phone) = '')
     AND COALESCE((SELECT o.require_customer_phone FROM public.branches br JOIN public.organizations o ON o.id = br.org_id
                    WHERE br.id = p_branch_id), true) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'NO_CONTACT_INFO',
      'message', 'Phone number is required');
  END IF;
  v_phone := public.normalize_phone_e164(p_customer_phone);

  -- bookings.gender_preference only allows male / female / no-preference (or NULL): accept the usual spellings
  -- ('No_Preference', 'any') and refuse anything else with a plain code instead of a database error.
  v_gender_pref := lower(replace(btrim(p_gender_preference), '_', '-'));
  IF v_gender_pref IN ('', 'any') THEN v_gender_pref := NULL; END IF;
  IF v_gender_pref IS NOT NULL AND v_gender_pref NOT IN ('male', 'female', 'no-preference') THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_GENDER_PREFERENCE',
      'message', 'Gender preference must be male, female or no-preference.');
  END IF;

  ----------------------------------------------------------------
  -- 1. Org resolution + opt-in gate, then branch/service org-boundary checks.
  --    These two checks (INVALID_BRANCH / INVALID_SERVICE) are NOT part of
  --    createBooking's taxonomy -- see migration-335's header.
  ----------------------------------------------------------------
  SELECT id INTO v_org_id
  FROM public.organizations
  WHERE slug = p_org_slug AND is_active = true AND marketplace_booking_enabled = true;

  IF v_org_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'ORG_NOT_ENABLED',
      'message', 'This business is not accepting marketplace bookings.');
  END IF;

  SELECT * INTO v_branch FROM public.branches WHERE id = p_branch_id AND org_id = v_org_id;
  IF FOUND AND v_branch.is_active IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'LOCATION_INACTIVE',
      'message', 'This location is not taking new appointments.');
  END IF;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_BRANCH',
      'message', 'Selected branch is not available for this business.');
  END IF;

  SELECT wp.id, wp.name, wp.duration_minutes, wp.price_type, wp.category, wp.org_id,
         wp.effective_price_npr, wp.is_couple, wp.is_active, wp.bookable_online
  INTO v_service
  FROM public.services_with_offer_pricing wp
  WHERE wp.id = p_service_id;

  IF NOT FOUND OR v_service.org_id IS DISTINCT FROM v_org_id
     OR v_service.is_active IS NOT TRUE OR v_service.bookable_online IS FALSE THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_SERVICE',
      'message', 'Selected service is not available for this business.');
  END IF;

  -- The service must be offered at the chosen location: same rule as the customer flow (fetchServices) and
  -- marketplace_readiness_blockers (migration 413). branch_service_links: no rows = every branch, rows = only
  -- those branches; and not in the branch's excluded_service_categories (uncategorised counts as offered).
  -- Runs before any customer or booking row is written.
  IF EXISTS (SELECT 1 FROM public.branch_service_links l WHERE l.service_id = p_service_id)
     AND NOT EXISTS (SELECT 1 FROM public.branch_service_links l
                     WHERE l.service_id = p_service_id AND l.branch_id = p_branch_id) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'SERVICE_NOT_AT_LOCATION',
      'message', 'That service isn''t offered at this location. Please choose another location or service.');
  END IF;
  IF v_service.category IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.branches b
       WHERE b.id = p_branch_id AND v_service.category = ANY (COALESCE(b.excluded_service_categories, '{}'))) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'SERVICE_NOT_AT_LOCATION',
      'message', 'That service isn''t offered at this location. Please choose another location or service.');
  END IF;

  v_end_time := p_start_time + (v_service.duration_minutes * interval '1 minute');

  SELECT i.enable_rooms INTO v_enable_rooms
  FROM public.organizations o
  LEFT JOIN public.industries i ON i.id = o.industry_type
  WHERE o.id = v_org_id;
  v_enable_rooms := COALESCE(v_enable_rooms, true);

  ----------------------------------------------------------------
  -- 1b. Server safety checks (ZNLY-332). The edge function calls this as service_role, so the
  --     online-only triggers (migration-390 closed date, 138 capacity) do not fire: every rule the
  --     customer page enforces in the browser has to be enforced here. All run BEFORE any customer
  --     row is written, so a refused booking leaves no trace. The idempotent replay above already
  --     returned, so a retry of an accepted booking still gets the same booking back.
  ----------------------------------------------------------------
  IF p_date IS NULL OR p_start_time IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_TIME',
      'message', 'Choose a date and a start time.');
  END IF;

  -- Not in the past (Nepal time). Same instant maths as the therapist checks below.
  v_start_at := (p_date + p_start_time) AT TIME ZONE 'Asia/Kathmandu';
  IF v_start_at < now() THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'IN_THE_PAST',
      'message', 'That time has already passed. Please choose a later time.');
  END IF;

  -- Closed date: a whole-location full-day block that prevents online booking (migration-390, ZNLY-224).
  IF EXISTS (SELECT 1 FROM public._closed_online_dates(p_branch_id, p_date, p_date)) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'CLOSED_DATE',
      'message', 'This location is closed on that date. Please choose another day.');
  END IF;

  -- Opening hours: the weekday row in branch_working_hours (0 = Monday .. 6 = Sunday) wins; a weekday
  -- with no row falls back to branches.open_time/close_time. Same rule as slotRangeForDate in the app.
  v_dow := (extract(isodow FROM p_date)::int - 1)::smallint;
  SELECT * INTO v_wh FROM public.branch_working_hours
  WHERE branch_id = p_branch_id AND day_of_week = v_dow;
  IF FOUND THEN
    IF v_wh.is_day_off OR v_wh.start_time IS NULL OR v_wh.end_time IS NULL THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'BRANCH_CLOSED',
        'message', 'This location is closed on that day of the week. Please choose another day.');
    END IF;
    v_open := v_wh.start_time;
    v_close := v_wh.end_time;
  ELSE
    v_open := v_branch.open_time;
    v_close := v_branch.close_time;
  END IF;

  IF v_open IS NULL OR v_close IS NULL THEN
    -- No hours configured anywhere: refuse rather than accept any time (the slot grid's legacy 10-18 is not copied here).
    RETURN jsonb_build_object('success', false, 'error_code', 'BRANCH_CLOSED',
      'message', 'This location has no opening hours set, so it cannot take bookings.');
  END IF;
  IF TRUE THEN
    IF p_start_time < v_open THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'OUTSIDE_OPENING_HOURS',
        'message', format('This location opens at %s. Please choose a later time.', to_char(v_open, 'HH12:MI AM')));
    END IF;
    IF p_start_time >= v_close OR v_end_time > v_close THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'OUTSIDE_OPENING_HOURS',
        'message', format('This service would run past closing time (%s). Please choose an earlier time.', to_char(v_close, 'HH12:MI AM')));
    END IF;
  END IF;

  -- ZNLY-833: blocks that stop online booking. One row per block over this time; a NULL entry = the whole location, rooms on or off.
  -- Answered with the codes the marketplace already reads as "that time is taken" (it then offers nearby times).
  v_blocked := ARRAY(SELECT k.room_id FROM public._online_blocks(p_branch_id, p_date, p_start_time, v_service.duration_minutes) k);
  IF array_position(v_blocked, NULL) IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'ROOMS_FULL',
      'message', 'That time is not available. Please choose another time.');
  END IF;
  -- a room chosen for a second person (couple) is as explicit as p_room_id
  IF v_enable_rooms AND EXISTS (SELECT 1 FROM unnest(p_therapist_ids[2:]) t(id)
                                WHERE lower(p_therapist_room_overrides ->> t.id::text) = ANY (v_blocked::text[])) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'ROOM_FULL',
      'message', 'The chosen room is not available at this time.');
  END IF;

  ----------------------------------------------------------------
  -- 2. Room handling — explicit room or auto-assign, same capacity accounting as
  --    check_room_capacity() (migration-171): bookings.room_id matches UNION
  --    booking_therapists.room_id override matches, both filtered to overlapping
  --    time ranges and non-terminal status.
  ----------------------------------------------------------------
  v_available_room_id := NULL;
  v_available_room_name := NULL;

  IF v_enable_rooms AND p_room_id IS NOT NULL THEN
    SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id AND branch_id = p_branch_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_ROOM',
        'message', 'Selected room is not available in this branch.');
    END IF;
    IF NOT v_room.is_active THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'ROOM_INACTIVE',
        'message', 'Selected room is not active.');
    END IF;
    IF v_room.id = ANY (v_blocked) THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'ROOM_FULL',
        'message', format('%s is not available at this time.', v_room.name));
    END IF;

    SELECT
      (SELECT count(*) FROM public.bookings b
        WHERE b.room_id = p_room_id AND b.branch_id = p_branch_id AND b.date = p_date
          AND b.status NOT IN ('Cancelled', 'No Show')
          AND b.start_time < v_end_time AND b.end_time > p_start_time)
      +
      (SELECT count(*) FROM public.booking_therapists bt
        JOIN public.bookings b2 ON b2.id = bt.booking_id
        WHERE bt.room_id = p_room_id AND b2.branch_id = p_branch_id AND b2.date = p_date
          AND b2.status NOT IN ('Cancelled', 'No Show')
          AND COALESCE(bt.start_time, b2.start_time) < v_end_time
          AND COALESCE(bt.end_time, b2.end_time) > p_start_time)
    INTO v_room_count;

    IF v_room_count >= COALESCE(v_room.capacity, 1) THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'ROOM_FULL',
        'message', format('%s is fully booked at this time (capacity: %s).', v_room.name, COALESCE(v_room.capacity, 1)));
    END IF;

    v_available_room_id := v_room.id;
    v_available_room_name := v_room.name;
  ELSIF v_enable_rooms THEN
    -- Auto-assign: first active room in the branch with remaining capacity.
    FOR rec IN
      SELECT id, name, capacity FROM public.rooms
      WHERE branch_id = p_branch_id AND is_active = true
      ORDER BY name
    LOOP
      CONTINUE WHEN rec.id = ANY (v_blocked);
      SELECT
        (SELECT count(*) FROM public.bookings b
          WHERE b.room_id = rec.id AND b.branch_id = p_branch_id AND b.date = p_date
            AND b.status NOT IN ('Cancelled', 'No Show')
            AND b.start_time < v_end_time AND b.end_time > p_start_time)
        +
        (SELECT count(*) FROM public.booking_therapists bt
          JOIN public.bookings b2 ON b2.id = bt.booking_id
          WHERE bt.room_id = rec.id AND b2.branch_id = p_branch_id AND b2.date = p_date
            AND b2.status NOT IN ('Cancelled', 'No Show')
            AND COALESCE(bt.start_time, b2.start_time) < v_end_time
            AND COALESCE(bt.end_time, b2.end_time) > p_start_time)
      INTO v_room_count;

      IF v_room_count < COALESCE(rec.capacity, 1) THEN
        v_available_room_id := rec.id;
        v_available_room_name := rec.name;
        EXIT;
      END IF;
    END LOOP;

    IF v_available_room_id IS NULL THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'ROOMS_FULL',
        'message', 'Selected time slot is fully booked.');
    END IF;
  END IF;

  ----------------------------------------------------------------
  -- 4. Therapist resolution — count/inactive/transfer-branch/absence/checkout/eligibility,
  --    in the same order createBooking checks them.
  ----------------------------------------------------------------
  v_all_therapist_ids := COALESCE(p_therapist_ids, ARRAY[]::uuid[]);
  v_primary_therapist_id := NULL;
  v_therapist_name_snapshot := NULL;

  IF array_length(v_all_therapist_ids, 1) > 0 THEN
    v_primary_therapist_id := v_all_therapist_ids[1];
    v_at_dt := v_start_at;

    SELECT count(*) INTO v_therapist_count
    FROM public.therapists WHERE id = ANY(v_all_therapist_ids);
    IF v_therapist_count IS DISTINCT FROM array_length(v_all_therapist_ids, 1) THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_THERAPIST',
        'message', 'One or more selected therapists are not available in this branch.');
    END IF;

    FOR rec IN SELECT id, name, is_active, branch_id, show_online FROM public.therapists WHERE id = ANY(v_all_therapist_ids)
    LOOP
      IF NOT rec.is_active THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'THERAPIST_INACTIVE',
          'message', format('Therapist %s is not active.', rec.name));
      END IF;

      -- ZNLY-547: same condition public_get_bookable_therapists lists by (t.show_online = true, migration 472).
      IF NOT rec.show_online THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'THERAPIST_NOT_ONLINE',
          'message', 'One or more selected staff are not available for online booking.');
      END IF;

      -- Home branch, or lent here by an open staff_transfers window at the start time (ZNLY-113).
      IF rec.branch_id IS DISTINCT FROM p_branch_id
         AND public._therapist_open_window_branch(rec.id, v_at_dt) IS DISTINCT FROM p_branch_id THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_THERAPIST',
          'message', format('%s is not available in this location at this time.', rec.name));
      END IF;

      IF rec.id = v_primary_therapist_id THEN
        v_therapist_name_snapshot := rec.name;
      END IF;
    END LOOP;

    -- Availability, leave, shift, overlap, eligibility, attendance: the one rule set the desk uses,
    -- check_therapist_booking_guards (migration-353/361, ZNLY-113). Run here so a refusal happens BEFORE any
    -- customer row is written; the bookings trigger runs it again at insert. An anonymous caller never has a
    -- manager override, so every refusal is final. The guard raises 'CODE: plain message'; that code is returned as is
    -- (THERAPIST_NOT_ELIGIBLE, THERAPIST_ABSENT, THERAPIST_CHECKED_OUT, ON_LEAVE, OVERLAP, BLOCKED, ON_BREAK, ...).
    FOREACH v_tid IN ARRAY v_all_therapist_ids LOOP
      BEGIN
        PERFORM public.check_therapist_booking_guards(
          v_tid, p_service_id, p_date, v_start_at, p_branch_id,
          v_start_at + (v_service.duration_minutes * interval '1 minute'), NULL, NULL, false);
      EXCEPTION WHEN SQLSTATE 'P0006' OR SQLSTATE 'PT409' OR SQLSTATE 'PT403' THEN
        RETURN jsonb_build_object('success', false,
          'error_code', split_part(SQLERRM, ':', 1),
          'message', btrim(substr(SQLERRM, position(':' IN SQLERRM) + 1)));
      END;
    END LOOP;
  END IF;

  ----------------------------------------------------------------
  -- 4b. Customer link (runs after every refusal check above, so a refused booking creates no customer) (ZNLY-274): create_customer_for_booking (migration-402) finds the org's customer by
  --    normalized phone, then email, or creates one. It NEVER updates an existing customer, so a stranger
  --    typing someone else's phone cannot repoint that person's name or email (the leak migration-340
  --    fixed). Non-blocking, like createBooking. bookings.is_walk_in keeps its default (false).
  ----------------------------------------------------------------
  v_customer_id := NULL;
  BEGIN
    v_email := lower(btrim(p_customer_email));
    IF v_email = '' THEN v_email := NULL; END IF;
    v_customer_id := public.create_customer_for_booking(
      v_org_id, p_branch_id, p_customer_name, v_phone, v_email, p_customer_gender);
  EXCEPTION WHEN OTHERS THEN
    v_customer_id := NULL; -- non-blocking: a booking without a profile link beats a lost booking
    RAISE WARNING 'public_create_booking: customer link failed: %', SQLERRM;
  END;

  ----------------------------------------------------------------
  -- 5. Price snapshot — tiered pricing follows whoever is actually requested, same as
  --    every other price type; "any available" still charges the Unassigned rate.
  ----------------------------------------------------------------
  v_resolved_base_amount := v_service.effective_price_npr;
  IF v_service.price_type = 'tiered' AND v_primary_therapist_id IS NOT NULL THEN
    SELECT public.service_price_for_therapist(p_service_id, v_primary_therapist_id) INTO v_tier_price;
    IF v_tier_price IS NOT NULL THEN
      v_resolved_base_amount := v_tier_price;
    END IF;
  END IF;

  ----------------------------------------------------------------
  -- 6. Insert — triggers compute end_time/datetimes/final_amount/booking_number, and are
  --    the real enforcement point for everything checked above plus more (EXCLUDE
  --    constraints, branch online capacity). Errors mapped to the exact same codes
  --    createBooking's orgSlug branch already returns to callers.
  ----------------------------------------------------------------
  BEGIN
    INSERT INTO public.bookings (
      branch_id, room_id, service_id, therapist_id, customer_id,
      customer_name, customer_email, customer_phone, customer_gender, gender_preference,
      date, start_time, base_amount, discount_amount, special_requests,
      created_by, client_request_id, booking_source,
      service_name_snapshot, service_duration_snapshot, service_price_snapshot,
      service_category_snapshot, room_name_snapshot, therapist_name_snapshot
    ) VALUES (
      p_branch_id, v_available_room_id, p_service_id, v_primary_therapist_id, v_customer_id,
      p_customer_name, p_customer_email, v_phone, p_customer_gender, v_gender_pref,
      p_date, p_start_time, v_resolved_base_amount, 0, p_special_requests,
      NULL, p_idempotency_key, 'marketplace',
      v_service.name, v_service.duration_minutes, v_resolved_base_amount,
      v_service.category, v_available_room_name, v_therapist_name_snapshot
    )
    RETURNING * INTO v_booking;
  EXCEPTION
    WHEN exclusion_violation THEN -- 23P01, excl_room_overlap / excl_therapist_overlap
      RETURN jsonb_build_object('success', false, 'error_code', 'THERAPIST_CONFLICT',
        'message', 'One or more selected therapists are already booked during this time slot.');
    WHEN SQLSTATE 'P0003' THEN -- check_room_capacity() / check_booking_therapist_room_capacity()
      RETURN jsonb_build_object('success', false, 'error_code', 'ROOMS_FULL',
        'message', 'Scheduling conflict. Please try a different time or room.');
    WHEN SQLSTATE 'P0005' THEN -- check_branch_online_capacity(), or the migration-390 closed-date trigger
      IF SQLERRM LIKE 'BRANCH_CLOSED_ONLINE:%' THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'CLOSED_DATE',
          'message', 'This location is closed on that date. Please choose another day.');
      END IF;
      RETURN jsonb_build_object('success', false, 'error_code', 'BRANCH_ONLINE_CAPACITY',
        'message', 'This time is fully booked — no therapists available. Please choose another time.');
    WHEN SQLSTATE 'P0007' THEN -- check_branch_advance_booking_window() (migration-303)
      RETURN jsonb_build_object('success', false, 'error_code', 'BRANCH_ADVANCE_BOOKING_WINDOW',
        'message', 'Bookings are not open that far in advance for this location. Please choose an earlier date.');
    WHEN SQLSTATE 'PT409' OR SQLSTATE 'PT403' THEN -- availability guard raised at insert (same 'CODE: message' form)
      RETURN jsonb_build_object('success', false,
        'error_code', split_part(SQLERRM, ':', 1),
        'message', btrim(substr(SQLERRM, position(':' IN SQLERRM) + 1)));
    WHEN SQLSTATE 'P0006' THEN -- check_therapist_booking_guards(), CODE: prefix in message
      IF SQLERRM LIKE 'THERAPIST_NOT_ELIGIBLE:%' THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'THERAPIST_NOT_ELIGIBLE',
          'message', split_part(SQLERRM, 'THERAPIST_NOT_ELIGIBLE:', 2));
      ELSIF SQLERRM LIKE 'THERAPIST_ABSENT:%' THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'THERAPIST_ABSENT',
          'message', split_part(SQLERRM, 'THERAPIST_ABSENT:', 2));
      ELSIF SQLERRM LIKE 'THERAPIST_CHECKED_OUT:%' THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'THERAPIST_CHECKED_OUT',
          'message', split_part(SQLERRM, 'THERAPIST_CHECKED_OUT:', 2));
      ELSE
        RAISE;
      END IF;
    WHEN OTHERS THEN
      IF SQLERRM LIKE 'LOCATION_INACTIVE:%' THEN -- migration-385
        RETURN jsonb_build_object('success', false, 'error_code', 'LOCATION_INACTIVE',
          'message', 'This location is not taking new appointments.');
      END IF;
      IF SQLERRM LIKE '%BOOKING_CROSSES_MIDNIGHT%' THEN -- compute_booking_datetimes(), no ERRCODE set
        RETURN jsonb_build_object('success', false, 'error_code', 'BOOKING_CROSSES_MIDNIGHT',
          'message', COALESCE(split_part(SQLERRM, 'BOOKING_CROSSES_MIDNIGHT:', 2), 'This time would extend past midnight — please choose an earlier start time.'));
      END IF;
      RAISE;
  END;

  ----------------------------------------------------------------
  -- 7. booking_therapists junction — upsert, not insert: sync_booking_therapists_from_booking
  --    (migration-252) already inserted the primary therapist's row with room_id NULL off
  --    the AFTER INSERT trigger. Must stay non-blocking, same as createBooking.
  ----------------------------------------------------------------
  IF array_length(v_all_therapist_ids, 1) > 0 THEN
    BEGIN
      v_idx := 0;
      FOREACH v_tid IN ARRAY v_all_therapist_ids LOOP
        v_junction_room := NULL;
        IF v_idx > 0 AND p_therapist_room_overrides IS NOT NULL
           AND p_therapist_room_overrides ? v_tid::text THEN
          v_junction_room := (p_therapist_room_overrides ->> v_tid::text)::uuid;
        END IF;

        INSERT INTO public.booking_therapists (booking_id, therapist_id, start_time, end_time, room_id)
        VALUES (v_booking.id, v_tid, v_booking.start_time, v_booking.end_time, v_junction_room)
        ON CONFLICT (booking_id, therapist_id) DO UPDATE
          SET start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time, room_id = EXCLUDED.room_id;

        v_idx := v_idx + 1;
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      NULL; -- non-blocking: the booking row itself already committed
    END;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'booking', jsonb_build_object(
      'id', v_booking.id,
      'booking_number', v_booking.booking_number,
      'status', v_booking.status,
      'date', v_booking.date,
      'start_time', v_booking.start_time,
      'end_time', v_booking.end_time,
      'service_name_snapshot', v_booking.service_name_snapshot,
      'room_name_snapshot', v_booking.room_name_snapshot,
      'therapist_name_snapshot', v_booking.therapist_name_snapshot,
      'final_amount', v_booking.final_amount
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.marketplace_reschedule_booking(p_org_slug text, p_booking_number text, p_email text, p_idempotency_key uuid, p_new_date date, p_new_start time without time zone, p_professional uuid, p_expected_price numeric, p_expected_starts text[], p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_org      uuid;
  v_cfg      jsonb;
  v_email    text := lower(btrim(COALESCE(p_email, '')));
  v_id       uuid;
  v_visit    uuid;
  v_visit2   uuid;
  v_branch   uuid;
  v_ids      uuid[];
  v_owned    boolean;
  v_other    boolean;
  v_key      uuid;
  v_req      record;
  v_check    jsonb;
  v_mode     text;
  v_reason   text;
  v_clock    timestamptz;
  v_today    date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
  v_adv      int;
  v_first    timestamptz;
  v_delta    interval;
  v_new_dt   timestamptz;
  v_rows     record;
  v_lock     record;
  v_chk      jsonb;
  v_any_day  record;
  v_nd       date;
  v_nt       time;
  v_open     time;
  v_close    time;
  v_wh       record;
  v_who      uuid;
  v_who_row  record;
  v_old_tot  numeric := 0;
  v_new_tot  numeric := 0;
  v_written  numeric;
  v_base     numeric;
  v_res      jsonb;
  v_new_ids  uuid[] := '{}';
  v_out      jsonb;
  v_cur      text[];
  v_body     text;
  v_moves    int;
  v_missing  jsonb := jsonb_build_object('success', false, 'error_code', 'BOOKING_NOT_FOUND', 'message', 'We could not find this booking.');   -- unknown, not theirs, desk-made, other studio, cancelled, two owners
BEGIN
  -- 1. input
  IF p_idempotency_key IS NULL THEN RETURN public._reschedule_refusal('BAD_INPUT', 'Something is missing from this request.', jsonb_build_object('field', 'idempotency_key')); END IF;
  IF v_email = '' THEN RETURN public._reschedule_refusal('BAD_INPUT', 'Something is missing from this request.', jsonb_build_object('field', 'email')); END IF;
  IF COALESCE(btrim(p_booking_number), '') = '' THEN RETURN public._reschedule_refusal('BAD_INPUT', 'Something is missing from this request.', jsonb_build_object('field', 'booking_number')); END IF;
  IF p_new_date IS NULL OR NOT isfinite(p_new_date) THEN RETURN public._reschedule_refusal('BAD_INPUT', 'Choose a real date.', jsonb_build_object('field', 'new_date')); END IF;
  IF p_new_start IS NULL THEN RETURN public._reschedule_refusal('BAD_INPUT', 'Choose a start time.', jsonb_build_object('field', 'new_start')); END IF;
  IF p_expected_price IS NULL OR p_expected_price < 0 THEN RETURN public._reschedule_refusal('BAD_INPUT', 'The price you were shown is missing.', jsonb_build_object('field', 'expected_price')); END IF;

  -- 2. the studio
  SELECT o.id, public._customer_reschedule_settings(o.settings) INTO v_org, v_cfg
  FROM public.organizations o WHERE o.slug = p_org_slug AND o.is_active = true AND o.marketplace_booking_enabled = true;
  IF v_org IS NULL THEN RETURN public._reschedule_refusal('ORG_NOT_ENABLED', 'This business is not available.', '{}'); END IF;

  -- 3. the booking the number stands for NOW (staff, or an earlier move of the customer's own, may have moved it since the customer got this number)
  SELECT b.id INTO v_id
  FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id AND br.org_id = v_org
  WHERE b.booking_number = btrim(p_booking_number);
  IF v_id IS NULL THEN RETURN v_missing; END IF;
  WITH RECURSIVE chain (id, depth) AS (
    SELECT v_id, 0
    UNION ALL
    SELECT n.id, c.depth + 1 FROM chain c JOIN public.bookings b ON b.id = c.id JOIN public.bookings n ON n.id = b.moved_to_id WHERE c.depth < 1000)
  SELECT b.id, b.visit_id, b.branch_id INTO v_id, v_visit, v_branch
  FROM chain c JOIN public.bookings b ON b.id = c.id ORDER BY c.depth DESC LIMIT 1;

  -- 4. LOCKS. First the visit's rows, by id (a staff edit and a second move queue here); then the day keys (below), the trigger's own order.
  SELECT array_agg(x.id) INTO v_ids FROM (
    SELECT b.id FROM public.bookings b WHERE b.id = v_id OR b.visit_id = v_visit ORDER BY b.id FOR UPDATE) x;
  IF v_ids IS NULL THEN RETURN v_missing; END IF;
  SELECT b.visit_id INTO v_visit2 FROM public.bookings b WHERE b.id = v_id;
  IF v_visit2 IS DISTINCT FROM v_visit THEN
    RAISE EXCEPTION 'marketplace_reschedule_booking: the visit changed while waiting' USING ERRCODE = '40001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bookings b JOIN public.bookings n ON n.id = b.moved_to_id WHERE b.id = ANY (v_ids) AND n.id <> ALL (v_ids)) THEN
    RAISE EXCEPTION 'marketplace_reschedule_booking: a booking was moved while waiting' USING ERRCODE = '40001';
  END IF;

  -- 5. whose it is: rows with no owner (staff added them) go with the visit; a second owner makes it nobody's
  SELECT COALESCE(bool_or(b.marketplace_owner_email = v_email), false), COALESCE(bool_or(b.marketplace_owner_email <> v_email), false)
  INTO v_owned, v_other FROM public.bookings b WHERE b.id = ANY (v_ids);
  IF NOT v_owned OR v_other THEN RETURN v_missing; END IF;
  v_key := COALESCE(v_visit, v_id);   -- the move cap's key (524): a booking with no visit_id is keyed by its own id; the impl keeps it on every new row

  -- 6. where the open rows go: ONE shift for the whole visit (430: the first open row lands on the chosen time, the others keep their distance)
  SELECT min(b.start_datetime) INTO v_first FROM public.bookings b WHERE b.id = ANY (v_ids) AND b.status IN ('Pending', 'Confirmed');
  v_new_dt := (p_new_date + p_new_start) AT TIME ZONE 'Asia/Kathmandu';
  v_delta := CASE WHEN v_first IS NULL THEN interval '0' ELSE v_new_dt - v_first END;

  -- 7. the day locks: the old day of every open row and the new day of every open row, once each, in the order _bookings_day_lock takes them (key text). Past days are not locked by the trigger either.
  FOR v_lock IN
    SELECT DISTINCT 'online:' || b.branch_id::text || ':' || d.d::text AS k
      FROM public.bookings b CROSS JOIN LATERAL (VALUES (b.date), (((b.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::date)) d(d)
     WHERE b.id = ANY (v_ids) AND b.status IN ('Pending', 'Confirmed') AND d.d >= v_today ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext(v_lock.k));
  END LOOP;

  -- 8. a retry gets the first answer, whatever the switch or the clock say now. Same visit = the request's visit key, or an overlap of the rows it moved.
  SELECT r.visit_key, r.old_booking_ids, r.new_booking_ids, r.response INTO v_req FROM public.marketplace_reschedule_requests r WHERE r.idempotency_key = p_idempotency_key;
  IF FOUND AND (v_req.visit_key = v_key OR (v_req.old_booking_ids || v_req.new_booking_ids) && v_ids) THEN
    RETURN v_req.response || jsonb_build_object('replayed', true);
  END IF;

  -- 9. the one rule (524), the clock read after the locks
  v_clock := COALESCE(p_now, clock_timestamp());
  v_check := public.marketplace_reschedule_check(v_id, v_email, v_clock);
  v_mode := v_check->>'mode';
  v_reason := CASE WHEN v_req.response IS NOT NULL THEN 'IDEMPOTENCY_KEY_CONFLICT' ELSE v_check->>'reason' END;
  IF v_reason IN ('NOT_MARKETPLACE', 'ALREADY_CANCELLED') THEN RETURN v_missing; END IF;
  v_reason := CASE v_reason WHEN 'SELF_SERVICE_OFF' THEN 'RESCHEDULE_OFF' ELSE v_reason END;

  v_cur := ARRAY(SELECT to_char(b.date + b.start_time, 'YYYY-MM-DD"T"HH24:MI') AS s FROM public.bookings b WHERE b.id = ANY (v_ids) AND b.status IN ('Pending', 'Confirmed') ORDER BY s);
  IF v_reason IS DISTINCT FROM 'IDEMPOTENCY_KEY_CONFLICT' AND p_expected_starts IS NOT NULL
     AND ARRAY(SELECT e FROM unnest(p_expected_starts) e ORDER BY e) IS DISTINCT FROM v_cur THEN
    RETURN public._reschedule_refusal('BOOKING_CHANGED', 'The studio changed this booking, so it was not moved.', jsonb_build_object('current_starts', to_jsonb(v_cur)));
  END IF;
  IF v_reason IS NOT NULL THEN
    RETURN public._reschedule_refusal(v_reason,
      CASE v_reason
        WHEN 'IDEMPOTENCY_KEY_CONFLICT' THEN 'This request key was already used for another booking.'
        WHEN 'RESCHEDULE_OFF' THEN 'This business does not take online reschedules. Please contact them to change this booking.'
        WHEN 'STARTED'        THEN 'This visit has already started. Please contact the business.'
        WHEN 'NOT_UPCOMING'   THEN 'This booking is no longer upcoming, so it cannot be moved online.'
        WHEN 'PAID'           THEN 'A payment has been taken for this booking. Please contact the business to change it.'
        WHEN 'LOCKED'         THEN 'This booking can no longer be changed online. Please contact the business.'
        WHEN 'TOO_LATE'       THEN 'It is too late to move this booking online. Please contact the business.'
        WHEN 'MOVE_LIMIT'     THEN 'This booking has already been moved twice. Please contact the business.'
        ELSE 'This booking cannot be moved online.' END,
      CASE v_reason WHEN 'TOO_LATE' THEN jsonb_build_object('deadline', v_check->'deadline') ELSE '{}'::jsonb END);
  END IF;
  IF p_professional IS NOT NULL AND v_mode = 'date_time_only' THEN
    RETURN public._reschedule_refusal('DATE_TIME_ONLY', 'This booking can change its date and time only, not the person.', '{}');
  END IF;

  -- 10. can the new time stand? (the triggers judge the rest at the write: a taken slot, a busy person, the Any capacity)
  --     The online-only triggers do not all fire for service_role (the closed-date one), so the rules the booking page enforces are repeated here, per row.
  SELECT br.advance_booking_days INTO v_adv FROM public.branches br WHERE br.id = v_branch;
  IF p_professional IS NOT NULL THEN
    SELECT t.id, t.is_active, t.show_online, t.branch_id, t.org_id INTO v_who_row FROM public.therapists t WHERE t.id = p_professional;
    IF NOT FOUND OR v_who_row.org_id IS DISTINCT FROM v_org OR NOT v_who_row.is_active OR NOT v_who_row.show_online
       OR (v_who_row.branch_id IS DISTINCT FROM v_branch AND public._therapist_open_window_branch(p_professional, v_new_dt) IS DISTINCT FROM v_branch) THEN
      RETURN public._reschedule_refusal('BAD_INPUT', 'That person is not available for online booking.', jsonb_build_object('field', 'professional'));
    END IF;
  END IF;
  FOR v_rows IN SELECT b.* FROM public.bookings b WHERE b.id = ANY (v_ids) AND b.status IN ('Pending', 'Confirmed') ORDER BY b.start_datetime, b.id LOOP
    v_nd := ((v_rows.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::date;
    v_nt := ((v_rows.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::time;
    IF v_rows.start_datetime + v_delta < v_clock OR v_nd < v_today OR EXISTS (SELECT 1 FROM public._closed_online_dates(v_branch, v_nd, v_nd)) THEN
      RETURN public._reschedule_refusal('TIME_GONE', 'That time is no longer available. Please choose another.', '{}');
    END IF;
    IF v_nd > v_today + COALESCE(v_adv, 30) THEN
      RETURN public._reschedule_refusal('TOO_FAR_AHEAD', 'That date is further ahead than this business takes bookings. Please choose an earlier day.', '{}');
    END IF;
    SELECT * INTO v_wh FROM public.branch_working_hours WHERE branch_id = v_branch AND day_of_week = (extract(isodow FROM v_nd)::int - 1)::smallint;
    IF FOUND THEN
      IF v_wh.is_day_off OR v_wh.start_time IS NULL OR v_wh.end_time IS NULL THEN
        RETURN public._reschedule_refusal('TIME_GONE', 'That time is no longer available. Please choose another.', '{}');
      END IF;
      v_open := v_wh.start_time; v_close := v_wh.end_time;
    ELSE
      SELECT br.open_time, br.close_time INTO v_open, v_close FROM public.branches br WHERE br.id = v_branch;
    END IF;
    IF v_open IS NULL OR v_close IS NULL OR v_nt < v_open OR v_nt >= v_close OR (v_nt - '00:00'::time) + (v_rows.end_time - v_rows.start_time) > (v_close - '00:00'::time) THEN
      RETURN public._reschedule_refusal('TIME_GONE', 'That time is no longer available. Please choose another.', '{}');
    END IF;

    -- ZNLY-833: a block over the new time: the whole location, or any room this row keeps (its own, a second person's, a combo line's).
    -- shortcut: a second person's or a combo line's room is judged over the whole row's time, not its own slice; narrow it if a studio is refused for that.
    IF EXISTS (SELECT 1 FROM public._online_blocks(v_branch, v_nd, v_nt, (extract(epoch FROM (v_rows.end_time - v_rows.start_time)) / 60)::int) k
               WHERE k.room_id IS NULL OR k.room_id = v_rows.room_id
                  OR EXISTS (SELECT 1 FROM public.booking_therapists bt WHERE bt.booking_id = v_rows.id AND bt.room_id = k.room_id)
                  OR EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = v_rows.id AND ci.room_id = k.room_id)) THEN
      RETURN public._reschedule_refusal('TIME_GONE', 'That time is no longer available. Please choose another.', '{}');
    END IF;

    -- the price: what the move will write (the impl's own rule), on the FINAL amount (base minus the discount, never below zero)
    v_who := CASE WHEN v_mode = 'date_time_only' THEN v_rows.therapist_id ELSE p_professional END;
    -- a combo booking is written as the sum of its line shares (the impl's own last step); anything else by the shared rule
    v_base := CASE WHEN EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = v_rows.id)
                   THEN (SELECT sum(ci.base_share_amount) FROM public.booking_combo_items ci WHERE ci.booking_id = v_rows.id)
                   ELSE public._reschedule_base_amount(v_rows.id, v_rows.service_id, v_rows.base_amount, v_who) END;
    v_old_tot := v_old_tot + v_rows.final_amount;
    v_new_tot := v_new_tot + (v_base - LEAST(v_rows.discount_amount, v_base));
  END LOOP;
  -- the Any rule (514), the same search the free-time reader and a NEW online booking use: an unassigned row needs a free person at the new time, with the visit's own rows left out of the busy day.
  -- (trg_online_capacity_check, below at the write, is a second and different guard: the branch's own cap on unassigned online rows.)
  FOR v_any_day IN
    SELECT q.d, jsonb_agg(jsonb_build_object('row_index', q.rn - 1, 'sv', q.service_id, 'g', q.g, 'off', q.off, 'dur', q.dur, 't', q.who) ORDER BY q.rn) AS units,
           (extract(epoch FROM min(q.nt)) / 60)::int AS start_min, bool_or(q.who IS NULL) AS has_any
      FROM (SELECT ((x.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::date AS d, x.service_id,
                   CASE lower(btrim(COALESCE(x.gender_preference, ''))) WHEN 'male' THEN 'male' WHEN 'female' THEN 'female' END AS g,
                   ((x.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::time AS nt,
                   (extract(epoch FROM (x.start_datetime + v_delta) - min(x.start_datetime + v_delta) OVER (PARTITION BY ((x.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::date)) / 60)::int AS off,
                   (extract(epoch FROM (x.end_time - x.start_time)) / 60)::int AS dur,
                   CASE WHEN v_mode = 'date_time_only' THEN x.therapist_id ELSE p_professional END AS who,
                   row_number() OVER (PARTITION BY ((x.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::date ORDER BY x.start_datetime, x.id) AS rn
              FROM public.bookings x WHERE x.id = ANY (v_ids) AND x.status IN ('Pending', 'Confirmed')) q
     GROUP BY q.d
  LOOP
    IF v_any_day.has_any THEN
      v_chk := public._online_any_eval(p_org_slug, v_branch, v_any_day.d, v_any_day.units, ARRAY[v_any_day.start_min], true, public._online_busy_day(p_org_slug, v_branch, v_any_day.d, v_key));
      IF (v_chk->'i'->>0) IS NOT NULL THEN
        RETURN public._reschedule_refusal('TIME_GONE', 'That time is no longer available. Please choose another.', '{}');
      END IF;
    END IF;
  END LOOP;
  IF v_new_tot IS DISTINCT FROM p_expected_price THEN
    RETURN public._reschedule_refusal('PRICE_CHANGED', 'The price is different for this choice. Please check it and confirm.', jsonb_build_object('new_price', v_new_tot, 'old_price', v_old_tot));
  END IF;

  -- 11. the writes: all or nothing. A time somebody else took meanwhile is TIME_GONE; anything unexpected (and a serialization failure) is raised, not swallowed.
  BEGIN
    FOR v_rows IN SELECT b.* FROM public.bookings b WHERE b.id = ANY (v_ids) AND b.status IN ('Pending', 'Confirmed')
                  ORDER BY CASE WHEN v_delta > interval '0' THEN -extract(epoch FROM b.start_datetime) ELSE extract(epoch FROM b.start_datetime) END, b.id LOOP   -- later: last row first (430)
      v_res := public._reschedule_booking_impl(v_rows.id, ((v_rows.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::date, ((v_rows.start_datetime + v_delta) AT TIME ZONE 'Asia/Kathmandu')::time,
                 CASE WHEN v_mode = 'date_time_only' THEN v_rows.therapist_id ELSE p_professional END, v_rows.room_id, 'Rescheduled by customer on Zennly', NULL, NULL, true);
      v_new_ids := v_new_ids || (v_res->>'id')::uuid;
    END LOOP;
    SELECT sum(b.final_amount) INTO v_written FROM public.bookings b WHERE b.id = ANY (v_new_ids);
    IF v_written IS DISTINCT FROM v_new_tot THEN   -- the tier trigger or a combo share priced it differently from what we promised
      RAISE EXCEPTION 'marketplace_reschedule_booking: written price % is not the promised %', v_written, v_new_tot USING ERRCODE = 'P0993';
    END IF;
  EXCEPTION
    WHEN SQLSTATE 'P0993' THEN
      RETURN public._reschedule_refusal('PRICE_CHANGED', 'The price is different for this choice. Please check it and confirm.', jsonb_build_object('new_price', v_written, 'old_price', v_old_tot));
    WHEN SQLSTATE '23P01' OR SQLSTATE 'P0003' OR SQLSTATE 'P0005' OR SQLSTATE 'PT409' OR SQLSTATE 'P0706' THEN
      RETURN public._reschedule_refusal('TIME_GONE', 'That time is no longer available. Please choose another.', '{}');
    WHEN SQLSTATE 'P0006' THEN
      IF SQLERRM LIKE 'THERAPIST_NOT_ELIGIBLE%' OR SQLERRM LIKE 'THERAPIST_NOT_FOUND%' THEN
        RETURN public._reschedule_refusal('BAD_INPUT', 'That person is not available for this service.', jsonb_build_object('field', 'professional'));
      END IF;
      RETURN public._reschedule_refusal('TIME_GONE', 'That time is no longer available. Please choose another.', '{}');
    WHEN SQLSTATE 'P0007' THEN
      RETURN public._reschedule_refusal('TOO_FAR_AHEAD', 'That date is further ahead than this business takes bookings. Please choose an earlier day.', '{}');
  END;

  -- 12. the answer (what the marketplace's email needs), the key's record, ONE inbox item
  SELECT count(*) + 1 INTO v_moves FROM public.marketplace_reschedule_requests r WHERE r.visit_key = v_key;
  WITH n AS (SELECT b.*, row_number() OVER (ORDER BY b.start_datetime, b.id) AS rn FROM public.bookings b WHERE b.id = ANY (v_new_ids)),
       steps AS (
         -- a combo booking = one step per line; 2+ people on one service (a couple) = one step per person with their own slice; everything else = one step per row
         SELECT n.rn, 0 AS so, s.name AS svc, n.start_datetime AS st, t.name AS who FROM n
           JOIN public.services s ON s.id = n.service_id LEFT JOIN public.therapists t ON t.id = n.therapist_id
          WHERE NOT EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = n.id)
            AND (SELECT count(*) FROM public.booking_therapists bt WHERE bt.booking_id = n.id) <= 1
         UNION ALL
         SELECT n.rn, 0, s.name, ((n.date + COALESCE(bt.start_time, n.start_time)) AT TIME ZONE 'Asia/Kathmandu'), t.name FROM n
           JOIN public.services s ON s.id = n.service_id JOIN public.booking_therapists bt ON bt.booking_id = n.id JOIN public.therapists t ON t.id = bt.therapist_id
          WHERE NOT EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = n.id)
            AND (SELECT count(*) FROM public.booking_therapists bt2 WHERE bt2.booking_id = n.id) > 1
         UNION ALL
         SELECT n.rn, ci.display_order, s.name, ci.start_datetime, t.name FROM n
           JOIN public.booking_combo_items ci ON ci.booking_id = n.id JOIN public.services s ON s.id = ci.service_id LEFT JOIN public.therapists t ON t.id = ci.therapist_id)
  SELECT jsonb_build_object(
           'success', true,
           'booking_number', (SELECT n.booking_number FROM n ORDER BY n.rn LIMIT 1),
           'previous_booking_number', btrim(p_booking_number),
           'visit_id', COALESCE((SELECT n.visit_id FROM n ORDER BY n.rn LIMIT 1), (SELECT n.id FROM n ORDER BY n.rn LIMIT 1)),
           'start', to_char((SELECT min(n.start_datetime) FROM n) AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM-DD"T"HH24:MI:SS') || '+05:45',
           'end', to_char((SELECT max(n.end_datetime) FROM n) AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM-DD"T"HH24:MI:SS') || '+05:45',
           'professional', (SELECT jsonb_build_object('id', n.therapist_id, 'name', n.therapist_name_snapshot) FROM n ORDER BY n.rn LIMIT 1),
           'services', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', st.svc, 'start', to_char(st.st AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM-DD"T"HH24:MI:SS') || '+05:45', 'professional', st.who)
                                                  ORDER BY st.st, st.rn, st.so) FROM steps st), '[]'::jsonb),
           'price', jsonb_build_object('old', v_old_tot, 'new', v_written, 'changed', v_old_tot IS DISTINCT FROM v_written),
           'moves_left', GREATEST(0, 2 - v_moves),
           'replayed', false)
  INTO v_out FROM n LIMIT 1;

  INSERT INTO public.marketplace_reschedule_requests (idempotency_key, visit_key, old_booking_ids, new_booking_ids, response)
  VALUES (p_idempotency_key, (SELECT COALESCE(b.visit_id, b.id) FROM public.bookings b WHERE b.id = v_new_ids[1]), (SELECT array_agg(b.id) FROM public.bookings b WHERE b.moved_to_id = ANY (v_new_ids)), v_new_ids, v_out);

  BEGIN
    SELECT concat_ws(' · ',
             NULLIF((array_agg(b.customer_name ORDER BY b.start_datetime))[1], ''),
             NULLIF(string_agg(b.service_name_snapshot, ', ' ORDER BY b.start_datetime), ''),
             to_char(min(b.date + b.start_time), 'Dy FMDD Mon') || ', ' || lower(to_char(min(b.date + b.start_time), 'FMHH12:MIAM')))
    INTO v_body FROM public.bookings b WHERE b.id = ANY (v_new_ids);
    -- recipients = notify_new_online_booking (361), the same as the cancel's booking_cancelled_by_guest (519): change both together
    INSERT INTO public.notifications (user_id, type, title, body, booking_id)
    SELECT u.id, 'booking_rescheduled_by_guest', 'Customer rescheduled', v_body,
           (SELECT b.id FROM public.bookings b WHERE b.id = ANY (v_new_ids) ORDER BY b.start_datetime, b.id LIMIT 1)
      FROM public.users u
     WHERE u.org_id = v_org AND u.is_active
       AND (u.role = 'admin'
            OR (u.role IN ('manager', 'staff')
                AND ((u.role = 'manager' AND u.branch_id = v_branch)
                     OR (u.role = 'staff' AND public._user_effective_branch(u.id) = v_branch)
                     OR EXISTS (SELECT 1 FROM public.user_branches ub WHERE ub.user_id = u.id AND ub.branch_id = v_branch))));
  EXCEPTION WHEN OTHERS THEN
    -- never let a notification problem fail a customer's move
    RAISE WARNING 'marketplace_reschedule_booking: notification failed for booking %: %', v_id, SQLERRM;
  END;

  RETURN v_out;
END;
$function$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('541', 'online-blocks')
ON CONFLICT (version) DO NOTHING;
COMMIT;
