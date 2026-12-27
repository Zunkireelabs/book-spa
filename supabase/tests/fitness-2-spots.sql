-- Fitness studio, PR 2 (migration 547): people in classes, cancelling, attendance, waitlist and what other screens must ignore.
-- A write and the check of what it wrote are separate statements: one statement cannot see rows a function in it just wrote.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK. Prints "fitness-2: all passed".
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ547 test fixture', true);

INSERT INTO organizations (id, name, code, slug, industry_type, require_customer_phone, allow_staff_overlap, enforce_staff_availability) VALUES
  ('54700000-0000-0000-0000-00000000000a', 'ZZ547 A', 'ZZ547A', 'zz547-a', 'fitness', false, false, false),
  ('54700000-0000-0000-0000-00000000000b', 'ZZ547 B', 'ZZ547B', 'zz547-b', 'fitness', false, false, false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time) VALUES
  ('54700000-0000-0000-0000-0000000000a1', 'ZZ547 A1', '54700000-0000-0000-0000-00000000000a', true, '05:00', '23:00'),
  ('54700000-0000-0000-0000-0000000000a2', 'ZZ547 A2', '54700000-0000-0000-0000-00000000000a', true, '05:00', '23:00'),
  ('54700000-0000-0000-0000-0000000000b1', 'ZZ547 B1', '54700000-0000-0000-0000-00000000000b', true, '05:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('54700000-0000-0000-0000-0000000e00a1', '54700000-0000-0000-0000-0000000000a1', 'Studio A', 20, true),
  ('54700000-0000-0000-0000-0000000e00a2', '54700000-0000-0000-0000-0000000000a1', 'Studio B', 20, true);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff) VALUES
  ('54700000-0000-0000-0000-000000000001', '54700000-0000-0000-0000-0000000000a1', 'Asha', 'Female', '54700000-0000-0000-0000-00000000000a', true, true),
  ('54700000-0000-0000-0000-000000000002', '54700000-0000-0000-0000-0000000000a1', 'Bina', 'Female', '54700000-0000-0000-0000-00000000000a', true, true);
-- 101 manager A1, 102 own-only (Bina), 103 manager of org B, 104 admin, 105 staff without prices or details, 106 can only look, 107 manager A2, 108 front desk
INSERT INTO auth.users (id, email) SELECT ('54700000-0000-0000-0000-000000000' || n)::uuid, 'zz547-' || n || '@example.test' FROM generate_series(101, 108) n;
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active, can_view_prices, can_view_customer_details)
SELECT ('54700000-0000-0000-0000-000000000' || n)::uuid, 'zz547-' || n || '@example.test', nm, r::user_role,
       ('54700000-0000-0000-0000-0000000000' || br)::uuid, ('54700000-0000-0000-0000-00000000000' || o)::uuid, 'email', vis, true, pr, pr
  FROM (VALUES (101, 'ZZ Manager', 'manager', 'a1', 'a', 'all', true), (102, 'ZZ Own', 'staff', 'a1', 'a', 'own', true), (103, 'ZZ Other', 'manager', 'b1', 'b', 'all', true),
    (104, 'ZZ Admin', 'admin', 'a1', 'a', 'all', true), (105, 'ZZ Masked', 'staff', 'a1', 'a', 'all', false), (106, 'ZZ Looker', 'staff', 'a1', 'a', 'all_view', true),
    (107, 'ZZ Elsewhere', 'manager', 'a2', 'a', 'all', true), (108, 'ZZ Desk', 'staff', 'a1', 'a', 'all', true)) v(n, nm, r, br, o, vis, pr);
INSERT INTO user_branches (user_id, branch_id) SELECT id, branch_id FROM users WHERE email LIKE 'zz547-%';
UPDATE therapists SET user_id = '54700000-0000-0000-0000-000000000102' WHERE id = '54700000-0000-0000-0000-000000000002';
INSERT INTO service_categories (org_id, name) VALUES ('54700000-0000-0000-0000-00000000000a', 'ZZ Yoga');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_combo) VALUES
  ('54700000-0000-0000-0000-0000000f0001', 'ZZ547 Private', 60, 2000, '54700000-0000-0000-0000-00000000000a', 'fixed', false);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, category, is_class, bookable_online, requires_therapist) VALUES
  ('54700000-0000-0000-0000-0000000f0002', 'ZZ547 Yoga', 60, 800, '54700000-0000-0000-0000-00000000000a', 'fixed', 'ZZ Yoga', true, false, false);
-- customers c1 .. c9
INSERT INTO customers (id, org_id, branch_id, full_name, phone, gender)
SELECT ('54700000-0000-0000-0000-000000000c0' || n)::uuid, '54700000-0000-0000-0000-00000000000a', '54700000-0000-0000-0000-0000000000a1', 'Person Num' || n, '+97798470000' || n || '0', NULL
  FROM generate_series(1, 9) n;
INSERT INTO customers (id, org_id, branch_id, full_name, phone) VALUES ('54700000-0000-0000-0000-000000000cb1', '54700000-0000-0000-0000-00000000000b', '54700000-0000-0000-0000-0000000000b1', 'Foreign', '+9779847000099');

