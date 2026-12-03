-- ZNLY-383 / ZNLY-386: EXPLAIN (ANALYZE, BUFFERS) before/after on a bulk-seeded copy, always ROLLBACK. LOCAL DB ONLY.
--   psql "$DB" -X -v ON_ERROR_STOP=1 -f scripts/perf/explain-payments-rls.sql
-- Seeds 40k bookings (+~24k payments) in the smoke org, measures as admin and staff: payments by 150 booking ids, bookings_safe for one day,
-- payment_refunds list; applies migration 445 (and 446 when -v m446=1) in the same transaction; measures again.
\set ON_ERROR_STOP on
\timing off
BEGIN;
ALTER TABLE public.bookings DROP CONSTRAINT excl_therapist_overlap;
SET LOCAL session_replication_role = replica;
INSERT INTO public.bookings
SELECT (json_populate_record(NULL::public.bookings, (row_to_json(t)::jsonb || jsonb_build_object(
  'id', gen_random_uuid(), 'booking_number', 'EQX-' || g, 'branch_id', CASE WHEN g % 4 = 0 THEN 'f495ef5b-b8a7-470c-b81a-e022c7b27ead' ELSE t.branch_id END,
  'created_at', (now() - g * interval '1 minute'), 'date', (current_date + (g % 120) - 60), 'start_datetime', ((current_date + (g % 120) - 60)::timestamp + interval '10 hours' + (g % 8) * interval '1 hour') AT TIME ZONE 'UTC',
  'end_datetime', ((current_date + (g % 120) - 60)::timestamp + interval '11 hours' + (g % 8) * interval '1 hour') AT TIME ZONE 'UTC',
  'therapist_id', NULL, 'room_id', NULL, 'client_request_id', NULL, 'visit_id', NULL, 'customer_id', NULL, 'booking_group_id', NULL, 'payment_status', 'paid', 'is_locked', false))::json)).*
FROM (SELECT * FROM public.bookings WHERE branch_id = 'b0000000-0000-0000-0000-000000000001' ORDER BY id LIMIT 1) t, generate_series(1, 40000) g;
INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by)
SELECT id, 100, 'cash', 'a0000000-0000-0000-0000-0000000000a1' FROM public.bookings WHERE booking_number LIKE 'EQX-%' AND right(booking_number, 1) IN ('1','2','3','4','5','6');
INSERT INTO public.payment_refunds (booking_id, org_id, amount, refunded_by, reason)
SELECT id, '00000000-0000-0000-0000-000000000001', 1, 'a0000000-0000-0000-0000-0000000000a1', 'x' FROM public.bookings WHERE booking_number LIKE 'EQX-%' AND right(booking_number, 3) = '007';
UPDATE public.bookings SET therapist_id='d0000000-0000-0000-0000-000000000001' WHERE booking_number LIKE 'EQX-%' AND right(booking_number,2) IN ('01') AND branch_id='b0000000-0000-0000-0000-000000000001';
SET LOCAL session_replication_role = origin;
ANALYZE public.bookings; ANALYZE public.payments; ANALYZE public.payment_refunds;
CREATE TEMP TABLE ids150 AS SELECT id FROM public.bookings WHERE booking_number LIKE 'EQX-%' ORDER BY booking_number LIMIT 150;
GRANT SELECT ON ids150 TO authenticated;
SELECT (SELECT count(*) FROM public.bookings) AS bookings, (SELECT count(*) FROM public.payments) AS payments, (SELECT count(*) FROM public.payment_refunds) AS refunds;



