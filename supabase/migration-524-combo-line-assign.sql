-- Migration 524 (ZNLY-791): move ONE step of a combo booking to another staff member / start time / room, and start a combo whose unassigned steps need no staff.
--   1. assign_combo_line(p_item_id, p_changes, p_override_reason): SECURITY INVOKER (RLS keeps it inside the caller's org), plpgsql + force_custom_plan (G2).
--      p_changes keys (any subset; an absent key = unchanged): therapist_id (JSON null = unassign), start_time ('HH:MM'), room_id (JSON null = no room).
--      Same role / branch / status / lock / paid checks and error codes as reschedule_booking (522 body). The explicit org/branch checks are defence in depth: the bookings read policies
--      already hide other-branch rows from a non-admin, so "not at one of your branches" is normally unreachable (the caller gets COMBO_LINE_NOT_FOUND first).
--      The step's own triggers do the rest: end time (compute_combo_item_datetimes), staff conflict, availability / eligibility, room capacity, tier price (382).
--   2. enforce_therapist_for_active_bookings: the 449 body, except a booking is refused a start only for a step / service that really needs staff:
--        combo booking  -> THERAPIST_REQUIRED only if some step has no therapist AND its service requires one AND its room (else the booking's room) requires one;
--        other booking  -> THERAPIST_REQUIRED only if the booking has no therapist AND its service requires one AND its room requires one (was: room only).
-- shortcut: the booking row's start/end/duration are NOT re-derived when a step moves (the calendar draws from the steps; writing bookings.start_time would also fire the room
--   capacity trigger for the whole booking). Upgrade if a report needs a booking window that follows its steps.
-- Rollback: supabase/rollback/524-combo-line-assign.sql (drops the function, restores the 449 body, deletes the ledger row).
-- Applied: stage - / prod -.

BEGIN;

CREATE OR REPLACE FUNCTION public.assign_combo_line(p_item_id uuid, p_changes jsonb, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_role     user_role := get_user_role();
  v_org      uuid      := get_user_org_id();
  v_item     record;
  v_bid      uuid;
  v_b        record;
  v_branch_org uuid;
  v_override text := NULLIF(btrim(COALESCE(p_override_reason, '')), '');
  v_tid      uuid;
  v_room     uuid;
  v_start    time;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('staff', 'manager', 'admin') THEN
    RAISE EXCEPTION 'assign_combo_line: staff, manager, or admin role required';
  END IF;
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'object' OR (p_changes - 'therapist_id' - 'start_time' - 'room_id') <> '{}'::jsonb THEN
    RAISE EXCEPTION 'COMBO_LINE_BAD_CHANGES: p_changes must be an object with only therapist_id, start_time, room_id.' USING ERRCODE = 'P0001';
  END IF;

  -- Lock order = reschedule_booking's: the BOOKING row first, then the step (the other order can deadlock with a reschedule of the same booking).
  SELECT booking_id INTO v_bid FROM public.booking_combo_items WHERE id = p_item_id;   -- RLS: the caller's org only; no lock yet
  IF NOT FOUND THEN
    RAISE EXCEPTION 'COMBO_LINE_NOT_FOUND: step % not found.', p_item_id USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_b FROM public.bookings WHERE id = v_bid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'COMBO_LINE_NOT_FOUND: step % not found.', p_item_id USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_item FROM public.booking_combo_items WHERE id = p_item_id AND booking_id = v_bid FOR UPDATE;   -- re-check it still belongs to that booking
  IF NOT FOUND THEN
    RAISE EXCEPTION 'COMBO_LINE_NOT_FOUND: step % not found.', p_item_id USING ERRCODE = 'P0002';
  END IF;

  SELECT br.org_id INTO v_branch_org FROM public.branches br WHERE br.id = v_b.branch_id;
  IF v_branch_org IS DISTINCT FROM v_org THEN
    RAISE EXCEPTION 'assign_combo_line: booking does not belong to your organization';
  END IF;
  IF v_role <> 'admin' AND NOT (v_b.branch_id = ANY (get_user_branch_ids())) THEN
    RAISE EXCEPTION 'assign_combo_line: booking is not at one of your branches';
  END IF;
  IF v_b.status IN ('Completed', 'Cancelled', 'No Show') THEN
    RAISE EXCEPTION 'assign_combo_line: cannot move a step of a % booking', v_b.status USING ERRCODE = 'P0002';
  END IF;
  IF v_b.is_locked THEN
    RAISE EXCEPTION 'DAY_LOCKED: This day has been closed. No further modifications allowed.' USING ERRCODE = 'P0001';
  END IF;
  IF v_b.payment_status IN ('paid', 'partial') THEN
    RAISE EXCEPTION 'BOOKING_PAID: This booking is already paid — cancel and refund it explicitly, or collect the difference, before moving a step.' USING ERRCODE = 'P0006';
  END IF;

  v_tid   := CASE WHEN p_changes ? 'therapist_id' THEN NULLIF(p_changes ->> 'therapist_id', '')::uuid ELSE v_item.therapist_id END;
  v_room  := CASE WHEN p_changes ? 'room_id'      THEN NULLIF(p_changes ->> 'room_id', '')::uuid      ELSE v_item.room_id END;
  v_start := CASE WHEN p_changes ? 'start_time'   THEN (p_changes ->> 'start_time')::time             ELSE v_item.start_time END;
  IF v_start IS NULL THEN
    RAISE EXCEPTION 'COMBO_LINE_BAD_CHANGES: start_time cannot be empty.' USING ERRCODE = 'P0001';
  END IF;

  -- ONE UPDATE that always names therapist_id, room_id and start_time (the current value when unchanged): the step triggers fire by SET-list column, not by changed value
  -- (conflict check: UPDATE OF therapist_id; room capacity: UPDATE OF room_id), and a time-only SET would skip them. A same-value therapist_id also fires the tier reprice, which is idempotent.
  UPDATE public.booking_combo_items
     SET therapist_id = v_tid,
         room_id      = v_room,
         start_time   = v_start,
         availability_override_reason = COALESCE(v_override, availability_override_reason)
   WHERE id = p_item_id;

  IF v_override IS NOT NULL THEN
    UPDATE public.booking_combo_items SET availability_override_reason = NULL
     WHERE id = p_item_id AND availability_override_reason IS NOT NULL;
  END IF;

  RETURN jsonb_build_object('booking_id', v_item.booking_id, 'item_id', p_item_id);
END;
$function$;
REVOKE ALL ON FUNCTION public.assign_combo_line(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_combo_line(uuid, jsonb, text) TO authenticated;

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
VALUES ('524', 'combo-line-assign')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
COMMIT;
