-- ZNLY-552: tests for migration 475 (public_get_marketplace_studio). Local / CI DB. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-552.sql
-- Rule: one anon call returns what the marketplace's 5 anon reads return: services, org {id, enable_rooms}, ACTIVE branches by name with
-- weekly hours + active room count, and the links of the returned services. Unknown / inactive org -> null. Inactive branch never returned.
-- Fixtures in nuad-thai-spa: Zz 552 Active (hours 7 days, day 3 off, 2 active rooms + 1 inactive, a link) and Zz 552 Inactive (a link).
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

CREATE TEMP TABLE fx AS SELECT gen_random_uuid() AS act, gen_random_uuid() AS inact, '00000000-0000-0000-0000-000000000001'::uuid AS org,
  (SELECT s.id FROM public.public_get_bookable_services('nuad-thai-spa') s LIMIT 1) AS svc;
GRANT SELECT ON fx TO anon;
GRANT INSERT ON res TO anon;

INSERT INTO public.branches (id, org_id, name, is_active, open_time, close_time) SELECT act, org, 'Zz 552 Active', true, '08:00', '20:00' FROM fx;
INSERT INTO public.branches (id, org_id, name, is_active) SELECT inact, org, 'Zz 552 Inactive', false FROM fx;
INSERT INTO public.branch_working_hours (branch_id, day_of_week, start_time, end_time, is_day_off)
  SELECT act, dow, '08:00', '20:00', dow = 3 FROM fx, generate_series(6, 0, -1) dow;
INSERT INTO public.rooms (branch_id, name, is_active) SELECT act, 'Zz 552 R' || i, i < 3 FROM fx, generate_series(1, 3) i;
INSERT INTO public.branch_service_links (branch_id, service_id) SELECT act, svc FROM fx UNION ALL SELECT inact, svc FROM fx;

SET LOCAL ROLE anon;
CREATE TEMP TABLE r AS SELECT public.public_get_marketplace_studio('nuad-thai-spa') AS j;
CREATE TEMP TABLE b AS SELECT e AS b, n FROM r, jsonb_array_elements(r.j -> 'branches') WITH ORDINALITY AS t(e, n);

SELECT pg_temp.rec('1', 'anon can call it, result has exactly the 4 parts', (SELECT array_agg(k ORDER BY k) FROM r, jsonb_object_keys(r.j) k)
  = ARRAY['branches', 'org', 'service_branch_links', 'services'], 'called as anon');
SELECT pg_temp.rec('2', 'unknown slug -> null', public.public_get_marketplace_studio('zz-no-such-org-552') IS NULL, 'null');
SELECT pg_temp.rec('3', 'services = public_get_bookable_services, same rows, keys and order',
  (SELECT j -> 'services' FROM r) = (SELECT COALESCE(jsonb_agg(to_jsonb(s)), '[]') FROM public.public_get_bookable_services('nuad-thai-spa') s),
  (SELECT jsonb_array_length(j -> 'services') FROM r) || ' services');
SELECT pg_temp.rec('4', 'org = {id, enable_rooms true} for a spa', (SELECT j -> 'org' FROM r) = jsonb_build_object('id', (SELECT org FROM fx), 'enable_rooms', true),
  (SELECT (j -> 'org')::text FROM r));
SELECT pg_temp.rec('5', 'enable_rooms false for a beauty org', (public.public_get_marketplace_studio('samis-import-qc') -> 'org' ->> 'enable_rooms') = 'false', 'samis-import-qc');
SELECT pg_temp.rec('6', 'active fixture branch returned, inactive one left out',
  EXISTS (SELECT 1 FROM b, fx WHERE (b ->> 'id')::uuid = act) AND NOT EXISTS (SELECT 1 FROM b, fx WHERE (b ->> 'id')::uuid = inact),
  (SELECT string_agg(b ->> 'name', ', ' ORDER BY n) FROM b));
SELECT pg_temp.rec('7', 'branches ordered by name', (SELECT array_agg(b ->> 'name' ORDER BY n) FROM b) = (SELECT array_agg(b ->> 'name' ORDER BY b ->> 'name') FROM b), '');
SELECT pg_temp.rec('8', 'branch keys are exactly the 7 the marketplace reads',
  (SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(b) k) = ARRAY['active_room_count', 'close_time', 'excluded_service_categories',
     'id', 'name', 'open_time', 'weekly_hours']) FROM b), '');
SELECT pg_temp.rec('9', 'active_room_count counts active rooms only (2 of 3)', (SELECT (b ->> 'active_room_count')::int FROM b, fx WHERE (b ->> 'id')::uuid = act) = 2,
  (SELECT b ->> 'active_room_count' FROM b, fx WHERE (b ->> 'id')::uuid = act));
SELECT pg_temp.rec('10', 'weekly_hours: 7 days in day order, day 3 off, times as the table',
  (SELECT b -> 'weekly_hours' FROM b, fx WHERE (b ->> 'id')::uuid = act) = (SELECT jsonb_agg(jsonb_build_object('day_of_week', d, 'start_time', '08:00:00',
     'end_time', '20:00:00', 'is_day_off', d = 3) ORDER BY d) FROM generate_series(0, 6) d),
  (SELECT (b -> 'weekly_hours' -> 3)::text FROM b, fx WHERE (b ->> 'id')::uuid = act));
SELECT pg_temp.rec('11', 'links: both fixture links of the service (the old read is unfiltered by branch), only returned services',
  (SELECT count(*) FROM r, fx, jsonb_array_elements(r.j -> 'service_branch_links') l WHERE (l ->> 'service_id')::uuid = svc AND (l ->> 'branch_id')::uuid IN (act, inact)) = 2
  AND NOT EXISTS (SELECT 1 FROM r, jsonb_array_elements(r.j -> 'service_branch_links') l
                   WHERE NOT (r.j -> 'services') @> jsonb_build_array(jsonb_build_object('id', l ->> 'service_id'))),
  (SELECT jsonb_array_length(j -> 'service_branch_links') FROM r) || ' links');
RESET ROLE;

UPDATE public.organizations SET is_active = false WHERE slug = 'zz207-org';
SET LOCAL ROLE anon;
SELECT pg_temp.rec('12', 'inactive org -> null', public.public_get_marketplace_studio('zz207-org') IS NULL, 'zz207-org set inactive');
RESET ROLE;
SELECT pg_temp.rec('13', 'SECURITY INVOKER, STABLE, search_path pinned, anon + authenticated may execute, PUBLIC may not',
  (SELECT NOT prosecdef AND provolatile = 's' AND proconfig @> ARRAY['search_path=public'] FROM pg_proc WHERE proname = 'public_get_marketplace_studio')
  AND has_function_privilege('anon', 'public.public_get_marketplace_studio(text)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.public_get_marketplace_studio(text)', 'EXECUTE')
  AND NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a WHERE p.proname = 'public_get_marketplace_studio' AND a.grantee = 0), '');

SELECT CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || n || ' | ' || what || ' | ' || evidence FROM res ORDER BY n::int;
SELECT (SELECT count(*) FILTER (WHERE ok) FROM res) || '/' || (SELECT count(*) FROM res) || ' PASS';
DO $$ BEGIN IF EXISTS (SELECT 1 FROM res WHERE NOT ok) THEN RAISE EXCEPTION 'znly-552: a check failed'; END IF; END $$;

ROLLBACK;
