-- Fitness studio, PR 3 (migration 548): class packs. Selling, using, giving back, running out, and paying the rest later.
-- A write and the check of what it wrote are separate statements: one statement cannot see rows a function in it just wrote.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK. Prints "fitness-3: all passed".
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
-- A class made directly (own instructor and studio, so nothing overlaps) that starts `delta` from now, on calendar day `d`.
-- The late rule reads start_datetime, so "exactly 12 hours" can be tested without waiting for a clock.
CREATE FUNCTION pg_temp.cls(label text, spots int, delta interval, d date DEFAULT NULL, th uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_th uuid := th; v_rm uuid := gen_random_uuid(); v_id uuid;
BEGIN
  IF v_th IS NULL THEN
    v_th := gen_random_uuid();
    INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff) VALUES (v_th, '54800000-0000-0000-0000-0000000000a1', 'T ' || label, 'Female', '54800000-0000-0000-0000-00000000000a', true, true);
  END IF;
  INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES (v_rm, '54800000-0000-0000-0000-0000000000a1', 'R ' || label, 20, true);
  INSERT INTO class_sessions (org_id, branch_id, slot_date, service_id, date, start_time, end_time, start_datetime, end_datetime, therapist_id, room_id, spots)
  SELECT '54800000-0000-0000-0000-00000000000a', '54800000-0000-0000-0000-0000000000a1', x.d, '54800000-0000-0000-0000-0000000f0002', x.d, '10:00', '11:00', now() + delta, now() + delta + interval '1 hour', v_th, v_rm, cls.spots
    FROM (SELECT COALESCE(cls.d, ((now() + delta) AT TIME ZONE 'Asia/Kathmandu')::date) AS d) x RETURNING id INTO v_id;
  INSERT INTO t VALUES (label, v_id);
END $$;
CREATE FUNCTION pg_temp.book(label text, cls text, cust int, req uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO t SELECT label, (public.class_book(pg_temp.t(cls), pg_temp.c(cust), NULL, NULL, NULL, NULL, false, req)->>'booking_id')::uuid $$;
CREATE FUNCTION pg_temp.pay(label text, amt numeric, mode text DEFAULT 'Cash') RETURNS void LANGUAGE sql AS $$
  INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) VALUES (pg_temp.t(label), amt, mode, '54800000-0000-0000-0000-000000000101') $$;