-- ZNLY-469 gate: equivalence + negatives + masking for migration 450. LOCAL DB ONLY. Run from the repo root:
--   psql "$DB" -X -v ON_ERROR_STOP=1 -f scripts/perf/equivalence-negatives-469.sql   (seeds ~40k bookings, applies 445/446/450 inside one transaction, ROLLBACK at the end)
-- Expected: section 0 all true, section 1 lost = 0 / gained = 0 / content_diff = 0, section 2 TOTAL violations = 0, section 3 masked rows for hides-details/prices logins.
-- ---- extra seeds: refunds/tips/product sales on own (…01) and other (…02) bookings, a multi-therapist booking, manager with 2 branches
SET LOCAL session_replication_role = replica;
INSERT INTO public.payment_refunds (booking_id, org_id, amount, refunded_by, reason)
SELECT id, '00000000-0000-0000-0000-000000000001', 1, 'a0000000-0000-0000-0000-0000000000a1', 'x' FROM public.bookings WHERE booking_number LIKE 'EQX-%' AND right(booking_number,3) IN ('001','002') AND branch_id='b0000000-0000-0000-0000-000000000001';
INSERT INTO public.booking_tips (booking_id, amount, recorded_by)
SELECT id, 5, 'a0000000-0000-0000-0000-0000000000a1' FROM public.bookings WHERE booking_number LIKE 'EQX-%' AND right(booking_number,3) IN ('001','002') AND branch_id='b0000000-0000-0000-0000-000000000001';
INSERT INTO public.product_sales SELECT (json_populate_record(NULL::public.product_sales, (row_to_json(t)::jsonb || jsonb_build_object('id', gen_random_uuid(), 'booking_id', b.id, 'org_id','00000000-0000-0000-0000-000000000001','branch_id','b0000000-0000-0000-0000-000000000001'))::json)).*
  FROM (SELECT * FROM public.product_sales LIMIT 1) t, (SELECT id FROM public.bookings WHERE booking_number LIKE 'EQX-%' AND right(booking_number,3) IN ('001','002') AND branch_id='b0000000-0000-0000-0000-000000000001') b;
INSERT INTO public.product_sale_payments SELECT (json_populate_record(NULL::public.product_sale_payments, (row_to_json(t)::jsonb || jsonb_build_object('id', gen_random_uuid(), 'sale_id', ps.id, 'org_id','00000000-0000-0000-0000-000000000001'))::json)).*
  FROM (SELECT * FROM public.product_sale_payments LIMIT 1) t, (SELECT id FROM public.product_sales WHERE booking_id IS NOT NULL AND org_id='00000000-0000-0000-0000-000000000001') ps;
-- a2's therapist (d..01) also on a booking owned by a3's therapist (d..03), and vice versa: multi-therapist cases
UPDATE public.bookings SET therapist_id='d0000000-0000-0000-0000-000000000003' WHERE booking_number IN ('EQX-1301','EQX-2401');
INSERT INTO public.booking_therapists (booking_id, therapist_id) SELECT id,'d0000000-0000-0000-0000-000000000001' FROM public.bookings WHERE booking_number = 'EQX-1301';
INSERT INTO public.booking_therapists (booking_id, therapist_id) SELECT id,'d0000000-0000-0000-0000-000000000003' FROM public.bookings WHERE booking_number = 'EQX-1';
SET LOCAL session_replication_role = origin;
INSERT INTO public.user_branches (user_id, branch_id) VALUES ('b983e8da-36b6-401c-bfdf-120c4dfb344c','f495ef5b-b8a7-470c-b81a-e022c7b27ead') ON CONFLICT DO NOTHING;
UPDATE public.users SET calendar_visibility='own_view' WHERE id IN ('a0000000-0000-0000-0000-0000000000a2','e367f5ae-c068-426a-a5b7-da02dad4dd1a');
UPDATE public.users SET calendar_visibility='own', can_view_prices=false WHERE id='a0000000-0000-0000-0000-0000000000a3';
UPDATE public.users SET can_view_customer_details=false WHERE id='0cd6e34d-2e77-4eeb-8579-8456dc124741';
ANALYZE public.bookings; ANALYZE public.payments;

