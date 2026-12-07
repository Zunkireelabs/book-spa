-- ZNLY-495 step 4: tests for migration 463 (get_calendar_screen, _screen_bookings with start/end datetime). Local DB only. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-495-calendar.sql
-- The "RPC data == the OLD reads" golden test (through the real app code, per role, day and 4-day) is scripts/znly-495-calendar-golden.mjs (npx vite-node ...).
-- Three SEPARATE restricted logins, one flag each, made inside the transaction: own-only (staff@smoke), no-details (off@smoke), no-prices (restricted@smoke).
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

UPDATE public.users SET calendar_visibility = 'own', can_view_prices = true,  can_view_customer_details = true  WHERE email = 'staff@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = true,  can_view_customer_details = false WHERE email = 'off@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = false, can_view_customer_details = true  WHERE email = 'restricted@smoke.test';
-- fixtures: a waiting waitlist entry with a recognisable name + one already booked (not waiting)
INSERT INTO public.waitlist_entries (id, org_id, branch_id, customer_name, customer_phone, status) VALUES
  ('ff000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Zz Waiting Person', '9800000999', 'waiting'),
  ('ff000000-0000-0000-0000-000000000202', '00000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Zz Done Person', '9800000998', 'booked');
CREATE TEMP TABLE fx AS SELECT 'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, 'c9300f29-4e99-481e-8a67-897e4a463858'::uuid AS laz;
GRANT SELECT ON fx TO authenticated;

-- T495k-1 per role: bookings of the 4-day view == a plain read through the caller's RLS (masked view for a restricted login), minus Cancelled / No Show
CREATE FUNCTION pg_temp.shape(p_email text, p_restricted boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE j jsonb; n int; bad text := ''; f uuid := (SELECT smoke FROM fx); ids_rpc text[]; ids_plain text[];
BEGIN
  PERFORM pg_temp.as_user(p_email);
  j := public.get_calendar_screen(f, '2026-11-19', '2026-11-22');
  IF p_restricted THEN SELECT array_agg(id::text ORDER BY id) INTO ids_plain FROM public.bookings_safe WHERE branch_id = f AND date BETWEEN '2026-11-19' AND '2026-11-22' AND status NOT IN ('Cancelled', 'No Show');
  ELSE SELECT array_agg(id::text ORDER BY id) INTO ids_plain FROM public.bookings WHERE branch_id = f AND date BETWEEN '2026-11-19' AND '2026-11-22' AND status NOT IN ('Cancelled', 'No Show'); END IF;
  SELECT array_agg(x->>'id' ORDER BY x->>'id') INTO ids_rpc FROM jsonb_array_elements(j->'bookings') x;
  IF ids_rpc IS DISTINCT FROM ids_plain THEN bad := bad || 'ids '; END IF;
  PERFORM pg_temp.rec('T495k-1 ' || p_email, 'bookings == plain read through the caller''s RLS (not Cancelled / No Show)' || CASE WHEN p_restricted THEN ' [restricted: masked view]' ELSE '' END,
    bad = '' AND cardinality(ids_plain) > 0, 'wrong: ' || bad || '| ' || coalesce(cardinality(ids_rpc), 0) || ' / ' || coalesce(cardinality(ids_plain), 0));
END $$;
SELECT pg_temp.shape('admin@smoke.test', false);
SELECT pg_temp.shape('manager@smoke.test', false);
SELECT pg_temp.shape('viewer@smoke.test', false);
SELECT pg_temp.shape('staff@smoke.test', true);
SELECT pg_temp.shape('off@smoke.test', true);
SELECT pg_temp.shape('restricted@smoke.test', true);

-- T495k-2 the three restricted kinds, separately: own-only sees fewer bookings (its own); no-details gets masked names and no email key leak; no-prices gets NO amount keys and NO payments / refunds arrays at all
DO $$ DECLARE f uuid := (SELECT smoke FROM fx); a jsonb; own jsonb; nodet jsonb; nopr jsonb; BEGIN
  PERFORM pg_temp.as_user('admin@smoke.test');      a := public.get_calendar_screen(f, '2026-11-19', '2026-11-22');
  PERFORM pg_temp.as_user('staff@smoke.test');      own := public.get_calendar_screen(f, '2026-11-19', '2026-11-22');
  PERFORM pg_temp.as_user('off@smoke.test');        nodet := public.get_calendar_screen(f, '2026-11-19', '2026-11-22');
  PERFORM pg_temp.as_user('restricted@smoke.test'); nopr := public.get_calendar_screen(f, '2026-11-19', '2026-11-22');
  PERFORM pg_temp.rec('T495k-2a', 'own-only login: only its own bookings (fewer than the admin''s)', jsonb_array_length(own->'bookings') > 0 AND jsonb_array_length(own->'bookings') < jsonb_array_length(a->'bookings'),
    'own ' || jsonb_array_length(own->'bookings') || ' admin ' || jsonb_array_length(a->'bookings'));
  PERFORM pg_temp.rec('T495k-2b', 'no-details login: names masked (differ from the admin''s) and no customer notes (hidden by the masked view)',
    (SELECT count(*) FROM jsonb_array_elements(nodet->'bookings') x JOIN jsonb_array_elements(a->'bookings') y ON y->>'id' = x->>'id' WHERE x->>'customer_name' IS DISTINCT FROM y->>'customer_name') > 0
    AND nodet->'customer_notes' = '{}'::jsonb, 'customer_notes for a no-details login: ' || (nodet->'customer_notes')::text);
  PERFORM pg_temp.rec('T495k-2c', 'no-prices login: no amount key, no payments / payment_refunds key on any booking row',
    NOT EXISTS (SELECT 1 FROM jsonb_array_elements(nopr->'bookings') x WHERE x ?| ARRAY['base_amount', 'discount_amount', 'final_amount', 'payments', 'payment_refunds'])
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(a->'bookings') x WHERE x ? 'final_amount' AND x ? 'payments'), '');
END $$;

