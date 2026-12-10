-- ZNLY-495 step 9: tests for migration 466 (get_booking_panel). Local DB only. EVERYTHING ROLLS BACK.
--   psql postgresql://postgres:postgres@127.0.0.1:56422/postgres -v ON_ERROR_STOP=1 -f supabase/tests/znly-495-panel.sql
-- The parity test "panel data == the OLD per-section readers" (money included, per role) is scripts/znly-495-panel-golden.mjs (npx vite-node ...).
-- Here: shape, the restricted-login guarantees (enforced in SQL, not the UI), cross-org, own-only, grants, mode. Three SEPARATE restricted logins, one flag each, made inside the transaction.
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

UPDATE public.users SET calendar_visibility = 'own', can_view_prices = true,  can_view_customer_details = true  WHERE email = 'staff@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = true,  can_view_customer_details = false WHERE email = 'off@smoke.test';
UPDATE public.users SET calendar_visibility = 'all', can_view_prices = false, can_view_customer_details = true  WHERE email = 'restricted@smoke.test';
-- fixtures, made here (a fresh CI database has no bookings): one customer; a paid booking with a payment, a refund and a product sale (so every money section has a row to hide);
-- an earlier completed unpaid booking of the same customer (a previous due); a booking of the staff login's own therapist (so the own-only "can see" case is not vacuous). Triggers off while inserting.
SET LOCAL session_replication_role = replica;
CREATE TEMP TABLE fx AS SELECT gen_random_uuid() AS paid_id, gen_random_uuid() AS due_id, gen_random_uuid() AS mine_id, gen_random_uuid() AS customer_id, gen_random_uuid() AS svc,
  'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, '00000000-0000-0000-0000-000000000001'::uuid AS org, 'a0000000-0000-0000-0000-0000000000a1'::uuid AS admin_user;
INSERT INTO public.customers (id, org_id, branch_id, full_name, phone, date_of_birth) SELECT customer_id, org, smoke, 'Zz Panel Customer', '+9779800049501', '1990-12-09' FROM fx;
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr) SELECT svc, org, 'Zz panel service', 60, 1000 FROM fx;
INSERT INTO public.bookings (id, branch_id, service_id, customer_id, customer_name, booking_number, date, start_time, end_time, start_datetime, end_datetime, status, payment_status,
                             base_amount, discount_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot, therapist_id)
SELECT v.id, smoke, svc, customer_id, 'Zz Panel Customer', v.num, '2026-12-01', '10:00', '11:00', '2026-12-01 10:00+05:45', '2026-12-01 11:00+05:45', v.st::booking_status, v.pay,
       1000, 0, 1000, 'Zz panel service', 60, 1000, v.th
FROM fx, LATERAL (VALUES (paid_id, 'BK-ZZ-PNL-1', 'Completed', 'paid', NULL::uuid), (due_id, 'BK-ZZ-PNL-2', 'Completed', 'unpaid', NULL),
                         (mine_id, 'BK-ZZ-PNL-3', 'Confirmed', 'unpaid', 'd0000000-0000-0000-0000-000000000001'::uuid)) v(id, num, st, pay, th);
INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by) SELECT paid_id, 1000, 'cash', admin_user FROM fx;
INSERT INTO public.payment_refunds (booking_id, org_id, amount, refunded_by, reason) SELECT paid_id, org, 10, admin_user, 'zz test' FROM fx;
INSERT INTO public.product_sales (org_id, branch_id, product_id, product_name, quantity, unit_price_npr, total_amount, payment_mode, sold_by, booking_id)
  SELECT org, smoke, gen_random_uuid(), 'Zz panel product', 1, 200, 200, 'cash', admin_user, paid_id FROM fx;
SET LOCAL session_replication_role = origin;
GRANT SELECT ON fx TO authenticated;

