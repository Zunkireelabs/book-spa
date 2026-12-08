-- Migration 477 (ZNLY-569, speed, child of ZNLY-412): get_bookings_screen works out _screen_restricted() once per call instead of 10 times.
--   PE on prod: one _screen_restricted() costs 2.8-4.7 ms / 712 buffer hits; get_bookings_screen evaluated it 8 times (psum, rsum, pay, ref, each
--   in a table branch and a *_safe branch) and _screen_bookings 2 more (bookings / bookings_safe branch).
--   get_bookings_screen: v_restricted boolean := public._screen_restricted() at the top (the 465 / 466 / 471 shape); the 8 sub-selects read it.
--   _screen_bookings: same signature, same columns; now plpgsql + plan_cache_mode force_custom_plan (CI rule P7: it has a `p_branch_id IS NULL OR`
--   filter; 463 predates the rule) with the same one-variable shape. Its callers (get_bookings_screen, get_calendar_screen) are unchanged;
--   the calendar gets the same saving.
--   Bodies = migration 462 (get_bookings_screen) and 463 (_screen_bookings); only those reads change. Output identical for every role
--   (md5 per role before/after in the ZNLY-569 report). SECURITY INVOKER, search_path, grants unchanged; get_bookings_screen keeps plan_cache_mode.
-- Idempotent: CREATE OR REPLACE. Rollback (manual): re-run get_bookings_screen from migration 462 and _screen_bookings from migration 463.

BEGIN;

CREATE OR REPLACE FUNCTION public._screen_bookings(p_branch_id uuid, p_from date, p_to date)
RETURNS TABLE (
  id uuid, booking_number text, branch_id uuid, room_id uuid, service_id uuid, therapist_id uuid, customer_id uuid,
  customer_name text, customer_email text, customer_phone text, companion_name text, companion_phone text,
  date date, start_time time, end_time time, start_datetime timestamptz, end_datetime timestamptz,
  status booking_status, special_requests text, referred_by text,
  payment_status text, base_amount numeric, discount_amount numeric, final_amount numeric,
  is_locked boolean, booking_group_id uuid, created_by uuid, created_at timestamptz, due_holder_name text,
  referral_source text, referral_source_detail text, cancellation_reason text, gender_preference text,
  acknowledged_at timestamptz, acknowledged_by uuid, is_walk_in boolean, walk_in_label text, visit_id uuid
)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $$
#variable_conflict use_column
DECLARE
  v_restricted boolean := public._screen_restricted();   -- ZNLY-569: once per call (was 2 sub-selects)
