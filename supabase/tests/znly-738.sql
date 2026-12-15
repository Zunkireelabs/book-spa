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
  e := pg_temp.plain(f.bina, '12:00', '13:00');   -- T738-3 removed Bina's 12:00 booking: the line below needs its parent back (CodeRabbit PR #633)
  PERFORM pg_temp.rec('T738-4c0', 'setup: Bina''s 12:00 parent booking recreated', e IS NULL, e);
  e := pg_temp.err(format($q$INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, display_order, date, start_time, end_time)
      SELECT b.id, %L, %L, 1, %L, '12:15', '12:45' FROM public.bookings b WHERE b.customer_name = 'Zz 738 Guest' AND b.therapist_id = %L AND b.start_time = '12:00'$q$, f.svc, f.cara, f.d, f.bina));
  PERFORM pg_temp.rec('T738-4c', 'control: a line for another person on a free slot (exactly one line inserted)',
    e IS NULL AND (SELECT count(*) FROM public.booking_combo_items WHERE therapist_id = f.cara AND date = f.d AND start_time = '12:15') = 1, e);
  -- put the day back as the later blocks expect it (before this fix the insert above silently did nothing)
  DELETE FROM public.booking_combo_items WHERE therapist_id = f.cara AND date = f.d AND start_time = '12:15';
  DELETE FROM public.bookings WHERE customer_name = 'Zz 738 Guest' AND therapist_id = f.bina AND start_time = '12:00';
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

-- T16: a plain booking that ALREADY overlaps a combo step (saved while the bug was live) must stay usable: check-in, complete, pay, edit.
-- Only moving the person or the time into a step is refused. Built with the trigger off, like the live data.
DO $$ DECLARE f fx; e text; cb uuid; cb2 uuid; lg uuid := gen_random_uuid(); mv uuid := gen_random_uuid(); BEGIN
  SELECT * INTO f FROM fx;
  cb := pg_temp.combo(f.cara, f.bina, '06:00');   -- Bina step 2 = 07:00-08:00
  cb2 := pg_temp.combo(f.cara, f.asha, '03:00');   -- Asha step 2 = 04:00-05:00 (a second legacy row for the move steps: one person cannot hold two overlapping rows)
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.bookings (id, branch_id, service_id, therapist_id, customer_name, customer_phone, booking_number, date, start_time, end_time, status, payment_status,
    base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot, start_datetime, end_datetime)
  SELECT x, smoke, svc, t, 'Zz 738 Legacy', '+9779800073802', 'BK-ZZ-738-' || x, d, s, s + interval '1 hour', 'Confirmed', 'unpaid', 1000, 0, 1000, 'Zz 738', 60, 1000, (d + s) AT TIME ZONE 'Asia/Kathmandu', (d + s + interval '1 hour') AT TIME ZONE 'Asia/Kathmandu' FROM fx, LATERAL (VALUES (lg, fx.bina, time '07:00'), (mv, fx.asha, time '04:00')) v(x, t, s);   -- lg: status / pay / edit steps, mv: move steps
  SET LOCAL session_replication_role = origin;
  -- the fixture day is in the future, where In-Progress / Completed are refused: switch that one rule off for the status steps (the overlap trigger stays ON)
  ALTER TABLE public.bookings DISABLE TRIGGER trg_bookings_no_future_status;
  e := pg_temp.err(format($q$UPDATE public.bookings SET special_requests = 'edited' WHERE id = %L$q$, lg));
  PERFORM pg_temp.rec('T738-16a', 'legacy overlap: a notes edit succeeds', e IS NULL, e);
  e := pg_temp.err(format($q$UPDATE public.bookings SET payment_status = 'paid' WHERE id = %L$q$, lg));
  PERFORM pg_temp.rec('T738-16b', 'legacy overlap: mark paid succeeds', e IS NULL, e);
  e := pg_temp.err(format($q$UPDATE public.bookings SET status = 'In-Progress' WHERE id = %L$q$, lg));
  PERFORM pg_temp.rec('T738-16c', 'legacy overlap: check-in (In-Progress) succeeds', e IS NULL, e);
  e := pg_temp.err(format($q$UPDATE public.bookings SET status = 'Completed' WHERE id = %L$q$, lg));
  PERFORM pg_temp.rec('T738-16d', 'legacy overlap: complete succeeds', e IS NULL, e);
  ALTER TABLE public.bookings ENABLE TRIGGER trg_bookings_no_future_status;
  e := pg_temp.err(format($q$UPDATE public.bookings SET start_time = '04:15', end_time = '05:15' WHERE id = %L$q$, mv));
  PERFORM pg_temp.rec('T738-16e', 'legacy overlap: moving its time (still inside the step) is refused', pg_temp.conflict(e), e);
  e := pg_temp.err(format($q$UPDATE public.bookings SET therapist_id = %L WHERE id = %L$q$, f.bina, mv));
  PERFORM pg_temp.rec('T738-16f', 'legacy overlap: moving it to another free person works (control)', e IS NULL, e);
  e := pg_temp.err(format($q$UPDATE public.bookings SET therapist_id = %L WHERE id = %L$q$, f.asha, mv));
  PERFORM pg_temp.rec('T738-16g', 'legacy overlap: moving the person back into the step is refused', pg_temp.conflict(e), e);
