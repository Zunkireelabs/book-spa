-- ZNLY-697 (migration 505): a view-only admin can never write; staff, manager and admin are unaffected. Also the permanent guard that a
-- NEW public table has the view-only trigger (or a reasoned exemption in view_only_exemptions()). Local DB only, everything rolled back.
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/znly-697.sql      (one PASS/FAIL line per case; last line: ALL PASSED)
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.try(q text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN EXECUTE q; RETURN ''; EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END $f$;
GRANT EXECUTE ON FUNCTION pg_temp.try(text) TO PUBLIC;
CREATE TEMP TABLE r697 (n serial, k text, ok boolean, info text);
GRANT ALL ON r697 TO PUBLIC;
GRANT ALL ON SEQUENCE r697_n_seq TO PUBLIC;
CREATE FUNCTION pg_temp.chk(k text, ok boolean, info text) RETURNS void LANGUAGE sql AS $f$ INSERT INTO r697 (k, ok, info) VALUES (k, coalesce(ok, false), info) $f$;
GRANT EXECUTE ON FUNCTION pg_temp.chk(text, boolean, text) TO PUBLIC;
-- "refused because view-only"
CREATE FUNCTION pg_temp.vo(k text, q text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE e text := pg_temp.try(q);
BEGIN PERFORM pg_temp.chk(k, e LIKE 'VIEW_ONLY:%', CASE WHEN e = '' THEN 'the write went through' ELSE e END); END $f$;
GRANT EXECUTE ON FUNCTION pg_temp.vo(text, text) TO PUBLIC;

-- 1. coverage: every public table is guarded for exactly the events the exemption list leaves, the guard runs first, and no exemption is stale
WITH t AS (
  SELECT c.oid, c.relname, COALESCE(x.events, 'INSERT OR UPDATE OR DELETE') AS want
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN public.view_only_exemptions() x ON x.table_name = c.relname
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
), have AS (
  SELECT t.relname, t.want, COALESCE((SELECT concat_ws(' OR ', CASE WHEN g.tgtype & 4 <> 0 THEN 'INSERT' END, CASE WHEN g.tgtype & 16 <> 0 THEN 'UPDATE' END, CASE WHEN g.tgtype & 8 <> 0 THEN 'DELETE' END)
      FROM pg_trigger g WHERE g.tgrelid = t.oid AND g.tgname = '_00_view_only' AND g.tgfoid = 'public.refuse_view_only'::regproc
        AND g.tgtype & 3 = 3 AND g.tgenabled <> 'D' AND g.tgqual IS NULL AND g.tgattr::text = ''), '') AS got
  FROM t
)
SELECT pg_temp.chk('C1 every public table is guarded or exempt', count(*) = 0,
  'add to the migration that creates the table: CREATE OR REPLACE TRIGGER "_00_view_only" BEFORE INSERT OR UPDATE OR DELETE ... : ' || string_agg(relname || ' (has "' || got || '", wants "' || want || '")', ', '))
FROM have WHERE got <> want;
SELECT pg_temp.chk('C2 the guard runs before every other row trigger', count(*) = 0, string_agg(c.relname || '.' || g.tgname, ', '))
FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND NOT g.tgisinternal AND g.tgtype & 3 = 3 AND g.tgname::text COLLATE "C" < '_00_view_only';
SELECT pg_temp.chk('C3 no exemption names a missing table', count(*) = 0, string_agg(x.table_name, ', '))
FROM public.view_only_exemptions() x WHERE to_regclass('public.' || x.table_name) IS NULL;

-- fixtures: own made-up org; the viewer HAS a branch, so the old RLS policies would let it write
INSERT INTO organizations (id, name, code, slug) VALUES ('69700000-0000-0000-0000-00000000000a', 'ZZ697 Org', 'ZZ697A', 'zz697-org');
INSERT INTO branches (id, name, org_id) VALUES ('69700000-0000-0000-0000-0000000000a1', 'ZZ697 Branch', '69700000-0000-0000-0000-00000000000a');
INSERT INTO auth.users (id, email)
SELECT ('69700000-0000-0000-0000-00000000010' || n)::uuid, r || '@zz697.test' FROM (VALUES (1, 'staff'), (2, 'manager'), (3, 'admin'), (4, 'viewer')) v(n, r);
INSERT INTO public.users (id, email, full_name, role, branch_id, org_id, login_access)
SELECT ('69700000-0000-0000-0000-00000000010' || n)::uuid, r || '@zz697.test', 'ZZ697 ' || r, role::public.user_role, '69700000-0000-0000-0000-0000000000a1', '69700000-0000-0000-0000-00000000000a', 'email'
FROM (VALUES (1, 'staff', 'staff'), (2, 'manager', 'manager'), (3, 'admin', 'admin'), (4, 'viewer', 'admin_viewer')) v(n, r, role);
INSERT INTO public.user_branches (user_id, branch_id) SELECT id, branch_id FROM public.users WHERE email LIKE '%@zz697.test' ON CONFLICT DO NOTHING;
INSERT INTO public.therapists (id, branch_id, name, gender, org_id) VALUES
  ('69700000-0000-0000-0000-0000000a0001', '69700000-0000-0000-0000-0000000000a1', 'ZZ697 T1', 'Female', '69700000-0000-0000-0000-00000000000a');
INSERT INTO public.services (id, name, duration_minutes, price_npr, org_id) VALUES ('69700000-0000-0000-0000-0000000f0001', 'ZZ697 Massage', 60, 3000, '69700000-0000-0000-0000-00000000000a');
INSERT INTO public.customers (id, org_id, branch_id, full_name, phone) VALUES ('69700000-0000-0000-0000-0000000c0001', '69700000-0000-0000-0000-00000000000a', '69700000-0000-0000-0000-0000000000a1', 'ZZ697 Seed', '9800069700');
INSERT INTO public.notifications (user_id, type, title, body) VALUES ('69700000-0000-0000-0000-000000000104', 'booking', 'ZZ697', 'ZZ697');

-- 2. staff, manager, admin: create -> move -> assign -> confirm -> pay -> cancel paid (refund) -> customer edit, all as the API role
DO $$
DECLARE
  who record; e text; b uuid; c uuid; d date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
BEGIN
  FOR who IN SELECT * FROM (VALUES (1, 'staff', 10), (2, 'manager', 13), (3, 'admin', 16)) v(n, role, hr) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '69700000-0000-0000-0000-00000000010' || who.n, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    b := ('69700000-0000-0000-0000-0000000b000' || who.n)::uuid;
    c := NULL;
    BEGIN
      c := public.create_customer_for_booking('69700000-0000-0000-0000-00000000000a', '69700000-0000-0000-0000-0000000000a1', 'ZZ697 ' || who.role, '980006970' || who.n);
      e := '';
    EXCEPTION WHEN OTHERS THEN e := SQLERRM; END;
    PERFORM pg_temp.chk(who.role || ' creates a customer', c IS NOT NULL, e);
    e := pg_temp.try(format($q$INSERT INTO public.bookings (id, branch_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, customer_id, customer_name, customer_phone,
          booking_number, date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, status, payment_status)
        VALUES (%L, '69700000-0000-0000-0000-0000000000a1', '69700000-0000-0000-0000-0000000f0001', 'ZZ697 Massage', 60, 3000, %L, 'ZZ697 c', '980006970%s', 'BK-ZZ697-%s', %L,
          make_time(%s, 0, 0), make_time(%s, 0, 0), (%L::date + make_time(%s, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', (%L::date + make_time(%s, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', 3000, 3000, 'Pending', 'unpaid')$q$,
        b, c, who.n, who.n, d, who.hr, who.hr + 1, d, who.hr, d, who.hr + 1));
    PERFORM pg_temp.chk(who.role || ' creates a booking', e = '', e);
    -- the calendar drag is a plain UPDATE of the times
    e := pg_temp.try(format($q$UPDATE public.bookings SET start_time = make_time(%s, 0, 0), end_time = make_time(%s, 0, 0),
        start_datetime = (date + make_time(%s, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', end_datetime = (date + make_time(%s, 0, 0)) AT TIME ZONE 'Asia/Kathmandu' WHERE id = %L$q$, who.hr + 1, who.hr + 2, who.hr + 1, who.hr + 2, b));
    PERFORM pg_temp.chk(who.role || ' moves it', e = '' AND (SELECT start_time = make_time(who.hr + 1, 0, 0) FROM public.bookings WHERE id = b), e);
    e := pg_temp.try(format('SELECT public.assign_booking_staff(%L, ARRAY[%L]::uuid[])', b, '69700000-0000-0000-0000-0000000a0001'));
    PERFORM pg_temp.chk(who.role || ' assigns staff', e = '' AND EXISTS (SELECT 1 FROM public.booking_therapists WHERE booking_id = b), e);
    e := pg_temp.try(format($q$UPDATE public.bookings SET status = 'Confirmed' WHERE id = %L$q$, b));
    PERFORM pg_temp.chk(who.role || ' confirms', e = '' AND (SELECT status::text FROM public.bookings WHERE id = b) = 'Confirmed', e);
    e := pg_temp.try(format($q$SELECT public.record_booking_payment(%L, '[{"amount": 3000, "payment_mode": "Cash"}]'::jsonb, gen_random_uuid())$q$, b));
    PERFORM pg_temp.chk(who.role || ' takes payment', e = '' AND (SELECT payment_status FROM public.bookings WHERE id = b) = 'paid', e);
    e := pg_temp.try(format($q$UPDATE public.bookings SET status = 'Cancelled', cancellation_reason = 'ZZ697' WHERE id = %L$q$, b));
    PERFORM pg_temp.chk(who.role || ' cancels the paid booking, refunded', e = '' AND (SELECT payment_status FROM public.bookings WHERE id = b) = 'refunded', e);
    e := pg_temp.try(format('SELECT public.staff_update_customer_contact(%L, p_email => %L)', c, who.role || '-edited@zz697.test'));
    PERFORM pg_temp.chk(who.role || ' edits the customer', e = '' AND (SELECT email FROM public.customers WHERE id = c) = who.role || '-edited@zz697.test', e);
    RESET ROLE;
  END LOOP;
END $$;

-- 3. viewer
-- 3a. inside a definer function the role is still postgres but auth.uid() is the viewer: every guarded table refuses
SELECT set_config('request.jwt.claims', json_build_object('sub', '69700000-0000-0000-0000-000000000104', 'role', 'authenticated')::text, true);
SELECT pg_temp.vo('V insert ' || c.relname, format('INSERT INTO public.%I DEFAULT VALUES', c.relname))
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
  AND EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND g.tgname = '_00_view_only' AND g.tgtype & 4 <> 0)
ORDER BY c.relname;

-- 3b. direct REST writes and write RPCs, as the API role
SET LOCAL ROLE authenticated;
SELECT pg_temp.vo('V1 REST create customer', $q$INSERT INTO public.customers (org_id, branch_id, full_name, phone) VALUES ('69700000-0000-0000-0000-00000000000a', '69700000-0000-0000-0000-0000000000a1', 'ZZ697 v', '9800069799')$q$);
SELECT pg_temp.vo('V2 REST edit customer', $q$UPDATE public.customers SET full_name = 'x' WHERE id = '69700000-0000-0000-0000-0000000c0001'$q$);
SELECT pg_temp.vo('V3 REST move booking', $q$UPDATE public.bookings SET start_time = '20:00' WHERE id = '69700000-0000-0000-0000-0000000b0001'$q$);
SELECT pg_temp.vo('V4 REST unassign staff', $q$DELETE FROM public.booking_therapists WHERE booking_id = '69700000-0000-0000-0000-0000000b0001'$q$);
SELECT pg_temp.vo('V5 RPC create customer', $q$SELECT public.create_customer_for_booking('69700000-0000-0000-0000-00000000000a', '69700000-0000-0000-0000-0000000000a1', 'ZZ697 v', '9800069798')$q$);
-- these have their own role checks, which may answer before the trigger does: any refusal counts, and nothing may change
SELECT pg_temp.chk(k, pg_temp.try(q) <> '', 'the call went through')
FROM (VALUES
  ('V6 RPC edit customer', $q$SELECT public.staff_update_customer_contact('69700000-0000-0000-0000-0000000c0001', p_full_name => 'x')$q$),
  ('V7 RPC enqueue notification', $q$SELECT public.enqueue_notification('69700000-0000-0000-0000-000000000101', 'booking', 'x', 'x', NULL)$q$),
  ('V8 RPC reschedule', $q$SELECT public.reschedule_booking('69700000-0000-0000-0000-0000000b0001', current_date + 1, '11:00', NULL, NULL, 'x')$q$),
  ('V9 RPC assign staff', $q$SELECT public.assign_booking_staff('69700000-0000-0000-0000-0000000b0001', ARRAY[]::uuid[])$q$),
  ('V10 RPC take payment', $q$SELECT public.record_booking_payment('69700000-0000-0000-0000-0000000b0001', '[{"amount": 1, "payment_mode": "Cash"}]'::jsonb, gen_random_uuid())$q$)
) v(k, q);
-- 3c. what a viewer may still do
CREATE TEMP TABLE a697 AS SELECT pg_temp.try('SELECT public.restricted_mark_notifications_read(NULL)') AS e;
RESET ROLE;
SELECT pg_temp.chk('A1 viewer marks own notification read', e = '' AND EXISTS (SELECT 1 FROM public.notifications WHERE user_id = '69700000-0000-0000-0000-000000000104' AND read), e) FROM a697;
SELECT pg_temp.chk('A2 viewer changed nothing', (SELECT full_name FROM public.customers WHERE id = '69700000-0000-0000-0000-0000000c0001') = 'ZZ697 Seed'
  AND (SELECT count(*) FROM public.customers WHERE org_id = '69700000-0000-0000-0000-00000000000a') = 4, 'customer rows changed');

-- 4. no signed-in person (anon booking page, service role, cron, imports): untouched
SELECT set_config('request.jwt.claims', '', true);
SELECT pg_temp.chk('A3 no login writes as before', e = '', e)
FROM (SELECT pg_temp.try($q$UPDATE public.customers SET full_name = 'ZZ697 Seed' WHERE id = '69700000-0000-0000-0000-0000000c0001'$q$) AS e) x;

SELECT CASE WHEN ok THEN 'PASS ' || k ELSE 'FAIL ' || k || ' :: ' || coalesce(info, '') END FROM r697 WHERE NOT ok OR k NOT LIKE 'V insert %' ORDER BY n;
SELECT CASE WHEN count(*) FILTER (WHERE k LIKE 'V insert %') > 90 AND bool_and(ok) THEN 'ALL PASSED (' || count(*) || ' checks, ' || count(*) FILTER (WHERE k LIKE 'V insert %') || ' tables refuse a viewer)'
            ELSE 'FAIL: ' || count(*) FILTER (WHERE NOT ok) || ' of ' || count(*) || ' checks' END FROM r697;
ROLLBACK;