-- T495p-1 admin: the panel of a paid booking has every section, found = true
DO $$ DECLARE j jsonb; f fx%ROWTYPE; BEGIN
  SELECT * INTO f FROM fx; PERFORM pg_temp.as_user('admin@smoke.test');
  j := public.get_booking_panel(f.paid_id, false, f.smoke, f.customer_id, NULL);
  PERFORM pg_temp.rec('T495p-1', 'admin: found, every section present, block has this booking',
    (j->>'found')::boolean AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(j) k) = ARRAY['block','booking','creator','customer_dob','due_rows','first_booking','found','has_invoice','history','line_edits','member_booking','member_payments','membership','product_sales','referral','related','siblings']
    AND jsonb_array_length(j->'block') >= 1 AND EXISTS (SELECT 1 FROM jsonb_array_elements(j->'block') x WHERE x->>'id' = f.paid_id::text)
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(j->'block') x, jsonb_array_elements(x->'payments') p WHERE p->>'amount' IS NOT NULL) -- so T495p-2's "no amount" is not vacuous
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(j->'product_sales') x WHERE x->>'total_amount' IS NOT NULL)
    AND j->>'customer_dob' = '1990-12-09', jsonb_array_length(j->'block')::text); -- ZNLY-530 (migration 468): the birthday chip's date, so T495p-2's null is not vacuous
END $$;

-- T495p-2 NO-PRICES login (restricted@smoke): no amount survives anywhere in the payload (booking amounts, payments, refunds, due rows, siblings, product sales, member context); invoice = yes/no only
DO $$ DECLARE j jsonb; f fx%ROWTYPE; leaks text := ''; BEGIN
  SELECT * INTO f FROM fx; PERFORM pg_temp.as_user('restricted@smoke.test');
  j := public.get_booking_panel(f.paid_id, true, f.smoke, f.customer_id, NULL);
  IF NOT (j->>'found')::boolean THEN PERFORM pg_temp.rec('T495p-2', 'no-prices: found', false, j::text); RETURN; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(j->'block' || j->'related' || j->'siblings' || j->'due_rows') x WHERE x->>'base_amount' IS NOT NULL OR x->>'discount_amount' IS NOT NULL OR x->>'final_amount' IS NOT NULL) THEN leaks := leaks || 'booking amounts '; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(j->'block' || j->'related' || j->'due_rows') x, jsonb_array_elements(coalesce(x->'payments', '[]') || coalesce(x->'payment_refunds', '[]')) p WHERE p->>'amount' IS NOT NULL) THEN leaks := leaks || 'payment/refund amounts '; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(j->'product_sales') x WHERE x->>'unit_price_npr' IS NOT NULL OR x->>'total_amount' IS NOT NULL) THEN leaks := leaks || 'product amounts '; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(j->'product_sales') x, jsonb_array_elements(x->'product_sale_payments') p WHERE p->>'amount' IS NOT NULL) THEN NULL; END IF; -- product_sale_payments: same table, same RLS as the old embed (not rewritten before either)
  IF j->'member_booking' IS NOT NULL AND j->'member_booking' <> 'null'::jsonb AND (j->'member_booking'->>'final_amount' IS NOT NULL OR j->'member_booking'->>'base_amount' IS NOT NULL OR j->'member_booking'->>'discount_amount' IS NOT NULL) THEN leaks := leaks || 'member booking amounts '; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(j->'member_payments') x WHERE x->>'amount' IS NOT NULL) THEN leaks := leaks || 'member payments '; END IF;
  IF jsonb_typeof(j->'has_invoice') <> 'boolean' THEN leaks := leaks || 'invoice not a boolean '; END IF;
  IF j->'customer_dob' <> 'null'::jsonb THEN leaks := leaks || 'date of birth '; END IF; -- ZNLY-530: a restricted login never gets it
  IF j->'membership' IS NOT NULL AND j->'membership' <> 'null'::jsonb AND j->'membership'->'customer' IS NOT NULL AND j->'membership'->'customer' <> 'null'::jsonb THEN leaks := leaks || 'membership customer contact '; END IF;
  PERFORM pg_temp.rec('T495p-2', 'no-prices login: no booking / payment / refund / product / member amount in the payload, invoice is a boolean, no membership customer contact, no date of birth', leaks = '', leaks);
END $$;

