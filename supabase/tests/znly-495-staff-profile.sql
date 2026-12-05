-- ZNLY-495 step 6: tests for migration 465 (get_staff_profile, get_staff_profile_tab, _staff_profile_gate, _staff_profile_pay_inputs, _home_branch_on). Local DB only. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-495-staff-profile.sql
-- The money parity "profile total == Payroll run item" (JS arithmetic) and "old reads == RPC path" are scripts/znly-495-staff-profile-golden.mjs (npx vite-node ...).
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;
\ir shared/znly-495-data.sql

CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.as_user(p_email text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM public.users WHERE email = p_email), 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END $$;
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN EXECUTE 'RESET ROLE'; INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

\ir znly-495-staff-profile-fixtures.sql
SET session_replication_role = replica;

-- ===== T495f-1 home-branch twin: _home_branch_on == therapist_home_on (definer) for EVERY therapist x instant, with edge transfers =====
-- Hari: a permanent move that starts mid-day on Dec 3 (14:00).  Mala: a temporary move that was REVERTED, plus its return leg (never changes home).
-- Nima: legacy move with revert_at NULL and is_permanent false (counts as permanent).  Pooja: back-to-back Smoke->Second (Dec 2) then Second->Smoke (Dec 4).
-- Sita: two permanent rows the SAME instant (tie broken by transferred_at).  Nepal-midnight boundaries are in the instant list.
INSERT INTO public.staff_transfers (therapist_id, org_id, from_branch_id, to_branch_id, transferred_by, transferred_at, note, effective_date, applied, start_time, revert_at, reverted, reverted_at, is_permanent, is_return_leg)
SELECT t.id, '00000000-0000-0000-0000-000000000001', f.smoke, f.second, f.admin_user, v.tr, 'zz-sp', v.eff, true, v.st, v.rv, v.rvd, v.rvda, v.perm, v.ret
  FROM zz_fx f, (VALUES
    ('Hari B.',  '2026-12-01 09:00+05:45'::timestamptz, '2026-12-03'::date, '14:00'::time, NULL::timestamptz, false, NULL::timestamptz, true,  false),
    ('Mala T.',  '2026-12-01 09:00+05:45', '2026-12-02', '10:00', '2026-12-04 10:00+05:45', true,  '2026-12-03 10:00+05:45', false, false),
    ('Nima S.',  '2026-12-01 09:00+05:45', '2026-12-04', NULL,    NULL,                      false, NULL,                      false, false),
    ('Pooja R.', '2026-12-01 09:00+05:45', '2026-12-02', NULL,    NULL,                      false, NULL,                      true,  false),
    ('Sita G.',  '2026-12-01 09:00+05:45', '2026-12-03', NULL,    NULL,                      false, NULL,                      true,  false)
  ) v(nm, tr, eff, st, rv, rvd, rvda, perm, ret) JOIN public.therapists t ON t.name = v.nm AND t.org_id = '00000000-0000-0000-0000-000000000001';
INSERT INTO public.staff_transfers (therapist_id, org_id, from_branch_id, to_branch_id, transferred_by, transferred_at, note, effective_date, applied, start_time, is_permanent, is_return_leg)
SELECT t.id, '00000000-0000-0000-0000-000000000001', v.fb, v.tb, f.admin_user, v.tr, 'zz-sp', v.eff, true, NULL, v.perm, v.ret
  FROM zz_fx f, (VALUES
    ('Mala T.',  (SELECT second FROM zz_fx), (SELECT smoke FROM zz_fx), '2026-12-03 10:00+05:45'::timestamptz, '2026-12-04'::date, false, true),
    ('Pooja R.', (SELECT second FROM zz_fx), (SELECT smoke FROM zz_fx), '2026-12-01 09:30+05:45', '2026-12-04', true, false),
    ('Sita G.',  (SELECT second FROM zz_fx), (SELECT smoke FROM zz_fx), '2026-12-01 10:00+05:45', '2026-12-03', true, false)
  ) v(nm, fb, tb, tr, eff, perm, ret) JOIN public.therapists t ON t.name = v.nm AND t.org_id = '00000000-0000-0000-0000-000000000001';
