-- ZNLY-470: equivalence + timing for migration 451 (reports speed). LOCAL DB ONLY, everything is ROLLED BACK.
-- Seeds a Nuad-like org (4 branches, 48 therapists, 40k bookings, ~24k payments, refunds, customer-key edge cases, Nepal-midnight payments),
-- runs both reports for 13 cases (admin / manager / admin_viewer, ranges around the Nepal-midnight day) and the 3 platform_org_* callers of
-- _dashboard_canon_mode with the OLD functions, applies migration 451 in the same transaction, runs them again and compares the whole jsonb.
-- The old therapist report takes ~95 s on the 30-day all-branch case: expect several minutes in total.
--   sed '/^BEGIN;$/d;/^COMMIT;$/d' supabase/migration-451-*.sql > /tmp/m451.sql
--   psql "$LOCAL_DB" -X -v ON_ERROR_STOP=1 -v mig=/tmp/m451.sql -f scripts/perf/equivalence-reports-470.sql
-- Needs the local seed (smoke org 00000000-...-0001, admin a0000000-...-00a1, manager b983e8da..., admin_viewer e83b61fd...).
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



-- ===== Nuad-like shape: 4 branches, 12 therapists each, 40k bookings (~10k in the last 30 days), payments per delivered booking, 4000 phone-keyed customers
SET LOCAL session_replication_role = replica;
INSERT INTO public.branches SELECT (json_populate_record(NULL::public.branches, (row_to_json(t)::jsonb || jsonb_build_object('id', gen_random_uuid(), 'name', 'Seed branch ' || g))::json)).*
  FROM (SELECT * FROM public.branches WHERE id='b0000000-0000-0000-0000-000000000001') t, generate_series(1,2) g;
INSERT INTO public.therapists SELECT (json_populate_record(NULL::public.therapists, (row_to_json(t)::jsonb || jsonb_build_object('id', gen_random_uuid(), 'name', 'T' || br.id || g, 'branch_id', br.id, 'user_id', NULL))::json)).*
  FROM (SELECT * FROM public.therapists WHERE id='d0000000-0000-0000-0000-000000000001') t,
       (SELECT id FROM public.branches WHERE org_id='00000000-0000-0000-0000-000000000001' ORDER BY id LIMIT 4) br, generate_series(1,12) g;
CREATE TEMP TABLE obr AS SELECT id, row_number() OVER (ORDER BY id) - 1 AS i FROM public.branches WHERE org_id='00000000-0000-0000-0000-000000000001' ORDER BY id LIMIT 4;
CREATE TEMP TABLE th AS SELECT id, branch_id, row_number() OVER (PARTITION BY branch_id ORDER BY id) AS rn, count(*) OVER (PARTITION BY branch_id) AS cnt FROM public.therapists WHERE org_id='00000000-0000-0000-0000-000000000001' AND is_active;
CREATE TEMP TABLE eq AS SELECT id, substring(booking_number from 5)::int AS g FROM public.bookings WHERE booking_number LIKE 'EQX-%';
UPDATE public.bookings b SET branch_id = obr.id FROM eq JOIN obr ON obr.i = eq.g % 4 WHERE b.id = eq.id;
UPDATE public.bookings b SET therapist_id = th.id FROM eq JOIN th ON th.rn = (eq.g % 12) + 1 WHERE b.id = eq.id AND th.branch_id = b.branch_id;
CREATE TEMP TABLE cust AS SELECT row_number() OVER () AS rn, id FROM (SELECT id FROM public.customers WHERE org_id = '00000000-0000-0000-0000-000000000001' LIMIT 50) q;
DO $x$ BEGIN IF (SELECT count(*) FROM cust) < 50 THEN
  INSERT INTO public.customers SELECT (json_populate_record(NULL::public.customers, (row_to_json(t)::jsonb || jsonb_build_object('id', gen_random_uuid(), 'full_name', 'Edge cust ' || g, 'phone', '97' || lpad(g::text, 8, '0'), 'email', NULL, 'additional_phone', NULL, 'additional_email', NULL))::json)).*
    FROM (SELECT * FROM public.customers WHERE org_id = '00000000-0000-0000-0000-000000000001' LIMIT 1) t, generate_series(1, 50) g;
  DELETE FROM cust; INSERT INTO cust SELECT row_number() OVER (), id FROM (SELECT id FROM public.customers WHERE org_id = '00000000-0000-0000-0000-000000000001' LIMIT 50) q;