END $$;

-- T17: revival. Cancelled / No Show -> active takes the slot again, so it is checked like an insert. Legacy rows can still be cancelled / marked no-show.
DO $$ DECLARE f fx; e text; cb3 uuid; cb4 uuid; lc uuid := gen_random_uuid(); ln uuid := gen_random_uuid(); r uuid := gen_random_uuid(); ok uuid := gen_random_uuid(); BEGIN
  SELECT * INTO f FROM fx;
  -- (a)/(b): cancelled plain bookings for Asha: 04:00-05:00 overlaps cb2's step 2 (Asha 04-05), 05:00-06:00 does not
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.bookings (id, branch_id, service_id, therapist_id, customer_name, customer_phone, booking_number, date, start_time, end_time, status, payment_status,
    base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot, start_datetime, end_datetime)
  SELECT x, smoke, svc, asha, 'Zz 738 Revive', '+9779800073803', 'BK-ZZ-738-' || x, d, s, s + interval '1 hour', 'Cancelled', 'unpaid', 1000, 0, 1000, 'Zz 738', 60, 1000,
    (d + s) AT TIME ZONE 'Asia/Kathmandu', (d + s + interval '1 hour') AT TIME ZONE 'Asia/Kathmandu'
  FROM fx, LATERAL (VALUES (r, time '04:00'), (ok, time '05:00')) v(x, s);
  SET LOCAL session_replication_role = origin;
  e := pg_temp.err(format($q$UPDATE public.bookings SET status = 'Confirmed' WHERE id = %L$q$, r));
  PERFORM pg_temp.rec('T738-17a', 'a cancelled booking over a combo step cannot be revived (same error as an insert)', pg_temp.conflict(e), e);
  e := pg_temp.err(format($q$UPDATE public.bookings SET status = 'Confirmed' WHERE id = %L$q$, ok));
  PERFORM pg_temp.rec('T738-17b', 'a cancelled booking that does not overlap revives fine', e IS NULL, e);
  -- (c): legacy overlaps can still be cancelled / marked no-show: cb3 = Cara 12-14 + Bina step 13-14 (legacy Bina 13-14), cb4 = Bina 01-03 + Cara step 02-03 (legacy Cara 02-03)
  cb3 := pg_temp.combo(f.cara, f.bina, '12:00');
  cb4 := pg_temp.combo(f.bina, f.cara, '01:00');
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.bookings (id, branch_id, service_id, therapist_id, customer_name, customer_phone, booking_number, date, start_time, end_time, status, payment_status,
    base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot, start_datetime, end_datetime)
  SELECT x, smoke, svc, t, 'Zz 738 Legacy', '+9779800073804', 'BK-ZZ-738-' || x, d, s, s + interval '1 hour', 'Confirmed', 'unpaid', 1000, 0, 1000, 'Zz 738', 60, 1000,
    (d + s) AT TIME ZONE 'Asia/Kathmandu', (d + s + interval '1 hour') AT TIME ZONE 'Asia/Kathmandu'
  FROM fx, LATERAL (VALUES (lc, fx.bina, time '13:00'), (ln, fx.cara, time '02:00')) v(x, t, s);
  SET LOCAL session_replication_role = origin;
  e := pg_temp.err(format($q$UPDATE public.bookings SET status = 'Cancelled' WHERE id = %L$q$, lc));
  PERFORM pg_temp.rec('T738-17c', 'legacy overlap: cancel succeeds', e IS NULL, e);
  ALTER TABLE public.bookings DISABLE TRIGGER trg_bookings_no_future_status;   -- No Show is refused on a future day
  e := pg_temp.err(format($q$UPDATE public.bookings SET status = 'No Show' WHERE id = %L$q$, ln));
  ALTER TABLE public.bookings ENABLE TRIGGER trg_bookings_no_future_status;
  PERFORM pg_temp.rec('T738-17d', 'legacy overlap: no-show succeeds', e IS NULL, e);
  e := pg_temp.err(format($q$UPDATE public.bookings SET status = 'Confirmed' WHERE id = %L$q$, ln));
  PERFORM pg_temp.rec('T738-17e', 'a no-show booking over a combo step cannot be revived either', pg_temp.conflict(e), e);