SET session_replication_role = origin;
CREATE TEMP TABLE inst AS
  SELECT ((d::date)::timestamp AT TIME ZONE 'Asia/Kathmandu') + (h || ' hours')::interval AS at FROM generate_series('2026-11-25'::date, '2026-12-10', '1 day') d, generate_series(0, 23) h
  UNION SELECT (('2026-12-03 14:00')::timestamp AT TIME ZONE 'Asia/Kathmandu') + (x || ' seconds')::interval FROM generate_series(-2, 2) x
  UNION SELECT ((d::date)::timestamp AT TIME ZONE 'Asia/Kathmandu') + (x || ' seconds')::interval FROM generate_series('2026-12-01'::date, '2026-12-05', '1 day') d, generate_series(-1, 1) x;
DO $$ DECLARE total int; mism int; ex text; BEGIN
  EXECUTE 'RESET ROLE';
  CREATE TEMP TABLE home_old AS SELECT t.id AS tid, i.at, public.therapist_home_on(t.id, i.at) AS h FROM public.therapists t, inst i;
  SELECT count(*), count(*) FILTER (WHERE public._home_branch_on(tid, at) IS DISTINCT FROM h) INTO total, mism FROM home_old;
  SELECT string_agg(tid || ' @ ' || at, '; ') INTO ex FROM (SELECT tid, at FROM home_old WHERE public._home_branch_on(tid, at) IS DISTINCT FROM h LIMIT 3) q;
  PERFORM pg_temp.rec('T495f-1', 'home twin == therapist_home_on on every therapist x instant (edge transfers incl.), as the table owner', total > 5000 AND mism = 0, total || ' pairs, ' || mism || ' mismatches ' || coalesce(ex, ''));
END $$;
GRANT SELECT ON home_old TO authenticated;
-- the same through the caller's RLS (an admin sees the same staff_transfers rows the definer sees: same org)
SELECT pg_temp.as_user('admin@smoke.test');
DO $$ DECLARE total int; mism int; BEGIN
  SELECT count(*), count(*) FILTER (WHERE public._home_branch_on(tid, at) IS DISTINCT FROM h) INTO total, mism FROM home_old WHERE tid IN (SELECT id FROM public.therapists);
  PERFORM pg_temp.rec('T495f-1b', 'home twin through the admin''s RLS == therapist_home_on (every therapist the admin can see)', total > 3000 AND mism = 0, total || ' pairs, ' || mism || ' mismatches');
  PERFORM pg_temp.rec('T495f-1c', 'authenticated cannot call therapist_home_on (why the twin exists; its grants are unchanged)', NOT has_function_privilege('authenticated', 'public.therapist_home_on(uuid, timestamptz)', 'execute'), '');
END $$;