-- T495k-3 the waitlist: a COUNT of the waiting entries only; no waitlist row, name or phone anywhere in any role's payload (full and light)
DO $$ DECLARE e text; j jsonb; l jsonb; bad text := ''; f uuid := (SELECT smoke FROM fx); BEGIN
  FOREACH e IN ARRAY ARRAY['admin@smoke.test', 'manager@smoke.test', 'viewer@smoke.test', 'staff@smoke.test', 'off@smoke.test', 'restricted@smoke.test'] LOOP
    PERFORM pg_temp.as_user(e);
    j := public.get_calendar_screen(f, '2026-11-19', '2026-11-22'); l := public.get_calendar_screen(f, '2026-11-19', '2026-11-22', true);
    IF (j->>'waitlist_count')::int <> 1 THEN bad := bad || e || ':count '; END IF;
    IF j::text ~* 'Zz Waiting Person|Zz Done Person|9800000999|preferred_therapist_id|waitlist_entries' OR l::text ~* 'Zz Waiting Person|9800000999|waitlist' THEN bad := bad || e || ':LEAK '; END IF;
  END LOOP;
  PERFORM pg_temp.rec('T495k-3', 'waitlist_count == 1 (the waiting one) for every role; no waitlist row / name / phone in the payload', bad = '', 'bad: ' || bad);
END $$;
DO $$ DECLARE src text; BEGIN
  SELECT pg_get_functiondef(p.oid) INTO src FROM pg_proc p WHERE p.proname = 'get_calendar_screen' AND p.pronamespace = 'public'::regnamespace;
  PERFORM pg_temp.rec('T495k-3b', 'the function reads waitlist_entries only inside count(*), and no product_sale_payments / base_share_amount',
    src ~* 'count\(\*\) FROM waitlist_entries' AND (length(src) - length(regexp_replace(src, 'waitlist_entries', '', 'g'))) = length('waitlist_entries') AND src !~* 'product_sale_payments' AND src !~* 'base_share_amount', '');
END $$;

-- T495k-4 light refresh: only bookings + customer_notes + first_booking (+ previous_due since migration 471, ZNLY-526); the bookings equal the full payload's
DO $$ DECLARE f uuid := (SELECT smoke FROM fx); full_j jsonb; l jsonb; BEGIN
  PERFORM pg_temp.as_user('admin@smoke.test');
  full_j := public.get_calendar_screen(f, '2026-11-19', '2026-11-22'); l := public.get_calendar_screen(f, '2026-11-19', '2026-11-22', true);
  PERFORM pg_temp.rec('T495k-4', 'p_light: exactly {bookings, customer_notes, first_booking, previous_due}, same bookings and previous_due as the full payload',
    (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(l) k) = ARRAY['bookings', 'customer_notes', 'first_booking', 'previous_due'] AND l->'bookings' = full_j->'bookings'
    AND l->'previous_due' = full_j->'previous_due', '');
END $$;

-- T495k-5 cross-org + not-your-branch: a samis-qc admin asking for the Smoke branch gets no bookings / staff / rooms / checked-out / waitlist count 0, and no error
DO $$ DECLARE j jsonb; BEGIN
  PERFORM pg_temp.as_user('admin@samis.test');
  j := public.get_calendar_screen((SELECT smoke FROM fx), '2026-11-19', '2026-11-22');
  PERFORM pg_temp.rec('T495k-5', 'cross-org: other org''s branch -> nothing (bookings, staff, rooms, blocks, transfers, waitlist count)',
    jsonb_array_length(j->'bookings') = 0 AND jsonb_array_length(j->'therapists') = 0 AND jsonb_array_length(j->'rooms') = 0 AND jsonb_array_length(j->'blocks') = 0
    AND (j->>'waitlist_count')::int = 0, j->>'waitlist_count');
END $$;

-- T495k-6 grants, mode, recorded; _screen_bookings still carries what get_bookings_screen needs (457 / 462 tests re-run separately)
DO $$ BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.rec('T495k-6a', 'anon has no EXECUTE on get_calendar_screen / _screen_bookings',
    NOT has_function_privilege('anon', 'public.get_calendar_screen(uuid,date,date,boolean)', 'EXECUTE') AND NOT has_function_privilege('anon', 'public._screen_bookings(uuid,date,date)', 'EXECUTE'), '');
  PERFORM pg_temp.rec('T495k-6b', 'get_calendar_screen is SECURITY INVOKER, search_path = public, plan_cache_mode = force_custom_plan',
    (SELECT NOT p.prosecdef AND p.proconfig::text LIKE '%search_path=public%' AND p.proconfig::text LIKE '%plan_cache_mode=force_custom_plan%' FROM pg_proc p WHERE p.proname = 'get_calendar_screen' AND p.pronamespace = 'public'::regnamespace), '');
  PERFORM pg_temp.rec('T495k-6c', 'migration 463 is recorded', EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '463'), '');
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