END $$;

-- T18 (CodeRabbit PR #633): an ADMIN status-only revival (admin_correct_booking, Cancelled -> Confirmed) of a booking whose COMPANION overlaps another
-- booking's active combo step. Only bookings.status is written, so the booking_therapists trigger never runs: the bookings trigger must check the companions.
-- Own day (d + 5). Combo X: Asha main 10-12, step 2 Bina 11-12. Revived bookings: Cara (free) main + Bina companion.
-- the test's own admin login (CI's database has no seed users, so no admin@local.test)
INSERT INTO auth.users (id, email) VALUES ('73800000-0000-0000-0000-000000000101', 'zz738-admin@example.test');
INSERT INTO public.users (id, email, full_name, role, branch_id, org_id, login_access)
  SELECT '73800000-0000-0000-0000-000000000101', 'zz738-admin@example.test', 'ZZ738 Admin', 'admin', smoke, org, 'email' FROM fx;
-- returns NULL when revived, else 'SQLSTATE: message' so a conflict is told apart from any other refusal by its code
CREATE FUNCTION pg_temp.revive(p_id uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '73800000-0000-0000-0000-000000000101', 'role', 'authenticated')::text, true);
  EXECUTE 'set local role authenticated';
  PERFORM public.admin_correct_booking(p_id, '{"status": "Confirmed"}'::jsonb, 'ZNLY-738 test: revive a cancelled booking');
  EXECUTE 'reset role';
  -- leave no admin identity behind: the claims and app.admin_correction would otherwise make the later guard checks (T738-14) skip availability
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('app.admin_correction', 'off', true);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ': ' || SQLERRM;   -- the role switch is undone with the failed block
END $$;
-- a cancelled booking (main p_main p_s..p_e) with one companion row (p_comp, p_cs..p_ce), written as stored history (triggers off, like T17)
CREATE FUNCTION pg_temp.cancelled_with_companion(p_d date, p_main uuid, p_s time, p_e time, p_comp uuid, p_cs time, p_ce time) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := gen_random_uuid();
BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.bookings (id, branch_id, service_id, therapist_id, customer_name, customer_phone, booking_number, date, start_time, end_time, status, payment_status,
    base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot, start_datetime, end_datetime)
  SELECT v, smoke, svc, p_main, 'Zz 738 Revive2', '+9779800073805', 'BK-ZZ-738-' || v, p_d, p_s, p_e, 'Cancelled', 'unpaid', 1000, 0, 1000, 'Zz 738', 60, 1000,
    (p_d + p_s) AT TIME ZONE 'Asia/Kathmandu', (p_d + p_e) AT TIME ZONE 'Asia/Kathmandu' FROM fx;
  INSERT INTO public.booking_therapists (booking_id, therapist_id, start_time, end_time) VALUES (v, p_comp, p_cs, p_ce);
  SET LOCAL session_replication_role = origin;
  RETURN v;