-- ===== T495f-2 raw pay inputs == the DEFINER payroll_home_* rows for the same person (admin), Asha (lent booking + referrals) and Bikash (moved on Dec 3) =====
DO $$ DECLARE p record; mism_b int; mism_s int; n_b int; n_s int; BEGIN
  FOR p IN SELECT * FROM (VALUES ('asha', 'd0000000-0000-0000-0000-000000000001'::uuid, 'b0000000-0000-0000-0000-000000000001'::uuid, 'asha smoke'),
                                 ('bikash', 'd0000000-0000-0000-0000-000000000002', 'f495ef5b-b8a7-470c-b81a-e022c7b27ead', 'bikash smoke')) v(nm, tid, br, nmkey) LOOP
    EXECUTE 'CREATE TEMP TABLE IF NOT EXISTS zz_mine (nm text, k text)';
    -- mine: the profile's block; theirs: the definer reader, narrowed to "this person's rows or referral rows naming them" like the JS needs
    WITH mine AS (SELECT (r ->> 'therapist_id') tid, (r ->> 'final_amount')::numeric amt, r ->> 'referred_by' rb, r ->> 'referral_commission_type' rt, (r ->> 'referral_commission_value')::numeric rv
                    FROM jsonb_array_elements(public._staff_profile_pay_inputs(p.tid, p.br, '2026-12') -> 'home_bookings') r),
         theirs AS (SELECT h.therapist_id::text tid, h.final_amount amt, h.referred_by rb, h.referral_commission_type rt, h.referral_commission_value rv
                      FROM public.payroll_home_bookings(p.br, '2026-12-01', '2026-12-31') h
                     WHERE h.therapist_id = p.tid OR (h.referred_by IS NOT NULL AND public._js_trim_lower(h.referred_by) = p.nmkey))
    SELECT (SELECT count(*) FROM (TABLE mine EXCEPT ALL TABLE theirs) q), (SELECT count(*) FROM (TABLE theirs EXCEPT ALL TABLE mine) q), (SELECT count(*) FROM mine) INTO mism_b, mism_s, n_b;
    PERFORM pg_temp.rec('T495f-2', p.nm || ': home bookings == payroll_home_bookings (person + referral rows), as admin', mism_b = 0 AND mism_s = 0 AND n_b > 0, n_b || ' rows, ' || mism_b || '/' || mism_s || ' differences');
    WITH mine AS (SELECT (r ->> 'total_amount')::numeric amt, (r ->> 'created_at')::timestamptz c, (r ->> 'refunded_at')::timestamptz rf, (r ->> 'earns_commission')::boolean e
                    FROM jsonb_array_elements(public._staff_profile_pay_inputs(p.tid, p.br, '2026-12') -> 'product_sales') r),
         theirs AS (SELECT h.total_amount amt, h.created_at c, h.refunded_at rf, h.earns_commission e FROM public.payroll_home_product_sales(p.br, '2026-12-01T00:00:00+05:45', '2027-01-01T00:00:00+05:45', '2026-11-01T00:00:00+05:45') h WHERE h.sold_by_therapist_id = p.tid)
    SELECT (SELECT count(*) FROM (TABLE mine EXCEPT ALL TABLE theirs) q), (SELECT count(*) FROM (TABLE theirs EXCEPT ALL TABLE mine) q), (SELECT count(*) FROM mine) INTO mism_b, mism_s, n_s;
    PERFORM pg_temp.rec('T495f-2b', p.nm || ': product sales == payroll_home_product_sales (this person), as admin', mism_b = 0 AND mism_s = 0 AND n_s > 0, n_s || ' rows, ' || mism_b || '/' || mism_s || ' differences');
  END LOOP;
END $$;

