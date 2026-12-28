-- Fitness studio (migration 552): a private booking remembers its pack; the session is only used at checkout.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK. Prints "fitness-7: all passed".
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ548 test fixture', true);

INSERT INTO organizations (id, name, code, slug, industry_type, require_customer_phone, allow_staff_overlap, enforce_staff_availability) VALUES
  ('54800000-0000-0000-0000-00000000000a', 'ZZ548 A', 'ZZ548A', 'zz548-a', 'fitness', false, false, false),
  ('54800000-0000-0000-0000-00000000000b', 'ZZ548 B', 'ZZ548B', 'zz548-b', 'fitness', false, false, false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time) VALUES
  ('54800000-0000-0000-0000-0000000000a1', 'ZZ548 A1', '54800000-0000-0000-0000-00000000000a', true, '05:00', '23:00'),
  ('54800000-0000-0000-0000-0000000000a2', 'ZZ548 A2', '54800000-0000-0000-0000-00000000000a', true, '05:00', '23:00'),
  ('54800000-0000-0000-0000-0000000000b1', 'ZZ548 B1', '54800000-0000-0000-0000-00000000000b', true, '05:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('54800000-0000-0000-0000-0000000e00a1', '54800000-0000-0000-0000-0000000000a1', 'Studio A', 20, true),
  ('54800000-0000-0000-0000-0000000e00a2', '54800000-0000-0000-0000-0000000000a1', 'Studio B', 20, true);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff) VALUES
  ('54800000-0000-0000-0000-000000000001', '54800000-0000-0000-0000-0000000000a1', 'Asha', 'Female', '54800000-0000-0000-0000-00000000000a', true, true),
  ('54800000-0000-0000-0000-000000000002', '54800000-0000-0000-0000-0000000000a1', 'Bina', 'Female', '54800000-0000-0000-0000-00000000000a', true, true);
-- 101 manager A1, 102 own-only (Bina), 103 manager of org B, 104 admin, 105 staff without prices or details, 106 can only look, 107 manager A2, 108 front desk
INSERT INTO auth.users (id, email) SELECT ('54800000-0000-0000-0000-000000000' || n)::uuid, 'zz548-' || n || '@example.test' FROM generate_series(101, 108) n;
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active, can_view_prices, can_view_customer_details)
SELECT ('54800000-0000-0000-0000-000000000' || n)::uuid, 'zz548-' || n || '@example.test', nm, r::user_role,
       ('54800000-0000-0000-0000-0000000000' || br)::uuid, ('54800000-0000-0000-0000-00000000000' || o)::uuid, 'email', vis, true, pr, pr
  FROM (VALUES (101, 'ZZ Manager', 'manager', 'a1', 'a', 'all', true), (102, 'ZZ Own', 'staff', 'a1', 'a', 'own', true), (103, 'ZZ Other', 'manager', 'b1', 'b', 'all', true),
    (104, 'ZZ Admin', 'admin', 'a1', 'a', 'all', true), (105, 'ZZ Masked', 'staff', 'a1', 'a', 'all', false), (106, 'ZZ Looker', 'staff', 'a1', 'a', 'all_view', true),
    (107, 'ZZ Elsewhere', 'manager', 'a2', 'a', 'all', true), (108, 'ZZ Desk', 'staff', 'a1', 'a', 'all', true)) v(n, nm, r, br, o, vis, pr);
INSERT INTO user_branches (user_id, branch_id) SELECT id, branch_id FROM users WHERE email LIKE 'zz548-%';
UPDATE therapists SET user_id = '54800000-0000-0000-0000-000000000102' WHERE id = '54800000-0000-0000-0000-000000000002';
INSERT INTO service_categories (org_id, name) VALUES ('54800000-0000-0000-0000-00000000000a', 'ZZ Yoga');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_combo) VALUES
  ('54800000-0000-0000-0000-0000000f0001', 'ZZ548 Private', 60, 2000, '54800000-0000-0000-0000-00000000000a', 'fixed', false);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, category, is_class, bookable_online, requires_therapist) VALUES
  ('54800000-0000-0000-0000-0000000f0002', 'ZZ548 Yoga', 60, 800, '54800000-0000-0000-0000-00000000000a', 'fixed', 'ZZ Yoga', true, false, false);
