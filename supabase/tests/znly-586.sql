-- ZNLY-586: tests for migration 483 (the public therapist grid counts leave and checkout at ANY branch, like check_therapist_booking_guards).
-- Local / CI DB. EVERYTHING ROLLS BACK. All rows are made here (CI = prod baseline + fixtures, no local seed ids).
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-586.sql      (last line: FAILS: 0)
-- Cases: lent therapist on full leave at home -> busy all day; checked out at home -> busy from checkout; leave at this branch -> busy (unchanged);
-- home staff of another branch (not lent) and another org's staff never show; enforce_staff_availability on/off same answer; no attendance -> free;
-- the guard refuses exactly where the grid says busy. Golden: on every other branch the new body returns the old (361) body's rows.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;
\ir old-bodies/znly-586-old-range.sql

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

CREATE TEMP TABLE fx AS SELECT gen_random_uuid() AS org, gen_random_uuid() AS org2, gen_random_uuid() AS a, gen_random_uuid() AS h,
  gen_random_uuid() AS x, gen_random_uuid() AS lent, gen_random_uuid() AS own, gen_random_uuid() AS freep, gen_random_uuid() AS homeonly,
  gen_random_uuid() AS other, '2027-02-10'::date AS d;

SET LOCAL session_replication_role = replica;   -- fixtures only
INSERT INTO public.organizations (id, name, code, slug, enforce_staff_availability)
  SELECT org, 'Zz586 Org', 'ZZ586', 'zz586-org', false FROM fx UNION ALL SELECT org2, 'Zz586 Other', 'ZZ586B', 'zz586-other', false FROM fx;
INSERT INTO public.branches (id, org_id, name, is_active)
  SELECT a, org, 'Zz586 Grid', true FROM fx UNION ALL SELECT h, org, 'Zz586 Home', true FROM fx UNION ALL SELECT x, org2, 'Zz586 X', true FROM fx;
INSERT INTO public.therapists (id, org_id, branch_id, name, gender, is_active, is_service_staff)
  SELECT lent, org, h, 'Zz586 Lent', 'Female', true, true FROM fx UNION ALL
  SELECT own, org, a, 'Zz586 Own', 'Female', true, true FROM fx UNION ALL
  SELECT freep, org, a, 'Zz586 Free', 'Male', true, true FROM fx UNION ALL
  SELECT homeonly, org, h, 'Zz586 HomeOnly', 'Male', true, true FROM fx UNION ALL
  SELECT other, org2, x, 'Zz586 OtherOrg', 'Male', true, true FROM fx;
-- Lent: a temporary window Home -> Grid from d-2 00:00 to d+5 00:00 (Nepal time)
INSERT INTO public.staff_transfers (therapist_id, org_id, from_branch_id, to_branch_id, transferred_at, effective_date, applied, start_time,
                                    revert_at, reverted, is_permanent, is_return_leg)
  SELECT lent, org, h, a, now(), d - 2, true, '00:00', ((d + 5)::timestamp AT TIME ZONE 'Asia/Kathmandu'), false, false, false FROM fx;
INSERT INTO public.therapist_attendance (therapist_id, branch_id, date, status, check_out_time)
  SELECT lent, h, d, 'Annual Leave'::public.attendance_status, NULL::timestamptz FROM fx UNION ALL                                                 -- leave at home, inside the window
  SELECT lent, h, d + 1, 'Present', ((d + 1) + time '14:30') AT TIME ZONE 'Asia/Kathmandu' FROM fx UNION ALL -- checked out at home 14:30
  SELECT lent, h, d + 10, 'Sick Leave', NULL FROM fx UNION ALL                                              -- outside the window: not listed here
  SELECT own, a, d, 'Sick Leave', NULL FROM fx UNION ALL                                                    -- leave at this branch (unchanged)
  SELECT freep, a, d, 'Present', NULL FROM fx UNION ALL                                                     -- present, no checkout: free
  SELECT homeonly, h, d, 'Absent', NULL FROM fx UNION ALL                                                   -- home staff of another branch
  SELECT other, a, d + 2, 'Absent', NULL FROM fx;                                                           -- another org's row stamped with this branch
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE want (therapist_id uuid, busy_date date, start_time time, duration_minutes int, source text);
INSERT INTO want SELECT lent, d, time '00:00', 1440, 'absence' FROM fx UNION ALL
                 SELECT lent, d + 1, '14:30', 570, 'checkout' FROM fx UNION ALL
                 SELECT own, d, '00:00', 1440, 'absence' FROM fx;

