-- ZNLY-383 / ZNLY-386: EXPLAIN (ANALYZE, BUFFERS) before/after on a bulk-seeded copy, always ROLLBACK. LOCAL DB ONLY.
--   psql "$DB" -X -v ON_ERROR_STOP=1 -f scripts/perf/explain-payments-rls.sql
-- Seeds 40k bookings (+~24k payments) in the smoke org, measures as admin and staff: payments by 150 booking ids, bookings_safe for one day,
-- payment_refunds list; applies migration 445 (and 446 when -v m446=1) in the same transaction; measures again.
\set ON_ERROR_STOP on
\timing off
BEGIN;
SET LOCAL session_replication_role = replica;
INSERT INTO public.bookings
SELECT (json_populate_record(NULL::public.bookings, (row_to_json(t)::jsonb || jsonb_build_object(
  'id', gen_random_uuid(), 'booking_number', 'EQX-' || g, 'branch_id', CASE WHEN g % 4 = 0 THEN 'f495ef5b-b8a7-470c-b81a-e022c7b27ead' ELSE t.branch_id END,
  'date', (current_date + (g % 120) - 60), 'start_datetime', ((current_date + (g % 120) - 60)::timestamp + interval '10 hours' + (g % 8) * interval '1 hour') AT TIME ZONE 'UTC',
  'end_datetime', ((current_date + (g % 120) - 60)::timestamp + interval '11 hours' + (g % 8) * interval '1 hour') AT TIME ZONE 'UTC',
  'therapist_id', NULL, 'room_id', NULL, 'client_request_id', NULL, 'visit_id', NULL, 'customer_id', NULL, 'booking_group_id', NULL, 'payment_status', 'paid', 'is_locked', false))::json)).*
FROM (SELECT * FROM public.bookings WHERE branch_id = 'b0000000-0000-0000-0000-000000000001' ORDER BY id LIMIT 1) t, generate_series(1, 40000) g;
INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by)
SELECT id, 100, 'cash', 'a0000000-0000-0000-0000-0000000000a1' FROM public.bookings WHERE booking_number LIKE 'EQX-%' AND right(booking_number, 1) IN ('1','2','3','4','5','6');
INSERT INTO public.payment_refunds (booking_id, org_id, amount, refunded_by, reason)
SELECT id, '00000000-0000-0000-0000-000000000001', 1, 'a0000000-0000-0000-0000-0000000000a1', 'x' FROM public.bookings WHERE booking_number LIKE 'EQX-%' AND right(booking_number, 3) = '007';
SET LOCAL session_replication_role = origin;
ANALYZE public.bookings; ANALYZE public.payments; ANALYZE public.payment_refunds;
CREATE TEMP TABLE ids150 AS SELECT id FROM public.bookings WHERE booking_number LIKE 'EQX-%' ORDER BY booking_number LIMIT 150;
GRANT SELECT ON ids150 TO authenticated;
SELECT (SELECT count(*) FROM public.bookings) AS bookings, (SELECT count(*) FROM public.payments) AS payments, (SELECT count(*) FROM public.payment_refunds) AS refunds;

CREATE TEMP TABLE m (phase text, who text, q text, ms numeric, buffers bigint);
GRANT ALL ON m TO authenticated;
CREATE FUNCTION pg_temp.run(p_phase text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE w record; q record; j json; t numeric; b bigint;
BEGIN
  FOR w IN SELECT * FROM (VALUES ('admin','a0000000-0000-0000-0000-0000000000a1'),('staff','a0000000-0000-0000-0000-0000000000a2')) v(who,uid) LOOP
    FOR q IN SELECT * FROM (VALUES
      ('payments by 150 booking ids', 'SELECT id FROM public.payments WHERE booking_id IN (SELECT id FROM ids150)'),
      ('bookings_safe, one day', 'SELECT * FROM public.bookings_safe WHERE date = current_date AND branch_id = ''b0000000-0000-0000-0000-000000000001'''),
      ('payment_refunds list', 'SELECT * FROM public.payment_refunds ORDER BY created_at DESC LIMIT 100')) v(name,sql) LOOP
      PERFORM set_config('request.jwt.claims', json_build_object('sub', w.uid, 'role', 'authenticated')::text, true);
      SET LOCAL ROLE authenticated;
      EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || q.sql INTO j;
      RESET ROLE;
      t := (j->0->>'Execution Time')::numeric + (j->0->>'Planning Time')::numeric;
      b := coalesce((j->0->'Plan'->>'Shared Hit Blocks')::bigint,0) + coalesce((j->0->'Plan'->>'Shared Read Blocks')::bigint,0);
      INSERT INTO m VALUES (p_phase, w.who, q.name, round(t,1), b);
    END LOOP;
  END LOOP;
END $f$;
SELECT pg_temp.run('before');
SELECT pg_temp.run('before');  -- second pass = warm cache; the table keeps both, the report below takes the later row
\set mig445 `sed '/^BEGIN;$/d;/^COMMIT;$/d' supabase/migration-445-payments-rls-inline-access.sql`
SELECT :'mig445' \gexec
\if :{?m446}
\set mig446 `sed '/^BEGIN;$/d;/^COMMIT;$/d' supabase/migration-446-refunds-rls-follow-payments.sql`
SELECT :'mig446' \gexec
\endif
SELECT pg_temp.run('after');
SELECT pg_temp.run('after');
SELECT b.who, b.q, b.ms AS ms_before, a.ms AS ms_after, b.buffers AS buf_before, a.buffers AS buf_after, round(b.ms / nullif(a.ms,0), 1) AS x_faster
FROM (SELECT DISTINCT ON (who, q) * FROM (SELECT *, row_number() OVER () rn FROM m WHERE phase = 'before') s ORDER BY who, q, rn DESC) b
JOIN (SELECT DISTINCT ON (who, q) * FROM (SELECT *, row_number() OVER () rn FROM m WHERE phase = 'after') s ORDER BY who, q, rn DESC) a USING (who, q)
ORDER BY who, q;
ROLLBACK;
