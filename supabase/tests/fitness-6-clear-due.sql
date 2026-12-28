-- Fitness studio, PR 6 (migration 551): clearing what someone still owes when they leave a full course.
-- A write and the check of what it wrote are separate statements: one statement cannot see rows a function in it just wrote.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK. Prints "fitness-6: all passed".
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ551 test fixture', true);

INSERT INTO organizations (id, name, code, slug, industry_type, require_customer_phone, allow_staff_overlap, enforce_staff_availability) VALUES
  ('55100000-0000-0000-0000-00000000000a', 'ZZ551 A', 'ZZ551A', 'zz551-a', 'fitness', false, false, false),
  ('55100000-0000-0000-0000-00000000000b', 'ZZ551 B', 'ZZ551B', 'zz551-b', 'fitness', false, false, false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time) VALUES
  ('55100000-0000-0000-0000-0000000000a1', 'ZZ551 A1', '55100000-0000-0000-0000-00000000000a', true, '05:00', '23:00'),
  ('55100000-0000-0000-0000-0000000000a2', 'ZZ551 A2', '55100000-0000-0000-0000-00000000000a', true, '05:00', '23:00'),
  ('55100000-0000-0000-0000-0000000000b1', 'ZZ551 B1', '55100000-0000-0000-0000-00000000000b', true, '05:00', '23:00');
-- 101 manager A1, 103 manager of org B, 104 admin, 105 staff without prices or details, 106 can only look, 107 manager A2, 108 front desk
INSERT INTO auth.users (id, email) SELECT ('55100000-0000-0000-0000-000000000' || n)::uuid, 'zz551-' || n || '@example.test' FROM unnest(ARRAY[101, 103, 104, 105, 106, 107, 108]) n;
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active, can_view_prices, can_view_customer_details)
SELECT ('55100000-0000-0000-0000-000000000' || n)::uuid, 'zz551-' || n || '@example.test', nm, r::user_role,
       ('55100000-0000-0000-0000-0000000000' || br)::uuid, ('55100000-0000-0000-0000-00000000000' || o)::uuid, 'email', vis, true, pr, pr
  FROM (VALUES (101, 'ZZ Manager', 'manager', 'a1', 'a', 'all', true), (103, 'ZZ Other', 'manager', 'b1', 'b', 'all', true), (104, 'ZZ Admin', 'admin', 'a1', 'a', 'all', true),
    (105, 'ZZ Masked', 'staff', 'a1', 'a', 'all', false), (106, 'ZZ Looker', 'staff', 'a1', 'a', 'all_view', true), (107, 'ZZ Elsewhere', 'manager', 'a2', 'a', 'all', true),
    (108, 'ZZ Desk', 'staff', 'a1', 'a', 'all', true)) v(n, nm, r, br, o, vis, pr);
INSERT INTO user_branches (user_id, branch_id) SELECT id, branch_id FROM users WHERE email LIKE 'zz551-%';
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_class, bookable_online, requires_therapist) VALUES
  ('55100000-0000-0000-0000-0000000f0002', 'ZZ551 Yoga', 60, 800, '55100000-0000-0000-0000-00000000000a', 'fixed', true, false, false);
INSERT INTO customers (id, org_id, branch_id, full_name, phone)
SELECT ('55100000-0000-0000-0000-000000000c0' || n)::uuid, '55100000-0000-0000-0000-00000000000a', '55100000-0000-0000-0000-0000000000a1', 'Person Num' || n, '+97798510000' || n || '0'
  FROM generate_series(1, 9) n;

