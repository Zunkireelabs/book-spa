-- ZNLY-583: tests for migration 484 (a room holds up to its capacity, combo steps included, by one counting rule). EVERYTHING ROLLS BACK.
--   Real runner: scripts/ci/db-up.sh + scripts/ci/run-db-tests.sh (uses supabase/tests/fixtures/qc-tenants.sql). Last line: FAILS: 0.
-- Rule: each combo line holds one place in its room for its own window; a booking with lines in a room counts through them, not its row;
--   a line never counts its own parent; sibling lines count. Other bookings and booking_therapists overrides count as before.
-- Cases: R1 1-bed refuses two concurrent lines; R2 1-bed takes two sequential lines (refused before 484: the parent counted);
--   R3 2-bed takes two concurrent lines, R4 refuses a third; R5/R6 a separate booking and a full combo can't share a full room, either order;
--   R7 a line in another room than its parent blocks that room for others; R8 a booking + one line fill a 2-bed exactly.
--   O1..O3 online (anon, one INSERT, migration 481): own lines over capacity -> COMBO_ROOM_FULL, room taken by others -> ROOM_AT_CAPACITY,
--   both leave nothing; a fitting combo saves. I1 golden: for bookings without combo lines the count equals the old trigger counts.
-- Fixtures: QC Spa Main (qc-tenants.sql). Rooms made here: r1 (1 place), r2 (2 places). Parts p1 60 min, p2 30 min. Staff overlap allowed
--   for the whole test so only rooms are tested.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;
\ir old-bodies/znly-583-old-counts.sql

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

CREATE TEMP TABLE fx AS SELECT gen_random_uuid() AS a, gen_random_uuid() AS combo, gen_random_uuid() AS p1, gen_random_uuid() AS p2,
  gen_random_uuid() AS r1, gen_random_uuid() AS r2, '2027-01-05'::date AS d,
  'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, '00000000-0000-0000-0000-000000000001'::uuid AS org;
GRANT SELECT ON fx TO anon, service_role;
GRANT ALL ON res TO anon, service_role;

UPDATE public.organizations SET allow_staff_overlap = true WHERE id = (SELECT org FROM fx);
INSERT INTO public.rooms (id, branch_id, name, capacity)
  SELECT r1, smoke, 'Zz 583 single', 1 FROM fx UNION ALL SELECT r2, smoke, 'Zz 583 couples', 2 FROM fx;
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr, is_combo)
  SELECT combo, org, 'Zz 583 combo', 90, 3000, true FROM fx
  UNION ALL SELECT p1, org, 'Zz 583 part one', 60, 1000, false FROM fx
  UNION ALL SELECT p2, org, 'Zz 583 part two', 30, 800, false FROM fx;
INSERT INTO public.combo_package_components (combo_service_id, service_id, display_order) SELECT combo, p1, 0 FROM fx UNION ALL SELECT combo, p2, 1 FROM fx; -- ZNLY-611: an online combo needs steps
INSERT INTO public.therapists (id, org_id, branch_id, name, gender, is_active, is_service_staff, show_online)
  SELECT a, org, smoke, 'Zz 583 A', 'Female', true, true, true FROM fx;
INSERT INTO public.therapist_working_hours (therapist_id, branch_id, day_of_week, start_time, end_time, is_day_off)
  SELECT a, smoke, dow, '08:00', '22:00', false FROM fx, generate_series(0, 6) dow;
INSERT INTO public.service_therapists (service_id, therapist_id) SELECT s, a FROM fx, unnest(ARRAY[combo, p1, p2]) s;

CREATE FUNCTION pg_temp.counts() RETURNS text LANGUAGE sql SECURITY DEFINER AS
$$ SELECT (SELECT count(*) FROM public.bookings) || '/' || (SELECT count(*) FROM public.booking_combo_items) || '/' ||
          (SELECT count(*) FROM public.booking_therapists) $$;

-- Staff path, as createComboBookingItems writes it: the booking (in p_parent_room) then its lines. lines = [[service, room, start], ...].
-- Returns the error text, NULL when it saved. The EXCEPTION block undoes the whole try, like a refused request.
CREATE FUNCTION pg_temp.staff_combo(p_parent_room uuid, p_start time, p_lines jsonb) RETURNS text LANGUAGE plpgsql AS
$$ DECLARE f fx; v_id uuid; BEGIN
  SELECT * INTO f FROM fx;
  INSERT INTO public.bookings (branch_id, service_id, therapist_id, room_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by)
  SELECT f.smoke, f.combo, f.a, p_parent_room, 'Zz 583 Staff', '+9779800058301', f.d, p_start, 3000, 0,
         (SELECT id FROM public.users WHERE org_id = f.org AND is_active LIMIT 1)
  RETURNING id INTO v_id;
  INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, room_id, display_order, date, start_time, commission_weight, base_share_amount)
  SELECT v_id, (e->>0)::uuid, NULL, NULLIF(e->>1, '')::uuid, (o - 1)::int, f.d, (e->>2)::time, 1, 0
    FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS x(e, o);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ' ' || SQLERRM;
