-- ZNLY-738: tests for migration 516 (a combo's second-step person is busy everywhere). Local / CI DB. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:<port>/<scratch db> -v ON_ERROR_STOP=1 -f supabase/tests/znly-738.sql      (last line: FAILS: 0)
-- Fixture: combo C1 at 10:00 (Asha main 10-12; step 1 Asha 10-11, step 2 Bina 11-12). Staff availability is OFF so the junction trigger is the guard under test
-- (with it ON, therapist_unavailable_ranges already refused with OVERLAP: checked in T738-14).
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

CREATE TEMP TABLE fx AS SELECT 'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, '00000000-0000-0000-0000-000000000001'::uuid AS org,
  gen_random_uuid() AS svc, gen_random_uuid() AS asha, gen_random_uuid() AS bina, gen_random_uuid() AS cara, (current_date + 2) AS d,
  (SELECT slug FROM public.organizations WHERE id = '00000000-0000-0000-0000-000000000001') AS slug;
UPDATE public.organizations SET enforce_staff_availability = false, allow_staff_overlap = false WHERE id = (SELECT org FROM fx);
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr) SELECT svc, org, 'Zz 738', 60, 1000 FROM fx;
INSERT INTO public.therapists (id, org_id, branch_id, name, gender, is_active, is_service_staff, show_online)
  SELECT t, org, smoke, 'Zz 738 ' || n, 'Female', true, true, true FROM fx, LATERAL (VALUES (asha, 'Asha'), (bina, 'Bina'), (cara, 'Cara')) v(t, n);

-- a plain booking; returns the error text, NULL when saved
CREATE FUNCTION pg_temp.plain(p_t uuid, p_s time, p_e time, p_status text DEFAULT 'Confirmed') RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, booking_number, date, start_time, end_time, status, payment_status,
    base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot)
  SELECT smoke, svc, p_t, 'Zz 738 Guest', '+9779800073801', 'BK-ZZ-738-' || gen_random_uuid(), d, p_s, p_e, p_status::booking_status, 'unpaid', 1000, 0, 1000, 'Zz 738', 60, 1000 FROM fx;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM;
END $$;
-- a combo booking: main person p_main over p_s-p_e, line 1 (p_main, p_s..p_s+1h), line 2 (p_second, p_s+1h..p_e). Returns its id.
CREATE FUNCTION pg_temp.combo(p_main uuid, p_second uuid, p_s time, p_status text DEFAULT 'Confirmed', p_pay text DEFAULT 'unpaid') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.bookings (id, branch_id, service_id, therapist_id, customer_name, customer_phone, booking_number, date, start_time, end_time, status, payment_status,
    base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot)
  SELECT v, smoke, svc, p_main, 'Zz 738 Combo', '+9779800073801', 'BK-ZZ-738-' || v, d, p_s, p_s + interval '2 hours', p_status::booking_status, p_pay, 2000, 0, 2000, 'Zz 738', 120, 2000 FROM fx;
  INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, display_order, date, start_time, end_time)
  SELECT v, svc, x.t, x.o, d, p_s + x.o * interval '1 hour', p_s + (x.o + 1) * interval '1 hour' FROM fx, (VALUES (p_main, 0), (p_second, 1)) x(t, o);
  RETURN v;
