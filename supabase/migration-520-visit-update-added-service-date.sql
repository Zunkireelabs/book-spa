-- Migration 520 (ZNLY-780): Edit booking > "Add another service" saved on every try with "This change could not be saved".
--   Cause: the screen sends the date once, at the top of p_changes. visit_update (migration 430) copied that date onto each EXISTING service row but not onto an
--   ADDED one, so _visit_insert_row got no date for the new row (its staff check and its insert both need one) and the whole save failed.
--   Changed (CREATE OR REPLACE, signature / grants / return shape kept; body = migration 430's, one line added in "2. added services"):
--     visit_update   an added service with no date of its own takes the save's top-level date, else the date of the visit's first row. A date on the added
--                    service itself still wins. The same date feeds the staff check, so a busy person on that day is refused with the usual code.
--   Not changed: _visit_insert_row, visit_create (its services always carry a date), every other visit_* function.
-- Rollback: supabase/rollback/520-visit-update-added-service-date.sql (restores the migration 430 body and deletes the 520 ledger row, in one transaction).
-- g2-ok: body and settings are migration 430's (plpgsql, SECURITY DEFINER, search_path = public); the added line is a jsonb default, not a filter.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- p_changes: {
--   special_requests?, referred_by?,                       applied to every row that can still change (not terminal / not a closed day)
--   customer?: { name?, phone?, walk_in_label? },          same rules as updateBookingDetails (re-links customer_id when the phone changes)
--   services: [ { booking_id, service_id?, therapist_id?, room_id?, date?, start_time? }       change one row (omitted key = unchanged)
--             | { booking_id, remove: true, reason }                                            remove one row (rule: cancelled with reason, kept in history)
--             | { service_id, date, start_time, therapist_id?, room_id? } ]                     add a row (no booking_id)
-- }
-- A started / done / paid row refuses a service/staff/room/time change (plain reason). Combo or multi-staff rows: COMBO_USE_SINGLE_EDIT / MULTI_STAFF_USE_SINGLE_EDIT.
CREATE OR REPLACE FUNCTION public.visit_update(p_visit_key uuid, p_changes jsonb, p_override_reason text DEFAULT NULL, p_dry_run boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_role     user_role;
  v_rows     jsonb := '[]'::jsonb;
  v_err      jsonb := NULL;
  v_cls      jsonb;
  v_verdict  text;
  v_vid      uuid;
  v_first    public.bookings;
  v_changes  int := 0;
  b          public.bookings;
  nb         public.bookings;
  s          jsonb;
  v_ov       text;
  v_reason   text;
  v_touch    text;
  v_change   boolean;
  v_cust     jsonb := p_changes->'customer';
  v_new      uuid;
  v_nphone   text;
  v_cid      uuid;
  v_org      uuid;
  v_active   int;
  v_multi    boolean;
  v_multi_diff boolean := false;
  v_dir      numeric := 0;
  v_rid      uuid;
  v_set_notes boolean := p_changes ? 'special_requests';
  v_set_ref   boolean := p_changes ? 'referred_by';
BEGIN
  IF NOT public._visit_caller_ok() THEN RETURN public._visit_refuse('NOT_ALLOWED', 'Staff, manager or admin sign-in required.', p_dry_run); END IF;
  v_role := public.get_user_role();
  BEGIN
    SELECT * INTO v_first FROM public._visit_rows(p_visit_key) LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND: Booking not found.'; END IF;
    SELECT br.org_id, COALESCE(o.multi_service_bookings, false) INTO v_org, v_multi
      FROM public.branches br JOIN public.organizations o ON o.id = br.org_id WHERE br.id = v_first.branch_id;
    v_vid := v_first.visit_id;

    -- 1. changes to existing rows (listed rows only), then removals, then adds
    -- direction of the first listed time change: moving later is processed last-row-first (earlier first when moving earlier), so a row
    -- never lands on its sibling's OLD slot (same staff, org rule OFF) although the final state is fine
    SELECT COALESCE(sign(extract(epoch FROM ((COALESCE(NULLIF(COALESCE(e->>'date', p_changes->>'date'), '')::date, x.date) + COALESCE(NULLIF(e->>'start_time', '')::time, x.start_time))
                                              - (x.date + x.start_time)))), 0) INTO v_dir
      FROM jsonb_array_elements(COALESCE(p_changes->'services', '[]'::jsonb)) e JOIN public.bookings x ON x.id::text = e->>'booking_id'
     WHERE NULLIF(e->>'start_time', '') IS NOT NULL ORDER BY x.start_datetime LIMIT 1;
    v_dir := COALESCE(v_dir, 0);
    FOR b IN SELECT * FROM public._visit_rows(p_visit_key) x ORDER BY CASE WHEN v_dir > 0 THEN -extract(epoch FROM x.start_datetime) ELSE extract(epoch FROM x.start_datetime) END LOOP
      s := (SELECT e FROM jsonb_array_elements(COALESCE(p_changes->'services', '[]'::jsonb)) e WHERE e->>'booking_id' = b.id::text LIMIT 1);
      v_multi_diff := false;
      IF s IS NOT NULL THEN
        -- screen shape: therapist_ids[] (first = primary), a visit-level date, remove_reason
        IF s ? 'therapist_ids' AND jsonb_typeof(s->'therapist_ids') = 'array' THEN
          s := s || jsonb_build_object('therapist_id', s->'therapist_ids'->0);
          v_multi_diff := jsonb_array_length(s->'therapist_ids') > 1
            AND (SELECT array_agg(x ORDER BY x) FROM jsonb_array_elements_text(s->'therapist_ids') x)
                IS DISTINCT FROM (SELECT array_agg(bt.therapist_id::text ORDER BY bt.therapist_id::text) FROM public.booking_therapists bt WHERE bt.booking_id = b.id);
        END IF;
        IF p_changes ? 'date' AND NOT (s ? 'date') AND NULLIF(p_changes->>'date', '') IS NOT NULL THEN s := s || jsonb_build_object('date', p_changes->'date'); END IF;
        IF s ? 'remove_reason' AND NOT (s ? 'reason') THEN s := s || jsonb_build_object('reason', s->'remove_reason'); END IF;
      END IF;
      v_touch := public._visit_touched_reason(b);
      v_ov := COALESCE(NULLIF(btrim(COALESCE(s->>'override_reason', p_override_reason, '')), ''), NULL);
      v_change := false; v_reason := NULL; v_verdict := 'keep';
      BEGIN
        IF s IS NOT NULL AND COALESCE((s->>'remove')::boolean, false) THEN
          IF v_touch IS NOT NULL THEN RAISE EXCEPTION 'BOOKING_IMMUTABLE: %', v_touch; END IF;
          IF b.is_locked THEN RAISE EXCEPTION 'DAY_LOCKED: This day has been closed. No further modifications allowed.'; END IF;
          IF NOT p_dry_run AND NULLIF(btrim(COALESCE(s->>'reason', '')), '') IS NULL THEN RAISE EXCEPTION 'REASON_REQUIRED: A reason is required to remove a service.'; END IF;
          SELECT count(*) INTO v_active FROM public.bookings x
           WHERE x.id <> b.id AND ((b.visit_id IS NOT NULL AND x.visit_id = b.visit_id) OR (b.visit_id IS NULL AND false))
             AND x.status::text NOT IN ('Cancelled', 'No Show');
          IF v_active = 0 THEN RAISE EXCEPTION 'LAST_SERVICE: This is the only service. Cancel the whole booking instead.'; END IF;
          UPDATE public.bookings SET status = 'Cancelled', cancellation_reason = NULLIF(btrim(COALESCE(s->>'reason', '')), '') WHERE id = b.id;
          v_verdict := 'change'; v_reason := 'Removed'; v_changes := v_changes + 1;
        ELSE
          -- a row is "changed" only when a listed field actually differs
          IF s IS NOT NULL AND (
               (NULLIF(s->>'service_id', '') IS NOT NULL AND (s->>'service_id')::uuid IS DISTINCT FROM b.service_id)
            OR (s ? 'therapist_id' AND NULLIF(s->>'therapist_id', '')::uuid IS DISTINCT FROM b.therapist_id)
            OR (s ? 'room_id' AND CASE WHEN s->>'room_id' IN ('', 'none') THEN NULL ELSE (s->>'room_id')::uuid END IS DISTINCT FROM b.room_id)
            OR (NULLIF(s->>'date', '') IS NOT NULL AND (s->>'date')::date IS DISTINCT FROM b.date)
            OR (NULLIF(s->>'start_time', '') IS NOT NULL AND (s->>'start_time')::time IS DISTINCT FROM b.start_time)
            OR v_multi_diff) THEN
            IF v_touch IS NOT NULL THEN RAISE EXCEPTION 'BOOKING_IMMUTABLE: %', v_touch; END IF;
            IF b.is_locked THEN RAISE EXCEPTION 'DAY_LOCKED: This day has been closed. No further modifications allowed.'; END IF;
            IF EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = b.id) THEN
              RAISE EXCEPTION 'COMBO_USE_SINGLE_EDIT: This is a combo booking, edited on its own.'; END IF;
            IF (SELECT count(*) FROM public.booking_therapists bt WHERE bt.booking_id = b.id) > 1 THEN
              RAISE EXCEPTION 'MULTI_STAFF_USE_SINGLE_EDIT: This service has more than one staff member, edited on its own.'; END IF;
            IF NULLIF(s->>'service_id', '') IS NOT NULL AND (s->>'service_id')::uuid IS DISTINCT FROM b.service_id THEN
              PERFORM public._visit_assert_service(b.branch_id, (s->>'service_id')::uuid);
            END IF;
            IF s ? 'therapist_id' AND NULLIF(s->>'therapist_id', '')::uuid IS DISTINCT FROM b.therapist_id THEN
              PERFORM public._visit_assert_staff(b.branch_id, NULLIF(s->>'therapist_id', '')::uuid,
                        (COALESCE(NULLIF(COALESCE(s->>'date', p_changes->>'date'), '')::date, b.date) + COALESCE(NULLIF(s->>'start_time', '')::time, b.start_time)) AT TIME ZONE 'Asia/Kathmandu');
            END IF;
            IF s ? 'room_id' THEN
              v_rid := CASE WHEN COALESCE(s->>'room_id', '') IN ('', 'none') THEN NULL ELSE (s->>'room_id')::uuid END;
              IF v_rid IS NOT NULL AND v_rid IS DISTINCT FROM b.room_id
                 AND NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = v_rid AND r.branch_id = b.branch_id AND r.is_active) THEN
                RAISE EXCEPTION 'INVALID_ROOM: Selected room is not available at this location.';
              END IF;
            END IF;
            UPDATE public.bookings SET
                   service_id = COALESCE(NULLIF(s->>'service_id', '')::uuid, service_id),
                   therapist_id = CASE WHEN s ? 'therapist_id' THEN NULLIF(s->>'therapist_id', '')::uuid ELSE therapist_id END,
                   room_id = CASE WHEN s ? 'room_id' THEN CASE WHEN s->>'room_id' IN ('', 'none') THEN NULL ELSE (s->>'room_id')::uuid END ELSE room_id END,
                   date = COALESCE(NULLIF(s->>'date', '')::date, date),
                   start_time = COALESCE(NULLIF(s->>'start_time', '')::time, start_time),
                   availability_override_reason = v_ov
             WHERE id = b.id;
            -- a new service carries its own price (offer price; tiered = the assigned staff member's tier); a discount never exceeds it
            IF NULLIF(s->>'service_id', '') IS NOT NULL AND (s->>'service_id')::uuid IS DISTINCT FROM b.service_id THEN
              UPDATE public.bookings bk SET
                     base_amount = CASE WHEN sv.price_type = 'tiered' AND bk.therapist_id IS NOT NULL
                                        THEN COALESCE(public.service_price_for_therapist(sv.id, bk.therapist_id), sv.effective_price_npr)
                                        ELSE sv.effective_price_npr END
                FROM public.services_with_offer_pricing sv WHERE bk.id = b.id AND sv.id = bk.service_id;
              UPDATE public.bookings SET discount_amount = LEAST(discount_amount, base_amount) WHERE id = b.id;
            END IF;
            PERFORM public._visit_sync_junction(b.id);
            UPDATE public.bookings SET availability_override_reason = NULL WHERE id = b.id AND availability_override_reason IS NOT NULL;
            v_change := true; v_verdict := 'change'; v_changes := v_changes + 1;
          END IF;

          -- shared notes / referral: every row that can still change
          IF (v_set_notes OR v_set_ref) AND b.status::text NOT IN ('Completed', 'Cancelled', 'No Show') AND NOT b.is_locked THEN
            UPDATE public.bookings SET
                   special_requests = CASE WHEN v_set_notes THEN NULLIF(btrim(COALESCE(p_changes->>'special_requests', '')), '') ELSE special_requests END,
                   referred_by = CASE WHEN v_set_ref THEN NULLIF(btrim(COALESCE(p_changes->>'referred_by', '')), '') ELSE referred_by END
             WHERE id = b.id AND (special_requests, referred_by) IS DISTINCT FROM (
                   CASE WHEN v_set_notes THEN NULLIF(btrim(COALESCE(p_changes->>'special_requests', '')), '') ELSE special_requests END,
                   CASE WHEN v_set_ref THEN NULLIF(btrim(COALESCE(p_changes->>'referred_by', '')), '') ELSE referred_by END);
            IF FOUND AND NOT v_change THEN v_verdict := 'change'; v_reason := 'Notes updated'; v_changes := v_changes + 1; END IF;
          END IF;

          -- customer: same rules as updateBookingDetails (walk-in without a client only has a label)
          IF v_cust IS NOT NULL AND b.status::text NOT IN ('Completed', 'Cancelled', 'No Show') AND NOT b.is_locked THEN
            IF b.is_walk_in AND b.customer_id IS NULL THEN
              IF v_cust ? 'walk_in_label' THEN
                UPDATE public.bookings SET walk_in_label = NULLIF(btrim(COALESCE(v_cust->>'walk_in_label', '')), ''),
                       customer_name = CASE WHEN NULLIF(btrim(COALESCE(v_cust->>'walk_in_label', '')), '') IS NULL THEN 'Walk-in'
                                            ELSE 'Walk-in · ' || btrim(v_cust->>'walk_in_label') END WHERE id = b.id;
                IF NOT v_change THEN v_verdict := 'change'; v_reason := 'Customer updated'; v_changes := v_changes + 1; END IF;
              END IF;
            ELSE
              v_nphone := NULLIF(btrim(COALESCE(v_cust->>'phone', '')), '');
              IF NULLIF(btrim(COALESCE(v_cust->>'name', '')), '') IS NOT NULL THEN
                UPDATE public.bookings SET customer_name = btrim(v_cust->>'name') WHERE id = b.id;
              END IF;
              IF v_cust ? 'phone' THEN
                UPDATE public.bookings SET customer_phone = v_nphone WHERE id = b.id;
                IF v_nphone IS NOT NULL THEN
                  SELECT f.id INTO v_cid FROM public.find_customer_for_booking(v_org, v_nphone, NULL) f;
                  IF v_cid IS NOT NULL THEN
                    IF NULLIF(btrim(COALESCE(v_cust->>'name', '')), '') IS NOT NULL THEN
                      UPDATE public.customers SET full_name = btrim(v_cust->>'name') WHERE id = v_cid;
                    END IF;
                  ELSE
                    v_cid := public.create_customer_for_booking(v_org, b.branch_id, COALESCE(NULLIF(btrim(COALESCE(v_cust->>'name', '')), ''), b.customer_name), v_nphone, NULL, NULL);
                  END IF;
                  IF v_cid IS NOT NULL THEN UPDATE public.bookings SET customer_id = v_cid WHERE id = b.id; END IF;
                END IF;
              END IF;
              IF NOT v_change AND v_verdict = 'keep' THEN v_verdict := 'change'; v_reason := 'Customer updated'; v_changes := v_changes + 1; END IF;
            END IF;
          END IF;

          IF v_verdict = 'keep' THEN v_reason := COALESCE(v_touch, 'Unchanged'); END IF;
        END IF;
        SELECT * INTO nb FROM public.bookings WHERE id = b.id;
        v_rows := v_rows || public._visit_row_json(nb.id, nb.booking_number, nb.service_name_snapshot, nb.start_time, nb.therapist_name_snapshot, v_verdict, v_reason);
      EXCEPTION WHEN OTHERS THEN
        v_cls := public._visit_classify(SQLSTATE, SQLERRM);
        v_verdict := CASE WHEN (v_cls->>'overridable')::boolean AND v_ov IS NULL THEN 'warn' ELSE 'block' END;
        v_rows := v_rows || public._visit_row_json(b.id, b.booking_number, b.service_name_snapshot, b.start_time, b.therapist_name_snapshot, v_verdict, v_cls->>'message');
        IF v_err IS NULL THEN
          v_err := jsonb_build_object('code', CASE WHEN v_verdict = 'warn' THEN 'NEEDS_OVERRIDE' ELSE v_cls->>'code' END,
                                      'message', v_cls->>'message', 'booking_id', b.id, 'underlying_code', v_cls->>'code');
        END IF;
      END;
    END LOOP;

    -- 2. added services (the rows carry the visit's customer; an ON org's single booking becomes a visit on its first add)
    FOR s IN SELECT e FROM jsonb_array_elements(COALESCE(p_changes->'services', '[]'::jsonb)) e WHERE NULLIF(e->>'booking_id', '') IS NULL AND NOT COALESCE((e->>'remove')::boolean, false) LOOP
      BEGIN
        IF v_vid IS NULL THEN
          IF NOT v_multi THEN RAISE EXCEPTION 'ADD_NOT_ALLOWED: Several services in one booking is not switched on for this business.'; END IF;
          v_vid := gen_random_uuid();
          UPDATE public.bookings SET visit_id = v_vid WHERE id = (SELECT id FROM public._visit_rows(p_visit_key) LIMIT 1) AND visit_id IS NULL;
        END IF;
        v_ov := NULLIF(btrim(COALESCE(s->>'override_reason', p_override_reason, '')), '');
        -- ZNLY-780: the screen sends one date for the whole save; an added service without its own date takes it (else the visit's first row date)
        IF NULLIF(s->>'date', '') IS NULL THEN s := s || jsonb_build_object('date', COALESCE(NULLIF(p_changes->>'date', ''), v_first.date::text)); END IF;
        v_new := public._visit_insert_row(v_first.branch_id,
                   to_jsonb(v_first) || jsonb_build_object('customer_name', v_first.customer_name, 'customer_phone', v_first.customer_phone, 'customer_gender', v_first.customer_gender),
                   s, v_vid, NULL, p_override_reason);
        SELECT * INTO nb FROM public.bookings WHERE id = v_new;
        v_rows := v_rows || public._visit_row_json(nb.id, nb.booking_number, nb.service_name_snapshot, nb.start_time, nb.therapist_name_snapshot, 'change', 'Added');
        v_changes := v_changes + 1;
      EXCEPTION WHEN OTHERS THEN
        v_cls := public._visit_classify(SQLSTATE, SQLERRM);
        v_verdict := CASE WHEN (v_cls->>'overridable')::boolean AND v_ov IS NULL THEN 'warn' ELSE 'block' END;
        v_rows := v_rows || public._visit_row_json(NULL, NULL, (SELECT name FROM public.services WHERE id = NULLIF(s->>'service_id', '')::uuid),
                                                   NULLIF(s->>'start_time', '')::time, NULL, v_verdict, v_cls->>'message');
        IF v_err IS NULL THEN
          v_err := jsonb_build_object('code', CASE WHEN v_verdict = 'warn' THEN 'NEEDS_OVERRIDE' ELSE v_cls->>'code' END,
                                      'message', v_cls->>'message', 'underlying_code', v_cls->>'code');
        END IF;
      END;
    END LOOP;

    IF v_err IS NULL AND v_changes = 0 THEN
      v_err := jsonb_build_object('code', 'NOTHING_TO_CHANGE', 'message', 'Nothing was changed.');
    END IF;
    IF v_err IS NOT NULL OR p_dry_run THEN RAISE EXCEPTION 'visit_update: rolled back' USING ERRCODE = 'VD001'; END IF;
  EXCEPTION
    WHEN SQLSTATE 'VD001' THEN NULL;
    WHEN OTHERS THEN
      v_cls := public._visit_classify(SQLSTATE, SQLERRM);
      v_err := jsonb_build_object('code', v_cls->>'code', 'message', v_cls->>'message');
  END;
  SELECT COALESCE(jsonb_agg(e ORDER BY e->>'start', e->>'booking_number'), '[]'::jsonb) INTO v_rows FROM jsonb_array_elements(v_rows) e;
  RETURN public._visit_result(v_rows, v_err, p_dry_run);
END $$;

REVOKE ALL ON FUNCTION public.visit_update(uuid, jsonb, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.visit_update(uuid, jsonb, text, boolean) TO authenticated;

INSERT INTO public.schema_migrations (version, name) VALUES ('520', 'visit-update-added-service-date') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