END $$;
-- A plain (non-combo) staff booking of part one in p_room.
CREATE FUNCTION pg_temp.plain(p_room uuid, p_start time) RETURNS text LANGUAGE plpgsql AS
$$ DECLARE f fx; BEGIN
  SELECT * INTO f FROM fx;
  INSERT INTO public.bookings (branch_id, service_id, therapist_id, room_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by)
  SELECT f.smoke, f.p1, f.a, p_room, 'Zz 583 Plain', '+9779800058302', f.d, p_start, 1000, 0,
         (SELECT id FROM public.users WHERE org_id = f.org AND is_active LIMIT 1);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ' ' || SQLERRM;
END $$;
CREATE FUNCTION pg_temp.j(VARIADIC p text[]) RETURNS jsonb LANGUAGE sql AS $$ SELECT to_jsonb(p) $$;

DO $$ DECLARE f fx; e text; BEGIN
  SELECT * INTO f FROM fx;
  e := pg_temp.staff_combo(f.r1, '09:00', jsonb_build_array(pg_temp.j(f.p1::text, f.r1::text, '09:00'), pg_temp.j(f.p2::text, f.r1::text, '09:00')));
  PERFORM pg_temp.rec('R1', '1-place room: two concurrent lines -> ROOM_AT_CAPACITY', e LIKE '%ROOM_AT_CAPACITY:%', e);
  e := pg_temp.staff_combo(f.r1, '11:00', jsonb_build_array(pg_temp.j(f.p1::text, f.r1::text, '11:00'), pg_temp.j(f.p2::text, f.r1::text, '12:00')));
  PERFORM pg_temp.rec('R2', '1-place room: two sequential lines -> saved (the parent no longer counts against its lines)', e IS NULL, e);
  e := pg_temp.staff_combo(f.r2, '09:00', jsonb_build_array(pg_temp.j(f.p1::text, f.r2::text, '09:00'), pg_temp.j(f.p2::text, f.r2::text, '09:00')));
  PERFORM pg_temp.rec('R3', '2-place room: two concurrent lines -> saved', e IS NULL, e);
  e := pg_temp.staff_combo(f.r2, '13:00', jsonb_build_array(pg_temp.j(f.p1::text, f.r2::text, '13:00'), pg_temp.j(f.p2::text, f.r2::text, '13:00'),
                                                           pg_temp.j(f.p2::text, f.r2::text, '13:00')));
  PERFORM pg_temp.rec('R4', '2-place room: three concurrent lines -> ROOM_AT_CAPACITY', e LIKE '%ROOM_AT_CAPACITY:%', e);
  e := pg_temp.plain(f.r2, '09:00');
  PERFORM pg_temp.rec('R5', 'combo with 2 concurrent lines fills the 2-place room -> separate booking refused', e LIKE '%ROOM_AT_CAPACITY:%', e);
  e := pg_temp.plain(f.r2, '15:00');
  PERFORM pg_temp.rec('R6a', 'separate booking in the 2-place room -> saved', e IS NULL, e);
  e := pg_temp.staff_combo(f.r2, '15:00', jsonb_build_array(pg_temp.j(f.p1::text, f.r2::text, '15:00'), pg_temp.j(f.p2::text, f.r2::text, '15:00')));
  PERFORM pg_temp.rec('R6b', '...then a combo needing both places at that time -> ROOM_AT_CAPACITY', e LIKE '%ROOM_AT_CAPACITY:%', e);
  e := pg_temp.staff_combo(NULL, '17:00', jsonb_build_array(pg_temp.j(f.p1::text, NULL, '17:00'), pg_temp.j(f.p2::text, f.r1::text, '17:00')));
  PERFORM pg_temp.rec('R7a', 'a line in a room its parent is not in -> saved', e IS NULL, e);
  e := pg_temp.plain(f.r1, '17:00');
  PERFORM pg_temp.rec('R7b', '...and it blocks that 1-place room for a separate booking', e LIKE '%ROOM_AT_CAPACITY:%', e);
  e := pg_temp.plain(f.r1, '17:30');
  PERFORM pg_temp.rec('R7c', '...only for the line''s own window (17:00-17:30)', e IS NULL, e);
  e := pg_temp.staff_combo(f.r2, '15:30', jsonb_build_array(pg_temp.j(f.p2::text, f.r2::text, '15:30')));
  PERFORM pg_temp.rec('R8', 'separate booking + one line fill the 2-place room exactly -> saved', e IS NULL, e);