END IF; END $x$;
UPDATE public.bookings b SET final_amount = 1000 + (eq.g % 10) * 200 + (eq.g % 7) * 0.55, base_amount = 1000 + (eq.g % 10) * 200 + (eq.g % 7) * 0.55, discount_amount = 0,
  -- customer-key edge cases: NULL phone, blank phone, walk-in placeholder phone, phone-only, customer_id + phone, same phone with different names
  customer_phone = CASE WHEN eq.g % 11 = 0 THEN NULL WHEN eq.g % 13 = 0 THEN '' WHEN eq.g % 17 = 0 THEN '9800000000' ELSE '98' || lpad((eq.g % 4000)::text, 8, '0') END,
  customer_id = CASE WHEN eq.g % 7 = 0 AND eq.g % 11 <> 0 THEN (SELECT c.id FROM cust c WHERE c.rn = (eq.g / 7) % 50 + 1) END,
  customer_name = 'Name ' || eq.g, is_walk_in = (eq.g % 17 = 0), walk_in_label = CASE WHEN eq.g % 17 = 0 THEN 'walk in ' || eq.g END,
  status = (CASE WHEN b.date > current_date THEN 'Confirmed' WHEN eq.g % 20 = 16 THEN 'Cancelled' WHEN eq.g % 20 = 17 THEN 'No Show' ELSE 'Completed' END)::booking_status,
  payment_status = CASE WHEN b.date > current_date OR eq.g % 20 IN (16,17) THEN 'unpaid' ELSE 'paid' END
  FROM eq WHERE b.id = eq.id;
DELETE FROM public.payments WHERE booking_id IN (SELECT id FROM eq);
INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by, created_at)
SELECT b.id, b.final_amount, (ARRAY['Cash','Esewa','Card'])[1 + eq.g % 3], 'a0000000-0000-0000-0000-0000000000a1', (b.date + time '11:00') AT TIME ZONE 'Asia/Kathmandu'
  FROM public.bookings b JOIN eq ON eq.id = b.id WHERE b.status = 'Completed';
INSERT INTO public.booking_therapists (booking_id, therapist_id) SELECT id, therapist_id FROM public.bookings WHERE id IN (SELECT id FROM eq) AND therapist_id IS NOT NULL;
-- split tenders with decimals (40% Cash kept on the row, 60% Card an hour later), underpayments, partial refunds
INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by, created_at)
SELECT p.booking_id, b.final_amount - round(p.amount * 0.4, 2), 'Card', p.recorded_by, p.created_at + interval '1 hour'
  FROM public.payments p JOIN public.bookings b ON b.id = p.booking_id JOIN eq ON eq.id = b.id WHERE eq.g % 5 = 0;
UPDATE public.payments p SET amount = round(p.amount * 0.4, 2) FROM public.bookings b JOIN eq ON eq.id = b.id WHERE b.id = p.booking_id AND eq.g % 5 = 0 AND p.payment_mode <> 'Card';
UPDATE public.payments p SET amount = p.amount - 100 FROM eq WHERE eq.id = p.booking_id AND eq.g % 23 = 0 AND p.amount > 200;
-- Nepal-midnight boundary: around day B = today-10, payments/refunds land at 23:59:59 the evening before and exactly 00:00:00 Nepal time
UPDATE public.payments p SET created_at = CASE WHEN eq.g % 2 = 0 THEN (b.date + time '00:00') AT TIME ZONE 'Asia/Kathmandu' ELSE (b.date + time '00:00') AT TIME ZONE 'Asia/Kathmandu' - interval '1 second' END
  FROM public.bookings b JOIN eq ON eq.id = b.id WHERE b.id = p.booking_id AND b.date IN (current_date - 10, current_date - 9) AND p.payment_mode <> 'Card';
