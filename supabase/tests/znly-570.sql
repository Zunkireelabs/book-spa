-- ZNLY-570: tests for migration 481 (an online combo booking and its lines are one INSERT). Local / CI DB. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-570.sql      (last line: FAILS: 0)
--   Before 481 is applied (shared local DB), run it inside the same transaction:
--   { echo 'BEGIN;'; grep -vx 'BEGIN;\|COMMIT;' supabase/migration-481-combo-lines-with-booking.sql; grep -vx 'BEGIN;' supabase/tests/znly-570.sql; } | psql <url> -v ON_ERROR_STOP=1
-- Rule: anon inserts a booking with combo_items_request, as the customer page does. A refused line refuses the INSERT: 0 bookings,
-- 0 lines, 0 booking_therapists rows, 0 notifications. A good combo gets its lines and the sum of their prices. A retry with the same
-- client_request_id is refused by the unique index, so lines never double. Staff can't set the column; the marketplace is unchanged.
-- Fixtures in Smoke Branch: staff A (online) and Hidden (show_online = false) work every day 09-21; combo 90 min with component 1
-- (60 min, NPR 1000, A + Hidden allowed) and component 2 (30 min, NPR 800, only B allowed, so A is not eligible for it).
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

CREATE TEMP TABLE fx AS SELECT gen_random_uuid() AS a, gen_random_uuid() AS b, gen_random_uuid() AS hidden,
  gen_random_uuid() AS combo, gen_random_uuid() AS c1, gen_random_uuid() AS c2, '2027-01-05'::date AS d,
  'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, '00000000-0000-0000-0000-000000000001'::uuid AS org,
  (SELECT slug FROM public.organizations WHERE id = '00000000-0000-0000-0000-000000000001') AS slug,
  gen_random_uuid() AS req_good, gen_random_uuid() AS req_bad;
GRANT SELECT ON fx TO anon, service_role;
GRANT ALL ON res TO anon, service_role;

UPDATE public.organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"show_staff_selection": true}' WHERE id = (SELECT org FROM fx);
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr, is_combo)
  SELECT combo, org, 'Zz 570 combo', 90, 3000, true FROM fx
  UNION ALL SELECT c1, org, 'Zz 570 part one', 60, 1000, false FROM fx
  UNION ALL SELECT c2, org, 'Zz 570 part two', 30, 800, false FROM fx;
INSERT INTO public.combo_package_components (combo_service_id, service_id, display_order) SELECT combo, c1, 0 FROM fx UNION ALL SELECT combo, c2, 1 FROM fx; -- ZNLY-611: an online combo needs steps
INSERT INTO public.therapists (id, org_id, branch_id, name, gender, is_active, is_service_staff, show_online)
  SELECT a, org, smoke, 'Zz 570 A', 'Female', true, true, true FROM fx
  UNION ALL SELECT b, org, smoke, 'Zz 570 B', 'Female', true, true, true FROM fx
  UNION ALL SELECT hidden, org, smoke, 'Zz 570 Hidden', 'Female', true, true, false FROM fx;
INSERT INTO public.therapist_working_hours (therapist_id, branch_id, day_of_week, start_time, end_time, is_day_off)
  SELECT t, smoke, dow, '09:00', '21:00', false FROM fx, unnest(ARRAY[a, b, hidden]) t, generate_series(0, 6) dow;
INSERT INTO public.service_therapists (service_id, therapist_id)
  SELECT combo, t FROM fx, unnest(ARRAY[a, b, hidden]) t
  UNION ALL SELECT c1, t FROM fx, unnest(ARRAY[a, b, hidden]) t
  UNION ALL SELECT c2, b FROM fx;

-- items(staff for line 1, staff for line 2) in the shape comboLineItems (src/utils/comboLines.js) sends: 14:00 part one, 15:00 part two
CREATE FUNCTION pg_temp.items(p_t1 uuid, p_t2 uuid) RETURNS jsonb LANGUAGE sql AS
$$ SELECT jsonb_build_array(
     jsonb_build_object('component_id', NULL, 'service_id', fx.c1, 'therapist_id', p_t1, 'room_id', NULL, 'display_order', 0, 'date', fx.d, 'start_time', '14:00:00'),
     jsonb_build_object('component_id', NULL, 'service_id', fx.c2, 'therapist_id', p_t2, 'room_id', NULL, 'display_order', 1, 'date', fx.d, 'start_time', '15:00:00'))
   FROM fx $$;
