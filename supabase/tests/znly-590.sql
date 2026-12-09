-- ZNLY-590: tests for migration 487 (a STAFF combo booking and its lines save in ONE statement). EVERYTHING ROLLS BACK.
--   Real runner: scripts/ci/db-up.sh + scripts/ci/run-db-tests.sh (uses supabase/tests/fixtures/qc-tenants.sql). Last line: FAILS: 0.
-- Cases: A1 staff combo saves in one INSERT: N lines, base_amount = sum of the lines' own prices (a client amount is never read)
--   A2 golden: the lines + booking amounts equal what the old client wrote (booking, then lines priced per line, then base_amount), column for column
--   B1 line refused (1-place room, concurrent lines) -> no booking / lines / booking_therapists left   B2 same staff on two overlapping lines -> refused, nothing left
--   B3 room taken by another booking -> ROOM_AT_CAPACITY from the line guard, nothing left
--   C1 off-shift line without a reason -> refused, nothing left   C2 with a reason -> saved, lines' reason cleared afterwards
--   D1 staff of ANOTHER org cannot write a booking + lines into this branch   D2 created_by of another user -> refused   D3 empty lines -> refused
--   F1/F2 a direct call of the writer (as /rpc would) on an existing booking is refused and changes nothing   G1/G2 a step with no price is refused (staff, online)
--   E1 online (anon) insert unchanged: saves with N lines   E2 online refusal leaves nothing   E3 online insert cannot carry an override reason onto lines
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

CREATE TEMP TABLE fx AS SELECT gen_random_uuid() AS a, gen_random_uuid() AS b, gen_random_uuid() AS combo, gen_random_uuid() AS p1, gen_random_uuid() AS p2,
  gen_random_uuid() AS r1, gen_random_uuid() AS r2, '2027-02-02'::date AS d,
  'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, '00000000-0000-0000-0000-000000000001'::uuid AS org,
  'a0000000-0000-0000-0000-0000000000a1'::uuid AS admin, 'a578cb4d-03da-471a-aa1a-deb9716f4600'::uuid AS other_admin;
GRANT SELECT ON fx TO anon, authenticated, service_role;
GRANT ALL ON res TO anon, authenticated, service_role;

UPDATE public.organizations SET allow_staff_overlap = false WHERE id = (SELECT org FROM fx);
INSERT INTO public.rooms (id, branch_id, name, capacity) SELECT r1, smoke, 'Zz 590 single', 1 FROM fx UNION ALL SELECT r2, smoke, 'Zz 590 double', 2 FROM fx;
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr, is_combo)
  SELECT combo, org, 'Zz 590 combo', 90, 100, true FROM fx
  UNION ALL SELECT p1, org, 'Zz 590 part one', 60, 1000, false FROM fx
  UNION ALL SELECT p2, org, 'Zz 590 part two', 30, 800, false FROM fx;
INSERT INTO public.combo_package_components (combo_service_id, service_id, display_order) SELECT combo, p1, 0 FROM fx UNION ALL SELECT combo, p2, 1 FROM fx; -- ZNLY-611: an online combo needs steps
INSERT INTO public.therapists (id, org_id, branch_id, name, gender, is_active, is_service_staff, show_online)
  SELECT a, org, smoke, 'Zz 590 A', 'Female', true, true, true FROM fx UNION ALL SELECT b, org, smoke, 'Zz 590 B', 'Female', true, true, true FROM fx;
INSERT INTO public.therapist_working_hours (therapist_id, branch_id, day_of_week, start_time, end_time, is_day_off)
  SELECT t, smoke, dow, '08:00', '17:00', false FROM fx, unnest(ARRAY[a, b]) t, generate_series(0, 6) dow;
INSERT INTO public.service_therapists (service_id, therapist_id) SELECT s, t FROM fx, unnest(ARRAY[combo, p1, p2]) s, unnest(ARRAY[a, b]) t;

CREATE FUNCTION pg_temp.counts() RETURNS text LANGUAGE sql SECURITY DEFINER AS
$$ SELECT (SELECT count(*) FROM public.bookings) || '/' || (SELECT count(*) FROM public.booking_combo_items) || '/' ||
          (SELECT count(*) FROM public.booking_therapists) $$;
-- lines = [[service, therapist|null, room|null, start], ...] in the shape comboLineItems builds
CREATE FUNCTION pg_temp.items(p jsonb) RETURNS jsonb LANGUAGE sql AS
$$ SELECT jsonb_agg(jsonb_build_object('component_id', NULL, 'service_id', e->>0, 'therapist_id', e->>1, 'room_id', e->>2,
                                       'display_order', o - 1, 'date', COALESCE(current_setting('znly590.d', true), (SELECT d FROM fx)::text), 'start_time', e->>3) ORDER BY o)
   FROM jsonb_array_elements(p) WITH ORDINALITY AS x(e, o) $$;
