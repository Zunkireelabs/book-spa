-- ZNLY-611: tests for migration 489 (a combo's price = the sum of its steps). EVERYTHING ROLLS BACK.
--   Runner: scripts/ci/db-up.sh + scripts/ci/run-db-tests.sh (fixtures/qc-tenants.sql). Last line: FAILS: 0.
-- Cases: A1 all steps fixed -> exact sum, price_type fixed, no offer   B1 one step tiered -> "from" (min) and max, price_type tiered
--   C1 a step with no price set -> counted in missing_steps, adds 0   D1 a combo with no steps -> no summary row, no price online
--   E1 non-combo rows are unchanged (price, offer)   F1 staff RPC: exact price per (service, staff) = service_price_for_therapist
--   G1 grants (by privilege check) directly   G2 service_combo_prices sees only the caller's org
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;
CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;
GRANT ALL ON res TO anon, authenticated, service_role;

CREATE TEMP TABLE fx AS SELECT gen_random_uuid() AS ca, gen_random_uuid() AS cb, gen_random_uuid() AS cc, gen_random_uuid() AS cd, gen_random_uuid() AS plain,
  gen_random_uuid() AS s1, gen_random_uuid() AS s2, gen_random_uuid() AS s3, gen_random_uuid() AS s4, gen_random_uuid() AS tier, gen_random_uuid() AS th,
  '00000000-0000-0000-0000-000000000001'::uuid AS org, 'b0000000-0000-0000-0000-000000000001'::uuid AS smoke,
  'a0000000-0000-0000-0000-0000000000a1'::uuid AS admin;
GRANT SELECT ON fx TO anon, authenticated, service_role;

INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr, is_combo, offer_enabled, offer_type, offer_value)
  SELECT ca, org, 'Zz 611 combo fixed', 90, 100, true, true, 'percent', 50 FROM fx
  UNION ALL SELECT cb, org, 'Zz 611 combo tiered', 90, 100, true, false, NULL, NULL FROM fx
  UNION ALL SELECT cc, org, 'Zz 611 combo unpriced', 90, 100, true, false, NULL, NULL FROM fx
  UNION ALL SELECT cd, org, 'Zz 611 combo empty', 90, 100, true, false, NULL, NULL FROM fx
  UNION ALL SELECT plain, org, 'Zz 611 plain', 30, 400, false, true, 'percent', 25 FROM fx
  UNION ALL SELECT s1, org, 'Zz 611 step one', 60, 1000, false, false, NULL, NULL FROM fx
  UNION ALL SELECT s2, org, 'Zz 611 step two', 30, 800, false, false, NULL, NULL FROM fx
  UNION ALL SELECT s4, org, 'Zz 611 step four', 30, 800, false, false, NULL, NULL FROM fx;
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr, price_type) SELECT s3, org, 'Zz 611 step none', 30, 0, 'no_default' FROM fx;
INSERT INTO public.combo_package_components (combo_service_id, service_id, display_order)
  SELECT ca, s1, 0 FROM fx UNION ALL SELECT ca, s4, 1 FROM fx
  UNION ALL SELECT cb, s1, 0 FROM fx UNION ALL SELECT cb, s2, 1 FROM fx
  UNION ALL SELECT cc, s1, 0 FROM fx UNION ALL SELECT cc, s3, 1 FROM fx;
INSERT INTO public.price_tiers (id, org_id, name) SELECT tier, org, 'Zz 611 tier' FROM fx;
INSERT INTO public.service_tier_prices (service_id, price_tier_id, price_npr) SELECT s2, tier, 700 FROM fx;
INSERT INTO public.therapists (id, org_id, branch_id, name, gender, is_active, is_service_staff, show_online, price_tier_id)
  SELECT th, org, smoke, 'Zz 611 tiered staff', 'Female', true, true, true, tier FROM fx;

