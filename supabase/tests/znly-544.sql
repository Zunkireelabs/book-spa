-- ZNLY-544: tests for migration 473 (get_dashboard_screen needs.discounts = the header's rule). EVERYTHING ROLLS BACK.
-- Own fixtures (a fresh CI database has no bookings); the other org's branch c9300f29 comes from supabase/tests/fixtures/qc-tenants.sql.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-544.sql
-- Rule: discounts = bookings in p_branch_ids with discount_status pending AND discount_requested_to = me AND is_locked = false, ANY date, oldest first.
-- Fixtures in the Smoke branch (admin@smoke.test = me): mine past, mine future, mine locked, someone else's, not pending; one of mine in another org's branch.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.as_user(p_email text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM public.users WHERE email = p_email), 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END $$;
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN EXECUTE 'RESET ROLE'; INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

CREATE TEMP TABLE fx AS SELECT 'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, 'c9300f29-4e99-481e-8a67-897e4a463858'::uuid AS laz,
  (SELECT id FROM public.users WHERE email = 'admin@smoke.test') AS me, (SELECT id FROM public.users WHERE email = 'manager@smoke.test') AS other,
  (now() AT TIME ZONE 'Asia/Kathmandu')::date AS today;
GRANT SELECT ON fx TO authenticated;

SET LOCAL session_replication_role = replica;
-- own fixtures (a fresh CI database has no bookings): one service per org, rows written column by column
CREATE TEMP TABLE svc AS SELECT gen_random_uuid() AS smoke_svc, gen_random_uuid() AS laz_svc;
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr)
  SELECT smoke_svc, '00000000-0000-0000-0000-000000000001', 'Zz544 service', 30, 100 FROM svc
  UNION ALL SELECT laz_svc, (SELECT org_id FROM public.branches WHERE id = 'c9300f29-4e99-481e-8a67-897e4a463858'), 'Zz544 service', 30, 100 FROM svc;
-- an older plain booking first, so "first booking date" is set before the snapshot (a fresh CI branch has none) and check 6 can see it not move
INSERT INTO public.bookings (branch_id, service_id, customer_name, booking_number, date, start_time, end_time, start_datetime, end_datetime, status, payment_status,
                             base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot)
SELECT smoke, smoke_svc, 'Zz544 ANCHOR', 'BK-ZZ-544-ANCHOR', today - 30, '10:00', '10:30', ((today - 30) || ' 10:00+05:45')::timestamptz,
       ((today - 30) || ' 10:30+05:45')::timestamptz, 'Completed', 'paid', 100, 0, 100, 'Zz544 service', 30, 100 FROM fx, svc;
SET LOCAL session_replication_role = origin;

-- before: the screen as it is now (counts and every non-discount key must not change)
SELECT pg_temp.as_user('admin@smoke.test');
CREATE TEMP TABLE before AS SELECT public.get_dashboard_screen(ARRAY[(SELECT smoke FROM fx)], (SELECT today FROM fx)) AS j;
RESET ROLE;

SET LOCAL session_replication_role = replica;
CREATE TEMP TABLE f (label text, d date, to_user uuid, locked boolean, ds text, br uuid, cr timestamptz);
INSERT INTO f SELECT 'MINE-PAST', today - 3, me, false, 'pending', smoke, now() - interval '3 hours' FROM fx
  UNION ALL SELECT 'MINE-FUTURE', today + 5, me, false, 'pending', smoke, now() - interval '1 hour' FROM fx
  UNION ALL SELECT 'MINE-LOCKED', today - 1, me, true, 'pending', smoke, now() - interval '2 hours' FROM fx
  UNION ALL SELECT 'OTHERS', today - 1, other, false, 'pending', smoke, now() - interval '2 hours' FROM fx
  UNION ALL SELECT 'NOT-PENDING', today - 1, me, false, 'approved', smoke, now() - interval '2 hours' FROM fx
  UNION ALL SELECT 'MINE-OTHER-ORG', today - 1, me, false, 'pending', laz, now() - interval '2 hours' FROM fx;
INSERT INTO public.bookings (id, branch_id, service_id, customer_name, booking_number, date, start_time, end_time, start_datetime, end_datetime,
                             status, payment_status, base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot,
                             service_price_snapshot, created_at, is_locked, discount_status, discount_requested_to, discount_requested_by, discount_approved_by)
SELECT gen_random_uuid(), f.br, CASE WHEN f.br = fx.laz THEN svc.laz_svc ELSE svc.smoke_svc END, 'Zz544 ' || f.label, 'BK-ZZ-544-' || f.label, f.d,
       '10:00', '10:30', (f.d || ' 10:00+05:45')::timestamptz, (f.d || ' 10:30+05:45')::timestamptz,
       'Completed', 'paid', 100, 0, 100, 'Zz544 service', 30, 100, f.cr, f.locked, f.ds::discount_status_enum, f.to_user, fx.other, fx.me