END $$;
CREATE FUNCTION pg_temp.err(p_sql text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN EXECUTE p_sql; RETURN NULL; EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END $$;
CREATE FUNCTION pg_temp.conflict(p text) RETURNS boolean LANGUAGE sql AS $$ SELECT p LIKE 'THERAPIST_CONFLICT%' $$;

CREATE TEMP TABLE c1 AS SELECT pg_temp.combo((SELECT asha FROM fx), (SELECT bina FROM fx), '10:00') AS id;

DO $$ DECLARE f fx; e text; c uuid; BEGIN
  SELECT * INTO f FROM fx;
  -- T1: the QE repro
  e := pg_temp.plain(f.bina, '11:00', '12:00');
  PERFORM pg_temp.rec('T738-1', 'QE repro: a 60-min booking for the step-2 person inside her step -> THERAPIST_CONFLICT', pg_temp.conflict(e), e);
  -- T2: staggered overlaps and neighbours
  e := pg_temp.plain(f.bina, '11:30', '12:30');
  PERFORM pg_temp.rec('T738-2a', 'staggered: starts inside the step, ends after it -> refused', pg_temp.conflict(e), e);
  e := pg_temp.plain(f.bina, '10:30', '11:30');
  PERFORM pg_temp.rec('T738-2b', 'staggered: starts before the step, ends inside it -> refused', pg_temp.conflict(e), e);
  e := pg_temp.plain(f.bina, '12:00', '13:00');
  PERFORM pg_temp.rec('T738-2c', 'adjacent after the step (12:00) -> saved', e IS NULL, e);
  e := pg_temp.plain(f.bina, '10:00', '11:00');
  PERFORM pg_temp.rec('T738-2d', 'adjacent before the step (10:00-11:00, her own step 1 slot is not hers) -> saved', e IS NULL, e);
  -- T3: a step extended by the desk
  DELETE FROM public.bookings WHERE customer_name = 'Zz 738 Guest' AND therapist_id = f.bina AND start_time = '12:00';
  e := pg_temp.err(format($q$UPDATE public.booking_combo_items SET end_time = '12:30', end_datetime = (%L::date + time '12:30') AT TIME ZONE 'Asia/Kathmandu'
   WHERE booking_id = %L AND therapist_id = %L$q$, f.d, (SELECT id FROM c1), f.bina));
  PERFORM pg_temp.rec('T738-3z', 'the step can be extended when the person is free', e IS NULL, e);
  e := pg_temp.plain(f.bina, '13:00', '14:00');
  PERFORM pg_temp.rec('T738-3a', 'extended step: a slot after the extension is free', e IS NULL, e);
  e := pg_temp.plain(f.bina, '12:00', '13:00');
  PERFORM pg_temp.rec('T738-3b', 'extended step (to 12:30): 12:00-13:00 now refused', pg_temp.conflict(e), e);
  DELETE FROM public.bookings WHERE customer_name = 'Zz 738 Guest' AND therapist_id = f.bina AND start_time IN ('12:00', '13:00');
  PERFORM pg_temp.err(format($q$UPDATE public.booking_combo_items SET end_time = '12:00', end_datetime = (%L::date + time '12:00') AT TIME ZONE 'Asia/Kathmandu'
   WHERE booking_id = %L AND therapist_id = %L$q$, f.d, (SELECT id FROM c1), f.bina));
  -- T4: the directions that already worked still do
  e := pg_temp.plain(f.asha, '10:30', '11:30');
  PERFORM pg_temp.rec('T738-4a', 'main person still refused', pg_temp.conflict(e), e);
  e := pg_temp.err(format($q$INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, display_order, date, start_time, end_time)
      SELECT b.id, %L, %L, 0, %L, '09:00', '10:00' FROM public.bookings b WHERE b.customer_name = 'Zz 738 Guest' AND b.therapist_id = %L AND b.start_time = '10:00'$q$, f.svc, f.bina, f.d, f.bina));
  PERFORM pg_temp.rec('T738-4b', 'reverse: a combo line placed on a free slot is fine (control)', e IS NULL, e);
  e := pg_temp.err(format($q$INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, display_order, date, start_time, end_time)
      SELECT b.id, %L, %L, 1, %L, '12:15', '12:45' FROM public.bookings b WHERE b.customer_name = 'Zz 738 Guest' AND b.therapist_id = %L AND b.start_time = '12:00'$q$, f.svc, f.cara, f.d, f.bina));
  PERFORM pg_temp.rec('T738-4c', 'control: a line for another person on a free slot', e IS NULL, e);
  c := pg_temp.combo(f.cara, f.bina, '15:00');   -- a new combo whose step 2 (Bina 16-17) is free ...
  e := pg_temp.plain(f.bina, '16:00', '17:00');
  PERFORM pg_temp.rec('T738-4d', 'a second combo: its step-2 person refused too (not only the first fixture)', pg_temp.conflict(e), e);
  e := pg_temp.err(format($q$INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, display_order, date, start_time, end_time)
      VALUES (%L, %L, %L, 5, %L, '16:30', '17:30')$q$, (SELECT id FROM c1), f.svc, f.bina, f.d));
  PERFORM pg_temp.rec('T738-4e', 'reverse direction (a combo line over another combo''s step) still refused', pg_temp.conflict(e), e);
  -- T5: a companion (booking_therapists) row is checked against the step too
  PERFORM pg_temp.plain(f.cara, '08:00', '09:00');
  e := pg_temp.err(format($q$INSERT INTO public.booking_therapists (booking_id, therapist_id, start_time, end_time)
      SELECT id, %L, '11:00', '12:00' FROM public.bookings WHERE customer_name = 'Zz 738 Guest' AND therapist_id = %L AND start_time = '08:00'$q$, f.bina, f.cara));
  PERFORM pg_temp.rec('T738-5a', 'companion row for the step-2 person inside her step -> THERAPIST_CONFLICT', pg_temp.conflict(e), e);
  e := pg_temp.err(format($q$INSERT INTO public.booking_therapists (booking_id, therapist_id, start_time, end_time)
      SELECT id, %L, '08:00', '09:00' FROM public.bookings WHERE customer_name = 'Zz 738 Guest' AND therapist_id = %L AND start_time = '08:00'$q$, f.bina, f.cara));
  PERFORM pg_temp.rec('T738-5b', 'companion row outside the step -> saved', e IS NULL, e);
  -- T6: an in-progress, paid combo blocks too
  c := pg_temp.combo(f.cara, f.bina, '18:00');
  SET LOCAL session_replication_role = replica;   -- fixture only: the 'no In-Progress on a future date' rule would refuse it
  UPDATE public.bookings SET status = 'In-Progress', payment_status = 'paid' WHERE id = c;
  SET LOCAL session_replication_role = origin;
  e := pg_temp.plain(f.bina, '19:00', '20:00');
  PERFORM pg_temp.rec('T738-6', 'in-progress + paid combo: step-2 person refused', pg_temp.conflict(e), e);
  -- T7: cancelled / no-show combos do not block
  UPDATE public.bookings SET status = 'Cancelled' WHERE id = (SELECT id FROM c1);
  e := pg_temp.plain(f.bina, '11:00', '12:00');
  PERFORM pg_temp.rec('T738-7a', 'cancelled combo frees the step-2 person', e IS NULL, e);
  UPDATE public.bookings SET status = 'Cancelled' WHERE id = c;   -- No Show is refused on a future date by enforce_no_future_status; booking_active treats both alike (migration 511)
  e := pg_temp.plain(f.bina, '19:00', '20:00');
  PERFORM pg_temp.rec('T738-7b', 'a second cancelled combo (in-progress, paid) frees the step-2 person', e IS NULL, e);
  DELETE FROM public.bookings WHERE customer_name = 'Zz 738 Guest' AND therapist_id = f.bina AND start_time IN ('11:00', '19:00');
  UPDATE public.bookings SET status = 'Confirmed' WHERE id = (SELECT id FROM c1);   -- revive C1 (its step is free again)
  PERFORM pg_temp.rec('T738-7c', 'reviving a cancelled combo whose person is still free works', (SELECT status FROM public.bookings WHERE id = (SELECT id FROM c1)) = 'Confirmed', 'status update');
