-- ZNLY-582: tests for migration 482 (a combo's own lines never clash by copied staff). Local / CI DB. EVERYTHING ROLLS BACK.
--   Real runner: scripts/ci/db-up.sh + scripts/ci/run-db-tests.sh (uses supabase/tests/fixtures/qc-tenants.sql). Last line: FAILS: 0.
-- Rule (the same as comboInheritProblems in src/utils/comboLines.js; cases K1..K5 match src/utils/comboLines.test.js):
--   K1 sequential lines with the same staff save (touching ends never clash). K2 concurrent lines with the copied staff -> COMBO_STAFF_CLASH.
--   K3 the booking allows overlap -> they save. K4 a copied staff who doesn't do a step -> COMBO_STAFF_NOT_ELIGIBLE. K5 a later sequential
--   line is fine; the refusal is the concurrent line. Every refusal leaves nothing (one INSERT, migration 481).
--   Staff path (lines written directly): concurrent same-staff lines still refuse without overlap and save with it (the trigger is unchanged).
--   The professionals list (public_get_bookable_therapists) never offers someone a same-staff step would refuse, and a combo it offers saves.
-- Fixtures: QC Spa Main (qc-tenants.sql). Staff A + B work 09-21. Parts p1 60 min, p2 30 min (A + B), p3 45 min (only B).
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

CREATE TEMP TABLE fx AS SELECT gen_random_uuid() AS a, gen_random_uuid() AS b, gen_random_uuid() AS combo, gen_random_uuid() AS p1,
  gen_random_uuid() AS p2, gen_random_uuid() AS p3, '2027-01-05'::date AS d,
  'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, '00000000-0000-0000-0000-000000000001'::uuid AS org,
  (SELECT slug FROM public.organizations WHERE id = '00000000-0000-0000-0000-000000000001') AS slug;
GRANT SELECT ON fx TO anon, service_role;
GRANT ALL ON res TO anon, service_role;

UPDATE public.organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"show_staff_selection": true}', allow_staff_overlap = false
  WHERE id = (SELECT org FROM fx);
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr, is_combo)
  SELECT combo, org, 'Zz 582 combo', 105, 3000, true FROM fx
  UNION ALL SELECT p1, org, 'Zz 582 part one', 60, 1000, false FROM fx
  UNION ALL SELECT p2, org, 'Zz 582 part two', 30, 800, false FROM fx
  UNION ALL SELECT p3, org, 'Zz 582 part three', 45, 500, false FROM fx;
INSERT INTO public.therapists (id, org_id, branch_id, name, gender, is_active, is_service_staff, show_online)
  SELECT a, org, smoke, 'Zz 582 A', 'Female', true, true, true FROM fx
  UNION ALL SELECT b, org, smoke, 'Zz 582 B', 'Female', true, true, true FROM fx;
INSERT INTO public.therapist_working_hours (therapist_id, branch_id, day_of_week, start_time, end_time, is_day_off)
  SELECT t, smoke, dow, '09:00', '21:00', false FROM fx, unnest(ARRAY[a, b]) t, generate_series(0, 6) dow;
INSERT INTO public.service_therapists (service_id, therapist_id)
  SELECT s, t FROM fx, unnest(ARRAY[combo, p1, p2]) s, unnest(ARRAY[a, b]) t
  UNION ALL SELECT p3, b FROM fx;
-- the combo as configured: part one, part three (both "same staff"); part two runs alongside part one with its own staff
INSERT INTO public.combo_package_components (combo_service_id, service_id, display_order, default_timing, default_same_staff)
  SELECT combo, p1, 0, 'sequential', true FROM fx
  UNION ALL SELECT combo, p2, 1, 'concurrent', false FROM fx
  UNION ALL SELECT combo, p3, 2, 'sequential', true FROM fx;

-- items: [[service, staff, start], ...] in the shape comboLineItems sends (display_order = position)
CREATE FUNCTION pg_temp.items(p jsonb) RETURNS jsonb LANGUAGE sql AS
$$ SELECT jsonb_agg(jsonb_build_object('component_id', NULL, 'service_id', e->>0, 'therapist_id', e->>1, 'room_id', NULL,
                                       'display_order', o - 1, 'date', (SELECT d FROM fx), 'start_time', e->>2) ORDER BY o)
   FROM jsonb_array_elements(p) WITH ORDINALITY AS x(e, o) $$;
