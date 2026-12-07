-- ZNLY-526: tests for migration 471 (get_calendar_screen.previous_due = the calendar's "previous due" rule, moved from the client into SQL). EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-526.sql
-- Own fixtures (a fresh CI database has no bookings): three owners on the smoke branch, their history in Oct 2026 and one booking each on the screen day 2026-10-10.
-- The parity test "RPC value == the OLD client lookup, per login, to the paisa" is scripts/znly-526-prevdue-golden.mjs (npx vite-node ...).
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

UPDATE public.users SET calendar_visibility = 'all', can_view_prices = true,  can_view_customer_details = false WHERE email = 'off@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = false, can_view_customer_details = true  WHERE email = 'restricted@smoke.test';
UPDATE public.organizations SET multi_service_bookings = false WHERE id = '00000000-0000-0000-0000-000000000001';

SET LOCAL session_replication_role = replica; -- triggers off while inserting (phones are written already normalised)
CREATE TEMP TABLE fx AS SELECT 'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, '00000000-0000-0000-0000-000000000001'::uuid AS org,
  'a0000000-0000-0000-0000-0000000000a1'::uuid AS admin_user, gen_random_uuid() AS svc,
  gen_random_uuid() AS kc, gen_random_uuid() AS lc, gen_random_uuid() AS sc,          -- customers K (money cases), L (shares P's phone), S (siblings)
  gen_random_uuid() AS ks, gen_random_uuid() AS ps, gen_random_uuid() AS qs, gen_random_uuid() AS ss, gen_random_uuid() AS s2, -- screen-day bookings (+ S's sibling)
  gen_random_uuid() AS k1, gen_random_uuid() AS k2,
  gen_random_uuid() AS gc, gen_random_uuid() AS hc, gen_random_uuid() AS wc, gen_random_uuid() AS gs, gen_random_uuid() AS hs, gen_random_uuid() AS ws, -- owners G, H, W (siblings by group / visit)
  gen_random_uuid() AS g_a, gen_random_uuid() AS g_b, gen_random_uuid() AS g_c, 'ff000000-0000-4000-8000-0000005260f1'::uuid AS vis;
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr) SELECT svc, org, 'Zz526 service', 30, 100 FROM fx;
INSERT INTO public.customers (id, org_id, branch_id, full_name, phone)
SELECT v.id, org, smoke, v.nm, v.ph FROM fx, LATERAL (VALUES (kc, 'Zz526 K', '+9779800526001'), (lc, 'Zz526 L', '+9779800526091'), (sc, 'Zz526 S', '+9779800526003'),
  (gc, 'Zz526 G', '+9779800526004'), (hc, 'Zz526 H', '+9779800526005'), (wc, 'Zz526 W', '+9779800526006')) v(id, nm, ph);
INSERT INTO public.bookings (id, branch_id, service_id, customer_id, customer_name, customer_phone, booking_number, date, start_time, end_time, start_datetime, end_datetime, status,
                             payment_status, base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot, visit_id, booking_group_id)
SELECT coalesce(v.id, gen_random_uuid()), smoke, svc, v.cid, v.nm, v.ph, 'BK-ZZ-526-' || v.n, v.d::date, v.t::time, v.t::time + interval '30 minutes',
       (v.d || ' ' || v.t || '+05:45')::timestamptz, (v.d || ' ' || v.t || '+05:45')::timestamptz + interval '30 minutes', v.st::booking_status, 'unpaid', v.amt, 0, v.amt,
       'Zz526 service', 30, v.amt, v.vid, v.gid
FROM fx, LATERAL (VALUES
  -- K: part payment (due 600) + refund (2000 paid, 500 back: due 500); fully paid, Cancelled and a future Confirmed never count. Screen booking KS -> 2 x 1100.
  (1,  k1,   kc,   'Zz526 K', '+9779800526001', '2026-10-01', '10:00', 'Completed', 1000, NULL::uuid, NULL::uuid),
  (2,  k2,   kc,   'Zz526 K', '+9779800526001', '2026-10-02', '10:00', 'Completed', 2000, NULL, NULL),
  (3,  NULL, kc,   'Zz526 K', '+9779800526001', '2026-10-03', '10:00', 'Completed', 800, NULL, NULL),
  (4,  NULL, kc,   'Zz526 K', '+9779800526001', '2026-10-04', '10:00', 'Cancelled', 900, NULL, NULL),
  (5,  NULL, kc,   'Zz526 K', '+9779800526001', '2026-10-20', '10:00', 'Confirmed', 700, NULL, NULL),
  (6,  ks,   kc,   'Zz526 K', '+9779800526001', '2026-10-10', '10:00', 'Confirmed', 500, NULL, NULL),
  -- P: a phone-only owner (no customer): its own unpaid Completed (due 300) counts; a customer-linked row on the same phone (L) never does. Screen PS -> 1 x 300.
  (7,  NULL, NULL, 'Zz526 P', '+9779800526002', '2026-10-01', '11:00', 'Completed', 300, NULL, NULL),
  (8,  NULL, lc,   'Zz526 L', '+9779800526002', '2026-10-02', '11:00', 'Completed', 999, NULL, NULL),
  (9,  ps,   NULL, 'Zz526 P', '+9779800526002', '2026-10-10', '11:00', 'Confirmed', 500, NULL, NULL),
  -- Q: a phone too short to be a full number (normalises to 9 characters): no owner, no key, even with a due on the same phone.
  (10, NULL, NULL, 'Zz526 Q', '12345',          '2026-10-01', '12:00', 'Completed', 400, NULL, NULL),
  (11, qs,   NULL, 'Zz526 Q', '12345',          '2026-10-10', '12:00', 'Confirmed', 500, NULL, NULL),
  -- S: an old due (250) + an unpaid Completed SIBLING on the screen day (same name and date, 400). Screen SS.
  (12, NULL, sc,   'Zz526 S', '+9779800526003', '2026-10-01', '13:00', 'Completed', 250, NULL, NULL),
  (13, s2,   sc,   'Zz526 S', '+9779800526003', '2026-10-10', '13:00', 'Completed', 400, NULL, NULL),
  (14, ss,   sc,   'Zz526 S', '+9779800526003', '2026-10-10', '14:00', 'Confirmed', 500, NULL, NULL),
  -- G: rule OFF, the screen booking has a group: a same-name same-day row in ANOTHER group is not a sibling. Screen GS -> 2 x 650.
  (15, NULL, gc,   'Zz526 G', '+9779800526004', '2026-10-01', '15:00', 'Completed', 250, NULL::uuid, NULL::uuid),
  (16, NULL, gc,   'Zz526 G', '+9779800526004', '2026-10-10', '15:00', 'Completed', 400, NULL, g_a),
  (17, gs,   gc,   'Zz526 G', '+9779800526004', '2026-10-10', '16:00', 'Confirmed', 500, NULL, g_b),
  -- H: rule OFF, same group and nothing paid: a sibling. Screen HS -> 1 x 250.
  (18, NULL, hc,   'Zz526 H', '+9779800526005', '2026-10-01', '17:00', 'Completed', 250, NULL, NULL),
  (19, NULL, hc,   'Zz526 H', '+9779800526005', '2026-10-10', '17:00', 'Completed', 400, NULL, g_c),
  (20, hs,   hc,   'Zz526 H', '+9779800526005', '2026-10-10', '18:00', 'Confirmed', 500, NULL, g_c),
  -- W: rule ON, the same visit is a sibling. Screen WS -> 1 x 250 (rule ON).
  (21, NULL, wc,   'Zz526 W', '+9779800526006', '2026-10-01', '19:00', 'Completed', 250, NULL, NULL),
  (22, NULL, wc,   'Zz526 W', '+9779800526006', '2026-10-10', '19:00', 'Completed', 400, vis, NULL),
  (23, ws,   wc,   'Zz526 W', '+9779800526006', '2026-10-10', '20:00', 'Confirmed', 500, vis, NULL)
) v(n, id, cid, nm, ph, d, t, st, amt, vid, gid);
INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by)
SELECT b.id, b.amt, 'cash', admin_user FROM fx, LATERAL (VALUES (k1, 400::numeric), (k2, 2000), ((SELECT id FROM public.bookings WHERE booking_number = 'BK-ZZ-526-3'), 800)) b(id, amt);
INSERT INTO public.payment_refunds (booking_id, org_id, amount, refunded_by, reason) SELECT k2, org, 500, admin_user, 'zz526' FROM fx;
SET LOCAL session_replication_role = origin;
GRANT SELECT ON fx TO authenticated;

CREATE FUNCTION pg_temp.pd(p_email text, p_light boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE j jsonb; BEGIN
  PERFORM pg_temp.as_user(p_email);
  j := public.get_calendar_screen((SELECT smoke FROM fx), '2026-10-10', '2026-10-10', p_light);
  EXECUTE 'RESET ROLE';
  RETURN j->'previous_due';
END $$;
CREATE FUNCTION pg_temp.v(j jsonb, id uuid) RETURNS text LANGUAGE sql AS $$ SELECT coalesce((j->id::text)::text, 'none') $$;

-- T526-1 admin, rule OFF: the money, the owners, the siblings
DO $$ DECLARE f fx%ROWTYPE; j jsonb; BEGIN
  SELECT * INTO f FROM fx; j := pg_temp.pd('admin@smoke.test');
  PERFORM pg_temp.rec('T526-1a', 'customer owner: part payment (1000 - 400) + refund (2000 - 2000 + 500) = 2 x 1100; paid / Cancelled / future rows not counted',
    pg_temp.v(j, f.ks) = '{"count": 2, "amount": 1100.00}', pg_temp.v(j, f.ks));
  PERFORM pg_temp.rec('T526-1b', 'phone-only owner: its unpaid Completed (300) counts, the customer-linked row on the same phone does not',
    pg_temp.v(j, f.ps) = '{"count": 1, "amount": 300.00}', pg_temp.v(j, f.ps));
  PERFORM pg_temp.rec('T526-1c', 'a phone shorter than a full number is no owner: no key', pg_temp.v(j, f.qs) = 'none', pg_temp.v(j, f.qs));
  PERFORM pg_temp.rec('T526-1d', 'rule OFF: the unpaid same-name same-date sibling is left out (only the old 250)',
    pg_temp.v(j, f.ss) = '{"count": 1, "amount": 250.00}', pg_temp.v(j, f.ss));
  PERFORM pg_temp.rec('T526-1e', 'the booking itself never counts (the sibling S2 sees only the old 250, not its own 400)',
    pg_temp.v(j, f.s2) = '{"count": 1, "amount": 250.00}', pg_temp.v(j, f.s2));
  PERFORM pg_temp.rec('T526-1f', 'the light payload (refresh after a booking change) carries the same previous_due', pg_temp.pd('admin@smoke.test', true) = j, '');
END $$;

-- T526-2 siblings by group (rule OFF) and by visit (rule ON); S with no visit under rule ON
DO $$ DECLARE f fx%ROWTYPE; j jsonb; BEGIN
  SELECT * INTO f FROM fx; j := pg_temp.pd('admin@smoke.test');
  PERFORM pg_temp.rec('T526-2a', 'rule OFF, the booking has a group: a same-name row in another group is NOT a sibling (250 + 400)', pg_temp.v(j, f.gs) = '{"count": 2, "amount": 650.00}', pg_temp.v(j, f.gs));
  PERFORM pg_temp.rec('T526-2b', 'rule OFF, same group and nothing paid: a sibling (only the old 250)', pg_temp.v(j, f.hs) = '{"count": 1, "amount": 250.00}', pg_temp.v(j, f.hs));
  UPDATE public.organizations SET multi_service_bookings = true WHERE id = f.org;
  j := pg_temp.pd('admin@smoke.test');
  PERFORM pg_temp.rec('T526-2c', 'rule ON, no visit on the booking: nothing is a sibling (250 + 400)', pg_temp.v(j, f.ss) = '{"count": 2, "amount": 650.00}', pg_temp.v(j, f.ss));
  PERFORM pg_temp.rec('T526-2d', 'rule ON: the same visit is a sibling (only the old 250)', pg_temp.v(j, f.ws) = '{"count": 1, "amount": 250.00}', pg_temp.v(j, f.ws));
  UPDATE public.organizations SET multi_service_bookings = false WHERE id = f.org;
END $$;

-- T526-3 logins that see less get what their old client lookup got
DO $$ DECLARE f fx%ROWTYPE; j jsonb; BEGIN
  SELECT * INTO f FROM fx;
  j := pg_temp.pd('restricted@smoke.test');
  PERFORM pg_temp.rec('T526-3a', 'no-prices login: no amounts, so no previous due at all', j = '{}'::jsonb, coalesce(j::text, 'null'));
  j := pg_temp.pd('off@smoke.test');
  PERFORM pg_temp.rec('T526-3b', 'no-details login: the phone is masked, so the phone-only owner has no key', pg_temp.v(j, f.ps) = 'none', pg_temp.v(j, f.ps));
  PERFORM pg_temp.rec('T526-3c', 'no-details login: a customer owner still gets the same money (2 x 1100)', pg_temp.v(j, f.ks) = '{"count": 2, "amount": 1100.00}', pg_temp.v(j, f.ks));
END $$;

-- T526-4 mode and record
DO $$ BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.rec('T526-4a', 'get_calendar_screen is still SECURITY INVOKER, search_path = public, plan_cache_mode = force_custom_plan; anon has no EXECUTE',
    (SELECT NOT p.prosecdef AND p.proconfig::text LIKE '%search_path=public%' AND p.proconfig::text LIKE '%plan_cache_mode=force_custom_plan%' FROM pg_proc p WHERE p.proname = 'get_calendar_screen' AND p.pronamespace = 'public'::regnamespace)
    AND NOT has_function_privilege('anon', 'public.get_calendar_screen(uuid,date,date,boolean)', 'EXECUTE'), '');
  PERFORM pg_temp.rec('T526-4b', 'migration 471 is recorded', EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '471'), '');
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