CREATE FUNCTION pg_temp.j(VARIADIC p text[]) RETURNS jsonb LANGUAGE sql AS $$ SELECT to_jsonb(p) $$;
-- The new staff save: ONE INSERT carrying the lines. Returns the error text, NULL when it saved. The EXCEPTION block undoes the try.
CREATE FUNCTION pg_temp.staff_new(p_user uuid, p_items jsonb, p_start time, p_room uuid, p_ther uuid, p_reason text, p_created_by uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql AS
$$ DECLARE f fx; BEGIN
  SELECT * INTO f FROM fx;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  INSERT INTO public.bookings (branch_id, service_id, therapist_id, room_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount,
                               created_by, combo_items_request, availability_override_reason)
  VALUES (f.smoke, f.combo, p_ther, p_room, 'Zz 590 Staff', '+97798000' || to_char(p_start, 'HH24MI'), f.d, p_start, 100, 0, COALESCE(p_created_by, p_user), p_items, p_reason);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ' ' || SQLERRM;
END $$;
CREATE FUNCTION pg_temp.last_booking(p_phone text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS
$$ SELECT id FROM public.bookings WHERE customer_phone = p_phone $$;
-- Snapshot of a booking's lines + amounts, minus ids and timestamps, for the golden comparison
CREATE FUNCTION pg_temp.shape(p_id uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS
$$ SELECT jsonb_build_object('base', (SELECT base_amount FROM public.bookings WHERE id = p_id), 'final', (SELECT final_amount FROM public.bookings WHERE id = p_id),
  'lines', (SELECT jsonb_agg(to_jsonb(c) - 'id' - 'booking_id' - 'created_at' - 'updated_at' ORDER BY c.display_order) FROM public.booking_combo_items c WHERE c.booking_id = p_id)) $$;
GRANT EXECUTE ON FUNCTION pg_temp.counts(), pg_temp.items(jsonb), pg_temp.j(text[]), pg_temp.staff_new(uuid, jsonb, time, uuid, uuid, text, uuid),
  pg_temp.last_booking(text), pg_temp.shape(uuid) TO authenticated, anon;

-- A2 reference: the OLD way, as stage's createBooking + createComboBookingItems wrote it (as postgres: booking, lines priced per line, base_amount), then removed.
DO $$ DECLARE f fx; v uuid; BEGIN
  SELECT * INTO f FROM fx;
  INSERT INTO public.bookings (branch_id, service_id, therapist_id, room_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by)
  VALUES (f.smoke, f.combo, f.a, f.r2, 'Zz 590 Old', '+9779800059000', f.d, '09:00', 100, 0, f.admin) RETURNING id INTO v;
  INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, room_id, display_order, date, start_time, commission_weight, base_share_amount)
  SELECT v, (e->>0)::uuid, NULLIF(e->>1, '')::uuid, NULLIF(e->>2, '')::uuid, (o - 1)::int, f.d, (e->>3)::time, 1,
         COALESCE(public.service_price_for_therapist((e->>0)::uuid, NULLIF(e->>1, '')::uuid), 0)
    FROM jsonb_array_elements(jsonb_build_array(pg_temp.j(f.p1::text, f.a::text, f.r2::text, '09:00'), pg_temp.j(f.p2::text, f.b::text, f.r2::text, '10:00'))) WITH ORDINALITY AS x(e, o);
  UPDATE public.bookings SET base_amount = (SELECT sum(base_share_amount) FROM public.booking_combo_items WHERE booking_id = v) WHERE id = v;
  CREATE TEMP TABLE old_shape AS SELECT pg_temp.shape(v) AS s; GRANT SELECT ON old_shape TO authenticated;
  DELETE FROM public.booking_combo_items WHERE booking_id = v;
  DELETE FROM public.booking_therapists WHERE booking_id = v;
  DELETE FROM public.bookings WHERE id = v;
END $$;

SET ROLE authenticated;
DO $$ DECLARE f fx; e text; before text; v uuid; sh jsonb; BEGIN
  SELECT * INTO f FROM fx;
  before := pg_temp.counts();
  -- A1 / A2
  e := pg_temp.staff_new(f.admin, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.a::text, f.r2::text, '09:00'), pg_temp.j(f.p2::text, f.b::text, f.r2::text, '10:00'))), '09:00', f.r2, f.a, NULL);
  v := pg_temp.last_booking('+977980000900');
  sh := pg_temp.shape(v);
  PERFORM pg_temp.rec('A1', 'staff combo saves in one INSERT: 2 lines, base = 1000 + 800 (not the combo''s own 100)',
    e IS NULL AND jsonb_typeof(sh->'lines') = 'array' AND jsonb_array_length(sh->'lines') = 2 AND (sh->>'base')::numeric = 1800, COALESCE(e, '') || ' ' || sh::text);
  PERFORM pg_temp.rec('A2', 'golden: lines and amounts equal what the old client wrote, column for column (ids/timestamps aside)',
    sh = (SELECT s FROM old_shape), sh::text || ' vs ' || (SELECT s FROM old_shape)::text);
  -- B1 line refused: both lines in the 1-place room at once
  before := pg_temp.counts();
  e := pg_temp.staff_new(f.admin, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.a::text, f.r1::text, '11:00'), pg_temp.j(f.p2::text, f.b::text, f.r1::text, '11:00'))), '11:00', f.r1, f.a, NULL);
  PERFORM pg_temp.rec('B1', 'two concurrent lines in a 1-place room -> refused, no booking / lines / booking_therapists left', e LIKE '%COMBO_ROOM_FULL:%' AND pg_temp.counts() = before, e || ' ' || before || ' -> ' || pg_temp.counts());
  -- B2 same staff on two overlapping lines (org does not allow overlap)
  e := pg_temp.staff_new(f.admin, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.a::text, f.r2::text, '13:00'), pg_temp.j(f.p2::text, f.a::text, f.r2::text, '13:30'))), '13:00', f.r2, f.a, NULL);
  PERFORM pg_temp.rec('B2', 'same staff on two overlapping lines -> refused (COMBO_STAFF_CLASH), nothing left', e LIKE '%COMBO_STAFF_CLASH:%' AND pg_temp.counts() = before, e);
  -- B3 the room is taken by another booking: fill the 1-place room at 14:00 with a plain booking, then ask for a line there
  INSERT INTO public.bookings (branch_id, service_id, therapist_id, room_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by)
  VALUES (f.smoke, f.p1, f.b, f.r1, 'Zz 590 Plain', '+9779800059002', f.d, '14:00', 1000, 0, f.admin);
  before := pg_temp.counts();
  e := pg_temp.staff_new(f.admin, pg_temp.items(jsonb_build_array(pg_temp.j(f.p2::text, f.a::text, f.r1::text, '14:00'))), '14:00', f.r2, f.a, NULL);
  PERFORM pg_temp.rec('B3', 'a line in a room another booking holds -> ROOM_AT_CAPACITY from the line guard, nothing left', e LIKE '%ROOM_AT_CAPACITY:%' AND pg_temp.counts() = before, e);