-- ins(staff, items, start): the customer page's INSERT (anon). Returns the error text, NULL when it succeeded.
CREATE FUNCTION pg_temp.ins(p_staff uuid, p_items jsonb, p_start time) RETURNS text LANGUAGE plpgsql AS
$$ BEGIN
  INSERT INTO public.bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, base_amount,
                               discount_amount, created_by, client_request_id, combo_items_request)
  SELECT fx.smoke, fx.combo, p_staff, 'Zz 582 Test', '+9779800058201', fx.d, p_start, 3000, 0, NULL, gen_random_uuid(), p_items FROM fx;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ' ' || SQLERRM;
END $$;
CREATE FUNCTION pg_temp.counts() RETURNS text LANGUAGE sql SECURITY DEFINER AS
$$ SELECT (SELECT count(*) FROM public.bookings) || '/' || (SELECT count(*) FROM public.booking_combo_items) || '/' ||
          (SELECT count(*) FROM public.booking_therapists) $$;
CREATE FUNCTION pg_temp.j(VARIADIC p text[]) RETURNS jsonb LANGUAGE sql AS $$ SELECT to_jsonb(p) $$;

SET ROLE anon;
DO $$ DECLARE f fx; e text; before text; BEGIN
  SELECT * INTO f FROM fx;
  -- K1: A on part one 10:00-11:00 then part two 11:00-11:30: touching ends, saves
  e := pg_temp.ins(f.a, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.a::text, '10:00'), pg_temp.j(f.p2::text, f.a::text, '11:00'))), '10:00');
  PERFORM pg_temp.rec('K1', 'sequential lines, same copied staff -> saved', e IS NULL, e);
  before := pg_temp.counts();
  -- K2: both at 13:00 with A -> COMBO_STAFF_CLASH, nothing left
  e := pg_temp.ins(f.a, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.a::text, '13:00'), pg_temp.j(f.p2::text, f.a::text, '13:00'))), '13:00');
  PERFORM pg_temp.rec('K2', 'concurrent lines, same copied staff -> COMBO_STAFF_CLASH', e LIKE '%COMBO_STAFF_CLASH:%', e);
  -- K4: A copied onto part three, which only B does -> COMBO_STAFF_NOT_ELIGIBLE
  e := pg_temp.ins(f.a, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.a::text, '15:00'), pg_temp.j(f.p3::text, f.a::text, '16:00'))), '15:00');
  PERFORM pg_temp.rec('K4', 'copied staff does not do a step -> COMBO_STAFF_NOT_ELIGIBLE', e LIKE '%COMBO_STAFF_NOT_ELIGIBLE:%' AND e NOT LIKE '%THERAPIST_NOT_ELIGIBLE%', e);
  -- K5: part one A 17:00, part two A alongside (17:00), part one again A 18:00 (sequential): refused for the concurrent line only...
  e := pg_temp.ins(f.a, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.a::text, '17:00'), pg_temp.j(f.p2::text, f.a::text, '17:00'),
                                                         pg_temp.j(f.p2::text, f.a::text, '18:00'))), '17:00');
  PERFORM pg_temp.rec('K5a', 'concurrent copy refused even with a later sequential line', e LIKE '%COMBO_STAFF_CLASH:%', e);
  PERFORM pg_temp.rec('K-none', 'refusals left 0 bookings / lines / booking_therapists', pg_temp.counts() = before, before || ' -> ' || pg_temp.counts());
  -- ...and without the concurrent copy (line two unassigned), the later sequential line keeps A and it saves
  e := pg_temp.ins(f.a, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.a::text, '17:00'), pg_temp.j(f.p2::text, NULL, '17:00'),
                                                         pg_temp.j(f.p2::text, f.a::text, '18:00'))), '17:00');
  PERFORM pg_temp.rec('K5b', 'later sequential line keeps the copied staff -> saved', e IS NULL, e);
END $$;
RESET ROLE;