END $$;

-- T8: staff overlap allowed -> saved
UPDATE public.organizations SET allow_staff_overlap = true WHERE id = (SELECT org FROM fx);
DO $$ DECLARE f fx; e text; BEGIN
  SELECT * INTO f FROM fx;
  e := pg_temp.plain(f.bina, '15:30', '16:30');
  PERFORM pg_temp.rec('T738-8', 'allow_staff_overlap = true: the step-2 person can still be double-booked', e IS NULL, e);
END $$;
UPDATE public.organizations SET allow_staff_overlap = false WHERE id = (SELECT org FROM fx);

-- T9: the desk edits / reschedules a combo: no self-conflict with its own lines
CREATE TEMP TABLE c2 AS SELECT pg_temp.combo((SELECT asha FROM fx), (SELECT bina FROM fx), '20:00') AS id;
DO $$ DECLARE f fx; e text; c uuid := (SELECT id FROM c2); BEGIN
  SELECT * INTO f FROM fx;
  e := pg_temp.err(format($q$UPDATE public.bookings SET start_time = '20:30', end_time = '22:30' WHERE id = %L$q$, c));
  PERFORM pg_temp.rec('T738-9a', 'desk reschedule: the combo booking moves 30 min (booking row first)', e IS NULL, e);
  e := pg_temp.err(format($q$UPDATE public.booking_combo_items SET start_time = start_time + interval '30 min', end_time = end_time + interval '30 min',
      start_datetime = start_datetime + interval '30 min', end_datetime = end_datetime + interval '30 min' WHERE booking_id = %L AND display_order = 1$q$, c));
  PERFORM pg_temp.rec('T738-9b', 'desk reschedule: step 2 moves with it', e IS NULL, e);
  e := pg_temp.err(format($q$UPDATE public.booking_combo_items SET start_time = start_time + interval '30 min', end_time = end_time + interval '30 min',
      start_datetime = start_datetime + interval '30 min', end_datetime = end_datetime + interval '30 min' WHERE booking_id = %L AND display_order = 0$q$, c));
  PERFORM pg_temp.rec('T738-9c', 'desk reschedule: step 1 moves with it', e IS NULL, e);
  e := pg_temp.err(format($q$UPDATE public.bookings SET special_requests = 'edited' WHERE id = %L$q$, c));
  PERFORM pg_temp.rec('T738-9d', 'desk edit: a note on a combo booking', e IS NULL, e);
  e := pg_temp.err(format($q$UPDATE public.bookings SET therapist_id = %L WHERE id = %L$q$, f.cara, c));
  PERFORM pg_temp.rec('T738-9e', 'desk edit: main person swapped to a free person', e IS NULL, e);
  -- main person swapped to the person who is also step 2 of the SAME booking: its own line must not count
  e := pg_temp.err(format($q$UPDATE public.bookings SET therapist_id = %L WHERE id = %L$q$, f.bina, c));
  PERFORM pg_temp.rec('T738-9f', 'desk edit: main = the booking''s own step-2 person is not a self-conflict', e IS NULL, e);