END $$;
RESET ROLE;

-- C: the availability override. The tenant enforces staff availability; 16:30 + 60 min runs past A's 17:00 end of shift.
UPDATE public.organizations SET enforce_staff_availability = true WHERE id = (SELECT org FROM fx);
SET ROLE authenticated;
DO $$ DECLARE f fx; e text; before text; v uuid; BEGIN
  SELECT * INTO f FROM fx;
  before := pg_temp.counts();
  e := pg_temp.staff_new(f.admin, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.a::text, f.r2::text, '16:30'))), '16:30', f.r2, f.a, NULL);
  PERFORM pg_temp.rec('C1', 'line past the end of the shift, no reason -> refused, nothing left', e IS NOT NULL AND pg_temp.counts() = before, e);
  e := pg_temp.staff_new(f.admin, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.a::text, f.r2::text, '16:30'))), '16:30', f.r2, f.a, 'Zz 590 owner approved');
  v := pg_temp.last_booking('+977980001630');
  PERFORM pg_temp.rec('C2', 'with a reason -> saved, 1 line, and the lines carry no reason afterwards',
    e IS NULL AND (SELECT count(*) FROM public.booking_combo_items WHERE booking_id = v) = 1
      AND (SELECT count(*) FROM public.booking_combo_items WHERE booking_id = v AND availability_override_reason IS NOT NULL) = 0, COALESCE(e, ''));
END $$;
RESET ROLE;
UPDATE public.organizations SET enforce_staff_availability = false WHERE id = (SELECT org FROM fx);

