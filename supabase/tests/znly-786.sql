-- ZNLY-786 (migration 521): free times for a customer's own reschedule. The customer's OWN visit must not count as busy; everyone else's still does.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK. Prints "znly-786: all passed".
-- Needs migrations up to 520. Run: psql "$PGURL" -v ON_ERROR_STOP=1 -f supabase/tests/znly-786.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ786 test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone) VALUES
  ('78600000-0000-0000-0000-00000000000a', 'ZZ786 A', 'ZZ786A', 'zz786-a', '{}', true, false),
  ('78600000-0000-0000-0000-00000000000b', 'ZZ786 B', 'ZZ786B', 'zz786-b', '{}', true, false);
INSERT INTO branches (id, name, org_id, is_active, phone, open_time, close_time) VALUES
  ('78600000-0000-0000-0000-0000000000a1', 'ZZ786 A1', '78600000-0000-0000-0000-00000000000a', true, '015550786', '06:00', '23:00'),
  ('78600000-0000-0000-0000-0000000000b1', 'ZZ786 B1', '78600000-0000-0000-0000-00000000000b', true, NULL, '06:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('78600000-0000-0000-0000-0000000e00a1', '78600000-0000-0000-0000-0000000000a1', 'ZZ786 Room A', 3, true),
  ('78600000-0000-0000-0000-0000000e00b1', '78600000-0000-0000-0000-0000000000b1', 'ZZ786 Room B', 3, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id) VALUES
  ('78600000-0000-0000-0000-0000000f00a1', 'ZZ786 Cut', 60, 1000, '78600000-0000-0000-0000-00000000000a'),
  ('78600000-0000-0000-0000-0000000f00b1', 'ZZ786 Cut B', 60, 1000, '78600000-0000-0000-0000-00000000000b');
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('78600000-0000-0000-0000-000000000001', '78600000-0000-0000-0000-0000000000a1', 'Asha', 'Female', '78600000-0000-0000-0000-00000000000a', true, true, true),
  ('78600000-0000-0000-0000-000000000002', '78600000-0000-0000-0000-0000000000a1', 'Bina', 'Female', '78600000-0000-0000-0000-00000000000a', true, true, true);
INSERT INTO auth.users (id, email) VALUES ('78600000-0000-0000-0000-000000000102', 'zz786-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES
  ('78600000-0000-0000-0000-000000000102', 'zz786-mgr@example.test', 'ZZ Manager', 'manager', '78600000-0000-0000-0000-0000000000a1', '78600000-0000-0000-0000-00000000000a', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('78600000-0000-0000-0000-000000000102', '78600000-0000-0000-0000-0000000000a1');

CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3 + n $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('78600000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.v(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('78600000-0000-0000-0000-0000000a' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.num(n int) RETURNS text LANGUAGE sql AS $$ SELECT booking_number FROM bookings WHERE id = pg_temp.b(n) $$;
CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;
-- booking n on day(d) at t for therapist who (1 Asha, 2 Bina, 0 nobody), visit v(vis); src NULL = a desk booking
CREATE FUNCTION pg_temp.mk(n int, d int, who int, vis int DEFAULT NULL, t time DEFAULT '10:00', email text DEFAULT 'alice@zz786.test', src text DEFAULT 'marketplace') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time,
                        base_amount, discount_amount, created_by, booking_source, visit_id)
  VALUES (pg_temp.b(n), '78600000-0000-0000-0000-0000000000a1', '78600000-0000-0000-0000-0000000e00a1', '78600000-0000-0000-0000-0000000f00a1',
          CASE WHEN who > 0 THEN ('78600000-0000-0000-0000-00000000000' || who)::uuid END, 'ZZ786 guest', email, '98000786' || lpad(n::text, 2, '0'),
          pg_temp.day(d), t, 1000, 0, '78600000-0000-0000-0000-000000000102', src, CASE WHEN vis IS NOT NULL THEN pg_temp.v(vis) END);
END $$;
CREATE FUNCTION pg_temp.force(n int, st text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  ALTER TABLE bookings DISABLE TRIGGER USER;
  UPDATE bookings SET status = st::booking_status WHERE id = pg_temp.b(n);
  ALTER TABLE bookings ENABLE TRIGGER USER;
END $$;
-- the public therapist read for day d, as a sorted text list "who@HH:MM+min/source"
CREATE FUNCTION pg_temp.fmt(tid uuid, st time, dur int, src text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(st, 'HH24:MI') || ' ' || COALESCE(right(tid::text, 1), '-') || '+' || dur || '/' || src $$;
CREATE FUNCTION pg_temp.ther_pub(d int) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(DISTINCT pg_temp.fmt(r.therapist_id, r.start_time, r.duration_minutes, r.source), ' ; '), '')
  FROM public.public_check_therapist_bookings_range('zz786-a', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(d), pg_temp.day(d)) r $$;
-- the open Any times of day d for one service (public read): sorted list
CREATE FUNCTION pg_temp.any_pub(d int, rows_ jsonb DEFAULT '[{"service_id": "78600000-0000-0000-0000-0000000f00a1"}]') RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(x, ' ' ORDER BY x), '') FROM jsonb_array_elements_text(public.public_get_open_any_times('zz786-a', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(d), rows_)->'times') x $$;

-- ── CAUSE (passes on stage as it stands): the customer's own booking is busy in the public reads ──
-- b1 alice / Asha 10:00; b2 bob / Asha 12:00; b3 carol / Bina 10:00 (day 0)
SELECT pg_temp.mk(1, 0, 1, NULL, '10:00', 'alice@zz786.test'), pg_temp.mk(2, 0, 1, NULL, '12:00', 'bob@zz786.test'), pg_temp.mk(3, 0, 2, NULL, '10:00', 'carol@zz786.test');
DO $$
BEGIN
  PERFORM pg_temp.eq('CAUSE therapist read', '10:00 1+60/booking ; 10:00 2+60/booking ; 12:00 1+60/booking', pg_temp.ther_pub(0));
  PERFORM pg_temp.eq('CAUSE any read: nothing at 09:30 10:00 10:30', '', (SELECT COALESCE(string_agg(x, ' '), '') FROM unnest(string_to_array(pg_temp.any_pub(0), ' ')) x WHERE x IN ('09:30', '10:00', '10:30')));
  RAISE WARNING 'CAUSE ok: the customer''s own 10:00 blocks the public reads';
END $$;

-- ── wrappers: who may call what (AC3) ──
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.marketplace_reschedule_busy_times(text,text,text,uuid,date,date)',
    'public.marketplace_reschedule_branch_busy(text,text,text,uuid,date,date,uuid,integer)',
    'public.marketplace_reschedule_open_times(text,text,text,uuid,date,jsonb,integer)',
    'public._marketplace_visit_key(text,text,text)',
    'public._public_visit_rows(uuid)',
    'public._public_check_therapist_bookings_range_impl(text,uuid,date,date,uuid)',
    'public._public_check_branch_bookings_range_impl(uuid,date,date,uuid,integer,uuid)',
    'public._online_busy_day(text,uuid,date,uuid)',
    'public._online_open_any_times(text,uuid,date,jsonb,integer,uuid)'] LOOP
    PERFORM pg_temp.eq('AC3 anon cannot execute ' || f, 'false', has_function_privilege('anon', f, 'EXECUTE')::text);
    PERFORM pg_temp.eq('AC3 authenticated cannot execute ' || f, 'false', has_function_privilege('authenticated', f, 'EXECUTE')::text);
    PERFORM pg_temp.eq('AC3 service_role can execute ' || f, 'true', has_function_privilege('service_role', f, 'EXECUTE')::text);
  END LOOP;
  -- no overload of the internal readers is left that anon can use to ask "as if that visit moved"
  PERFORM pg_temp.eq('AC3 no anon-executable exclude reader', '0',
    (SELECT count(*)::text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('_public_check_therapist_bookings_range_impl', '_public_check_branch_bookings_range_impl', '_online_busy_day', '_online_open_any_times')
       AND has_function_privilege('anon', p.oid, 'EXECUTE')));
END $$;

-- ── AC2: the owner's own slot is free, everyone else's still blocks ──
DO $$
DECLARE pub text := pg_temp.ther_pub(0); got text;
BEGIN
  SELECT COALESCE(string_agg(DISTINCT pg_temp.fmt(r.therapist_id, r.start_time, r.duration_minutes, r.source), ' ; '), '') INTO got
  FROM public.marketplace_reschedule_busy_times('zz786-a', pg_temp.num(1), 'alice@zz786.test', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(0), pg_temp.day(0)) r;
  PERFORM pg_temp.eq('AC2 therapist read: Asha 10:00 is free, Bina 10:00 and Asha 12:00 still busy', '10:00 2+60/booking ; 12:00 1+60/booking', got);
  PERFORM pg_temp.eq('AC1 the public read still has the owner''s row', '10:00 1+60/booking ; 10:00 2+60/booking ; 12:00 1+60/booking', pg_temp.ther_pub(0));
  -- email case and spaces are the cancel rule's: lower(btrim())
  SELECT count(DISTINCT (r.therapist_id, r.start_time, r.source))::text INTO got FROM public.marketplace_reschedule_busy_times('zz786-a', pg_temp.num(1), '  ALICE@zz786.test ', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(0), pg_temp.day(0)) r;
  PERFORM pg_temp.eq('AC2 email is trimmed and lower-cased like the cancel', '2', got);
END $$;

-- any-professional times: with Bina busy 10:00-11:00 and Asha's own 10:00 freed, 09:30 / 10:00 / 10:30 open; the public read keeps them closed
DO $$
DECLARE pub text := pg_temp.any_pub(0); got text; ex text;
BEGIN
  got := (SELECT COALESCE(string_agg(x, ' ' ORDER BY x), '') FROM jsonb_array_elements_text(public.marketplace_reschedule_open_times(
          'zz786-a', pg_temp.num(1), 'alice@zz786.test', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(0), '[{"service_id": "78600000-0000-0000-0000-0000000f00a1"}]')->'times') x);
  PERFORM pg_temp.eq('AC2 any read frees the owner''s slot, and only that', (SELECT string_agg(x, ' ' ORDER BY x) FROM unnest(string_to_array(pub, ' ') || ARRAY['09:30', '10:00', '10:30']) x), got);
  PERFORM pg_temp.eq('AC1 the public any read is unchanged by the call', pub, pg_temp.any_pub(0));
  -- two Any rows chained (120 min from the start): 09:00 / 09:30 / 10:00 need two free people at once; Bina is busy at 10:00, so only one of them is free there (public: closed;
  -- the owner's read: Asha's own slot is free too, so two people are free from 10:00 to 11:00 and the visit fits)
  pub := pg_temp.any_pub(0, '[{"service_id": "78600000-0000-0000-0000-0000000f00a1"}, {"service_id": "78600000-0000-0000-0000-0000000f00a1"}]');
  got := (SELECT COALESCE(string_agg(x, ' ' ORDER BY x), '') FROM jsonb_array_elements_text(public.marketplace_reschedule_open_times(
          'zz786-a', pg_temp.num(1), 'alice@zz786.test', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(0),
          '[{"service_id": "78600000-0000-0000-0000-0000000f00a1"}, {"service_id": "78600000-0000-0000-0000-0000000f00a1"}]')->'times') x);
  PERFORM pg_temp.eq('AC2 two Any rows: the owner''s read never has fewer times than the public one', 'true',
    (SELECT COALESCE(bool_and(' ' || got || ' ' LIKE '% ' || x || ' %'), true) FROM unnest(string_to_array(pub, ' ')) x WHERE x <> '')::text);
  PERFORM pg_temp.eq('AC2 two Any rows: and it has more', 'true', (array_length(string_to_array(got, ' '), 1) > COALESCE(array_length(NULLIF(string_to_array(pub, ' '), '{}'), 1), 0))::text);
  -- the reply shape of a success is the public one
  PERFORM pg_temp.eq('AC6 open_times shape', 'success,times', (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(public.marketplace_reschedule_open_times(
          'zz786-a', pg_temp.num(1), 'alice@zz786.test', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(0), '[{"service_id": "78600000-0000-0000-0000-0000000f00a1"}]')) k));
END $$;

-- the branch / room read: the owner's row is gone, every other row is the same
DO $$
DECLARE pub text; got text;
BEGIN
  SELECT string_agg(r::text, ' ' ORDER BY r::text) INTO pub FROM public.public_check_branch_bookings_range('78600000-0000-0000-0000-0000000000a1', pg_temp.day(0), pg_temp.day(0)) r;
  SELECT string_agg(r::text, ' ' ORDER BY r::text) INTO got FROM public.marketplace_reschedule_branch_busy('zz786-a', pg_temp.num(1), 'alice@zz786.test', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(0), pg_temp.day(0)) r;
  PERFORM pg_temp.eq('AC2 branch read: 3 rows public, 2 for the owner', '3 2',
    (SELECT count(*) FROM public.public_check_branch_bookings_range('78600000-0000-0000-0000-0000000000a1', pg_temp.day(0), pg_temp.day(0))) || ' ' ||
    (SELECT count(*) FROM public.marketplace_reschedule_branch_busy('zz786-a', pg_temp.num(1), 'alice@zz786.test', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(0), pg_temp.day(0))));
  PERFORM pg_temp.eq('AC2 branch read: the owner''s own start is the one missing', '10:00',
    (SELECT to_char(min(start_time), 'HH24:MI') FROM public.public_check_branch_bookings_range('78600000-0000-0000-0000-0000000000a1', pg_temp.day(0), pg_temp.day(0))));
  PERFORM pg_temp.eq('AC2 branch read: 10:00 now shows one booking, not two', '1',
    (SELECT count(*)::text FROM public.marketplace_reschedule_branch_busy('zz786-a', pg_temp.num(1), 'alice@zz786.test', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(0), pg_temp.day(0)) r WHERE r.start_time = '10:00'));
END $$;

-- ── a visit of two people, an unassigned row, a junction row, a combo-free moved booking: all of the visit is excluded ──
DO $$
DECLARE got text;
BEGIN
  -- visit 1 on day 1: alice, Asha 14:00 + Bina 14:00, and a third row with nobody assigned at 16:00. A second customer (dave) has Asha 15:00 and an unassigned 16:00
  PERFORM pg_temp.mk(4, 1, 1, 1, '14:00'); PERFORM pg_temp.mk(5, 1, 2, 1, '14:00'); PERFORM pg_temp.mk(6, 1, 0, 1, '16:00');
  PERFORM pg_temp.mk(7, 1, 1, NULL, '15:00', 'dave@zz786.test'); PERFORM pg_temp.mk(8, 1, 0, NULL, '16:00', 'dave@zz786.test');
  PERFORM pg_temp.eq('visit: public read', '14:00 1+60/booking ; 14:00 2+60/booking ; 15:00 1+60/booking ; 16:00 -+60/unassigned', pg_temp.ther_pub(1));
  SELECT COALESCE(string_agg(DISTINCT pg_temp.fmt(r.therapist_id, r.start_time, r.duration_minutes, r.source), ' ; '), '') INTO got
  FROM public.marketplace_reschedule_busy_times('zz786-a', pg_temp.num(5), 'alice@zz786.test', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(1), pg_temp.day(1)) r;
  PERFORM pg_temp.eq('AC2 visit: asked by its second row, every row of the visit is free, dave''s are not', '15:00 1+60/booking ; 16:00 -+60/unassigned', got);
  -- a moved booking: the old number leads to the row that stands now (the cancel's rule)
  PERFORM pg_temp.mk(9, 2, 1, NULL, '10:00', 'erin@zz786.test'); PERFORM pg_temp.mk(10, 2, 1, NULL, '12:00', 'erin@zz786.test');
  PERFORM pg_temp.force(9, 'Cancelled');
  UPDATE bookings SET moved_to_id = pg_temp.b(10) WHERE id = pg_temp.b(9);
  PERFORM pg_temp.eq('moved: public read has the new row', '12:00 1+60/booking', pg_temp.ther_pub(2));
  SELECT count(DISTINCT (r.therapist_id, r.start_time, r.source))::text INTO got FROM public.marketplace_reschedule_busy_times('zz786-a', pg_temp.num(9), 'erin@zz786.test', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(2), pg_temp.day(2)) r;
  PERFORM pg_temp.eq('AC2 moved: the old number frees the row that stands now', '0', got);
  -- a junction (companion) row: carol's booking has Bina as the second person 18:00-19:00 beside Asha as the main one
  PERFORM pg_temp.mk(11, 3, 1, NULL, '18:00', 'frank@zz786.test');
  INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time) VALUES (pg_temp.b(11), '78600000-0000-0000-0000-000000000002', '18:00', '19:00');
  PERFORM pg_temp.eq('junction: public read', '18:00 1+60/booking ; 18:00 2+60/booking', pg_temp.ther_pub(3));
  SELECT count(DISTINCT (r.therapist_id, r.start_time, r.source))::text INTO got FROM public.marketplace_reschedule_busy_times('zz786-a', pg_temp.num(11), 'frank@zz786.test', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(3), pg_temp.day(3)) r;
  PERFORM pg_temp.eq('AC2 junction: both people free', '0', got);
END $$;

-- ── "any professional" in the branch read (enforce on): the no_staff rows ──
DO $$
DECLARE pub text; got text;
BEGIN
  UPDATE organizations SET enforce_staff_availability = true WHERE slug = 'zz786-a';
  SELECT COALESCE(string_agg(to_char(r.start_time, 'HH24:MI'), ' ' ORDER BY r.start_time), '') INTO pub
  FROM public.public_check_branch_bookings_range('78600000-0000-0000-0000-0000000000a1', pg_temp.day(0), pg_temp.day(0), '78600000-0000-0000-0000-0000000f00a1', 60) r WHERE r.source = 'no_staff';
  SELECT COALESCE(string_agg(to_char(r.start_time, 'HH24:MI'), ' ' ORDER BY r.start_time), '') INTO got
  FROM public.marketplace_reschedule_branch_busy('zz786-a', pg_temp.num(1), 'alice@zz786.test', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(0), pg_temp.day(0),
       '78600000-0000-0000-0000-0000000f00a1', 60) r WHERE r.source = 'no_staff';
  -- with Asha and Bina both booked 10:00-11:00 the public read has no start from 09:15 to 10:45; the owner's read opens the starts Asha can take
  PERFORM pg_temp.eq('AC2 no_staff: public lists 10:00 as unavailable', 'true', (' ' || pub || ' ' LIKE '% 10:00 %')::text);
  PERFORM pg_temp.eq('AC2 no_staff: the owner''s read does not', 'false', (' ' || got || ' ' LIKE '% 10:00 %')::text);
  PERFORM pg_temp.eq('AC2 no_staff: only starts the owner''s own visit blocked are freed', 'true',
    (SELECT COALESCE(bool_and(' ' || pub || ' ' LIKE '% ' || x || ' %'), true) FROM unnest(string_to_array(got, ' ')) x)::text);
  UPDATE organizations SET enforce_staff_availability = false WHERE slug = 'zz786-a';
END $$;

-- ── AC3: one identical not-found, whatever the reason ──
CREATE FUNCTION pg_temp.err(sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE s text; m text; d text; h text;
BEGIN
  EXECUTE sql;
  RETURN 'NO ERROR';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS s = RETURNED_SQLSTATE, m = MESSAGE_TEXT, d = PG_EXCEPTION_DETAIL, h = PG_EXCEPTION_HINT;
  RETURN s || '|' || m || '|' || COALESCE(d, '') || '|' || COALESCE(h, '');
END $$;
DO $$
DECLARE
  a1 constant text := '78600000-0000-0000-0000-0000000000a1';
  cases text[][]; i int; want text; got text; kind text;
BEGIN
  PERFORM pg_temp.mk(20, 4, 1, NULL, '10:00', 'gina@zz786.test');                 -- a good one, for the right answer to be different
  PERFORM pg_temp.mk(21, 4, 2, NULL, '11:00', 'gina@zz786.test', NULL);            -- a desk booking, same email
  PERFORM pg_temp.mk(22, 4, 1, NULL, '13:00', 'gina@zz786.test'); PERFORM pg_temp.force(22, 'Cancelled');
  PERFORM pg_temp.mk(23, 4, 2, NULL, '13:00', 'gina@zz786.test'); PERFORM pg_temp.force(23, 'In-Progress');
  PERFORM pg_temp.mk(24, 4, 1, NULL, '15:00', 'gina@zz786.test'); PERFORM pg_temp.force(24, 'Completed');
  PERFORM pg_temp.mk(25, 4, 2, NULL, '17:00', 'gina@zz786.test'); PERFORM pg_temp.force(25, 'No Show');
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time, base_amount, discount_amount, created_by, booking_source)
  VALUES (pg_temp.b(26), '78600000-0000-0000-0000-0000000000b1', '78600000-0000-0000-0000-0000000e00b1', '78600000-0000-0000-0000-0000000f00b1', NULL, 'ZZ786 other studio',
          'gina@zz786.test', '9800078626', pg_temp.day(4), '10:00', 1000, 0, NULL, 'marketplace');
  -- a pair that two owners share: nobody's
  PERFORM pg_temp.mk(27, 5, 1, 27, '10:00', 'hank@zz786.test'); PERFORM pg_temp.mk(28, 5, 2, 27, '12:00', 'ivy@zz786.test');
  -- each case: label, slug, number, email
  cases := ARRAY[
    ['unknown number',       'zz786-a', 'BK-NOPE',        'gina@zz786.test'],
    ['someone else''s',      'zz786-a', pg_temp.num(20),  'mallory@zz786.test'],
    ['another studio''s slug', 'zz786-b', pg_temp.num(20), 'gina@zz786.test'],
    ['a studio''s number asked at the wrong slug', 'zz786-a', pg_temp.num(26), 'gina@zz786.test'],
    ['unknown slug',         'zz786-nope', pg_temp.num(20), 'gina@zz786.test'],
    ['desk booking',         'zz786-a', pg_temp.num(21),  'gina@zz786.test'],
    ['cancelled',            'zz786-a', pg_temp.num(22),  'gina@zz786.test'],
    ['in progress',          'zz786-a', pg_temp.num(23),  'gina@zz786.test'],
    ['completed',            'zz786-a', pg_temp.num(24),  'gina@zz786.test'],
    ['no show',              'zz786-a', pg_temp.num(25),  'gina@zz786.test'],
    ['two owners, first',    'zz786-a', pg_temp.num(27),  'hank@zz786.test'],
    ['two owners, second',   'zz786-a', pg_temp.num(28),  'ivy@zz786.test'],
    ['empty email',          'zz786-a', pg_temp.num(20),  ''],
    ['null email',           'zz786-a', pg_temp.num(20),  NULL]];
  -- the three wrappers, each: every case gives the very same answer as the first (compared whole)
  FOREACH kind IN ARRAY ARRAY['busy', 'branch', 'open'] LOOP
    want := NULL;
    FOR i IN 1..array_length(cases, 1) LOOP
      IF kind = 'open' THEN
        got := public.marketplace_reschedule_open_times(cases[i][2], cases[i][3], cases[i][4], a1::uuid, pg_temp.day(4), '[{"service_id": "78600000-0000-0000-0000-0000000f00a1"}]')::text;
      ELSE
        got := pg_temp.err(CASE kind
          WHEN 'busy' THEN format('SELECT * FROM public.marketplace_reschedule_busy_times(%L, %L, %L, %L, %L, %L)', cases[i][2], cases[i][3], cases[i][4], a1, pg_temp.day(4), pg_temp.day(4))
          ELSE format('SELECT * FROM public.marketplace_reschedule_branch_busy(%L, %L, %L, %L, %L, %L)', cases[i][2], cases[i][3], cases[i][4], a1, pg_temp.day(4), pg_temp.day(4)) END);
      END IF;
      IF want IS NULL THEN want := got; END IF;
      PERFORM pg_temp.eq('AC3 ' || kind || ' / ' || cases[i][1], want, got);
    END LOOP;
    RAISE WARNING 'AC3 % refusal (identical for % cases): %', kind, array_length(cases, 1), want;
  END LOOP;
  -- the right answer is not that one
  PERFORM pg_temp.eq('AC3 a good booking is answered', 'true', (public.marketplace_reschedule_open_times('zz786-a', pg_temp.num(20), 'gina@zz786.test', a1::uuid, pg_temp.day(4), '[{"service_id": "78600000-0000-0000-0000-0000000f00a1"}]')->>'success'));
  -- a refusal writes nothing and leaves nothing behind
  PERFORM pg_temp.eq('AC3 nothing changed', 'Cancelled,Completed,In-Progress,No Show', (SELECT string_agg(DISTINCT status::text, ',' ORDER BY status::text) FROM bookings WHERE id IN (pg_temp.b(22), pg_temp.b(23), pg_temp.b(24), pg_temp.b(25))));
END $$;

-- ── a quote needs no change: it has no busy read, so the customer's own time already quotes ──
DO $$
DECLARE q jsonb;
BEGIN
  q := public.public_quote_visit('zz786-a', '78600000-0000-0000-0000-0000000000a1', pg_temp.day(0), '10:00', '[{"service_id": "78600000-0000-0000-0000-0000000f00a1", "therapist_id": "78600000-0000-0000-0000-000000000001"}]');
  PERFORM pg_temp.eq('quote of the owner''s own 10:00 slot (public quote, unchanged)', 'true', q->>'success');
END $$;

SELECT 'znly-786: all passed' AS result;
ROLLBACK;