CREATE FUNCTION pg_temp.today() RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date $$;
CREATE FUNCTION pg_temp.as_user(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', '55100000-0000-0000-0000-000000000' || n, 'role', 'authenticated')::text, true) $$;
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
CREATE FUNCTION pg_temp.c(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('55100000-0000-0000-0000-000000000c0' || n)::uuid $$;
CREATE FUNCTION pg_temp.b1() RETURNS uuid LANGUAGE sql AS $$ SELECT '55100000-0000-0000-0000-0000000000a1'::uuid $$;
CREATE FUNCTION pg_temp.svc() RETURNS uuid LANGUAGE sql AS $$ SELECT '55100000-0000-0000-0000-0000000f0002'::uuid $$;
-- an instructor and a studio of its own for every class line, so nothing overlaps
CREATE FUNCTION pg_temp.place(label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v uuid := gen_random_uuid(); r uuid := gen_random_uuid();
BEGIN
  INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff) VALUES (v, pg_temp.b1(), 'T ' || label, 'Female', '55100000-0000-0000-0000-00000000000a', true, true);
  INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES (r, pg_temp.b1(), 'R ' || label, 20, true);
  INSERT INTO t VALUES (label || ' th', v), (label || ' rm', r);
END $$;
-- a course on `n` days in a row from tomorrow; its dates are label1 .. labelN
CREATE FUNCTION pg_temp.course(label text, n int, price numeric, spots int, makeups boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
DECLARE x jsonb;
BEGIN
  PERFORM pg_temp.place(label);
  x := public.class_create(pg_temp.b1(), pg_temp.svc(), '{0,1,2,3,4,5,6}', pg_temp.today() + 1, NULL, '10:00', pg_temp.t(label || ' th'), pg_temp.t(label || ' rm'), spots, pg_temp.today() + n, false, price, makeups);
  IF x->>'success' <> 'true' THEN RAISE EXCEPTION 'course %: %', label, x; END IF;
  INSERT INTO t VALUES (label, (x->>'course_id')::uuid);
  INSERT INTO t SELECT label || row_number() OVER (ORDER BY date), id FROM class_sessions WHERE course_id = (x->>'course_id')::uuid;
END $$;
CREATE FUNCTION pg_temp.single(label text, spots int, d int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.place(label);
  PERFORM public.class_create(pg_temp.b1(), pg_temp.svc(), NULL, NULL, pg_temp.today() + d, '10:00', pg_temp.t(label || ' th'), pg_temp.t(label || ' rm'), spots);
  INSERT INTO t SELECT label, id FROM class_sessions WHERE therapist_id = pg_temp.t(label || ' th');
END $$;
-- puts a class (and the spots in it) `delta` from now: a course in its third week without waiting for one
CREATE FUNCTION pg_temp.shift(cls text, delta interval) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('app.class_write', 'on', true);
  UPDATE class_sessions SET start_datetime = now() + delta, end_datetime = now() + delta + interval '1 hour', date = ((now() + delta) AT TIME ZONE 'Asia/Kathmandu')::date WHERE id = pg_temp.t(cls);
  UPDATE bookings SET date = ((now() + delta) AT TIME ZONE 'Asia/Kathmandu')::date WHERE class_session_id = pg_temp.t(cls);
  PERFORM set_config('app.class_write', 'off', true);
END $$;
-- a place sold in a course; how many classes it holds; one person's spot in a class; its status
CREATE FUNCTION pg_temp.enrol(label text, crs text, cust int, price numeric, paid numeric, sess text DEFAULT NULL, req uuid DEFAULT gen_random_uuid(), tenders jsonb DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO t SELECT label, (public.course_enrol(pg_temp.t(crs), pg_temp.c(cust), NULL, NULL, NULL, NULL, price, paid,
    COALESCE(tenders, CASE WHEN paid > 0 THEN jsonb_build_array(jsonb_build_object('amount', paid, 'payment_mode', 'Cash')) END), 'Payer', req, pg_temp.t(sess))->>'package_id')::uuid $$;
CREATE FUNCTION pg_temp.spot(cls text, cust int) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM bookings WHERE class_session_id = pg_temp.t(cls) AND customer_id = pg_temp.c(cust) ORDER BY (status = 'Confirmed') DESC, created_at DESC LIMIT 1 $$;
CREATE FUNCTION pg_temp.st(cls text, cust int) RETURNS text LANGUAGE sql AS $$ SELECT status || '/' || COALESCE(cancellation_reason, '-') FROM bookings WHERE id = pg_temp.spot(cls, cust) $$;
CREATE FUNCTION pg_temp.holds(cls text, cust int) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS (SELECT 1 FROM package_redemptions WHERE booking_id = pg_temp.spot(cls, cust)) $$;
CREATE FUNCTION pg_temp.booked(cls text) RETURNS int LANGUAGE sql AS $$ SELECT count(*)::int FROM bookings WHERE class_session_id = pg_temp.t(cls) AND status NOT IN ('Cancelled', 'No Show') $$;
CREATE FUNCTION pg_temp.day(d date, k text) RETURNS numeric LANGUAGE sql AS $$ SELECT (public.get_sales_day(ARRAY[pg_temp.b1()], d)->>k)::numeric $$;
CREATE FUNCTION pg_temp.person(cls text, cust int) RETURNS jsonb LANGUAGE sql AS $$ SELECT p FROM jsonb_array_elements(public.get_class(pg_temp.t(cls))->'people') p WHERE p->>'customer_id' = pg_temp.c(cust)::text $$;
CREATE FUNCTION pg_temp.pay(pack text, amt numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.class_pack_collect(pg_temp.t(pack), jsonb_build_array(jsonb_build_object('amount', amt, 'payment_mode', 'Cash')), gen_random_uuid(), 'Payer') $$;
-- the money owed report: the balance of one pack (NULL = not listed), and the total
CREATE FUNCTION pg_temp.owed(pack text) RETURNS numeric LANGUAGE sql AS $$
  SELECT (r->>'balance')::numeric FROM jsonb_array_elements(public.get_report_money_owed(ARRAY[pg_temp.b1()])->'rows') r WHERE r->>'id' = pg_temp.t(pack)::text $$;
CREATE FUNCTION pg_temp.owed_all() RETURNS numeric LANGUAGE sql AS $$ SELECT (public.get_report_money_owed(ARRAY[pg_temp.b1()])->'totals'->>'amount')::numeric $$;
CREATE FUNCTION pg_temp.sales() RETURNS jsonb LANGUAGE sql AS $$ SELECT public.get_sales_day(ARRAY[pg_temp.b1()], pg_temp.today()) - 'computed_at' $$;
CREATE FUNCTION pg_temp.audits(pack text) RETURNS int LANGUAGE sql AS $$ SELECT count(*)::int FROM audit_logs WHERE table_name = 'packages' AND record_id = pg_temp.t(pack) $$;

SELECT pg_temp.ok('one course_leave, for logins only', (SELECT count(*) = 1 AND bool_and(has_function_privilege('authenticated', oid, 'EXECUTE') AND NOT has_function_privilege('anon', oid, 'EXECUTE'))
  FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'course_leave'));
SELECT pg_temp.ok('the report rows stay closed to logins', NOT has_function_privilege('authenticated', 'public._rmo_rows(uuid[],date,date)', 'EXECUTE'));
SELECT pg_temp.refused('never below 0', 'due_cleared', $$INSERT INTO packages (org_id, branch_id, package_type_id, issued_date, expiry_date, paid_amount, sessions_total, due_cleared) VALUES ('55100000-0000-0000-0000-00000000000a', pg_temp.b1(), gen_random_uuid(), pg_temp.today(), pg_temp.today(), 0, 1, -1)$$);

-- five places of 6000: 1 to 3 paid 4500 (1 clears, 2 does not, 3 stays), 4 paid in full, 5 paid nothing
SELECT pg_temp.as_user(101);
SELECT pg_temp.course('k', 4, 6000, 9, true);
SELECT pg_temp.enrol('p' || n, 'k', n, 6000, CASE n WHEN 4 THEN 6000 WHEN 5 THEN 0 ELSE 4500 END) FROM generate_series(1, 5) n;
SELECT pg_temp.ok('a sale clears nothing', (SELECT bool_and(due_cleared = 0) FROM packages WHERE course_id = pg_temp.t('k')));
SELECT pg_temp.ok('owed before', pg_temp.owed_all() = 10500 AND pg_temp.owed('p1') = 1500 AND pg_temp.owed('p4') IS NULL AND pg_temp.owed('p5') = 6000);
SELECT pg_temp.ok('the class says so', pg_temp.person('k1', 1) @> '{"course_due": 1500, "course_cleared": 0}' AND pg_temp.person('k1', 4) @> '{"course_due": 0, "course_cleared": 0}');
CREATE TEMP TABLE sales AS SELECT pg_temp.sales() AS day;
SELECT pg_temp.ok('Sales has the money', (SELECT (day->>'money_in')::numeric = 19500 FROM sales));

-- ── who may not ──
SELECT pg_temp.as_user(108);
SELECT pg_temp.refused('front desk', 'NOT_ALLOWED', $$SELECT public.course_leave(pg_temp.t('p1'), NULL, true)$$);
SELECT pg_temp.as_user(105);
SELECT pg_temp.refused('staff without prices', 'NOT_ALLOWED', $$SELECT public.course_leave(pg_temp.t('p1'), NULL, true)$$);
SELECT pg_temp.as_user(106);
SELECT pg_temp.refused('a login that only looks', 'NOT_ALLOWED', $$SELECT public.course_leave(pg_temp.t('p1'), NULL, true)$$);
SELECT pg_temp.as_user(107);
SELECT pg_temp.refused('a manager of another location', 'NOT_ALLOWED', $$SELECT public.course_leave(pg_temp.t('p1'), NULL, true)$$);
SELECT pg_temp.as_user(103);
SELECT pg_temp.refused('another organisation', 'NOT_ALLOWED', $$SELECT public.course_leave(pg_temp.t('p1'), NULL, true)$$);
SELECT pg_temp.ok('nothing changed', (SELECT due_cleared = 0 AND course_left_at IS NULL FROM packages WHERE id = pg_temp.t('p1')) AND pg_temp.audits('p1') = 0);

-- ── cleared ──
SELECT pg_temp.as_user(101);
CREATE TEMP TABLE before_leave AS SELECT * FROM packages WHERE id = pg_temp.t('p1');
SELECT pg_temp.ok('left and cleared', public.course_leave(pg_temp.t('p1'), 'Moved away', true) = '{"success": true, "changed": true, "freed": 4, "cleared": 1500}');
SELECT pg_temp.ok('only the clearing and the leaving changed', (SELECT p.due_cleared = 1500 AND p.course_left_at IS NOT NULL
  AND to_jsonb(p) - 'due_cleared' - 'course_left_at' = to_jsonb(b) - 'due_cleared' - 'course_left_at' FROM packages p, before_leave b WHERE p.id = b.id));
SELECT pg_temp.ok('who, how much and why', (SELECT count(*) = 1 AND bool_and(changed_by = '55100000-0000-0000-0000-000000000101' AND branch_id = pg_temp.b1() AND reason = 'Moved away' AND action_type = 'ADMIN_CORRECTION'
  AND (old_data->>'due_cleared')::numeric = 0 AND (new_data->>'due_cleared')::numeric = 1500) FROM audit_logs WHERE table_name = 'packages' AND record_id = pg_temp.t('p1')));
SELECT pg_temp.ok('no payment is recorded', (SELECT sum(amount) = 4500 FROM package_tenders WHERE package_id = pg_temp.t('p1')) AND NOT EXISTS (SELECT 1 FROM package_payments WHERE package_id = pg_temp.t('p1') AND received_on IS NOT NULL));
SELECT pg_temp.ok('Sales of the sale day is the same', (SELECT day = pg_temp.sales() FROM sales));
SELECT pg_temp.ok('not in money owed', pg_temp.owed('p1') IS NULL AND pg_temp.owed_all() = 9000);
SELECT pg_temp.ok('the class shows it cleared', pg_temp.person('k1', 1) @> '{"course_due": 0, "course_cleared": 1500, "course_left": true}');
SELECT pg_temp.refused('nothing can be collected any more', 'NOTHING_LEFT', $$SELECT pg_temp.pay('p1', 1)$$);
SELECT pg_temp.as_user(105);
SELECT pg_temp.ok('hidden from a login without prices', pg_temp.person('k1', 1) @> '{"course_due": null, "course_cleared": null}');
SELECT pg_temp.as_user(101);
SELECT pg_temp.ok('a second call changes nothing', public.course_leave(pg_temp.t('p1'), NULL, true) = '{"success": true, "changed": false, "freed": 0, "cleared": 0}');
SELECT pg_temp.ok('really nothing', (SELECT due_cleared = 1500 FROM packages WHERE id = pg_temp.t('p1')) AND pg_temp.audits('p1') = 1);

-- ── not cleared: as before ──
SELECT pg_temp.ok('left without clearing', public.course_leave(pg_temp.t('p2')) @> '{"changed": true, "freed": 4, "cleared": 0}');
SELECT pg_temp.ok('still owed, no audit row', pg_temp.owed('p2') = 1500 AND pg_temp.audits('p2') = 0 AND pg_temp.person('k1', 2) @> '{"course_due": 1500, "course_cleared": 0, "course_left": true}');
SELECT pg_temp.ok('too late to clear by leaving again', public.course_leave(pg_temp.t('p2'), NULL, true) @> '{"changed": false, "cleared": 0}');
SELECT pg_temp.ok('so it stays owed', pg_temp.owed('p2') = 1500);
SELECT pg_temp.ok('and can be paid', pg_temp.pay('p2', 1500) @> '{"success": true, "left": 0}');
SELECT pg_temp.ok('paid', pg_temp.owed('p2') IS NULL AND (SELECT paid_amount = 6000 AND due_cleared = 0 FROM packages WHERE id = pg_temp.t('p2')));

-- ── the edges ──
SELECT pg_temp.ok('nothing owed, nothing cleared', public.course_leave(pg_temp.t('p4'), NULL, true) @> '{"changed": true, "cleared": 0}');
SELECT pg_temp.ok('and no audit row', (SELECT due_cleared = 0 FROM packages WHERE id = pg_temp.t('p4')) AND pg_temp.audits('p4') = 0);
SELECT pg_temp.ok('NULL is no', public.course_leave(pg_temp.t('p5'), NULL, NULL) @> '{"changed": true, "cleared": 0}');
SELECT pg_temp.ok('so all is owed', pg_temp.owed('p5') = 6000);

-- paid a part later, then a missed class made up: from that row the rest is known too, and only the rest is cleared
SELECT pg_temp.ok('500 more', pg_temp.pay('p3', 500) @> '{"left": 1000}');
SELECT pg_temp.course('o', 4, 3000, 5);
SELECT public.class_cancel_spot(pg_temp.spot('k1', 3), NULL, NULL);
SELECT public.course_makeup(pg_temp.spot('k1', 3), pg_temp.t('o3'));
SELECT pg_temp.ok('known beside the made up class', pg_temp.person('k1', 3)->>'made_up_on' IS NOT NULL AND pg_temp.person('k1', 3) @> '{"course_pack": false, "course_due": 1000}');
SELECT pg_temp.ok('the rest is cleared', public.course_leave(pg_temp.t('p3'), NULL, true) @> '{"cleared": 1000}');
SELECT pg_temp.ok('with a reason of its own', (SELECT reason ~ 'cleared' FROM audit_logs WHERE table_name = 'packages' AND record_id = pg_temp.t('p3')) AND pg_temp.owed('p3') IS NULL);
SELECT pg_temp.enrol('p1 back', 'k', 1, 6000, 1000);
SELECT pg_temp.ok('joining again is a new sale that owes its own rest', pg_temp.owed('p1 back') = 5000 AND pg_temp.owed('p1') IS NULL AND pg_temp.owed_all() = 11000);

\echo fitness-6: all passed
ROLLBACK;