CREATE FUNCTION pg_temp.st(label text) RETURNS text LANGUAGE sql AS $$ SELECT status || '/' || payment_status || '/' || COALESCE(cancellation_reason, '-') FROM bookings WHERE id = pg_temp.t(label) $$;
CREATE FUNCTION pg_temp.booked(cls text) RETURNS int LANGUAGE sql AS $$ SELECT count(*)::int FROM bookings WHERE class_session_id = pg_temp.t(cls) AND status NOT IN ('Cancelled', 'No Show') $$;
-- a service of this org; a pack type; a pack sold to a customer; how many classes are left on it; a class booked on it
CREATE FUNCTION pg_temp.svc(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('54800000-0000-0000-0000-0000000f000' || n)::uuid $$;
CREATE FUNCTION pg_temp.ptype(label text, classes int, price numeric, ids uuid[] DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO t SELECT label, public.class_pack_type_save(NULL, label, COALESCE(ids, ARRAY[pg_temp.svc(2)]), classes, price, 30) $$;
CREATE FUNCTION pg_temp.sell(label text, tp text, cust int, paid numeric, issued date DEFAULT NULL, expiry date DEFAULT NULL, tenders jsonb DEFAULT NULL, holder text DEFAULT 'Payer') RETURNS void LANGUAGE sql AS $$
  INSERT INTO t SELECT label, (public.issue_package('54800000-0000-0000-0000-00000000000a', '54800000-0000-0000-0000-0000000000a1', pg_temp.t(tp), pg_temp.c(cust), 'Person', NULL,
    issued, expiry, paid, NULL, NULL, NULL, NULL, holder, CASE WHEN paid > 0 THEN 'Esewa' END, tenders)).id $$;
CREATE FUNCTION pg_temp.used(pack text) RETURNS int LANGUAGE sql AS $$ SELECT count(*)::int FROM package_redemptions WHERE package_id = pg_temp.t(pack) $$;
CREATE FUNCTION pg_temp.bookp(label text, cls text, cust int, pack text, req uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO t SELECT label, (public.class_book(pg_temp.t(cls), pg_temp.c(cust), NULL, NULL, NULL, NULL, false, req, pg_temp.t(pack))->>'booking_id')::uuid $$;
CREATE FUNCTION pg_temp.day(d date, k text) RETURNS numeric LANGUAGE sql AS $$ SELECT (public.get_sales_day(ARRAY['54800000-0000-0000-0000-0000000000a1'::uuid], d)->>k)::numeric $$;
-- a spot's payments; is it in the "Money owed" report; its line in today's Sales; an admin correcting its status
CREATE FUNCTION pg_temp.pays(label text) RETURNS text LANGUAGE sql AS $$ SELECT COALESCE(string_agg(payment_mode || ' ' || amount, ', '), 'none') FROM payments WHERE booking_id = pg_temp.t(label) $$;
CREATE FUNCTION pg_temp.owes(label text) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(public.get_report_money_owed(ARRAY['54800000-0000-0000-0000-0000000000a1'::uuid])->'rows') r WHERE r->>'id' = pg_temp.t(label)::text) $$;
CREATE FUNCTION pg_temp.sale(label text) RETURNS text LANGUAGE sql AS $$ SELECT COALESCE(string_agg(status || ' ' || amount::int || ' due ' || due::int, ', '), 'none')
  FROM public._sales_rows(ARRAY['54800000-0000-0000-0000-0000000000a1'::uuid], pg_temp.today(), pg_temp.today()) WHERE ref_id = pg_temp.t(label) $$;
CREATE FUNCTION pg_temp.correct(label text, st text) RETURNS void LANGUAGE sql AS $$ SELECT public.admin_correct_booking(pg_temp.t(label), jsonb_build_object('status', st), 'ZZ548 attendance was wrong') $$;
CREATE FUNCTION pg_temp.waiting(cls text) RETURNS int LANGUAGE sql AS $$ SELECT count(*)::int FROM class_waitlist WHERE class_session_id = pg_temp.t(cls) AND status = 'waiting' $$;

-- ── pack types ──
SELECT pg_temp.as_user(101);
SELECT pg_temp.refused('a manager cannot change packs', 'NOT_ALLOWED', $$SELECT pg_temp.ptype('x', 5, 3000)$$);
SELECT pg_temp.as_user(104);
SELECT pg_temp.ptype('p1', 1, 700); SELECT pg_temp.ptype('p2', 2, 1500); SELECT pg_temp.ptype('p5', 5, 7000);
SELECT pg_temp.ptype('spin', 5, 3000, ARRAY[pg_temp.svc(3)]);
SELECT pg_temp.ok('the type keeps its list, no single service', (SELECT service_id IS NULL AND service_ids = ARRAY[pg_temp.svc(2)] AND default_sessions = 1 AND is_active FROM package_types WHERE id = pg_temp.t('p1')));
SELECT pg_temp.refused('a private service is not a class', 'CLASS_NOT_FOUND', $$SELECT pg_temp.ptype('x', 5, 3000, ARRAY[pg_temp.svc(2), pg_temp.svc(1)])$$);
SELECT pg_temp.refused('another organisation''s class', 'CLASS_NOT_FOUND', $$SELECT pg_temp.ptype('x', 5, 3000, ARRAY['54800000-0000-0000-0000-0000000f000b'::uuid])$$);
SELECT pg_temp.refused('no class picked', 'CLASSES_REQUIRED', $$SELECT pg_temp.ptype('x', 5, 3000, '{}')$$);
SELECT pg_temp.refused('no classes in it', 'SESSIONS_INVALID', $$SELECT pg_temp.ptype('x', 0, 3000)$$);
SELECT pg_temp.refused('no price', 'PRICE_INVALID', $$SELECT pg_temp.ptype('x', 5, NULL)$$);
SELECT pg_temp.refused('an empty list is refused by the table too', 'service_ids_check', $$INSERT INTO package_types (org_id, name, service_ids) VALUES ('54800000-0000-0000-0000-00000000000a', 'x', '{}')$$);
SELECT pg_temp.refused('one service and a list together', 'service_ids_check', $$UPDATE package_types SET service_id = pg_temp.svc(1) WHERE id = pg_temp.t('p1')$$);
SELECT pg_temp.ok('a class type used by a pack cannot be deleted', NOT public.can_delete_service(pg_temp.svc(3)));

-- ── booking on a pack ──
SELECT pg_temp.as_user(101);
SELECT pg_temp.sell('one', 'p1', 1, 700);
SELECT pg_temp.sell('spin1', 'spin', 1, 3000);
SELECT pg_temp.ok('the sale copies the list', (SELECT service_ids = ARRAY[pg_temp.svc(2)] AND service_id IS NULL FROM packages WHERE id = pg_temp.t('one')));
SELECT pg_temp.as_user(104);
SELECT public.class_pack_type_save(pg_temp.t('p1'), 'p1', ARRAY[pg_temp.svc(3)], 1, 700, 30);
SELECT pg_temp.ok('changing the type leaves sold packs alone', (SELECT service_ids = ARRAY[pg_temp.svc(2)] FROM packages WHERE id = pg_temp.t('one')));
SELECT public.class_pack_type_save(pg_temp.t('p1'), 'p1', ARRAY[pg_temp.svc(2)], 1, 700, 30);
SELECT pg_temp.as_user(108);
SELECT pg_temp.cls('A', 9, interval '3 days'); SELECT pg_temp.cls('B', 9, interval '4 days');
SELECT pg_temp.refused('a pack of another class', 'PACK_WRONG_CLASS', $$SELECT pg_temp.bookp('x', 'A', 1, 'spin1')$$);
SELECT pg_temp.refused('another customer''s pack', 'PACK_WRONG_CUSTOMER', $$SELECT pg_temp.bookp('x', 'A', 2, 'one')$$);
SELECT pg_temp.refused('a walk-in has no pack', 'PACK_NEEDS_CUSTOMER', $$SELECT public.class_book(pg_temp.t('A'), NULL, 'Ram', NULL, NULL, NULL, true, NULL, pg_temp.t('one'))$$);
SELECT pg_temp.ok('a refused pack leaves no spot', pg_temp.booked('A') = 0 AND pg_temp.used('one') = 0);
SELECT pg_temp.ok('pays with: only the pack that covers this class, and the price', (SELECT o @> '{"drop_ins": true, "price": 800}' AND jsonb_array_length(o->'packs') = 1 AND o->'packs'->0->>'id' = pg_temp.t('one')::text AND (o->'packs'->0->>'left')::int = 1
  FROM (SELECT public.class_pay_options(pg_temp.t('A'), pg_temp.c(1)) AS o) x));
SELECT pg_temp.bookp('A1', 'A', 1, 'one', '54800000-0000-0000-0000-000000009001');
SELECT pg_temp.ok('the class is used and nothing is paid', pg_temp.used('one') = 1 AND pg_temp.st('A1') = 'Confirmed/unpaid/-' AND NOT EXISTS (SELECT 1 FROM payments WHERE booking_id = pg_temp.t('A1')));
SELECT pg_temp.bookp('A1 again', 'A', 1, 'one', '54800000-0000-0000-0000-000000009001');
SELECT pg_temp.ok('same request id: first result, one class used', pg_temp.t('A1 again') = pg_temp.t('A1') AND pg_temp.used('one') = 1);
SELECT pg_temp.refused('request id with another way to pay', 'REQUEST_ID_USED', $$SELECT pg_temp.book('x', 'A', 1, '54800000-0000-0000-0000-000000009001')$$);
SELECT pg_temp.refused('no classes left', 'PACK_USED_UP', $$SELECT pg_temp.bookp('x', 'B', 1, 'one')$$);
SELECT pg_temp.ok('a used up pack is not offered', public.class_pay_options(pg_temp.t('B'), pg_temp.c(1))->'packs' = '[]');
SELECT pg_temp.ok('get_class names the pack and asks for no money', (SELECT p->>'pack' = 'p1' AND (p->>'due')::numeric = 0 FROM jsonb_array_elements(public.get_class(pg_temp.t('A'))->'people') p WHERE p->>'booking_id' = pg_temp.t('A1')::text));
SELECT pg_temp.refused('cash for a spot on a pack', 'CLASS_PAID_BY_PACK', $$SELECT public.record_booking_payment(pg_temp.t('A1'), '[{"amount": 800, "payment_mode": "Cash"}]', gen_random_uuid())$$);
-- valid on the class date, not on today
SELECT pg_temp.as_user(101);
SELECT pg_temp.sell('ends3', 'p2', 2, 1500, NULL, (SELECT date FROM class_sessions WHERE id = pg_temp.t('A')));
SELECT pg_temp.sell('later', 'p2', 2, 1500, NULL, pg_temp.today() + 20);
SELECT pg_temp.sell('gone', 'p2', 3, 1500, pg_temp.today() - 10, pg_temp.today() - 1);
SELECT pg_temp.sell('ends today', 'p2', 4, 1500, pg_temp.today() - 10, pg_temp.today());
SELECT pg_temp.cls('now', 9, interval '-10 minutes', pg_temp.today());
SELECT pg_temp.as_user(108);
SELECT pg_temp.ok('soonest to end first', (SELECT array_agg(p->>'id') = ARRAY[pg_temp.t('ends3')::text, pg_temp.t('later')::text] FROM jsonb_array_elements(public.class_pay_options(pg_temp.t('A'), pg_temp.c(2))->'packs') p));
SELECT pg_temp.refused('ends before the class', 'PACK_EXPIRED', $$SELECT pg_temp.bookp('x', 'B', 2, 'ends3')$$);
SELECT pg_temp.refused('ended yesterday', 'PACK_EXPIRED', $$SELECT pg_temp.bookp('x', 'now', 3, 'gone')$$);
SELECT pg_temp.bookp('A2', 'A', 2, 'ends3');
SELECT pg_temp.bookp('now4', 'now', 4, 'ends today');
SELECT pg_temp.ok('the last day still counts', pg_temp.used('ends3') = 1 AND pg_temp.used('ends today') = 1);
UPDATE organizations SET class_drop_ins = false WHERE id = '54800000-0000-0000-0000-00000000000a';
SELECT pg_temp.refused('drop-ins off: no paying at the studio', 'DROP_INS_OFF', $$SELECT pg_temp.book('x', 'B', 2)$$);
SELECT pg_temp.bookp('B2', 'B', 2, 'later');
SELECT pg_temp.ok('drop-ins off does not block a pack', pg_temp.used('later') = 1 AND public.class_pay_options(pg_temp.t('B'), pg_temp.c(2))->>'drop_ins' = 'false');
UPDATE organizations SET class_drop_ins = true WHERE id = '54800000-0000-0000-0000-00000000000a';

-- ── the other ways to use a package keep to the same rules ──
INSERT INTO bookings (id, branch_id, service_id, customer_id, customer_name, date, start_time, status, base_amount, discount_amount)
VALUES ('54800000-0000-0000-0000-00000000bb01', '54800000-0000-0000-0000-0000000000a1', pg_temp.svc(1), pg_temp.c(2), 'Person', pg_temp.today() + 1, '09:00', 'Confirmed', 2000, 0);
INSERT INTO t VALUES ('private', '54800000-0000-0000-0000-00000000bb01');
SELECT pg_temp.refused('a private session on a class pack', 'PACK_CLASS_ONLY', $$SELECT public.redeem_package_session(pg_temp.t('later'), pg_temp.t('private'), '54800000-0000-0000-0000-0000000000a1')$$);
SELECT pg_temp.refused('the same through a group payment', 'PACK_CLASS_ONLY', format($$SELECT public.record_group_payment(%L::jsonb)$$,
  jsonb_build_array(jsonb_build_object('booking_id', pg_temp.t('private'), 'tenders', jsonb_build_array(jsonb_build_object('amount', 2000, 'payment_mode', 'SessionPackage', 'package_id', pg_temp.t('later')))))));
SELECT pg_temp.refused('no booking', 'PACK_CLASS_ONLY', $$SELECT public.redeem_package_session(pg_temp.t('later'), NULL, '54800000-0000-0000-0000-0000000000a1')$$);
SELECT pg_temp.refused('a second class for one spot', 'PACK_CLASS_ONLY', $$SELECT public.redeem_package_session(pg_temp.t('later'), pg_temp.t('A2'), '54800000-0000-0000-0000-0000000000a1')$$);
SELECT pg_temp.book('B4', 'B', 4);
SELECT pg_temp.refused('another customer''s spot', 'PACK_CLASS_ONLY', $$SELECT public.redeem_package_session(pg_temp.t('later'), pg_temp.t('B4'), '54800000-0000-0000-0000-0000000000a1')$$);
SELECT pg_temp.ok('nothing was used by the refused ones', pg_temp.used('later') = 1);

-- ── on time, late, given back ──
SELECT pg_temp.ok('on time: the class goes back', public.class_cancel_spot(pg_temp.t('B2')) @> '{"late": false, "pack_returned": true, "pack_used": false, "refunded": false}');
SELECT pg_temp.ok('returned with an audit row', pg_temp.used('later') = 0 AND EXISTS (SELECT 1 FROM audit_logs WHERE table_name = 'package_redemptions' AND action_type = 'ADMIN_DELETE'
  AND old_data->>'booking_id' = pg_temp.t('B2')::text AND changed_by = '54800000-0000-0000-0000-000000000108' AND reason IS NOT NULL));
SELECT pg_temp.refused('nothing to give back while booked', 'GIVE_BACK_NOT_ALLOWED', $$SELECT public.class_give_back(pg_temp.t('A2'))$$);
SELECT pg_temp.cls('soon', 9, interval '2 hours', pg_temp.today());
SELECT pg_temp.bookp('soon2', 'soon', 2, 'later');
SELECT pg_temp.refused('there is no payment to keep', 'KEEP_NOT_ALLOWED', $$SELECT public.class_cancel_spot(pg_temp.t('soon2'), NULL, true)$$);
SELECT pg_temp.ok('late: used', public.class_cancel_spot(pg_temp.t('soon2')) @> '{"late": true, "pack_returned": false, "pack_used": true}');
SELECT pg_temp.ok('late: still used, spot free, still listed', pg_temp.used('later') = 1 AND pg_temp.booked('soon') = 0
  AND (SELECT p->>'pack' = 'p2' FROM jsonb_array_elements(public.get_class(pg_temp.t('soon'))->'people') p WHERE p->>'booking_id' = pg_temp.t('soon2')::text));
SELECT pg_temp.ok('staff give it back', public.class_give_back(pg_temp.t('soon2'), 'Was ill') @> '{"returned": true}');
SELECT pg_temp.ok('given back', pg_temp.used('later') = 0 AND EXISTS (SELECT 1 FROM audit_logs WHERE old_data->>'booking_id' = pg_temp.t('soon2')::text AND reason = 'Was ill'));
SELECT pg_temp.ok('twice changes nothing', public.class_give_back(pg_temp.t('soon2')) @> '{"returned": false}');
SELECT pg_temp.ok('one audit row', (SELECT count(*) FROM audit_logs WHERE table_name = 'package_redemptions' AND old_data->>'booking_id' = pg_temp.t('soon2')::text) = 1);
SELECT pg_temp.as_user(107);
SELECT pg_temp.refused('another location cannot give back', 'NOT_ALLOWED', $$SELECT public.class_give_back(pg_temp.t('soon2'))$$);
SELECT pg_temp.refused('nor see the packs', 'NOT_ALLOWED', $$SELECT public.class_pay_options(pg_temp.t('B'), pg_temp.c(2))$$);
SELECT pg_temp.as_user(103);
SELECT pg_temp.refused('another organisation cannot', 'NOT_ALLOWED', $$SELECT public.class_pay_options(pg_temp.t('B'), pg_temp.c(2))$$);
SELECT pg_temp.as_user(105);
SELECT pg_temp.ok('the price is hidden from a login without prices', public.class_pay_options(pg_temp.t('B'), pg_temp.c(2))->'price' = 'null');
SELECT pg_temp.as_user(106);
SELECT pg_temp.refused('a login that can only look', 'NOT_ALLOWED', $$SELECT public.class_give_back(pg_temp.t('soon2'))$$);

-- ── attendance: who came is settled by the pack, a no-show loses the class ──
SELECT pg_temp.as_user(101);
SELECT pg_temp.sell('five', 'p5', 5, 7000);
SELECT pg_temp.as_user(108);
SELECT pg_temp.cls('done', 9, interval '-3 hours', pg_temp.today());
SELECT pg_temp.bookp('done2', 'done', 2, 'later'); SELECT pg_temp.bookp('done5', 'done', 5, 'five'); SELECT pg_temp.book('done6', 'done', 6);
SELECT pg_temp.as_user(101);
CREATE TEMP TABLE before_close AS SELECT pg_temp.day(pg_temp.today(), 'money_in') AS money_in, pg_temp.day(pg_temp.today(), 'prepaid_sold') AS sold;
SELECT pg_temp.as_user(108);
SELECT public.class_close(pg_temp.t('done'), ARRAY[pg_temp.t('done2'), pg_temp.t('done6')]);
SELECT pg_temp.ok('came on a pack: paid by the pack, in full', pg_temp.st('done2') = 'Completed/paid/-' AND (SELECT array_agg(payment_mode || ' ' || amount) = ARRAY['SessionPackage 800.00'] FROM payments WHERE booking_id = pg_temp.t('done2')));
SELECT pg_temp.ok('no-show on a pack: used, no payment', pg_temp.st('done5') = 'No Show/unpaid/-' AND pg_temp.used('five') = 1 AND NOT EXISTS (SELECT 1 FROM payments WHERE booking_id = pg_temp.t('done5')));
SELECT pg_temp.ok('pays at the studio: still owes', pg_temp.st('done6') = 'Completed/unpaid/-');
SELECT pg_temp.refused('who came gets nothing back', 'GIVE_BACK_NOT_ALLOWED', $$SELECT public.class_give_back(pg_temp.t('done2'))$$);
SELECT public.class_give_back(pg_temp.t('done5'));
SELECT pg_temp.ok('a no-show can be given back', pg_temp.used('five') = 0);
SELECT pg_temp.as_user(101);
SELECT pg_temp.ok('closing brings no money in: a pack counts on its sale day only', (SELECT money_in = pg_temp.day(pg_temp.today(), 'money_in') AND sold = pg_temp.day(pg_temp.today(), 'prepaid_sold') AND sold > 0 FROM before_close));

-- ── an admin corrects attendance after closing: the pack's payment follows, on that spot only ──
SELECT pg_temp.cls('fix', 9, interval '-4 hours', pg_temp.today());
SELECT pg_temp.sell('fixp', 'p5', 9, 7000);
SELECT pg_temp.bookp('fix9', 'fix', 9, 'fixp'); SELECT pg_temp.book('fix6', 'fix', 6);
SELECT public.class_close(pg_temp.t('fix'), ARRAY[pg_temp.t('fix6')]);
SELECT pg_temp.pay('fix6', 300);
CREATE TEMP TABLE before_fix AS SELECT pg_temp.day(pg_temp.today(), 'money_in') AS money_in;
SELECT pg_temp.as_user(104);
SELECT pg_temp.ok('before: a no-show, no money anywhere', pg_temp.st('fix9') = 'No Show/unpaid/-' AND pg_temp.pays('fix9') = 'none' AND pg_temp.sale('fix9') = 'none');
SELECT pg_temp.correct('fix9', 'Completed');
SELECT pg_temp.ok('no-show to came: paid by the pack, once', pg_temp.st('fix9') = 'Completed/paid/-' AND pg_temp.pays('fix9') = 'SessionPackage 800.00' AND pg_temp.used('fixp') = 1);
SELECT pg_temp.ok('nothing owed, in Sales as completed', NOT pg_temp.owes('fix9') AND pg_temp.sale('fix9') = 'Completed 800 due 0');
SELECT pg_temp.ok('the report does list a spot that owes', pg_temp.owes('fix6'));
SELECT pg_temp.correct('fix9', 'No Show');
SELECT pg_temp.ok('came to no-show: the payment is gone, the class stays used', pg_temp.st('fix9') = 'No Show/unpaid/-' AND pg_temp.pays('fix9') = 'none' AND pg_temp.used('fixp') = 1);
SELECT pg_temp.ok('no no-show fee in Sales, nothing owed', pg_temp.sale('fix9') = 'none' AND NOT pg_temp.owes('fix9'));
SELECT pg_temp.ok('the removed payment is in the audit log', (SELECT count(*) = 1 AND bool_and(changed_by = '54800000-0000-0000-0000-000000000104' AND reason IS NOT NULL AND branch_id = '54800000-0000-0000-0000-0000000000a1' AND (old_data->>'amount')::numeric = 800)
  FROM audit_logs WHERE table_name = 'payments' AND action_type = 'ADMIN_DELETE' AND old_data->>'booking_id' = pg_temp.t('fix9')::text));
SELECT pg_temp.correct('fix9', 'Completed');
SELECT pg_temp.ok('and back: exactly one payment', pg_temp.st('fix9') = 'Completed/paid/-' AND pg_temp.pays('fix9') = 'SessionPackage 800.00');
SELECT pg_temp.correct('fix9', 'Cancelled');
SELECT pg_temp.ok('came to cancelled: no payment and no refund of it', pg_temp.st('fix9') LIKE 'Cancelled/unpaid/%' AND pg_temp.pays('fix9') = 'none' AND NOT EXISTS (SELECT 1 FROM payment_refunds WHERE booking_id = pg_temp.t('fix9')));
SELECT public.admin_correct_booking(pg_temp.t('fix9'), '{"status": "Completed", "payment_status": "paid"}', 'ZZ548 attendance was wrong');
SELECT pg_temp.ok('a payment status sent along does not matter', pg_temp.st('fix9') LIKE 'Completed/paid/%' AND pg_temp.pays('fix9') = 'SessionPackage 800.00');
SELECT pg_temp.correct('fix9', 'No Show');
SELECT public.class_give_back(pg_temp.t('fix9'));
SELECT pg_temp.ok('given back after the correction: no class used, no money', pg_temp.used('fixp') = 0 AND pg_temp.pays('fix9') = 'none' AND pg_temp.sale('fix9') = 'none');
SELECT pg_temp.correct('fix9', 'Completed');
SELECT pg_temp.ok('came after all, no longer on a pack: owes the class', pg_temp.st('fix9') LIKE 'Completed/unpaid/%' AND pg_temp.pays('fix9') = 'none' AND pg_temp.owes('fix9'));
SELECT pg_temp.ok('none of it is money received', (SELECT money_in = pg_temp.day(pg_temp.today(), 'money_in') FROM before_fix));
SELECT pg_temp.correct('fix6', 'No Show');
SELECT pg_temp.ok('a spot paid with cash keeps its payment', pg_temp.st('fix6') = 'No Show/partial/-' AND pg_temp.pays('fix6') = 'Cash 300.00');
-- a locked (closed) day
SELECT pg_temp.as_user(101);
SELECT pg_temp.cls('lock', 9, interval '-5 hours', pg_temp.today());
SELECT pg_temp.bookp('lock9', 'lock', 9, 'fixp');
SELECT public.class_close(pg_temp.t('lock'), ARRAY[pg_temp.t('lock9')]);
SELECT pg_temp.ok('closing settles once', pg_temp.pays('lock9') = 'SessionPackage 800.00');
UPDATE bookings SET is_locked = true WHERE id = pg_temp.t('lock9');
SELECT pg_temp.as_user(104);
SELECT pg_temp.correct('lock9', 'No Show');
SELECT pg_temp.ok('closed day: removed', pg_temp.st('lock9') = 'No Show/unpaid/-' AND pg_temp.pays('lock9') = 'none');
SELECT pg_temp.correct('lock9', 'Completed');
SELECT pg_temp.ok('closed day: settled again', pg_temp.st('lock9') = 'Completed/paid/-' AND pg_temp.pays('lock9') = 'SessionPackage 800.00');
SELECT pg_temp.as_user(101);

-- ── the studio cancels, stops or moves ──
SELECT pg_temp.cls('cx', 9, interval '1 hour', pg_temp.today());
SELECT pg_temp.bookp('cx5', 'cx', 5, 'five');
SELECT public.class_cancel(pg_temp.t('cx'), NULL);
SELECT pg_temp.ok('studio cancels, even late: always back', pg_temp.used('five') = 0 AND pg_temp.st('cx5') LIKE 'Cancelled/%');
SELECT public.class_create('54800000-0000-0000-0000-0000000000a1', pg_temp.svc(2), ARRAY[extract(dow FROM pg_temp.today() + 6)::int], pg_temp.today() + 6, NULL, '08:00',
  '54800000-0000-0000-0000-000000000001', '54800000-0000-0000-0000-0000000e00a1', 5);
INSERT INTO t SELECT 'wk' || row_number() OVER (ORDER BY date), id FROM class_sessions WHERE schedule_id IS NOT NULL AND org_id = '54800000-0000-0000-0000-00000000000a' ORDER BY date LIMIT 2;
SELECT pg_temp.bookp('wk5', 'wk1', 5, 'five'); SELECT pg_temp.bookp('wk5b', 'wk2', 5, 'five');
SELECT pg_temp.ok('two classes used', pg_temp.used('five') = 2);
SELECT public.class_stop_weekly(pg_temp.t('wk1'), false, true);
SELECT pg_temp.ok('stopping gives every class back', pg_temp.used('five') = 0);
SELECT pg_temp.sell('short', 'p2', 7, 1500, NULL, pg_temp.today() + 5);
SELECT pg_temp.cls('mv', 9, interval '4 days');
SELECT pg_temp.bookp('mv7', 'mv', 7, 'short');
SELECT public.class_change(pg_temp.t('mv'), pg_temp.today() + 12, '12:00', therapist_id, room_id, 9) FROM class_sessions WHERE id = pg_temp.t('mv');
SELECT pg_temp.ok('moved past the pack''s last day: the spot stays on the pack', pg_temp.used('short') = 1 AND (SELECT date = pg_temp.today() + 12 AND status = 'Confirmed' FROM bookings WHERE id = pg_temp.t('mv7')));

-- ── waitlist ──
SELECT pg_temp.cls('w', 1, interval '5 days');
SELECT pg_temp.book('w1', 'w', 1);
INSERT INTO t SELECT 'wait5', (public.class_wait_add(pg_temp.t('w'), pg_temp.c(5))->>'id')::uuid;
SELECT public.class_cancel_spot(pg_temp.t('w1'));
SELECT pg_temp.refused('from the waitlist: another customer''s pack', 'PACK_WRONG_CUSTOMER', $$SELECT public.class_wait_book(pg_temp.t('wait5'), pg_temp.t('short'))$$);
SELECT public.class_wait_book(pg_temp.t('wait5'), pg_temp.t('five'));
SELECT pg_temp.ok('from the waitlist on a pack', pg_temp.used('five') = 1 AND pg_temp.booked('w') = 1 AND pg_temp.waiting('w') = 0);

-- ── two profiles of one person: packs and spots move together ──
SELECT pg_temp.as_user(104);
SELECT public.merge_customers(pg_temp.c(8), pg_temp.c(5));
SELECT pg_temp.ok('pack and spot are both on the kept customer', (SELECT customer_id FROM packages WHERE id = pg_temp.t('five')) = pg_temp.c(8)
  AND (SELECT customer_id FROM bookings WHERE class_session_id = pg_temp.t('w') AND status = 'Confirmed') = pg_temp.c(8));
SELECT pg_temp.bookp('m8', 'B', 8, 'five');
SELECT pg_temp.ok('and the pack still works', pg_temp.used('five') = 2);

-- ── paying the rest of a pack ──
SELECT pg_temp.as_user(101);
CREATE TEMP TABLE tenders_before AS SELECT payment_id, package_id, issued_date, amount, payment_mode, created_at, source FROM package_tenders;
SELECT pg_temp.sell('half', 'p5', 6, 3500, pg_temp.today() - 3, pg_temp.today() + 30);                                                          -- one method: no rows
SELECT pg_temp.sell('halfs', 'p5', 6, 3000, pg_temp.today() - 3, pg_temp.today() + 30, '[{"amount": 1000, "payment_mode": "Cash"}, {"amount": 2000, "payment_mode": "Esewa"}]');
SELECT pg_temp.sell('zero', 'p5', 6, 0, pg_temp.today() - 3, pg_temp.today() + 30);
UPDATE packages SET created_at = now() - interval '3 days' WHERE id IN (pg_temp.t('half'), pg_temp.t('halfs'), pg_temp.t('zero'));
UPDATE package_payments SET created_at = now() - interval '3 days' WHERE package_id = pg_temp.t('halfs');
CREATE TEMP TABLE sale_day AS SELECT public.get_sales_day(ARRAY['54800000-0000-0000-0000-0000000000a1'::uuid], pg_temp.today() - 3) - 'at_close' - 'after_close' AS d, pg_temp.day(pg_temp.today(), 'money_in') AS today_in, pg_temp.day(pg_temp.today(), 'prepaid_sold') AS today_sold;
SELECT pg_temp.ok('the sale day holds what was paid then', pg_temp.day(pg_temp.today() - 3, 'money_in') = 6500);
SELECT pg_temp.bookp('half6', 'A', 6, 'half');
SELECT pg_temp.ok('a part-paid pack can be used', pg_temp.used('half') = 1);
SELECT pg_temp.as_user(108);
SELECT pg_temp.refused('front desk does not take pack money', 'NOT_ALLOWED', $$SELECT public.class_pack_collect(pg_temp.t('half'), '[{"amount": 1, "payment_mode": "Cash"}]', gen_random_uuid())$$);
SELECT pg_temp.as_user(103);
SELECT pg_temp.refused('another organisation''s pack', 'PACK_NOT_FOUND', $$SELECT public.class_pack_collect(pg_temp.t('half'), '[{"amount": 1, "payment_mode": "Cash"}]', gen_random_uuid())$$);
SELECT pg_temp.as_user(101);
SELECT pg_temp.refused('more than what is left', 'TOO_MUCH', $$SELECT public.class_pack_collect(pg_temp.t('half'), '[{"amount": 3500.01, "payment_mode": "Cash"}]', gen_random_uuid())$$);
SELECT pg_temp.refused('no amount', 'at least one', $$SELECT public.class_pack_collect(pg_temp.t('half'), '[]', gen_random_uuid())$$);
SELECT pg_temp.refused('a wallet is not money received', 'wallet', $$SELECT public.class_pack_collect(pg_temp.t('half'), '[{"amount": 10, "payment_mode": "Membership"}]', gen_random_uuid())$$);
SELECT pg_temp.ok('a refused payment writes nothing', NOT EXISTS (SELECT 1 FROM package_payments WHERE package_id = pg_temp.t('half')));
SELECT pg_temp.ok('the rest, in two methods', public.class_pack_collect(pg_temp.t('half'), '[{"amount": 1500, "payment_mode": "Cash"}, {"amount": 2000, "payment_mode": "Card"}]', '54800000-0000-0000-0000-000000009101') @> '{"left": 0, "replayed": false}');
SELECT pg_temp.ok('same request id: first result', (SELECT x @> '{"left": 0, "replayed": true}' AND jsonb_array_length(x->'payment_ids') = 2
  FROM (SELECT public.class_pack_collect(pg_temp.t('half'), '[{"amount": 1500, "payment_mode": "Cash"}, {"amount": 2000, "payment_mode": "Card"}]', '54800000-0000-0000-0000-000000009101') AS x) q));
SELECT pg_temp.refused('request id of another pack', 'REQUEST_ID_USED', $$SELECT public.class_pack_collect(pg_temp.t('halfs'), '[{"amount": 1, "payment_mode": "Cash"}]', '54800000-0000-0000-0000-000000009101')$$);
SELECT pg_temp.refused('nothing left', 'NOTHING_LEFT', $$SELECT public.class_pack_collect(pg_temp.t('half'), '[{"amount": 1, "payment_mode": "Cash"}]', gen_random_uuid())$$);
SELECT pg_temp.ok('the sale''s own payment became a row, then the two new ones', (SELECT array_agg(amount::int || ' ' || payment_mode || ' ' || COALESCE((received_on - pg_temp.today())::text, 'sale') ORDER BY created_at, amount)
  = ARRAY['3500 Esewa sale', '1500 Cash 0', '2000 Card 0'] FROM package_payments WHERE package_id = pg_temp.t('half')));
SELECT pg_temp.ok('that row keeps its time and seller', (SELECT pp.created_at = pk.created_at AND pp.recorded_by = pk.issued_by FROM package_payments pp JOIN packages pk ON pk.id = pp.package_id WHERE pk.id = pg_temp.t('half') AND pp.received_on IS NULL));
SELECT pg_temp.ok('paid in full', (SELECT paid_amount = 7000 AND payment_method = 'Split' FROM packages WHERE id = pg_temp.t('half')));
SELECT public.class_pack_collect(pg_temp.t('halfs'), '[{"amount": 4000, "payment_mode": "Cash"}]', gen_random_uuid());
SELECT pg_temp.ok('sold with two methods: its rows stay, one is added', (SELECT count(*) = 3 AND sum(amount) = 7000 AND count(*) FILTER (WHERE received_on IS NULL) = 2 FROM package_payments WHERE package_id = pg_temp.t('halfs')));
SELECT public.class_pack_collect(pg_temp.t('zero'), '[{"amount": 3000, "payment_mode": "Cash"}]', gen_random_uuid(), 'Bina');
SELECT pg_temp.ok('the responsible person can change', (SELECT due_holder_name = 'Bina' AND paid_amount = 3000 FROM packages WHERE id = pg_temp.t('zero')));
SELECT public.class_pack_collect(pg_temp.t('zero'), '[{"amount": 4000, "payment_mode": "Cash"}]', gen_random_uuid());
SELECT pg_temp.ok('nothing paid at the sale: two rows, both today, none of 0', (SELECT count(*) = 2 AND sum(amount) = 7000 AND bool_and(received_on = pg_temp.today()) FROM package_payments WHERE package_id = pg_temp.t('zero')));
SELECT pg_temp.ok('the sale day did not change', (SELECT d = public.get_sales_day(ARRAY['54800000-0000-0000-0000-0000000000a1'::uuid], pg_temp.today() - 3) - 'at_close' - 'after_close' FROM sale_day));
SELECT pg_temp.ok('today holds only today''s money', (SELECT pg_temp.day(pg_temp.today(), 'money_in') - today_in = 14500 AND pg_temp.day(pg_temp.today(), 'prepaid_sold') - today_sold = 14500 FROM sale_day));
SELECT pg_temp.ok('Sales lists the later money on its day, not as a sale', (SELECT count(*) = 3 AND bool_and(sold_on = pg_temp.today() AND qty = 0 AND gross = amount) AND sum(amount) = 14500
  FROM public._sales_rows(ARRAY['54800000-0000-0000-0000-0000000000a1'::uuid], pg_temp.today() - 3, pg_temp.today()) WHERE items = 'Package payment'));
SELECT pg_temp.ok('and the sales on theirs', (SELECT count(*) = 3 AND sum(amount) = 6500 FROM public._sales_rows(ARRAY['54800000-0000-0000-0000-0000000000a1'::uuid], pg_temp.today() - 3, pg_temp.today() - 3) WHERE kind = 'package'));
SELECT pg_temp.ok('Payments shows who took it', (SELECT count(*) = 5 AND bool_and(by_id = '54800000-0000-0000-0000-000000000101') FROM public._pay_rows(ARRAY['54800000-0000-0000-0000-0000000000a1'::uuid], pg_temp.today(), pg_temp.today())
  WHERE ref_id IN (pg_temp.t('half'), pg_temp.t('halfs'), pg_temp.t('zero'))));
SELECT pg_temp.ok('packages nobody collected on read as before', NOT EXISTS (SELECT * FROM tenders_before EXCEPT SELECT payment_id, package_id, issued_date, amount, payment_mode, created_at, source FROM package_tenders));

-- ── ordinary packages are as they were ──
INSERT INTO package_types (id, org_id, name, service_id, default_sessions, standard_price) VALUES ('54800000-0000-0000-0000-00000000cc01', '54800000-0000-0000-0000-00000000000a', 'Private 3', pg_temp.svc(1), 3, 5000);
INSERT INTO t VALUES ('old type', '54800000-0000-0000-0000-00000000cc01');
SELECT pg_temp.sell('old', 'old type', 2, 5000);
SELECT pg_temp.ok('no list, its one service', (SELECT service_ids IS NULL AND service_id = pg_temp.svc(1) FROM packages WHERE id = pg_temp.t('old')));
SELECT pg_temp.refused('paid in full: nothing to collect', 'NOTHING_LEFT', $$SELECT public.class_pack_collect(pg_temp.t('old'), '[{"amount": 1, "payment_mode": "Cash"}]', gen_random_uuid())$$);
SELECT pg_temp.refused('nor does it pay for a class', 'PACK_WRONG_CLASS', $$SELECT pg_temp.bookp('x', 'B', 2, 'old')$$);
SELECT public.redeem_package_session(pg_temp.t('old'), pg_temp.t('private'), '54800000-0000-0000-0000-0000000000a1', NULL, NULL, 2000, 2000);
SELECT pg_temp.ok('it still pays for its service', pg_temp.used('old') = 1 AND (SELECT payment_status = 'paid' FROM bookings WHERE id = pg_temp.t('private')));
SELECT pg_temp.as_user(104);
CREATE TEMP TABLE old_pay AS SELECT * FROM payments WHERE booking_id = pg_temp.t('private');
SELECT public.admin_correct_booking(pg_temp.t('private'), jsonb_build_object('status', 'Completed', 'date', pg_temp.today() - 1, 'therapist_id', '54800000-0000-0000-0000-000000000001'), 'ZZ548 attendance was wrong');
SELECT pg_temp.ok('correcting an ordinary booking to completed adds nothing', pg_temp.st('private') = 'Completed/paid/-' AND pg_temp.pays('private') = 'SessionPackage 2000.00');
SELECT pg_temp.correct('private', 'No Show');
SELECT pg_temp.ok('nor does correcting it away remove its payment', pg_temp.st('private') = 'No Show/paid/-' AND (SELECT count(*) FROM payments p JOIN old_pay o USING (id)) = 1);
SELECT pg_temp.as_user(101);
SELECT public.redeem_package_session(pg_temp.t('old'), NULL, '54800000-0000-0000-0000-0000000000a1');
SELECT pg_temp.ok('and can be used without a booking', pg_temp.used('old') = 2);

-- ── a pack for a private session: an ordinary package of a fitness studio, whose rest can be collected ──
CREATE TEMP TABLE before_priv AS SELECT pg_temp.day(pg_temp.today() - 2, 'money_in') AS sale_in, pg_temp.day(pg_temp.today(), 'money_in') AS today_in, pg_temp.day(pg_temp.today(), 'prepaid_sold') AS today_sold;
SELECT pg_temp.sell('priv', 'old type', 9, 2000, pg_temp.today() - 2, pg_temp.today() + 30);
UPDATE packages SET created_at = now() - interval '2 days' WHERE id = pg_temp.t('priv');
SELECT pg_temp.ok('private pack: sold part paid', (SELECT service_ids IS NULL AND service_id = pg_temp.svc(1) AND paid_amount = 2000 AND final_amount = 5000 FROM packages WHERE id = pg_temp.t('priv')));
SELECT pg_temp.as_user(103);
SELECT pg_temp.refused('private pack: another organisation', 'PACK_NOT_FOUND', $$SELECT public.class_pack_collect(pg_temp.t('priv'), '[{"amount": 1, "payment_mode": "Cash"}]', gen_random_uuid())$$);
SELECT pg_temp.as_user(101);
SELECT pg_temp.refused('private pack: more than what is left', 'TOO_MUCH', $$SELECT public.class_pack_collect(pg_temp.t('priv'), '[{"amount": 3001, "payment_mode": "Cash"}]', gen_random_uuid())$$);
SELECT pg_temp.ok('private pack: the rest is collected', public.class_pack_collect(pg_temp.t('priv'), '[{"amount": 3000, "payment_mode": "Cash"}]', gen_random_uuid()) @> '{"left": 0}');
SELECT pg_temp.ok('private pack: paid in full, the sale''s own payment kept', (SELECT paid_amount = 5000 FROM packages WHERE id = pg_temp.t('priv'))
  AND (SELECT array_agg(amount::int || ' ' || payment_mode || ' ' || COALESCE((received_on - pg_temp.today())::text, 'sale') ORDER BY created_at) = ARRAY['2000 Esewa sale', '3000 Cash 0'] FROM package_payments WHERE package_id = pg_temp.t('priv')));
SELECT pg_temp.ok('private pack: each day holds its own money', (SELECT pg_temp.day(pg_temp.today() - 2, 'money_in') - sale_in = 2000 AND pg_temp.day(pg_temp.today(), 'money_in') - today_in = 3000
  AND pg_temp.day(pg_temp.today(), 'prepaid_sold') - today_sold = 3000 FROM before_priv));
SELECT pg_temp.refused('private pack: does not pay for a class', 'PACK_WRONG_CLASS', $$SELECT pg_temp.bookp('x', 'B', 9, 'priv')$$);
SELECT pg_temp.ok('private pack: not offered for a class', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.class_pay_options(pg_temp.t('B'), pg_temp.c(9))->'packs') p WHERE p->>'id' = pg_temp.t('priv')::text));
INSERT INTO bookings (id, branch_id, service_id, customer_id, customer_name, date, start_time, status, base_amount, discount_amount)
VALUES ('54800000-0000-0000-0000-00000000bb02', '54800000-0000-0000-0000-0000000000a1', pg_temp.svc(1), pg_temp.c(9), 'Person', pg_temp.today() + 1, '13:00', 'Confirmed', 2000, 0);
INSERT INTO t VALUES ('private9', '54800000-0000-0000-0000-00000000bb02');
SELECT public.redeem_package_session(pg_temp.t('priv'), pg_temp.t('private9'), '54800000-0000-0000-0000-0000000000a1', NULL, NULL, 2000, 2000);
SELECT pg_temp.ok('private pack: pays for its private session', pg_temp.used('priv') = 1 AND pg_temp.pays('private9') = 'SessionPackage 2000.00');