-- ===== T495f-3 who gets what (roles, other branch, other org, restricted logins, visitor) =====
DO $$ DECLARE j jsonb; ASHA constant uuid := 'd0000000-0000-0000-0000-000000000001'; BIK constant uuid := 'd0000000-0000-0000-0000-000000000002'; RAM constant uuid := '8d2df84d-21c5-41ea-93b5-8093e561bb1f'; BEGIN
  PERFORM pg_temp.as_user('admin@smoke.test');
  j := public.get_staff_profile(ASHA, '2026-12-05', '2026-12');
  PERFORM pg_temp.rec('T495f-3a', 'admin: profile + pay + compensation present', j IS NOT NULL AND jsonb_typeof(j -> 'pay') = 'object' AND (j -> 'compensation' ->> 'monthly_salary')::numeric = 50000, jsonb_typeof(j -> 'pay'));
  j := public.get_staff_profile(BIK, '2026-12-05', '2026-12');
  PERFORM pg_temp.rec('T495f-3a2', 'admin: a therapist of the OTHER branch of the org opens (admins see the org)', j IS NOT NULL AND (j -> 'therapist' ->> 'branch_id')::uuid = 'f495ef5b-b8a7-470c-b81a-e022c7b27ead', '');
  PERFORM pg_temp.as_user('viewer@smoke.test');
  j := public.get_staff_profile(ASHA, '2026-12-05', '2026-12');
  PERFORM pg_temp.rec('T495f-3b', 'admin_viewer: profile yes, pay NULL (as today), compensation visible (as today)', j IS NOT NULL AND jsonb_typeof(j -> 'pay') = 'null' AND jsonb_typeof(j -> 'compensation') = 'object', jsonb_typeof(j -> 'pay') || '/' || jsonb_typeof(j -> 'compensation'));
  PERFORM pg_temp.as_user('manager@smoke.test');
  j := public.get_staff_profile(ASHA, '2026-12-05', '2026-12');
  PERFORM pg_temp.rec('T495f-3c', 'manager (own branch): profile yes, NO pay, NO compensation', j IS NOT NULL AND jsonb_typeof(j -> 'pay') = 'null' AND jsonb_typeof(j -> 'compensation') = 'null', jsonb_typeof(j -> 'pay') || '/' || jsonb_typeof(j -> 'compensation'));
  PERFORM pg_temp.rec('T495f-3d', 'manager: a therapist of ANOTHER branch gets NULL (profile and both tabs) -- (e)', public.get_staff_profile(BIK, '2026-12-05', '2026-12') IS NULL AND public.get_staff_profile_tab(BIK, 'services') IS NULL AND public.get_staff_profile_tab(BIK, 'activity') IS NULL, '');
  PERFORM pg_temp.as_user('staff@smoke.test');
  PERFORM pg_temp.rec('T495f-3e', 'staff (normal): NULL from all three functions', public.get_staff_profile(RAM, '2026-12-05', '2026-12') IS NULL AND public.get_staff_profile_tab(RAM, 'services') IS NULL AND public._staff_profile_gate(RAM, '2026-12-05') IS NULL, '');
  PERFORM pg_temp.as_user('admin@samis.test');
  PERFORM pg_temp.rec('T495f-3f', 'cross-org admin: NULL for a Smoke therapist', public.get_staff_profile(ASHA, '2026-12-05', '2026-12') IS NULL AND public.get_staff_profile_tab(ASHA, 'services') IS NULL, '');
  PERFORM pg_temp.as_user('admin@samis.test');
  PERFORM pg_temp.rec('T495f-3f2', 'cross-org admin: pay inputs reader returns no Smoke rows even called directly', coalesce(jsonb_array_length(public._staff_profile_pay_inputs(ASHA, 'b0000000-0000-0000-0000-000000000001', '2026-12') -> 'home_bookings'), 0) = 0, '');
  PERFORM pg_temp.as_user('manager@smoke.test');
  PERFORM pg_temp.rec('T495f-3f3', 'manager calling the pay inputs reader directly gets NULL', public._staff_profile_pay_inputs(ASHA, 'b0000000-0000-0000-0000-000000000001', '2026-12') IS NULL, '');
END $$;

-- the three SEPARATE restricted logins (own-only / no customer details / no prices): none of them may open a profile (staff role), and an admin who is restricted gets no pay and no error
RESET ROLE;
UPDATE public.users SET calendar_visibility = 'own', can_view_prices = true,  can_view_customer_details = true  WHERE email = 'staff@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = true,  can_view_customer_details = false WHERE email = 'off@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = false, can_view_customer_details = true  WHERE email = 'restricted@smoke.test';
DO $$ DECLARE e text; ok boolean := true; ev text := ''; j jsonb; BEGIN
  FOREACH e IN ARRAY ARRAY['staff@smoke.test', 'off@smoke.test', 'restricted@smoke.test'] LOOP
    PERFORM pg_temp.as_user(e);
    IF public.get_staff_profile('d0000000-0000-0000-0000-000000000001', '2026-12-05', '2026-12') IS NOT NULL OR public.get_staff_profile_tab('d0000000-0000-0000-0000-000000000001', 'services') IS NOT NULL THEN ok := false; ev := ev || e || ' got data; '; END IF;
  END LOOP;
  PERFORM pg_temp.rec('T495f-4a', 'own-only / no-details / no-prices staff logins (three separate): nothing', ok, ev);
END $$;
RESET ROLE;
-- an admin carrying a flag: the flags only restrict role staff (caller_hides_prices), so an admin is unchanged: opens, pay present
UPDATE public.users SET can_view_prices = false WHERE email = 'admin@smoke.test';
DO $$ DECLARE j jsonb; BEGIN
  PERFORM pg_temp.as_user('admin@smoke.test');
  j := public.get_staff_profile('d0000000-0000-0000-0000-000000000001', '2026-12-05', '2026-12');
  PERFORM pg_temp.rec('T495f-4b', 'admin with can_view_prices=false (flag only restricts staff): unchanged, pay present', j IS NOT NULL AND jsonb_typeof(j -> 'pay') = 'object' AND jsonb_array_length(j -> 'slices') > 0, jsonb_array_length(j -> 'slices') || ' slices');
