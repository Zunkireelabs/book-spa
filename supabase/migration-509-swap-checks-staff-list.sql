-- Migration 509 (ZNLY-704, CodeRabbit #601/#604): assign_booking_staff compared the client's p_expected only on the booking's own columns, never on its staff
-- list, so a stale drag-swap saved on top of a colleague's add / remove and silently undid it. If p_expected has 'staff_ids' (a JSON array of uuids: the
-- people the client saw), it is compared AS A SET (order and repeats do not matter) with the people now on the booking (main person + booking_therapists),
-- under the row lock already taken; a difference raises the same BOOKING_CHANGED and nothing is written. No 'staff_ids' = exactly 507. Same signature, same grants.
BEGIN;


CREATE OR REPLACE FUNCTION public.assign_booking_staff(
  p_booking_id uuid, p_therapist_ids uuid[] DEFAULT '{}', p_set_room boolean DEFAULT false, p_room_id uuid DEFAULT NULL,
  p_room_overrides jsonb DEFAULT NULL, p_set_companion_name boolean DEFAULT false, p_companion_name text DEFAULT NULL,
  p_set_companion_phone boolean DEFAULT false, p_companion_phone text DEFAULT NULL, p_override_reason text DEFAULT NULL,
  p_expected jsonb DEFAULT NULL, p_new_date date DEFAULT NULL, p_new_start time DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET plan_cache_mode TO 'force_custom_plan'
AS $fn$
DECLARE
  v_me        record;
  v_b         record;
  v_ids       uuid[] := COALESCE(p_therapist_ids, '{}');
  v_override  text := NULLIF(btrim(COALESCE(p_override_reason, '')), '');
  v_enforced  boolean;
  v_start     timestamptz;
  v_att       record;
  v_name      text;
  v_room_id   uuid;
  v_room_name text;
  v_ov        record;
  v_old       jsonb;   -- the people on the booking now: {person: {s, e, r}} (their own times and room)
  v_res       record;
  v_hide      boolean := public.caller_hides_prices();
  v_row       jsonb;
  v_os        time;
  v_oe        time;
  v_nd        date;
  v_ns        time;
  v_col       text;
  i           int;
  v_old_ids   uuid[];  -- the old list, in the order the client sends it: main person first, then the others by when they were added
  v_rep       uuid;
  v_dep       uuid[];  -- who leaves, in server order
  v_new       uuid[];  -- who joins, in the new list's order
BEGIN
  SELECT * INTO v_me FROM public._booking_staff_edit_access(p_booking_id);   -- caller, row lock, access: same as edit_checkout_line

  SELECT b.id, b.therapist_id, b.branch_id, b.room_id, b.date, b.start_time, b.end_time, b.status::text AS status, b.payment_status::text AS payment_status, b.is_locked, br.org_id
    INTO v_b
    FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id
   WHERE b.id = p_booking_id;

  -- ZNLY-666 (S3): the values the client SAW, compared under the row lock taken above. Anything moved since (date, times, main person, room, status,
  -- payment status) refuses the whole change with the same code and wording the other move paths use (BOOKING_CHANGED); nothing is written.
  -- p_expected NULL = the old behaviour. Only these columns are compared; JSON null matches NULL.
  IF p_expected IS NOT NULL THEN
    SELECT to_jsonb(b) INTO v_row FROM public.bookings b WHERE b.id = p_booking_id;
    FOREACH v_col IN ARRAY ARRAY['date', 'start_time', 'end_time', 'therapist_id', 'room_id', 'status', 'payment_status'] LOOP
      IF p_expected ? v_col AND (p_expected -> v_col) IS DISTINCT FROM (v_row -> v_col) THEN
        RAISE EXCEPTION 'BOOKING_CHANGED: This booking just changed. Move it again.' USING ERRCODE = 'P0001';
      END IF;
    END LOOP;
  END IF;

  -- ZNLY-704: the people the client saw, as a set, against the people on the booking now (same set the swap logic reads as v_old_ids below).
  IF p_expected ? 'staff_ids' AND jsonb_typeof(p_expected -> 'staff_ids') = 'array' THEN
    IF (SELECT COALESCE(array_agg(DISTINCT x::uuid ORDER BY x::uuid), '{}') FROM jsonb_array_elements_text(p_expected -> 'staff_ids') x)
       IS DISTINCT FROM
       (SELECT COALESCE(array_agg(DISTINCT t ORDER BY t), '{}') FROM (SELECT b.therapist_id AS t FROM public.bookings b WHERE b.id = p_booking_id AND b.therapist_id IS NOT NULL
                                                                     UNION SELECT bt.therapist_id FROM public.booking_therapists bt WHERE bt.booking_id = p_booking_id) cur) THEN
      RAISE EXCEPTION 'BOOKING_CHANGED: This booking just changed. Move it again.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Same lifecycle rule as before on this path: a closed day and finished / cancelled bookings are not changed.
  IF v_b.is_locked THEN
    RAISE EXCEPTION 'DAY_LOCKED: This day has been closed. No further modifications allowed.' USING ERRCODE = 'P0001';
  END IF;
  IF v_b.status IN ('Completed', 'Cancelled', 'No Show') THEN
    RAISE EXCEPTION 'BOOKING_IMMUTABLE: % bookings cannot be modified.', v_b.status USING ERRCODE = 'P0001';
  END IF;
  -- This function changes PEOPLE only. A date / start that differs from the booking's (a date alone counts) is refused, before anything is written;
  -- the same date and start, or none, is people only. The time is changed from the booking panel.
  v_nd := COALESCE(p_new_date, v_b.date);
  v_ns := COALESCE(p_new_start, v_b.start_time);
  IF (v_nd, v_ns) IS DISTINCT FROM (v_b.date, v_b.start_time) THEN
    RAISE EXCEPTION 'MOVE_NOT_SUPPORTED: Change the time from the booking panel.' USING ERRCODE = 'P0001';
  END IF;
  IF length(COALESCE(v_override, '')) > 200 THEN
    RAISE EXCEPTION 'REASON_TOO_LONG: keep the reason under 200 characters.' USING ERRCODE = '22023';
  END IF;
  IF array_position(v_ids, NULL) IS NOT NULL OR (SELECT count(DISTINCT t) FROM unnest(v_ids) t) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'INVALID_STAFF: pick a different person for each place.' USING ERRCODE = '22023';
  END IF;
  IF cardinality(v_ids) > 0 THEN
    PERFORM public._assert_staff_pickable(v_ids, v_b.org_id);
  END IF;

  -- Who may work this booking, at the booking's date and time. With the tenant's availability switch ON the DB guard (below, on the writes) judges
  -- leave and transfers; OFF, they are judged here, as the app did. A checkout in the past always blocks.
  v_start := (v_nd + v_ns) AT TIME ZONE 'Asia/Kathmandu';
  SELECT o.enforce_staff_availability INTO v_enforced FROM public.branches br JOIN public.organizations o ON o.id = br.org_id WHERE br.id = v_b.branch_id;
  FOR i IN 1 .. cardinality(v_ids) LOOP
    SELECT t.name INTO v_name FROM public.therapists t WHERE t.id = v_ids[i];
    IF NOT COALESCE(v_enforced, false) THEN
      IF public._therapist_branch_at(v_ids[i], v_start) IS DISTINCT FROM v_b.branch_id THEN
        RAISE EXCEPTION 'INVALID_THERAPIST: % is not available in this branch at this time (transferred elsewhere for this date).', v_name USING ERRCODE = 'P0006';
      END IF;
    END IF;
    SELECT a.status::text AS status, a.check_out_time INTO v_att FROM public.therapist_attendance a WHERE a.therapist_id = v_ids[i] AND a.date = v_nd;
    IF FOUND THEN
      IF NOT COALESCE(v_enforced, false) AND public._attendance_off_day(v_att.status) THEN
        RAISE EXCEPTION 'THERAPIST_ABSENT: Cannot assign %: marked as % for this date.', v_name, v_att.status USING ERRCODE = 'P0006';
      END IF;
      IF v_att.check_out_time IS NOT NULL AND v_start >= v_att.check_out_time THEN
        RAISE EXCEPTION 'THERAPIST_CHECKED_OUT: Cannot assign %: already checked out for this date.', v_name USING ERRCODE = 'P0006';
      END IF;
    END IF;
  END LOOP;

  -- Rooms: the main room (this booking's own) and any per-person room must be an active room of this branch.
  v_room_id := CASE WHEN p_set_room THEN p_room_id ELSE v_b.room_id END;
  FOR v_ov IN
    SELECT DISTINCT r.v::uuid AS room_id
      FROM (SELECT p_room_id::text AS v WHERE p_set_room AND p_room_id IS NOT NULL
            UNION ALL
            SELECT o.value FROM jsonb_each_text(COALESCE(p_room_overrides, '{}'::jsonb)) o
             WHERE NULLIF(o.value, '') IS NOT NULL AND o.key = ANY (SELECT x::text FROM unnest(v_ids) x)) r
  LOOP
    SELECT rm.name, rm.is_active INTO v_res FROM public.rooms rm WHERE rm.id = v_ov.room_id AND rm.branch_id = v_b.branch_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_ROOM: Selected room is not available in this branch.' USING ERRCODE = '22023';
    END IF;
    IF NOT v_res.is_active THEN
      RAISE EXCEPTION 'ROOM_INACTIVE: % is not active.', v_res.name USING ERRCODE = '22023';
    END IF;
  END LOOP;
  SELECT rm.name INTO v_room_name FROM public.rooms rm WHERE rm.id = v_room_id;

  SELECT COALESCE(array_agg(x.tid ORDER BY x.ord, x.at, x.tid), '{}') INTO v_old_ids FROM (
    SELECT v_b.therapist_id AS tid, 0 AS ord, NULL::timestamptz AS at WHERE v_b.therapist_id IS NOT NULL
    UNION ALL
    SELECT bt.therapist_id, 1, bt.assigned_at FROM public.booking_therapists bt
     WHERE bt.booking_id = p_booking_id AND bt.therapist_id IS DISTINCT FROM v_b.therapist_id) x;

  -- The k-th newcomer takes the slice of the k-th departed person. The client's list order is not trusted for the pairing: with one leaving and one
  -- joining (every drag swap) it is unambiguous whatever the order; with several, departed in server order meet newcomers in new-list order.
  SELECT COALESCE(array_agg(o ORDER BY ord), '{}') INTO v_dep FROM unnest(v_old_ids) WITH ORDINALITY u(o, ord) WHERE NOT (o = ANY (v_ids));
  SELECT COALESCE(array_agg(n ORDER BY ord), '{}') INTO v_new FROM unnest(v_ids) WITH ORDINALITY u(n, ord) WHERE NOT (n = ANY (v_old_ids));

  -- 1. The booking: main person, room, companion, override reason. The guards (overlap, availability, override role) and trg_bookings_tier_reprice
  -- (the charge follows whoever delivers; locked once paid; a 'Price edited' discount is void for a new main person) run on this write.
  UPDATE public.bookings
     SET therapist_id = v_ids[1],
         therapist_name_snapshot = (SELECT t.name FROM public.therapists t WHERE t.id = v_ids[1]),
         room_id = v_room_id,
         room_name_snapshot = v_room_name,
         companion_name = CASE WHEN p_set_companion_name THEN NULLIF(btrim(COALESCE(p_companion_name, '')), '') ELSE companion_name END,
         companion_phone = CASE WHEN p_set_companion_phone THEN NULLIF(btrim(COALESCE(p_companion_phone, '')), '') ELSE companion_phone END,
         availability_override_reason = COALESCE(v_override, availability_override_reason)
   WHERE id = p_booking_id;   -- date / start_time / end_time are not in the SET list, so trg_compute_datetimes does not run

  -- 2. The junction rows: keep each person's own times and room where they stay; a room override replaces it; the main person never has one.
  SELECT COALESCE(jsonb_object_agg(bt.therapist_id, jsonb_build_object('s', bt.start_time, 'e', bt.end_time, 'r', bt.room_id)), '{}'::jsonb)
    INTO v_old FROM public.booking_therapists bt WHERE bt.booking_id = p_booking_id;
  DELETE FROM public.booking_therapists WHERE booking_id = p_booking_id;
  FOR i IN 1 .. cardinality(v_ids) LOOP
    -- a newcomer takes the slice and room of the departed person it pairs with; unpaired, or the main place = the booking's time
    v_rep := CASE WHEN i > 1 THEN v_dep[array_position(v_new, v_ids[i])] END;
    v_os := COALESCE((v_old -> v_ids[i]::text ->> 's')::time, (v_old -> v_rep::text ->> 's')::time, v_b.start_time);
    v_oe := COALESCE((v_old -> v_ids[i]::text ->> 'e')::time, (v_old -> v_rep::text ->> 'e')::time, v_b.end_time);
    INSERT INTO public.booking_therapists (booking_id, therapist_id, start_time, end_time, room_id, availability_override_reason, assigned_at)
    VALUES (p_booking_id, v_ids[i], v_os, v_oe,
            CASE WHEN i = 1 THEN NULL
                 WHEN p_room_overrides IS NOT NULL AND p_room_overrides ? v_ids[i]::text THEN NULLIF(p_room_overrides ->> v_ids[i]::text, '')::uuid
                 ELSE COALESCE((v_old -> v_ids[i]::text ->> 'r')::uuid, (v_old -> v_rep::text ->> 'r')::uuid) END,
            CASE WHEN i > 1 THEN v_override END,
            clock_timestamp());   -- distinct and increasing, so the next call reads this list order back exactly
  END LOOP;

  -- The reason authorised exactly this write (the guards checked and logged it): clear it so it is never mistaken for a fresh override.
  IF v_override IS NOT NULL THEN
    UPDATE public.bookings SET availability_override_reason = NULL WHERE id = p_booking_id AND availability_override_reason IS NOT NULL;
    UPDATE public.booking_therapists SET availability_override_reason = NULL WHERE booking_id = p_booking_id AND availability_override_reason IS NOT NULL;
    UPDATE public.booking_combo_items SET availability_override_reason = NULL WHERE booking_id = p_booking_id AND availability_override_reason IS NOT NULL;
  END IF;

  SELECT b.room_id, b.base_amount, b.discount_amount, b.final_amount, b.therapist_name_snapshot INTO v_res FROM public.bookings b WHERE b.id = p_booking_id;
  RETURN jsonb_build_object('success', true, 'bookingId', p_booking_id, 'therapistIds', to_jsonb(v_ids), 'roomId', v_res.room_id,
                            'base_amount', CASE WHEN v_hide THEN NULL ELSE v_res.base_amount END,
                            'discount_amount', CASE WHEN v_hide THEN NULL ELSE v_res.discount_amount END,
                            'final_amount', CASE WHEN v_hide THEN NULL ELSE v_res.final_amount END);
END;
$fn$;
REVOKE ALL ON FUNCTION public.assign_booking_staff(uuid, uuid[], boolean, uuid, jsonb, boolean, text, boolean, text, text, jsonb, date, time) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_booking_staff(uuid, uuid[], boolean, uuid, jsonb, boolean, text, boolean, text, text, jsonb, date, time) TO authenticated;

INSERT INTO public.schema_migrations (version, name) VALUES ('509', 'swap-checks-staff-list') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