END $$;
DO $$ DECLARE f fx; e text; d date; x uuid; k text; v uuid; BEGIN
  SELECT * INTO f FROM fx;
  d := f.d + 5;
  FOREACH k IN ARRAY ARRAY['plain', 'extended', 'in-progress+paid'] LOOP
    d := d + 1;
    x := gen_random_uuid();
    INSERT INTO public.bookings (id, branch_id, service_id, therapist_id, customer_name, customer_phone, booking_number, date, start_time, end_time, status, payment_status,
      base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot)
    VALUES (x, f.smoke, f.svc, f.asha, 'Zz 738 Combo', '+9779800073801', 'BK-ZZ-738-' || x, d, '10:00', '12:00', 'Confirmed', 'unpaid', 2000, 0, 2000, 'Zz 738', 120, 2000);
    INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, display_order, date, start_time, end_time)
    VALUES (x, f.svc, f.asha, 0, d, '10:00', '11:00'), (x, f.svc, f.bina, 1, d, '11:00', '12:00');
    IF k = 'extended' THEN      -- the desk extends step 2 to 12:30: only the extension overlaps the 12:00 companion below
      UPDATE public.booking_combo_items SET end_time = '12:30', end_datetime = (d + time '12:30') AT TIME ZONE 'Asia/Kathmandu' WHERE booking_id = x AND therapist_id = f.bina;
    ELSIF k = 'in-progress+paid' THEN
      ALTER TABLE public.bookings DISABLE TRIGGER trg_bookings_no_future_status;
      UPDATE public.bookings SET status = 'In-Progress', payment_status = 'paid' WHERE id = x;
      ALTER TABLE public.bookings ENABLE TRIGGER trg_bookings_no_future_status;
    END IF;
    -- staggered companion: the booking is Cara 11:30-12:30, Bina's companion row only 11:30-12:00 (12:00-12:30 for 'extended')
    v := pg_temp.cancelled_with_companion(d, f.cara, '11:30', '12:30', f.bina, CASE k WHEN 'extended' THEN '12:00' ELSE '11:30' END::time, CASE k WHEN 'extended' THEN '12:30' ELSE '12:00' END::time);
    e := pg_temp.revive(v);
    PERFORM pg_temp.rec('T738-18-' || k, 'admin status-only revival, companion Bina inside step 2 of a ' || k || ' combo -> THERAPIST_CONFLICT, still cancelled',
      e LIKE '23P01: THERAPIST_CONFLICT%' AND (SELECT status FROM public.bookings WHERE id = v) = 'Cancelled', e);
    -- control: the same booking with the companion outside the step revives
    v := pg_temp.cancelled_with_companion(d, f.cara, '13:00', '14:00', f.bina, '13:00', '14:00');
    e := pg_temp.revive(v);
    PERFORM pg_temp.rec('T738-18-' || k || '-ok', 'control: companion outside the step -> revived by the admin',
      e IS NULL AND (SELECT status FROM public.bookings WHERE id = v) = 'Confirmed', e);
  END LOOP;
  -- a cancelled combo frees its step person: the same revival is fine
  UPDATE public.bookings SET status = 'Cancelled' WHERE id = x;
  v := pg_temp.cancelled_with_companion(d, f.cara, '11:30', '12:30', f.bina, '11:30', '12:00');
  e := pg_temp.revive(v);
  PERFORM pg_temp.rec('T738-18-cancelled', 'control: the combo is cancelled, so the companion revival is fine', e IS NULL, e);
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

-- T15: the "Any" search (ZNLY-748/757) sees the combo's second-step person as busy: the day read and create agree.
-- Own branch, two people only (Asha, Bina), a marketplace-enabled org. Combo 10:00 = Asha main 10-12, step 1 Asha 10-11, step 2 Bina 11-12.
-- A 60-min Any visit at 11:00 is open only if Asha is free (Bina is busy on step 2). Without b2 Bina looked free, so with Asha busy 11:00 was wrongly offered and booked.
CREATE FUNCTION pg_temp.any_try(p_slug text, p_br uuid, p_d date, p_t time, p_rows jsonb) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE res jsonb;
BEGIN
  BEGIN
    res := public.public_create_visit(p_slug, p_br, p_d, p_t, p_rows, jsonb_build_object('full_name', 'Zz 738 guest', 'email', 'zz738@example.com', 'phone', '9800073802', 'gender', 'Female'),
                                      NULL, NULL, gen_random_uuid());
    RAISE EXCEPTION 'undo' USING ERRCODE = 'P0902';   -- written, read back, undone: the next probe sees the same day
  EXCEPTION WHEN SQLSTATE 'P0902' THEN NULL;
  END;
  RETURN res;
