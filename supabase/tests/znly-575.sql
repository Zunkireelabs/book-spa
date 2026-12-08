-- ZNLY-575 (migration 479): get_calendar_screen output is IDENTICAL before and after, for every login kind. Local DB only. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-575.sql > before.txt   (on migration 471)
--   (apply migration 479)
--   psql ... -f supabase/tests/znly-575.sql > after.txt ; diff before.txt after.txt   -> no output = identical
-- One line per case: branch | range | login | full/light | md5 of the whole payload | bookings | previous_due keys. Logins as the RLS caller
-- (request.jwt.claims + SET LOCAL ROLE authenticated). The three restricted kinds (own-only, no details, no prices) are set on the smoke logins here.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
-- No seed include: znly-495-data.sql adds team members with random ids, so two runs would never match. Needs the local QC data (3 branches below).
BEGIN;

UPDATE public.users SET calendar_visibility = 'own', can_view_prices = true,  can_view_customer_details = true  WHERE email = 'staff@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = true,  can_view_customer_details = false WHERE email = 'off@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = false, can_view_customer_details = true  WHERE email = 'restricted@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = true,  can_view_customer_details = false WHERE email = 'nopin@samis.test';

CREATE FUNCTION pg_temp.case_line(p_email text, p_branch uuid, p_from date, p_to date, p_light boolean) RETURNS text LANGUAGE plpgsql AS $$
DECLARE j jsonb;
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM public.users WHERE email = p_email), 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  j := public.get_calendar_screen(p_branch, p_from, p_to, p_light);
  EXECUTE 'RESET ROLE';
  RETURN concat_ws(' | ', p_branch, p_from || '..' || p_to, p_email, CASE WHEN p_light THEN 'light' ELSE 'full' END, md5(j::text),
    jsonb_array_length(j->'bookings') || ' bookings', coalesce((SELECT count(*) FROM jsonb_object_keys(j->'previous_due'))::text, 'null') || ' due');
END $$;

-- each branch's busiest day: the day, its week, and a month around it
WITH br(id, emails) AS (VALUES
  ('b0000000-0000-0000-0000-000000000001'::uuid, ARRAY['admin@smoke.test', 'manager@smoke.test', 'staff@smoke.test', 'off@smoke.test', 'restricted@smoke.test', 'viewer@smoke.test']),
  ('c9300f29-4e99-481e-8a67-897e4a463858'::uuid, ARRAY['admin@samis-import-qc.test', 'staff@samis-import-qc.test', 'restricted@samis-import-qc.test']),
  ('352de17a-4a18-459d-8262-607426049f65'::uuid, ARRAY['admin@samis.test', 'manager@samis.test', 'nopin@samis.test', 'viewer@samis.test'])
), d AS (
  SELECT br.id, br.emails, (SELECT b.date FROM public.bookings b WHERE b.branch_id = br.id GROUP BY b.date ORDER BY count(*) DESC, b.date LIMIT 1) AS day FROM br
), r AS (
  SELECT d.id, d.emails, x.f, x.t FROM d, LATERAL (VALUES (d.day, d.day), (d.day - 3, d.day + 3), (d.day - 15, d.day + 15)) x(f, t) WHERE d.day IS NOT NULL
)
SELECT pg_temp.case_line(e, r.id, r.f, r.t, l)
FROM r, unnest(r.emails) e, (VALUES (false), (true)) v(l)
WHERE EXISTS (SELECT 1 FROM public.users u WHERE u.email = e)
ORDER BY r.id, r.f, e, l;

ROLLBACK;
