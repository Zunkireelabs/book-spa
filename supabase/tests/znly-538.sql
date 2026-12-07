-- ZNLY-538: tests for migration 469 (get_booking_panel). Local / CI DB. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-538.sql
-- A login that hides customer details sees masked names ("Zz L."), so the name + date guess for related / siblings matched OTHER people.
-- Rule: for that login, a booking with no customer and no group has NO related and NO siblings. A customer (466) or a group (a real link) still applies.
-- Every other login: unchanged. Fixtures are made here (a fresh CI database has no bookings).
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
-- the ids in a panel's related / siblings list
CREATE FUNCTION pg_temp.ids(j jsonb, k text) RETURNS uuid[] LANGUAGE sql AS
$$ SELECT coalesce(array_agg((x->>'id')::uuid ORDER BY x->>'id'), '{}') FROM jsonb_array_elements(j->k) x $$;

UPDATE public.users SET calendar_visibility = 'all', can_view_prices = true,  can_view_customer_details = false WHERE email = 'off@smoke.test';         -- no details
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = false, can_view_customer_details = true  WHERE email = 'restricted@smoke.test';  -- no prices only

-- Fixtures, one day in Smoke Branch, all unpaid Confirmed:
--   leak_a 'Zz Leakone' (no customer), same_a 'Zz Leakone' (no customer, the same real name), leak_b 'Zz Leaktwo' (no customer: masks alike, another person)
--   c1_a / c1_b customer C1 'Zy Cone', c2 customer C2 'Zy Ctwo' (masks alike)
--   grp_a 'Zx Gone' / grp_b 'Zx Gtwo': no customer, one booking group
SET LOCAL session_replication_role = replica;
CREATE TEMP TABLE fx AS SELECT gen_random_uuid() AS leak_a, gen_random_uuid() AS same_a, gen_random_uuid() AS leak_b, gen_random_uuid() AS c1_a, gen_random_uuid() AS c1_b,
  gen_random_uuid() AS c2, gen_random_uuid() AS grp_a, gen_random_uuid() AS grp_b, gen_random_uuid() AS cust1, gen_random_uuid() AS cust2, gen_random_uuid() AS grp, gen_random_uuid() AS svc,
  'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, '00000000-0000-0000-0000-000000000001'::uuid AS org;
INSERT INTO public.customers (id, org_id, branch_id, full_name, phone) SELECT cust1, org, smoke, 'Zy Cone', '+9779800053801' FROM fx
  UNION ALL SELECT cust2, org, smoke, 'Zy Ctwo', '+9779800053802' FROM fx;
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr) SELECT svc, org, 'Zz 538 service', 60, 1000 FROM fx;
INSERT INTO public.bookings (id, branch_id, service_id, customer_id, customer_name, booking_group_id, booking_number, date, start_time, end_time, start_datetime, end_datetime,
                             status, payment_status, base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot)
SELECT v.id, smoke, svc, v.cust, v.nm, v.g, v.num, '2026-12-02', v.t::time, v.t::time + interval '1 hour', ('2026-12-02 ' || v.t || '+05:45')::timestamptz,
       ('2026-12-02 ' || v.t || '+05:45')::timestamptz + interval '1 hour', 'Confirmed', 'unpaid', 1000, 0, 1000, 'Zz 538 service', 60, 1000
FROM fx, LATERAL (VALUES (leak_a, NULL::uuid, 'Zz Leakone', NULL::uuid, 'BK-ZZ-538-1', '08:00'), (same_a, NULL, 'Zz Leakone', NULL, 'BK-ZZ-538-2', '09:00'),
                         (leak_b, NULL, 'Zz Leaktwo', NULL, 'BK-ZZ-538-3', '10:00'), (c1_a, cust1, 'Zy Cone', NULL, 'BK-ZZ-538-4', '11:00'),
                         (c1_b, cust1, 'Zy Cone', NULL, 'BK-ZZ-538-5', '12:00'), (c2, cust2, 'Zy Ctwo', NULL, 'BK-ZZ-538-6', '13:00'),
                         (grp_a, NULL, 'Zx Gone', grp, 'BK-ZZ-538-7', '14:00'), (grp_b, NULL, 'Zx Gtwo', grp, 'BK-ZZ-538-8', '15:00')) v(id, cust, nm, g, num, t);
SET LOCAL session_replication_role = origin;
GRANT SELECT ON fx TO authenticated;

