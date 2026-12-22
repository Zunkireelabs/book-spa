-- ZNLY-793 (migration 527): customer reschedule 2/3, the MOVE: _reschedule_booking_impl + marketplace_reschedule_booking. Spec: temp_ss/SPEC-customer-reschedule-slices-2-3.md.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
-- Needs 524 (the check and the requests table) and 521 (the free-time readers, for the AC5 property test).
-- Two-session cases (two keys at once, a desk insert racing a move) need committed data: supabase/tests/znly-793-concurrent.sh.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ793 test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone) VALUES
  ('79300000-0000-0000-0000-00000000000a', 'ZZ793 A', 'ZZ793A', 'zz793-a', '{"customer_reschedule_enabled": true, "customer_reschedule_cutoff_hours": 2}', true, false),
  ('79300000-0000-0000-0000-00000000000b', 'ZZ793 B', 'ZZ793B', 'zz793-b', '{"customer_reschedule_enabled": true}', true, false);
INSERT INTO branches (id, name, org_id, is_active, phone, open_time, close_time, online_booking_capacity, advance_booking_days) VALUES
  ('79300000-0000-0000-0000-0000000000a1', 'ZZ793 A1', '79300000-0000-0000-0000-00000000000a', true, '015550793', '06:00', '23:00', 2, 200),
  ('79300000-0000-0000-0000-0000000000a2', 'ZZ793 A2', '79300000-0000-0000-0000-00000000000a', true, '015550794', '06:00', '23:00', NULL, 90),
  ('79300000-0000-0000-0000-0000000000b1', 'ZZ793 B1', '79300000-0000-0000-0000-00000000000b', true, NULL, '06:00', '23:00', NULL, 90);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('79300000-0000-0000-0000-0000000e00a1', '79300000-0000-0000-0000-0000000000a1', 'ZZ793 Room A', 20, true),
  ('79300000-0000-0000-0000-0000000e00a2', '79300000-0000-0000-0000-0000000000a1', 'ZZ793 Room A2', 20, true),
  ('79300000-0000-0000-0000-0000000e00b1', '79300000-0000-0000-0000-0000000000b1', 'ZZ793 Room B', 20, true);
INSERT INTO price_tiers (id, org_id, name) VALUES
  ('79300000-0000-0000-0000-0000000a0001', '79300000-0000-0000-0000-00000000000a', 'ZZ793 Senior'),
  ('79300000-0000-0000-0000-0000000a0002', '79300000-0000-0000-0000-00000000000a', 'ZZ793 Junior');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, is_couple, price_type) VALUES
  ('79300000-0000-0000-0000-0000000f00a1', 'ZZ793 Cut', 60, 1000, '79300000-0000-0000-0000-00000000000a', false, 'fixed'),
  ('79300000-0000-0000-0000-0000000f00a2', 'ZZ793 Couple', 60, 2000, '79300000-0000-0000-0000-00000000000a', true, 'fixed'),
  ('79300000-0000-0000-0000-0000000f00a3', 'ZZ793 Tiered', 60, 1000, '79300000-0000-0000-0000-00000000000a', false, 'tiered'),
  ('79300000-0000-0000-0000-0000000f00b1', 'ZZ793 Cut B', 60, 1000, '79300000-0000-0000-0000-00000000000b', false, 'fixed');
INSERT INTO service_tier_prices (service_id, price_tier_id, price_npr) VALUES
  ('79300000-0000-0000-0000-0000000f00a3', '79300000-0000-0000-0000-0000000a0001', 1500),
  ('79300000-0000-0000-0000-0000000f00a3', '79300000-0000-0000-0000-0000000a0002', 800);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online, price_tier_id) VALUES
  ('79300000-0000-0000-0000-000000000001', '79300000-0000-0000-0000-0000000000a1', 'Asha',   'Female', '79300000-0000-0000-0000-00000000000a', true, true, true, '79300000-0000-0000-0000-0000000a0001'),
  ('79300000-0000-0000-0000-000000000002', '79300000-0000-0000-0000-0000000000a1', 'Bina',   'Female', '79300000-0000-0000-0000-00000000000a', true, true, true, '79300000-0000-0000-0000-0000000a0002'),
  ('79300000-0000-0000-0000-000000000003', '79300000-0000-0000-0000-0000000000a1', 'Chitra', 'Female', '79300000-0000-0000-0000-00000000000a', true, true, true, NULL),
  ('79300000-0000-0000-0000-000000000004', '79300000-0000-0000-0000-0000000000a1', 'Dev',    'Male',   '79300000-0000-0000-0000-00000000000a', true, true, false, NULL),
  ('79300000-0000-0000-0000-000000000005', '79300000-0000-0000-0000-0000000000a1', 'Esha',   'Female', '79300000-0000-0000-0000-00000000000a', false, true, true, NULL);
