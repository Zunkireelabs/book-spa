-- Fitness studio, PR 4 (migration 549): full courses. Selling, joining late, leaving, cancelled dates made up, and make-up classes.
-- A write and the check of what it wrote are separate statements: one statement cannot see rows a function in it just wrote.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK. Prints "fitness-4: all passed".
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ549 test fixture', true);

INSERT INTO organizations (id, name, code, slug, industry_type, require_customer_phone, allow_staff_overlap, enforce_staff_availability) VALUES
  ('54900000-0000-0000-0000-00000000000a', 'ZZ549 A', 'ZZ549A', 'zz549-a', 'fitness', false, false, false),
  ('54900000-0000-0000-0000-00000000000b', 'ZZ549 B', 'ZZ549B', 'zz549-b', 'fitness', false, false, false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time) VALUES
  ('54900000-0000-0000-0000-0000000000a1', 'ZZ549 A1', '54900000-0000-0000-0000-00000000000a', true, '05:00', '23:00'),
  ('54900000-0000-0000-0000-0000000000a2', 'ZZ549 A2', '54900000-0000-0000-0000-00000000000a', true, '05:00', '23:00'),
  ('54900000-0000-0000-0000-0000000000b1', 'ZZ549 B1', '54900000-0000-0000-0000-00000000000b', true, '05:00', '23:00');
-- 101 manager A1, 103 manager of org B, 104 admin, 105 staff without prices or details, 106 can only look, 107 manager A2, 108 front desk
INSERT INTO auth.users (id, email) SELECT ('54900000-0000-0000-0000-000000000' || n)::uuid, 'zz549-' || n || '@example.test' FROM unnest(ARRAY[101, 103, 104, 105, 106, 107, 108]) n;
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active, can_view_prices, can_view_customer_details)
SELECT ('54900000-0000-0000-0000-000000000' || n)::uuid, 'zz549-' || n || '@example.test', nm, r::user_role,
       ('54900000-0000-0000-0000-0000000000' || br)::uuid, ('54900000-0000-0000-0000-00000000000' || o)::uuid, 'email', vis, true, pr, pr
  FROM (VALUES (101, 'ZZ Manager', 'manager', 'a1', 'a', 'all', true), (103, 'ZZ Other', 'manager', 'b1', 'b', 'all', true), (104, 'ZZ Admin', 'admin', 'a1', 'a', 'all', true),
    (105, 'ZZ Masked', 'staff', 'a1', 'a', 'all', false), (106, 'ZZ Looker', 'staff', 'a1', 'a', 'all_view', true), (107, 'ZZ Elsewhere', 'manager', 'a2', 'a', 'all', true),
    (108, 'ZZ Desk', 'staff', 'a1', 'a', 'all', true)) v(n, nm, r, br, o, vis, pr);
INSERT INTO user_branches (user_id, branch_id) SELECT id, branch_id FROM users WHERE email LIKE 'zz549-%';
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_class, bookable_online, requires_therapist) VALUES
  ('54900000-0000-0000-0000-0000000f0002', 'ZZ549 Yoga', 60, 800, '54900000-0000-0000-0000-00000000000a', 'fixed', true, false, false);
INSERT INTO customers (id, org_id, branch_id, full_name, phone)
SELECT ('54900000-0000-0000-0000-000000000c0' || n)::uuid, '54900000-0000-0000-0000-00000000000a', '54900000-0000-0000-0000-0000000000a1', 'Person Num' || n, '+97798480000' || n || '0'
  FROM generate_series(1, 9) n;