SET ROLE authenticated;
DO $$ DECLARE f fx; e text; before text; BEGIN
  SELECT * INTO f FROM fx;
  before := pg_temp.counts();
  e := pg_temp.staff_new(f.other_admin, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.a::text, f.r2::text, '15:00'))), '15:00', f.r2, f.a, NULL);
  PERFORM pg_temp.rec('D1', 'a staff of another org cannot write a booking + lines into this branch', e IS NOT NULL AND pg_temp.counts() = before, e);
  e := pg_temp.staff_new(f.admin, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.a::text, f.r2::text, '15:00'))), '15:00', f.r2, f.a, NULL, f.other_admin);
  PERFORM pg_temp.rec('D2', 'created_by of someone else -> refused', e LIKE '%COMBO_NOT_ALLOWED:%' AND pg_temp.counts() = before, e);
  e := pg_temp.staff_new(f.admin, '[]'::jsonb, '15:00', f.r2, f.a, NULL);
  PERFORM pg_temp.rec('D3', 'empty lines -> refused (no bare combo booking)', e LIKE '%COMBO_LINES_MISSING:%' AND pg_temp.counts() = before, e);
  -- F: the writer is not an API: a direct call (what PostgREST /rpc would do) on an existing booking is refused and changes nothing
  DECLARE v uuid; sh0 jsonb; BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', f.admin, 'role', 'authenticated')::text, true);
    v := pg_temp.last_booking('+977980000900');   -- A1's booking (has lines)
    sh0 := pg_temp.shape(v);
    BEGIN
      PERFORM public._combo_write_lines(v, pg_temp.items(jsonb_build_array(pg_temp.j(f.p2::text, f.b::text, f.r2::text, '15:00'))), NULL);
      e := 'NOT REFUSED';
    EXCEPTION WHEN OTHERS THEN e := SQLSTATE || ' ' || SQLERRM; END;
    PERFORM pg_temp.rec('F1', 'direct _combo_write_lines on a booking that has lines -> refused, lines and amounts unchanged', e LIKE '%COMBO_NOT_ALLOWED:%' AND pg_temp.shape(v) = sh0, e);
    v := pg_temp.last_booking('+9779800059002');   -- B3's plain booking (no lines)
    sh0 := pg_temp.shape(v);
    BEGIN
      PERFORM public._combo_write_lines(v, pg_temp.items(jsonb_build_array(pg_temp.j(f.p2::text, f.b::text, f.r2::text, '15:00'))), NULL);
      e := 'NOT REFUSED';
    EXCEPTION WHEN OTHERS THEN e := SQLSTATE || ' ' || SQLERRM; END;
    PERFORM pg_temp.rec('F2', 'direct call on an existing booking with no lines -> refused, nothing written, amount unchanged', e LIKE '%COMBO_NOT_ALLOWED:%' AND pg_temp.shape(v) = sh0, e);
  END;
  -- G1: a step with no price (unknown service) is refused, never saved at 0
  e := pg_temp.staff_new(f.admin, pg_temp.items(jsonb_build_array(pg_temp.j(gen_random_uuid()::text, f.a::text, f.r2::text, '15:00'))), '15:00', f.r2, f.a, NULL);
  PERFORM pg_temp.rec('G1', 'staff: a step with no price -> COMBO_PRICE_MISSING, nothing left', e LIKE '%COMBO_PRICE_MISSING:%' AND pg_temp.counts() = before, e);
END $$;
RESET ROLE;

-- E: online (anon), one INSERT, as 481
CREATE FUNCTION pg_temp.online(p_items jsonb, p_start time, p_room uuid DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS
$$ BEGIN
  INSERT INTO public.bookings (branch_id, service_id, therapist_id, room_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by,
                               client_request_id, combo_items_request)
  SELECT fx.smoke, fx.combo, fx.a, p_room, 'Zz 590 Online', '+9779800059003', current_date + 1, p_start, 100, 0, NULL, gen_random_uuid(), p_items FROM fx;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ' ' || SQLERRM;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.online(jsonb, time, uuid) TO anon;
SELECT set_config('znly590.d', (current_date + 1)::text, true);
SET ROLE anon;
DO $$ DECLARE f fx; e text; before text; v uuid; BEGIN
  SELECT * INTO f FROM fx;
  before := pg_temp.counts();
  e := pg_temp.online(pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, NULL, f.r2::text, '10:00'), pg_temp.j(f.p2::text, NULL, f.r2::text, '11:00'))), '10:00');
  v := pg_temp.last_booking('+9779800059003');
  PERFORM pg_temp.rec('E1', 'online combo saves: 2 lines, base = sum, no override reason on lines', e IS NULL AND (pg_temp.shape(v)->>'base')::numeric = 1800
    AND (SELECT count(*) FROM public.booking_combo_items WHERE booking_id = v AND availability_override_reason IS NOT NULL) = 0, COALESCE(e, ''));
  before := pg_temp.counts();
  e := pg_temp.online(pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, NULL, f.r1::text, '12:00'), pg_temp.j(f.p2::text, NULL, f.r1::text, '12:00'))), '12:00');
  PERFORM pg_temp.rec('E2', 'online refusal (COMBO_ROOM_FULL) leaves nothing', e LIKE '%COMBO_ROOM_FULL:%' AND pg_temp.counts() = before, e);
  e := pg_temp.online(pg_temp.items(jsonb_build_array(pg_temp.j(gen_random_uuid()::text, NULL, f.r2::text, '15:00'))), '15:00');
  PERFORM pg_temp.rec('G2', 'online: a step with no price -> COMBO_PRICE_MISSING, nothing left', e LIKE '%COMBO_PRICE_MISSING:%' AND pg_temp.counts() = before, e);
END $$;
RESET ROLE;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