END $$;

-- T10..: the online range read
CREATE TEMP TABLE rng AS SELECT r.* FROM fx, public._public_check_therapist_bookings_range_impl(fx.slug, fx.smoke, fx.d, fx.d) r;
DO $$ DECLARE f fx; BEGIN
  SELECT * INTO f FROM fx;
  PERFORM pg_temp.rec('T738-10', 'range read: Bina busy 11:00 for 60 min (source booking) for combo C1 (revived)',
    EXISTS (SELECT 1 FROM rng WHERE therapist_id = f.bina AND busy_date = f.d AND start_time = '11:00' AND duration_minutes = 60 AND source = 'booking')
      AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.therapist_id = f.bina AND b.start_time = '11:00' AND b.date = f.d),   -- the row comes from the combo line, not a plain booking
    (SELECT string_agg(start_time || '/' || duration_minutes, ',') FROM rng WHERE therapist_id = f.bina));
  UPDATE public.bookings SET status = 'Cancelled' WHERE id = (SELECT id FROM c1);
  PERFORM pg_temp.rec('T738-11', 'range read: a cancelled combo no longer lists its step-2 person',
    NOT EXISTS (SELECT 1 FROM public._public_check_therapist_bookings_range_impl(f.slug, f.smoke, f.d, f.d) r WHERE r.therapist_id = f.bina AND r.start_time = '11:00' AND r.duration_minutes = 60 AND r.source = 'booking'
                  AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.therapist_id = f.bina AND b.start_time = '11:00' AND b.status <> 'Cancelled')), 'cancelled C1');
  PERFORM pg_temp.rec('T738-12', 'range read: return shape is unchanged (migration 514)',
    pg_get_function_result('public._public_check_therapist_bookings_range_impl(text,uuid,date,date)'::regprocedure)
      = 'TABLE(therapist_id uuid, busy_date date, start_time time without time zone, duration_minutes integer, source text)', 'RETURNS TABLE');
  PERFORM pg_temp.rec('T738-13', 'privileges unchanged: the public wrapper is callable by anon, the _impl is not (checked without calling it)',
    has_function_privilege('anon', 'public.public_check_therapist_bookings_range(text,uuid,date,date)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public._public_check_therapist_bookings_range_impl(text,uuid,date,date)', 'EXECUTE'), 'has_function_privilege');
END $$;

-- T14: with staff availability ON the repro is refused too (OVERLAP, by therapist_unavailable_ranges), so enforce_booking_therapist_guards needs no change
UPDATE public.organizations SET enforce_staff_availability = true WHERE id = (SELECT org FROM fx);
UPDATE public.bookings SET status = 'Confirmed' WHERE id = (SELECT id FROM c1);
DO $$ DECLARE f fx; e text; BEGIN
  SELECT * INTO f FROM fx;
  DELETE FROM public.bookings WHERE customer_name = 'Zz 738 Guest' AND therapist_id = f.bina AND start_time = '11:00';
  e := pg_temp.plain(f.bina, '11:00', '12:00');
  PERFORM pg_temp.rec('T738-14', 'availability enforced: refused as well (OVERLAP or THERAPIST_CONFLICT)', e LIKE 'OVERLAP%' OR pg_temp.conflict(e), e);
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