-- customers c1 .. c9
INSERT INTO customers (id, org_id, branch_id, full_name, phone, gender)
SELECT ('54800000-0000-0000-0000-000000000c0' || n)::uuid, '54800000-0000-0000-0000-00000000000a', '54800000-0000-0000-0000-0000000000a1', 'Person Num' || n, '+97798470000' || n || '0', NULL
  FROM generate_series(1, 9) n;
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, category, is_class, bookable_online, requires_therapist) VALUES
  ('54800000-0000-0000-0000-0000000f0003', 'ZZ548 Spin', 60, 700, '54800000-0000-0000-0000-00000000000a', 'fixed', 'ZZ Yoga', true, false, false),
  ('54800000-0000-0000-0000-0000000f000b', 'ZZ548 Other org', 60, 700, '54800000-0000-0000-0000-00000000000b', 'fixed', NULL, true, false, false);
INSERT INTO customers (id, org_id, branch_id, full_name, phone) VALUES ('54800000-0000-0000-0000-000000000cb1', '54800000-0000-0000-0000-00000000000b', '54800000-0000-0000-0000-0000000000b1', 'Foreign', '+9779847000099');

CREATE FUNCTION pg_temp.today() RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date $$;
CREATE FUNCTION pg_temp.as_user(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', '54800000-0000-0000-0000-000000000' || n, 'role', 'authenticated')::text, true) $$;
CREATE FUNCTION pg_temp.ok(label text, cond boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; END $$;
CREATE FUNCTION pg_temp.refused(label text, pattern text, stmt text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE msg text;
BEGIN
  BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
  IF msg IS NULL THEN RAISE EXCEPTION 'FAIL %: not refused', label; END IF;
  IF msg !~ pattern THEN RAISE EXCEPTION 'FAIL %: wrong refusal: %', label, msg; END IF;
END $$;
CREATE TEMP TABLE t (k text PRIMARY KEY, id uuid);
CREATE FUNCTION pg_temp.t(p text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM t WHERE k = p $$;
CREATE FUNCTION pg_temp.c(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('54800000-0000-0000-0000-000000000c0' || n)::uuid $$;
CREATE FUNCTION pg_temp.svc(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('54800000-0000-0000-0000-0000000f000' || n)::uuid $$;
CREATE FUNCTION pg_temp.priv(label text, cust int, d int DEFAULT 1, hr int DEFAULT 10) RETURNS void LANGUAGE sql AS $$
  WITH b AS (INSERT INTO bookings (branch_id, service_id, customer_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount, room_id, therapist_id)
    SELECT '54800000-0000-0000-0000-0000000000a1', pg_temp.svc(1), pg_temp.c(cust), 'Person', '+97798470000' || cust || '0', pg_temp.today() + d, make_time(hr, 0, 0), make_time(hr + 1, 0, 0),
           (pg_temp.today() + d + make_time(hr, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', (pg_temp.today() + d + make_time(hr + 1, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', 'Confirmed', 2000, 2000,
           '54800000-0000-0000-0000-0000000e00a1', '54800000-0000-0000-0000-000000000001' RETURNING id)
  INSERT INTO t SELECT label, id FROM b $$;
CREATE FUNCTION pg_temp.sell(label text, cust int, expiry date) RETURNS void LANGUAGE sql AS $$
  INSERT INTO t SELECT label, (public.issue_package('54800000-0000-0000-0000-00000000000a', '54800000-0000-0000-0000-0000000000a1', '54800000-0000-0000-0000-00000000cc01', pg_temp.c(cust), 'Person', NULL,
    NULL, expiry, 5000, NULL, NULL, NULL, NULL, NULL, 'Cash', NULL)).id $$;
CREATE FUNCTION pg_temp.opts(cust int, d int DEFAULT 1) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg((SELECT k FROM t WHERE id = (x->>'id')::uuid) || ' ' || (x->>'left'), ', '), 'none')
    FROM jsonb_array_elements(public.private_pay_options('54800000-0000-0000-0000-0000000000a1', pg_temp.svc(1), pg_temp.c(cust), pg_temp.today() + d)->'packs') x $$;

INSERT INTO package_types (id, org_id, name, service_id, default_sessions, standard_price) VALUES ('54800000-0000-0000-0000-00000000cc01', '54800000-0000-0000-0000-00000000000a', 'Private 2', pg_temp.svc(1), 2, 5000);
SELECT pg_temp.as_user(101);
SELECT pg_temp.sell('late', 1, pg_temp.today() + 60); SELECT pg_temp.sell('soon', 1, pg_temp.today() + 5); SELECT pg_temp.sell('other', 2, pg_temp.today() + 60);
SELECT pg_temp.ok('soonest to end first, only this customer', pg_temp.opts(1) = 'soon 2, late 2');
SELECT pg_temp.ok('a pack that ends before the session is left out', pg_temp.opts(1, 6) = 'late 2');

SELECT pg_temp.priv('b1', 1, 1, 8); SELECT pg_temp.priv('b2', 1, 1, 10); SELECT pg_temp.priv('b3', 1, 1, 12); SELECT pg_temp.priv('far', 1, 7, 10);
SELECT public.booking_plan_pack(pg_temp.t('b1'), pg_temp.t('soon'));
SELECT pg_temp.ok('planning uses nothing', NOT EXISTS (SELECT 1 FROM package_redemptions WHERE package_id = pg_temp.t('soon')) AND (SELECT payment_status = 'unpaid' FROM bookings WHERE id = pg_temp.t('b1')));
SELECT pg_temp.ok('but it counts as taken', pg_temp.opts(1) = 'soon 1, late 2');
SELECT pg_temp.ok('the checkout can read it', public.booking_planned_pack(pg_temp.t('b1')) = pg_temp.t('soon') AND public.booking_planned_pack(pg_temp.t('b2')) IS NULL);
SELECT public.booking_plan_pack(pg_temp.t('b1'), pg_temp.t('soon'));
SELECT pg_temp.ok('the same plan twice is one plan', pg_temp.opts(1) = 'soon 1, late 2');
SELECT public.booking_plan_pack(pg_temp.t('b2'), pg_temp.t('soon'));
SELECT pg_temp.ok('all planned: not offered', pg_temp.opts(1) = 'late 2');
SELECT pg_temp.refused('one more than it holds', 'PACK_USED_UP', $$SELECT public.booking_plan_pack(pg_temp.t('b3'), pg_temp.t('soon'))$$);
SELECT pg_temp.refused('someone else''s pack', 'PACK_NOT_FOUND', $$SELECT public.booking_plan_pack(pg_temp.t('b3'), pg_temp.t('other'))$$);
SELECT pg_temp.refused('a pack that ends before the session', 'PACK_ENDED', $$SELECT public.booking_plan_pack(pg_temp.t('far'), pg_temp.t('soon'))$$);

UPDATE bookings SET status = 'Cancelled', cancellation_reason = 'x' WHERE id = pg_temp.t('b2');
SELECT pg_temp.ok('cancelling frees it', pg_temp.opts(1) = 'soon 1, late 2');
SELECT pg_temp.refused('a cancelled booking plans nothing', 'BOOKING_DONE', $$SELECT public.booking_plan_pack(pg_temp.t('b2'), pg_temp.t('soon'))$$);
SELECT public.redeem_package_session(pg_temp.t('soon'), pg_temp.t('b1'), '54800000-0000-0000-0000-0000000000a1', NULL, NULL, 2000, 2000, gen_random_uuid(), NULL);
SELECT pg_temp.ok('used at checkout: counted once', pg_temp.opts(1) = 'soon 1, late 2' AND (SELECT payment_status = 'paid' FROM bookings WHERE id = pg_temp.t('b1')));

SELECT pg_temp.as_user(103);
SELECT pg_temp.refused('another business cannot look', 'NOT_ALLOWED', $$SELECT pg_temp.opts(1)$$);
SELECT pg_temp.refused('or plan', 'NOT_ALLOWED', $$SELECT public.booking_plan_pack(pg_temp.t('b3'), pg_temp.t('late'))$$);
SELECT pg_temp.ok('or read a plan', public.booking_planned_pack(pg_temp.t('b1')) IS NULL);
SELECT pg_temp.as_user(106);
SELECT pg_temp.refused('a view-only login cannot plan', 'NOT_ALLOWED', $$SELECT public.booking_plan_pack(pg_temp.t('b3'), pg_temp.t('late'))$$);
SELECT pg_temp.as_user(107);
SELECT pg_temp.refused('nor a manager of another location', 'NOT_ALLOWED', $$SELECT public.booking_plan_pack(pg_temp.t('b3'), pg_temp.t('late'))$$);
SELECT pg_temp.as_user(108);
SELECT public.booking_plan_pack(pg_temp.t('b3'), pg_temp.t('late'));
SELECT pg_temp.ok('front desk can', public.booking_planned_pack(pg_temp.t('b3')) = pg_temp.t('late'));
SELECT pg_temp.ok('anon can call none of it, and nobody reads the table', NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('private_pay_options', 'booking_plan_pack', 'booking_planned_pack', '_private_pack_left') AND has_function_privilege('anon', oid, 'EXECUTE'))
  AND NOT has_table_privilege('authenticated', 'public.booking_pack_plans', 'SELECT') AND NOT has_table_privilege('anon', 'public.booking_pack_plans', 'SELECT'));

\echo fitness-7: all passed
ROLLBACK;
