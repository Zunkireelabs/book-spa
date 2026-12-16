-- Migration 519 (ZNLY-778, customer cancel 2/3): the cancel itself. Needs 518 (owner column + marketplace_cancel_check).
--   * marketplace_cancel_booking(slug, booking_number, email, key): service_role only, called by the marketplace-cancel-booking edge function.
--     One transaction: lock the visit's rows, check ownership, replay the key, run marketplace_cancel_check, cancel every Pending/Confirmed row.
--     Business refusals are returned ({success:false, error_code, ...}) and write nothing.
--   * marketplace_cancel_requests: the request keys of cancels that changed rows, with the answer given (a retry gets it verbatim).
--   * booking_cancelled_by_guest: one inbox item per cancel, to the recipients of notify_new_online_booking (361). Change both together.
-- LOCK ORDER (see 514's note): booking row locks FIRST (by id), then online:<branch>:<date>, which _01_bookings_day_lock takes on the status UPDATE.
--   That is the order of a staff check-in / cancel / reschedule (row, then the trigger). Do NOT take the day lock up front: it would deadlock with them.
--   A staff payment (record_booking_payment) takes the row lock only.
-- Idempotent. Rollback (manual): DROP FUNCTION public.marketplace_cancel_booking(text, text, text, uuid, timestamptz); DROP TABLE public.marketplace_cancel_requests.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.marketplace_cancel_requests (
  idempotency_key uuid        PRIMARY KEY,
  booking_ids     uuid[]      NOT NULL,   -- the visit's rows at the time; "same visit" = overlaps the visit's rows now
  response        jsonb       NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.marketplace_cancel_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marketplace_cancel_requests FROM PUBLIC, anon, authenticated, service_role;

-- p_now is for tests (the exact-deadline case). The edge function never sends it: the time is read AFTER the row locks are held.
CREATE OR REPLACE FUNCTION public.marketplace_cancel_booking(
  p_org_slug text, p_booking_number text, p_email text, p_idempotency_key uuid, p_now timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $fn$
DECLARE
  v_org     uuid;
  v_cfg     jsonb;
  v_email   text := lower(btrim(p_email));
  v_id      uuid;
  v_visit   uuid;
  v_visit2  uuid;
  v_branch  uuid;
  v_ids     uuid[];
  v_done    uuid[];
  v_owned   boolean;
  v_other   boolean;
  v_req     record;
  v_check   jsonb;
  v_reason  text;
  v_out     jsonb;
  v_branchj jsonb;
  v_body    text;
  -- one answer for: unknown number, another org's, someone else's, a desk booking, a pre-518 booking, a visit with two owners
  v_missing jsonb;
BEGIN
  IF p_idempotency_key IS NULL OR COALESCE(v_email, '') = '' THEN
    RAISE EXCEPTION 'marketplace_cancel_booking: email and idempotency key are required' USING ERRCODE = '22023';
  END IF;

  SELECT o.id, public._customer_cancel_settings(o.settings) INTO v_org, v_cfg
  FROM public.organizations o WHERE o.slug = p_org_slug AND o.is_active = true;
  IF v_org IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'ORG_NOT_ENABLED', 'message', 'This business is not available.',
                              'cutoff_hours', NULL, 'cancel_deadline', NULL, 'branch', NULL);
  END IF;
  v_missing := jsonb_build_object('success', false, 'error_code', 'BOOKING_NOT_FOUND', 'message', 'We could not find this booking.',
                                  'cutoff_hours', v_cfg->'cutoff_hours', 'cancel_deadline', NULL, 'branch', NULL);

  SELECT b.id, b.visit_id, b.branch_id INTO v_id, v_visit, v_branch
  FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id AND br.org_id = v_org
  WHERE b.booking_number = btrim(p_booking_number);
  IF v_id IS NULL THEN RETURN v_missing; END IF;

  SELECT array_agg(x.id) INTO v_ids FROM (
    SELECT b.id FROM public.bookings b
    WHERE b.id = v_id OR b.visit_id = v_visit
    ORDER BY b.id FOR UPDATE) x;
  IF v_ids IS NULL THEN RETURN v_missing; END IF;
  -- staff put this booking into a visit (or took it out) while we waited: what we locked is no longer the visit
  SELECT b.visit_id INTO v_visit2 FROM public.bookings b WHERE b.id = v_id;
  IF v_visit2 IS DISTINCT FROM v_visit THEN
    RAISE EXCEPTION 'marketplace_cancel_booking: the visit changed while waiting' USING ERRCODE = '40001';
  END IF;

  -- rows with no owner (staff added them) go with the visit; a second owner makes it nobody's to cancel
  SELECT COALESCE(bool_or(b.marketplace_owner_email = v_email), false),
         COALESCE(bool_or(b.marketplace_owner_email <> v_email), false)
  INTO v_owned, v_other
  FROM public.bookings b WHERE b.id = ANY (v_ids);
  IF NOT v_owned OR v_other THEN RETURN v_missing; END IF;

  -- a retry gets the first answer, whatever the switch or the clock say now
  SELECT booking_ids, response INTO v_req FROM public.marketplace_cancel_requests WHERE idempotency_key = p_idempotency_key;
  IF FOUND AND v_req.booking_ids && v_ids THEN RETURN v_req.response; END IF;

  SELECT jsonb_build_object('id', br.id, 'name', br.name, 'phone', br.phone) INTO v_branchj
  FROM public.branches br WHERE br.id = v_branch;

  v_check := public.marketplace_cancel_check(v_id, v_email, COALESCE(p_now, clock_timestamp()));
  v_reason := CASE WHEN v_req.response IS NOT NULL THEN 'IDEMPOTENCY_KEY_CONFLICT' ELSE v_check->>'reason' END;

  IF v_reason = 'NOT_MARKETPLACE' THEN RETURN v_missing; END IF;
  IF v_reason IS NOT NULL AND v_reason <> 'ALREADY_CANCELLED' THEN
    RETURN jsonb_build_object('success', false, 'error_code', v_reason,
      'message', CASE v_reason
        WHEN 'IDEMPOTENCY_KEY_CONFLICT' THEN 'This request key was already used for another booking.'
        WHEN 'SELF_SERVICE_OFF' THEN 'This business does not take online cancellations. Please contact them to cancel.'
        WHEN 'STARTED'          THEN 'This visit has already started. Please contact the business.'
        WHEN 'NOT_UPCOMING'     THEN 'This booking is no longer upcoming, so it cannot be cancelled online.'
        WHEN 'PAID'             THEN 'A payment has been taken for this booking. Please contact the business to cancel.'
        WHEN 'LOCKED'           THEN 'This booking can no longer be changed online. Please contact the business.'
        WHEN 'TOO_LATE'         THEN 'It is too late to cancel this booking online. Please contact the business.'
        ELSE 'This booking cannot be cancelled online.' END,
      'cutoff_hours', v_cfg->'cutoff_hours', 'cancel_deadline', v_check->'cancel_deadline', 'branch', v_branchj);
  END IF;

  IF v_reason IS NULL THEN
    WITH u AS (
      UPDATE public.bookings SET status = 'Cancelled', cancellation_reason = 'Cancelled by customer on Zennly'
      WHERE id = ANY (v_ids) AND status IN ('Pending', 'Confirmed')
      RETURNING id)
    SELECT array_agg(u.id) INTO v_done FROM u;
  ELSE
    SELECT array_agg(b.id) INTO v_done FROM public.bookings b WHERE b.id = ANY (v_ids) AND b.status = 'Cancelled';
  END IF;

  WITH r AS (
    SELECT row_number() OVER (ORDER BY b.date, b.start_time, b.created_at) - 1 AS row_index, b.*
    FROM public.bookings b WHERE b.id = ANY (v_done))
  SELECT jsonb_build_object('success', true, 'already_cancelled', v_reason IS NOT NULL, 'visit_id', v_visit,
           'booking_numbers', jsonb_agg(r.booking_number ORDER BY r.row_index),
           'total', COALESCE(sum(r.final_amount), 0),
           'rows', jsonb_agg(jsonb_build_object('row_index', r.row_index, 'booking_number', r.booking_number, 'service_id', r.service_id,
                     'service_name_snapshot', r.service_name_snapshot, 'therapist_id', r.therapist_id, 'therapist_name_snapshot', r.therapist_name_snapshot,
                     'date', r.date, 'start_time', r.start_time, 'end_time', r.end_time, 'final_amount', r.final_amount) ORDER BY r.row_index),
           'branch', v_branchj)
  INTO v_out FROM r;

  IF v_reason = 'ALREADY_CANCELLED' THEN RETURN v_out; END IF;

  -- two visits racing on one key: the loser gets 23505 here, rolls back, and the edge function answers 503 RETRY
  INSERT INTO public.marketplace_cancel_requests (idempotency_key, booking_ids, response) VALUES (p_idempotency_key, v_ids, v_out);

  BEGIN
    SELECT concat_ws(' · ',
             NULLIF((array_agg(b.customer_name ORDER BY b.start_datetime))[1], ''),
             NULLIF(string_agg(b.service_name_snapshot, ', ' ORDER BY b.start_datetime), ''),
             to_char(min(b.date + b.start_time), 'Dy FMDD Mon') || ', ' || lower(to_char(min(b.date + b.start_time), 'FMHH12:MIAM')))
    INTO v_body
    FROM public.bookings b WHERE b.id = ANY (v_done);

    -- recipients = notify_new_online_booking (361)
    INSERT INTO public.notifications (user_id, type, title, body, booking_id)
    SELECT u.id, 'booking_cancelled_by_guest', 'Booking cancelled by guest', v_body,
           (SELECT b.id FROM public.bookings b WHERE b.id = ANY (v_done) ORDER BY b.start_datetime LIMIT 1)
      FROM public.users u
     WHERE u.org_id = v_org
       AND u.is_active
       AND (
         u.role = 'admin'
         OR (
           u.role IN ('manager', 'staff')
           AND (
             (u.role = 'manager' AND u.branch_id = v_branch)
             OR (u.role = 'staff' AND public._user_effective_branch(u.id) = v_branch)
             OR EXISTS (SELECT 1 FROM public.user_branches ub WHERE ub.user_id = u.id AND ub.branch_id = v_branch)
           )
         )
       );
  EXCEPTION WHEN OTHERS THEN
    -- Never let a notification problem fail a customer's cancel.
    RAISE WARNING 'marketplace_cancel_booking: notification failed for booking %: %', v_id, SQLERRM;
  END;

  RETURN v_out;
END;
$fn$;
REVOKE ALL ON FUNCTION public.marketplace_cancel_booking(text, text, text, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_cancel_booking(text, text, text, uuid, timestamptz) TO service_role;

INSERT INTO public.schema_migrations (version, name) VALUES ('519', 'marketplace-cancel-booking') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
