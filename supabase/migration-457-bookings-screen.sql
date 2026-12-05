-- Migration 457: get_bookings_screen: the Bookings list screen in ONE request (ZNLY-495, ADR section 2.2).
--
--   _screen_bookings(branch, from, to)   the masked source: the bookings the caller may read, from the base table, or from bookings_safe when ANY
--                                        restriction flag is set (_screen_restricted(): own-only, hidden details, hidden prices; ADR 1.3). Returns an
--                                        explicit typed column list (what the list needs), NOT "SETOF bookings_safe": a function typed to a view's row
--                                        type would make a later DROP VIEW (migration 393 style) fail. Function bodies are not dependencies.
--   get_bookings_screen(...)             { today, nowHM, total, counts, rows, branch, rooms, roster? }
--
-- Before: bookings paged 1,000 rows per request + rooms + branch hours + the whole-org service_therapists table (8 pages) = 16 distinct requests.
-- Rows are shaped exactly like the old PostgREST select (booking columns + service / therapist / room / payments / payment_refunds /
-- booking_therapists embeds), so transformBooking is unchanged. Order = date, start_time, id (as before); the page is p_limit rows (cap 500) from p_offset.
-- total and counts are for the WHOLE range, not the loaded page (owner decision O2); counts = the Bookings view chips, same ids as src/utils/bookingsList.js VIEWS:
--   all | done (Completed) | spa (In-Progress) | come (Pending/Confirmed, today-or-later and not past its start) | walkin | unpaid (rendered visit, due > 0) | void.
-- The money rule is the one in utils/bookingMoney.js (paid = payments - refunds, never below 0, in paisa; due = price - paid for a rendered visit),
-- as already mirrored in migration 419. KEEP IN STEP; supabase/tests/znly-495-bookings.sql checks the counts against the client rule.
-- Restricted logins: rows, payments and refunds come from the *_safe views, so a no-prices login has null amounts and no payment rows (its unpaid count is 0, as on
-- screen today), a no-details login has masked names / phones, an own-only login only its own bookings. No waitlist, no product_sale_payments, no combo shares read.
-- p_with_roster (Today view): roster.eligibility = service_eligibility_for_branch (migration 455: per branch, owner decision O3).
--
-- SECURITY INVOKER, search_path pinned, no table / policy / role change. p_branch_id NULL = every branch the caller may read (Overall); a branch that is not
-- theirs gives zero rows (RLS), never an error. p_today / p_now_hm are test overrides; the server's Nepal clock is the default.
-- Idempotent. Reversible: DROP FUNCTION IF EXISTS public.get_bookings_screen(uuid, date, date, integer, integer, boolean, date, text);
--                         DROP FUNCTION IF EXISTS public._screen_bookings(uuid, date, date);
BEGIN;