CREATE FUNCTION pg_temp.today() RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date $$;
CREATE FUNCTION pg_temp.as_user(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', '54700000-0000-0000-0000-000000000' || n, 'role', 'authenticated')::text, true) $$;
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
CREATE FUNCTION pg_temp.c(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('54700000-0000-0000-0000-000000000c0' || n)::uuid $$;
-- A class made directly (own instructor and studio, so nothing overlaps) that starts `delta` from now, on calendar day `d`.
-- The late rule reads start_datetime, so "exactly 12 hours" can be tested without waiting for a clock.
CREATE FUNCTION pg_temp.cls(label text, spots int, delta interval, d date DEFAULT NULL, th uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_th uuid := th; v_rm uuid := gen_random_uuid(); v_id uuid;
BEGIN
  IF v_th IS NULL THEN
    v_th := gen_random_uuid();
    INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff) VALUES (v_th, '54700000-0000-0000-0000-0000000000a1', 'T ' || label, 'Female', '54700000-0000-0000-0000-00000000000a', true, true);
  END IF;
  INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES (v_rm, '54700000-0000-0000-0000-0000000000a1', 'R ' || label, 20, true);
  INSERT INTO class_sessions (org_id, branch_id, slot_date, service_id, date, start_time, end_time, start_datetime, end_datetime, therapist_id, room_id, spots)
  SELECT '54700000-0000-0000-0000-00000000000a', '54700000-0000-0000-0000-0000000000a1', x.d, '54700000-0000-0000-0000-0000000f0002', x.d, '10:00', '11:00', now() + delta, now() + delta + interval '1 hour', v_th, v_rm, cls.spots
    FROM (SELECT COALESCE(cls.d, ((now() + delta) AT TIME ZONE 'Asia/Kathmandu')::date) AS d) x RETURNING id INTO v_id;
  INSERT INTO t VALUES (label, v_id);
END $$;
CREATE FUNCTION pg_temp.book(label text, cls text, cust int, req uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO t SELECT label, (public.class_book(pg_temp.t(cls), pg_temp.c(cust), NULL, NULL, NULL, NULL, false, req)->>'booking_id')::uuid $$;
CREATE FUNCTION pg_temp.pay(label text, amt numeric, mode text DEFAULT 'Cash') RETURNS void LANGUAGE sql AS $$
  INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (pg_temp.t(label), amt, mode, '54700000-0000-0000-0000-000000000101') $$;
CREATE FUNCTION pg_temp.st(label text) RETURNS text LANGUAGE sql AS $$ SELECT status || '/' || payment_status || '/' || COALESCE(cancellation_reason, '-') FROM bookings WHERE id = pg_temp.t(label) $$;
CREATE FUNCTION pg_temp.booked(cls text) RETURNS int LANGUAGE sql AS $$ SELECT count(*)::int FROM bookings WHERE class_session_id = pg_temp.t(cls) AND status NOT IN ('Cancelled', 'No Show') $$;
CREATE FUNCTION pg_temp.waiting(cls text) RETURNS int LANGUAGE sql AS $$ SELECT count(*)::int FROM class_waitlist WHERE class_session_id = pg_temp.t(cls) AND status = 'waiting' $$;

-- ── booking ──
SELECT pg_temp.as_user(108);
SELECT pg_temp.cls('A', 3, interval '3 days');
SELECT pg_temp.book('A1', 'A', 1, '54700000-0000-0000-0000-000000009001');
SELECT pg_temp.ok('spot is a confirmed booking with the class price, no staff, no room', EXISTS (SELECT 1 FROM bookings b JOIN class_sessions c ON c.id = b.class_session_id
  WHERE b.id = pg_temp.t('A1') AND b.status = 'Confirmed' AND b.final_amount = 800 AND b.therapist_id IS NULL AND b.room_id IS NULL
    AND b.date = c.date AND b.start_time = c.start_time AND b.created_by = '54700000-0000-0000-0000-000000000108'));
SELECT pg_temp.book('A1 again', 'A', 1, '54700000-0000-0000-0000-000000009001');
SELECT pg_temp.ok('same request id: first result', pg_temp.t('A1 again') = pg_temp.t('A1') AND pg_temp.booked('A') = 1);
SELECT pg_temp.refused('request id with another customer', 'REQUEST_ID_USED', $$SELECT pg_temp.book('x', 'A', 2, '54700000-0000-0000-0000-000000009001')$$);
SELECT pg_temp.refused('same customer twice', 'ALREADY_IN_CLASS', $$SELECT pg_temp.book('x', 'A', 1)$$);
SELECT pg_temp.refused('another organisation''s customer', 'CUSTOMER_NOT_FOUND', $$SELECT public.class_book(pg_temp.t('A'), '54700000-0000-0000-0000-000000000cb1')$$);
SELECT pg_temp.refused('no customer', 'CUSTOMER_REQUIRED', $$SELECT public.class_book(pg_temp.t('A'))$$);
SELECT public.class_book(pg_temp.t('A'), NULL, 'Nima New', '9847111111', 'nima@example.test', 'female');
SELECT pg_temp.ok('new customer saved with gender', (SELECT gender = 'female' AND email = 'nima@example.test' FROM customers WHERE org_id = '54700000-0000-0000-0000-00000000000a' AND full_name = 'Nima New'));
SELECT public.class_book(pg_temp.t('A'), NULL, 'Ram', NULL, NULL, NULL, true);
SELECT pg_temp.ok('walk-in has no profile', (SELECT customer_id IS NULL AND is_walk_in AND customer_name = 'Walk-in · Ram' FROM bookings WHERE class_session_id = pg_temp.t('A') AND is_walk_in));
SELECT pg_temp.refused('full class', 'CLASS_FULL', $$SELECT pg_temp.book('x', 'A', 2)$$);

SELECT pg_temp.cls('G', 9, interval '3 days');
SELECT public.class_book(pg_temp.t('G'), pg_temp.c(1), NULL, NULL, NULL, 'male');
SELECT pg_temp.ok('gender fills a blank profile', (SELECT gender FROM customers WHERE id = pg_temp.c(1)) = 'male');
SELECT public.class_cancel_spot((SELECT id FROM bookings WHERE class_session_id = pg_temp.t('G')));
SELECT public.class_book(pg_temp.t('G'), pg_temp.c(1), NULL, NULL, NULL, 'female');
SELECT pg_temp.ok('gender is never overwritten', (SELECT gender FROM customers WHERE id = pg_temp.c(1)) = 'male');
SELECT pg_temp.refused('unknown gender', 'GENDER_INVALID', $$SELECT public.class_book(pg_temp.t('G'), pg_temp.c(2), NULL, NULL, NULL, 'x')$$);
UPDATE organizations SET require_customer_phone = true WHERE id = '54700000-0000-0000-0000-00000000000a';
SELECT pg_temp.refused('phone needed for a new customer', 'PHONE_REQUIRED', $$SELECT public.class_book(pg_temp.t('G'), NULL, 'No Phone')$$);
UPDATE organizations SET require_customer_phone = false, class_drop_ins = false WHERE id = '54700000-0000-0000-0000-00000000000a';
SELECT pg_temp.refused('drop-ins switched off', 'DROP_INS_OFF', $$SELECT pg_temp.book('x', 'G', 2)$$);
UPDATE organizations SET class_drop_ins = true WHERE id = '54700000-0000-0000-0000-00000000000a';
UPDATE services SET price_npr = 950 WHERE id = '54700000-0000-0000-0000-0000000f0002';
SELECT pg_temp.book('G2', 'G', 2);
SELECT pg_temp.ok('a new price reaches new spots only', (SELECT final_amount FROM bookings WHERE id = pg_temp.t('G2')) = 950 AND (SELECT final_amount FROM bookings WHERE id = pg_temp.t('A1')) = 800);
UPDATE services SET price_npr = 800 WHERE id = '54700000-0000-0000-0000-0000000f0002';

-- ── while it runs, after it ends, closing ──
SELECT pg_temp.cls('run', 5, interval '-30 minutes', pg_temp.today());
SELECT pg_temp.book('run1', 'run', 1);
SELECT pg_temp.cls('ended', 5, interval '-3 hours', pg_temp.today());
SELECT pg_temp.book('end1', 'ended', 1); SELECT pg_temp.book('end2', 'ended', 2); SELECT pg_temp.book('end3', 'ended', 3); SELECT pg_temp.book('end4', 'ended', 4);
SELECT public.class_cancel_spot(pg_temp.t('end4'));
SELECT pg_temp.refused('close before the start', 'CLASS_NOT_STARTED', $$SELECT public.class_close(pg_temp.t('A'), '{}')$$);
SELECT pg_temp.refused('an id from another class', 'SPOT_NOT_IN_CLASS', $$SELECT public.class_close(pg_temp.t('ended'), ARRAY[pg_temp.t('end1'), pg_temp.t('run1')])$$);
SELECT pg_temp.refused('a cancelled spot cannot have come', 'SPOT_NOT_IN_CLASS', $$SELECT public.class_close(pg_temp.t('ended'), ARRAY[pg_temp.t('end4')])$$);
SELECT pg_temp.ok('a refused close changed nothing', pg_temp.booked('ended') = 3);
SELECT pg_temp.pay('end3', 800);
SELECT pg_temp.ok('close counts', public.class_close(pg_temp.t('ended'), ARRAY[pg_temp.t('end1'), pg_temp.t('end3')]) @> '{"came": 2, "no_show": 1}');
SELECT pg_temp.ok('ticked came, the rest no-show', pg_temp.st('end1') = 'Completed/unpaid/-' AND pg_temp.st('end2') = 'No Show/unpaid/-' AND pg_temp.st('end3') = 'Completed/paid/-');
SELECT pg_temp.refused('closing twice', 'CLASS_NOT_OPEN', $$SELECT public.class_close(pg_temp.t('ended'), '{}')$$);
SELECT pg_temp.refused('no one joins a closed class', 'CLASS_NOT_OPEN', $$SELECT pg_temp.book('x', 'ended', 5)$$);
SELECT pg_temp.refused('no cancelling after closing', 'SPOT_NOT_ACTIVE', $$SELECT public.class_cancel_spot(pg_temp.t('end1'))$$);
SELECT pg_temp.pay('end1', 800);
SELECT pg_temp.ok('someone who came can pay after closing', pg_temp.st('end1') = 'Completed/paid/-');

-- ── on time and late ──
SELECT pg_temp.cls('h12', 9, interval '12 hours'); SELECT pg_temp.cls('h11', 9, interval '11 hours 59 minutes');
SELECT pg_temp.book('h12a', 'h12', 1); SELECT pg_temp.book('h11a', 'h11', 1); SELECT pg_temp.book('h11b', 'h11', 2); SELECT pg_temp.book('h11c', 'h11', 3);
SELECT pg_temp.pay('h12a', 800);
SELECT pg_temp.refused('keep is refused on time', 'KEEP_NOT_ALLOWED', $$SELECT public.class_cancel_spot(pg_temp.t('h12a'), NULL, true)$$);
SELECT pg_temp.ok('exactly 12 hours is on time', public.class_cancel_spot(pg_temp.t('h12a')) @> '{"late": false, "refunded": true}');
SELECT pg_temp.ok('and a paid drop-in is refunded', pg_temp.st('h12a') = 'Cancelled/refunded/Cancelled by customer' AND (SELECT sum(amount) FROM payment_refunds WHERE booking_id = pg_temp.t('h12a')) = 800);
SELECT pg_temp.ok('one minute under is late', public.class_cancel_spot(pg_temp.t('h11a')) @> '{"late": true, "refunded": false}');
SELECT pg_temp.ok('with the exact reason', pg_temp.st('h11a') = 'Cancelled/unpaid/Late cancellation');
SELECT pg_temp.refused('keep is refused when nothing was paid', 'KEEP_NOT_ALLOWED', $$SELECT public.class_cancel_spot(pg_temp.t('h11b'), NULL, true)$$);
UPDATE organizations SET class_cancel_hours = 2 WHERE id = '54700000-0000-0000-0000-00000000000a';
SELECT pg_temp.ok('a changed limit counts', public.class_cancel_spot(pg_temp.t('h11b')) @> '{"late": false}');
UPDATE organizations SET class_cancel_hours = 12 WHERE id = '54700000-0000-0000-0000-00000000000a';

-- late and paid, the evening before a morning class: ask, then keep or refund
SELECT pg_temp.cls('late', 2, interval '11 hours', pg_temp.today() + 1);
SELECT pg_temp.book('late1', 'late', 1); SELECT pg_temp.book('late2', 'late', 2);
SELECT pg_temp.pay('late1', 300); SELECT pg_temp.pay('late2', 800);
SELECT pg_temp.refused('late and paid asks first', 'CHOOSE_REFUND', $$SELECT public.class_cancel_spot(pg_temp.t('late1'))$$);
SELECT pg_temp.ok('and wrote nothing', pg_temp.st('late1') = 'Confirmed/partial/-');
SELECT pg_temp.as_user(101);
CREATE TEMP TABLE money AS SELECT public.get_sales_day(ARRAY['54700000-0000-0000-0000-0000000000a1']::uuid[], pg_temp.today()) AS before;
SELECT pg_temp.as_user(108);
SELECT pg_temp.ok('keep', public.class_cancel_spot(pg_temp.t('late1'), NULL, true) @> '{"late": true, "kept": true, "refunded": false}');
SELECT pg_temp.ok('kept as a no-show with the reason, though the class is tomorrow', pg_temp.st('late1') = 'No Show/partial/Late cancellation');
SELECT pg_temp.ok('no refund row', NOT EXISTS (SELECT 1 FROM payment_refunds WHERE booking_id = pg_temp.t('late1')));
SELECT pg_temp.as_user(101);
SELECT pg_temp.ok('money in is unchanged', (SELECT before FROM money) = public.get_sales_day(ARRAY['54700000-0000-0000-0000-0000000000a1']::uuid[], pg_temp.today()));
SELECT pg_temp.ok('a kept payment is income on the class day', public.get_sales_day(ARRAY['54700000-0000-0000-0000-0000000000a1']::uuid[], pg_temp.today() + 1)::text LIKE '%"key": "noshow"%');
SELECT pg_temp.as_user(108);
SELECT pg_temp.ok('the place is free', pg_temp.booked('late') = 1);
SELECT pg_temp.book('late1b', 'late', 1);
SELECT pg_temp.ok('refund', public.class_cancel_spot(pg_temp.t('late2'), NULL, false) @> '{"late": true, "kept": false, "refunded": true}');
SELECT pg_temp.ok('refunded in full', pg_temp.st('late2') = 'Cancelled/refunded/Late cancellation' AND (SELECT sum(amount) FROM payment_refunds WHERE booking_id = pg_temp.t('late2')) = 800);
SELECT pg_temp.as_user(101);
SELECT pg_temp.ok('studio cancels: the person is on the call list', public.class_cancel(pg_temp.t('late'), NULL) @> '{"success": true, "people": [{"name": "Person Num1", "phone": "+9779847000010", "waiting": false}]}');
SELECT pg_temp.ok('and the kept payment is untouched', pg_temp.st('late1') = 'No Show/partial/Late cancellation' AND NOT EXISTS (SELECT 1 FROM payment_refunds WHERE booking_id = pg_temp.t('late1')));

-- nobody else is a no-show early
INSERT INTO bookings (id, branch_id, service_id, therapist_id, customer_name, date, start_time, status, base_amount, discount_amount) VALUES
  ('54700000-0000-0000-0000-0000000b0001', '54700000-0000-0000-0000-0000000000a1', '54700000-0000-0000-0000-0000000f0001', '54700000-0000-0000-0000-000000000001', 'ZZ Private', pg_temp.today() + 5, '15:00', 'Confirmed', 2000, 0);
SELECT pg_temp.refused('ordinary booking', 'FUTURE_BOOKING', $$UPDATE bookings SET status = 'No Show', cancellation_reason = 'Late cancellation' WHERE id = '54700000-0000-0000-0000-0000000b0001'$$);
SELECT pg_temp.refused('class spot without the class flag', 'FUTURE_BOOKING|CLASS_SPOT', $$UPDATE bookings SET status = 'No Show', cancellation_reason = 'Late cancellation' WHERE id = pg_temp.t('A1')$$);

-- ── the guard ──
SELECT pg_temp.refused('guard: status', 'CLASS_SPOT', $$UPDATE bookings SET status = 'Cancelled' WHERE id = pg_temp.t('A1')$$);
SELECT pg_temp.refused('guard: date', 'CLASS_SPOT', $$UPDATE bookings SET date = date + 1 WHERE id = pg_temp.t('A1')$$);
SELECT pg_temp.refused('guard: time', 'CLASS_SPOT', $$UPDATE bookings SET start_time = '12:00' WHERE id = pg_temp.t('A1')$$);
SELECT pg_temp.refused('guard: service', 'CLASS_SPOT', $$UPDATE bookings SET service_id = '54700000-0000-0000-0000-0000000f0001' WHERE id = pg_temp.t('A1')$$);
SELECT pg_temp.refused('guard: instructor', 'CLASS_SPOT', $$UPDATE bookings SET therapist_id = '54700000-0000-0000-0000-000000000001' WHERE id = pg_temp.t('A1')$$);
SELECT pg_temp.refused('guard: room', 'CLASS_SPOT', $$UPDATE bookings SET room_id = '54700000-0000-0000-0000-0000000e00a1' WHERE id = pg_temp.t('A1')$$);
SELECT pg_temp.refused('guard: leaving its class', 'CLASS_SPOT', $$UPDATE bookings SET class_session_id = NULL WHERE id = pg_temp.t('A1')$$);
SELECT pg_temp.refused('guard: delete', 'CLASS_SPOT', $$DELETE FROM bookings WHERE id = pg_temp.t('A1')$$);
SELECT pg_temp.refused('guard: insert into a class', 'CLASS_SPOT', $$INSERT INTO bookings (branch_id, service_id, class_session_id, customer_name, date, start_time, status, base_amount, discount_amount)
  VALUES ('54700000-0000-0000-0000-0000000000a1', '54700000-0000-0000-0000-0000000f0002', pg_temp.t('G'), 'x', pg_temp.today() + 3, '10:00', 'Pending', 800, 0)$$);
SELECT pg_temp.refused('guard: insert of a class type', 'CLASS_SPOT', $$INSERT INTO bookings (branch_id, service_id, customer_name, date, start_time, status, base_amount, discount_amount)
  VALUES ('54700000-0000-0000-0000-0000000000a1', '54700000-0000-0000-0000-0000000f0002', 'x', pg_temp.today() + 3, '10:00', 'Pending', 800, 0)$$);
SELECT pg_temp.refused('guard: an ordinary booking cannot become a class', 'CLASS_SPOT', $$UPDATE bookings SET service_id = '54700000-0000-0000-0000-0000000f0002' WHERE id = '54700000-0000-0000-0000-0000000b0001'$$);
UPDATE bookings SET discount_amount = 100, discount_status = 'approved', discount_approved_by = '54700000-0000-0000-0000-000000000101' WHERE id = pg_temp.t('A1');
SELECT pg_temp.pay('A1', 700);
SELECT pg_temp.ok('discount and payment pass the guard', (SELECT final_amount = 700 AND payment_status = 'paid' FROM bookings WHERE id = pg_temp.t('A1')));
SELECT pg_temp.as_user(104);
SELECT public.admin_correct_booking(pg_temp.t('G2'), '{"status": "Cancelled"}', 'ZZ547 admin correction');
SELECT pg_temp.ok('admin correction still works', pg_temp.st('G2') LIKE 'Cancelled/%');

-- ── who may ──
SELECT pg_temp.as_user(103);
SELECT pg_temp.refused('another organisation', 'NOT_ALLOWED', $$SELECT pg_temp.book('x', 'G', 3)$$);
SELECT pg_temp.refused('another organisation cannot read', 'NOT_ALLOWED', $$SELECT public.get_class(pg_temp.t('A'))$$);
SELECT pg_temp.ok('nor see which class a booking is in', public.class_spot_info(pg_temp.t('A1')) IS NULL);
SELECT pg_temp.as_user(107);
SELECT pg_temp.refused('another branch', 'NOT_ALLOWED', $$SELECT pg_temp.book('x', 'G', 3)$$);
SELECT pg_temp.refused('another branch: cancel', 'NOT_ALLOWED', $$SELECT public.class_cancel_spot(pg_temp.t('A1'))$$);
SELECT pg_temp.refused('another branch: payments', 'NOT_ALLOWED', $$SELECT public.class_payment_history(pg_temp.t('A1'))$$);
SELECT pg_temp.as_user(106);
SELECT pg_temp.refused('a login that can only look', 'NOT_ALLOWED', $$SELECT pg_temp.book('x', 'G', 3)$$);
SELECT pg_temp.as_user(102);
SELECT pg_temp.refused('own-only login: a colleague''s class', 'NOT_ALLOWED', $$SELECT pg_temp.book('x', 'G', 3)$$);
SELECT pg_temp.cls('mine', 9, interval '-10 minutes', pg_temp.today(), '54700000-0000-0000-0000-000000000002');
SELECT pg_temp.book('mine1', 'mine', 3);
SELECT pg_temp.pay('mine1', 800);
SELECT pg_temp.refused('own-only login: no payments', 'NOT_ALLOWED', $$SELECT public.class_payment_history(pg_temp.t('mine1'))$$);
SELECT pg_temp.ok('own-only login closes the class it teaches', public.class_close(pg_temp.t('mine'), ARRAY[pg_temp.t('mine1')]) @> '{"came": 1}');
SELECT pg_temp.refused('staff cannot cancel a class', 'NOT_ALLOWED', $$SELECT public.class_cancel(pg_temp.t('G'), NULL)$$);
SELECT pg_temp.as_user(105);
SELECT pg_temp.ok('restricted login: name, phone and money masked', (SELECT p->>'name' = 'Person N.' AND p->>'phone' <> '+9779847000010' AND p->'email' = 'null' AND p->'price' = 'null' AND p->'due' = 'null' AND p->'paid' = 'null'
  FROM jsonb_array_elements(public.get_class(pg_temp.t('A'))->'people') p WHERE p->>'booking_id' = pg_temp.t('A1')::text));
SELECT pg_temp.refused('login without prices: no payments', 'NOT_ALLOWED', $$SELECT public.class_payment_history(pg_temp.t('A1'))$$);
SELECT pg_temp.refused('settings are for admins', 'NOT_ALLOWED', $$SELECT public.class_settings_save(5, false)$$);
SELECT pg_temp.as_user(104);
SELECT public.class_settings_save(24, NULL);
SELECT pg_temp.ok('settings: one at a time', (SELECT class_cancel_hours = 24 AND class_drop_ins FROM organizations WHERE id = '54700000-0000-0000-0000-00000000000a'));
SELECT pg_temp.refused('settings: over a week', 'HOURS_INVALID', $$SELECT public.class_settings_save(169, NULL)$$);
SELECT public.class_settings_save(12, true);
SELECT pg_temp.ok('grants', NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('class_book', 'class_cancel_spot', 'class_close', 'class_wait_add', 'class_wait_book', 'class_wait_remove', 'get_class', 'get_class_waitlist', 'class_spot_info', 'class_payment_history', 'class_settings_save')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')))
  AND NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('_class_staff_ok', '_class_can_read', '_class_take', '_class_day_closed', '_class_booked', '_class_people', '_class_waiting', '_class_end', '_class_move_spots', '_class_customer', '_class_add_spot', 'guard_class_spot')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE')))
  AND NOT has_table_privilege('authenticated', 'class_waitlist', 'INSERT') AND NOT has_table_privilege('anon', 'class_waitlist', 'SELECT'));

-- ── payment history ──
SELECT pg_temp.as_user(101);
SELECT pg_temp.ok('payments, refund, who and when', (SELECT h->'payments'->0->>'by' = 'ZZ Manager' AND (h->'payments'->0->>'amount')::numeric = 800 AND h->'payments'->0->>'mode' = 'Cash'
    AND (h->'payments'->0->>'at')::timestamptz = now() AND h->'refunds'->0->>'by' = 'ZZ Desk' AND (h->'refunds'->0->>'amount')::numeric = 800
  FROM public.class_payment_history(pg_temp.t('h12a')) h));
SELECT pg_temp.ok('a paid person who cancels stays listed, and is not counted', (SELECT (g->>'booked')::int = 0 AND jsonb_array_length(g->'people') = 1 AND (g->'people'->0->>'refunded')::numeric = 800 AND (g->'people'->0->>'due')::numeric = 0
  FROM public.get_class(pg_temp.t('h12')) g));

-- ── closed day ──
SELECT pg_temp.cls('locked', 9, interval '4 days'); SELECT pg_temp.cls('mover', 9, interval '5 days');
INSERT INTO daily_reports (branch_id, report_date, closed_by) SELECT '54700000-0000-0000-0000-0000000000a1', date, '54700000-0000-0000-0000-000000000101' FROM class_sessions WHERE id = pg_temp.t('locked');
SELECT pg_temp.refused('no one joins on a closed day', 'DAY_LOCKED', $$SELECT pg_temp.book('x', 'locked', 3)$$);
SELECT pg_temp.refused('no class moves to a closed day', 'DAY_LOCKED', $$SELECT public.class_change(m.id, l.date, '15:00', m.therapist_id, m.room_id, 9) FROM class_sessions m, class_sessions l WHERE m.id = pg_temp.t('mover') AND l.id = pg_temp.t('locked')$$);
DELETE FROM daily_reports WHERE branch_id = '54700000-0000-0000-0000-0000000000a1';

-- ── waitlist ──
SELECT pg_temp.as_user(108);
SELECT pg_temp.cls('w', 1, interval '3 days');
SELECT pg_temp.refused('waitlist only when full', 'SPOT_FREE', $$SELECT public.class_wait_add(pg_temp.t('w'), pg_temp.c(2))$$);
SELECT pg_temp.book('w1', 'w', 1);
SELECT pg_temp.refused('already booked', 'ALREADY_IN_CLASS', $$SELECT public.class_wait_add(pg_temp.t('w'), pg_temp.c(1))$$);
INSERT INTO t SELECT 'wait2', (public.class_wait_add(pg_temp.t('w'), pg_temp.c(2), NULL, NULL, NULL, NULL, '54700000-0000-0000-0000-000000009002')->>'id')::uuid;
SELECT pg_temp.ok('same request id twice: one row', (public.class_wait_add(pg_temp.t('w'), pg_temp.c(2), NULL, NULL, NULL, NULL, '54700000-0000-0000-0000-000000009002')->>'id')::uuid = pg_temp.t('wait2'));
SELECT pg_temp.refused('already waiting', 'ALREADY_WAITING', $$SELECT public.class_wait_add(pg_temp.t('w'), pg_temp.c(2))$$);
INSERT INTO t SELECT 'wait3', (public.class_wait_add(pg_temp.t('w'), pg_temp.c(3))->>'id')::uuid;
SELECT pg_temp.ok('two waiting', pg_temp.waiting('w') = 2 AND (SELECT (x->>'waiting')::int FROM jsonb_array_elements(public.get_class_sessions('54700000-0000-0000-0000-0000000000a1', pg_temp.today() + 2, pg_temp.today() + 4)) x WHERE x->>'id' = pg_temp.t('w')::text) = 2);
SELECT pg_temp.refused('still full: stays on the list', 'CLASS_FULL', $$SELECT public.class_wait_book(pg_temp.t('wait3'))$$);
SELECT pg_temp.ok('cancelling says how many wait', public.class_cancel_spot(pg_temp.t('w1')) @> '{"waiting": 2}');
SELECT public.class_wait_book(pg_temp.t('wait3'));
SELECT pg_temp.ok('booked from the list', pg_temp.booked('w') = 1 AND (SELECT status FROM class_waitlist WHERE id = pg_temp.t('wait3')) = 'booked');
SELECT pg_temp.refused('not twice', 'NOT_WAITING', $$SELECT public.class_wait_book(pg_temp.t('wait3'))$$);
SELECT public.class_cancel_spot((SELECT id FROM bookings WHERE class_session_id = pg_temp.t('w') AND status = 'Confirmed'));
SELECT pg_temp.book('w2', 'w', 2);
SELECT pg_temp.ok('booking a waiting person takes them off the list', (SELECT status FROM class_waitlist WHERE id = pg_temp.t('wait2')) = 'booked');
INSERT INTO t SELECT 'wait4', (public.class_wait_add(pg_temp.t('w'), pg_temp.c(4))->>'id')::uuid;
INSERT INTO t SELECT 'wait5', (public.class_wait_add(pg_temp.t('w'), pg_temp.c(5))->>'id')::uuid;
SELECT public.class_wait_remove(pg_temp.t('wait5'));
SELECT pg_temp.ok('removed by hand', pg_temp.waiting('w') = 1);
SELECT pg_temp.as_user(105);
SELECT pg_temp.ok('waitlist names masked', (SELECT x->'waitlist'->0->>'name' = 'Person N.' AND x->'waitlist'->0->>'phone' <> '+9779847000040' FROM jsonb_array_elements(public.get_class_waitlist('54700000-0000-0000-0000-0000000000a1')) x WHERE x->>'id' = pg_temp.t('w')::text));
SELECT pg_temp.as_user(107);
SELECT pg_temp.refused('another branch: list', 'NOT_ALLOWED', $$SELECT public.get_class_waitlist('54700000-0000-0000-0000-0000000000a1')$$);
SELECT pg_temp.refused('another branch: remove', 'NOT_ALLOWED', $$SELECT public.class_wait_remove(pg_temp.t('wait4'))$$);
SELECT pg_temp.as_user(101);
SELECT public.class_wait_add(pg_temp.t('w'), pg_temp.c(6));
SELECT public.class_wait_add(pg_temp.t('w'), pg_temp.c(7));
SELECT public.merge_customers(pg_temp.c(4), pg_temp.c(6));   -- both waiting: one stays
SELECT public.merge_customers(pg_temp.c(2), pg_temp.c(7));   -- c2 is booked in it: 7's entry goes
SELECT pg_temp.ok('merge leaves one entry', pg_temp.waiting('w') = 1 AND (SELECT customer_id FROM class_waitlist WHERE class_session_id = pg_temp.t('w') AND status = 'waiting') = pg_temp.c(4));

-- ── moving, stopping, cancelling a class with people ──
INSERT INTO t SELECT 'moved', id FROM class_sessions WHERE id = pg_temp.t('w');
UPDATE class_sessions SET start_datetime = (date + start_time) AT TIME ZONE 'Asia/Kathmandu', end_datetime = (date + end_time) AT TIME ZONE 'Asia/Kathmandu' WHERE id = pg_temp.t('w');
CREATE TEMP TABLE res (k text PRIMARY KEY, j jsonb);
INSERT INTO res SELECT 'same time', public.class_change(id, date, start_time, therapist_id, '54700000-0000-0000-0000-0000000e00a1', 1) FROM class_sessions WHERE id = pg_temp.t('w');
SELECT pg_temp.ok('a new studio moves no one', (SELECT j->'people' = '[]' FROM res WHERE k = 'same time') AND (SELECT moved_at IS NULL FROM class_sessions WHERE id = pg_temp.t('w')));
INSERT INTO res SELECT 'moved', public.class_change(id, date + 1, '16:00', therapist_id, room_id, 1) FROM class_sessions WHERE id = pg_temp.t('w');
SELECT pg_temp.ok('a move returns booked and waiting people', (SELECT jsonb_array_length(j->'people') = 2 AND j->'people'->0->>'phone' = '+9779847000020' AND j->'people'->1->>'waiting' = 'true' FROM res WHERE k = 'moved'));
SELECT pg_temp.ok('the spot moved with its class, the waitlist stays', (SELECT b.date = c.date AND b.start_time = '16:00' AND b.end_time = '17:00' AND b.start_datetime = c.start_datetime
  FROM bookings b JOIN class_sessions c ON c.id = b.class_session_id WHERE b.id = pg_temp.t('w2')) AND pg_temp.waiting('w') = 1);
UPDATE class_sessions SET spots = 3, start_datetime = now() + interval '1 hour', end_datetime = now() + interval '2 hours' WHERE id = pg_temp.t('w');
UPDATE bookings SET created_at = now() - interval '1 day' WHERE id = pg_temp.t('w2');
SELECT pg_temp.pay('w2', 800);
SELECT pg_temp.book('w3', 'w', 3);
SELECT pg_temp.ok('booked after the move: late', public.class_cancel_spot(pg_temp.t('w3')) @> '{"late": true}');
SELECT pg_temp.refused('cannot keep the money of someone who was moved', 'KEEP_NOT_ALLOWED', $$SELECT public.class_cancel_spot(pg_temp.t('w2'), NULL, true)$$);
SELECT pg_temp.ok('booked before the move: free and refunded', public.class_cancel_spot(pg_temp.t('w2')) @> '{"late": false, "refunded": true}');
SELECT pg_temp.ok('one still waiting', pg_temp.waiting('w') = 1);
UPDATE class_sessions SET date = pg_temp.today(), start_datetime = now() - interval '1 hour', end_datetime = now() WHERE id = pg_temp.t('w');
SELECT public.class_close(pg_temp.t('w'), '{}');
SELECT pg_temp.ok('closed: nobody waits', pg_temp.waiting('w') = 0);

-- a weekly class: every day of the week, 8 weeks, at 07:00 with Asha
INSERT INTO res SELECT 'weekly', public.class_create('54700000-0000-0000-0000-0000000000a1', '54700000-0000-0000-0000-0000000f0002', ARRAY[1, 3], pg_temp.today() + 1, NULL, '07:00',
  '54700000-0000-0000-0000-000000000001', '54700000-0000-0000-0000-0000000e00a2', 2);
INSERT INTO t SELECT 'mon' || row_number() OVER (ORDER BY date), id FROM class_sessions WHERE schedule_id IS NOT NULL AND EXTRACT(DOW FROM slot_date) = 1 AND org_id = '54700000-0000-0000-0000-00000000000a';
INSERT INTO t SELECT 'wed' || row_number() OVER (ORDER BY date), id FROM class_sessions WHERE schedule_id IS NOT NULL AND EXTRACT(DOW FROM slot_date) = 3 AND org_id = '54700000-0000-0000-0000-00000000000a';
SELECT pg_temp.book('m2a', 'mon2', 1); SELECT pg_temp.book('m3a', 'mon3', 1); SELECT pg_temp.book('m3b', 'mon3', 2); SELECT pg_temp.book('d3a', 'wed3', 3);
SELECT public.class_wait_add(pg_temp.t('mon3'), pg_temp.c(4));
INSERT INTO res SELECT 'w same', public.class_change_weekly(pg_temp.t('mon2'), false, NULL, NULL, NULL, '54700000-0000-0000-0000-0000000e00a1', NULL);
SELECT pg_temp.ok('weekly studio change: no one moved', (SELECT j->>'success' = 'true' AND j->'people' = '[]' FROM res WHERE k = 'w same') AND NOT EXISTS (SELECT 1 FROM class_sessions WHERE id IN (pg_temp.t('mon2'), pg_temp.t('mon3')) AND moved_at IS NOT NULL));
SELECT pg_temp.ok('weekly spots below the people booked: refused even when skipping', public.class_change_weekly(pg_temp.t('mon2'), false, NULL, NULL, NULL, NULL, 1, true) @> '{"success": false, "clashes": [{"booked": 2}]}');
INSERT INTO res SELECT 'w time', public.class_change_weekly(pg_temp.t('mon2'), false, NULL, '09:00', NULL, NULL, NULL);
SELECT pg_temp.ok('weekly move: everyone booked or waiting is returned', (SELECT jsonb_array_length(j->'people') = 4 FROM res WHERE k = 'w time'));
SELECT pg_temp.ok('every spot moved, earlier and other days did not', (SELECT bool_and(start_time = '09:00') FROM bookings WHERE id IN (pg_temp.t('m2a'), pg_temp.t('m3a'), pg_temp.t('m3b')))
  AND (SELECT start_time = '07:00' FROM bookings WHERE id = pg_temp.t('d3a')) AND (SELECT start_time = '07:00' FROM class_sessions WHERE id = pg_temp.t('mon1')));
UPDATE class_sessions SET start_datetime = now() + interval '1 hour', end_datetime = now() + interval '2 hours' WHERE id = pg_temp.t('mon2');
UPDATE bookings SET created_at = now() - interval '1 day' WHERE id = pg_temp.t('m2a');
SELECT pg_temp.ok('free cancel after a weekly move', public.class_cancel_spot(pg_temp.t('m2a')) @> '{"late": false}');
UPDATE class_sessions SET start_datetime = (date + start_time) AT TIME ZONE 'Asia/Kathmandu', end_datetime = (date + end_time) AT TIME ZONE 'Asia/Kathmandu' WHERE id = pg_temp.t('mon2');
-- a private booking in the way of the third Monday at 11:00
INSERT INTO bookings (branch_id, service_id, therapist_id, customer_name, date, start_time, status, base_amount, discount_amount)
SELECT '54700000-0000-0000-0000-0000000000a1', '54700000-0000-0000-0000-0000000f0001', '54700000-0000-0000-0000-000000000001', 'ZZ Private', date, '11:00', 'Confirmed', 2000, 0 FROM class_sessions WHERE id = pg_temp.t('mon3');
SELECT pg_temp.ok('a clashing date with people is never skipped', public.class_change_weekly(pg_temp.t('mon2'), false, NULL, '11:00', NULL, NULL, NULL, true)->>'success' = 'false');
SELECT pg_temp.ok('and nothing changed', (SELECT start_time = '09:00' AND status = 'open' FROM class_sessions WHERE id = pg_temp.t('mon3')) AND pg_temp.booked('mon3') = 2 AND pg_temp.waiting('mon3') = 1);
SELECT pg_temp.refused('one date: spots below the people booked', 'SPOTS_BELOW_BOOKED', $$SELECT public.class_change(id, date, start_time, therapist_id, room_id, 1) FROM class_sessions WHERE id = pg_temp.t('mon3')$$);

SELECT pg_temp.pay('m3a', 800);
SELECT pg_temp.ok('stopping with people asks first', public.class_stop_weekly(pg_temp.t('mon2'), false, false) @> jsonb_build_object('success', false, 'people', 3, 'dates', jsonb_build_array((SELECT date FROM class_sessions WHERE id = pg_temp.t('mon3')))));
SELECT pg_temp.ok('and wrote nothing', (SELECT count(*) FROM class_sessions WHERE cancel_reason = 'Class stopped' AND org_id = '54700000-0000-0000-0000-00000000000a') = 0 AND pg_temp.booked('mon3') = 2);
INSERT INTO res SELECT 'stop', public.class_stop_weekly(pg_temp.t('mon2'), false, true);
SELECT pg_temp.ok('confirmed: everyone to call', (SELECT j->>'success' = 'true' AND jsonb_array_length(j->'people') = 3 FROM res WHERE k = 'stop'));
SELECT pg_temp.ok('its later spots are cancelled, paid ones refunded, the waitlist empty; the other day goes on', pg_temp.st('m3a') = 'Cancelled/refunded/Class stopped' AND pg_temp.st('m3b') = 'Cancelled/unpaid/Class stopped'
  AND pg_temp.waiting('mon3') = 0 AND pg_temp.st('d3a') = 'Confirmed/unpaid/-' AND (SELECT status = 'open' FROM class_sessions WHERE id = pg_temp.t('mon1')));
-- only waiting people left on a date (the last booked one cancelled): still asks first
INSERT INTO class_waitlist (org_id, branch_id, class_session_id, customer_id) VALUES ('54700000-0000-0000-0000-00000000000a', '54700000-0000-0000-0000-0000000000a1', pg_temp.t('wed5'), pg_temp.c(5));
SELECT pg_temp.ok('stopping with people only waiting asks first', public.class_stop_weekly(pg_temp.t('wed4'), false, false) @> jsonb_build_object('success', false, 'people', 1, 'dates', jsonb_build_array((SELECT date FROM class_sessions WHERE id = pg_temp.t('wed5')))));
SELECT pg_temp.ok('and wrote nothing (waiting)', pg_temp.waiting('wed5') = 1 AND (SELECT status = 'open' FROM class_sessions WHERE id = pg_temp.t('wed5')));
SELECT public.class_wait_remove((SELECT id FROM class_waitlist WHERE class_session_id = pg_temp.t('wed5')));
SELECT pg_temp.ok('stopping with no one booked needs no second step', public.class_stop_weekly(pg_temp.t('wed4'), false, false) @> '{"success": true, "people": []}');

-- a weekly move that skips a clashing date: nobody is booked on it, one person waits, and staff are told who
INSERT INTO res SELECT 'tuesdays', public.class_create('54700000-0000-0000-0000-0000000000a1', '54700000-0000-0000-0000-0000000f0002', ARRAY[2], pg_temp.today() + 1, NULL, '15:00',
  '54700000-0000-0000-0000-000000000002', '54700000-0000-0000-0000-0000000e00a1', 2);
INSERT INTO t SELECT 'tue' || row_number() OVER (ORDER BY date), id FROM class_sessions WHERE schedule_id IS NOT NULL AND EXTRACT(DOW FROM slot_date) = 2 AND org_id = '54700000-0000-0000-0000-00000000000a';
INSERT INTO class_waitlist (org_id, branch_id, class_session_id, customer_id) VALUES ('54700000-0000-0000-0000-00000000000a', '54700000-0000-0000-0000-0000000000a1', pg_temp.t('tue2'), pg_temp.c(5));
INSERT INTO bookings (branch_id, service_id, therapist_id, customer_name, date, start_time, status, base_amount, discount_amount)
SELECT '54700000-0000-0000-0000-0000000000a1', '54700000-0000-0000-0000-0000000f0001', '54700000-0000-0000-0000-000000000002', 'ZZ Private 2', date, '17:00', 'Confirmed', 2000, 0 FROM class_sessions WHERE id = pg_temp.t('tue2');
INSERT INTO res SELECT 'skip', public.class_change_weekly(pg_temp.t('tue1'), false, NULL, '17:00', NULL, NULL, NULL, true);
SELECT pg_temp.ok('people waiting for a skipped date are returned, with the day and time they waited for', (SELECT j->>'success' = 'true' AND jsonb_array_length(j->'people') = 1
  AND j->'people'->0 @> jsonb_build_object('name', 'Person Num5', 'waiting', true, 'start_time', '15:00:00', 'date', (SELECT slot_date FROM class_sessions WHERE id = pg_temp.t('tue2'))) FROM res WHERE k = 'skip'));
SELECT pg_temp.ok('the skipped date is cancelled and nobody waits; the others moved', pg_temp.waiting('tue2') = 0 AND (SELECT status = 'cancelled' FROM class_sessions WHERE id = pg_temp.t('tue2'))
  AND (SELECT status = 'open' AND start_time = '17:00' FROM class_sessions WHERE id = pg_temp.t('tue3')));

SELECT pg_temp.cls('gone', 2, interval '6 days');
SELECT pg_temp.book('g1', 'gone', 1); SELECT pg_temp.book('g2', 'gone', 2);
SELECT public.class_wait_add(pg_temp.t('gone'), pg_temp.c(3));
SELECT pg_temp.pay('g1', 800);
SELECT pg_temp.ok('studio cancel returns everyone', jsonb_array_length(public.class_cancel(pg_temp.t('gone'), 'Instructor ill')->'people') = 3);
SELECT pg_temp.ok('and cancels, refunds, empties the waitlist', pg_temp.st('g1') = 'Cancelled/refunded/Class cancelled' AND pg_temp.st('g2') = 'Cancelled/unpaid/Class cancelled' AND pg_temp.waiting('gone') = 0
  AND (SELECT status = 'cancelled' AND cancel_reason = 'Instructor ill' FROM class_sessions WHERE id = pg_temp.t('gone')));
SELECT pg_temp.refused('no one joins a cancelled class', 'CLASS_NOT_OPEN', $$SELECT pg_temp.book('x', 'gone', 4)$$);
SELECT pg_temp.refused('a closed class cannot be cancelled', 'CLASS_NOT_OPEN', $$SELECT public.class_cancel(pg_temp.t('ended'), NULL)$$);

-- ── other screens ──
SELECT pg_temp.ok('class_spot_info', public.class_spot_info(pg_temp.t('A1')) @> jsonb_build_object('session_id', pg_temp.t('A'), 'name', 'ZZ547 Yoga') AND public.class_spot_info('54700000-0000-0000-0000-0000000b0001') IS NULL);
SELECT pg_temp.ok('no class spot among the calendar cards, private bookings still there', (SELECT bool_and(b->>'service_id' <> '54700000-0000-0000-0000-0000000f0002') AND count(*) >= 1
  FROM jsonb_array_elements(public.get_calendar_screen('54700000-0000-0000-0000-0000000000a1', pg_temp.today() - 1, pg_temp.today() + 30)->'bookings') b));
SELECT pg_temp.cls('unas', 9, interval '-5 minutes', pg_temp.today());
SELECT pg_temp.book('u1', 'unas', 1);
UPDATE bookings SET created_at = now() - interval '2 days' WHERE id = pg_temp.t('u1');
SELECT pg_temp.ok('never "unassigned" on the dashboard', (public.get_dashboard_screen(ARRAY['54700000-0000-0000-0000-0000000000a1']::uuid[])->'needs'->'counts'->>'unassigned')::int = 0);
SELECT pg_temp.ok('never uses online capacity', NOT public._booking_is_unassigned(pg_temp.t('u1'), NULL) AND public._booking_is_unassigned(gen_random_uuid(), NULL));
SELECT pg_temp.ok('an open class with people blocks the day close', EXISTS (SELECT 1 FROM public.day_unfinished_bookings('54700000-0000-0000-0000-0000000000a1', pg_temp.today()) d WHERE d.booking_id = pg_temp.t('u1')));

-- the app sends a restricted login's bookings reads to bookings_safe, with the same columns
SELECT pg_temp.as_user(105);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok('a restricted login reads class_session_id through bookings_safe', (SELECT count(class_session_id) > 0 FROM bookings_safe));
RESET ROLE;

SELECT 'fitness-2: all passed';
ROLLBACK;