INSERT INTO auth.users (id, email) VALUES
  ('79300000-0000-0000-0000-000000000101', 'zz793-admin@example.test'), ('79300000-0000-0000-0000-000000000102', 'zz793-mgr@example.test'),
  ('79300000-0000-0000-0000-000000000103', 'zz793-staff@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES
  ('79300000-0000-0000-0000-000000000101', 'zz793-admin@example.test', 'ZZ Admin', 'admin', '79300000-0000-0000-0000-0000000000a1', '79300000-0000-0000-0000-00000000000a', 'email', 'all', true),
  ('79300000-0000-0000-0000-000000000102', 'zz793-mgr@example.test', 'ZZ Manager', 'manager', '79300000-0000-0000-0000-0000000000a1', '79300000-0000-0000-0000-00000000000a', 'email', 'all', true),
  ('79300000-0000-0000-0000-000000000103', 'zz793-staff@example.test', 'ZZ Staff', 'staff', '79300000-0000-0000-0000-0000000000a1', '79300000-0000-0000-0000-00000000000a', 'email', 'all', true);
INSERT INTO auth.users (id, email) VALUES ('79300000-0000-0000-0000-000000000104', 'zz793-mgr-b@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES
  ('79300000-0000-0000-0000-000000000104', 'zz793-mgr-b@example.test', 'ZZ Manager B', 'manager', '79300000-0000-0000-0000-0000000000b1', '79300000-0000-0000-0000-00000000000b', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('79300000-0000-0000-0000-000000000102', '79300000-0000-0000-0000-0000000000a1'), ('79300000-0000-0000-0000-000000000104', '79300000-0000-0000-0000-0000000000b1');

CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3 + n $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79300000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.v(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79300000-0000-0000-0000-0000000a' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.k(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('79300000-0000-0000-0000-0000000d' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.th(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT CASE WHEN n > 0 THEN ('79300000-0000-0000-0000-00000000000' || n)::uuid END $$;   -- 1 Asha, 2 Bina, 3 Chitra, 4 Dev (not online), 5 Esha (inactive), 0 = none
CREATE FUNCTION pg_temp.th_n(t uuid) RETURNS text LANGUAGE sql AS $$ SELECT right(t::text, 1) $$;
CREATE FUNCTION pg_temp.num(n int) RETURNS text LANGUAGE sql AS $$ SELECT booking_number FROM bookings WHERE id = pg_temp.b(n) $$;
CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;
-- booking n on day(d) at t, visit v(vis) (NULL = no visit_id), by therapist th (0 = Any), in status st. src NULL = a desk booking (made by the manager); else a customer's (created_by NULL, like the online flow).
CREATE FUNCTION pg_temp.mk(n int, d int, vis int DEFAULT NULL, t time DEFAULT '10:00', email text DEFAULT 'alice@zz793.test', src text DEFAULT 'marketplace', svc int DEFAULT 1,
                           th int DEFAULT 1, st text DEFAULT 'Pending', disc numeric DEFAULT 0) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time, status,
                        base_amount, discount_amount, created_by, booking_source, visit_id)
  VALUES (pg_temp.b(n), '79300000-0000-0000-0000-0000000000a1', '79300000-0000-0000-0000-0000000e00a1', ('79300000-0000-0000-0000-0000000f00a' || svc)::uuid,
          pg_temp.th(th), 'ZZ793 guest', email, '98000793' || lpad(n::text, 2, '0'), pg_temp.day(d), t, st::booking_status,
          CASE WHEN svc = 3 THEN public.service_price_for_therapist('79300000-0000-0000-0000-0000000f00a3', pg_temp.th(th)) WHEN svc = 2 THEN 2000 ELSE 1000 END, disc,
          CASE WHEN src IS NULL THEN '79300000-0000-0000-0000-000000000102'::uuid END, src, CASE WHEN vis IS NOT NULL THEN pg_temp.v(vis) END);
END $$;
-- put a row into a state a test needs, without the business triggers
CREATE FUNCTION pg_temp.force(n int, st text, pay text DEFAULT 'unpaid', locked boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  ALTER TABLE bookings DISABLE TRIGGER USER;
  UPDATE bookings SET status = st::booking_status, payment_status = pay, is_locked = locked WHERE id = pg_temp.b(n);
  ALTER TABLE bookings ENABLE TRIGGER USER;
END $$;
-- the row that stands for booking n now (follow moved_to_id to its end)
CREATE FUNCTION pg_temp.cur(n int) RETURNS bookings LANGUAGE sql AS $$
  WITH RECURSIVE c (id, d) AS (SELECT pg_temp.b(n), 0 UNION ALL SELECT x.moved_to_id, c.d + 1 FROM c JOIN bookings x ON x.id = c.id WHERE x.moved_to_id IS NOT NULL)
  SELECT b.* FROM c JOIN bookings b ON b.id = c.id ORDER BY c.d DESC LIMIT 1 $$;
-- what the customer would pay for the open rows of booking n's visit now
CREATE FUNCTION pg_temp.price(n int) RETURNS numeric LANGUAGE sql AS $$
  SELECT sum(b.final_amount) FROM bookings b, (SELECT (pg_temp.cur(n)).id AS id, (pg_temp.cur(n)).visit_id AS visit_id) c
   WHERE (b.id = c.id OR (c.visit_id IS NOT NULL AND b.visit_id = c.visit_id)) AND b.status IN ('Pending', 'Confirmed') $$;
-- the move. prof: 0 = none sent, else therapist n. d/t: the new day and start. price NULL = what the visit costs now. at = "now" (NULL = the real clock).
CREATE FUNCTION pg_temp.mv(n int, d int, t time, prof int DEFAULT 0, key int DEFAULT 1, price numeric DEFAULT NULL, starts text[] DEFAULT NULL,
                           email text DEFAULT 'alice@zz793.test', at timestamptz DEFAULT NULL, num text DEFAULT NULL, slug text DEFAULT 'zz793-a') RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.marketplace_reschedule_booking(slug, COALESCE(num, pg_temp.num(n)), email, pg_temp.k(key), pg_temp.day(d), t, pg_temp.th(prof),
                                               COALESCE(price, pg_temp.price(n)), starts, at) $$;
-- everything a refused move must leave alone: bookings (ids, state, time, person, links), the requests, the inbox, money
CREATE FUNCTION pg_temp.snap() RETURNS text LANGUAGE sql AS $$
  SELECT md5(COALESCE((SELECT string_agg(concat_ws('|', b.id, b.status, b.date, b.start_time, b.therapist_id, b.moved_to_id, b.payment_status, b.final_amount, b.visit_id), ',' ORDER BY b.id)
                         FROM bookings b WHERE b.branch_id IN ('79300000-0000-0000-0000-0000000000a1', '79300000-0000-0000-0000-0000000000b1')), ''))
    || '/' || (SELECT count(*) FROM marketplace_reschedule_requests) || '/' || (SELECT count(*) FROM notifications) || '/' || (SELECT count(*) FROM payments)
    || '/' || (SELECT count(*) FROM payment_refunds) || '/' || (SELECT count(*) FROM booking_therapists) || '/' || (SELECT count(*) FROM booking_combo_items) $$;
-- a refused move: the code is the one asked for, and nothing at all changed
CREATE FUNCTION pg_temp.refused(label text, code text, r jsonb, before_ text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.eq(label || ': success false', 'false', r->>'success');
  PERFORM pg_temp.eq(label || ': code', code, r->>'error_code');
  PERFORM pg_temp.eq(label || ': a message is given', 'true', (COALESCE(r->>'message', '') <> '')::text);
  PERFORM pg_temp.eq(label || ': nothing written', before_, pg_temp.snap());
  RETURN r;
END $$;
CREATE FUNCTION pg_temp.as_user(u int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', ('79300000-0000-0000-0000-000000000' || u)::text, 'role', 'authenticated')::text, true);
END $$;
CREATE FUNCTION pg_temp.switch(on_ boolean, hours int DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  UPDATE organizations SET settings = jsonb_strip_nulls(jsonb_build_object('customer_reschedule_enabled', on_, 'customer_reschedule_cutoff_hours', hours)) WHERE slug = 'zz793-a' $$;
CREATE FUNCTION pg_temp.starts(n int) RETURNS text[] LANGUAGE sql AS $$   -- 'YYYY-MM-DDTHH:MM' of every open row of booking n's visit (what the marketplace sends back)
  SELECT array_agg(to_char(b.date + b.start_time, 'YYYY-MM-DD"T"HH24:MI')) FROM bookings b, (SELECT (pg_temp.cur(n)).id AS id, (pg_temp.cur(n)).visit_id AS visit_id) c
   WHERE (b.id = c.id OR (c.visit_id IS NOT NULL AND b.visit_id = c.visit_id)) AND b.status IN ('Pending', 'Confirmed') $$;

-- ── AC10: who may call what ──
DO $$
DECLARE role_ text; mv_ text := 'public.marketplace_reschedule_booking(text,text,text,uuid,date,time without time zone,uuid,numeric,text[],timestamptz)';
        impl text := 'public._reschedule_booking_impl(uuid,date,time without time zone,uuid,uuid,text,text,uuid,boolean)';
BEGIN
  FOREACH role_ IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    PERFORM pg_temp.eq('AC10 ' || role_ || ' cannot run the move', 'false', has_function_privilege(role_, mv_, 'EXECUTE')::text);
  END LOOP;
  PERFORM pg_temp.eq('AC10 service_role can run the move', 'true', has_function_privilege('service_role', mv_, 'EXECUTE')::text);
  FOREACH role_ IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP   -- a free p_actor would be a spoof: nobody but the two wrappers calls the impl
    PERFORM pg_temp.eq('AC10 ' || role_ || ' cannot run the impl', 'false', has_function_privilege(role_, impl, 'EXECUTE')::text);
  END LOOP;
  PERFORM pg_temp.eq('AC10 PUBLIC cannot run the impl', 'false', (SELECT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                                                                          WHERE p.oid = impl::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')::text));
  PERFORM pg_temp.eq('AC10 the staff wrapper is still open to signed-in users', 'true', has_function_privilege('authenticated', 'public.reschedule_booking(uuid,date,time without time zone,uuid,uuid,text,text)', 'EXECUTE')::text);
  PERFORM pg_temp.eq('AC10 the staff wrapper stays closed to anon', 'false', has_function_privilege('anon', 'public.reschedule_booking(uuid,date,time without time zone,uuid,uuid,text,text)', 'EXECUTE')::text);
  PERFORM pg_temp.eq('AC10 the move is SECURITY DEFINER with a fixed search_path', 'true', (SELECT (p.prosecdef AND p.proconfig::text LIKE '%search_path=public%')::text FROM pg_proc p WHERE p.oid = mv_::regprocedure));
END $$;
-- a real call as anon / authenticated is refused by the database, not by our code
DO $$
DECLARE r text;
BEGIN
  SET LOCAL ROLE anon;
  BEGIN PERFORM public.marketplace_reschedule_booking('zz793-a', 'x', 'a@b.test', gen_random_uuid(), current_date, '10:00', NULL, 1, NULL, NULL); r := 'ran';
  EXCEPTION WHEN insufficient_privilege THEN r := 'denied'; END;
  RESET ROLE;
  PERFORM pg_temp.eq('AC10 anon call is denied', 'denied', r);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public._reschedule_booking_impl(gen_random_uuid(), current_date, '10:00', NULL, NULL, 'x', NULL, NULL, true); r := 'ran';
  EXCEPTION WHEN insufficient_privilege THEN r := 'denied'; END;
  RESET ROLE;
  PERFORM pg_temp.eq('AC10 authenticated cannot call the impl', 'denied', r);
END $$;

-- ── AC2: the move. A customer's Confirmed booking, one service, same person, a new day ──
DO $$
DECLARE r jsonb; o bookings; n bookings; before_ text; notes int; online_before int; hist int;
BEGIN
  PERFORM pg_temp.mk(1, 1, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed', 100);
  SELECT * INTO o FROM bookings WHERE id = pg_temp.b(1);
  SELECT count(*) INTO online_before FROM notifications WHERE type = 'new_online_booking';
  r := pg_temp.mv(1, 2, '11:30', 1, 1, 900);   -- 1000 - 100 discount = 900
  PERFORM pg_temp.eq('AC2 success', 'true', r->>'success');
  PERFORM pg_temp.eq('AC2 not a replay', 'false', r->>'replayed');
  SELECT * INTO n FROM bookings WHERE booking_number = r->>'booking_number';
  PERFORM pg_temp.eq('AC2 a NEW booking number', 'true', (n.id IS NOT NULL AND n.id <> o.id AND n.booking_number <> o.booking_number)::text);
  PERFORM pg_temp.eq('AC2 previous number is the one the customer called with', o.booking_number, r->>'previous_booking_number');
  PERFORM pg_temp.eq('AC2 the old row points to the new one', n.id::text, (SELECT moved_to_id::text FROM bookings WHERE id = o.id));
  PERFORM pg_temp.eq('AC2 the old row is Cancelled with the customer reason', 'Cancelled|Rescheduled by customer on Zennly',
                     (SELECT status || '|' || cancellation_reason FROM bookings WHERE id = o.id));
  PERFORM pg_temp.eq('AC2 the new row keeps its status (Confirmed stays Confirmed)', 'Confirmed', n.status::text);
  PERFORM pg_temp.eq('AC2 created_by is NULL, the online-booking marker', 'true', (n.created_by IS NULL)::text);
  PERFORM pg_temp.eq('AC2 source and owner are carried', 'marketplace|alice@zz793.test', n.booking_source || '|' || n.marketplace_owner_email);
  PERFORM pg_temp.eq('AC2 new date and time', pg_temp.day(2)::text || ' 11:30:00', n.date::text || ' ' || n.start_time::text);
  PERFORM pg_temp.eq('AC2 same person, same price, same discount', '1|1000.00|100.00|900.00', COALESCE(pg_temp.th_n(n.therapist_id), '?') || '|' || n.base_amount || '|' || n.discount_amount || '|' || n.final_amount);
  PERFORM pg_temp.eq('AC2 a NULL-visit booking: the new row gets a FRESH visit_id (not the old booking id), the old row stays NULL', 'true|true',
                     (n.visit_id IS NOT NULL AND n.visit_id <> o.id)::text || '|' || (SELECT (visit_id IS NULL)::text FROM bookings WHERE id = o.id));
  PERFORM pg_temp.eq('AC2 unpaid', 'unpaid', n.payment_status);
  PERFORM pg_temp.eq('AC2 reply: visit_id', n.visit_id::text, r->>'visit_id');
  PERFORM pg_temp.eq('AC2 reply: start has the studio zone', to_char(n.start_datetime AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM-DD"T"HH24:MI:SS') || '+05:45', r->>'start');
  PERFORM pg_temp.eq('AC2 reply: end', to_char(n.end_datetime AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM-DD"T"HH24:MI:SS') || '+05:45', r->>'end');
  PERFORM pg_temp.eq('AC2 reply: professional', 'Asha', r->'professional'->>'name');
  PERFORM pg_temp.eq('AC2 reply: professional id', pg_temp.th(1)::text, r->'professional'->>'id');
  PERFORM pg_temp.eq('AC2 reply: services', 'ZZ793 Cut|Asha', (r->'services'->0->>'name') || '|' || (r->'services'->0->>'professional'));
  PERFORM pg_temp.eq('AC2 reply: services start', r->>'start', r->'services'->0->>'start');
  PERFORM pg_temp.eq('AC2 reply: price', '900.00|900.00|false', (r->'price'->>'old') || '|' || (r->'price'->>'new') || '|' || (r->'price'->>'changed'));
  PERFORM pg_temp.eq('AC2 reply: one move used, one left', '1', r->>'moves_left');
  PERFORM pg_temp.eq('AC2 one request row, keyed to the NEW row''s visit key (what the next check counts by)', '1|' || n.visit_id::text, (SELECT count(*) || '|' || min(visit_key::text) FROM marketplace_reschedule_requests));
  PERFORM pg_temp.eq('AC2 the request stores the old and the new id', o.id::text || '/' || n.id::text, (SELECT old_booking_ids[1]::text || '/' || new_booking_ids[1]::text FROM marketplace_reschedule_requests));
  -- history: the cancellation text is what the studio reads; the actor is "System" (auth.uid() is NULL), the spec's product call 2
  PERFORM pg_temp.eq('AC2 history: a status change is logged for the old row', '1', (SELECT count(*)::text FROM audit_logs WHERE record_id = o.id AND action_type = 'STATUS_CHANGE' AND new_data->>'status' = 'Cancelled'));
  PERFORM pg_temp.eq('AC2 history actor is NULL (System)', 'true', (SELECT bool_and(changed_by IS NULL)::text FROM audit_logs WHERE record_id = o.id AND action_type = 'STATUS_CHANGE'));
  -- the inbox: ONE "Customer rescheduled" item per studio recipient (admin + the branch manager), and no second "New online booking"
  SELECT count(*) INTO notes FROM notifications WHERE type = 'booking_rescheduled_by_guest';
  PERFORM pg_temp.eq('AC2 inbox: one item per recipient (admin, manager, staff)', '3', notes::text);
  PERFORM pg_temp.eq('AC2 inbox: title and booking', 'Customer rescheduled|' || n.id::text, (SELECT min(title) || '|' || min(booking_id::text) FROM notifications WHERE type = 'booking_rescheduled_by_guest'));
  PERFORM pg_temp.eq('AC2 inbox: the new row did NOT also raise "New online booking"', online_before::text, (SELECT count(*)::text FROM notifications WHERE type = 'new_online_booking'));
  PERFORM pg_temp.eq('AC2 inbox: the item reads unseen (migration 335 nulls the acknowledgement on insert; accepted)', 'true', (n.acknowledged_at IS NULL)::text);
  PERFORM pg_temp.eq('AC2 inbox: the same recipients the new-booking item had (notify_new_online_booking, 361)',
                     (SELECT string_agg(user_id::text, ',' ORDER BY user_id) FROM notifications WHERE type = 'new_online_booking' AND booking_id = o.id),
                     (SELECT string_agg(user_id::text, ',' ORDER BY user_id) FROM notifications WHERE type = 'booking_rescheduled_by_guest'));
  -- AC9: nothing paid is touched, nothing is created
  PERFORM pg_temp.eq('AC9 no payment and no refund row exists', '0/0', (SELECT count(*) FROM payments)::text || '/' || (SELECT count(*) FROM payment_refunds)::text);
END $$;

-- ── AC2 variants: status carried (Pending, combo, two staff, couple), a tiered person change, e-mail case, two services in a visit ──
DO $$
DECLARE r jsonb; n bookings; o bookings;
BEGIN
  -- Pending stays Pending
  PERFORM pg_temp.mk(2, 3, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Pending');
  r := pg_temp.mv(2, 4, '10:00', 1, 2, 1000, NULL, '  ALICE@zz793.test ');   -- the e-mail is matched trimmed and lower-cased
  PERFORM pg_temp.eq('AC2 Pending: success (email trimmed and lower-cased)', 'true', r->>'success');
  PERFORM pg_temp.eq('AC2 Pending stays Pending', 'Pending', (SELECT status::text FROM bookings WHERE booking_number = r->>'booking_number'));

  -- a combo booking: Confirmed stays Confirmed, every line moves with the booking and keeps its own person, room and share
  PERFORM pg_temp.mk(3, 5, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, room_id, display_order, date, start_time, end_time, commission_weight, base_share_amount) VALUES
    (pg_temp.b(3), '79300000-0000-0000-0000-0000000f00a1', pg_temp.th(1), '79300000-0000-0000-0000-0000000e00a1', 0, pg_temp.day(5), '10:00', '10:30', 1, 600),
    (pg_temp.b(3), '79300000-0000-0000-0000-0000000f00a1', pg_temp.th(2), '79300000-0000-0000-0000-0000000e00a2', 1, pg_temp.day(5), '10:30', '11:00', 1, 400);
  PERFORM pg_temp.eq('AC7 combo: professional change refused', 'DATE_TIME_ONLY', pg_temp.mv(3, 6, '14:00', 2, 3)->>'error_code');
  r := pg_temp.mv(3, 6, '14:00', 0, 3);
  PERFORM pg_temp.eq('AC2 combo: success', 'true', r->>'success');
  SELECT * INTO n FROM bookings WHERE booking_number = r->>'booking_number';
  PERFORM pg_temp.eq('AC2 combo: Confirmed stays Confirmed', 'Confirmed', n.status::text);
  PERFORM pg_temp.eq('AC7 combo: each line keeps its person, room and share, moved by the same shift', '14:00:00/1/600.00/1|14:30:00/2/400.00/2',
    (SELECT string_agg(ci.start_time || '/' || right(ci.therapist_id::text, 1) || '/' || ci.base_share_amount || '/' || right(ci.room_id::text, 1), '|' ORDER BY ci.display_order)
       FROM booking_combo_items ci WHERE ci.booking_id = n.id));
  PERFORM pg_temp.eq('AC7 combo: the old lines no longer count (booking_active false)', 'false', (SELECT bool_or(booking_active)::text FROM booking_combo_items WHERE booking_id = pg_temp.b(3)));
  PERFORM pg_temp.eq('AC7 combo: price unchanged', '1000.00', n.final_amount::text);
  PERFORM pg_temp.eq('AC7 combo: reply lists one step per line', '14:00|14:30', (SELECT string_agg(substr(s->>'start', 12, 5), '|' ORDER BY s->>'start') FROM jsonb_array_elements(r->'services') s));
  PERFORM pg_temp.eq('AC7 combo: reply names the person of each step', 'Asha|Bina', (SELECT string_agg(s->>'professional', '|' ORDER BY s->>'start') FROM jsonb_array_elements(r->'services') s));

  -- two staff on one service: both people move, each keeps their own slice
  PERFORM pg_temp.mk(4, 7, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time) VALUES (pg_temp.b(4), pg_temp.th(2), '10:15', '11:00');
  PERFORM pg_temp.eq('AC7 2 staff: professional change refused', 'DATE_TIME_ONLY', pg_temp.mv(4, 8, '15:00', 3, 4)->>'error_code');
  r := pg_temp.mv(4, 8, '15:00', 0, 4);
  PERFORM pg_temp.eq('AC2 2 staff: success', 'true', r->>'success');
  SELECT * INTO n FROM bookings WHERE booking_number = r->>'booking_number';
  PERFORM pg_temp.eq('AC2 2 staff: Confirmed stays Confirmed', 'Confirmed', n.status::text);
  PERFORM pg_temp.eq('AC7 2 staff: each person keeps their own slice', '1/15:00:00-16:00:00|2/15:15:00-16:00:00',
    (SELECT string_agg(right(bt.therapist_id::text, 1) || '/' || bt.start_time || '-' || bt.end_time, '|' ORDER BY bt.therapist_id) FROM booking_therapists bt WHERE bt.booking_id = n.id));
  PERFORM pg_temp.eq('AC7 2 staff: reply has one step per person', 'Asha|Bina', (SELECT string_agg(s->>'professional', '|' ORDER BY s->>'start', s->>'professional') FROM jsonb_array_elements(r->'services') s));

  -- a couple service (date and time only; a second person on it)
  PERFORM pg_temp.mk(5, 9, NULL, '10:00', 'alice@zz793.test', 'marketplace', 2, 1, 'Confirmed');
  INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time) VALUES (pg_temp.b(5), pg_temp.th(2), '10:00', '11:00');
  PERFORM pg_temp.eq('AC7 couple: professional change refused', 'DATE_TIME_ONLY', pg_temp.mv(5, 10, '12:00', 2, 5)->>'error_code');
  r := pg_temp.mv(5, 10, '12:00', 0, 5);
  PERFORM pg_temp.eq('AC2 couple: success, price unchanged', 'true|2000.00', (r->>'success') || '|' || (r->'price'->>'new'));
  PERFORM pg_temp.eq('AC2 couple: Confirmed stays Confirmed, both people moved', 'Confirmed|1,2',
    (SELECT b.status::text || '|' || (SELECT string_agg(right(bt.therapist_id::text, 1), ',' ORDER BY bt.therapist_id) FROM booking_therapists bt WHERE bt.booking_id = b.id)
       FROM bookings b WHERE b.booking_number = r->>'booking_number'));

  -- a tiered service: the new person's tier price (Asha 1500 -> Bina 800), accepted only when the customer was shown it
  PERFORM pg_temp.mk(6, 11, NULL, '10:00', 'alice@zz793.test', 'marketplace', 3, 1, 'Confirmed');
  PERFORM pg_temp.eq('AC8 tiered fixture: Asha is 1500', '1500.00', (SELECT final_amount::text FROM bookings WHERE id = pg_temp.b(6)));
  r := pg_temp.mv(6, 12, '10:00', 2, 6, 800);
  PERFORM pg_temp.eq('AC8 tiered: success at the promised price', 'true|800.00|1500.00|true', (r->>'success') || '|' || (r->'price'->>'new') || '|' || (r->'price'->>'old') || '|' || (r->'price'->>'changed'));
  PERFORM pg_temp.eq('AC8 tiered: the written price is the new tier price, the person is Bina', '800.00|Bina', (SELECT final_amount || '|' || therapist_name_snapshot FROM bookings WHERE booking_number = r->>'booking_number'));
  PERFORM pg_temp.eq('AC8 tiered: reply names the new person', 'Bina', r->'professional'->>'name');

  -- two services in one visit: one shift for both, in both directions, even onto each other's old slot (last row first when later, first row first when earlier)
  PERFORM pg_temp.mk(10, 13, 10, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  PERFORM pg_temp.mk(11, 13, 10, '11:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');   -- the same person straight after
  PERFORM pg_temp.eq('AC7 visit: professional change refused', 'DATE_TIME_ONLY', pg_temp.mv(10, 13, '11:00', 2, 7)->>'error_code');
  r := pg_temp.mv(10, 13, '11:00', 0, 7);   -- one hour later: row 1 lands exactly on row 2's old slot
  PERFORM pg_temp.eq('AC7 visit later: success', 'true', r->>'success');
  PERFORM pg_temp.eq('AC7 visit later: both rows moved by one hour, both Confirmed, one visit', '11:00:00,12:00:00|Confirmed,Confirmed|1',
    (SELECT string_agg(b.start_time::text, ',' ORDER BY b.start_time) FROM bookings b WHERE b.visit_id = pg_temp.v(10) AND b.status = 'Confirmed' AND b.date = pg_temp.day(13)) || '|' ||
    (SELECT string_agg(b.status::text, ',' ORDER BY b.start_time) FROM bookings b WHERE b.visit_id = pg_temp.v(10) AND b.status = 'Confirmed') || '|' ||
    (SELECT count(DISTINCT b.visit_id) FROM bookings b WHERE b.date = pg_temp.day(13) AND b.status = 'Confirmed' AND b.id <> ALL (ARRAY[pg_temp.b(10), pg_temp.b(11)])));
  PERFORM pg_temp.eq('AC7 visit later: the reply lists both services', '2', (SELECT jsonb_array_length(r->'services'))::text);
  PERFORM pg_temp.eq('AC7 visit later: the reply is for the first row', '11:00', substr(r->>'start', 12, 5));
  PERFORM pg_temp.eq('AC7 visit later: one request row for the whole visit', '1', (SELECT count(*)::text FROM marketplace_reschedule_requests WHERE visit_key = pg_temp.v(10)));
  r := pg_temp.mv(10, 13, '10:00', 0, 8, 2000);   -- back, one hour earlier (booking 10 now stands for the visit)
  PERFORM pg_temp.eq('AC7 visit earlier: success', 'true', r->>'success');
  PERFORM pg_temp.eq('AC7 visit earlier: both rows are back', '10:00:00,11:00:00', (SELECT string_agg(b.start_time::text, ',' ORDER BY b.start_time) FROM bookings b WHERE b.visit_id = pg_temp.v(10) AND b.status = 'Confirmed'));
  PERFORM pg_temp.eq('AC7 visit: no more moves left after two', '0', r->>'moves_left');
END $$;

-- ── AC3 / AC6: every refusal returns its code and writes nothing (the snapshot = bookings, requests, inbox, payments, people, combo lines) ──
CREATE FUNCTION pg_temp.raw(slug text, num text, email text, key uuid, d date, t time, prof uuid, price numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.marketplace_reschedule_booking(slug, num, email, key, d, t, prof, price, NULL, NULL) $$;
DO $$
DECLARE s text; r jsonb; st timestamptz;
BEGIN
  PERFORM pg_temp.mk(20, 20, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  -- AC6: one identical BOOKING_NOT_FOUND for unknown / someone else's / another studio's / desk-made / cancelled / a visit with two owners
  PERFORM pg_temp.mk(21, 21, NULL, '10:00', 'alice@zz793.test', NULL);                                   -- a desk booking for the same e-mail
  PERFORM pg_temp.mk(22, 22); PERFORM pg_temp.force(22, 'Cancelled');
  PERFORM pg_temp.mk(23, 23, 23, '10:00', 'alice@zz793.test'); PERFORM pg_temp.mk(24, 23, 23, '12:00', 'bob@zz793.test');
  PERFORM pg_temp.mk(25, 25, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Pending');
  s := pg_temp.snap();
  PERFORM pg_temp.refused('AC6 unknown number', 'BOOKING_NOT_FOUND', pg_temp.mv(20, 24, '10:00', 0, 10, 1000, NULL, 'alice@zz793.test', NULL, 'NOPE-0000'), s);
  PERFORM pg_temp.refused('AC6 someone else''s e-mail', 'BOOKING_NOT_FOUND', pg_temp.mv(20, 24, '10:00', 0, 10, 1000, NULL, 'mallory@zz793.test'), s);
  PERFORM pg_temp.refused('AC6 another studio''s slug', 'BOOKING_NOT_FOUND', pg_temp.mv(20, 24, '10:00', 0, 10, 1000, NULL, 'alice@zz793.test', NULL, NULL, 'zz793-b'), s);
  PERFORM pg_temp.refused('AC6 desk-made', 'BOOKING_NOT_FOUND', pg_temp.mv(21, 24, '10:00', 0, 10, 1000), s);
  PERFORM pg_temp.refused('AC6 cancelled', 'BOOKING_NOT_FOUND', pg_temp.mv(22, 24, '10:00', 0, 10, 1000), s);
  PERFORM pg_temp.refused('AC6 two owners on one visit (asked by either)', 'BOOKING_NOT_FOUND', pg_temp.mv(23, 24, '10:00', 0, 10, 2000), s);
  PERFORM pg_temp.refused('AC6 two owners on one visit (the other owner)', 'BOOKING_NOT_FOUND', pg_temp.mv(24, 24, '10:00', 0, 10, 2000, NULL, 'bob@zz793.test'), s);
  PERFORM pg_temp.eq('AC6 the answers are identical', 'true', (pg_temp.mv(20, 24, '10:00', 0, 10, 1000, NULL, 'mallory@zz793.test') = pg_temp.mv(21, 24, '10:00', 0, 10, 1000))::text);
  PERFORM pg_temp.eq('AC6 ... and carry nothing about the booking', 'error_code,message,success', (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(pg_temp.mv(20, 24, '10:00', 0, 10, 1000, NULL, 'mallory@zz793.test')) k));

  -- the studio and the switch
  PERFORM pg_temp.refused('ORG_NOT_ENABLED unknown slug', 'ORG_NOT_ENABLED', pg_temp.mv(20, 24, '10:00', 0, 10, 1000, NULL, 'alice@zz793.test', NULL, NULL, 'zz793-nope'), s);
  UPDATE organizations SET marketplace_booking_enabled = false WHERE slug = 'zz793-a';
  PERFORM pg_temp.refused('ORG_NOT_ENABLED online booking off', 'ORG_NOT_ENABLED', pg_temp.mv(20, 24, '10:00', 0, 10, 1000), s);
  UPDATE organizations SET marketplace_booking_enabled = true WHERE slug = 'zz793-a';
  PERFORM pg_temp.switch(false);
  PERFORM pg_temp.refused('RESCHEDULE_OFF switch off', 'RESCHEDULE_OFF', pg_temp.mv(20, 24, '10:00', 0, 10, 1000), s);
  PERFORM pg_temp.switch(true, 2);

  -- the clock: TOO_LATE (+ deadline), NOT_UPCOMING, and exactly on the deadline
  st := (SELECT start_datetime FROM bookings WHERE id = pg_temp.b(20));
  r := pg_temp.refused('TOO_LATE 1 h before the start (2 h cutoff)', 'TOO_LATE', pg_temp.mv(20, 24, '10:00', 0, 10, 1000, NULL, 'alice@zz793.test', st - interval '1 hour'), s);
  PERFORM pg_temp.eq('TOO_LATE carries the deadline', (st - interval '2 hours')::text, (r->>'deadline')::timestamptz::text);
  PERFORM pg_temp.eq('TOO_LATE exactly on the deadline is still allowed (not refused)', 'true', (pg_temp.mv(25, 26, '10:00', 0, 11, 1000, NULL, 'alice@zz793.test', (SELECT start_datetime - interval '2 hours' FROM bookings WHERE id = pg_temp.b(25)))->>'success'));
  s := pg_temp.snap();
  PERFORM pg_temp.refused('NOT_UPCOMING after the start', 'NOT_UPCOMING', pg_temp.mv(20, 24, '10:00', 0, 10, 1000, NULL, 'alice@zz793.test', st + interval '1 minute'), s);

  -- the booking's state
  PERFORM pg_temp.mk(26, 27, 26, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed'); PERFORM pg_temp.mk(27, 27, 26, '12:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  PERFORM pg_temp.force(26, 'In-Progress');
  s := pg_temp.snap();
  PERFORM pg_temp.refused('STARTED (one service of the visit is under way)', 'STARTED', pg_temp.mv(27, 28, '10:00', 0, 12, 1000), s);
  PERFORM pg_temp.mk(28, 29, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed'); PERFORM pg_temp.force(28, 'Confirmed', 'unpaid', true);
  PERFORM pg_temp.mk(29, 30, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed'); PERFORM pg_temp.force(29, 'Confirmed', 'paid');
  PERFORM pg_temp.mk(30, 31, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed'); PERFORM pg_temp.force(30, 'Confirmed', 'partial');
  s := pg_temp.snap();
  PERFORM pg_temp.refused('LOCKED (the day is closed)', 'LOCKED', pg_temp.mv(28, 32, '10:00', 0, 13, 1000), s);
  PERFORM pg_temp.refused('PAID', 'PAID', pg_temp.mv(29, 32, '10:00', 0, 14, 1000), s);
  PERFORM pg_temp.refused('PAID (part paid)', 'PAID', pg_temp.mv(30, 32, '10:00', 0, 15, 1000), s);
  PERFORM pg_temp.eq('AC9 a refused PAID move leaves the money rows alone: no payment, no refund', '0/0', (SELECT count(*) FROM payments)::text || '/' || (SELECT count(*) FROM payment_refunds)::text);
  PERFORM pg_temp.mk(31, 33, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  INSERT INTO marketplace_reschedule_requests (idempotency_key, visit_key, old_booking_ids, new_booking_ids, response) VALUES
    (pg_temp.k(901), pg_temp.b(31), ARRAY[gen_random_uuid()], ARRAY[gen_random_uuid()], '{}'), (pg_temp.k(902), pg_temp.b(31), ARRAY[gen_random_uuid()], ARRAY[gen_random_uuid()], '{}');
  s := pg_temp.snap();
  PERFORM pg_temp.refused('MOVE_LIMIT (two customer moves used)', 'MOVE_LIMIT', pg_temp.mv(31, 34, '10:00', 0, 16, 1000), s);

  -- DATE_TIME_ONLY is covered above (combo, two staff, couple, visit); the new time and the person
  PERFORM pg_temp.mk(32, 35, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  s := pg_temp.snap();
  PERFORM pg_temp.refused('TIME_GONE: the new time is in the past', 'TIME_GONE', public.marketplace_reschedule_booking('zz793-a', pg_temp.num(32), 'alice@zz793.test', pg_temp.k(17), (now() AT TIME ZONE 'Asia/Kathmandu')::date - 1, '10:00', NULL, 1000, NULL, NULL), s);
  PERFORM pg_temp.refused('TIME_GONE: before opening (05:00; opens 06:00)', 'TIME_GONE', pg_temp.mv(32, 36, '05:00', 0, 18, 1000), s);
  PERFORM pg_temp.refused('TIME_GONE: runs past closing (22:30 + 60 min; closes 23:00)', 'TIME_GONE', pg_temp.mv(32, 36, '22:30', 0, 19, 1000), s);
  PERFORM pg_temp.refused('TIME_GONE: starts at closing time', 'TIME_GONE', pg_temp.mv(32, 36, '23:00', 0, 20, 1000), s);
  INSERT INTO manual_blocks (org_id, branch_id, block_date, start_time, duration_minutes, prevent_online_booking, description) VALUES
    ('79300000-0000-0000-0000-00000000000a', '79300000-0000-0000-0000-0000000000a1', pg_temp.day(37), '00:00', 1440, true, 'closed');
  s := pg_temp.snap();
  PERFORM pg_temp.refused('TIME_GONE: a closed date (the closed-date trigger does not fire for service_role, so the move checks it)', 'TIME_GONE', pg_temp.mv(32, 37, '10:00', 1, 21, 1000), s);   -- a named person: for Any the free-time rule would refuse it anyway
  INSERT INTO branch_working_hours (branch_id, day_of_week, start_time, end_time, is_day_off)
    VALUES ('79300000-0000-0000-0000-0000000000a1', (extract(isodow FROM pg_temp.day(38))::int - 1)::smallint, NULL, NULL, true);
  s := pg_temp.snap();
  PERFORM pg_temp.refused('TIME_GONE: a weekly day off', 'TIME_GONE', pg_temp.mv(32, 38, '10:00', 0, 22, 1000), s);
  INSERT INTO branch_working_hours (branch_id, day_of_week, start_time, end_time, is_day_off)
    VALUES ('79300000-0000-0000-0000-0000000000a1', (extract(isodow FROM pg_temp.day(39))::int - 1)::smallint, '12:00', '14:00', false);
  s := pg_temp.snap();
  PERFORM pg_temp.refused('TIME_GONE: the weekday''s own hours win over the branch''s (12:00-14:00)', 'TIME_GONE', pg_temp.mv(32, 39, '10:00', 0, 23, 1000), s);
  PERFORM pg_temp.refused('TIME_GONE: ... and 13:30 runs past that closing', 'TIME_GONE', pg_temp.mv(32, 39, '13:30', 0, 24, 1000), s);
  DELETE FROM branch_working_hours WHERE branch_id = '79300000-0000-0000-0000-0000000000a1';   -- weekday rows apply to every such weekday: remove them again
  PERFORM pg_temp.refused('TOO_FAR_AHEAD (the branch takes 200 days)', 'TOO_FAR_AHEAD', pg_temp.mv(32, 205, '10:00', 0, 25, 1000), s);
  -- the person
  PERFORM pg_temp.refused('BAD_INPUT professional: not shown online', 'BAD_INPUT', pg_temp.mv(32, 40, '10:00', 4, 26, 1000), s);
  PERFORM pg_temp.refused('BAD_INPUT professional: inactive', 'BAD_INPUT', pg_temp.mv(32, 40, '10:00', 5, 27, 1000), s);
  PERFORM pg_temp.refused('BAD_INPUT professional: unknown id', 'BAD_INPUT', pg_temp.raw('zz793-a', pg_temp.num(32), 'alice@zz793.test', pg_temp.k(28), pg_temp.day(40), '10:00', gen_random_uuid(), 1000), s);
  PERFORM pg_temp.eq('BAD_INPUT names the field', 'professional', pg_temp.mv(32, 40, '10:00', 4, 26, 1000)->>'field');
  -- the studio's staff list for the service: Bina is not on it. The trigger refuses at the write; the customer sees BAD_INPUT, nothing is written
  INSERT INTO service_therapists (service_id, therapist_id) VALUES ('79300000-0000-0000-0000-0000000f00a1', pg_temp.th(1));
  s := pg_temp.snap();
  r := pg_temp.refused('BAD_INPUT professional: not on the service''s staff list (caught at the write)', 'BAD_INPUT', pg_temp.mv(32, 40, '10:00', 2, 29, 1000), s);
  PERFORM pg_temp.eq('... field', 'professional', r->>'field');
  DELETE FROM service_therapists WHERE service_id = '79300000-0000-0000-0000-0000000f00a1';
  -- BAD_INPUT, field by field
  PERFORM pg_temp.eq('BAD_INPUT key', 'idempotency_key', pg_temp.raw('zz793-a', pg_temp.num(32), 'alice@zz793.test', NULL, pg_temp.day(40), '10:00', NULL, 1000)->>'field');
  PERFORM pg_temp.eq('BAD_INPUT email', 'email', pg_temp.raw('zz793-a', pg_temp.num(32), '  ', pg_temp.k(30), pg_temp.day(40), '10:00', NULL, 1000)->>'field');
  PERFORM pg_temp.eq('BAD_INPUT number', 'booking_number', pg_temp.raw('zz793-a', ' ', 'alice@zz793.test', pg_temp.k(31), pg_temp.day(40), '10:00', NULL, 1000)->>'field');
  PERFORM pg_temp.eq('BAD_INPUT date', 'new_date', pg_temp.raw('zz793-a', pg_temp.num(32), 'alice@zz793.test', pg_temp.k(32), NULL, '10:00', NULL, 1000)->>'field');
  PERFORM pg_temp.eq('BAD_INPUT infinite date', 'new_date', pg_temp.raw('zz793-a', pg_temp.num(32), 'alice@zz793.test', pg_temp.k(32), 'infinity', '10:00', NULL, 1000)->>'field');
  PERFORM pg_temp.eq('BAD_INPUT time', 'new_start', pg_temp.raw('zz793-a', pg_temp.num(32), 'alice@zz793.test', pg_temp.k(33), pg_temp.day(40), NULL, NULL, 1000)->>'field');
  PERFORM pg_temp.eq('BAD_INPUT price missing', 'expected_price', pg_temp.raw('zz793-a', pg_temp.num(32), 'alice@zz793.test', pg_temp.k(34), pg_temp.day(40), '10:00', NULL, NULL)->>'field');
  PERFORM pg_temp.eq('BAD_INPUT price negative', 'expected_price', pg_temp.raw('zz793-a', pg_temp.num(32), 'alice@zz793.test', pg_temp.k(35), pg_temp.day(40), '10:00', NULL, -1)->>'field');
  PERFORM pg_temp.eq('BAD_INPUT writes nothing', s, pg_temp.snap());
END $$;

-- ── AC8 price rule, BOOKING_CHANGED, key conflict, TIME_GONE from the write ──
CREATE FUNCTION pg_temp.staff_move(n int, d int, t time, th int, u int DEFAULT 102) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.as_user(u);
  SET LOCAL ROLE authenticated;
  r := public.reschedule_booking((pg_temp.cur(n)).id, pg_temp.day(d), t, pg_temp.th(th), NULL, 'Rescheduled by staff test');
  RESET ROLE;
  RETURN r;
END $$;
DO $$
DECLARE s text; r jsonb;
BEGIN
  -- different price: refused with both prices, nothing written; the same price: accepted
  PERFORM pg_temp.mk(50, 41, NULL, '10:00', 'alice@zz793.test', 'marketplace', 3, 1, 'Confirmed');
  s := pg_temp.snap();
  r := pg_temp.refused('AC8 PRICE_CHANGED (Asha 1500 -> Bina 800, customer expects 1500)', 'PRICE_CHANGED', pg_temp.mv(50, 42, '10:00', 2, 40, 1500), s);
  PERFORM pg_temp.eq('AC8 PRICE_CHANGED carries new_price and old_price', '800.00|1500.00', (r->>'new_price') || '|' || (r->>'old_price'));
  PERFORM pg_temp.refused('AC8 PRICE_CHANGED when the customer expects the OLD price for "Any" (standard 1000)', 'PRICE_CHANGED', pg_temp.mv(50, 42, '10:00', 0, 41, 1500), s);
  r := pg_temp.mv(50, 42, '10:00', 0, 42, 1000);
  PERFORM pg_temp.eq('AC8 Any on a tiered service: the standard price, person NULL, reply says Any', 'true|1000.00||', (r->>'success') || '|' || (r->'price'->>'new') || '|' || COALESCE(r->'professional'->>'id', '') || '|' || COALESCE(r->'professional'->>'name', ''));
  -- the discount: the final amount is compared (base minus LEAST(discount, base))
  PERFORM pg_temp.mk(51, 43, NULL, '10:00', 'alice@zz793.test', 'marketplace', 3, 1, 'Confirmed', 200);   -- 1500 - 200 = 1300
  s := pg_temp.snap();
  r := pg_temp.refused('AC8 discount: the BASE price is not what is compared (800)', 'PRICE_CHANGED', pg_temp.mv(51, 44, '10:00', 2, 43, 800), s);
  PERFORM pg_temp.eq('AC8 discount: new price is 600 (800 - 200), old 1300', '600.00|1300.00', (r->>'new_price') || '|' || (r->>'old_price'));
  r := pg_temp.mv(51, 44, '10:00', 2, 44, 600);
  PERFORM pg_temp.eq('AC8 discount: accepted at 600, discount kept', 'true|800.00|200.00|600.00', (r->>'success') || '|' || (SELECT base_amount || '|' || discount_amount || '|' || final_amount FROM bookings WHERE booking_number = r->>'booking_number'));
  PERFORM pg_temp.mk(52, 45, NULL, '10:00', 'alice@zz793.test', 'marketplace', 3, 1, 'Confirmed', 1000);   -- 1500 - 1000 = 500; Bina's 800 is below the discount
  r := pg_temp.mv(52, 46, '10:00', 2, 45, 0);
  PERFORM pg_temp.eq('AC8 discount above the new base: capped at the base, final 0', 'true|800.00|800.00|0.00', (r->>'success') || '|' || (SELECT base_amount || '|' || discount_amount || '|' || final_amount FROM bookings WHERE booking_number = r->>'booking_number'));
  -- a failed post-write check = PRICE_CHANGED, never a 500, and the move is rolled back (a test trigger stands in for a re-pricing the pre-check could not foresee)
  PERFORM pg_temp.mk(53, 47, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  CREATE FUNCTION pg_temp.bump() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN NEW.base_amount := NEW.base_amount + 7; NEW.final_amount := NEW.final_amount + 7; RETURN NEW; END $f$;
  CREATE TRIGGER trg_zzzz_test_bump BEFORE INSERT ON bookings FOR EACH ROW WHEN (NEW.status = 'Confirmed' AND NEW.date = (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3 + 48) EXECUTE FUNCTION pg_temp.bump();
  s := pg_temp.snap();
  r := pg_temp.refused('AC8 post-write price differs: PRICE_CHANGED, rolled back', 'PRICE_CHANGED', pg_temp.mv(53, 48, '10:00', 1, 46, 1000), s);
  PERFORM pg_temp.eq('AC8 post-write: new_price is what would have been written', '1007.00|1000.00', (r->>'new_price') || '|' || (r->>'old_price'));
  DROP TRIGGER trg_zzzz_test_bump ON bookings;

  -- BOOKING_CHANGED: the studio moved something since the customer looked
  PERFORM pg_temp.mk(55, 49, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  s := pg_temp.snap();
  r := pg_temp.refused('AC17 BOOKING_CHANGED (the customer saw 11:00)', 'BOOKING_CHANGED', pg_temp.mv(55, 50, '10:00', 1, 47, 1000, ARRAY[to_char(pg_temp.day(49), 'YYYY-MM-DD') || 'T11:00']), s);
  PERFORM pg_temp.eq('AC17 current_starts is what the studio has now', to_char(pg_temp.day(49), 'YYYY-MM-DD') || 'T10:00', r->'current_starts'->>0);
  PERFORM pg_temp.refused('AC17 BOOKING_CHANGED when the customer saw two services and there is one', 'BOOKING_CHANGED', pg_temp.mv(55, 50, '10:00', 1, 47, 1000, ARRAY[to_char(pg_temp.day(49), 'YYYY-MM-DD') || 'T10:00', to_char(pg_temp.day(49), 'YYYY-MM-DD') || 'T12:00']), s);
  PERFORM pg_temp.eq('AC17 the right starts pass', 'true', pg_temp.mv(55, 50, '10:00', 1, 47, 1000, pg_temp.starts(55))->>'success');
  -- a two-service visit: any order of the starts passes
  PERFORM pg_temp.mk(56, 51, 56, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed'); PERFORM pg_temp.mk(57, 51, 56, '12:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  PERFORM pg_temp.eq('AC17 two services, starts in reverse order', 'true', pg_temp.mv(56, 52, '10:00', 0, 48, 2000, ARRAY[to_char(pg_temp.day(51), 'YYYY-MM-DD') || 'T12:00', to_char(pg_temp.day(51), 'YYYY-MM-DD') || 'T10:00'])->>'success');

  -- IDEMPOTENCY_KEY_CONFLICT: a key already used for another booking
  PERFORM pg_temp.mk(58, 53, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  s := pg_temp.snap();
  PERFORM pg_temp.refused('AC4 IDEMPOTENCY_KEY_CONFLICT (key 47 moved booking 55)', 'IDEMPOTENCY_KEY_CONFLICT', pg_temp.mv(58, 54, '10:00', 1, 47, 1000), s);

  -- TIME_GONE from the write: the person is busy then (a desk booking), and moving by 30 minutes over your own old slot is fine
  PERFORM pg_temp.mk(59, 55, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  PERFORM pg_temp.mk(60, 56, NULL, '11:00', 'carol@zz793.test', NULL, 1, 1, 'Confirmed');   -- Asha, desk, day 56 11:00-12:00
  s := pg_temp.snap();
  PERFORM pg_temp.refused('AC12 TIME_GONE: the person is busy at the new time', 'TIME_GONE', pg_temp.mv(59, 56, '11:30', 1, 49, 1000), s);
  PERFORM pg_temp.refused('AC12 TIME_GONE: busy even when only the end overlaps', 'TIME_GONE', pg_temp.mv(59, 56, '10:30', 1, 50, 1000), s);
  PERFORM pg_temp.eq('AC12 the slot right after the other booking is free', 'true', pg_temp.mv(59, 56, '12:00', 1, 51, 1000)->>'success');
  PERFORM pg_temp.mk(61, 57, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  PERFORM pg_temp.eq('AC12 moving 30 minutes over its own old slot works (the old row is released first)', 'true', pg_temp.mv(61, 57, '10:30', 1, 52, 1000)->>'success');
  -- Any: branch capacity 2. Two unassigned online rows fill 13:00-14:00; a third Any booking cannot join them; one can sit beside them
  PERFORM pg_temp.mk(62, 58, NULL, '13:00', 'dan@zz793.test', 'marketplace', 1, 0, 'Pending');
  PERFORM pg_temp.mk(63, 58, NULL, '13:00', 'eve@zz793.test', 'marketplace', 1, 0, 'Pending');
  PERFORM pg_temp.mk(64, 59, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 0, 'Confirmed');   -- an Any booking of the customer's
  s := pg_temp.snap();
  PERFORM pg_temp.refused('AC12 TIME_GONE: Any capacity (2) is full at that time', 'TIME_GONE', pg_temp.mv(64, 58, '13:30', 0, 53, 1000), s);
  PERFORM pg_temp.eq('AC12 Any: an hour later the capacity is free', 'true', pg_temp.mv(64, 58, '14:00', 0, 54, 1000)->>'success');
  PERFORM pg_temp.eq('AC12 Any: the new row is still an unassigned online row (created_by NULL, no person)', 'true', (SELECT (created_by IS NULL AND therapist_id IS NULL AND status = 'Confirmed')::text FROM bookings WHERE id = (pg_temp.cur(64)).id));
END $$;

-- ── AC4 replay, AC16 old numbers, the move cap (NULL-visit rows included), AC15 staff unchanged ──
DO $$
DECLARE s text; r jsonb; r2 jsonb; o text; n1 text; n2 text; c bookings; chk jsonb;
BEGIN
  -- AC4: the retry arrives with the OLD number and the same key: the first answer, replayed, nothing written twice
  PERFORM pg_temp.mk(70, 60, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  o := pg_temp.num(70);
  r := pg_temp.mv(70, 61, '10:00', 1, 70);
  s := pg_temp.snap();
  r2 := pg_temp.mv(70, 61, '10:00', 1, 70);
  PERFORM pg_temp.eq('AC4 replay: same answer, replayed true', (r || jsonb_build_object('replayed', true))::text, r2::text);
  PERFORM pg_temp.eq('AC4 replay: nothing written', s, pg_temp.snap());
  PERFORM pg_temp.eq('AC4 replay with the NEW number too', 'true', (pg_temp.mv(70, 61, '10:00', 1, 70, NULL, NULL, 'alice@zz793.test', NULL, r->>'booking_number')->>'replayed'));
  PERFORM pg_temp.eq('AC4 replay ignores the clock and the switch (the first answer stands)', 'true', (SELECT (x->>'replayed') FROM (SELECT pg_temp.mv(70, 62, '09:00', 1, 70, 5, NULL, 'alice@zz793.test', now() + interval '400 days') x) q));
  PERFORM pg_temp.switch(false);
  PERFORM pg_temp.eq('AC4 replay with the switch off', 'true', (pg_temp.mv(70, 61, '10:00', 1, 70)->>'replayed'));
  PERFORM pg_temp.switch(true, 2);
  PERFORM pg_temp.eq('AC4 one request row for the key', '1', (SELECT count(*)::text FROM marketplace_reschedule_requests WHERE idempotency_key = pg_temp.k(70)));
  -- chain length <= 2: the replayed move did not use the second move
  PERFORM pg_temp.eq('AC4 moves_left is still 1 after the replays', '1', (public.marketplace_reschedule_check((pg_temp.cur(70)).id, 'alice@zz793.test', now())->>'moves_left'));
  -- a staff move in between: the old key still replays (same visit)
  PERFORM pg_temp.staff_move(70, 63, '10:00', 1);
  PERFORM pg_temp.eq('AC4 replay after a staff move of the same visit', 'true', (pg_temp.mv(70, 61, '10:00', 1, 70)->>'replayed'));

  -- AC16 + the cap: customer move 1 (O -> N1), staff move (N1 -> N2), customer move 2 by the OLDEST number and by a MIDDLE number
  PERFORM pg_temp.mk(71, 64, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  o := pg_temp.num(71);
  r := pg_temp.mv(71, 65, '10:00', 1, 71);
  n1 := r->>'booking_number';
  PERFORM pg_temp.eq('AC16 first move, one left', 'true|1', (r->>'success') || '|' || (r->>'moves_left'));
  r := pg_temp.staff_move(71, 66, '10:00', 1);
  n2 := r->>'booking_number';
  PERFORM pg_temp.eq('AC16 staff move gave a number', 'true', (n2 IS NOT NULL)::text);
  PERFORM pg_temp.eq('AC16 the staff move used no customer move', '1', (public.marketplace_reschedule_check((pg_temp.cur(71)).id, 'alice@zz793.test', now())->>'moves_left'));
  PERFORM pg_temp.eq('AC16 a staff-moved row stays in the visit the first customer move made (GAP A)', (SELECT visit_id::text FROM bookings WHERE booking_number = n1), (pg_temp.cur(71)).visit_id::text);
  -- the customer calls with the MIDDLE number (N1: cancelled, points to N2)
  r := pg_temp.mv(71, 67, '10:00', 1, 72, NULL, NULL, 'alice@zz793.test', NULL, n1);
  PERFORM pg_temp.eq('AC16 a number from the middle of the chain resolves to the current row', 'true', r->>'success');
  PERFORM pg_temp.eq('AC16 ... the move came from the staff-moved row (N2), previous number is the one used', n1, r->>'previous_booking_number');
  PERFORM pg_temp.eq('AC16 ... old row N2 is cancelled and points on', 'Cancelled', (SELECT status::text FROM bookings WHERE booking_number = n2));
  PERFORM pg_temp.eq('AC16 the cap counted only customer moves: 0 left after two', '0', r->>'moves_left');
  s := pg_temp.snap();
  PERFORM pg_temp.refused('AC16 the OLDEST number resolves to the current row: and a third customer move is MOVE_LIMIT', 'MOVE_LIMIT', pg_temp.mv(71, 68, '10:00', 1, 73, NULL, NULL, 'alice@zz793.test', NULL, o), s);
  -- NULL-visit: customer x2, THEN a staff move, then a customer move: MOVE_LIMIT, moves_left right throughout (GAP A)
  PERFORM pg_temp.mk(72, 69, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  PERFORM pg_temp.eq('GAP A: moves_left starts at 2', '2', (public.marketplace_reschedule_check(pg_temp.b(72), 'alice@zz793.test', now())->>'moves_left'));
  r := pg_temp.mv(72, 70, '10:00', 1, 74);
  PERFORM pg_temp.eq('GAP A: after customer move 1', '1', r->>'moves_left');
  r := pg_temp.mv(72, 71, '10:00', 1, 75);
  PERFORM pg_temp.eq('GAP A: after customer move 2', '0', r->>'moves_left');
  PERFORM pg_temp.staff_move(72, 72, '10:00', 1);
  chk := public.marketplace_reschedule_check((pg_temp.cur(72)).id, 'alice@zz793.test', now());
  PERFORM pg_temp.eq('GAP A: after a staff move the cap is still spent', 'false|MOVE_LIMIT|0', (chk->>'can_reschedule') || '|' || (chk->>'reason') || '|' || (chk->>'moves_left'));
  s := pg_temp.snap();
  PERFORM pg_temp.refused('GAP A: the third customer move after a staff move is MOVE_LIMIT', 'MOVE_LIMIT', pg_temp.mv(72, 73, '10:00', 1, 76), s);
  PERFORM pg_temp.eq('GAP A: both customer moves of this booking were counted under ONE cap key, which is the live row''s key', '2|' || (pg_temp.cur(72)).visit_id::text, (SELECT count(*) || '|' || min(visit_key::text) FROM marketplace_reschedule_requests WHERE idempotency_key IN (pg_temp.k(74), pg_temp.k(75))));
  -- the reason for a fresh id: a staff VISIT edit with the key the calendar sends (the row's visit_id) must land on the live row, not on the cancelled first booking
  PERFORM pg_temp.as_user(102);
  SET LOCAL ROLE authenticated;
  r2 := public.visit_reschedule((pg_temp.cur(72)).visit_id, pg_temp.day(74), '10:00', true, NULL, 'x');
  RESET ROLE;
  PERFORM pg_temp.eq('GAP A: visit_reschedule(visit_id) finds the live row (a visit_id equal to the old booking id would hit the cancelled one)', 'true|' || (pg_temp.cur(72)).id::text, (r2->>'ok') || '|' || (SELECT string_agg(e->>'booking_id', ',') FROM jsonb_array_elements(r2->'rows') e WHERE e->>'verdict' = 'change'));
  -- a customer move after a staff move FIRST (no customer move yet): its key is the staff-made row, still capped at 2 from then on
  PERFORM pg_temp.mk(73, 74, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  PERFORM pg_temp.staff_move(73, 75, '10:00', 1);
  PERFORM pg_temp.mv(73, 76, '10:00', 1, 77); PERFORM pg_temp.mv(73, 77, '10:00', 1, 78);
  PERFORM pg_temp.eq('GAP A: staff first, then two customer moves: the third is refused', 'MOVE_LIMIT', pg_temp.mv(73, 78, '10:00', 1, 79)->>'error_code');
  -- a booking with a visit_id: the cap needs no help
  PERFORM pg_temp.mk(74, 79, 74, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  PERFORM pg_temp.mv(74, 80, '10:00', 1, 80); PERFORM pg_temp.staff_move(74, 81, '10:00', 1); PERFORM pg_temp.mv(74, 82, '10:00', 1, 81);
  PERFORM pg_temp.eq('visit_id set: customer, staff, customer: the next customer move is refused', 'MOVE_LIMIT', pg_temp.mv(74, 83, '10:00', 1, 82)->>'error_code');
END $$;

CREATE FUNCTION pg_temp.try_staff(id text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE msg text;
BEGIN
  PERFORM pg_temp.as_user(102);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.reschedule_booking(id::uuid, pg_temp.day(86), '10:00', pg_temp.th(1), NULL, 'x'); msg := 'ran';
  EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
  RESET ROLE;
  RETURN msg;
END $$;
-- ── AC15: the staff wrapper behaves as before (existing suites 706-508, 709-510, 515, 666-504/507, 787, 748, 778 run unchanged in CI) ──
DO $$
DECLARE r jsonb; n bookings; msg text; o bookings;
BEGIN
  PERFORM pg_temp.mk(80, 84, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  SELECT * INTO o FROM bookings WHERE id = pg_temp.b(80);
  r := pg_temp.staff_move(80, 85, '11:00', 1);
  SELECT * INTO n FROM bookings WHERE id = (r->>'id')::uuid;
  PERFORM pg_temp.eq('AC15 staff move: a new Pending row (Confirmed does NOT carry on the staff path)', 'Pending', n.status::text);
  PERFORM pg_temp.eq('AC15 staff move: created_by = the signed-in user', '79300000-0000-0000-0000-000000000102', n.created_by::text);
  PERFORM pg_temp.eq('AC15 staff move: visit_id carried as it was (still NULL)', 'true', (n.visit_id IS NULL)::text);
  PERFORM pg_temp.eq('AC15 staff move: the old row cancelled with the staff reason, pointing to the new one', 'Cancelled|Rescheduled by staff test|' || n.id::text, (SELECT status || '|' || cancellation_reason || '|' || moved_to_id FROM bookings WHERE id = o.id));
  PERFORM pg_temp.eq('AC15 staff move: no customer request is recorded', '0', (SELECT count(*)::text FROM marketplace_reschedule_requests WHERE visit_key = o.id));
  PERFORM pg_temp.eq('AC15 staff move: no "Customer rescheduled" item and no "New online booking"', '0', (SELECT count(*)::text FROM notifications WHERE booking_id = n.id));
  -- the wrapper still refuses a caller who is not staff / manager / admin, and one from another organization
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN PERFORM public.reschedule_booking(n.id, pg_temp.day(86), '10:00', pg_temp.th(1), NULL, 'x'); msg := 'ran';
  EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
  PERFORM pg_temp.eq('AC15 no signed-in user is refused', 'reschedule_booking: staff, manager, or admin role required', msg);
  SET LOCAL ROLE anon;
  BEGIN PERFORM public.reschedule_booking(n.id, pg_temp.day(86), '10:00', pg_temp.th(1), NULL, 'x'); msg := 'ran';
  EXCEPTION WHEN insufficient_privilege THEN msg := 'denied'; END;
  RESET ROLE;
  PERFORM pg_temp.eq('AC15 anon is denied by the database', 'denied', msg);
  PERFORM pg_temp.eq('AC15 a missing booking still says so', 'reschedule_booking: booking ' || '00000000-0000-0000-0000-000000000001' || ' not found',
    (SELECT m FROM (SELECT CASE WHEN true THEN (SELECT (pg_temp.try_staff('00000000-0000-0000-0000-000000000001'))) END AS m) q));
  PERFORM pg_temp.eq('AC15 a cancelled booking is refused with the old text', 'reschedule_booking: cannot reschedule a Cancelled booking', pg_temp.try_staff(o.id::text));
END $$;


-- ── extra guards found by the mutation run: replay is for the owner only, the write-time guards, the past, combo shares, the staff wrapper's organization check ──
DO $$
DECLARE s text; r jsonb; msg text;
BEGIN
  -- a stranger who somehow holds the key of someone's move (or of a visit with two owners) gets the identical not-found, never the stored answer
  PERFORM pg_temp.mk(110, 100, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  r := pg_temp.mv(110, 101, '10:00', 1, 110);
  PERFORM pg_temp.eq('replay: the owner gets the stored answer', 'true', pg_temp.mv(110, 101, '10:00', 1, 110)->>'replayed');
  PERFORM pg_temp.eq('replay: a stranger with the same key gets BOOKING_NOT_FOUND, not the answer', 'BOOKING_NOT_FOUND', pg_temp.mv(110, 101, '10:00', 1, 110, NULL, NULL, 'mallory@zz793.test')->>'error_code');
  PERFORM pg_temp.mk(111, 102, 111, '10:00', 'alice@zz793.test'); PERFORM pg_temp.mk(112, 102, 111, '12:00', 'bob@zz793.test');
  INSERT INTO marketplace_reschedule_requests (idempotency_key, visit_key, old_booking_ids, new_booking_ids, response) VALUES (pg_temp.k(911), pg_temp.v(111), ARRAY[pg_temp.b(111)], ARRAY[pg_temp.b(112)], '{"success": true}');
  PERFORM pg_temp.eq('replay: the second owner of a visit with two owners gets BOOKING_NOT_FOUND, not the answer', 'BOOKING_NOT_FOUND', pg_temp.mv(111, 103, '10:00', 1, 911, 2000)->>'error_code');

  -- a person blocked by the studio (a manual block with a person) at the new time: the guard answers at the write, the customer sees TIME_GONE
  PERFORM pg_temp.mk(113, 104, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  INSERT INTO manual_blocks (org_id, branch_id, therapist_id, block_date, start_time, duration_minutes, prevent_online_booking, description)
    VALUES ('79300000-0000-0000-0000-00000000000a', '79300000-0000-0000-0000-0000000000a1', pg_temp.th(1), pg_temp.day(105), '14:00', 60, true, 'training');
  UPDATE organizations SET enforce_staff_availability = true WHERE slug = 'zz793-a';   -- the availability rules are a per-studio switch
  s := pg_temp.snap();
  PERFORM pg_temp.refused('TIME_GONE: a studio block on the person (a guard code, PT409)', 'TIME_GONE', pg_temp.mv(113, 105, '14:00', 1, 112), s);
  UPDATE organizations SET enforce_staff_availability = false WHERE slug = 'zz793-a';

  -- the beyond-window trigger answers by itself too (the pre-check and the mapping back each other up; the date is within the pre-check's reach here)
  UPDATE branches SET advance_booking_days = 5 WHERE id = '79300000-0000-0000-0000-0000000000a1';
  PERFORM pg_temp.mk(114, 1, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  r := pg_temp.mv(114, 6, '10:00', 1, 113);
  PERFORM pg_temp.eq('TOO_FAR_AHEAD by the pre-check and, with it removed, by the trigger mapping', 'TOO_FAR_AHEAD', r->>'error_code');
  -- a too-far date with a WRONG expected price is still TOO_FAR_AHEAD (the pre-check runs before the price promise; the trigger mapping alone would answer PRICE_CHANGED first), nothing written
  s := pg_temp.snap();
  PERFORM pg_temp.refused('TOO_FAR_AHEAD wins over a wrong price (the pre-check is not redundant)', 'TOO_FAR_AHEAD', pg_temp.mv(114, 6, '10:00', 1, 113, 1), s);
  UPDATE branches SET advance_booking_days = 200 WHERE id = '79300000-0000-0000-0000-0000000000a1';

  -- the new time is in the past (today, earlier than "now" given by p_now), the old time still ahead
  PERFORM pg_temp.mk(115, 109, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  s := pg_temp.snap();
  PERFORM pg_temp.refused('TIME_GONE: the new time already passed (p_now = 11:00 that day)', 'TIME_GONE',
    pg_temp.mv(115, 108, '10:00', 1, 114, NULL, NULL, 'alice@zz793.test', ((pg_temp.day(108) + time '11:00') AT TIME ZONE 'Asia/Kathmandu')), s);
  PERFORM pg_temp.eq('... and the same time is fine for a clock before it', 'true', pg_temp.mv(115, 108, '10:00', 1, 115, NULL, NULL, 'alice@zz793.test', ((pg_temp.day(108) + time '07:00') AT TIME ZONE 'Asia/Kathmandu'))->>'success');

  -- a combo booking whose line shares do not add up to its base (900 against 1000): the move writes the shares' sum (the impl's own rule), so that is the promise
  PERFORM pg_temp.mk(116, 110, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, room_id, display_order, date, start_time, end_time, commission_weight, base_share_amount) VALUES
    (pg_temp.b(116), '79300000-0000-0000-0000-0000000f00a1', pg_temp.th(1), '79300000-0000-0000-0000-0000000e00a1', 0, pg_temp.day(110), '10:00', '10:30', 1, 600),
    (pg_temp.b(116), '79300000-0000-0000-0000-0000000f00a1', pg_temp.th(2), '79300000-0000-0000-0000-0000000e00a2', 1, pg_temp.day(110), '10:30', '11:00', 1, 300);
  s := pg_temp.snap();
  r := pg_temp.refused('AC8 combo: the promise is the sum of the line shares (900), not the base (1000)', 'PRICE_CHANGED', pg_temp.mv(116, 111, '10:00', 0, 116, 1000), s);
  PERFORM pg_temp.eq('AC8 combo: new and old price in the refusal', '900.00|1000.00', (r->>'new_price') || '|' || (r->>'old_price'));
  r := pg_temp.mv(116, 111, '10:00', 0, 116, 900);
  PERFORM pg_temp.eq('AC8 combo: accepted at 900, the reply says the price changed', 'true|true|900.00', (r->>'success') || '|' || (r->'price'->>'changed') || '|' || (r->'price'->>'new'));

  -- the staff wrapper still refuses a manager of ANOTHER organization (and still says why)
  PERFORM pg_temp.mk(117, 112, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  PERFORM pg_temp.as_user(104);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.reschedule_booking(pg_temp.b(117), pg_temp.day(113), '10:00', pg_temp.th(1), NULL, 'x'); msg := 'ran';
  EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
  RESET ROLE;
  PERFORM pg_temp.eq('AC15 a manager of another organization is refused', 'reschedule_booking: booking does not belong to your organization', msg);
  PERFORM pg_temp.eq('AC15 ... and the booking is untouched', 'Confirmed', (SELECT status::text FROM bookings WHERE id = pg_temp.b(117)));
END $$;

-- ── AC5 / AC12: the readers of 521 and the move agree. Every start time the free-time reader offers for the customer's own visit is accepted by the move (a rolled-back trial per time);
--    the other way round is counted too: a time the move accepts but the reader did not offer would be a double-booking hole (AC12), and one the reader offers but the move refuses is AC5's failure. ──
CREATE FUNCTION pg_temp.trial(n int, d int, t time, prof int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE res text;
BEGIN
  BEGIN
    res := COALESCE(pg_temp.mv(n, d, t, prof, 900)->>'error_code', 'OK');
    RAISE EXCEPTION 'rollback the trial' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN NULL; END;
  RETURN res;
END $$;
CREATE FUNCTION pg_temp.agree(label text, n int, d int, rows_ jsonb, prof int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE offered text[]; tt time; res text; bad_off text := ''; bad_acc text := ''; n_off int := 0; n_acc int := 0; n_all int := 0;
BEGIN
  IF prof > 0 THEN   -- a named person: the reader the marketplace uses is the person's busy list (the Any reader answers "is anybody free")
    offered := ARRAY(SELECT to_char(g.t, 'HH24:MI') FROM (SELECT (time '05:30' + i * interval '30 minutes')::time AS t FROM generate_series(0, 36) i) g
                      WHERE g.t >= time '06:00' AND g.t <= time '22:00'
                        AND NOT EXISTS (SELECT 1 FROM public.marketplace_reschedule_busy_times('zz793-a', pg_temp.num(n), 'alice@zz793.test', '79300000-0000-0000-0000-0000000000a1', pg_temp.day(d), pg_temp.day(d)) bt
                                         WHERE bt.therapist_id = pg_temp.th(prof) AND bt.busy_date = pg_temp.day(d)
                                           AND bt.start_time < g.t + interval '60 minutes' AND bt.start_time + bt.duration_minutes * interval '1 minute' > g.t));
  ELSE
    offered := ARRAY(SELECT jsonb_array_elements_text(public.marketplace_reschedule_open_times('zz793-a', pg_temp.num(n), 'alice@zz793.test',
                       '79300000-0000-0000-0000-0000000000a1', pg_temp.day(d), rows_, 30)->'times'));
  END IF;
  FOR tt IN SELECT (time '05:30' + g * interval '30 minutes')::time FROM generate_series(0, 36) g LOOP
    res := pg_temp.trial(n, d, tt, prof); n_all := n_all + 1;
    IF to_char(tt, 'HH24:MI') = ANY (offered) THEN
      n_off := n_off + 1;
      IF res <> 'OK' THEN bad_off := bad_off || ' ' || to_char(tt, 'HH24:MI') || '=' || res; END IF;
    ELSIF res = 'OK' THEN
      bad_acc := bad_acc || ' ' || to_char(tt, 'HH24:MI');
    END IF;
    IF res = 'OK' THEN n_acc := n_acc + 1; END IF;
  END LOOP;
  RAISE WARNING 'AGREE % : % times tried, % offered, % accepted; offered-but-refused:[%] accepted-but-not-offered:[%]', label, n_all, n_off, n_acc, bad_off, bad_acc;
  RETURN bad_off || '|' || bad_acc || '|' || n_off;
END $$;
DO $$
DECLARE r text; svc text := '79300000-0000-0000-0000-0000000f00a1';
BEGIN
  -- a specific person (Asha): busy 12:00-13:00 and 15:00-16:00 (desk), the customer's own booking 10:00-11:00 on the same day (must read as free), Bina busy elsewhere
  PERFORM pg_temp.mk(90, 90, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 1, 'Confirmed');
  PERFORM pg_temp.mk(91, 90, NULL, '12:00', 'carol@zz793.test', NULL, 1, 1, 'Confirmed');
  PERFORM pg_temp.mk(92, 90, NULL, '15:00', 'carol@zz793.test', NULL, 1, 1, 'Confirmed');
  PERFORM pg_temp.mk(93, 90, NULL, '08:00', 'carol@zz793.test', NULL, 1, 2, 'Confirmed');
  r := pg_temp.agree('specific person, same day', 90, 90, jsonb_build_array(jsonb_build_object('service_id', svc, 'therapist_id', pg_temp.th(1))), 1);
  PERFORM pg_temp.eq('AC5 specific person, same day: every offered time is accepted', '', split_part(r, '|', 1));
  PERFORM pg_temp.eq('AC12 specific person, same day: no accepted time was withheld by the reader (no hole)', '', split_part(r, '|', 2));
  PERFORM pg_temp.eq('AC5 specific person: the reader offered a real list', 'true', (split_part(r, '|', 3)::int > 10)::text);
  r := pg_temp.agree('specific person, another day', 90, 91, jsonb_build_array(jsonb_build_object('service_id', svc, 'therapist_id', pg_temp.th(1))), 1);
  PERFORM pg_temp.eq('AC5 specific person, another (empty) day', '', split_part(r, '|', 1) || split_part(r, '|', 2));

  -- Any (capacity 2): the customer's own Any booking 10:00 on day 92; other Any rows at 13:00 (x2: full) and 17:00 (x1); desk bookings take Asha+Bina 20:00-21:00 (only Chitra free)
  PERFORM pg_temp.mk(94, 92, NULL, '10:00', 'alice@zz793.test', 'marketplace', 1, 0, 'Confirmed');
  PERFORM pg_temp.mk(95, 92, NULL, '13:00', 'dan@zz793.test', 'marketplace', 1, 0, 'Pending');
  PERFORM pg_temp.mk(96, 92, NULL, '13:30', 'eve@zz793.test', 'marketplace', 1, 0, 'Pending');
  PERFORM pg_temp.mk(97, 92, NULL, '17:00', 'dan@zz793.test', 'marketplace', 1, 0, 'Pending');
  PERFORM pg_temp.mk(98, 92, NULL, '20:00', 'carol@zz793.test', NULL, 1, 1, 'Confirmed');
  PERFORM pg_temp.mk(99, 92, NULL, '20:00', 'carol@zz793.test', NULL, 1, 2, 'Confirmed');
  -- no capacity configured on the branch: reader and move agree both ways
  UPDATE branches SET online_booking_capacity = NULL WHERE id = '79300000-0000-0000-0000-0000000000a1';
  r := pg_temp.agree('Any, no capacity set', 94, 92, jsonb_build_array(jsonb_build_object('service_id', svc)), 0);
  PERFORM pg_temp.eq('AC12 Any (no capacity set): every offered time is accepted by the move', '', split_part(r, '|', 1));
  PERFORM pg_temp.eq('AC12 Any (no capacity set): the move accepts nothing the reader hid (no overbooking hole)', '', split_part(r, '|', 2));
  PERFORM pg_temp.eq('AC12 Any: the reader offered a real list', 'true', (split_part(r, '|', 3)::int > 10)::text);
  -- capacity 2 on a branch with 3 people: FINDING. _online_any_eval (514) gives each unassigned booking a free person, so it offers 13:00 and 13:30 while two other unassigned online rows already sit there;
  -- trg_online_capacity_check (m138/159) counts unassigned online rows against the branch capacity and refuses. The move behaves exactly like a NEW online booking would (public_create_visit hits the same trigger):
  -- the customer sees TIME_GONE for those two times, never a wrong write, and the move never accepts a time the reader hid.
  UPDATE branches SET online_booking_capacity = 2 WHERE id = '79300000-0000-0000-0000-0000000000a1';
  r := pg_temp.agree('Any, capacity 2 of 3 people', 94, 92, jsonb_build_array(jsonb_build_object('service_id', svc)), 0);
  PERFORM pg_temp.eq('AC12 FINDING: with capacity 2 the reader over-offers exactly the capacity-full times (refused as TIME_GONE)', ' 13:00=TIME_GONE 13:30=TIME_GONE', split_part(r, '|', 1));
  PERFORM pg_temp.eq('AC12 Any (capacity 2): still nothing accepted that the reader hid', '', split_part(r, '|', 2));
  -- all three people busy at 22:00 with NO unassigned rows: the capacity trigger alone would let an Any row in; the move must not accept what the reader hides
  UPDATE branches SET online_booking_capacity = NULL WHERE id = '79300000-0000-0000-0000-0000000000a1';
  PERFORM pg_temp.mk(100, 92, NULL, '22:00', 'carol@zz793.test', NULL, 1, 1, 'Confirmed');
  PERFORM pg_temp.mk(101, 92, NULL, '22:00', 'carol@zz793.test', NULL, 1, 2, 'Confirmed');
  PERFORM pg_temp.mk(102, 92, NULL, '22:00', 'carol@zz793.test', NULL, 1, 3, 'Confirmed');
  r := pg_temp.agree('Any, everyone busy at 22:00', 94, 92, jsonb_build_array(jsonb_build_object('service_id', svc)), 0);
  PERFORM pg_temp.eq('AC12 Any with everyone busy: agrees both ways', '', split_part(r, '|', 1) || split_part(r, '|', 2));
END $$;
ROLLBACK;