CREATE OR REPLACE FUNCTION public._screen_bookings(p_branch_id uuid, p_from date, p_to date)
RETURNS TABLE (
  id uuid, booking_number text, branch_id uuid, room_id uuid, service_id uuid, therapist_id uuid, customer_id uuid,
  customer_name text, customer_email text, customer_phone text, companion_name text, companion_phone text,
  date date, start_time time, end_time time, status booking_status, special_requests text, referred_by text,
  payment_status text, base_amount numeric, discount_amount numeric, final_amount numeric,
  is_locked boolean, booking_group_id uuid, created_by uuid, created_at timestamptz, due_holder_name text,
  referral_source text, referral_source_detail text, cancellation_reason text, gender_preference text,
  acknowledged_at timestamptz, acknowledged_by uuid, is_walk_in boolean, walk_in_label text, visit_id uuid
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
  SELECT b.id, b.booking_number, b.branch_id, b.room_id, b.service_id, b.therapist_id, b.customer_id,
         b.customer_name, b.customer_email, b.customer_phone, b.companion_name, b.companion_phone,
         b.date, b.start_time, b.end_time, b.status, b.special_requests, b.referred_by,
         b.payment_status, b.base_amount, b.discount_amount, b.final_amount,
         b.is_locked, b.booking_group_id, b.created_by, b.created_at, b.due_holder_name,
         b.referral_source, b.referral_source_detail, b.cancellation_reason, b.gender_preference,
         b.acknowledged_at, b.acknowledged_by, b.is_walk_in, b.walk_in_label, b.visit_id
  FROM bookings b
  WHERE NOT (SELECT public._screen_restricted()) AND b.date >= p_from AND b.date <= p_to AND (p_branch_id IS NULL OR b.branch_id = p_branch_id)
  UNION ALL
  SELECT b.id, b.booking_number, b.branch_id, b.room_id, b.service_id, b.therapist_id, b.customer_id,
         b.customer_name, b.customer_email, b.customer_phone, b.companion_name, b.companion_phone,
         b.date, b.start_time, b.end_time, b.status, b.special_requests, b.referred_by,
         b.payment_status, b.base_amount, b.discount_amount, b.final_amount,
         b.is_locked, b.booking_group_id, b.created_by, b.created_at, b.due_holder_name,
         b.referral_source, b.referral_source_detail, b.cancellation_reason, b.gender_preference,
         b.acknowledged_at, b.acknowledged_by, b.is_walk_in, b.walk_in_label, b.visit_id
  FROM bookings_safe b
  WHERE (SELECT public._screen_restricted()) AND b.date >= p_from AND b.date <= p_to AND (p_branch_id IS NULL OR b.branch_id = p_branch_id);
$$;

CREATE OR REPLACE FUNCTION public.get_bookings_screen(
  p_branch_id uuid, p_from date, p_to date,
  p_limit integer DEFAULT 500, p_offset integer DEFAULT 0, p_with_roster boolean DEFAULT false,
  p_today date DEFAULT NULL, p_now_hm text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
WITH p AS (
  SELECT coalesce(p_today, (now() AT TIME ZONE 'Asia/Kathmandu')::date) AS today,
         coalesce(p_now_hm, to_char(now() AT TIME ZONE 'Asia/Kathmandu', 'HH24:MI')) AS hm,
         greatest(least(coalesce(p_limit, 500), 500), 1) AS lim,
         greatest(coalesce(p_offset, 0), 0) AS off
), rng AS MATERIALIZED (
  SELECT * FROM public._screen_bookings(p_branch_id, p_from, p_to)
), psum AS (
  -- per-booking sums over the WHOLE range, for the counts (one hash aggregate each: never a per-row lookup)
  SELECT x.booking_id, sum(round(x.amount * 100))::bigint AS g FROM payments x
   WHERE NOT (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT r.id FROM rng r) GROUP BY x.booking_id
  UNION ALL
  SELECT x.booking_id, sum(round(x.amount * 100))::bigint FROM payments_safe x
   WHERE (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT r.id FROM rng r) GROUP BY x.booking_id
), rsum AS (
  SELECT x.booking_id, sum(round(x.amount * 100))::bigint AS g FROM payment_refunds x
   WHERE NOT (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT r.id FROM rng r) GROUP BY x.booking_id
  UNION ALL
  SELECT x.booking_id, sum(round(x.amount * 100))::bigint FROM payment_refunds_safe x
   WHERE (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT r.id FROM rng r) GROUP BY x.booking_id
), money AS (
  -- paid = payments - refunds in paisa, never below 0 (utils/bookingMoney.js paidPaisa); price = final_amount, else base_amount (transformBooking)
  SELECT r.id, r.status, r.date, r.start_time, r.is_walk_in,
         round(coalesce(r.final_amount, r.base_amount, 0) * 100)::bigint AS price,
         greatest(coalesce(ps.g, 0) - coalesce(rs.g, 0), 0)::bigint AS paid
  FROM rng r LEFT JOIN psum ps ON ps.booking_id = r.id LEFT JOIN rsum rs ON rs.booking_id = r.id
), counts AS (
  SELECT jsonb_build_object(
    'all', count(*),
    'done', count(*) FILTER (WHERE m.status = 'Completed'),
    'spa', count(*) FILTER (WHERE m.status = 'In-Progress'),
    'come', count(*) FILTER (WHERE m.status IN ('Pending', 'Confirmed')
                             AND (m.date > (SELECT today FROM p) OR (m.date = (SELECT today FROM p) AND (m.start_time IS NULL OR to_char(m.start_time, 'HH24:MI') >= (SELECT hm FROM p))))),
    'walkin', count(*) FILTER (WHERE m.is_walk_in),
    'unpaid', count(*) FILTER (WHERE m.status IN ('Completed', 'In-Progress') AND m.price - m.paid > 0),
    'void', count(*) FILTER (WHERE m.status IN ('Cancelled', 'No Show'))) AS c
  FROM money m
), pg AS (
  SELECT r.* FROM rng r ORDER BY r.date, r.start_time, r.id LIMIT (SELECT lim FROM p) OFFSET (SELECT off FROM p)
), pay AS (
  -- the payment / refund rows of the PAGE only (the embeds): base tables, or the masked views for a restricted login (no-prices: none; own-only: own bookings only)
  SELECT x.booking_id, x.id, x.amount, x.payment_mode, x.created_at FROM payments x
   WHERE NOT (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT g.id FROM pg g)
  UNION ALL
  SELECT x.booking_id, x.id, x.amount, x.payment_mode, x.created_at FROM payments_safe x
   WHERE (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT g.id FROM pg g)
), ref AS (
  SELECT x.booking_id, x.id, x.amount, x.reason, x.created_at FROM payment_refunds x
   WHERE NOT (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT g.id FROM pg g)
  UNION ALL
  SELECT x.booking_id, x.id, x.amount, x.reason, x.created_at FROM payment_refunds_safe x
   WHERE (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT g.id FROM pg g)
)
SELECT jsonb_build_object(
  'today', (SELECT today FROM p), 'nowHM', (SELECT hm FROM p),
  'total', (SELECT count(*) FROM rng),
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
    ) ORDER BY b.date, b.start_time, b.id) FROM pg b), '[]'::jsonb),
  'branch', (SELECT jsonb_build_object('open_time', br.open_time, 'close_time', br.close_time) FROM branches br WHERE br.id = p_branch_id),
  'rooms', CASE WHEN p_branch_id IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('id', rm.id, 'name', rm.name, 'amenities', rm.amenities, 'floor', rm.floor,
             'capacity', rm.capacity, 'requires_therapist', rm.requires_therapist) ORDER BY rm.name) FROM rooms rm WHERE rm.branch_id = p_branch_id AND rm.is_active), '[]'::jsonb) END,
  'roster', CASE WHEN p_with_roster AND p_branch_id IS NOT NULL THEN jsonb_build_object('eligibility', public.service_eligibility_for_branch(p_branch_id)) END
);
$$;

REVOKE ALL ON FUNCTION public._screen_bookings(uuid, date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_bookings_screen(uuid, date, date, integer, integer, boolean, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._screen_bookings(uuid, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_bookings_screen(uuid, date, date, integer, integer, boolean, date, text) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('457', 'bookings-screen')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
