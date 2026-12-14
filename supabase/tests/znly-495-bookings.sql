-- ZNLY-495 step 3: tests for migration 457 (_screen_bookings, get_bookings_screen). Local DB only. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-495-bookings.sql
-- Acts as the local QC logins (request.jwt.claims + SET LOCAL ROLE authenticated, so RLS applies). T495b-n | what | PASS/FAIL | evidence.
-- The row-for-row "RPC == the OLD read" golden test goes through the real API: scripts/znly-495-bookings-golden.mjs (npx vite-node ...).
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
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = true,  can_view_customer_details = true  WHERE email = 'nopin@samis.test';

CREATE TEMP TABLE fx AS SELECT 'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, 'c9300f29-4e99-481e-8a67-897e4a463858'::uuid AS laz, '352de17a-4a18-459d-8262-607426049f65'::uuid AS samis;
GRANT SELECT ON fx TO authenticated;

-- T495b-1 (f) every card total == a plain COUNT(*) through the caller's own RLS (the masked view for a restricted login), per role, incl. each restricted kind.
-- "to come" and "unpaid" are checked against an independent plain query of the same rule (no paisa rounding; amounts have 2 decimals).
CREATE FUNCTION pg_temp.cards(p_email text, p_branch uuid, p_restricted boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE j jsonb; c jsonb; n_all int; n_done int; n_spa int; n_walk int; n_void int; n_come int; n_unpaid int; bad text := '';
BEGIN
  PERFORM pg_temp.as_user(p_email);
  j := public.get_bookings_screen(p_branch, '2020-01-01', '2030-12-31', p_today => '2026-12-05', p_now_hm => '12:00');
  c := j->'counts';
  IF p_restricted THEN
    SELECT count(*), count(*) FILTER (WHERE status = 'Completed'), count(*) FILTER (WHERE status = 'In-Progress'), count(*) FILTER (WHERE is_walk_in), count(*) FILTER (WHERE status IN ('Cancelled', 'No Show')),
           count(*) FILTER (WHERE status IN ('Pending', 'Confirmed') AND (date > '2026-12-05' OR (date = '2026-12-05' AND (start_time IS NULL OR start_time >= '12:00')))),
           count(*) FILTER (WHERE status IN ('Completed', 'In-Progress') AND coalesce(final_amount, base_amount, 0) > greatest(coalesce((SELECT sum(p.amount) FROM public.payments_safe p WHERE p.booking_id = b.id), 0) - coalesce((SELECT sum(r.amount) FROM public.payment_refunds_safe r WHERE r.booking_id = b.id), 0), 0))
      INTO n_all, n_done, n_spa, n_walk, n_void, n_come, n_unpaid
      FROM public.bookings_safe b WHERE b.branch_id = p_branch;
  ELSE
    SELECT count(*), count(*) FILTER (WHERE status = 'Completed'), count(*) FILTER (WHERE status = 'In-Progress'), count(*) FILTER (WHERE is_walk_in), count(*) FILTER (WHERE status IN ('Cancelled', 'No Show')),
           count(*) FILTER (WHERE status IN ('Pending', 'Confirmed') AND (date > '2026-12-05' OR (date = '2026-12-05' AND (start_time IS NULL OR start_time >= '12:00')))),
           count(*) FILTER (WHERE status IN ('Completed', 'In-Progress') AND coalesce(final_amount, base_amount, 0) > greatest(coalesce((SELECT sum(p.amount) FROM public.payments p WHERE p.booking_id = b.id), 0) - coalesce((SELECT sum(r.amount) FROM public.payment_refunds r WHERE r.booking_id = b.id), 0), 0))
      INTO n_all, n_done, n_spa, n_walk, n_void, n_come, n_unpaid
      FROM public.bookings b WHERE b.branch_id = p_branch;
  END IF;
  IF (c->>'all')::int <> n_all OR (j->>'total')::int <> n_all THEN bad := bad || 'all '; END IF;
  IF (c->>'done')::int <> n_done THEN bad := bad || 'done '; END IF;
  IF (c->>'spa')::int <> n_spa THEN bad := bad || 'spa '; END IF;
  IF (c->>'walkin')::int <> n_walk THEN bad := bad || 'walkin '; END IF;
  IF (c->>'void')::int <> n_void THEN bad := bad || 'void '; END IF;
  IF (c->>'come')::int <> n_come THEN bad := bad || 'come '; END IF;
  IF (c->>'unpaid')::int <> n_unpaid THEN bad := bad || 'unpaid '; END IF;
  PERFORM pg_temp.rec('T495b-1 ' || p_email, '(f) cards == plain COUNT(*) (all, done, spa, walkin, void, come, unpaid)' || CASE WHEN p_restricted THEN ' [restricted: masked view]' ELSE '' END,
    bad = '' AND n_all > 0, 'wrong: ' || bad || '| ' || c::text || ' plain all ' || n_all);
END $$;
SELECT pg_temp.cards('admin@smoke.test',    (SELECT smoke FROM fx), false);
SELECT pg_temp.cards('manager@smoke.test',  (SELECT smoke FROM fx), false);
SELECT pg_temp.cards('viewer@smoke.test',   (SELECT smoke FROM fx), false);
SELECT pg_temp.cards('admin@samis-import-qc.test', (SELECT laz FROM fx), false);
SELECT pg_temp.cards('staff@smoke.test',      (SELECT smoke FROM fx), true);   -- own-only
SELECT pg_temp.cards('off@smoke.test',        (SELECT smoke FROM fx), true);   -- no-details
SELECT pg_temp.cards('restricted@smoke.test', (SELECT smoke FROM fx), true);   -- no-prices

-- T495b-2 restricted shapes: own-only sees only its own bookings (fewer than the branch), no-details has masked names and no emails, no-prices has NULL amounts and unpaid = 0
DO $$ DECLARE a jsonb; own jsonb; nodet jsonb; nopr jsonb; f uuid := (SELECT smoke FROM fx); full_n int; r record; m_ok boolean; BEGIN
  PERFORM pg_temp.as_user('admin@smoke.test');    a := public.get_bookings_screen(f, '2020-01-01', '2030-12-31');
  PERFORM pg_temp.as_user('staff@smoke.test');    own := public.get_bookings_screen(f, '2020-01-01', '2030-12-31');
  PERFORM pg_temp.as_user('off@smoke.test');      nodet := public.get_bookings_screen(f, '2020-01-01', '2030-12-31');
  PERFORM pg_temp.as_user('restricted@smoke.test'); nopr := public.get_bookings_screen(f, '2020-01-01', '2030-12-31');
  PERFORM pg_temp.rec('T495b-2a', 'own-only login: fewer rows than the branch (its own only)',
    (own->>'total')::int > 0 AND (own->>'total')::int < (a->>'total')::int, 'own ' || (own->>'total') || ' of ' || (a->>'total'));
  PERFORM pg_temp.rec('T495b-2b', 'no-details login: customer names masked (no row equals the admin''s unmasked name) and no customer_email',
    NOT EXISTS (SELECT 1 FROM jsonb_array_elements(nodet->'rows') x WHERE x->>'customer_email' IS NOT NULL)
    AND (SELECT count(*) FROM jsonb_array_elements(nodet->'rows') x JOIN jsonb_array_elements(a->'rows') y ON y->>'id' = x->>'id' WHERE x->>'customer_name' IS DISTINCT FROM y->>'customer_name') > 0,
    'masked rows differ from admin: ' || (SELECT count(*) FROM jsonb_array_elements(nodet->'rows') x JOIN jsonb_array_elements(a->'rows') y ON y->>'id' = x->>'id' WHERE x->>'customer_name' IS DISTINCT FROM y->>'customer_name'));
  PERFORM pg_temp.rec('T495b-2c', 'no-prices login: no amount on any row, unpaid card is 0',
    NOT EXISTS (SELECT 1 FROM jsonb_array_elements(nopr->'rows') x WHERE x->'final_amount' <> 'null'::jsonb OR x->'base_amount' <> 'null'::jsonb OR x->'discount_amount' <> 'null'::jsonb)
    AND (nopr->'counts'->>'unpaid')::int = 0 AND (a->'counts'->>'unpaid')::int > 0, 'unpaid ' || (nopr->'counts'->>'unpaid') || ' (admin ' || (a->'counts'->>'unpaid') || ')');
  -- ZNLY-569 (migration 477): the payment / refund embeds come from the masked views for a restricted login
  PERFORM pg_temp.rec('T495b-2d', 'no-prices login: payment and refund embeds carry no amount (admin''s do)',
    NOT EXISTS (SELECT 1 FROM jsonb_array_elements(nopr->'rows') x, jsonb_array_elements(x->'payments' || x->'payment_refunds') e WHERE e->'amount' <> 'null'::jsonb)
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(nopr->'rows') x WHERE jsonb_array_length(x->'payments') > 0)
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(a->'rows') x, jsonb_array_elements(x->'payments') e WHERE e->'amount' <> 'null'::jsonb), '');
END $$;

