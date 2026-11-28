-- ZNLY-411: tests for migration 442 (Reports PIN). Local DB only. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-411.sql
-- Acts as the local QC admin / manager of nuad-thai-spa. One line per case: T411-n | what | PASS/FAIL.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;
CREATE TEMP TABLE res (n text, what text, ok boolean);
GRANT ALL ON res TO authenticated;
CREATE FUNCTION pg_temp.as_user(p_email text) RETURNS void LANGUAGE sql SECURITY DEFINER AS
$$ SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM public.users WHERE email = p_email), 'role', 'authenticated')::text, true) $$;
CREATE FUNCTION pg_temp.req() RETURNS boolean LANGUAGE sql AS
$$ SELECT COALESCE((SELECT settings -> 'reports_pin_required' FROM public.organizations WHERE slug = 'nuad-thai-spa') = 'true'::jsonb, false) $$;
CREATE FUNCTION pg_temp.try(p_sql text) RETURNS text LANGUAGE plpgsql AS
$$ BEGIN EXECUTE p_sql; RETURN 'OK'; EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END $$;

-- clean slate inside the transaction
DELETE FROM public.org_report_pins WHERE org_id = (SELECT id FROM public.organizations WHERE slug = 'nuad-thai-spa');
UPDATE public.organizations SET settings = settings - 'reports_pin_required' WHERE slug = 'nuad-thai-spa';
SET LOCAL ROLE authenticated;

SELECT pg_temp.as_user('admin@smoke.test');
SELECT public.set_reports_pin('1234');
INSERT INTO res VALUES ('T411-1', 'the FIRST PIN turns the switch on', pg_temp.req());
SELECT public.update_org_profile_settings('reports_pin_required', 'false');
SELECT public.set_reports_pin('4321');
INSERT INTO res VALUES ('T411-2', 'changing the PIN leaves the switch off', NOT pg_temp.req());
INSERT INTO res VALUES ('T411-3', 'with the switch off, nothing is checked', (public.check_reports_pin('0000') ->> 'ok')::boolean);
SELECT public.update_org_profile_settings('reports_pin_required', 'true');
INSERT INTO res VALUES ('T411-4', 'right PIN ok, wrong PIN counted', (public.check_reports_pin('4321') ->> 'ok')::boolean AND NOT (public.check_reports_pin('0000') ->> 'ok')::boolean);
SELECT pg_temp.as_user('manager@smoke.test');
INSERT INTO res VALUES ('T411-5', 'a manager cannot set the PIN', pg_temp.try($q$SELECT public.set_reports_pin('1111')$q$) LIKE '%admin only%');

RESET ROLE;
SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END FROM res ORDER BY n;
ROLLBACK;