INSERT INTO public.payment_refunds (booking_id, org_id, amount, refunded_by, reason, created_at)
SELECT b.id, '00000000-0000-0000-0000-000000000001', 50.25, 'a0000000-0000-0000-0000-0000000000a1', 'edge',
       CASE WHEN eq.g % 2 = 0 THEN (b.date + time '00:00') AT TIME ZONE 'Asia/Kathmandu' ELSE (b.date + time '00:00') AT TIME ZONE 'Asia/Kathmandu' - interval '1 second' END
  FROM public.bookings b JOIN eq ON eq.id = b.id WHERE b.status = 'Completed' AND eq.g % 9 = 0 AND b.date IN (current_date - 10, current_date - 9, current_date - 11);
-- a payment and a refund BEFORE the period for a booking inside it, and after it (kept-money rules)
UPDATE public.payments p SET created_at = created_at - interval '40 days' FROM eq WHERE eq.id = p.booking_id AND eq.g % 29 = 0 AND p.payment_mode <> 'Card';

INSERT INTO public.payment_refunds (booking_id, org_id, amount, refunded_by, reason, created_at)
SELECT b.id, '00000000-0000-0000-0000-000000000001', 100, 'a0000000-0000-0000-0000-0000000000a1', 'x', (b.date + time '12:00') AT TIME ZONE 'Asia/Kathmandu'
  FROM public.bookings b JOIN eq ON eq.id = b.id WHERE b.status = 'Completed' AND eq.g % 200 = 0;
SET LOCAL session_replication_role = origin;
ANALYZE public.bookings; ANALYZE public.payments; ANALYZE public.booking_therapists; ANALYZE public.payment_refunds; ANALYZE public.therapists; ANALYZE public.branches;
SELECT (SELECT count(*) FROM bookings b JOIN branches br ON br.id=b.branch_id WHERE br.org_id='00000000-0000-0000-0000-000000000001') bookings_org0,
       (SELECT count(*) FROM bookings b JOIN branches br ON br.id=b.branch_id WHERE br.org_id='00000000-0000-0000-0000-000000000001' AND b.date > current_date-30 AND b.date <= current_date) bookings_30d,
       (SELECT count(*) FROM therapists WHERE org_id='00000000-0000-0000-0000-000000000001' AND is_active) therapists;

CREATE TEMP TABLE res (label text, ms numeric, buffers bigint);
CREATE FUNCTION pg_temp.t(p_label text, p_sql text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE j json; i int;
BEGIN
  FOR i IN 1..3 LOOP EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || p_sql INTO j; END LOOP;
  INSERT INTO res VALUES (p_label, round(((j->0->>'Execution Time')::numeric),0), coalesce((j->0->'Plan'->>'Shared Hit Blocks')::bigint,0) + coalesce((j->0->'Plan'->>'Shared Read Blocks')::bigint,0));
END $f$;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
CREATE TEMP TABLE ctx AS SELECT array_agg(id) AS ids, (current_date - 29) AS f, current_date AS t, (current_date - 59) AS pf, (current_date - 30) AS pt FROM public.branches WHERE org_id='00000000-0000-0000-0000-000000000001' AND id IN (SELECT id FROM obr);


CREATE TEMP TABLE cases AS SELECT * FROM (VALUES
 (1, 'admin 30d all branches', 'a0000000-0000-0000-0000-0000000000a1', -29, 0, 1, 4),
 (2, 'admin 7d all', 'a0000000-0000-0000-0000-0000000000a1', -6, 0, 1, 4),
 (3, 'admin [B..B+4] starts on the Nepal-midnight day (B=today-10)', 'a0000000-0000-0000-0000-0000000000a1', -10, -6, 1, 4),
 (4, 'admin [B-4..B-1] ends the evening before midnight', 'a0000000-0000-0000-0000-0000000000a1', -14, -11, 1, 4),
 (5, 'admin single day B', 'a0000000-0000-0000-0000-0000000000a1', -10, -10, 1, 4),
 (6, 'admin single day B-1', 'a0000000-0000-0000-0000-0000000000a1', -11, -11, 1, 4),
 (7, 'manager, its 2 branches, 14d', 'b983e8da-36b6-401c-bfdf-120c4dfb344c', -13, 0, 0, 0),
 (8, 'manager asks for all 4 (server cuts to its 2), 14d', 'b983e8da-36b6-401c-bfdf-120c4dfb344c', -13, 0, 1, 4),
 (9, 'admin_viewer all 4, 14d', 'e83b61fd-ed63-44c8-b249-e559943998bb', -13, 0, 1, 4),
 (10, 'admin 45d branches 3-4 ending 3 days ago', 'a0000000-0000-0000-0000-0000000000a1', -47, -3, 3, 4),
 (11, 'admin 30d one branch', 'a0000000-0000-0000-0000-0000000000a1', -29, 0, 2, 2),
 (12, 'admin today', 'a0000000-0000-0000-0000-0000000000a1', 0, 0, 1, 4),
 (13, 'admin 90d all (business health only)', 'a0000000-0000-0000-0000-0000000000a1', -89, 0, 1, 4)) v(n, label, uid, f_off, t_off, b1, b2);
CREATE TEMP TABLE bh_old (n int, j jsonb); CREATE TEMP TABLE bh_new (n int, j jsonb);
CREATE TEMP TABLE tp_old (n int, j jsonb); CREATE TEMP TABLE tp_new (n int, j jsonb);
-- manager's own branch ids (users.branch_id + user_branches) for case 7
UPDATE cases SET b1 = 0 WHERE n = 7;
CREATE FUNCTION pg_temp.ids_for(p_n int) RETURNS uuid[] LANGUAGE sql AS $f$
  SELECT CASE WHEN c.n = 7 THEN ARRAY['b0000000-0000-0000-0000-000000000001', 'f495ef5b-b8a7-470c-b81a-e022c7b27ead']::uuid[] ELSE (SELECT x.ids[c.b1:c.b2] FROM ctx x) END FROM cases c WHERE c.n = p_n $f$;
CREATE FUNCTION pg_temp.run_set(p_fn text, p_tbl text, p_skip_tp_long boolean) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE c record; j jsonb;
BEGIN
  FOR c IN SELECT * FROM cases ORDER BY n LOOP
    IF p_skip_tp_long AND c.n = 13 THEN CONTINUE; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c.uid, 'role', 'authenticated')::text, true);
    EXECUTE format('SELECT public.%I(%L::uuid[], current_date + %s, current_date + %s) - ''computed_at''', p_fn, pg_temp.ids_for(c.n), c.f_off, c.t_off) INTO j;
    EXECUTE format('INSERT INTO %s VALUES (%s, %L)', p_tbl, c.n, j);
  END LOOP;