CREATE FUNCTION pg_temp.today() RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date $$;
CREATE FUNCTION pg_temp.as_user(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', '54900000-0000-0000-0000-000000000' || n, 'role', 'authenticated')::text, true) $$;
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
CREATE FUNCTION pg_temp.c(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('54900000-0000-0000-0000-000000000c0' || n)::uuid $$;
CREATE FUNCTION pg_temp.b1() RETURNS uuid LANGUAGE sql AS $$ SELECT '54900000-0000-0000-0000-0000000000a1'::uuid $$;
CREATE FUNCTION pg_temp.svc() RETURNS uuid LANGUAGE sql AS $$ SELECT '54900000-0000-0000-0000-0000000f0002'::uuid $$;
-- an instructor and a studio of its own for every class line, so nothing overlaps
CREATE FUNCTION pg_temp.place(label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v uuid := gen_random_uuid(); r uuid := gen_random_uuid();
BEGIN
  INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff) VALUES (v, pg_temp.b1(), 'T ' || label, 'Female', '54900000-0000-0000-0000-00000000000a', true, true);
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
CREATE FUNCTION pg_temp.used(pack text) RETURNS int LANGUAGE sql AS $$ SELECT count(*)::int FROM package_redemptions WHERE package_id = pg_temp.t(pack) $$;
CREATE FUNCTION pg_temp.spot(cls text, cust int) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM bookings WHERE class_session_id = pg_temp.t(cls) AND customer_id = pg_temp.c(cust) ORDER BY (status = 'Confirmed') DESC, created_at DESC LIMIT 1 $$;
CREATE FUNCTION pg_temp.st(cls text, cust int) RETURNS text LANGUAGE sql AS $$ SELECT status || '/' || COALESCE(cancellation_reason, '-') FROM bookings WHERE id = pg_temp.spot(cls, cust) $$;
CREATE FUNCTION pg_temp.holds(cls text, cust int) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS (SELECT 1 FROM package_redemptions WHERE booking_id = pg_temp.spot(cls, cust)) $$;
CREATE FUNCTION pg_temp.booked(cls text) RETURNS int LANGUAGE sql AS $$ SELECT count(*)::int FROM bookings WHERE class_session_id = pg_temp.t(cls) AND status NOT IN ('Cancelled', 'No Show') $$;
CREATE FUNCTION pg_temp.day(d date, k text) RETURNS numeric LANGUAGE sql AS $$ SELECT (public.get_sales_day(ARRAY[pg_temp.b1()], d)->>k)::numeric $$;
CREATE FUNCTION pg_temp.person(cls text, cust int) RETURNS jsonb LANGUAGE sql AS $$ SELECT p FROM jsonb_array_elements(public.get_class(pg_temp.t(cls))->'people') p WHERE p->>'customer_id' = pg_temp.c(cust)::text $$;
CREATE FUNCTION pg_temp.add_date(label text, cancelled text, d date DEFAULT NULL, st time DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO t SELECT label, (public.course_add_date(pg_temp.t(cancelled), d, st)->>'session_id')::uuid $$;

-- ── creating a course ──
SELECT pg_temp.as_user(101);
SELECT pg_temp.place('x');
SELECT pg_temp.refused('no last date', 'COURSE_DATES_REQUIRED', $$SELECT public.class_create(pg_temp.b1(), pg_temp.svc(), '{1}', pg_temp.today() + 1, NULL, '10:00', pg_temp.t('x th'), pg_temp.t('x rm'), 5, NULL, false, 9000)$$);
SELECT pg_temp.refused('one date', 'COURSE_DATES_REQUIRED', $$SELECT public.class_create(pg_temp.b1(), pg_temp.svc(), NULL, NULL, pg_temp.today() + 1, '10:00', pg_temp.t('x th'), pg_temp.t('x rm'), 5, NULL, false, 9000)$$);
SELECT pg_temp.refused('no price', 'PRICE_INVALID', $$SELECT public.class_create(pg_temp.b1(), pg_temp.svc(), '{1}', pg_temp.today() + 1, NULL, '10:00', pg_temp.t('x th'), pg_temp.t('x rm'), 5, pg_temp.today() + 30, false, 0)$$);
SELECT pg_temp.ok('nothing is left of a refused course', NOT EXISTS (SELECT 1 FROM class_courses WHERE org_id = '54900000-0000-0000-0000-00000000000a') AND NOT EXISTS (SELECT 1 FROM package_types WHERE org_id = '54900000-0000-0000-0000-00000000000a'));
SELECT pg_temp.course('long', 80, 40000, 5);
SELECT pg_temp.ok('every date at once, not only 8 weeks', (SELECT count(*) = 80 AND bool_and(status = 'open') FROM class_sessions WHERE course_id = pg_temp.t('long')));
SELECT pg_temp.ok('the job adds nothing to a course', public.class_extend_all() IS NOT NULL);
SELECT pg_temp.ok('still 80', (SELECT count(*) = 80 FROM class_sessions WHERE course_id = pg_temp.t('long')));
SELECT pg_temp.ok('course and its own package type', (SELECT NOT co.allow_makeups AND co.price = 40000 AND ty.is_course AND NOT ty.is_active AND ty.default_sessions = 80 AND ty.service_ids = ARRAY[pg_temp.svc()]
  FROM class_courses co JOIN package_types ty ON ty.id = co.package_type_id WHERE co.id = pg_temp.t('long')));
-- a date that is not free is left out of the course, not kept as a cancelled one
SELECT pg_temp.place('gap');
SELECT public.class_create(pg_temp.b1(), pg_temp.svc(), NULL, NULL, pg_temp.today() + 2, '10:00', pg_temp.t('gap th'), pg_temp.t('gap rm'), 5);
SELECT pg_temp.ok('a clash is told', public.class_create(pg_temp.b1(), pg_temp.svc(), '{0,1,2,3,4,5,6}', pg_temp.today() + 1, NULL, '10:00', pg_temp.t('gap th'), pg_temp.t('gap rm'), 5, pg_temp.today() + 4, false, 3000) @> '{"success": false, "total": 4}');
INSERT INTO t SELECT 'gap', (public.class_create(pg_temp.b1(), pg_temp.svc(), '{0,1,2,3,4,5,6}', pg_temp.today() + 1, NULL, '10:00', pg_temp.t('gap th'), pg_temp.t('gap rm'), 5, pg_temp.today() + 4, true, 3000)->>'course_id')::uuid;
SELECT public.class_extend_all();
SELECT pg_temp.ok('three dates, for good', (SELECT count(*) = 3 AND bool_and(status = 'open') FROM class_sessions WHERE course_id = pg_temp.t('gap')));

-- ── joining before the start ──
SELECT pg_temp.course('k', 6, 6000, 3);
CREATE TEMP TABLE before_sale AS SELECT pg_temp.day(pg_temp.today(), 'money_in') AS money_in, pg_temp.day(pg_temp.today(), 'prepaid_sold') AS sold;
SELECT pg_temp.as_user(108);
SELECT pg_temp.refused('front desk cannot sell a course', 'NOT_ALLOWED', $$SELECT pg_temp.enrol('x', 'k', 1, 6000, 6000)$$);
SELECT pg_temp.as_user(107);
SELECT pg_temp.refused('nor a manager of another location', 'NOT_ALLOWED', $$SELECT pg_temp.enrol('x', 'k', 1, 6000, 6000)$$);
SELECT pg_temp.as_user(103);
SELECT pg_temp.refused('nor another organisation', 'NOT_ALLOWED', $$SELECT pg_temp.enrol('x', 'k', 1, 6000, 6000)$$);
SELECT pg_temp.as_user(101);
SELECT pg_temp.refused('above the course price', 'PRICE_TOO_HIGH', $$SELECT pg_temp.enrol('x', 'k', 1, 6001, 6000)$$);
SELECT pg_temp.refused('paying more than the price', 'TOO_MUCH', $$SELECT pg_temp.enrol('x', 'k', 1, 5000, 5001)$$);
SELECT pg_temp.refused('no price', 'PRICE_INVALID', $$SELECT pg_temp.enrol('x', 'k', 1, NULL, 0)$$);
SELECT pg_temp.refused('no method', 'METHOD_REQUIRED', $$SELECT pg_temp.enrol('x', 'k', 1, 6000, 6000, NULL, gen_random_uuid(), '[]')$$);
SELECT pg_temp.refused('nobody responsible for the rest', 'DUE_HOLDER_REQUIRED', $$SELECT public.course_enrol(pg_temp.t('k'), pg_temp.c(1), p_price => 6000, p_paid => 0, p_request_id => gen_random_uuid())$$);
SELECT pg_temp.refused('methods that do not add up', 'issue_package', $$SELECT pg_temp.enrol('x', 'k', 1, 6000, 6000, NULL, gen_random_uuid(), '[{"amount": 1000, "payment_mode": "Cash"}]')$$);
SELECT pg_temp.ok('refused: nothing sold, nothing booked', NOT EXISTS (SELECT 1 FROM packages WHERE course_id = pg_temp.t('k')) AND pg_temp.booked('k1') = 0);
SELECT pg_temp.enrol('p1', 'k', 1, 6000, 6000, NULL, '54900000-0000-0000-0000-000000009001', '[{"amount": 2000, "payment_mode": "Cash"}, {"amount": 4000, "payment_mode": "Card"}]');
SELECT pg_temp.ok('one place, six classes, one payment', (SELECT sessions_total = 6 AND final_amount = 6000 AND paid_amount = 6000 AND course_id = pg_temp.t('k') AND expiry_date = pg_temp.today() + 6 AND issued_date = pg_temp.today() FROM packages WHERE id = pg_temp.t('p1'))
  AND pg_temp.used('p1') = 6 AND (SELECT count(*) = 6 AND bool_and(status = 'Confirmed' AND payment_status = 'unpaid') FROM bookings WHERE customer_id = pg_temp.c(1)));
SELECT pg_temp.ok('the list counts later dates as left', (SELECT status = 'unused' AND sessions_used = 0 AND sessions_remaining = 6 FROM package_balances WHERE package_id = pg_temp.t('p1')));
SELECT pg_temp.enrol('p1 again', 'k', 1, 6000, 6000, NULL, '54900000-0000-0000-0000-000000009001');
SELECT pg_temp.ok('same request id: the first sale', pg_temp.t('p1 again') = pg_temp.t('p1') AND (SELECT count(*) FROM packages WHERE course_id = pg_temp.t('k')) = 1);
SELECT pg_temp.refused('that id for someone else', 'REQUEST_ID_USED', $$SELECT pg_temp.enrol('x', 'k', 2, 6000, 6000, NULL, '54900000-0000-0000-0000-000000009001')$$);
SELECT pg_temp.refused('that id for another course', 'REQUEST_ID_USED', $$SELECT pg_temp.enrol('x', 'long', 1, 6000, 6000, NULL, '54900000-0000-0000-0000-000000009001')$$);
SELECT pg_temp.refused('the same customer twice', 'ALREADY_IN_CLASS', $$SELECT pg_temp.enrol('x', 'k', 1, 6000, 6000)$$);
SELECT pg_temp.ok('income today: once, in full', (SELECT pg_temp.day(pg_temp.today(), 'money_in') - money_in = 6000 AND pg_temp.day(pg_temp.today(), 'prepaid_sold') - sold = 6000 FROM before_sale));
SELECT pg_temp.ok('Sales shows the course name', (SELECT items = 'ZZ549 Yoga' AND amount = 6000 FROM public._sales_rows(ARRAY[pg_temp.b1()], pg_temp.today(), pg_temp.today()) WHERE ref_id = pg_temp.t('p1')));
-- a new customer is made with the sale
SELECT public.course_enrol(pg_temp.t('k'), NULL, 'New Person', '+9779848000101', NULL, 'female', 6000, 1000, '[{"amount": 1000, "payment_mode": "Cash"}]', 'Hari', gen_random_uuid());
SELECT pg_temp.ok('new customer, part paid', (SELECT count(*) = 1 AND bool_and(pk.paid_amount = 1000 AND pk.due_holder_name = 'Hari' AND cu.full_name = 'New Person') FROM packages pk JOIN customers cu ON cu.id = pk.customer_id WHERE pk.course_id = pg_temp.t('k') AND pk.id <> pg_temp.t('p1')));

-- ── what a course refuses ──
SELECT pg_temp.as_user(104);
INSERT INTO t SELECT 'ten', public.class_pack_type_save(NULL, 'Ten', ARRAY[pg_temp.svc()], 10, 7000, 60);
SELECT pg_temp.refused('the course type is not a pack to edit', 'PACK_NOT_FOUND', $$SELECT public.class_pack_type_save((SELECT package_type_id FROM class_courses WHERE id = pg_temp.t('k')), 'x', ARRAY[pg_temp.svc()], 1, 1, 1)$$);
SELECT pg_temp.as_user(101);
INSERT INTO t SELECT 'pack2', (public.issue_package('54900000-0000-0000-0000-00000000000a', pg_temp.b1(), pg_temp.t('ten'), pg_temp.c(2), 'Person', NULL, NULL, NULL, 7000, NULL, NULL, NULL, NULL, NULL, 'Cash', NULL)).id;
SELECT pg_temp.refused('the course type sold as a pack', 'COURSE_ONLY', $$SELECT public.issue_package('54900000-0000-0000-0000-00000000000a', pg_temp.b1(), (SELECT package_type_id FROM class_courses WHERE id = pg_temp.t('k')), pg_temp.c(2), 'Person', NULL, NULL, NULL, 6000, NULL, NULL, NULL, NULL, NULL, 'Cash', NULL)$$);
SELECT pg_temp.refused('a drop-in', 'COURSE_ONLY', $$SELECT public.class_book(pg_temp.t('k1'), pg_temp.c(2))$$);
SELECT pg_temp.refused('an ordinary pack', 'COURSE_ONLY', $$SELECT public.class_book(pg_temp.t('k1'), pg_temp.c(2), p_package => pg_temp.t('pack2'))$$);
SELECT pg_temp.refused('the waitlist', 'COURSE_ONLY', $$SELECT public.class_wait_add(pg_temp.t('k1'), pg_temp.c(2))$$);
SELECT pg_temp.single('one', 1, 3);
SELECT pg_temp.refused('a course place in an ordinary class', 'PACK_WRONG_CLASS', $$SELECT public.class_book(pg_temp.t('one'), pg_temp.c(1), p_package => pg_temp.t('p1'))$$);
SELECT pg_temp.ok('nor is it offered there', public.class_pay_options(pg_temp.t('one'), pg_temp.c(1))->'packs' = '[]');
INSERT INTO t SELECT 'one2', (public.class_book(pg_temp.t('one'), pg_temp.c(2))->>'booking_id')::uuid;
SELECT pg_temp.refused('a course class on another pack, through the back door', 'PACK_CLASS_ONLY', $$SELECT public.redeem_package_session(pg_temp.t('pack2'), pg_temp.spot('k1', 1), pg_temp.b1())$$);

-- ── one full date sells nothing ──
SELECT pg_temp.course('f', 4, 4000, 1);
SELECT pg_temp.enrol('f1p', 'f', 3, 4000, 4000);
SELECT public.class_cancel_spot(pg_temp.spot('f' || n, 3)) FROM unnest(ARRAY[1, 2, 4]) n;
SELECT pg_temp.refused('the third date is full', 'CLASS_FULL: The class on ', $$SELECT pg_temp.enrol('x', 'f', 4, 4000, 4000)$$);
SELECT pg_temp.ok('all or nothing', NOT EXISTS (SELECT 1 FROM packages WHERE customer_id = pg_temp.c(4)) AND NOT EXISTS (SELECT 1 FROM bookings WHERE customer_id = pg_temp.c(4)));

-- ── joining halfway, and from a class that is running or not closed yet ──
SELECT pg_temp.course('h', 8, 8000, 5, true);
SELECT pg_temp.enrol('h1p', 'h', 1, 8000, 8000);
SELECT pg_temp.shift('h1', interval '-2 days'); SELECT pg_temp.shift('h2', interval '-3 hours'); SELECT pg_temp.shift('h3', interval '-10 minutes');
SELECT pg_temp.ok('classes left: 5 of 8', (public.get_class(pg_temp.t('h5'))->'course') @> '{"left": 5, "total": 8, "price": 8000, "allow_makeups": true}');
SELECT pg_temp.ok('6 from the one running now, 7 from the one that ended', public.get_class(pg_temp.t('h3'))->'course'->>'left' = '6' AND public.get_class(pg_temp.t('h2'))->'course'->>'left' = '7');
SELECT pg_temp.enrol('h2p', 'h', 2, 5000, 5000);
SELECT pg_temp.ok('halfway: the five left, for a lower price', pg_temp.used('h2p') = 5 AND pg_temp.spot('h3', 2) IS NULL
  AND (SELECT sessions_total = 5 AND base_amount = 8000 AND discount_amount = 3000 AND final_amount = 5000 AND paid_amount = 5000 FROM packages WHERE id = pg_temp.t('h2p')));
SELECT pg_temp.enrol('h3p', 'h', 3, 6000, 0, 'h3');
SELECT pg_temp.ok('from the running class: it counts', pg_temp.used('h3p') = 6 AND pg_temp.st('h3', 3) = 'Confirmed/-');
SELECT pg_temp.ok('on credit: what is left shows in the class', (pg_temp.person('h3', 3)->>'course_due')::numeric = 6000 AND pg_temp.person('h3', 3)->>'due' = '0');
SELECT pg_temp.as_user(105);
SELECT pg_temp.ok('no amounts for a login without prices', pg_temp.person('h3', 3)->'course_due' = 'null' AND public.get_class(pg_temp.t('h3'))->'course'->'price' = 'null');
SELECT pg_temp.as_user(101);
SELECT public.class_pack_collect(pg_temp.t('h3p'), '[{"amount": 6000, "payment_mode": "Cash"}]', gen_random_uuid());
SELECT pg_temp.ok('the rest of a course is taken like a pack', (pg_temp.person('h3', 3)->>'course_due')::numeric = 0);

-- ── attendance, income on the sale day only ──
CREATE TEMP TABLE before_close AS SELECT pg_temp.day(pg_temp.today(), 'money_in') AS money_in, pg_temp.day(pg_temp.today(), 'prepaid_sold') AS sold;
SELECT pg_temp.as_user(108);
SELECT public.class_close(pg_temp.t('h3'), ARRAY[pg_temp.spot('h3', 3)]);
SELECT pg_temp.as_user(101);
SELECT pg_temp.ok('came: paid by the course; missed: used', pg_temp.st('h3', 3) = 'Completed/-' AND pg_temp.st('h3', 1) = 'No Show/-' AND pg_temp.holds('h3', 1)
  AND (SELECT array_agg(payment_mode) = ARRAY['SessionPackage'] FROM payments WHERE booking_id = pg_temp.spot('h3', 3)));
SELECT pg_temp.ok('closing brings no income', (SELECT money_in = pg_temp.day(pg_temp.today(), 'money_in') AND sold = pg_temp.day(pg_temp.today(), 'prepaid_sold') FROM before_close));
SELECT pg_temp.refused('a class of a course is not given back', 'COURSE_NO_GIVE_BACK', $$SELECT public.class_give_back(pg_temp.spot('h3', 1))$$);

-- ── make-up classes ──
SELECT pg_temp.as_user(101);
SELECT pg_temp.single('mk', 1, 20); SELECT pg_temp.single('mk full', 1, 21);
SELECT public.class_book(pg_temp.t('mk full'), pg_temp.c(9));
SELECT pg_temp.course('other', 4, 3000, 2);
SELECT public.course_save(pg_temp.t('h'), false);
SELECT pg_temp.as_user(108);
SELECT pg_temp.refused('make-ups off', 'MAKEUPS_OFF', $$SELECT public.course_makeup(pg_temp.spot('h3', 1), pg_temp.t('mk'))$$);
SELECT pg_temp.refused('front desk cannot switch them on', 'NOT_ALLOWED', $$SELECT public.course_save(pg_temp.t('h'), true)$$);
SELECT pg_temp.as_user(101);
SELECT public.course_save(pg_temp.t('h'), true);
SELECT pg_temp.as_user(108);
SELECT pg_temp.ok('offered beside the no-show only', pg_temp.person('h3', 1)->>'can_make_up' = 'true' AND pg_temp.person('h3', 3)->>'can_make_up' = 'false');
SELECT pg_temp.refused('who came cannot', 'NOT_MISSED', $$SELECT public.course_makeup(pg_temp.spot('h3', 3), pg_temp.t('mk'))$$);
SELECT pg_temp.refused('a full class', 'CLASS_FULL', $$SELECT public.course_makeup(pg_temp.spot('h3', 1), pg_temp.t('mk full'))$$);
SELECT pg_temp.refused('a closed class', 'CLASS_NOT_OPEN', $$SELECT public.course_makeup(pg_temp.spot('h3', 1), pg_temp.t('h3'))$$);
SELECT pg_temp.ok('refused: the class stays with the missed one', pg_temp.holds('h3', 1) AND pg_temp.booked('mk') = 0);
SELECT pg_temp.as_user(106);
SELECT pg_temp.refused('a login that can only look', 'NOT_ALLOWED', $$SELECT public.course_makeup(pg_temp.spot('h3', 1), pg_temp.t('mk'))$$);
SELECT pg_temp.as_user(103);
SELECT pg_temp.refused('another organisation', 'NOT_ALLOWED', $$SELECT public.course_makeup(pg_temp.spot('h3', 1), pg_temp.t('mk'))$$);
SELECT pg_temp.as_user(108);
SELECT public.course_makeup(pg_temp.spot('h3', 1), pg_temp.t('mk'));   -- after the last day of the course (today + 8): not checked
SELECT pg_temp.ok('booked into an ordinary class, the redemption moved with an audit row', pg_temp.st('mk', 1) = 'Confirmed/-' AND pg_temp.holds('mk', 1) AND NOT pg_temp.holds('h3', 1) AND pg_temp.used('h1p') = 8
  AND EXISTS (SELECT 1 FROM audit_logs WHERE table_name = 'package_redemptions' AND action_type = 'ADMIN_CORRECTION' AND old_data->>'booking_id' = pg_temp.spot('h3', 1)::text
    AND new_data->>'booking_id' = pg_temp.spot('mk', 1)::text AND changed_by = '54900000-0000-0000-0000-000000000108'));
SELECT pg_temp.ok('the missed class says when it is made up', pg_temp.person('h3', 1) @> jsonb_build_object('made_up_on', pg_temp.today() + 20, 'can_make_up', false) AND pg_temp.person('mk', 1) @> '{"is_makeup": true, "due": 0}');
SELECT pg_temp.ok('and still which place it is, for Leave course', pg_temp.person('h3', 1) @> jsonb_build_object('package_id', pg_temp.t('h1p'), 'course_left', false));
SELECT pg_temp.refused('once only', 'MAKEUP_USED', $$SELECT public.course_makeup(pg_temp.spot('h3', 1), pg_temp.t('other1'))$$);
SELECT public.class_cancel_spot(pg_temp.spot('mk', 1));
SELECT pg_temp.ok('a cancelled make-up stays used', pg_temp.holds('mk', 1) AND pg_temp.booked('mk') = 0);
SELECT pg_temp.refused('a missed make-up is not made up again', 'MAKEUPS_OFF|MAKEUP_USED', $$SELECT public.course_makeup(pg_temp.spot('mk', 1), pg_temp.t('other1'))$$);
-- a cancelled spot, made up in another course; that class is then cancelled by the studio
SELECT pg_temp.ok('cancelling a course spot frees the date and keeps it used, even on time', public.class_cancel_spot(pg_temp.spot('h7', 1)) @> '{"late": false, "pack_returned": false, "pack_used": true, "course": true}');
SELECT pg_temp.ok('freed and used', pg_temp.st('h7', 1) = 'Cancelled/Cancelled by customer' AND pg_temp.holds('h7', 1) AND pg_temp.used('h1p') = 8);
SELECT public.course_makeup(pg_temp.spot('h7', 1), pg_temp.t('other1'));
SELECT pg_temp.ok('into a class of another course', pg_temp.st('other1', 1) = 'Confirmed/-' AND pg_temp.holds('other1', 1));
SELECT pg_temp.as_user(101);
SELECT public.class_cancel(pg_temp.t('other1'), NULL);
SELECT pg_temp.ok('the studio cancels the make-up: it can be made up again', pg_temp.holds('h7', 1) AND NOT pg_temp.holds('other1', 1) AND pg_temp.person('h7', 1)->>'can_make_up' = 'true' AND pg_temp.used('h1p') = 8);
SELECT public.course_makeup(pg_temp.spot('h7', 1), pg_temp.t('other2'));
SELECT pg_temp.ok('and is', pg_temp.holds('other2', 1));

-- ── leaving: later spots only, no money ──
SELECT pg_temp.shift('h4', interval '-75 minutes');   -- it has started, so it is not a later class
SELECT pg_temp.as_user(108);
SELECT pg_temp.refused('front desk cannot take someone off', 'NOT_ALLOWED', $$SELECT public.course_leave(pg_temp.t('h1p'))$$);
SELECT pg_temp.as_user(101);
SELECT pg_temp.refused('an ordinary pack is not a course', 'NOT_ALLOWED', $$SELECT public.course_leave(pg_temp.t('pack2'))$$);
CREATE TEMP TABLE before_leave AS SELECT pg_temp.day(pg_temp.today(), 'money_in') AS money_in, paid_amount, final_amount FROM packages WHERE id = pg_temp.t('h1p');
SELECT pg_temp.ok('left: h5, h6, h8 and the make-up are freed', public.course_leave(pg_temp.t('h1p'), 'Moved away') @> '{"changed": true, "freed": 4}');
SELECT pg_temp.ok('later spots only', pg_temp.st('h5', 1) = 'Cancelled/Moved away' AND pg_temp.st('h8', 1) = 'Cancelled/Moved away' AND pg_temp.st('other2', 1) = 'Cancelled/Moved away'
  AND pg_temp.st('h4', 1) = 'Confirmed/-' AND pg_temp.st('h1', 1) = 'Confirmed/-' AND pg_temp.used('h1p') = 8);
SELECT pg_temp.ok('others stay', pg_temp.booked('h5') = 2 AND pg_temp.st('h5', 2) = 'Confirmed/-');
SELECT pg_temp.ok('no money moved', (SELECT b.money_in = pg_temp.day(pg_temp.today(), 'money_in') AND b.paid_amount = p.paid_amount AND b.final_amount = p.final_amount FROM before_leave b, packages p WHERE p.id = pg_temp.t('h1p')) AND NOT EXISTS (SELECT 1 FROM payment_refunds r JOIN bookings b ON b.id = r.booking_id WHERE b.customer_id = pg_temp.c(1)));
SELECT pg_temp.ok('twice changes nothing', public.course_leave(pg_temp.t('h1p')) @> '{"changed": false, "freed": 0}');
SELECT pg_temp.refused('no make-up for someone who left', 'COURSE_LEFT', $$SELECT public.course_makeup(pg_temp.spot('h5', 1), pg_temp.t('other3'))$$);
SELECT pg_temp.ok('the made up class knows they left', pg_temp.person('h3', 1)->>'course_left' = 'true');
SELECT pg_temp.ok('nor is it offered', pg_temp.person('h5', 1) @> '{"can_make_up": false, "course_left": true}');
SELECT pg_temp.enrol('h1 back', 'h', 1, 3000, 3000);
SELECT pg_temp.ok('they can join again', pg_temp.used('h1 back') = 4);

-- ── a cancelled date, made up ──
-- 1 stays, 2 cancels d2 themselves, 3 leaves, 4 joins after the cancellation
SELECT pg_temp.course('d', 5, 5000, 6);
SELECT pg_temp.enrol('d' || n || 'p', 'd', n, 5000, 5000) FROM generate_series(1, 3) n;
SELECT public.class_cancel_spot(pg_temp.spot('d2', 2), 'Class cancelled');   -- the same words as the studio's own reason
SELECT pg_temp.refused('an open class is not made up', 'NOT_CANCELLED', $$SELECT public.course_add_date(pg_temp.t('d2'))$$);
SELECT public.class_cancel(pg_temp.t('d2'), 'Water leak');
SELECT pg_temp.ok('cancelled: their class is back', pg_temp.used('d1p') = 4 AND pg_temp.used('d2p') = 5 AND pg_temp.used('d3p') = 4);
SELECT public.course_leave(pg_temp.t('d3p'));
SELECT pg_temp.enrol('d4p', 'd', 4, 4000, 4000);
SELECT pg_temp.ok('the panel says where extending puts it', public.get_class(pg_temp.t('d2'))->'course' @> jsonb_build_object('extend_on', pg_temp.today() + 9, 'made_up_on', NULL, 'left', 4, 'total', 5));
SELECT pg_temp.as_user(108);
SELECT pg_temp.refused('front desk cannot', 'NOT_ALLOWED', $$SELECT public.course_add_date(pg_temp.t('d2'))$$);
SELECT pg_temp.as_user(101);
SELECT pg_temp.refused('not a course', 'NOT_A_COURSE', $$SELECT public.course_add_date(pg_temp.t('one'))$$);
SELECT pg_temp.add_date('d6', 'd2');
SELECT pg_temp.ok('extended: same weekday and time, after the end', (SELECT date = pg_temp.today() + 9 AND start_time = '10:00' AND course_id = pg_temp.t('d') AND makes_up = pg_temp.t('d2') AND schedule_id IS NOT NULL FROM class_sessions WHERE id = pg_temp.t('d6')));
SELECT pg_temp.ok('only who lost that class', pg_temp.booked('d6') = 1 AND pg_temp.st('d6', 1) = 'Confirmed/-' AND pg_temp.used('d1p') = 5 AND pg_temp.used('d4p') = 4);
SELECT pg_temp.ok('valid to the new last day', (SELECT expiry_date = pg_temp.today() + 9 FROM packages WHERE id = pg_temp.t('d1p')));
SELECT pg_temp.refused('the same date twice', 'ALREADY_MADE_UP', $$SELECT public.course_add_date(pg_temp.t('d2'))$$);
SELECT pg_temp.refused('or as a replacement', 'ALREADY_MADE_UP', $$SELECT public.course_add_date(pg_temp.t('d2'), pg_temp.today() + 3, '15:00')$$);
SELECT pg_temp.ok('all classes stays 5', public.get_class(pg_temp.t('d2'))->'course' @> jsonb_build_object('total', 5, 'made_up_on', pg_temp.today() + 9));
-- two more dates cancelled, made up one after the other
SELECT public.class_cancel(pg_temp.t('d3'), NULL); SELECT public.class_cancel(pg_temp.t('d4'), NULL);
SELECT pg_temp.ok('two classes back', pg_temp.used('d1p') = 3 AND pg_temp.used('d2p') = 3 AND pg_temp.used('d4p') = 2);
SELECT pg_temp.refused('a time that has passed', 'DATE_PASSED', $$SELECT public.course_add_date(pg_temp.t('d3'), pg_temp.today() - 1)$$);
SELECT pg_temp.ok('a busy instructor is told, nothing is written', public.course_add_date(pg_temp.t('d3'), pg_temp.today() + 1) @> '{"success": false}');
SELECT pg_temp.add_date('d7', 'd3', pg_temp.today() + 3, '15:00');
SELECT pg_temp.ok('replacement: that day and time, one class each', (SELECT start_time = '15:00' AND schedule_id IS NULL FROM class_sessions WHERE id = pg_temp.t('d7')) AND pg_temp.booked('d7') = 3 AND pg_temp.used('d1p') = 4 AND pg_temp.used('d4p') = 3);
SELECT pg_temp.add_date('d8', 'd4');
SELECT pg_temp.ok('and the second', pg_temp.booked('d8') = 3 AND pg_temp.used('d1p') = 5 AND pg_temp.used('d2p') = 5 AND pg_temp.used('d4p') = 4);
SELECT public.class_cancel(pg_temp.t('d7'), NULL);
SELECT pg_temp.add_date('d9', 'd7', pg_temp.today() + 4, '15:00');
SELECT pg_temp.ok('a cancelled replacement can be made up too', pg_temp.booked('d9') = 3 AND pg_temp.used('d1p') = 5);

-- ── changes keep everyone and the course ──
SELECT pg_temp.course('w', 6, 6000, 5);
SELECT pg_temp.enrol('w1p', 'w', 5, 6000, 6000);
SELECT pg_temp.ok('one date', public.class_change(pg_temp.t('w1'), pg_temp.today() + 1, '16:00', pg_temp.t('w th'), pg_temp.t('w rm'), 5) @> '{"success": true}');
SELECT pg_temp.ok('every class day', public.class_change_weekly(pg_temp.t('w2'), true, NULL, '17:00', NULL, NULL, NULL) @> '{"success": true}');
SELECT pg_temp.ok('everyone stays, in the course', (SELECT count(*) = 6 AND bool_and(status = 'open') AND count(*) FILTER (WHERE start_time = '17:00') = 5 FROM class_sessions WHERE course_id = pg_temp.t('w'))
  AND (SELECT count(*) = 6 FROM bookings WHERE customer_id = pg_temp.c(5) AND status = 'Confirmed') AND pg_temp.used('w1p') = 6 AND NOT EXISTS (SELECT 1 FROM class_schedules WHERE org_id = '54900000-0000-0000-0000-00000000000a' AND start_time = '17:00' AND course_id IS NULL));
SELECT public.class_stop_weekly(pg_temp.t('w4'), true, true);
SELECT pg_temp.ok('ended early: the classes are back on the place', pg_temp.used('w1p') = 3 AND (SELECT status = 'partially_used' OR status = 'unused' FROM package_balances WHERE package_id = pg_temp.t('w1p')));

-- a course moved past its last day keeps its places valid to the new date
CREATE FUNCTION pg_temp.ends(pack text) RETURNS int LANGUAGE sql AS $$ SELECT expiry_date - pg_temp.today() FROM packages WHERE id = pg_temp.t(pack) $$;
SELECT pg_temp.course('v', 3, 3000, 5);
SELECT pg_temp.enrol('v1p', 'v', 6, 3000, 3000); SELECT pg_temp.enrol('v2p', 'v', 7, 3000, 3000);
SELECT public.course_leave(pg_temp.t('v2p'));
CREATE TEMP TABLE pack2_ends AS SELECT pg_temp.ends('pack2') AS n;
UPDATE packages SET expiry_date = pg_temp.today() + 3 WHERE id = pg_temp.t('pack2');   -- an ordinary pack that also ends that day
SELECT pg_temp.ok('valid to the last class', pg_temp.ends('v1p') = 3 AND pg_temp.ends('v2p') = 3);
SELECT public.class_change(pg_temp.t('v3'), pg_temp.today() + 5, '10:00', pg_temp.t('v th'), pg_temp.t('v rm'), 5);
SELECT pg_temp.ok('one date moved later', pg_temp.ends('v1p') = 5 AND pg_temp.ends('v2p') = 3 AND pg_temp.ends('pack2') = 3);
SELECT public.class_change(pg_temp.t('v3'), pg_temp.today() + 3, '10:00', pg_temp.t('v th'), pg_temp.t('v rm'), 5);
SELECT pg_temp.ok('moved back: never lowered', pg_temp.ends('v1p') = 5);
SELECT public.class_change_weekly(pg_temp.t('v3'), false, EXTRACT(DOW FROM pg_temp.today() + 9)::int, NULL, NULL, NULL, NULL);
SELECT pg_temp.ok('a new weekday, 6 days later', (SELECT date = pg_temp.today() + 9 FROM class_sessions WHERE id = pg_temp.t('v3')) AND pg_temp.ends('v1p') = 9 AND pg_temp.ends('v2p') = 3 AND pg_temp.ends('pack2') = 3);
UPDATE packages SET expiry_date = pg_temp.today() + (SELECT n FROM pack2_ends) WHERE id = pg_temp.t('pack2');

-- ── two profiles of one person ──
SELECT pg_temp.as_user(104);
SELECT public.merge_customers(pg_temp.c(8), pg_temp.c(5));
SELECT pg_temp.ok('place and spots move together', (SELECT customer_id FROM packages WHERE id = pg_temp.t('w1p')) = pg_temp.c(8) AND pg_temp.st('w1', 8) = 'Confirmed/-');
SELECT pg_temp.as_user(101);
SELECT public.class_cancel(pg_temp.t('w1'), NULL);
SELECT pg_temp.add_date('w7', 'w1', pg_temp.today() + 12, '18:00');
SELECT pg_temp.ok('and still count as one person', pg_temp.st('w7', 8) = 'Confirmed/-');

-- ── class by class is as it was ──
SELECT pg_temp.place('plain');
-- from the day after tomorrow, so cancelling is on time at any hour
SELECT pg_temp.ok('weekly: 8 weeks, no course', public.class_create(pg_temp.b1(), pg_temp.svc(), ARRAY[extract(dow FROM pg_temp.today() + 2)::int], pg_temp.today() + 2, NULL, '10:00', pg_temp.t('plain th'), pg_temp.t('plain rm'), 5) @> '{"success": true, "created": 8, "course_id": null}');
INSERT INTO t SELECT 'plain1', id FROM class_sessions WHERE therapist_id = pg_temp.t('plain th') ORDER BY date LIMIT 1;
SELECT public.class_book(pg_temp.t('plain1'), pg_temp.c(6));
SELECT public.class_book(pg_temp.t('plain1'), pg_temp.c(2), p_package => pg_temp.t('pack2'));
SELECT pg_temp.ok('drop-in and pack', pg_temp.booked('plain1') = 2 AND pg_temp.used('pack2') = 1 AND public.get_class(pg_temp.t('plain1'))->'course' = 'null');
SELECT pg_temp.ok('a pack is given back on time as before', public.class_cancel_spot(pg_temp.spot('plain1', 2)) @> '{"pack_returned": true, "course": false}');
SELECT pg_temp.ok('its balance counts as before', (SELECT status = 'unused' AND sessions_used = 0 FROM package_balances WHERE package_id = pg_temp.t('pack2')));

-- ── nothing is open to the client ──
SET LOCAL ROLE authenticated;
SELECT pg_temp.refused('no writing to the course table', 'permission denied', $$UPDATE public.class_courses SET price = 1$$);
SELECT set_config('request.jwt.claims', '{"sub":"54900000-0000-0000-0000-000000000103","role":"authenticated"}', true);
SELECT pg_temp.ok('another organisation sees none', NOT EXISTS (SELECT 1 FROM public.class_courses WHERE org_id = '54900000-0000-0000-0000-00000000000a'));
SELECT set_config('request.jwt.claims', '{"sub":"54900000-0000-0000-0000-000000000108","role":"authenticated"}', true);
SELECT pg_temp.ok('staff of the location do', EXISTS (SELECT 1 FROM public.class_courses));
RESET ROLE;
SELECT pg_temp.ok('anon can call none of it', NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
  AND (proname LIKE 'course\_%' OR proname LIKE '\_course\_%' OR proname IN ('class_create', '_class_add_spot')) AND has_function_privilege('anon', oid, 'EXECUTE')));
SELECT pg_temp.ok('the helpers are closed to logins too', NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
  AND (proname LIKE '\_course\_%' OR proname = '_class_add_spot') AND has_function_privilege('authenticated', oid, 'EXECUTE')));

\echo fitness-4: all passed
ROLLBACK;