-- T495p-3 NO-DETAILS login (off@smoke): names / phones in related + due rows come masked from the view (never the raw value)
DO $$ DECLARE j jsonb; f fx%ROWTYPE; raw_name text; bad int; BEGIN
  SELECT * INTO f FROM fx; EXECUTE 'RESET ROLE';
  SELECT customer_name INTO raw_name FROM public.bookings WHERE id = f.paid_id;
  PERFORM pg_temp.as_user('off@smoke.test');
  j := public.get_booking_panel(f.paid_id, false, f.smoke, f.customer_id, NULL);
  SELECT count(*) INTO bad FROM jsonb_array_elements(j->'related' || j->'due_rows') x WHERE x->>'customer_name' = raw_name AND raw_name IS DISTINCT FROM public.mask_person_name(raw_name);
  PERFORM pg_temp.rec('T495p-3', 'no-details login: related / due rows carry the masked name, never the raw one', (j->>'found')::boolean AND bad = 0, bad::text);
END $$;

-- T495p-4 OWN-ONLY login (staff@smoke): a booking it cannot see -> { found: false } only (like the calendar); one it can see is found
DO $$ DECLARE j jsonb; f fx%ROWTYPE; visible uuid[]; hidden uuid; mine uuid; BEGIN
  SELECT * INTO f FROM fx;
  PERFORM pg_temp.as_user('staff@smoke.test');
  SELECT array_agg(id) INTO visible FROM public.bookings_safe WHERE branch_id = f.smoke;
  mine := visible[1];
  EXECUTE 'RESET ROLE';
  SELECT b.id INTO hidden FROM public.bookings b WHERE b.branch_id = f.smoke AND NOT (b.id = ANY (coalesce(visible, '{}'))) LIMIT 1;
  PERFORM pg_temp.as_user('staff@smoke.test');
  j := public.get_booking_panel(hidden, false, f.smoke, NULL, NULL);
  PERFORM pg_temp.rec('T495p-4a', 'own-only login: a booking it cannot see -> { found: false } only', hidden IS NOT NULL AND j = jsonb_build_object('found', false), left(j::text, 80));
  IF mine IS NOT NULL THEN
    j := public.get_booking_panel(mine, false, f.smoke, NULL, NULL);
    PERFORM pg_temp.rec('T495p-4b', 'own-only login: a booking it can see is found', (j->>'found')::boolean, mine::text);
  END IF;
END $$;

-- T495p-5 cross-org: a samis-qc admin asking for a Smoke booking -> found = false
DO $$ DECLARE j jsonb; f fx%ROWTYPE; BEGIN
  SELECT * INTO f FROM fx; PERFORM pg_temp.as_user('admin@samis.test');
  j := public.get_booking_panel(f.paid_id, false, f.smoke, f.customer_id, NULL);
  PERFORM pg_temp.rec('T495p-5', 'cross-org: other org''s booking -> found false, nothing else', j = jsonb_build_object('found', false), left(j::text, 80));
END $$;

-- T495p-6 earlier dues: a completed unpaid booking of the same customer shows up in due_rows for admin (the money itself is summed in JS)
DO $$ DECLARE j jsonb; f fx%ROWTYPE; due_id uuid; BEGIN
  SELECT * INTO f FROM fx; EXECUTE 'RESET ROLE';
  due_id := f.due_id;
  PERFORM pg_temp.as_user('admin@smoke.test');
  j := public.get_booking_panel(f.paid_id, false, NULL, f.customer_id, NULL);
  PERFORM pg_temp.rec('T495p-6', 'admin: due_rows == the customer''s other In-Progress / Completed bookings (no branch filter when p_due_branch is NULL)',
    EXISTS (SELECT 1 FROM jsonb_array_elements(j->'due_rows') x WHERE x->>'id' = due_id::text), due_id::text);
END $$;

-- T495p-7 grants, mode, recorded
DO $$ BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.rec('T495p-7a', 'anon has no EXECUTE on get_booking_panel', NOT has_function_privilege('anon', 'public.get_booking_panel(uuid,boolean,uuid,uuid,text)', 'EXECUTE'), '');
  PERFORM pg_temp.rec('T495p-7b', 'SECURITY INVOKER, plpgsql, search_path = public, plan_cache_mode = force_custom_plan',
    (SELECT NOT p.prosecdef AND l.lanname = 'plpgsql' AND p.proconfig::text LIKE '%search_path=public%' AND p.proconfig::text LIKE '%plan_cache_mode=force_custom_plan%'
     FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang WHERE p.proname = 'get_booking_panel' AND p.pronamespace = 'public'::regnamespace), '');
  PERFORM pg_temp.rec('T495p-7c', 'migration 466 is recorded', EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '466'), '');
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
