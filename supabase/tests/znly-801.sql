-- ZNLY-801 (migration 528): day locks in ONE order. _take_day_locks (the helper) takes the SAME keys as _bookings_day_lock (the trigger); _reschedule_booking_impl calls it after the cheap refusals.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK. The two-session cases (no deadlock, no lock before a refusal, no lock_timeout) are supabase/tests/znly-801-concurrent.sh.
-- I2: the helper and the trigger take the same keys, compared on a probe table that carries the trigger: earlier / later / same-day moves, a move from or to a PAST day (not locked), today and yesterday.
-- I3: a staff move refused by a guard (paid, closed day, completed, cancelled) leaves the old row exactly as it was and writes nothing.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ801 test fixture', true);

INSERT INTO organizations (id, name, code, slug, marketplace_booking_enabled, require_customer_phone) VALUES
  ('80100000-0000-0000-0000-00000000000a', 'ZZ801 A', 'ZZ801A', 'zz801-a', true, false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time, advance_booking_days) VALUES
  ('80100000-0000-0000-0000-0000000000a1', 'ZZ801 A1', '80100000-0000-0000-0000-00000000000a', true, '06:00', '23:00', 200);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES ('80100000-0000-0000-0000-0000000e00a1', '80100000-0000-0000-0000-0000000000a1', 'ZZ801 Room', 20, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type) VALUES ('80100000-0000-0000-0000-0000000f00a1', 'ZZ801 Cut', 60, 1000, '80100000-0000-0000-0000-00000000000a', 'fixed');
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('80100000-0000-0000-0000-000000000001', '80100000-0000-0000-0000-0000000000a1', 'Asha', 'Female', '80100000-0000-0000-0000-00000000000a', true, true, true);
INSERT INTO auth.users (id, email) VALUES ('80100000-0000-0000-0000-000000000102', 'zz801-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES
  ('80100000-0000-0000-0000-000000000102', 'zz801-mgr@example.test', 'ZZ Manager', 'manager', '80100000-0000-0000-0000-0000000000a1', '80100000-0000-0000-0000-00000000000a', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('80100000-0000-0000-0000-000000000102', '80100000-0000-0000-0000-0000000000a1');

CREATE FUNCTION pg_temp.today() RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date $$;
CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;
-- the day offsets (from today, Kathmandu) of the branch whose online day lock THIS session holds, e.g. '3,5' (looks 12 days either way; a probe branch nobody else uses keeps it exact)
CREATE FUNCTION pg_temp.held_days(br uuid) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(o::text, ',' ORDER BY o), '') FROM generate_series(-12, 12) o, LATERAL (SELECT hashtext('online:' || br::text || ':' || (pg_temp.today() + o)::text)::bigint AS k) h
   WHERE EXISTS (SELECT 1 FROM pg_locks l WHERE l.locktype = 'advisory' AND l.pid = pg_backend_pid() AND l.granted AND l.objsubid = 1
                    AND l.classid::bigint = ((h.k >> 32) & 4294967295) AND l.objid::bigint = (h.k & 4294967295)) $$;
-- a probe table that carries the REAL trigger function: an UPDATE of its date from d1 to d2 takes exactly the keys a bookings write that moves a row d1 -> d2 takes
CREATE TEMP TABLE zz801_probe (branch_id uuid, date date);
INSERT INTO zz801_probe VALUES ('80100000-0000-0000-0000-0000000000b1', current_date);
CREATE TRIGGER zz801_probe_lock BEFORE INSERT OR UPDATE ON zz801_probe FOR EACH ROW EXECUTE FUNCTION public._bookings_day_lock();
-- the held days after the trigger moved a row d1 -> d2, and after the helper was called for (d1, d2): each in a sub-transaction that is rolled back (a rolled-back savepoint releases its advisory locks)
CREATE FUNCTION pg_temp.by_trigger(d1 int, d2 int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  BEGIN
    ALTER TABLE zz801_probe DISABLE TRIGGER USER;
    UPDATE zz801_probe SET date = pg_temp.today() + d1;    -- positions the row without taking a lock
    ALTER TABLE zz801_probe ENABLE TRIGGER USER;
    UPDATE zz801_probe SET date = pg_temp.today() + d2;    -- the trigger: OLD day d1, NEW day d2
    RAISE EXCEPTION '%', pg_temp.held_days('80100000-0000-0000-0000-0000000000b1') USING ERRCODE = 'P0801';
  EXCEPTION WHEN SQLSTATE 'P0801' THEN GET STACKED DIAGNOSTICS r = MESSAGE_TEXT;
  END;
  RETURN r;
END $$;
CREATE FUNCTION pg_temp.by_helper(d1 int, d2 int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  BEGIN
    PERFORM public._take_day_locks('80100000-0000-0000-0000-0000000000b1', pg_temp.today() + d1, pg_temp.today() + d2);
    RAISE EXCEPTION '%', pg_temp.held_days('80100000-0000-0000-0000-0000000000b1') USING ERRCODE = 'P0801';
  EXCEPTION WHEN SQLSTATE 'P0801' THEN GET STACKED DIAGNOSTICS r = MESSAGE_TEXT;
  END;
  RETURN r;
END $$;

-- ── I2: the same keys as the trigger ──
DO $$
DECLARE c record; t text; h text;
BEGIN
  FOR c IN SELECT * FROM (VALUES
      ('earlier move (5 -> 3)', 5, 3, '3,5'), ('later move (3 -> 5)', 3, 5, '3,5'), ('same-day move (4 -> 4): one key', 4, 4, '4'),
      ('from a PAST day to the future (-3 -> 4): only the future day', -3, 4, '4'), ('from the future to a PAST day (4 -> -3)', 4, -3, '4'),
      ('both days past (-5 -> -2): no lock', -5, -2, ''), ('today -> yesterday: today only', 0, -1, '0'), ('yesterday -> today', -1, 0, '0'),
      ('far apart (-10 -> 11)', -10, 11, '11')) v(label, d1, d2, want) LOOP
    t := pg_temp.by_trigger(c.d1, c.d2); h := pg_temp.by_helper(c.d1, c.d2);
    PERFORM pg_temp.eq('I2 the trigger takes ' || c.label, c.want, t);
    PERFORM pg_temp.eq('I2 the helper takes the trigger''s keys: ' || c.label, t, h);
  END LOOP;
  -- a NULL branch takes nothing, like the trigger
  PERFORM public._take_day_locks(NULL, pg_temp.today() + 3, pg_temp.today() + 4);
  PERFORM pg_temp.eq('I2 the helper is closed to the API roles', 'f,f,f,f',
    concat_ws(',', has_function_privilege('anon', 'public._take_day_locks(uuid,date,date)', 'EXECUTE'), has_function_privilege('authenticated', 'public._take_day_locks(uuid,date,date)', 'EXECUTE'),
                   has_function_privilege('service_role', 'public._take_day_locks(uuid,date,date)', 'EXECUTE'), has_function_privilege('public', 'public._take_day_locks(uuid,date,date)', 'EXECUTE')));
  PERFORM pg_temp.eq('the impl stays closed to the API roles', 'f,f,f',
    concat_ws(',', has_function_privilege('anon', 'public._reschedule_booking_impl(uuid,date,time without time zone,uuid,uuid,text,text,uuid,boolean)', 'EXECUTE'),
                   has_function_privilege('authenticated', 'public._reschedule_booking_impl(uuid,date,time without time zone,uuid,uuid,text,text,uuid,boolean)', 'EXECUTE'),
                   has_function_privilege('service_role', 'public._reschedule_booking_impl(uuid,date,time without time zone,uuid,uuid,text,text,uuid,boolean)', 'EXECUTE')));
END $$;

-- ── I3: a refused staff move writes nothing ──
CREATE FUNCTION pg_temp.mk(n int, d int) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE id uuid := ('80100000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid;
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, status, base_amount, discount_amount, created_by)
  VALUES (id, '80100000-0000-0000-0000-0000000000a1', '80100000-0000-0000-0000-0000000e00a1', '80100000-0000-0000-0000-0000000f00a1', '80100000-0000-0000-0000-000000000001',
          'ZZ801 guest', '98000801' || lpad(n::text, 2, '0'), pg_temp.today() + d, '10:00', 'Pending', 1000, 0, '80100000-0000-0000-0000-000000000102');
  RETURN id;
END $$;
CREATE FUNCTION pg_temp.force(id uuid, st text, pay text, locked boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  ALTER TABLE bookings DISABLE TRIGGER USER;
  UPDATE bookings SET status = st::booking_status, payment_status = pay, is_locked = locked WHERE bookings.id = force.id;
  ALTER TABLE bookings ENABLE TRIGGER USER;
END $$;
-- the state of every booking row, as one string
CREATE FUNCTION pg_temp.snap() RETURNS text LANGUAGE sql AS $$
  SELECT count(*) || '|' || COALESCE(md5(string_agg(b.id::text || b.status || b.date::text || b.start_time::text || b.payment_status || b.is_locked::text || COALESCE(b.moved_to_id::text, ''), ',' ORDER BY b.id)), '')
    FROM bookings b WHERE b.branch_id = '80100000-0000-0000-0000-0000000000a1' $$;
DO $$
DECLARE c record; bid uuid; before_ text; msg text; n int := 0;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"80100000-0000-0000-0000-000000000102","role":"authenticated"}', true);
  FOR c IN SELECT * FROM (VALUES ('paid', 'Pending', 'paid', false, 'BOOKING_PAID'), ('partly paid', 'Pending', 'partial', false, 'BOOKING_PAID'), ('closed day', 'Pending', 'unpaid', true, 'DAY_LOCKED'),
                                 ('completed', 'Completed', 'unpaid', false, 'cannot reschedule a Completed'), ('cancelled', 'Cancelled', 'unpaid', false, 'cannot reschedule a Cancelled')) v(label, st, pay, locked, want) LOOP
    n := n + 1; bid := pg_temp.mk(n, 20 + n); PERFORM pg_temp.force(bid, c.st, c.pay, c.locked); before_ := pg_temp.snap(); msg := NULL;
    SET LOCAL ROLE authenticated;
    BEGIN PERFORM public.reschedule_booking(bid, pg_temp.today() + 19, '13:00', NULL, NULL, 'ZZ801 test'); EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
    RESET ROLE;
    PERFORM pg_temp.eq('I3 a ' || c.label || ' booking is refused', 'true', (position(c.want IN COALESCE(msg, '')) > 0)::text);
    PERFORM pg_temp.eq('I3 a ' || c.label || ' booking: nothing written', before_, pg_temp.snap());
  END LOOP;
  -- and a booking that is NOT refused still moves (one cancelled row, one new Pending row), the reply shape unchanged
  bid := pg_temp.mk(50, 30); before_ := pg_temp.snap();
  SET LOCAL ROLE authenticated;
  msg := (public.reschedule_booking(bid, pg_temp.today() + 29, '13:00', NULL, NULL, 'ZZ801 test'))::text;
  RESET ROLE;
  PERFORM pg_temp.eq('an allowed move answers {id, booking_number}', 'true', (msg::jsonb ?& ARRAY['id', 'booking_number'])::text);
  PERFORM pg_temp.eq('an allowed move: the old row is Cancelled and links to the new Pending one', '1|Cancelled|Pending',
    (SELECT count(*) FILTER (WHERE moved_to_id = (msg::jsonb->>'id')::uuid) || '|' || max(status) FILTER (WHERE id = '80100000-0000-0000-0000-0000000b0050') || '|' || max(status) FILTER (WHERE id = (msg::jsonb->>'id')::uuid)
       FROM bookings WHERE branch_id = '80100000-0000-0000-0000-0000000000a1'));
END $$;
ROLLBACK;
SELECT 'znly-801: PASS';