-- T538-0 the fixture really collides: the no-details login sees leak_a and leak_b under ONE masked name (so T538-1 is not vacuous)
DO $$ DECLARE f fx%ROWTYPE; n int; BEGIN
  SELECT * INTO f FROM fx; PERFORM pg_temp.as_user('off@smoke.test');
  SELECT count(DISTINCT customer_name) INTO n FROM public.bookings_safe WHERE id IN (f.leak_a, f.leak_b);
  PERFORM pg_temp.rec('T538-0', 'no-details: two different customer-less names mask alike', n = 1, n::text);
END $$;

-- T538-1 no-details, customer-less, no group: NO related, NO siblings (rule OFF and ON)
DO $$ DECLARE f fx%ROWTYPE; j jsonb; k jsonb; BEGIN
  SELECT * INTO f FROM fx; PERFORM pg_temp.as_user('off@smoke.test');
  j := public.get_booking_panel(f.leak_a, false, f.smoke, NULL, NULL);
  k := public.get_booking_panel(f.leak_a, true, f.smoke, NULL, NULL);
  PERFORM pg_temp.rec('T538-1', 'no-details: customer-less booking has no related / siblings',
    (j->>'found')::boolean AND jsonb_array_length(j->'related') = 0 AND jsonb_array_length(j->'siblings') = 0
    AND jsonb_array_length(k->'related') = 0 AND jsonb_array_length(k->'siblings') = 0, (j->'related')::text || ' / ' || (j->'siblings')::text);
END $$;

-- T538-2 no-details, with a customer: only that customer's rows (466 kept), and not empty
DO $$ DECLARE f fx%ROWTYPE; j jsonb; BEGIN
  SELECT * INTO f FROM fx; PERFORM pg_temp.as_user('off@smoke.test');
  j := public.get_booking_panel(f.c1_a, false, f.smoke, f.cust1, NULL);
  PERFORM pg_temp.rec('T538-2', 'no-details: a booking with a customer lists only that customer''s other booking',
    pg_temp.ids(j, 'related') = ARRAY[f.c1_b] AND pg_temp.ids(j, 'siblings') = ARRAY[f.c1_b], (j->'related')::text);
END $$;

-- T538-3 no-details, customer-less but in a booking group: the group still shows (a real link, not a guess)
DO $$ DECLARE f fx%ROWTYPE; j jsonb; BEGIN
  SELECT * INTO f FROM fx; PERFORM pg_temp.as_user('off@smoke.test');
  j := public.get_booking_panel(f.grp_a, false, f.smoke, NULL, NULL);
  PERFORM pg_temp.rec('T538-3', 'no-details: a customer-less group booking still lists its group',
    pg_temp.ids(j, 'related') = ARRAY[f.grp_b] AND pg_temp.ids(j, 'siblings') = ARRAY[f.grp_b], (j->'siblings')::text);
END $$;

-- T538-4 admin: unchanged (the same REAL name + date is related / sibling; the other name is not)
DO $$ DECLARE f fx%ROWTYPE; j jsonb; BEGIN
  SELECT * INTO f FROM fx; PERFORM pg_temp.as_user('admin@smoke.test');
  j := public.get_booking_panel(f.leak_a, false, f.smoke, NULL, NULL);
  PERFORM pg_temp.rec('T538-4', 'admin: customer-less booking still lists the same-name booking of that day, only it',
    pg_temp.ids(j, 'related') = ARRAY[f.same_a] AND pg_temp.ids(j, 'siblings') = ARRAY[f.same_a], (j->'related')::text);
END $$;

-- T538-5 prices-only restriction (names shown): unchanged, same as admin
DO $$ DECLARE f fx%ROWTYPE; j jsonb; BEGIN
  SELECT * INTO f FROM fx; PERFORM pg_temp.as_user('restricted@smoke.test');
  j := public.get_booking_panel(f.leak_a, false, f.smoke, NULL, NULL);
  PERFORM pg_temp.rec('T538-5', 'no-prices login (names shown): customer-less booking still lists the same-name booking',
    pg_temp.ids(j, 'related') = ARRAY[f.same_a] AND pg_temp.ids(j, 'siblings') = ARRAY[f.same_a], (j->'siblings')::text);
END $$;

DO $$ BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.rec('T538-6', 'migration 469 is recorded', EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '469'), '');
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
