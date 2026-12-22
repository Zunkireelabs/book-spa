-- ZNLY-807: EXPLAIN (ANALYZE, BUFFERS) of the reads behind "where a moved booking came from", on a bulk-seeded copy, always ROLLBACK. LOCAL DB ONLY.
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p <db port> -U postgres -d postgres -X -v ON_ERROR_STOP=1 -f scripts/perf/explain-807.sql
-- Seeds 12,000 bookings of which 4,000 are customer-moved old rows (moved_to_id set), +12,000 notifications for the admin, then runs the 4 reads as the admin login (RLS on).
\set ON_ERROR_STOP on
\timing off
BEGIN;
ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS excl_therapist_overlap;
SET LOCAL session_replication_role = replica;
CREATE TEMP TABLE ids AS SELECT g, gen_random_uuid() AS nid FROM generate_series(1, 12000) g;
CREATE TEMP TABLE tpl AS SELECT * FROM public.bookings WHERE customer_name = 'Alice Rai' AND status = 'Pending' LIMIT 1;
-- 12,000 "new" rows (created_by NULL = online / customer move)
INSERT INTO public.bookings
SELECT (json_populate_record(NULL::public.bookings, (row_to_json(t)::jsonb || jsonb_build_object(
  'id', i.nid, 'booking_number', 'EQ807-N-' || i.g, 'created_at', now() - i.g * interval '1 minute', 'date', current_date + (i.g % 120) - 60,
  'start_datetime', ((current_date + (i.g % 120) - 60)::timestamp + interval '10 hours') AT TIME ZONE 'UTC', 'end_datetime', ((current_date + (i.g % 120) - 60)::timestamp + interval '11 hours') AT TIME ZONE 'UTC',
  'therapist_id', NULL, 'room_id', NULL, 'client_request_id', NULL, 'visit_id', NULL, 'customer_id', NULL, 'booking_group_id', NULL, 'moved_to_id', NULL, 'cancellation_reason', NULL, 'is_locked', false))::json)).*
FROM tpl t, ids i;
-- 4,000 old rows that point at the first 4,000 new ones (customer moves)
INSERT INTO public.bookings
SELECT (json_populate_record(NULL::public.bookings, (row_to_json(t)::jsonb || jsonb_build_object(
  'id', gen_random_uuid(), 'booking_number', 'EQ807-O-' || i.g, 'status', 'Cancelled', 'cancellation_reason', 'Rescheduled by customer on Zennly', 'moved_to_id', i.nid,
  'created_at', now() - i.g * interval '1 minute' - interval '1 day', 'date', current_date + (i.g % 120) - 61,
  'start_datetime', ((current_date + (i.g % 120) - 61)::timestamp + interval '10 hours') AT TIME ZONE 'UTC', 'end_datetime', ((current_date + (i.g % 120) - 61)::timestamp + interval '11 hours') AT TIME ZONE 'UTC',
  'therapist_id', NULL, 'room_id', NULL, 'client_request_id', NULL, 'visit_id', NULL, 'customer_id', NULL, 'booking_group_id', NULL, 'is_locked', false))::json)).*
FROM tpl t, ids i WHERE i.g <= 4000;
INSERT INTO public.notifications (user_id, type, title, body, booking_id, created_at)
SELECT 'b0620000-0000-0000-0000-000000000101', CASE WHEN i.g % 5 = 0 THEN 'booking_cancelled_by_guest' ELSE 'new_online_booking' END, 'x', 'x', i.nid, now() - i.g * interval '2 minute' FROM ids i;
SET LOCAL session_replication_role = origin;
ANALYZE public.bookings; ANALYZE public.notifications;
SELECT (SELECT count(*) FROM public.bookings) AS bookings, (SELECT count(*) FROM public.bookings WHERE moved_to_id IS NOT NULL) AS moved, (SELECT count(*) FROM public.notifications) AS notifications;
CREATE TEMP TABLE pick AS SELECT nid FROM ids WHERE g BETWEEN 100 AND 129;      -- 30 new rows with an old row (an inbox page of 30)
CREATE TEMP TABLE pick1 AS SELECT nid FROM ids WHERE g = 250;
CREATE TEMP TABLE pickold AS SELECT id FROM public.bookings WHERE booking_number = 'EQ807-O-250';
GRANT SELECT ON pick, pick1, pickold, tpl TO authenticated;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0620000-0000-0000-0000-000000000101","role":"authenticated"}', true);

\echo '== R1 panel "from" read: the customer-moved row whose moved_to_id = this booking (limit 1)'
EXPLAIN (ANALYZE, BUFFERS) SELECT id, booking_number, date, start_time, created_at FROM public.bookings WHERE moved_to_id = (SELECT nid FROM pick1) AND cancellation_reason = 'Rescheduled by customer on Zennly' LIMIT 1;
\echo '== R2 panel "to" read: by id'
EXPLAIN (ANALYZE, BUFFERS) SELECT id, booking_number, date, start_time, created_at FROM public.bookings WHERE id = (SELECT nid FROM pick1);
\echo '== R3 inbox page, 30 "Customer rescheduled" items: old rows by moved_to_id in (...)'
EXPLAIN (ANALYZE, BUFFERS) SELECT moved_to_id, date, start_time FROM public.bookings WHERE moved_to_id IN (SELECT nid FROM pick) AND cancellation_reason = 'Rescheduled by customer on Zennly';
\echo '== R4 inbox page, 30 old "New online booking" items: the new rows by id'
EXPLAIN (ANALYZE, BUFFERS) SELECT id, created_at FROM public.bookings WHERE id IN (SELECT nid FROM pick);
\echo '== R5 inbox page, guest-cancel items: their own cancel notification (this user, this window)'
EXPLAIN (ANALYZE, BUFFERS) SELECT booking_id, created_at FROM public.notifications WHERE type = 'booking_cancelled_by_guest' AND booking_id IN (SELECT nid FROM pick) AND created_at >= now() - interval '2 day' AND user_id = 'b0620000-0000-0000-0000-000000000101';
ROLLBACK;
