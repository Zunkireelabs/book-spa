-- ZNLY-539: tests for migration 472 (therapists.show_online). Local / CI DB. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-539.sql
-- Rule: show_online = false keeps a person out of every public reader that chooses or counts staff for an online booking
-- (the list, "any professional" starts, the gender headcount). Back on = back in. Default true. Staff-side guards unchanged.
-- Fixtures are made here in Smoke Branch: one service allow-listed to ONE person (Zz 539 Hidden, Female, works every day 09-21).
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

CREATE TEMP TABLE fx AS SELECT gen_random_uuid() AS th, gen_random_uuid() AS svc, '2027-01-05'::date AS d,
  'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, '00000000-0000-0000-0000-000000000001'::uuid AS org,
  (SELECT slug FROM public.organizations WHERE id = '00000000-0000-0000-0000-000000000001') AS slug;

UPDATE public.organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"show_staff_selection": true}', enforce_staff_availability = true
 WHERE id = (SELECT org FROM fx);
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr) SELECT svc, org, 'Zz 539 service', 60, 1000 FROM fx;
INSERT INTO public.therapists (id, org_id, branch_id, name, gender, is_active, is_service_staff) SELECT th, org, smoke, 'Zz 539 Hidden', 'Female', true, true FROM fx;
INSERT INTO public.therapist_working_hours (therapist_id, branch_id, day_of_week, start_time, end_time, is_day_off)
  SELECT th, smoke, dow, '09:00', '21:00', false FROM fx, generate_series(0, 6) dow;
INSERT INTO public.service_therapists (service_id, therapist_id) SELECT svc, th FROM fx;

-- What the three readers say about the fixture person / service on the fixture day.
CREATE FUNCTION pg_temp.listed() RETURNS boolean LANGUAGE sql AS
$$ SELECT EXISTS (SELECT 1 FROM fx, public.public_get_bookable_therapists(fx.slug, fx.smoke, ARRAY[fx.svc]) r WHERE r.id = fx.th) $$;
CREATE FUNCTION pg_temp.listed_group() RETURNS boolean LANGUAGE sql AS
$$ SELECT EXISTS (SELECT 1 FROM fx, public.public_get_bookable_therapists(fx.slug, fx.smoke, ARRAY[fx.svc], true) r WHERE r.id = fx.th) $$;
-- starts refused for "any professional" vs all starts of the day (09:00..20:00 every 15 min = 45)
CREATE FUNCTION pg_temp.no_staff() RETURNS int LANGUAGE sql AS
$$ SELECT count(*)::int FROM fx, public.public_check_branch_bookings_range(fx.smoke, fx.d, fx.d, fx.svc, 60) r WHERE r.source = 'no_staff' $$;
CREATE FUNCTION pg_temp.female() RETURNS int LANGUAGE sql AS
$$ SELECT h.female_count FROM fx, public.public_get_service_eligible_gender_headcount(fx.slug, fx.smoke, fx.svc) h $$;

DO $$ DECLARE f fx; BEGIN
  SELECT * INTO f FROM fx;
  PERFORM pg_temp.rec('T539-1', 'a new staff member defaults to show_online = true', (SELECT show_online FROM public.therapists WHERE id = f.th), '');
  PERFORM pg_temp.rec('T539-2', 'no staff row has show_online NULL (column is NOT NULL DEFAULT true)',
    NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'therapists' AND column_name = 'show_online' AND (is_nullable = 'YES' OR column_default <> 'true')), '');
  -- ON: baseline
  PERFORM pg_temp.rec('T539-3', 'on: listed by public_get_bookable_therapists', pg_temp.listed(), '');
  PERFORM pg_temp.rec('T539-4', 'on: "any professional" offers starts (fewer than 45 refused)', pg_temp.no_staff() < 45, 'no_staff=' || pg_temp.no_staff());
  PERFORM pg_temp.rec('T539-5', 'on: counted in the female headcount', pg_temp.female() >= 1, 'female=' || pg_temp.female());
END $$;

-- remember the ON numbers, then switch OFF
CREATE TEMP TABLE onv AS SELECT pg_temp.no_staff() AS ns, pg_temp.female() AS fem;
UPDATE public.therapists SET show_online = false WHERE id = (SELECT th FROM fx);

DO $$ BEGIN
  PERFORM pg_temp.rec('T539-6', 'off: NOT listed by public_get_bookable_therapists', NOT pg_temp.listed(), '');
  PERFORM pg_temp.rec('T539-7', 'off: NOT listed for a group booking either', NOT pg_temp.listed_group(), '');
  PERFORM pg_temp.rec('T539-8', 'off: "any professional" refuses every start (the only eligible person is hidden)', pg_temp.no_staff() = 45, 'no_staff=' || pg_temp.no_staff());
  PERFORM pg_temp.rec('T539-9', 'off: female headcount drops by exactly 1', pg_temp.female() = (SELECT fem FROM onv) - 1, 'female=' || pg_temp.female());
END $$;

-- staff side is unchanged: the guard staff bookings use still accepts them (no show_online check there)
DO $$ BEGIN
  PERFORM pg_temp.rec('T539-10', 'check_therapist_booking_guards body does not read show_online',
    NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'check_therapist_booking_guards' AND prosrc ILIKE '%show_online%'), '');
END $$;

UPDATE public.therapists SET show_online = true WHERE id = (SELECT th FROM fx);
DO $$ BEGIN
  PERFORM pg_temp.rec('T539-11', 'back on: listed again', pg_temp.listed(), '');
  PERFORM pg_temp.rec('T539-12', 'back on: same "any professional" and headcount numbers as before',
    pg_temp.no_staff() = (SELECT ns FROM onv) AND pg_temp.female() = (SELECT fem FROM onv), 'no_staff=' || pg_temp.no_staff() || ' female=' || pg_temp.female());
  PERFORM pg_temp.rec('T539-13', 'staff profile returns show_online',
    (SELECT prosrc ILIKE '%''show_online'', v_th.show_online%' FROM pg_proc WHERE proname = '_staff_profile_gate'), '');
  PERFORM pg_temp.rec('T539-14', 'anon still cannot call the _impl functions directly',
    NOT has_function_privilege('anon', 'public._public_get_bookable_therapists_impl(text,uuid,uuid[],boolean)', 'EXECUTE'), '');
  PERFORM pg_temp.rec('T539-15', 'migration 472 is recorded', EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '472'), '');
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