BEGIN
  RETURN QUERY
  SELECT b.id, b.booking_number, b.branch_id, b.room_id, b.service_id, b.therapist_id, b.customer_id,
         b.customer_name, b.customer_email, b.customer_phone, b.companion_name, b.companion_phone,
         b.date, b.start_time, b.end_time, b.start_datetime, b.end_datetime, b.status, b.special_requests, b.referred_by,
         b.payment_status, b.base_amount, b.discount_amount, b.final_amount,
         b.is_locked, b.booking_group_id, b.created_by, b.created_at, b.due_holder_name,
         b.referral_source, b.referral_source_detail, b.cancellation_reason, b.gender_preference,
         b.acknowledged_at, b.acknowledged_by, b.is_walk_in, b.walk_in_label, b.visit_id
  FROM bookings b
  WHERE NOT v_restricted AND b.date >= p_from AND b.date <= p_to AND (p_branch_id IS NULL OR b.branch_id = p_branch_id)
  UNION ALL
  SELECT b.id, b.booking_number, b.branch_id, b.room_id, b.service_id, b.therapist_id, b.customer_id,
         b.customer_name, b.customer_email, b.customer_phone, b.companion_name, b.companion_phone,
         b.date, b.start_time, b.end_time, b.start_datetime, b.end_datetime, b.status, b.special_requests, b.referred_by,
         b.payment_status, b.base_amount, b.discount_amount, b.final_amount,
         b.is_locked, b.booking_group_id, b.created_by, b.created_at, b.due_holder_name,
         b.referral_source, b.referral_source_detail, b.cancellation_reason, b.gender_preference,
         b.acknowledged_at, b.acknowledged_by, b.is_walk_in, b.walk_in_label, b.visit_id
  FROM bookings_safe b
  WHERE v_restricted AND b.date >= p_from AND b.date <= p_to AND (p_branch_id IS NULL OR b.branch_id = p_branch_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_bookings_screen(
  p_branch_id uuid, p_from date, p_to date,
  p_limit integer DEFAULT 500, p_offset integer DEFAULT 0, p_with_roster boolean DEFAULT false,
  p_today date DEFAULT NULL, p_now_hm text DEFAULT NULL,
  p_q text DEFAULT NULL, p_therapist uuid DEFAULT NULL, p_service uuid DEFAULT NULL, p_room uuid DEFAULT NULL,
  p_view text DEFAULT 'all', p_sort text DEFAULT 'time'
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $$
DECLARE
  v_restricted boolean := public._screen_restricted();   -- ZNLY-569: once per call (was 8 sub-selects here)
BEGIN
RETURN (
WITH p AS (
  SELECT coalesce(p_today, (now() AT TIME ZONE 'Asia/Kathmandu')::date) AS today,
         coalesce(p_now_hm, to_char(now() AT TIME ZONE 'Asia/Kathmandu', 'HH24:MI')) AS hm,
         greatest(least(coalesce(p_limit, 500), 500), 1) AS lim,
         greatest(coalesce(p_offset, 0), 0) AS off,
         lower(btrim(coalesce(p_q, ''))) AS q,
         public._cd_phone_digits(lower(btrim(coalesce(p_q, '')))) AS qd,
         coalesce(p_view, 'all') AS vw,
         coalesce(p_sort, 'time') AS srt
), rng AS MATERIALIZED (
  SELECT * FROM public._screen_bookings(p_branch_id, p_from, p_to)
), f0 AS MATERIALIZED (
  -- the toolbar filters (not the chip)
  SELECT r.* FROM rng r
  WHERE ((SELECT q FROM p) = ''
         OR strpos(lower(coalesce(r.customer_name, '')), (SELECT q FROM p)) > 0
         OR strpos(lower(coalesce(r.booking_number, '')), (SELECT q FROM p)) > 0
         OR ((SELECT q FROM p) ~ '^[0-9[:space:]+()-]+$' AND (SELECT qd FROM p) <> ''
             AND strpos(public._cd_phone_digits(r.customer_phone), (SELECT qd FROM p)) > 0))
    AND (p_therapist IS NULL OR (EXISTS (SELECT 1 FROM therapists t WHERE t.id = p_therapist)
         AND (r.therapist_id = p_therapist OR EXISTS (SELECT 1 FROM booking_therapists bt WHERE bt.booking_id = r.id AND bt.therapist_id = p_therapist))))
    AND (p_service IS NULL OR r.service_id = p_service)
    AND (p_room IS NULL OR r.room_id = p_room
         OR EXISTS (SELECT 1 FROM booking_therapists bt WHERE bt.booking_id = r.id AND bt.room_id = p_room AND EXISTS (SELECT 1 FROM therapists t2 WHERE t2.id = bt.therapist_id)))
), psum AS (
  -- per-booking sums over the filtered range, for the chips (one hash aggregate each: never a per-row lookup)
  SELECT x.booking_id, sum(round(x.amount * 100))::bigint AS g FROM payments x
   WHERE NOT v_restricted AND x.booking_id IN (SELECT r.id FROM f0 r) GROUP BY x.booking_id
  UNION ALL
  SELECT x.booking_id, sum(round(x.amount * 100))::bigint FROM payments_safe x
   WHERE v_restricted AND x.booking_id IN (SELECT r.id FROM f0 r) GROUP BY x.booking_id
), rsum AS (
  SELECT x.booking_id, sum(round(x.amount * 100))::bigint AS g FROM payment_refunds x
   WHERE NOT v_restricted AND x.booking_id IN (SELECT r.id FROM f0 r) GROUP BY x.booking_id
  UNION ALL
  SELECT x.booking_id, sum(round(x.amount * 100))::bigint FROM payment_refunds_safe x
   WHERE v_restricted AND x.booking_id IN (SELECT r.id FROM f0 r) GROUP BY x.booking_id
), money AS (
  -- paid = payments - refunds in paisa, never below 0 (utils/bookingMoney.js paidPaisa); price = final_amount, else base_amount (transformBooking)
  SELECT r.*,
         round(coalesce(r.final_amount, r.base_amount, 0) * 100)::bigint AS price,
         greatest(coalesce(ps.g, 0) - coalesce(rs.g, 0), 0)::bigint AS paid,
         (r.status IN ('Pending', 'Confirmed')
          AND (r.date > (SELECT today FROM p) OR (r.date = (SELECT today FROM p) AND (r.start_time IS NULL OR to_char(r.start_time, 'HH24:MI') >= (SELECT hm FROM p))))) AS is_come
  FROM f0 r LEFT JOIN psum ps ON ps.booking_id = r.id LEFT JOIN rsum rs ON rs.booking_id = r.id
), counts AS (
  SELECT jsonb_build_object(
    'all', count(*),
    'done', count(*) FILTER (WHERE m.status = 'Completed'),
    'spa', count(*) FILTER (WHERE m.status = 'In-Progress'),
    'come', count(*) FILTER (WHERE m.is_come),
    'walkin', count(*) FILTER (WHERE m.is_walk_in),
    'unpaid', count(*) FILTER (WHERE m.status IN ('Completed', 'In-Progress') AND m.price - m.paid > 0),
    'void', count(*) FILTER (WHERE m.status IN ('Cancelled', 'No Show'))) AS c
  FROM money m
), cf AS (
  -- + the chip
  SELECT m.* FROM money m
  WHERE CASE (SELECT vw FROM p)
          WHEN 'done' THEN m.status = 'Completed'
          WHEN 'spa' THEN m.status = 'In-Progress'
          WHEN 'come' THEN m.is_come
          WHEN 'walkin' THEN m.is_walk_in
          WHEN 'unpaid' THEN m.status IN ('Completed', 'In-Progress') AND m.price - m.paid > 0
          WHEN 'void' THEN m.status IN ('Cancelled', 'No Show')
          ELSE true END
), pg2 AS (
  -- plain sort-key columns (a CASE inside the window's ORDER BY made the "amount" sort run for minutes on 50 k rows)
  SELECT c.*,
    CASE WHEN (SELECT srt FROM p) = 'therapist' THEN
      coalesce(nullif((SELECT t.name FROM booking_therapists bt JOIN therapists t ON t.id = bt.therapist_id WHERE bt.booking_id = c.id ORDER BY bt.start_time, bt.therapist_id LIMIT 1), ''),
               nullif((SELECT t.name FROM therapists t WHERE t.id = c.therapist_id), '')) END AS th_name
  FROM cf c
), pg2k AS (
  SELECT c.*,
    CASE WHEN (SELECT srt FROM p) = 'therapist' AND c.th_name IS NULL THEN 1 ELSE 0 END AS k_null,
    CASE (SELECT srt FROM p) WHEN 'customer' THEN lower(coalesce(c.customer_name, '')) WHEN 'therapist' THEN lower(coalesce(c.th_name, '')) ELSE '' END AS k_str,
    CASE WHEN (SELECT srt FROM p) = 'amount' THEN -round(coalesce(c.final_amount, c.base_amount, 0) * 100)::bigint ELSE 0::bigint END AS k_amt,
    coalesce(to_char(c.start_time, 'HH24:MI'), '') AS k_hm
  FROM pg2 c
), ranked AS (
  -- order = sortBookings: date first, then the key, then HH:MM, then booking number (string order: "C" collation = the JS code-unit compare), then id
  SELECT c.*, row_number() OVER (ORDER BY c.date, c.k_null, c.k_str COLLATE "C", c.k_amt, c.k_hm COLLATE "C", c.booking_number COLLATE "C", c.id) AS rn
  FROM pg2k c
), pg3 AS (
  SELECT g.* FROM ranked g WHERE g.rn > (SELECT off FROM p) AND g.rn <= (SELECT off FROM p) + (SELECT lim FROM p)
), pay AS (
  -- the payment / refund rows of the PAGE only (the embeds): base tables, or the masked views for a restricted login (no-prices: none; own-only: own bookings only)
  SELECT x.booking_id, x.id, x.amount, x.payment_mode, x.created_at FROM payments x
   WHERE NOT v_restricted AND x.booking_id IN (SELECT g.id FROM pg3 g)
  UNION ALL
  SELECT x.booking_id, x.id, x.amount, x.payment_mode, x.created_at FROM payments_safe x
   WHERE v_restricted AND x.booking_id IN (SELECT g.id FROM pg3 g)
), ref AS (
  SELECT x.booking_id, x.id, x.amount, x.reason, x.created_at FROM payment_refunds x
   WHERE NOT v_restricted AND x.booking_id IN (SELECT g.id FROM pg3 g)
  UNION ALL
  SELECT x.booking_id, x.id, x.amount, x.reason, x.created_at FROM payment_refunds_safe x
   WHERE v_restricted AND x.booking_id IN (SELECT g.id FROM pg3 g)
)
SELECT jsonb_build_object(
  'today', (SELECT today FROM p), 'nowHM', (SELECT hm FROM p),
  'total', (SELECT count(*) FROM cf),
  'counts', (SELECT c FROM counts),
  'rows', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', b.id, 'booking_number', b.booking_number, 'branch_id', b.branch_id, 'room_id', b.room_id, 'service_id', b.service_id, 'therapist_id', b.therapist_id,
      'customer_id', b.customer_id, 'customer_name', b.customer_name, 'customer_email', b.customer_email, 'customer_phone', b.customer_phone,
      'companion_name', b.companion_name, 'companion_phone', b.companion_phone, 'date', b.date, 'start_time', b.start_time, 'end_time', b.end_time,
      'status', b.status, 'special_requests', b.special_requests, 'referred_by', b.referred_by, 'payment_status', b.payment_status,
      'base_amount', b.base_amount, 'discount_amount', b.discount_amount, 'final_amount', b.final_amount, 'is_locked', b.is_locked,
      'booking_group_id', b.booking_group_id, 'created_by', b.created_by, 'created_at', b.created_at, 'due_holder_name', b.due_holder_name,
      'referral_source', b.referral_source, 'referral_source_detail', b.referral_source_detail, 'cancellation_reason', b.cancellation_reason,
      'gender_preference', b.gender_preference, 'acknowledged_at', b.acknowledged_at, 'acknowledged_by', b.acknowledged_by,
      'is_walk_in', b.is_walk_in, 'walk_in_label', b.walk_in_label, 'visit_id', b.visit_id,
      'service', (SELECT jsonb_build_object('id', s.id, 'name', s.name, 'duration_minutes', s.duration_minutes) FROM services s WHERE s.id = b.service_id),
      'therapist', (SELECT jsonb_build_object('id', t.id, 'name', t.name, 'gender', t.gender) FROM therapists t WHERE t.id = b.therapist_id),
      'room', (SELECT jsonb_build_object('id', rm.id, 'name', rm.name) FROM rooms rm WHERE rm.id = b.room_id),
      'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'amount', a.amount, 'payment_mode', a.payment_mode, 'created_at', a.created_at) ORDER BY a.created_at, a.id)
                             FROM pay a WHERE a.booking_id = b.id), '[]'::jsonb),
      'payment_refunds', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'amount', f.amount, 'reason', f.reason, 'created_at', f.created_at) ORDER BY f.created_at, f.id)
                                    FROM ref f WHERE f.booking_id = b.id), '[]'::jsonb),
      'booking_therapists', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', bt.therapist_id, 'start_time', bt.start_time, 'end_time', bt.end_time, 'room_id', bt.room_id,
                                        'therapist', (SELECT jsonb_build_object('id', t2.id, 'name', t2.name, 'gender', t2.gender) FROM therapists t2 WHERE t2.id = bt.therapist_id),
                                        'room', (SELECT jsonb_build_object('id', r2.id, 'name', r2.name) FROM rooms r2 WHERE r2.id = bt.room_id))
                                        ORDER BY bt.start_time, bt.therapist_id)
                                      FROM booking_therapists bt WHERE bt.booking_id = b.id), '[]'::jsonb)
    ) ORDER BY b.rn) FROM pg3 b), '[]'::jsonb),
  'branch', (SELECT jsonb_build_object('open_time', br.open_time, 'close_time', br.close_time) FROM branches br WHERE br.id = p_branch_id),
  'rooms', CASE WHEN p_branch_id IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('id', rm.id, 'name', rm.name, 'amenities', rm.amenities, 'floor', rm.floor,
             'capacity', rm.capacity, 'requires_therapist', rm.requires_therapist) ORDER BY rm.name) FROM rooms rm WHERE rm.branch_id = p_branch_id AND rm.is_active), '[]'::jsonb) END,
  'roster', CASE WHEN p_with_roster AND p_branch_id IS NOT NULL THEN jsonb_build_object('eligibility', public.service_eligibility_for_branch(p_branch_id)) END
)
);
END;
$$;

INSERT INTO public.schema_migrations (version, name) VALUES ('477', 'bookings-screen-restricted-once') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
