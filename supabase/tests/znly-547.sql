-- ZNLY-547: tests for migration 476 (online create functions refuse staff with show_online = false). Local / CI DB. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-547.sql      (last line: FAILS: 0)
-- Rule: public_create_booking (service_role, marketplace edge function) and public_create_combo_booking_items (anon) refuse a hidden
-- staff id with THERAPIST_NOT_ONLINE and write nothing. A visible staff id and "any staff" (no id) still book.
-- Fixtures are made here in Smoke Branch: one service allow-listed to two staff (Zz 547 Shown, Zz 547 Hidden), both work every day 09-21.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

CREATE TEMP TABLE fx AS SELECT gen_random_uuid() AS shown, gen_random_uuid() AS hidden, gen_random_uuid() AS svc, '2027-01-05'::date AS d,
  'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, '00000000-0000-0000-0000-000000000001'::uuid AS org,
  (SELECT slug FROM public.organizations WHERE id = '00000000-0000-0000-0000-000000000001') AS slug;
GRANT SELECT ON fx TO anon, service_role;
GRANT ALL ON res TO anon, service_role;

UPDATE public.organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"show_staff_selection": true}' WHERE id = (SELECT org FROM fx);
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr) SELECT svc, org, 'Zz 547 service', 60, 1000 FROM fx;
INSERT INTO public.therapists (id, org_id, branch_id, name, gender, is_active, is_service_staff, show_online)
  SELECT shown, org, smoke, 'Zz 547 Shown', 'Female', true, true, true FROM fx
  UNION ALL SELECT hidden, org, smoke, 'Zz 547 Hidden', 'Female', true, true, false FROM fx;
INSERT INTO public.therapist_working_hours (therapist_id, branch_id, day_of_week, start_time, end_time, is_day_off)
  SELECT t, smoke, dow, '09:00', '21:00', false FROM fx, unnest(ARRAY[shown, hidden]) t, generate_series(0, 6) dow;
INSERT INTO public.service_therapists (service_id, therapist_id) SELECT svc, t FROM fx, unnest(ARRAY[shown, hidden]) t;

-- book(start, staff ids) as the marketplace edge function does (service_role)
CREATE FUNCTION pg_temp.book(p_start time, p_ids uuid[]) RETURNS jsonb LANGUAGE sql AS
$$ SELECT public.public_create_booking(fx.slug, fx.smoke, fx.svc, fx.d, p_start, 'Zz 547 Test', 'zz547@example.com', '+9779800054701',
     'Female', NULL, NULL, p_ids) FROM fx $$;
-- combo(booking, items) as the customer page does (anon); returns the error text, NULL when it succeeded
CREATE FUNCTION pg_temp.combo(p_booking uuid, p_ids uuid[]) RETURNS text LANGUAGE plpgsql AS
$$ BEGIN
  PERFORM public.public_create_combo_booking_items(p_booking, (
    SELECT jsonb_agg(jsonb_build_object('service_id', fx.svc, 'therapist_id', t, 'display_order', o, 'date', fx.d,
                                        'start_time', make_time(14 + o::int, 0, 0)))
    FROM fx, unnest(p_ids) WITH ORDINALITY AS u(t, o)));
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM;
END $$;
CREATE FUNCTION pg_temp.counts() RETURNS text LANGUAGE sql SECURITY DEFINER AS   -- full counts, not what RLS shows anon
$$ SELECT (SELECT count(*) FROM public.bookings) || '/' || (SELECT count(*) FROM public.customers) || '/' || (SELECT count(*) FROM public.booking_combo_items) $$;

SET ROLE service_role;
DO $$ DECLARE f fx; r jsonb; before text; BEGIN
  SELECT * INTO f FROM fx;
  -- hidden staff alone, and hidden as second of two: refused, nothing written (bookings / customers / combo lines)
  before := pg_temp.counts();
  r := pg_temp.book('10:00', ARRAY[f.hidden]);
  PERFORM pg_temp.rec('T547-1', 'public_create_booking: hidden staff -> THERAPIST_NOT_ONLINE', r->>'error_code' = 'THERAPIST_NOT_ONLINE', r::text);
  r := pg_temp.book('10:00', ARRAY[f.shown, f.hidden]);
  PERFORM pg_temp.rec('T547-2', 'public_create_booking: shown + hidden -> THERAPIST_NOT_ONLINE', r->>'error_code' = 'THERAPIST_NOT_ONLINE', r::text);
  PERFORM pg_temp.rec('T547-3', 'public_create_booking refusals wrote no booking / customer / combo line', pg_temp.counts() = before,
    'before=' || before || ' after=' || pg_temp.counts());
  -- visible staff and "any staff" still book
  r := pg_temp.book('10:00', ARRAY[f.shown]);
  PERFORM pg_temp.rec('T547-4', 'public_create_booking: visible staff still books', (r->>'success')::boolean, r::text);
  r := pg_temp.book('12:00', NULL);
  PERFORM pg_temp.rec('T547-5', 'public_create_booking: "any staff" (NULL) still books', (r->>'success')::boolean, r::text);
  r := pg_temp.book('13:00', ARRAY[]::uuid[]);
  PERFORM pg_temp.rec('T547-6', 'public_create_booking: "any staff" (empty array) still books', (r->>'success')::boolean, r::text);
  INSERT INTO res VALUES ('zz-booking', '', true, r->'booking'->>'id');   -- an anonymous booking for the combo steps
END $$;
RESET ROLE;

SET ROLE anon;
DO $$ DECLARE b uuid; e text; before text; base numeric; BEGIN
  SELECT evidence::uuid INTO b FROM res WHERE n = 'zz-booking';
  before := pg_temp.counts();
  e := pg_temp.combo(b, ARRAY[(SELECT hidden FROM fx)]);
  PERFORM pg_temp.rec('T547-7', 'combo: hidden staff item -> THERAPIST_NOT_ONLINE', e LIKE 'THERAPIST_NOT_ONLINE:%', e);
  e := pg_temp.combo(b, ARRAY[(SELECT shown FROM fx), (SELECT hidden FROM fx)]);
  PERFORM pg_temp.rec('T547-8', 'combo: one OK item + one hidden item -> THERAPIST_NOT_ONLINE', e LIKE 'THERAPIST_NOT_ONLINE:%', e);
  PERFORM pg_temp.rec('T547-9', 'combo refusals wrote nothing', pg_temp.counts() = before, 'before=' || before || ' after=' || pg_temp.counts());
  -- visible staff + "any staff" item: accepted (same booking: the refusals left it without lines)
  e := pg_temp.combo(b, ARRAY[(SELECT shown FROM fx), NULL]);
  PERFORM pg_temp.rec('T547-10', 'combo: visible staff + "any staff" item still accepted', e IS NULL, COALESCE(e, ''));
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.rec('T547-11', 'combo: the accepted call wrote its 2 lines',
    (SELECT count(*) FROM public.booking_combo_items WHERE booking_id = (SELECT evidence::uuid FROM res WHERE n = 'zz-booking')) = 2, '');
  PERFORM pg_temp.rec('T547-12', 'anon still cannot call public_create_booking (service_role only, as before)',
    NOT has_function_privilege('anon', 'public.public_create_booking'::regproc, 'EXECUTE'), '');
  PERFORM pg_temp.rec('T547-13', 'migration 476 is recorded', EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '476'), '');
END $$;
DELETE FROM res WHERE n = 'zz-booking';

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