END $$;

-- Online (anon), one INSERT (migration 481). Lines carry a room (the customer page sends none today; the RPC takes one).
CREATE FUNCTION pg_temp.items(p jsonb) RETURNS jsonb LANGUAGE sql AS
$$ SELECT jsonb_agg(jsonb_build_object('component_id', NULL, 'service_id', e->>0, 'therapist_id', NULL, 'room_id', e->>1,
                                       'display_order', o - 1, 'date', (SELECT d FROM fx), 'start_time', e->>2) ORDER BY o)
   FROM jsonb_array_elements(p) WITH ORDINALITY AS x(e, o) $$;
CREATE FUNCTION pg_temp.ins(p_items jsonb, p_start time) RETURNS text LANGUAGE plpgsql AS
$$ BEGIN
  INSERT INTO public.bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, base_amount,
                               discount_amount, created_by, client_request_id, combo_items_request)
  SELECT fx.smoke, fx.combo, fx.a, 'Zz 583 Online', '+9779800058303', fx.d, p_start, 3000, 0, NULL, gen_random_uuid(), p_items FROM fx;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ' ' || SQLERRM;
END $$;

SET ROLE anon;
DO $$ DECLARE f fx; e text; before text; BEGIN
  SELECT * INTO f FROM fx;
  before := pg_temp.counts();
  e := pg_temp.ins(pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.r1::text, '19:00'), pg_temp.j(f.p2::text, f.r1::text, '19:00'))), '19:00');
  PERFORM pg_temp.rec('O1', 'online: own concurrent lines over a 1-place room -> COMBO_ROOM_FULL', e LIKE '%COMBO_ROOM_FULL:%', e);
  e := pg_temp.ins(pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.r2::text, '15:00'), pg_temp.j(f.p2::text, f.r2::text, '15:00'))), '15:00');
  PERFORM pg_temp.rec('O2', 'online: fits the room alone, but others hold a place -> ROOM_AT_CAPACITY', e LIKE '%ROOM_AT_CAPACITY:%', e);
  PERFORM pg_temp.rec('O-none', 'online refusals left 0 bookings / lines / booking_therapists', pg_temp.counts() = before, before || ' -> ' || pg_temp.counts());
  e := pg_temp.ins(pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.r2::text, '19:00'), pg_temp.j(f.p2::text, f.r2::text, '19:00'))), '19:00');
  PERFORM pg_temp.rec('O3', 'online: two concurrent lines in the 2-place room -> saved', e IS NULL, e);
END $$;
RESET ROLE;

-- I1 golden: every booking window of the branch x every room of the branch. Where the room has no combo line the new count equals both
-- old trigger counts; where it has, it differs only by the combo lines (new = old - parents counted by row + lines).
DO $$ DECLARE f fx; n int; d1 int; d2 int; BEGIN
  SELECT * INTO f FROM fx;
  WITH probes AS (
    SELECT r.id AS room, b.start_datetime s, b.end_datetime e, b.id AS bk
      FROM public.bookings b JOIN public.rooms r ON r.branch_id = b.branch_id
     WHERE b.branch_id = f.smoke AND b.start_datetime IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.booking_combo_items c WHERE c.room_id = r.id))
  SELECT count(*), count(*) FILTER (WHERE pg_temp.znly583_old_booking(room, s, e, bk) <> public._room_places_used(room, s, e, bk)),
         count(*) FILTER (WHERE pg_temp.znly583_old_bt(room, s, e, bk) <> public._room_places_used(room, s, e, bk))
    INTO n, d1, d2 FROM probes;
  PERFORM pg_temp.rec('I1', 'rooms without combo lines: new count = old booking and old booking_therapists counts', n > 0 AND d1 = 0 AND d2 = 0,
    n || ' probes, ' || d1 || ' / ' || d2 || ' differ');
END $$;

DO $$ BEGIN
  PERFORM pg_temp.rec('G1', 'grants unchanged: anon/authenticated EXECUTE public_create_combo_booking_items',
    has_function_privilege('anon', 'public.public_create_combo_booking_items(uuid, jsonb)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.public_create_combo_booking_items(uuid, jsonb)', 'EXECUTE'), '');
  PERFORM pg_temp.rec('G2', 'excl_combo_item_room_overlap gone, line room index present, 484 recorded',
    NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'excl_combo_item_room_overlap')
    AND to_regclass('public.idx_booking_combo_items_room_start') IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '484'), '');
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