-- ins(staff, items, request id, start): the customer page's INSERT (anon). Returns the error text, NULL when it succeeded.
CREATE FUNCTION pg_temp.ins(p_staff uuid, p_items jsonb, p_req uuid, p_start time DEFAULT '14:00') RETURNS text LANGUAGE plpgsql AS
$$ BEGIN
  INSERT INTO public.bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, base_amount,
                               discount_amount, created_by, client_request_id, combo_items_request)
  SELECT fx.smoke, fx.combo, p_staff, 'Zz 570 Test', '+9779800057001', fx.d, p_start, 3000, 0, NULL, p_req, p_items FROM fx;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ' ' || SQLERRM;
END $$;
-- full counts, not what RLS shows anon: bookings / combo lines / booking_therapists / notifications / customers
CREATE FUNCTION pg_temp.counts() RETURNS text LANGUAGE sql SECURITY DEFINER AS
$$ SELECT (SELECT count(*) FROM public.bookings) || '/' || (SELECT count(*) FROM public.booking_combo_items) || '/' ||
          (SELECT count(*) FROM public.booking_therapists) || '/' || (SELECT count(*) FROM public.notifications) || '/' ||
          (SELECT count(*) FROM public.customers) $$;
CREATE FUNCTION pg_temp.lines(p_req uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS
$$ SELECT count(ci.*) || ' lines, base ' || b.base_amount || ', notified ' || (SELECT count(*) FROM public.notifications n WHERE n.booking_id = b.id)
     || ', request kept ' || (b.combo_items_request IS NOT NULL)
   FROM public.bookings b LEFT JOIN public.booking_combo_items ci ON ci.booking_id = b.id
   WHERE b.client_request_id = p_req GROUP BY b.id $$;

SET ROLE anon;
DO $$ DECLARE f fx; e text; before text; BEGIN
  SELECT * INTO f FROM fx;
  -- refusals: component eligibility (A doesn't do part two), staff hidden from online. Nothing at all is left behind.
  before := pg_temp.counts();
  e := pg_temp.ins(f.a, pg_temp.items(f.a, f.a), f.req_bad);
  PERFORM pg_temp.rec('T570-1', 'line refused (A not eligible for part two) -> COMBO_STAFF_NOT_ELIGIBLE (migration 482 renames it)', e LIKE '%COMBO_STAFF_NOT_ELIGIBLE%', e);
  e := pg_temp.ins(f.a, pg_temp.items(f.hidden, NULL), f.req_bad);
  PERFORM pg_temp.rec('T570-2', 'line refused (staff hidden from online) -> THERAPIST_NOT_ONLINE', e LIKE '%THERAPIST_NOT_ONLINE%', e);
  PERFORM pg_temp.rec('T570-3', 'refusals left 0 bookings / lines / booking_therapists / notifications / customers', pg_temp.counts() = before,
    'before=' || before || ' after=' || pg_temp.counts());
  -- good combo: booking + both lines (base = 1000 + 800), notification sent, request kept as the record
  e := pg_temp.ins(f.a, pg_temp.items(f.a, f.b), f.req_good);
  PERFORM pg_temp.rec('T570-4', 'good combo: one INSERT writes the booking, its 2 lines (base 1000 + 800), its notification',
    e IS NULL AND pg_temp.lines(f.req_good) LIKE '2 lines, base 1800.00, notified %, request kept true' AND pg_temp.lines(f.req_good) NOT LIKE '%notified 0,%',
    coalesce(e, pg_temp.lines(f.req_good)));
  -- retry with the same client_request_id: refused by the unique index, lines not doubled
  e := pg_temp.ins(f.a, pg_temp.items(f.a, f.b), f.req_good, '16:00');
  PERFORM pg_temp.rec('T570-5', 'retry with the same client_request_id -> 23505, still 2 lines', e LIKE '23505%' AND pg_temp.lines(f.req_good) LIKE '2 lines,%',
    e || ' | ' || pg_temp.lines(f.req_good));
  -- a plain online booking (no column) is untouched: no lines
  e := pg_temp.ins(f.b, NULL, gen_random_uuid(), '18:00');
  PERFORM pg_temp.rec('T570-6', 'online booking without the column: booked, no lines', e IS NULL, e);
  -- the column must be an array
  e := pg_temp.ins(NULL, '{"x":1}'::jsonb, gen_random_uuid(), '10:00');
  PERFORM pg_temp.rec('T570-7', 'non-array request -> 23514 (CHECK)', e LIKE '23514%', e);
END $$;
RESET ROLE;

-- staff insert (created_by set) with the column: REFUSED by the CHECK, not ignored, so a request can never sit unfulfilled on a booking
DO $$ DECLARE f fx; e text; BEGIN
  SELECT * INTO f FROM fx;
  BEGIN
    INSERT INTO public.bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount,
                                 created_by, combo_items_request)
    SELECT f.smoke, f.combo, f.b, 'Zz 570 Staff', '+9779800057002', f.d, '10:00', 3000, 0,
           (SELECT id FROM public.users WHERE org_id = f.org AND is_active LIMIT 1), pg_temp.items(f.b, f.b);
    e := 'inserted';
  EXCEPTION WHEN OTHERS THEN e := SQLSTATE || ' ' || SQLERRM;
  END;
  PERFORM pg_temp.rec('T570-8', 'staff insert with combo_items_request whose created_by is not the signed-in user -> refused (changed by 487: staff may now send lines, only as themselves)', e LIKE '%COMBO_NOT_ALLOWED:%', e);
END $$;

-- marketplace (public_create_booking, service_role) is unchanged: never sets the column, trigger never fires
SET ROLE service_role;
DO $$ DECLARE f fx; r jsonb; BEGIN
  SELECT * INTO f FROM fx;
  r := public.public_create_booking(f.slug, f.smoke, f.c1, f.d, '11:00', 'Zz 570 Market', 'zz570@example.com', '+9779800057003', 'Female', NULL, NULL, ARRAY[f.b]);
  PERFORM pg_temp.rec('T570-9', 'marketplace booking: success, column NULL, no lines', (r->>'success')::boolean
    AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = (r->'booking'->>'id')::uuid AND b.combo_items_request IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM public.booking_combo_items WHERE booking_id = (r->'booking'->>'id')::uuid), r::text);