END $f$;
DO $$ DECLARE f fx; br uuid := gen_random_uuid(); a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid();
  rows1 jsonb; times text[]; res jsonb; t text; offered boolean; created boolean; BEGIN
  SELECT * INTO f FROM fx;
  UPDATE public.organizations SET marketplace_booking_enabled = true, is_active = true WHERE id = f.org;
  INSERT INTO public.branches (id, org_id, name, advance_booking_days) VALUES (br, f.org, 'Zz 738 any', 365);
  INSERT INTO public.rooms (branch_id, name, capacity) SELECT br, 'Zz 738 room ' || g, 1 FROM generate_series(1, 4) g;
  INSERT INTO public.therapists (id, org_id, branch_id, name, gender, show_online) VALUES (a, f.org, br, 'Zz 738 Asha2', 'Female', true), (b, f.org, br, 'Zz 738 Bina2', 'Female', true);
  INSERT INTO public.bookings (id, branch_id, service_id, therapist_id, customer_name, customer_phone, booking_number, date, start_time, end_time, status, payment_status,
    base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot)
  VALUES (c, br, f.svc, a, 'Zz 738 Combo', '+9779800073801', 'BK-ZZ-738-' || c, f.d, '10:00', '12:00', 'Confirmed', 'unpaid', 2000, 0, 2000, 'Zz 738', 120, 2000);
  INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, display_order, date, start_time, end_time)
  VALUES (c, f.svc, a, 0, f.d, '10:00', '11:00'), (c, f.svc, b, 1, f.d, '11:00', '12:00');
  rows1 := jsonb_build_array(jsonb_build_object('service_id', f.svc));
  times := COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(public.public_get_open_any_times(f.slug, br, f.d, rows1, 30)->'times') x), '{}');
  FOREACH t IN ARRAY ARRAY['10:00', '11:00', '11:30', '12:00'] LOOP
    res := pg_temp.any_try(f.slug, br, f.d, t::time, rows1);
    offered := t = ANY (times); created := COALESCE((res->>'success')::boolean, false);
    PERFORM pg_temp.rec('T738-15-' || t, 'Any: the day read and create agree at ' || t, offered = created, 'offered=' || offered || ' created=' || created || ' ' || COALESCE(res->>'error_code', ''));
  END LOOP;
  PERFORM pg_temp.rec('T738-15a', 'Any: 11:00 is open while Asha is free (Bina is busy on step 2, Asha takes it)', '11:00' = ANY (times), array_to_string(times, ','));
  -- the insert trims a booking to its service length, so the combo's main row is 10-11 here; now Asha is also busy 11-12 (a plain booking): only Bina's step could still look free
  INSERT INTO public.bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, booking_number, date, start_time, end_time, status, payment_status,
    base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot)
  VALUES (br, f.svc, a, 'Zz 738 Plain', '+9779800073801', 'BK-ZZ-738-P' || c, f.d, '11:00', '12:00', 'Confirmed', 'unpaid', 1000, 0, 1000, 'Zz 738', 60, 1000);
  times := COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(public.public_get_open_any_times(f.slug, br, f.d, rows1, 30)->'times') x), '{}');
  res := pg_temp.any_try(f.slug, br, f.d, '11:00', rows1);
  PERFORM pg_temp.rec('T738-15c', 'Any: Asha busy 11-12, Bina busy on step 2 -> 11:00 hidden by the read AND refused by create',
    NOT ('11:00' = ANY (times)) AND NOT COALESCE((res->>'success')::boolean, false) AND res->>'error_code' = 'ANY_CAPACITY_FULL', array_to_string(times, ',') || ' ' || COALESCE(res->>'error_code', 'created'));
  PERFORM pg_temp.rec('T738-15b', 'Any: 10:00 (Bina free 10-11) and 12:00 (both free) stay open', '10:00' = ANY (times) AND '12:00' = ANY (times), array_to_string(times, ','));
END $$;