-- 1-3 + 4: through the public wrapper, enforcement off (anon's grants: case 8)
CREATE TEMP TABLE g_off AS SELECT r.* FROM fx, public.public_check_therapist_bookings_range('zz586-org', fx.a, fx.d - 1, fx.d + 12) r;
SELECT pg_temp.rec('1-3', 'grid (enforce off) = lent leave + lent checkout + own leave, nothing else',
  NOT EXISTS (SELECT * FROM g_off EXCEPT SELECT * FROM want) AND NOT EXISTS (SELECT * FROM want EXCEPT SELECT * FROM g_off),
  (SELECT string_agg(source || ' ' || busy_date || ' ' || start_time, '; ') FROM g_off));
SELECT pg_temp.rec('4', 'no row for another org, for home-only staff, for the present / no-attendance person, or outside the window',
  NOT EXISTS (SELECT 1 FROM g_off, fx WHERE g_off.therapist_id IN (fx.other, fx.homeonly, fx.freep) OR g_off.busy_date = fx.d + 10), NULL);

SELECT pg_temp.rec('0', 'the bug: the old body showed the lent therapist free (only the own-branch leave row)',
  (SELECT count(*) FROM fx, pg_temp.znly586_old_range('zz586-org', fx.a, fx.d - 1, fx.d + 12) o WHERE o.source IN ('absence', 'checkout') AND o.therapist_id IN (fx.lent, fx.own)) = 1, NULL);

-- 5: enforcement on gives the same absence / checkout rows
UPDATE public.organizations SET enforce_staff_availability = true WHERE id = (SELECT org FROM fx);
CREATE TEMP TABLE g_on AS SELECT r.* FROM fx, public.public_check_therapist_bookings_range('zz586-org', fx.a, fx.d - 1, fx.d + 12) r
  WHERE r.source IN ('absence', 'checkout');
SELECT pg_temp.rec('5', 'enforce on: same absence/checkout rows as off',
  NOT EXISTS (SELECT * FROM g_on EXCEPT SELECT * FROM want) AND NOT EXISTS (SELECT * FROM want EXCEPT SELECT * FROM g_on), NULL);
UPDATE public.organizations SET enforce_staff_availability = false WHERE id = (SELECT org FROM fx);

-- 6: the guard agrees (busy on the grid <=> refused at Confirm)
CREATE FUNCTION pg_temp.guard(p_t uuid, p_br uuid, p_d date, p_at time) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.check_therapist_booking_guards(p_t, NULL, p_d, (p_d + p_at) AT TIME ZONE 'Asia/Kathmandu', p_br, NULL, NULL, NULL, true);
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN split_part(SQLERRM, ':', 1);
END $$;
SELECT pg_temp.rec('6', 'guard: lent leave -> ABSENT, after checkout -> CHECKED_OUT, before checkout -> ok, own leave -> ABSENT, free -> ok',
  pg_temp.guard(lent, a, d, '10:00') = 'THERAPIST_ABSENT' AND pg_temp.guard(lent, a, d + 1, '15:00') = 'THERAPIST_CHECKED_OUT'
  AND pg_temp.guard(lent, a, d + 1, '14:00') = 'ok' AND pg_temp.guard(own, a, d, '10:00') = 'THERAPIST_ABSENT'
  AND pg_temp.guard(freep, a, d, '10:00') = 'ok',
  concat_ws(',', pg_temp.guard(lent, a, d, '10:00'), pg_temp.guard(lent, a, d + 1, '15:00'), pg_temp.guard(lent, a, d + 1, '14:00'),
            pg_temp.guard(own, a, d, '10:00'), pg_temp.guard(freep, a, d, '10:00'))) FROM fx;

-- 7: golden vs the old body: every other active branch, the 31 days around today (where the real rows are), enforcement as stored. Old rows all still there; any new row is an
-- absence/checkout row of attendance recorded at another branch.
CREATE TEMP TABLE gold AS
  SELECT br.id AS br, o.slug, n.* , 'new' AS side FROM public.branches br JOIN public.organizations o ON o.id = br.org_id, fx,
         public._public_check_therapist_bookings_range_impl(o.slug, br.id, current_date - 15, current_date + 15) n WHERE br.is_active AND br.org_id NOT IN (fx.org, fx.org2)
  UNION ALL
  SELECT br.id, o.slug, p.*, 'old' FROM public.branches br JOIN public.organizations o ON o.id = br.org_id, fx,
         pg_temp.znly586_old_range(o.slug, br.id, current_date - 15, current_date + 15) p WHERE br.is_active AND br.org_id NOT IN (fx.org, fx.org2);
SELECT pg_temp.rec('7', 'golden: old rows kept on every other branch; extra rows only absence/checkout recorded elsewhere',
  NOT EXISTS (SELECT br, therapist_id, busy_date, start_time, duration_minutes, source FROM gold WHERE side = 'old'
              EXCEPT SELECT br, therapist_id, busy_date, start_time, duration_minutes, source FROM gold WHERE side = 'new')
  AND NOT EXISTS (SELECT 1 FROM (SELECT br, therapist_id, busy_date, start_time, duration_minutes, source FROM gold WHERE side = 'new'
                                 EXCEPT SELECT br, therapist_id, busy_date, start_time, duration_minutes, source FROM gold WHERE side = 'old') e
                   WHERE e.source NOT IN ('absence', 'checkout')
                      OR EXISTS (SELECT 1 FROM public.therapist_attendance ta WHERE ta.therapist_id = e.therapist_id AND ta.date = e.busy_date AND ta.branch_id = e.br)),
  (SELECT count(*) FILTER (WHERE side = 'old') || ' old rows, ' || count(*) FILTER (WHERE side = 'new') || ' new rows, '
          || count(DISTINCT br) || ' branches' FROM gold));

-- 8: grants: the helper is internal; anon still calls only the public wrapper; plan settings unchanged
SELECT pg_temp.rec('8', 'grants: helper and _impl not for anon/authenticated; wrapper still anon',
  NOT has_function_privilege('anon', 'public._attendance_off_day(text)', 'execute')
  AND NOT has_function_privilege('authenticated', 'public._attendance_off_day(text)', 'execute')
  AND NOT has_function_privilege('anon', 'public._public_check_therapist_bookings_range_impl(text,uuid,date,date)', 'execute')
  AND has_function_privilege('anon', 'public.public_check_therapist_bookings_range(text,uuid,date,date)', 'execute'), NULL);

SELECT n || ' ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' ' || what || COALESCE(' [' || evidence || ']', '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FILTER (WHERE NOT ok) FROM res;
ROLLBACK;