END $$;
RESET ROLE;

DO $$ BEGIN
  -- grants: INSERT on bookings is table-level for anon/authenticated, so the new column carries no column grant of its own
  PERFORM pg_temp.rec('T570-10', 'anon/authenticated INSERT on bookings is table-level; combo_items_request has no column ACL',
    has_table_privilege('anon', 'public.bookings', 'INSERT') AND has_table_privilege('authenticated', 'public.bookings', 'INSERT')
    AND (SELECT attacl IS NULL FROM pg_attribute WHERE attrelid = 'public.bookings'::regclass AND attname = 'combo_items_request'),
    (SELECT relacl::text FROM pg_class WHERE oid = 'public.bookings'::regclass));
  PERFORM pg_temp.rec('T570-11', 'trigger function not callable by anon/authenticated; RPC grants unchanged',
    NOT has_function_privilege('anon', 'public.booking_combo_items_from_request()', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.booking_combo_items_from_request()', 'EXECUTE')
    AND has_function_privilege('anon', 'public.public_create_combo_booking_items(uuid, jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.public_create_booking'::regproc, 'EXECUTE'), '');
  PERFORM pg_temp.rec('T570-12', 'trigger fires only when the column is set (487: staff too)',
    pg_get_triggerdef((SELECT oid FROM pg_trigger WHERE tgname = 'trg_zz_booking_combo_items_from_request'))
      LIKE '%WHEN ((new.combo_items_request IS NOT NULL))%', '');
  PERFORM pg_temp.rec('T570-13', 'migration 481 is recorded', EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '481'), '');
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