END $$;
RESET ROLE;
UPDATE public.users SET can_view_prices = true WHERE email = 'admin@smoke.test';

-- ===== T495f-5 a manager sees a therapist visiting their branch today (the old findVisitWindowForManager path), and shifts come from the visited branch =====
SET session_replication_role = replica;
INSERT INTO public.staff_transfers (therapist_id, org_id, from_branch_id, to_branch_id, transferred_by, transferred_at, note, effective_date, applied, start_time, revert_at, reverted, is_permanent, is_return_leg)
SELECT 'd0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', second, smoke, admin_user, now(), 'zz-sp', '2026-12-05', true, '00:00', '2026-12-07 00:00+05:45', false, false, false FROM zz_fx;
SET session_replication_role = origin;
DO $$ DECLARE j jsonb; BEGIN
  PERFORM pg_temp.as_user('manager@smoke.test');
  j := public.get_staff_profile('d0000000-0000-0000-0000-000000000002', '2026-12-05', '2026-12');
  PERFORM pg_temp.rec('T495f-5', 'manager: a therapist visiting their branch today opens, with visiting + the visited branch', j IS NOT NULL AND (j -> 'visiting' ->> 'branchId')::uuid = 'b0000000-0000-0000-0000-000000000001' AND (j ->> 'branch_id')::uuid = 'b0000000-0000-0000-0000-000000000001' AND jsonb_typeof(j -> 'pay') = 'null', coalesce(j -> 'visiting' ->> 'branchId', 'none'));
END $$;

-- ===== T495f-6 the tabs =====
DO $$ DECLARE s jsonb; a jsonb; n_old int; n_new int; BEGIN
  PERFORM pg_temp.as_user('admin@smoke.test');
  s := public.get_staff_profile_tab('d0000000-0000-0000-0000-000000000001', 'services');
  SELECT count(*) INTO n_old FROM public.bookings WHERE therapist_id = 'd0000000-0000-0000-0000-000000000001' AND date >= (now() AT TIME ZONE 'Asia/Kathmandu')::date - 90 AND status NOT IN ('Cancelled', 'No Show');
  SELECT coalesce(sum((r ->> 'n')::int), 0) INTO n_new FROM jsonb_array_elements(s -> 'booked_90d') r;
  PERFORM pg_temp.rec('T495f-6a', 'services tab: 90-day counts in SQL == a plain COUNT of the same bookings', n_old = n_new AND n_new > 0, n_new || ' vs ' || n_old);
  PERFORM pg_temp.rec('T495f-6b', 'services tab: eligibility is this therapist''s branch only', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'eligibility') e JOIN public.therapists t ON t.id = (e ->> 'therapist_id')::uuid WHERE t.branch_id <> 'b0000000-0000-0000-0000-000000000001'), '');
  a := public.get_staff_profile_tab('d0000000-0000-0000-0000-000000000001', 'activity', '{"filter":"all","limit":5}');
  PERFORM pg_temp.rec('T495f-6c', 'activity tab: feed capped by limit, history-since present, unknown tab -> NULL', jsonb_array_length(a -> 'feed') <= 5 AND a ? 'since' AND public.get_staff_profile_tab('d0000000-0000-0000-0000-000000000001', 'nope') IS NULL, jsonb_array_length(a -> 'feed')::text);
END $$;

-- ===== T495f-7 grants: authenticated only, never anon / PUBLIC =====
DO $$ DECLARE f text; ok boolean := true; ev text := ''; BEGIN
  FOREACH f IN ARRAY ARRAY['public.get_staff_profile(uuid,date,text)', 'public.get_staff_profile_tab(uuid,text,jsonb)', 'public._staff_profile_gate(uuid,date)', 'public._staff_profile_pay_inputs(uuid,uuid,text)', 'public._staff_profile_slices(uuid,date,date)', 'public._home_branch_on(uuid,timestamptz)'] LOOP
    IF has_function_privilege('anon', f, 'execute') OR NOT has_function_privilege('authenticated', f, 'execute') THEN ok := false; ev := ev || f || ' '; END IF;
    IF (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure) THEN ok := false; ev := ev || f || ' is DEFINER '; END IF;
  END LOOP;
  PERFORM pg_temp.rec('T495f-7', 'all six: INVOKER, EXECUTE for authenticated only (not anon)', ok, ev);