-- K3: the org allows overlap: the booking is stamped allows_overlap, concurrent copies save (online and staff path)
UPDATE public.organizations SET allow_staff_overlap = true WHERE id = (SELECT org FROM fx);
SET ROLE anon;
DO $$ DECLARE f fx; e text; BEGIN
  SELECT * INTO f FROM fx;
  e := pg_temp.ins(f.b, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.b::text, '19:00'), pg_temp.j(f.p2::text, f.b::text, '19:00'))), '19:00');
  PERFORM pg_temp.rec('K3', 'booking allows overlap -> concurrent copies saved', e IS NULL, e);
END $$;
RESET ROLE;

-- Staff path: lines written directly (createComboBookingItems), trigger unchanged. Without overlap a concurrent pair refuses; with it, saves.
CREATE FUNCTION pg_temp.staff_combo(p_start time) RETURNS text LANGUAGE plpgsql AS
$$ DECLARE f fx; v_id uuid; BEGIN
  SELECT * INTO f FROM fx;
  INSERT INTO public.bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by)
  SELECT f.smoke, f.combo, f.b, 'Zz 582 Staff', '+9779800058202', f.d, p_start, 3000, 0, (SELECT id FROM public.users WHERE org_id = f.org AND is_active LIMIT 1)
  RETURNING id INTO v_id;
  INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, display_order, date, start_time, commission_weight, base_share_amount)
  VALUES (v_id, f.p1, f.b, 0, f.d, p_start, 1, 0), (v_id, f.p2, f.b, 1, f.d, p_start, 1, 0);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ' ' || SQLERRM;
END $$;
DO $$ DECLARE e text; BEGIN
  e := pg_temp.staff_combo('12:00');
  PERFORM pg_temp.rec('S2', 'staff path, org allows overlap -> concurrent same-staff lines saved', e IS NULL, e);
  UPDATE public.organizations SET allow_staff_overlap = false WHERE id = (SELECT org FROM fx);
  e := pg_temp.staff_combo('14:00');
  PERFORM pg_temp.rec('S1', 'staff path, no overlap -> concurrent same-staff lines refused (THERAPIST_CONFLICT / 23P01)',
    e LIKE '23P01%', e);
END $$;

-- The professionals list for the combo: A doesn't do part three (a same-staff step), so only B is offered; part two (own staff) doesn't count.
SET ROLE anon;
DO $$ DECLARE f fx; ids uuid[]; e text; BEGIN
  SELECT * INTO f FROM fx;
  SELECT array_agg(id) INTO ids FROM public.public_get_bookable_therapists(f.slug, f.smoke, ARRAY[f.combo]) WHERE id IN (f.a, f.b);
  PERFORM pg_temp.rec('L1', 'combo list: B offered, A (not on a same-staff step) not', ids = ARRAY[f.b], ids::text);
  SELECT array_agg(id) INTO ids FROM public.public_get_bookable_therapists(f.slug, f.smoke, ARRAY[f.p1]) WHERE id IN (f.a, f.b);
  PERFORM pg_temp.rec('L2', 'a plain service list is unchanged (A and B)', ids @> ARRAY[f.a, f.b] AND cardinality(ids) = 2, ids::text);
  -- the combo the list offers (B) saves, as comboLineItems builds it: part one 09:00, part two alongside unassigned, part three 10:00
  e := pg_temp.ins(f.b, pg_temp.items(jsonb_build_array(pg_temp.j(f.p1::text, f.b::text, '09:00'), pg_temp.j(f.p2::text, NULL, '09:00'),
                                                         pg_temp.j(f.p3::text, f.b::text, '10:00'))), '09:00');
  PERFORM pg_temp.rec('L3', 'a combo with the offered professional saves', e IS NULL, e);
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.rec('G1', 'grants unchanged: anon/authenticated EXECUTE both public RPCs; _impl not for anon/authenticated',
    has_function_privilege('anon', 'public.public_create_combo_booking_items(uuid, jsonb)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.public_create_combo_booking_items(uuid, jsonb)', 'EXECUTE')
    AND has_function_privilege('anon', 'public.public_get_bookable_therapists(text, uuid, uuid[], boolean)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public._public_get_bookable_therapists_impl(text, uuid, uuid[], boolean)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public._public_get_bookable_therapists_impl(text, uuid, uuid[], boolean)', 'EXECUTE'), '');
  PERFORM pg_temp.rec('G2', 'migration 482 is recorded', EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '482'), '');
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