END $f$;

-- old canon_mode kept under another name for an input-by-input comparison
CREATE FUNCTION public._canon_old(p_mode text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $f$
  SELECT CASE lower(btrim(p_mode)) WHEN 'cash' THEN 'Cash' WHEN 'card' THEN 'Card' WHEN 'mobilebanking' THEN 'MobileBanking' WHEN 'cheque' THEN 'Cheque'
    WHEN 'esewa' THEN 'Esewa' WHEN 'khalti' THEN 'Khalti' WHEN 'membership' THEN 'Membership' WHEN 'sessionpackage' THEN 'SessionPackage'
    WHEN 'referralwallet' THEN 'ReferralWallet' WHEN 'voucherwallet' THEN 'VoucherWallet' WHEN 'referralvoucher' THEN 'ReferralVoucher' ELSE btrim(p_mode) END $f$;
-- the 3 platform_org_* callers (platform owner views), full output, old
CREATE TEMP TABLE po_old (fn text, j jsonb); CREATE TEMP TABLE po_new (fn text, j jsonb);
CREATE FUNCTION pg_temp.po(p_tbl text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE f text; j jsonb;
BEGIN
  FOREACH f IN ARRAY ARRAY['platform_org_branch_breakdown', 'platform_org_category_breakdown', 'platform_org_sales_base'] LOOP
    EXECUTE format('SELECT to_jsonb(public.%I(%L::uuid, current_date - 59, current_date))', f, '00000000-0000-0000-0000-000000000001') INTO j;
    EXECUTE format('INSERT INTO %s VALUES (%L, %L)', p_tbl, f, j);
  END LOOP;
END $f$;
SELECT pg_temp.po('po_old');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
SELECT pg_temp.t('BH RPC BEFORE (admin, 4 branches, 30d)', format('SELECT public.get_report_business_health(%L::uuid[], %L, %L)', (SELECT ids FROM ctx), (SELECT f FROM ctx), (SELECT t FROM ctx)));
SELECT pg_temp.t('TP RPC BEFORE (admin, 4 branches, 30d)', format('SELECT public.get_report_therapist_performance(%L::uuid[], %L, %L)', (SELECT ids FROM ctx), (SELECT f FROM ctx), (SELECT t FROM ctx)));
SELECT pg_temp.run_set('get_report_business_health', 'bh_old', false);
SELECT pg_temp.run_set('get_report_therapist_performance', 'tp_old', true);

\echo '--- applying migration 451'
\i :mig

SELECT pg_temp.po('po_new');
SELECT pg_temp.t('BH RPC AFTER (admin, 4 branches, 30d)', format('SELECT public.get_report_business_health(%L::uuid[], %L, %L)', (SELECT ids FROM ctx), (SELECT f FROM ctx), (SELECT t FROM ctx)));
SELECT pg_temp.t('TP RPC AFTER (admin, 4 branches, 30d)', format('SELECT public.get_report_therapist_performance(%L::uuid[], %L, %L)', (SELECT ids FROM ctx), (SELECT f FROM ctx), (SELECT t FROM ctx)));
SELECT pg_temp.run_set('get_report_business_health', 'bh_new', false);
SELECT pg_temp.run_set('get_report_therapist_performance', 'tp_new', true);
\echo '=== 1. EQUIVALENCE (whole report jsonb identical, computed_at removed)'
SELECT c.n, c.label, (SELECT o.j = n.j FROM bh_old o JOIN bh_new n USING (n) WHERE o.n = c.n) AS business_health_same,
       (SELECT o.j = n.j FROM tp_old o JOIN tp_new n USING (n) WHERE o.n = c.n) AS therapist_perf_same,
       (SELECT o.j->'current'->>'sales' || ' | cash_in ' || (o.j->'current'->>'cash_in') || ' | refunds ' || (o.j->'current'->>'refunds') FROM bh_old o WHERE o.n = c.n) AS before_sales_cash_refunds,
       (SELECT o.j->'current'->>'sales' || ' | cash_in ' || (o.j->'current'->>'cash_in') || ' | refunds ' || (o.j->'current'->>'refunds') FROM bh_new o WHERE o.n = c.n) AS after
  FROM cases c ORDER BY c.n;
SELECT 'edge data really present' AS chk,
  (SELECT count(*) FROM public.bookings WHERE customer_phone IS NULL AND booking_number LIKE 'EQX-%') AS null_phone, (SELECT count(*) FROM public.bookings WHERE customer_phone = '' AND booking_number LIKE 'EQX-%') AS blank_phone,
  (SELECT count(*) FROM public.bookings WHERE is_walk_in AND booking_number LIKE 'EQX-%') AS walk_ins, (SELECT count(*) FROM public.bookings WHERE customer_id IS NOT NULL AND booking_number LIKE 'EQX-%') AS with_customer_id,
  (SELECT count(*) FROM public.payments WHERE (created_at AT TIME ZONE 'Asia/Kathmandu')::time = '00:00:00') AS payments_at_nepal_midnight,
  (SELECT count(*) FROM public.payments WHERE (created_at AT TIME ZONE 'Asia/Kathmandu')::time = '23:59:59') AS payments_at_235959,
  (SELECT count(*) FROM public.payments WHERE amount <> trunc(amount)) AS fractional_payments;
\echo '=== canon_mode old vs new, input by input'
SELECT count(*) AS inputs, bool_and(public._canon_old(x) IS NOT DISTINCT FROM public._dashboard_canon_mode(x)) AS all_identical
  FROM (SELECT unnest(ARRAY['cash','Cash',' CASH ','card','MobileBanking','mobile banking','esewa','Esewa ','KHALTI','Membership','sessionpackage','VoucherWallet','ReferralVoucher','Fonepay','visa card','unknown mode','',' ',NULL]) x
        UNION SELECT payment_mode FROM public.payments UNION SELECT payment_mode FROM public.product_sales UNION SELECT payment_mode FROM public.product_sale_payments) q;
\echo '=== platform_org_* callers, whole output old vs new'
SELECT o.fn, o.j = n.j AS same, o.j IS NOT NULL AND o.j::text <> 'null' AS has_data FROM po_old o JOIN po_new n USING (fn) ORDER BY 1;
\echo '=== timing (ms, 3rd run of each, buffers)'
SELECT label, ms, buffers FROM res ORDER BY label;
ROLLBACK;