END $$;

-- ===== T495f-8 slices: the per-booking probe (migration 465 final form) returns the SAME rows as the EXISTS form it replaced (4ff1492a), for every therapist x 3 windows =====
-- Fixtures first: a SHARED row (booking_therapists: Asha co-works Chandra's BK-ZZ-SP-4/-5) and a COMBO row (booking_combo_items: Bikash on BK-ZZ-SP-2/-3), neither exists in the base fixtures.
RESET ROLE;
SET session_replication_role = replica;
INSERT INTO public.booking_therapists (booking_id, therapist_id, start_time, end_time)
SELECT b.id, (SELECT asha FROM zz_fx), '03:00', '03:30' FROM public.bookings b WHERE b.booking_number IN ('BK-ZZ-SP-4', 'BK-ZZ-SP-5');
INSERT INTO public.booking_combo_items (booking_id, service_id, therapist_id, start_time, end_time)
SELECT b.id, b.service_id, (SELECT bikash FROM zz_fx), '03:00', '03:30' FROM public.bookings b WHERE b.booking_number IN ('BK-ZZ-SP-2', 'BK-ZZ-SP-3');
SET session_replication_role = origin;
-- The OLD form, verbatim from 4ff1492a (EXISTS), written as a plain SELECT. Same jsonb_build_object as the function.
CREATE FUNCTION pg_temp.slices_old(p_therapist_id uuid, p_from date, p_to date) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $f$
BEGIN
  RETURN (
  WITH r AS (SELECT public._screen_restricted() AS v),
  base AS (
    SELECT b.id, b.booking_number, b.date, b.start_time, b.end_time, b.status, b.payment_status, b.final_amount, b.customer_name, b.therapist_id, b.service_id, b.service_name_snapshot
      FROM public.bookings b, r
     WHERE NOT r.v AND b.date >= p_from AND b.date <= p_to AND b.status NOT IN ('Cancelled', 'No Show')
       AND (b.therapist_id = p_therapist_id
            OR EXISTS (SELECT 1 FROM public.booking_therapists bt WHERE bt.booking_id = b.id AND bt.therapist_id = p_therapist_id)
            OR EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = b.id AND ci.therapist_id = p_therapist_id))
    UNION ALL
    SELECT b.id, b.booking_number, b.date, b.start_time, b.end_time, b.status, b.payment_status, b.final_amount, b.customer_name, b.therapist_id, b.service_id, b.service_name_snapshot
      FROM public.bookings_safe b, r
     WHERE r.v AND b.date >= p_from AND b.date <= p_to AND b.status NOT IN ('Cancelled', 'No Show')
       AND (b.therapist_id = p_therapist_id
            OR EXISTS (SELECT 1 FROM public.booking_therapists bt WHERE bt.booking_id = b.id AND bt.therapist_id = p_therapist_id)
            OR EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = b.id AND ci.therapist_id = p_therapist_id))
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', x.id, 'booking_number', x.booking_number, 'date', x.date, 'start_time', x.start_time, 'end_time', x.end_time, 'status', x.status,
    'payment_status', x.payment_status, 'final_amount', x.final_amount, 'customer_name', x.customer_name, 'therapist_id', x.therapist_id,
    'service_id', x.service_id, 'service_name_snapshot', x.service_name_snapshot,
    'booking_therapists', (SELECT COALESCE(jsonb_agg(jsonb_build_object('therapist_id', bt.therapist_id, 'start_time', bt.start_time, 'end_time', bt.end_time)), '[]'::jsonb)
                             FROM public.booking_therapists bt WHERE bt.booking_id = x.id),
    'booking_combo_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('therapist_id', ci.therapist_id, 'service_id', ci.service_id, 'start_time', ci.start_time,
                                                                         'end_time', ci.end_time, 'service', jsonb_build_object('name', s.name))), '[]'::jsonb)
                              FROM public.booking_combo_items ci LEFT JOIN public.services s ON s.id = ci.service_id WHERE ci.booking_id = x.id)
  )), '[]'::jsonb)
  FROM base x);