CREATE TEMP TABLE people (label text, uid uuid);
INSERT INTO people VALUES ('admin','a0000000-0000-0000-0000-0000000000a1'),('manager 2 branches','b983e8da-36b6-401c-bfdf-120c4dfb344c'),('admin_viewer','e83b61fd-ed63-44c8-b249-e559943998bb'),
 ('own-only staff a2 (prices ok)','a0000000-0000-0000-0000-0000000000a2'),('own-only staff a3 (hides prices)','a0000000-0000-0000-0000-0000000000a3'),
 ('hides-details staff','0cd6e34d-2e77-4eeb-8579-8456dc124741'),('other-org admin','6976ae32-0511-4428-a72b-c5293d9c2cf1'),('other-org own-only staff','e367f5ae-c068-426a-a5b7-da02dad4dd1a');
CREATE TEMP TABLE snap (phase text, uid uuid, tbl text, id text, h text);
GRANT ALL ON snap TO authenticated;
CREATE FUNCTION pg_temp.take(p_phase text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE w record; t text;
BEGIN
  FOR w IN SELECT * FROM people LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', w.uid, 'role', 'authenticated')::text, true);
    FOREACH t IN ARRAY ARRAY['payments','payment_refunds','booking_tips','product_sales','product_sale_payments','bookings','bookings_safe'] LOOP
      SET LOCAL ROLE authenticated;
      EXECUTE format('INSERT INTO snap SELECT %L, %L::uuid, %L, x.id::text, md5(x::text) FROM public.%I x', p_phase, w.uid, t, t);
      RESET ROLE;
    END LOOP;
  END LOOP;
END $f$;
\set mig445 `sed '/^BEGIN;$/d;/^COMMIT;$/d' supabase/migration-445-payments-rls-inline-access.sql`
SELECT :'mig445' \gexec
\set mig446 `sed '/^BEGIN;$/d;/^COMMIT;$/d' supabase/migration-446-refunds-rls-follow-payments.sql`
SELECT :'mig446' \gexec
SELECT pg_temp.take('before');

-- ---- migration 450 itself, applied TWICE (idempotency); bookings_safe options/grants/columns compared around it
CREATE TEMP TABLE bs_before AS SELECT c.reloptions::text AS opts, c.relowner::regrole::text AS owner, c.relacl::text AS acl,
  (SELECT string_agg(attname||':'||format_type(atttypid,atttypmod), ',' ORDER BY attnum) FROM pg_attribute WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped) AS cols
  FROM pg_class c WHERE c.oid='public.bookings_safe'::regclass;
\set mig450 `sed '/^BEGIN;$/d;/^COMMIT;$/d' supabase/migration-450-payments-rls-exists-own-view.sql`
SELECT :'mig450' \gexec
SELECT :'mig450' \gexec
\echo '=== 0. bookings_safe + own_bookings_v: options / owner / grants / columns unchanged (all must be true)'
SELECT (a.opts IS NOT DISTINCT FROM b.opts) AS reloptions_same, (a.owner = b.owner) AS owner_same, (a.acl = b.acl) AS grants_same, (a.cols = b.cols) AS columns_same
FROM bs_before b, (SELECT c.reloptions::text AS opts, c.relowner::regrole::text AS owner, c.relacl::text AS acl,
  (SELECT string_agg(attname||':'||format_type(atttypid,atttypmod), ',' ORDER BY attnum) FROM pg_attribute WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped) AS cols FROM pg_class c WHERE c.oid='public.bookings_safe'::regclass) a;
SELECT relname, relacl FROM pg_class WHERE oid IN ('private.own_bookings_v'::regclass,'private.accessible_bookings_v'::regclass);
SELECT 'still defined' AS fns, count(*) FROM pg_proc WHERE proname IN ('caller_own_booking_ids','caller_visible_booking_ids','accessible_booking_ids');
SELECT version FROM public.schema_migrations WHERE version='450';
SELECT pg_temp.take('after');

\echo '=== 1. EQUIVALENCE: rows visible per person/table, before vs after (n_before, n_after, ids only in one side, rows whose content hash differs = masking/columns)'
SELECT p.label, s.tbl,
  count(*) FILTER (WHERE b.id IS NOT NULL) AS n_before, count(*) FILTER (WHERE a.id IS NOT NULL) AS n_after,
  count(*) FILTER (WHERE a.id IS NULL) AS lost, count(*) FILTER (WHERE b.id IS NULL) AS gained,
  count(*) FILTER (WHERE a.id IS NOT NULL AND b.id IS NOT NULL AND a.h <> b.h) AS content_diff
FROM (SELECT DISTINCT uid, tbl, id FROM snap) s
JOIN people p USING (uid)
LEFT JOIN snap b ON b.phase='before' AND (b.uid,b.tbl,b.id)=(s.uid,s.tbl,s.id)
LEFT JOIN snap a ON a.phase='after'  AND (a.uid,a.tbl,a.id)=(s.uid,s.tbl,s.id)
GROUP BY p.label, s.tbl ORDER BY p.label, s.tbl;

\echo '=== 2. NEGATIVES (AFTER phase): every count must be 0 (violating rows visible)'
CREATE TEMP TABLE neg AS
WITH u AS (SELECT p.label, p.uid, us.org_id, us.role, us.branch_id,
    ARRAY(SELECT branch_id FROM public.user_branches WHERE user_id=us.id) || us.branch_id AS branches,
    (SELECT t.id FROM public.therapists t WHERE t.user_id=us.id) AS th,
    us.calendar_visibility IN ('own','own_view') AND us.role NOT IN ('manager','admin') AS own_only
  FROM people p JOIN public.users us ON us.id=p.uid),
 vis AS (SELECT s.uid, s.tbl, s.id::uuid AS id FROM snap s WHERE s.phase='after' AND s.tbl IN ('payments','payment_refunds','booking_tips','bookings','bookings_safe')),
 bk AS (SELECT v.uid, v.tbl, v.id AS vid, CASE WHEN v.tbl IN ('bookings','bookings_safe') THEN v.id ELSE
          (CASE v.tbl WHEN 'payments' THEN (SELECT booking_id FROM public.payments WHERE id=v.id) WHEN 'payment_refunds' THEN (SELECT booking_id FROM public.payment_refunds WHERE id=v.id) ELSE (SELECT booking_id FROM public.booking_tips WHERE id=v.id) END) END AS booking_id FROM vis v)
SELECT u.label, bk.tbl,
  count(*) FILTER (WHERE br.org_id <> u.org_id) AS other_org_rows,
  count(*) FILTER (WHERE u.role IN ('manager','staff') AND NOT (b.branch_id = ANY (u.branches))) AS other_branch_rows,
  count(*) FILTER (WHERE u.own_only AND b.therapist_id IS DISTINCT FROM u.th AND NOT EXISTS (SELECT 1 FROM public.booking_therapists bt WHERE bt.booking_id=b.id AND bt.therapist_id=u.th)) AS other_therapist_rows,
  count(*) AS visible
FROM bk JOIN u USING (uid) JOIN public.bookings b ON b.id = bk.booking_id JOIN public.branches br ON br.id=b.branch_id
GROUP BY u.label, bk.tbl ORDER BY 1,2;
SELECT * FROM neg;
SELECT 'TOTAL violations' AS check, sum(other_org_rows + other_branch_rows + other_therapist_rows) FROM neg;

\echo '=== 3. MASKING really exercised (AFTER): per person, rows in bookings_safe and how many have email/price NULL, name masked'
CREATE TEMP TABLE mask (label text, n bigint, email_null bigint, price_null bigint, name_masked bigint);
GRANT ALL ON mask TO authenticated;
DO $x$ DECLARE w record; BEGIN
  FOR w IN SELECT * FROM people LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', w.uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    INSERT INTO mask SELECT w.label, count(*), count(*) FILTER (WHERE customer_email IS NULL), count(*) FILTER (WHERE final_amount IS NULL), count(*) FILTER (WHERE customer_name ~ '^[^ ]+ [A-Z]\.$') FROM public.bookings_safe;
    RESET ROLE;
  END LOOP; END $x$;
SELECT * FROM mask ORDER BY 1;
ROLLBACK;
