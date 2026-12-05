-- Migration 462: get_bookings_screen takes the Bookings toolbar's filters and applies them in SQL (ZNLY-495 step 3b).
--
-- Migration 457 returned the first 500 rows of the range and left search / team member / service / room / chip / sort to the browser, which then had to
-- page through every remaining row to be right (QS10: never loop a big result in the browser). Now the server does it all and the client never pages:
--   p_q          search: name, booking number, or a phone (spaces, dashes, +977 and a leading 0 ignored), as utils/bookingsList.js matchesBookingSearch
--   p_therapist  a booking with this person among its team (booking_therapists) or as its primary therapist     (matchesFilters)
--   p_service    service_id = p_service
--   p_room       the booking's room, or the room of one of its team members
--   p_view       the view chip: all | done | spa | come | walkin | unpaid | void (same rules as the counts, utils/bookingsList.js inView)
--   p_sort       time (date, HH:MM, booking number) | customer | therapist | amount (date first, then the key, then time: sortBookings)
-- Result:
--   rows    the first p_limit (cap 500) rows of the filtered + chip-filtered + sorted list, from p_offset
--   total   how many rows match all of them (what "Showing 500 of M" counts)
--   counts  the chip cards: computed over the rows matching the search / team / service / room filters but NOT the chip itself (so they stay clickable
--           numbers), i.e. today's behaviour; with no filter they are the true totals for the range (owner decision O2)
-- Everything else (masked source, money rule, roster, rooms, branch hours) is migration 457's. The old 8-argument signature is dropped.
-- Not here: the "Needs you now" filter (Today view only, a single day: it keeps working on the loaded rows).
-- plpgsql, not LANGUAGE sql: a SQL function is planned once with unknown arguments (a generic plan) and was 6x slower here (284 vs 44 ms on 1.3 k rows, far worse on 50 k);
-- plpgsql plans with the real arguments for its first 5 calls per connection and then switches to a GENERIC plan (unknown arguments), which ran the same query
-- for minutes on 50 k rows (the 6th call in a session): SET plan_cache_mode = force_custom_plan keeps every call on a plan made for its own arguments.
-- SECURITY INVOKER, search_path pinned, no table / policy / role change. Idempotent.
-- Reversible: DROP FUNCTION public.get_bookings_screen(uuid, date, date, integer, integer, boolean, date, text, text, uuid, uuid, uuid, text, text); then re-run migration 457.
BEGIN;

DROP FUNCTION IF EXISTS public.get_bookings_screen(uuid, date, date, integer, integer, boolean, date, text);

CREATE OR REPLACE FUNCTION public.get_bookings_screen(
  p_branch_id uuid, p_from date, p_to date,
  p_limit integer DEFAULT 500, p_offset integer DEFAULT 0, p_with_roster boolean DEFAULT false,
  p_today date DEFAULT NULL, p_now_hm text DEFAULT NULL,
  p_q text DEFAULT NULL, p_therapist uuid DEFAULT NULL, p_service uuid DEFAULT NULL, p_room uuid DEFAULT NULL,
  p_view text DEFAULT 'all', p_sort text DEFAULT 'time'
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $$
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
   WHERE NOT (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT r.id FROM f0 r) GROUP BY x.booking_id
  UNION ALL
  SELECT x.booking_id, sum(round(x.amount * 100))::bigint FROM payments_safe x
   WHERE (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT r.id FROM f0 r) GROUP BY x.booking_id
), rsum AS (
  SELECT x.booking_id, sum(round(x.amount * 100))::bigint AS g FROM payment_refunds x
   WHERE NOT (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT r.id FROM f0 r) GROUP BY x.booking_id
  UNION ALL
  SELECT x.booking_id, sum(round(x.amount * 100))::bigint FROM payment_refunds_safe x
   WHERE (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT r.id FROM f0 r) GROUP BY x.booking_id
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
   WHERE NOT (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT g.id FROM pg3 g)
  UNION ALL
  SELECT x.booking_id, x.id, x.amount, x.payment_mode, x.created_at FROM payments_safe x
   WHERE (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT g.id FROM pg3 g)
), ref AS (
  SELECT x.booking_id, x.id, x.amount, x.reason, x.created_at FROM payment_refunds x
   WHERE NOT (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT g.id FROM pg3 g)
  UNION ALL
  SELECT x.booking_id, x.id, x.amount, x.reason, x.created_at FROM payment_refunds_safe x
   WHERE (SELECT public._screen_restricted()) AND x.booking_id IN (SELECT g.id FROM pg3 g)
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

REVOKE ALL ON FUNCTION public.get_bookings_screen(uuid, date, date, integer, integer, boolean, date, text, text, uuid, uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_bookings_screen(uuid, date, date, integer, integer, boolean, date, text, text, uuid, uuid, uuid, text, text) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('462', 'bookings-screen-filters')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