-- ── the same package in a spa: its rest is still not collected here ──
INSERT INTO organizations (id, name, code, slug, industry_type, require_customer_phone) VALUES ('54800000-0000-0000-0000-00000000000c', 'ZZ548 Spa', 'ZZ548C', 'zz548-c', 'spa', false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time) VALUES ('54800000-0000-0000-0000-0000000000c1', 'ZZ548 C1', '54800000-0000-0000-0000-00000000000c', true, '05:00', '23:00');
INSERT INTO auth.users (id, email) VALUES ('54800000-0000-0000-0000-000000000109', 'zz548-109@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, is_active) VALUES
  ('54800000-0000-0000-0000-000000000109', 'zz548-109@example.test', 'ZZ Spa', 'manager', '54800000-0000-0000-0000-0000000000c1', '54800000-0000-0000-0000-00000000000c', 'email', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('54800000-0000-0000-0000-000000000109', '54800000-0000-0000-0000-0000000000c1');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_combo) VALUES ('54800000-0000-0000-0000-0000000f000c', 'ZZ548 Massage', 60, 2000, '54800000-0000-0000-0000-00000000000c', 'fixed', false);
INSERT INTO customers (id, org_id, branch_id, full_name, phone) VALUES ('54800000-0000-0000-0000-000000000cc1', '54800000-0000-0000-0000-00000000000c', '54800000-0000-0000-0000-0000000000c1', 'Guest', '+9779847000101');
INSERT INTO package_types (id, org_id, name, service_id, default_sessions, standard_price) VALUES ('54800000-0000-0000-0000-00000000cc0c', '54800000-0000-0000-0000-00000000000c', 'Massage 3', '54800000-0000-0000-0000-0000000f000c', 3, 5000);
SELECT pg_temp.as_user(109);
INSERT INTO t SELECT 'spa', (public.issue_package('54800000-0000-0000-0000-00000000000c', '54800000-0000-0000-0000-0000000000c1', '54800000-0000-0000-0000-00000000cc0c', '54800000-0000-0000-0000-000000000cc1', 'Guest', NULL,
  NULL, NULL, 2000, NULL, NULL, NULL, NULL, 'Payer', 'Cash', NULL)).id;
SELECT pg_temp.refused('a spa''s package', 'PACK_NOT_FOUND', $$SELECT public.class_pack_collect(pg_temp.t('spa'), '[{"amount": 1, "payment_mode": "Cash"}]', gen_random_uuid())$$);
SELECT pg_temp.ok('nothing of it changed', (SELECT paid_amount = 2000 AND final_amount = 5000 FROM packages WHERE id = pg_temp.t('spa')) AND NOT EXISTS (SELECT 1 FROM package_payments WHERE package_id = pg_temp.t('spa')));

-- ── nothing is open to the client ──
SET LOCAL ROLE authenticated;
SELECT pg_temp.refused('the request table is closed', 'permission denied', $$SELECT * FROM public.package_payment_requests$$);
RESET ROLE;
SELECT pg_temp.ok('anon can call none of it', NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('class_pack_type_save', 'class_give_back', 'class_pay_options', 'class_pack_collect', 'class_book', 'class_wait_book') AND has_function_privilege('anon', oid, 'EXECUTE')));

\echo fitness-3: all passed
ROLLBACK;