-- T495b-10 (ZNLY-569, migration 477): one get_bookings_screen call evaluates _screen_restricted() at most twice (its own + _screen_bookings'), was 10
DO $$ DECLARE n0 bigint; n1 bigint; BEGIN
  EXECUTE 'RESET ROLE';
  SET LOCAL track_functions = 'all';
  n0 := coalesce(pg_stat_get_xact_function_calls('public._screen_restricted'::regproc), 0);
  PERFORM pg_temp.as_user('restricted@smoke.test');
  PERFORM public.get_bookings_screen((SELECT smoke FROM fx), '2020-01-01', '2030-12-31');
  EXECUTE 'RESET ROLE';
  n1 := coalesce(pg_stat_get_xact_function_calls('public._screen_restricted'::regproc), 0);
  PERFORM pg_temp.rec('T495b-10', '_screen_restricted() runs at most twice per get_bookings_screen call', n1 - n0 BETWEEN 1 AND 2, (n1 - n0) || ' calls');
END $$;

-- T495b-3 no leak: a restricted login's rows never carry a column the masked view hides (customer_email for no-details), and nothing reads waitlist / combo shares / product_sale_payments
DO $$ DECLARE src text; BEGIN
  SELECT string_agg(pg_get_functiondef(p.oid), ' ') INTO src FROM pg_proc p WHERE p.proname IN ('get_bookings_screen', '_screen_bookings') AND p.pronamespace = 'public'::regnamespace;
  PERFORM pg_temp.rec('T495b-3', 'functions read no waitlist_entries, product_sale_payments or booking_combo_items (base_share_amount)',
    src !~* 'waitlist' AND src !~* 'product_sale_payments' AND src !~* 'booking_combo_items' AND src !~* 'base_share_amount', '');
END $$;

-- T495b-4 cross-org: a samis-qc admin asking for the Smoke branch gets 0 rows and zero counts (no error); a null branch returns only its own org's bookings
DO $$ DECLARE j jsonb; k jsonb; own int; leak int; BEGIN
  PERFORM pg_temp.as_user('admin@samis.test');
  j := public.get_bookings_screen((SELECT smoke FROM fx), '2020-01-01', '2030-12-31');
  k := public.get_bookings_screen(NULL, '2020-01-01', '2030-12-31', 500);
  SELECT count(*) INTO own FROM public.bookings;
  SELECT count(*) INTO leak FROM jsonb_array_elements(k->'rows') x WHERE (x->>'branch_id')::uuid = (SELECT smoke FROM fx);
  PERFORM pg_temp.rec('T495b-4', 'cross-org: other org''s branch -> 0 rows / 0 counts; Overall (null branch) total == own COUNT, no leaked row',
    (j->>'total')::int = 0 AND jsonb_array_length(j->'rows') = 0 AND (j->'counts'->>'all')::int = 0 AND (k->>'total')::int = own AND leak = 0, 'other ' || (j->>'total') || ' / overall ' || (k->>'total') || ' own ' || own);
END $$;

-- T495b-5 cap and paging: p_limit above 500 is cut to 500; offset pages add up to total with no gap or repeat; "Showing 500 of M" needs total > rows
DO $$ DECLARE p1 jsonb; p2 jsonb; p3 jsonb; ids text[]; BEGIN
  PERFORM pg_temp.as_user('admin@samis-import-qc.test');
  p1 := public.get_bookings_screen((SELECT laz FROM fx), '2020-01-01', '2030-12-31', 100000, 0);
  p2 := public.get_bookings_screen((SELECT laz FROM fx), '2020-01-01', '2030-12-31', 500, 500);
  p3 := public.get_bookings_screen((SELECT laz FROM fx), '2020-01-01', '2030-12-31', 500, 1000);
  SELECT array_agg(x->>'id') INTO ids FROM (SELECT x FROM jsonb_array_elements(p1->'rows') x UNION ALL SELECT x FROM jsonb_array_elements(p2->'rows') x UNION ALL SELECT x FROM jsonb_array_elements(p3->'rows') x) q;
  PERFORM pg_temp.rec('T495b-5', 'cap 500: limit 100000 -> 500 rows; three pages cover the range exactly once (no gap, no repeat)',
    jsonb_array_length(p1->'rows') = 500 AND (p1->>'total')::int > 500 AND cardinality(ids) = (p1->>'total')::int AND (SELECT count(DISTINCT i) FROM unnest(ids) i) = cardinality(ids),
    'rows ' || jsonb_array_length(p1->'rows') || ' total ' || (p1->>'total') || ' paged ' || cardinality(ids));
END $$;

-- T495b-6 roster: eligibility only when asked, and equal to service_eligibility_for_branch; rooms / hours folded in
DO $$ DECLARE a jsonb; b jsonb; f uuid := (SELECT smoke FROM fx); BEGIN
  PERFORM pg_temp.as_user('admin@smoke.test');
  a := public.get_bookings_screen(f, '2026-12-05', '2026-12-05', p_with_roster => false);
  b := public.get_bookings_screen(f, '2026-12-05', '2026-12-05', p_with_roster => true);
  PERFORM pg_temp.rec('T495b-6', 'roster appears only with p_with_roster and equals service_eligibility_for_branch; rooms and branch hours present',
    a->'roster' = 'null'::jsonb AND b->'roster'->'eligibility' = public.service_eligibility_for_branch(f)
    AND jsonb_array_length(b->'rooms') = (SELECT count(*) FROM public.rooms WHERE branch_id = f AND is_active) AND b->'branch'->>'open_time' IS NOT NULL, '');
END $$;

-- T495b-8 (f) with filters (migration 462): the filtered total == a plain COUNT(*) through the caller's own RLS (masked view for a restricted login), and the cards
-- ignore the chip but keep the other filters, per role incl. the three restricted kinds. Filter = one service + chip 'done' + a name fragment search.
CREATE FUNCTION pg_temp.filtered(p_email text, p_branch uuid, p_restricted boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE svc uuid; frag text; j jsonb; n_f int; n_svc_all int; n_search int; j2 jsonb; j3 jsonb; bad text := '';
BEGIN
  PERFORM pg_temp.as_user(p_email);
  IF p_restricted THEN
    SELECT service_id, lower(split_part(customer_name, ' ', 1)) INTO svc, frag FROM public.bookings_safe WHERE branch_id = p_branch AND service_id IS NOT NULL AND status = 'Completed' LIMIT 1;
  ELSE
    SELECT service_id, lower(split_part(customer_name, ' ', 1)) INTO svc, frag FROM public.bookings WHERE branch_id = p_branch AND service_id IS NOT NULL AND status = 'Completed' LIMIT 1;
  END IF;
  j  := public.get_bookings_screen(p_branch, '2020-01-01', '2030-12-31', p_view => 'done', p_service => svc, p_today => '2026-12-05', p_now_hm => '12:00');
  j2 := public.get_bookings_screen(p_branch, '2020-01-01', '2030-12-31', p_service => svc, p_today => '2026-12-05', p_now_hm => '12:00');
  j3 := public.get_bookings_screen(p_branch, '2020-01-01', '2030-12-31', p_q => frag, p_today => '2026-12-05', p_now_hm => '12:00');
  IF p_restricted THEN
    SELECT count(*) INTO n_f FROM public.bookings_safe WHERE branch_id = p_branch AND status = 'Completed' AND service_id = svc;
    SELECT count(*) INTO n_svc_all FROM public.bookings_safe WHERE branch_id = p_branch AND service_id = svc;
    SELECT count(*) INTO n_search FROM public.bookings_safe WHERE branch_id = p_branch AND strpos(lower(coalesce(customer_name, '')), frag) > 0;
  ELSE
    SELECT count(*) INTO n_f FROM public.bookings WHERE branch_id = p_branch AND status = 'Completed' AND service_id = svc;
    SELECT count(*) INTO n_svc_all FROM public.bookings WHERE branch_id = p_branch AND service_id = svc;
    SELECT count(*) INTO n_search FROM public.bookings WHERE branch_id = p_branch AND strpos(lower(coalesce(customer_name, '')), frag) > 0;
  END IF;
  IF (j->>'total')::int <> n_f THEN bad := bad || 'total(done+service) '; END IF;
  IF (j->'counts'->>'all')::int <> n_svc_all OR (j2->>'total')::int <> n_svc_all THEN bad := bad || 'cards ignore chip but keep service '; END IF;
  IF (j3->>'total')::int < n_search THEN bad := bad || 'search<plain '; END IF;   -- name OR booking number OR phone: never fewer than the name matches
  IF (j->>'total')::int > (j->'counts'->>'all')::int THEN bad := bad || 'total>cards '; END IF;
  PERFORM pg_temp.rec('T495b-8 ' || p_email, '(f) filtered total == plain COUNT(*) (chip done + service); cards keep the service filter, ignore the chip; search >= plain name count',
    bad = '' AND n_f > 0, 'wrong: ' || bad || '| done+service ' || (j->>'total') || '/' || n_f || ' service cards ' || (j->'counts'->>'all') || '/' || n_svc_all || ' search ' || (j3->>'total') || '/' || n_search);
END $$;
SELECT pg_temp.filtered('admin@smoke.test',    (SELECT smoke FROM fx), false);
SELECT pg_temp.filtered('manager@smoke.test',  (SELECT smoke FROM fx), false);
SELECT pg_temp.filtered('viewer@smoke.test',   (SELECT smoke FROM fx), false);
SELECT pg_temp.filtered('admin@samis-import-qc.test', (SELECT laz FROM fx), false);
SELECT pg_temp.filtered('staff@smoke.test',      (SELECT smoke FROM fx), true);
SELECT pg_temp.filtered('off@smoke.test',        (SELECT smoke FROM fx), true);
SELECT pg_temp.filtered('restricted@smoke.test', (SELECT smoke FROM fx), true);

-- T495b-9 a filtered list is capped in SQL too: on the big tenant a 500-row page of a filtered range with total > 500 (no browser paging), no gap or repeat across pages
DO $$ DECLARE a jsonb; b jsonb; c jsonb; ids text[]; BEGIN
  PERFORM pg_temp.as_user('admin@samis-import-qc.test');
  a := public.get_bookings_screen((SELECT laz FROM fx), '2020-01-01', '2030-12-31', 500, 0,    p_view => 'done', p_sort => 'customer');
  b := public.get_bookings_screen((SELECT laz FROM fx), '2020-01-01', '2030-12-31', 500, 500,  p_view => 'done', p_sort => 'customer');
  c := public.get_bookings_screen((SELECT laz FROM fx), '2020-01-01', '2030-12-31', 500, 1000, p_view => 'done', p_sort => 'customer');
  SELECT array_agg(x->>'id') INTO ids FROM (SELECT x FROM jsonb_array_elements(a->'rows') x UNION ALL SELECT x FROM jsonb_array_elements(b->'rows') x UNION ALL SELECT x FROM jsonb_array_elements(c->'rows') x) q;
  PERFORM pg_temp.rec('T495b-9', 'filtered + sorted pages: page 1 is 500 rows of total > 500; pages cover the filtered total exactly once',
    jsonb_array_length(a->'rows') = 500 AND (a->>'total')::int > 500 AND cardinality(ids) = (a->>'total')::int AND (SELECT count(DISTINCT i) FROM unnest(ids) i) = cardinality(ids), 'total ' || (a->>'total') || ' paged ' || cardinality(ids));
END $$;

-- T495b-7 grants, mode, recorded
DO $$ BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.rec('T495b-7a', 'anon has no EXECUTE on get_bookings_screen / _screen_bookings',
    NOT has_function_privilege('anon', 'public.get_bookings_screen(uuid,date,date,integer,integer,boolean,date,text,text,uuid,uuid,uuid,text,text)', 'EXECUTE') AND NOT has_function_privilege('anon', 'public._screen_bookings(uuid,date,date)', 'EXECUTE'), '');
  PERFORM pg_temp.rec('T495b-7b', 'both functions are SECURITY INVOKER with search_path = public',
    (SELECT count(*) = 2 AND bool_and(NOT p.prosecdef) AND bool_and(p.proconfig::text LIKE '%search_path=public%') FROM pg_proc p WHERE p.proname IN ('get_bookings_screen', '_screen_bookings') AND p.pronamespace = 'public'::regnamespace), '');
  PERFORM pg_temp.rec('T495b-7c', 'migrations 457 and 462 are recorded; _screen_bookings does not pin a view type (a DROP VIEW of bookings_safe is not blocked by it)',
    (SELECT count(*) = 2 FROM public.schema_migrations WHERE version IN ('457', '462'))
    AND NOT EXISTS (SELECT 1 FROM pg_depend d JOIN pg_proc p ON p.oid = d.objid WHERE p.proname = '_screen_bookings' AND d.refobjid = 'public.bookings_safe'::regclass), '');
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