-- T19 (CodeRabbit PR #633): the Any search at branch B sees a person's combo step at ANOTHER branch (A). P is B's only person; at A she is step 2 of a combo.
-- Days d+20.. ; for each kind the read and create agree, the step time is hidden/refused and the times around it stay open.
DO $$ DECLARE f fx; brA uuid := gen_random_uuid(); brB uuid := gen_random_uuid(); p uuid := gen_random_uuid(); q uuid := gen_random_uuid();
  rows1 jsonb; times text[]; res jsonb; k text; d date; x uuid; bd date; BEGIN
  SELECT * INTO f FROM fx;
  UPDATE public.organizations SET marketplace_booking_enabled = true, is_active = true, enforce_staff_availability = false WHERE id = f.org;
  INSERT INTO public.branches (id, org_id, name, advance_booking_days) VALUES (brA, f.org, 'Zz 738 A', 365), (brB, f.org, 'Zz 738 B', 365);
  INSERT INTO public.rooms (branch_id, name, capacity) SELECT b, 'Zz 738 room ' || g, 1 FROM generate_series(1, 4) g, (VALUES (brA), (brB)) v(b);
  INSERT INTO public.therapists (id, org_id, branch_id, name, gender, show_online) VALUES (p, f.org, brB, 'Zz 738 P', 'Female', true), (q, f.org, brA, 'Zz 738 Q', 'Female', true);
  rows1 := jsonb_build_array(jsonb_build_object('service_id', f.svc));
  d := f.d + 20;
  FOREACH k IN ARRAY ARRAY['plain', 'extended', 'in-progress+paid', 'next-day step', 'cancelled'] LOOP
    d := d + 2;
    bd := CASE WHEN k = 'next-day step' THEN d - 1 ELSE d END;   -- next-day: the booking is dated the day before, its step 2 falls on d
    x := gen_random_uuid();
    INSERT INTO public.bookings (id, branch_id, service_id, therapist_id, customer_name, customer_phone, booking_number, date, start_time, end_time, status, payment_status,
      base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot)
    VALUES (x, brA, f.svc, q, 'Zz 738 Combo', '+9779800073801', 'BK-ZZ-738-' || x, bd, '10:00', '12:00', 'Confirmed', 'unpaid', 2000, 0, 2000, 'Zz 738', 120, 2000);
    INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, display_order, date, start_time, end_time)
    VALUES (x, f.svc, q, 0, bd, '10:00', '11:00'), (x, f.svc, p, 1, d, '11:00', '12:00');
    IF k = 'extended' THEN
      UPDATE public.booking_combo_items SET end_time = '12:30', end_datetime = (d + time '12:30') AT TIME ZONE 'Asia/Kathmandu' WHERE booking_id = x AND therapist_id = p;
    ELSIF k = 'in-progress+paid' THEN
      ALTER TABLE public.bookings DISABLE TRIGGER trg_bookings_no_future_status;
      UPDATE public.bookings SET status = 'In-Progress', payment_status = 'paid' WHERE id = x;
      ALTER TABLE public.bookings ENABLE TRIGGER trg_bookings_no_future_status;
    ELSIF k = 'cancelled' THEN
      UPDATE public.bookings SET status = 'Cancelled' WHERE id = x;
    END IF;
    times := COALESCE((SELECT array_agg(t) FROM jsonb_array_elements_text(public.public_get_open_any_times(f.slug, brB, d, rows1, 30)->'times') t), '{}');
    res := pg_temp.any_try(f.slug, brB, d, '11:00', rows1);
    IF k = 'cancelled' THEN
      PERFORM pg_temp.rec('T738-19-' || k, 'control: a cancelled combo at A frees P: 11:00 at B offered and booked',
        '11:00' = ANY (times) AND (res->>'success')::boolean, array_to_string(times, ',') || ' ' || COALESCE(res->>'error_code', 'created'));
    ELSE
      PERFORM pg_temp.rec('T738-19-' || k, 'P on step 2 at A (' || k || '): B''s Any read hides 10:30 and 11:00, create refuses 11:00',
        NOT ('11:00' = ANY (times)) AND NOT ('10:30' = ANY (times)) AND res->>'error_code' = 'ANY_CAPACITY_FULL',
        array_to_string(times, ',') || ' ' || COALESCE(res->>'error_code', 'created'));
      PERFORM pg_temp.rec('T738-19-' || k || '-ok', 'control: 10:00 and ' || CASE k WHEN 'extended' THEN '12:30' ELSE '12:00' END || ' stay open at B',
        '10:00' = ANY (times) AND CASE k WHEN 'extended' THEN '12:30' ELSE '12:00' END = ANY (times)
          AND (k <> 'extended' OR NOT ('12:00' = ANY (times))), array_to_string(times, ','));
    END IF;
  END LOOP;
END $$;

-- T14: with staff availability ON the repro is refused too (OVERLAP, by therapist_unavailable_ranges), so enforce_booking_therapist_guards needs no change
UPDATE public.organizations SET enforce_staff_availability = true WHERE id = (SELECT org FROM fx);
UPDATE public.bookings SET status = 'Confirmed' WHERE id = (SELECT id FROM c1);
DO $$ DECLARE f fx; e text; BEGIN
  SELECT * INTO f FROM fx;
  DELETE FROM public.bookings WHERE customer_name = 'Zz 738 Guest' AND therapist_id = f.bina AND start_time = '11:00';
  e := pg_temp.plain(f.bina, '11:00', '12:00');
  PERFORM pg_temp.rec('T738-14', 'availability enforced: refused by the existing guard (OVERLAP)', e LIKE 'OVERLAP%', e);
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