FROM f, fx, svc;
DO $$ BEGIN  -- fail loudly: without its rows every check below would compare empty with empty
  IF (SELECT count(*) FROM public.bookings WHERE booking_number LIKE 'BK-ZZ-544-%' AND booking_number <> 'BK-ZZ-544-ANCHOR') < 6 OR (SELECT me FROM fx) IS NULL OR (SELECT other FROM fx) IS NULL
  THEN RAISE EXCEPTION 'znly-544: fixtures missing (6 bookings, admin@smoke.test, manager@smoke.test needed)'; END IF;
END $$;
SET LOCAL session_replication_role = origin;

SELECT pg_temp.as_user('admin@smoke.test');
CREATE TEMP TABLE after AS SELECT public.get_dashboard_screen(ARRAY[(SELECT smoke FROM fx)], (SELECT today FROM fx)) AS j;
CREATE TEMP TABLE overall AS SELECT public.get_dashboard_screen(ARRAY[(SELECT smoke FROM fx), (SELECT laz FROM fx)], (SELECT today FROM fx)) AS j;
-- the header's own read (fetchPendingDiscounts, Overall = no branch filter) as the same caller
CREATE TEMP TABLE hdr AS SELECT b.id, b.created_at FROM public.bookings b
  WHERE b.discount_status = 'pending' AND b.discount_requested_to = auth.uid() AND b.is_locked = false;
RESET ROLE;
CREATE TEMP TABLE got AS SELECT e ->> 'booking_number' AS bn, (e ->> 'id')::uuid AS id, n FROM after, jsonb_array_elements(after.j -> 'needs' -> 'discounts') WITH ORDINALITY t(e, n);

SELECT pg_temp.rec('1', 'only my unlocked pending ones, past AND future date, oldest first',
  (SELECT array_agg(bn ORDER BY n) FROM got WHERE bn LIKE 'BK-ZZ-544-%') = ARRAY['BK-ZZ-544-MINE-PAST', 'BK-ZZ-544-MINE-FUTURE'],
  (SELECT string_agg(bn, ', ' ORDER BY n) FROM got));
SELECT pg_temp.rec('2', 'single branch: discounts == the header''s read narrowed to the branch, same order',
  (SELECT count(*) FROM got) > 0 AND (SELECT array_agg(id ORDER BY n) FROM got) = (SELECT array_agg(h.id ORDER BY h.created_at, h.id) FROM hdr h JOIN public.bookings b ON b.id = h.id WHERE b.branch_id = (SELECT smoke FROM fx)),
  (SELECT count(*) FROM got) || ' rows');
SELECT pg_temp.rec('3', 'Overall (every branch the caller can read): discounts == the header''s Overall read (RLS hides the other org''s row from both)',
  (SELECT count(*) FROM hdr) > 0 AND (SELECT array_agg((e ->> 'id')::uuid ORDER BY n) FROM overall, jsonb_array_elements(overall.j -> 'needs' -> 'discounts') WITH ORDINALITY t(e, n))
    = (SELECT array_agg(id ORDER BY created_at, id) FROM hdr)
    AND NOT EXISTS (SELECT 1 FROM hdr h JOIN public.bookings b ON b.id = h.id WHERE b.booking_number = 'BK-ZZ-544-MINE-OTHER-ORG'),
  (SELECT count(*) FROM hdr) || ' header rows');
SELECT pg_temp.rec('4', 'row shape: kind discount, requester name, branch name, since = created_at ms',
  (SELECT bool_and(e ->> 'kind' = 'discount' AND e -> 'requester' ->> 'full_name' IS NOT NULL AND e ->> 'branch_name' IS NOT NULL
     AND (e ->> 'since')::bigint = (extract(epoch FROM (e ->> 'created_at')::timestamptz) * 1000)::bigint) FROM after, jsonb_array_elements(after.j -> 'needs' -> 'discounts') e), '');
SELECT pg_temp.rec('5', 'counts still count every pending discount dated up to today (needs someone, whoever approves): +3 (past, locked, others''; not future, not approved)',
  (after.j -> 'needs' -> 'counts' ->> 'discount')::int = (before.j -> 'needs' -> 'counts' ->> 'discount')::int + 3,
  (before.j -> 'needs' -> 'counts' ->> 'discount') || ' -> ' || (after.j -> 'needs' -> 'counts' ->> 'discount')) FROM before, after;
SELECT pg_temp.rec('6', 'today, hours, first booking date and needs.rows unchanged by the discount fixtures',
  (before.j - 'needs') = (after.j - 'needs') AND (before.j -> 'needs' -> 'rows') = (after.j -> 'needs' -> 'rows'), '') FROM before, after;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n::int;
SELECT (SELECT count(*) FILTER (WHERE ok) FROM res) || '/' || (SELECT count(*) FROM res) || ' PASS';
DO $$ BEGIN IF EXISTS (SELECT 1 FROM res WHERE NOT ok) THEN RAISE EXCEPTION 'znly-544: a check failed'; END IF; END $$;
ROLLBACK;