SET LOCAL ROLE anon;
DO $$ DECLARE f fx; r record; BEGIN
  SELECT * INTO f FROM fx;
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.ca;
  PERFORM pg_temp.rec('A1', 'all steps fixed: exact sum, fixed, no offer', r.price_npr = 1800 AND r.effective_price_npr = 1800 AND r.min_price = 1800 AND r.max_price = 1800
    AND r.price_type = 'fixed' AND NOT r.is_on_offer AND r.original_price_npr IS NULL, to_json(r)::text);
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.cb;
  PERFORM pg_temp.rec('B1', 'a tiered step: from = lowest sum, max = highest sum, tiered', r.price_npr = 1700 AND r.min_price = 1700 AND r.max_price = 1800 AND r.price_type = 'tiered', to_json(r)::text);
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.cc;
  PERFORM pg_temp.rec('C1', 'a step with no price adds 0 and is still listed', r.price_npr = 1000, to_json(r)::text);
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.cd;
  PERFORM pg_temp.rec('D1', 'a combo with no steps: no price on offer', r.id IS NOT NULL AND r.price_npr IS NULL AND r.min_price IS NULL, to_json(r)::text);
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.plain;
  PERFORM pg_temp.rec('E1', 'a plain service is unchanged (price + offer)', r.price_npr = 400 AND r.is_on_offer AND r.effective_price_npr = 300, to_json(r)::text);
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$ DECLARE f fx; e text; n int; r record; BEGIN
  SELECT * INTO f FROM fx;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', f.admin, 'role', 'authenticated')::text, true);
  -- by privilege, not by calling it: a denied call crashes some local Postgres builds (also seen with service_min_tier_prices)
  PERFORM pg_temp.rec('G1', 'no login role can call combo_price_summary; the two staff RPCs are authenticated-only',
    NOT has_function_privilege('anon', 'public.combo_price_summary(uuid[])', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.combo_price_summary(uuid[])', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.service_combo_prices()', 'EXECUTE') AND NOT has_function_privilege('anon', 'public.service_combo_prices()', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.service_prices_for_staff(jsonb)', 'EXECUTE') AND NOT has_function_privilege('anon', 'public.service_prices_for_staff(jsonb)', 'EXECUTE'), '');
  SELECT * INTO r FROM public.service_combo_prices() WHERE combo_id = f.cb;
  PERFORM pg_temp.rec('B2', 'staff picker rows: tiered combo min/max, 2 steps', r.min_total = 1700 AND r.max_total = 1800 AND r.step_count = 2 AND r.missing_steps = 0, to_json(r)::text);
  SELECT * INTO r FROM public.service_combo_prices() WHERE combo_id = f.cc;
  PERFORM pg_temp.rec('C2', 'staff picker rows: the unpriced step is counted', r.missing_steps = 1 AND r.min_total = 1000, to_json(r)::text);
  SELECT count(*) INTO n FROM public.service_combo_prices() WHERE combo_id = f.cd;
  PERFORM pg_temp.rec('D2', 'staff picker rows: no row for an empty combo', n = 0, n::text);
  SELECT count(*) INTO n FROM public.service_combo_prices() c JOIN public.services s ON s.id = c.combo_id WHERE s.org_id <> f.org;
  PERFORM pg_temp.rec('G2', 'service_combo_prices stays inside the caller org', n = 0, n::text);
  SELECT sum(price_npr) INTO n FROM public.service_prices_for_staff(jsonb_build_array(
    jsonb_build_object('service_id', f.s1, 'therapist_id', f.th), jsonb_build_object('service_id', f.s2, 'therapist_id', f.th)));
  PERFORM pg_temp.rec('F1', 'exact price for the tiered staff = 1000 + 700 (what the booking charges)', n = 1700, COALESCE(n::text, 'null'));
  SELECT sum(price_npr) INTO n FROM public.service_prices_for_staff(jsonb_build_array(
    jsonb_build_object('service_id', f.s1, 'therapist_id', NULL), jsonb_build_object('service_id', f.s2, 'therapist_id', NULL)));
  PERFORM pg_temp.rec('F2', 'no staff = the standard prices 1000 + 800', n = 1800, COALESCE(n::text, 'null'));
  SELECT count(*) INTO n FROM public.service_prices_for_staff('"junk"'::jsonb);
  PERFORM pg_temp.rec('F3', 'junk input returns nothing, no error', n = 0, n::text);
END $$;
RESET ROLE;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
