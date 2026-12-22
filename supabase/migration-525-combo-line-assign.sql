-- Migration 525 (ZNLY-791): move ONE step of a combo booking to another staff member / start time / room, and start a combo whose unassigned steps need no staff.
--   1. assign_combo_line(p_item_id, p_changes, p_override_reason): SECURITY DEFINER (a staff login with customer details / prices hidden cannot read bookings, migration 393) with explicit access
--      checks (_booking_staff_edit_access, the helper assign_booking_staff uses), plpgsql + force_custom_plan (G2). get_combo_steps(p_booking_id) is its read twin for the booking panel.
--      p_changes keys (any subset; an absent key = unchanged): therapist_id (JSON null = unassign), start_time ('HH:MM'), room_id (JSON null = no room).
--      Same status / lock checks and error codes as reschedule_booking (522 body), but a paid or part-paid booking MAY be staffed ("book first, assign staff later" for a combo with a deposit):
--      the price lock follows payments ROWS (_booking_price_locked, 382), so once a deposit exists a person change cannot move the amounts or base_share_amount (the only paid booking with
--      no rows is a zero-final one, which re-derives from the new person's tier; nothing was paid). A person must be an active member of the caller's org (INVALID_STAFF / THERAPIST_INACTIVE),
--      a room an active room of the booking's branch (INVALID_ROOM / ROOM_INACTIVE), checked only for a key this call sends; an In-Progress booking keeps a person on every step that needs one (COMBO_LINE_STAFF_REQUIRED);
--      a bad p_changes value is COMBO_LINE_BAD_CHANGES; the stored end time is kept unless the start changes.
--      The step's own triggers do the rest: end time (compute_combo_item_datetimes), staff conflict, availability / eligibility, room capacity, tier price (382).
--   2. enforce_therapist_for_active_bookings: the 449 body, except a booking is refused a start only for a step / service that really needs staff:
--        combo booking  -> THERAPIST_REQUIRED only if some step has no therapist AND its service requires one AND its room (else the booking's room) requires one;
--        other booking  -> THERAPIST_REQUIRED only if the booking has no therapist AND its service requires one AND its room requires one (was: room only).
-- shortcut: the booking row's start/end/duration are NOT re-derived when a step moves (the calendar draws from the steps; writing bookings.start_time would also fire the room
--   capacity trigger for the whole booking). Upgrade if a report needs a booking window that follows its steps.
-- Rollback: supabase/rollback/525-combo-line-assign.sql (drops both functions, restores the 449 body, deletes the ledger row).
-- Applied: stage - / prod -. (Numbered 525: 524 is claimed by open PR #648, ZNLY-792.)

BEGIN;

CREATE OR REPLACE FUNCTION public.assign_combo_line(p_item_id uuid, p_changes jsonb, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_role     user_role := get_user_role();
  v_item     record;
  v_bid      uuid;
  v_b        record;
  v_me       record;
  v_rm       record;
  v_override text := NULLIF(btrim(COALESCE(p_override_reason, '')), '');
  v_tid      uuid;
  v_room     uuid;
  v_start    time;
  v_svc_needs  boolean;
  v_room_needs boolean;
  v_val      jsonb;
  v_key      text;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('staff', 'manager', 'admin') THEN
    RAISE EXCEPTION 'assign_combo_line: staff, manager, or admin role required';
  END IF;

  -- p_changes: an object with only therapist_id / room_id (a uuid string, or JSON null to clear) and start_time ('HH:MM' or 'HH:MM:SS'). Anything else is refused, never coerced
  -- ('' or a malformed value used to clear the person or raise a raw cast error).
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'object' OR (p_changes - 'therapist_id' - 'start_time' - 'room_id') <> '{}'::jsonb THEN
    RAISE EXCEPTION 'COMBO_LINE_BAD_CHANGES: p_changes must be an object with only therapist_id, start_time, room_id.' USING ERRCODE = 'P0001';
  END IF;
  FOREACH v_key IN ARRAY ARRAY['therapist_id', 'room_id'] LOOP
    v_val := p_changes -> v_key;
    IF p_changes ? v_key AND NOT (jsonb_typeof(v_val) = 'null'
         OR (jsonb_typeof(v_val) = 'string' AND (p_changes ->> v_key) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')) THEN
      RAISE EXCEPTION 'COMBO_LINE_BAD_CHANGES: % must be an id, or null to clear it.', v_key USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
  IF p_changes ? 'start_time' AND NOT (jsonb_typeof(p_changes -> 'start_time') = 'string'
       AND (p_changes ->> 'start_time') ~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$') THEN
    RAISE EXCEPTION 'COMBO_LINE_BAD_CHANGES: start_time must be HH:MM.' USING ERRCODE = 'P0001';
  END IF;

  -- Lock order = reschedule_booking's: the BOOKING row first, then the step (the other order can deadlock with a reschedule of the same booking).
  SELECT booking_id INTO v_bid FROM public.booking_combo_items WHERE id = p_item_id;   -- definer read: no lock yet; access is decided on the BOOKING just below
  IF NOT FOUND THEN
    RAISE EXCEPTION 'COMBO_LINE_NOT_FOUND: step % not found.', p_item_id USING ERRCODE = 'P0002';
  END IF;
  -- Caller access, locking the booking row: the same helper assign_booking_staff / edit_checkout_line use (active staff / manager / admin, same org, one of the caller's branches
  -- (an admin: any), and an own-only login only for its own bookings). A refusal is reported as "not found" so another org's step ids are not confirmed.
  BEGIN
    SELECT * INTO v_me FROM public._booking_staff_edit_access(v_bid);
  EXCEPTION WHEN insufficient_privilege OR no_data_found THEN
    RAISE EXCEPTION 'COMBO_LINE_NOT_FOUND: step % not found.', p_item_id USING ERRCODE = 'P0002';
  END;
  SELECT * INTO v_b FROM public.bookings WHERE id = v_bid;
  SELECT * INTO v_item FROM public.booking_combo_items WHERE id = p_item_id AND booking_id = v_bid FOR UPDATE;   -- re-check it still belongs to that booking
  IF NOT FOUND THEN
    RAISE EXCEPTION 'COMBO_LINE_NOT_FOUND: step % not found.', p_item_id USING ERRCODE = 'P0002';
  END IF;

  IF v_b.status IN ('Completed', 'Cancelled', 'No Show') THEN
    RAISE EXCEPTION 'assign_combo_line: cannot move a step of a % booking', v_b.status USING ERRCODE = 'P0002';
  END IF;
  IF v_b.is_locked THEN
    RAISE EXCEPTION 'DAY_LOCKED: This day has been closed. No further modifications allowed.' USING ERRCODE = 'P0001';
  END IF;

  v_tid   := CASE WHEN p_changes ? 'therapist_id' THEN (p_changes ->> 'therapist_id')::uuid ELSE v_item.therapist_id END;
  v_room  := CASE WHEN p_changes ? 'room_id'      THEN (p_changes ->> 'room_id')::uuid      ELSE v_item.room_id END;
  v_start := CASE WHEN p_changes ? 'start_time'   THEN (p_changes ->> 'start_time')::time   ELSE v_item.start_time END;
  IF v_start IS NULL THEN
    RAISE EXCEPTION 'COMBO_LINE_BAD_CHANGES: start_time cannot be empty.' USING ERRCODE = 'P0001';
  END IF;

  -- The person / room must belong to the caller's org / the booking's branch (the step triggers do not check this). Only a key this call SENDS is checked (JSON null = clear: nothing to check);
  -- shortcut: a key left out is not re-validated, so a time-only move of a legacy step still works; upgrade if stale ids on old steps must be refused too.
  IF p_changes ? 'therapist_id' AND v_tid IS NOT NULL THEN
    PERFORM public._assert_staff_pickable(ARRAY[v_tid], v_me.org_id);
  END IF;
  IF p_changes ? 'room_id' AND v_room IS NOT NULL THEN
    SELECT rm.name, rm.is_active INTO v_rm FROM public.rooms rm WHERE rm.id = v_room AND rm.branch_id = v_b.branch_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_ROOM: Selected room is not available in this branch.' USING ERRCODE = '22023';
    END IF;
    IF NOT v_rm.is_active THEN
      RAISE EXCEPTION 'ROOM_INACTIVE: % is not active.', v_rm.name USING ERRCODE = '22023';
    END IF;
  END IF;

  -- A booking that has started must keep a person on every step that needs one (the start rule below only watches the booking row, so it would not see this update).
  -- Refused only when THIS call touches the person or the room: a time-only move of an already open step is not what leaves it without someone.
  IF v_b.status = 'In-Progress' AND v_tid IS NULL AND (p_changes ? 'therapist_id' OR p_changes ? 'room_id') THEN
    SELECT COALESCE(s.requires_therapist, true) INTO v_svc_needs FROM public.services s WHERE s.id = v_item.service_id;
    SELECT COALESCE(r.requires_therapist, true) INTO v_room_needs FROM (SELECT 1) x LEFT JOIN public.rooms r ON r.id = COALESCE(v_room, v_b.room_id);
    IF COALESCE(v_svc_needs, true) AND COALESCE(v_room_needs, true) THEN
      RAISE EXCEPTION 'COMBO_LINE_STAFF_REQUIRED: This booking has started, so every step that needs someone must keep a team member. Pick one for this step.' USING ERRCODE = 'P0003';
    END IF;
  END IF;

  -- ONE UPDATE that always names therapist_id and room_id (the current value when unchanged): the conflict / availability / capacity triggers fire by SET-list column, not by changed
  -- value, so a room-only or time-only change would skip them otherwise. A same-value therapist_id also fires the tier reprice, which is idempotent.
  -- start_time is named ONLY when it changes: naming it makes compute_combo_item_datetimes re-derive the end from the service's CURRENT length, which would silently
  -- re-stretch a step whose service was edited after the booking (and could then clash with the next step). With the start unchanged the stored end is kept.
  IF v_start IS DISTINCT FROM v_item.start_time THEN
    UPDATE public.booking_combo_items
       SET therapist_id = v_tid,
           room_id      = v_room,
           start_time   = v_start,
           availability_override_reason = COALESCE(v_override, availability_override_reason)
     WHERE id = p_item_id;
  ELSE
    UPDATE public.booking_combo_items
       SET therapist_id = v_tid,
           room_id      = v_room,
           availability_override_reason = COALESCE(v_override, availability_override_reason)
     WHERE id = p_item_id;
  END IF;

  IF v_override IS NOT NULL THEN
    UPDATE public.booking_combo_items SET availability_override_reason = NULL
     WHERE id = p_item_id AND availability_override_reason IS NOT NULL;
  END IF;

  RETURN jsonb_build_object('booking_id', v_item.booking_id, 'item_id', p_item_id);
END;
$function$;
REVOKE ALL ON FUNCTION public.assign_combo_line(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_combo_line(uuid, jsonb, text) TO authenticated;

-- 1b. get_combo_steps(p_booking_id): the steps of ONE booking for the booking panel. SECURITY DEFINER because a staff login with "view customer details" or "view prices" OFF cannot read
--     bookings (or therefore booking_combo_items) directly (migration 393). Access = the bookings the caller may open: active staff / manager / admin / admin_viewer of the booking's org,
--     at one of their branches (admin / admin_viewer: any), and an own-only login only for its own bookings. Anyone else gets an empty list (never an error that confirms the id).
--     Returns ONLY: step id, order, service id/name/length/needs-staff, room id/needs-staff, person id/name, start, end. No customer fields, no prices, no notes.
CREATE OR REPLACE FUNCTION public.get_combo_steps(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_me   record;
  v_b    record;
BEGIN
  SELECT u.role::text AS role, u.org_id, u.is_active INTO v_me FROM public.users u WHERE u.id = v_uid;
  IF v_uid IS NULL OR v_me.role IS NULL OR v_me.role NOT IN ('staff', 'manager', 'admin', 'admin_viewer') OR NOT COALESCE(v_me.is_active, false) THEN
    RETURN '[]'::jsonb;
  END IF;
  SELECT b.branch_id, br.org_id INTO v_b FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id WHERE b.id = p_booking_id;
  IF NOT FOUND
     OR v_b.org_id IS DISTINCT FROM v_me.org_id
     OR (v_b.branch_id = ANY (public.get_user_branch_ids()) OR v_b.branch_id = public.get_user_branch_id() OR v_me.role IN ('admin', 'admin_viewer')) IS NOT TRUE
     OR (public.is_own_bookings_only() AND NOT EXISTS (SELECT 1 FROM private.own_bookings_v o WHERE o.id = p_booking_id)) THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'id', ci.id, 'service_id', ci.service_id, 'therapist_id', ci.therapist_id, 'room_id', ci.room_id,
             'start_time', ci.start_time, 'end_time', ci.end_time, 'display_order', ci.display_order,
             'service', jsonb_build_object('name', s.name, 'duration_minutes', s.duration_minutes, 'requires_therapist', s.requires_therapist),
             'room', CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('id', r.id, 'requires_therapist', r.requires_therapist) END,
             'therapist', CASE WHEN t.id IS NULL THEN NULL ELSE jsonb_build_object('id', t.id, 'name', t.name) END)
           ORDER BY ci.display_order, ci.id)
      FROM public.booking_combo_items ci
      JOIN public.services s ON s.id = ci.service_id
      LEFT JOIN public.rooms r ON r.id = ci.room_id
      LEFT JOIN public.therapists t ON t.id = ci.therapist_id
     WHERE ci.booking_id = p_booking_id), '[]'::jsonb);
END;
$function$;
REVOKE ALL ON FUNCTION public.get_combo_steps(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_combo_steps(uuid) TO authenticated;

-- 2. the start rule (449 body + the combo / service-aware condition; the app.copy_sync early return is kept)
CREATE OR REPLACE FUNCTION public.enforce_therapist_for_active_bookings()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_needs boolean;
BEGIN
  IF current_setting('app.copy_sync', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF NEW.status IN ('In-Progress', 'Completed') THEN
    IF EXISTS (SELECT 1 FROM booking_combo_items ci WHERE ci.booking_id = NEW.id) THEN
      SELECT EXISTS (
        SELECT 1 FROM booking_combo_items ci
          JOIN services s ON s.id = ci.service_id
          LEFT JOIN rooms r ON r.id = COALESCE(ci.room_id, NEW.room_id)
         WHERE ci.booking_id = NEW.id AND ci.therapist_id IS NULL
           AND s.requires_therapist AND COALESCE(r.requires_therapist, true)
      ) INTO v_needs;
    ELSE
      v_needs := NEW.therapist_id IS NULL
                 AND COALESCE((SELECT s.requires_therapist FROM services s WHERE s.id = NEW.service_id), true)
                 AND COALESCE((SELECT r.requires_therapist FROM rooms r WHERE r.id = NEW.room_id), true);
    END IF;
    IF v_needs THEN
      RAISE EXCEPTION
        'THERAPIST_REQUIRED: Bookings with status "%" must have a therapist assigned.',
        NEW.status
        USING ERRCODE = 'P0003';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('525', 'combo-line-assign')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
COMMIT;