END;
$f$;
-- sort by id (and the two nested arrays) so only the ROW SET is compared, never the arrival order
CREATE FUNCTION pg_temp.norm(j jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $f$
  SELECT COALESCE(jsonb_agg(jsonb_set(jsonb_set(e, '{booking_therapists}', (SELECT COALESCE(jsonb_agg(x ORDER BY x::text), '[]'::jsonb) FROM jsonb_array_elements(e -> 'booking_therapists') x)),
                                      '{booking_combo_items}', (SELECT COALESCE(jsonb_agg(x ORDER BY x::text), '[]'::jsonb) FROM jsonb_array_elements(e -> 'booking_combo_items') x)) ORDER BY e ->> 'id'), '[]'::jsonb)
    FROM jsonb_array_elements(j) e $f$;
CREATE FUNCTION pg_temp.slices_cmp(p_n text, p_what text, p_restricted boolean, p_need_combo boolean) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE t record; w record; n_old jsonb; n_new jsonb; total int := 0; mism int := 0; pairs int := 0; shared int := 0; combo int := 0; ex text := '';
BEGIN
  FOR t IN SELECT id FROM public.therapists LOOP
    FOR w IN SELECT * FROM (VALUES ('2026-11-05'::date, '2026-12-05'::date), ('2026-11-30', '2026-12-06'), ('2026-12-01', '2026-12-05')) v(f, tt) LOOP
      n_old := pg_temp.norm(pg_temp.slices_old(t.id, w.f, w.tt));
      n_new := pg_temp.norm(public._staff_profile_slices(t.id, w.f, w.tt));
      pairs := pairs + 1;
      total := total + jsonb_array_length(n_new);
      shared := shared + (SELECT count(*) FROM jsonb_array_elements(n_new) e WHERE (e ->> 'therapist_id') IS DISTINCT FROM t.id::text AND EXISTS (SELECT 1 FROM jsonb_array_elements(e -> 'booking_therapists') x WHERE x ->> 'therapist_id' = t.id::text));
      combo := combo + (SELECT count(*) FROM jsonb_array_elements(n_new) e WHERE (e ->> 'therapist_id') IS DISTINCT FROM t.id::text AND EXISTS (SELECT 1 FROM jsonb_array_elements(e -> 'booking_combo_items') x WHERE x ->> 'therapist_id' = t.id::text));
      IF n_old IS DISTINCT FROM n_new THEN mism := mism + 1; ex := ex || t.id || ' ' || w.f || '..' || w.tt || '; '; END IF;
    END LOOP;
  END LOOP;
  PERFORM pg_temp.rec(p_n, p_what, mism = 0 AND total > 0 AND shared > 0 AND (combo > 0 OR NOT p_need_combo) AND (public._screen_restricted() = p_restricted), pairs || ' therapist x window pairs, ' || total || ' rows, ' || shared || ' shared, ' || combo || ' combo, ' || mism || ' mismatches ' || ex || 'restricted=' || public._screen_restricted());
END $f$;
SELECT pg_temp.as_user('admin@smoke.test');
SELECT pg_temp.slices_cmp('T495f-8a', 'slices (bookings half): per-booking probe == the old EXISTS form, every therapist x 3 windows, shared + combo rows included, as admin', false, true);
SELECT pg_temp.as_user('restricted@smoke.test');
SELECT pg_temp.slices_cmp('T495f-8b', 'slices (bookings_safe half): per-booking probe == the old EXISTS form, every therapist x 3 windows, as a restricted login (_screen_restricted() true; the combo table is hidden from this login by RLS, so combo rows are not expected)', true, false);

RESET ROLE;
SELECT n || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || what || ' | ' || coalesce(evidence, '') FROM res ORDER BY n;
SELECT CASE WHEN count(*) FILTER (WHERE NOT ok) = 0 THEN 'ALL ' || count(*) || ' PASS' ELSE count(*) FILTER (WHERE NOT ok) || ' FAILED' END FROM res;
ROLLBACK;
