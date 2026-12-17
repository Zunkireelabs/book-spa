-- Migration 522 (combo offer, ZNLY-787; written as 517): tests. EVERYTHING ROLLS BACK. modelled on znly-611.sql.
--   Runner: scripts/ci/db-up.sh + scripts/ci/run-db-tests.sh (fixtures/qc-tenants.sql). Last line: FAILS: 0.
-- Numbers: combo CO = 3 fixed steps of 1001, offer 12.5% -> total 3003 * 0.875 = 2627.625 -> 2627.63 (ROUND half away from zero); each line ROUND(1001*0.875,2) = 875.88,
--   so the last line absorbs: 2627.63 - 2*875.88 = 875.87. CN = same steps without an offer -> 3003. CT = fixed step 1001 + tiered step (800, tier price 700), offer 10%.
-- Cases: A staff + online combo booking charges the discounted base, lines sum to base (odd total)   B no offer = identical to today
--   C a staff change keeps the booking's own offer ratio; a later change of the combo's offer does not re-price it   D a paid booking stays locked
--   E reschedule_booking carries the discounted amount and the lines' offer_percent; a reassign after it keeps the discount (+ drift guard)   F issue_invoice succeeds on a discounted combo   G public_get_bookable_services display
--   K flat price (see below)   L price override (see below)   H public_get_combo_offers (rows, grants, inactive org, hidden combo)   I the marketplace RPC (475) keeps exactly its keys   J service_combo_prices returns offer_percent
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;
CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;
GRANT ALL ON res TO anon, authenticated, service_role;

CREATE TEMP TABLE fx AS SELECT gen_random_uuid() AS co, gen_random_uuid() AS cn, gen_random_uuid() AS cd, gen_random_uuid() AS ct, gen_random_uuid() AS chid, gen_random_uuid() AS cnone,
  gen_random_uuid() AS ovh, gen_random_uuid() AS ovl, gen_random_uuid() AS ovt, gen_random_uuid() AS ovp, gen_random_uuid() AS ovf, gen_random_uuid() AS ovb, gen_random_uuid() AS st2, gen_random_uuid() AS cf, gen_random_uuid() AS cft, gen_random_uuid() AS cfx, gen_random_uuid() AS tier2, gen_random_uuid() AS th2,
  gen_random_uuid() AS sa, gen_random_uuid() AS sb, gen_random_uuid() AS sc, gen_random_uuid() AS st, gen_random_uuid() AS tier, gen_random_uuid() AS th,
  gen_random_uuid() AS org2, gen_random_uuid() AS co2, gen_random_uuid() AS s2a,
  '00000000-0000-0000-0000-000000000001'::uuid AS org, 'b0000000-0000-0000-0000-000000000001'::uuid AS smoke,
  'a0000000-0000-0000-0000-0000000000a1'::uuid AS admin;
GRANT SELECT ON fx TO anon, authenticated, service_role;

INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr, is_combo, offer_enabled, offer_type, offer_value)
  SELECT co,   org, 'Zz 491 combo offer 12.5', 90, 100, true, true,  'percent', 12.5 FROM fx
  UNION ALL SELECT cn,   org, 'Zz 491 combo no offer',  90, 100, true, false, NULL, NULL FROM fx
  UNION ALL SELECT cd,   org, 'Zz 491 combo tiered no offer', 60, 100, true, false, NULL, NULL FROM fx
  UNION ALL SELECT ct,   org, 'Zz 491 combo tiered 10', 60, 100, true, true,  'percent', 10 FROM fx
  UNION ALL SELECT chid, org, 'Zz 491 combo flat price = lowest sum', 60, 100, true, true, 'fixed', 1001 FROM fx   -- a flat price NOT below the lowest sum is not an offer
  UNION ALL SELECT cf,  org, 'Zz 517 combo flat 2500 (3 fixed steps)', 90, 100, true, true, 'fixed', 2500 FROM fx
  UNION ALL SELECT cft, org, 'Zz 517 combo flat 1500 (tiered)', 60, 100, true, true, 'fixed', 1500 FROM fx
  UNION ALL SELECT cfx, org, 'Zz 517 combo flat 3000 above the sum 2002', 60, 100, true, true, 'fixed', 3000 FROM fx
  UNION ALL SELECT cnone, org, 'Zz 491 combo offer, no steps', 60, 100, true, true, 'percent', 50 FROM fx;     -- no steps: not offered, so no offer row either
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr, is_combo, offer_enabled)
  SELECT sa, org, 'Zz 491 step a', 30, 1001, false, false FROM fx UNION ALL SELECT sb, org, 'Zz 491 step b', 30, 1001, false, false FROM fx
  UNION ALL SELECT sc, org, 'Zz 491 step c', 30, 1001, false, false FROM fx;
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr, price_type) SELECT st, org, 'Zz 491 step tiered', 30, 800, 'tiered' FROM fx UNION ALL SELECT st2, org, 'Zz 517 step tiered 2', 30, 800, 'tiered' FROM fx;
INSERT INTO public.combo_package_components (combo_service_id, service_id, display_order)
  SELECT co, sa, 0 FROM fx UNION ALL SELECT co, sb, 1 FROM fx UNION ALL SELECT co, sc, 2 FROM fx
  UNION ALL SELECT cn, sa, 0 FROM fx UNION ALL SELECT cn, sb, 1 FROM fx UNION ALL SELECT cn, sc, 2 FROM fx
  UNION ALL SELECT ct, sa, 0 FROM fx UNION ALL SELECT ct, st, 1 FROM fx
  UNION ALL SELECT cd, sa, 0 FROM fx UNION ALL SELECT cd, st, 1 FROM fx
  UNION ALL SELECT chid, sa, 0 FROM fx
  UNION ALL SELECT cf, sa, 0 FROM fx UNION ALL SELECT cf, sb, 1 FROM fx UNION ALL SELECT cf, sc, 2 FROM fx
  UNION ALL SELECT cft, sa, 0 FROM fx UNION ALL SELECT cft, st2, 1 FROM fx
  UNION ALL SELECT cfx, sa, 0 FROM fx UNION ALL SELECT cfx, sb, 1 FROM fx;
INSERT INTO public.price_tiers (id, org_id, name) SELECT tier, org, 'Zz 491 tier' FROM fx;
INSERT INTO public.service_tier_prices (service_id, price_tier_id, price_npr) SELECT st, tier, 700 FROM fx;
INSERT INTO public.price_tiers (id, org_id, name) SELECT tier2, org, 'Zz 517 tier 2' FROM fx;
INSERT INTO public.service_tier_prices (service_id, price_tier_id, price_npr) SELECT st2, tier, 700 FROM fx UNION ALL SELECT st2, tier2, 600 FROM fx;
INSERT INTO public.therapists (id, org_id, branch_id, name, gender, is_active, is_service_staff, show_online, price_tier_id)
  SELECT th, org, smoke, 'Zz 491 tiered staff', 'Female', true, true, true, tier FROM fx
  UNION ALL SELECT th2, org, smoke, 'Zz 517 tier-2 staff', 'Female', true, true, true, tier2 FROM fx;
-- a second, INACTIVE org with a combo that has an offer: public_get_combo_offers must return nothing for it
INSERT INTO public.organizations (id, name, code, slug, is_active) SELECT org2, 'Zz 491 inactive org', 'ZZ491I', 'zz491-inactive-org', false FROM fx;
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr, is_combo, offer_enabled, offer_type, offer_value)
  SELECT co2, org2, 'Zz 491 inactive combo', 60, 100, true, true, 'percent', 30 FROM fx;
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr) SELECT s2a, org2, 'Zz 491 inactive step', 30, 500 FROM fx;
INSERT INTO public.combo_package_components (combo_service_id, service_id, display_order) SELECT co2, s2a, 0 FROM fx;

-- helpers: a staff booking (one statement, as 487) and an online booking of a combo, one 30-minute step after another from 10:00
CREATE FUNCTION pg_temp.items(p_steps uuid[], p_day int, p_th uuid) RETURNS jsonb LANGUAGE sql AS
$$ SELECT jsonb_agg(jsonb_build_object('component_id', NULL, 'service_id', s, 'therapist_id', CASE WHEN i = 2 THEN p_th END, 'room_id', NULL, 'display_order', i - 1,
          'date', (current_date + p_day)::text, 'start_time', (time '10:00' + (i - 1) * interval '30 minutes')::text) ORDER BY i)
   FROM unnest(p_steps) WITH ORDINALITY AS u(s, i) $$;
CREATE FUNCTION pg_temp.staff_book(p_combo uuid, p_steps uuid[], p_day int, p_th uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS
$$ DECLARE v_id uuid := gen_random_uuid(); BEGIN
  INSERT INTO public.bookings (id, branch_id, service_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by, combo_items_request)
  SELECT v_id, fx.smoke, p_combo, 'Zz 491 Staff', '+9779800049100', current_date + p_day, '10:00', 100, 0, fx.admin, pg_temp.items(p_steps, p_day, p_th) FROM fx;
  RETURN v_id; END $$;
CREATE FUNCTION pg_temp.online_book(p_combo uuid, p_steps uuid[], p_day int) RETURNS uuid LANGUAGE plpgsql AS
$$ DECLARE v_id uuid := gen_random_uuid(); BEGIN
  INSERT INTO public.bookings (id, branch_id, service_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by, client_request_id, combo_items_request)
  SELECT v_id, fx.smoke, p_combo, 'Zz 491 Online', '+9779800049101', current_date + p_day, '10:00', 100, 0, NULL, gen_random_uuid(), pg_temp.items(p_steps, p_day, NULL) FROM fx;
  RETURN v_id; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.items(uuid[], int, uuid), pg_temp.staff_book(uuid, uuid[], int, uuid), pg_temp.online_book(uuid, uuid[], int) TO anon, authenticated;
CREATE TEMP TABLE bk (k text PRIMARY KEY, id uuid);
GRANT ALL ON bk TO anon, authenticated, service_role;

-- G, H, I: what anon sees
SET LOCAL ROLE anon;
DO $$ DECLARE f fx; r record; n int; keys text; BEGIN
  SELECT * INTO f FROM fx;
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.co;
  PERFORM pg_temp.rec('G1', 'combo with 12.5% offer: price = ROUND(3003*0.875,2), on offer, original = pre-offer sum',
    r.price_npr = 2627.63 AND r.effective_price_npr = 2627.63 AND r.min_price = 2627.63 AND r.max_price = 2627.63 AND r.is_on_offer AND r.original_price_npr = 3003 AND r.price_type = 'fixed', to_json(r)::text);
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.cn;
  PERFORM pg_temp.rec('B1', 'combo with no offer: exactly as 489 (sum, not on offer, no original)', r.price_npr = 3003 AND r.effective_price_npr = 3003 AND NOT r.is_on_offer AND r.original_price_npr IS NULL, to_json(r)::text);
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.ct;
  PERFORM pg_temp.rec('G2', 'tiered combo with 10% offer: from = ROUND(1701*0.9,2) = 1530.90, max = ROUND(1801*0.9,2) = 1620.90, original = 1701',
    r.price_npr = 1530.90 AND r.effective_price_npr = 1530.90 AND r.min_price = 1530.90 AND r.max_price = 1620.90 AND r.price_type = 'tiered' AND r.is_on_offer AND r.original_price_npr = 1701, to_json(r)::text);
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.chid;
  PERFORM pg_temp.rec('G3', 'a flat price NOT below the lowest sum (1001 = 1001) is not an offer', NOT r.is_on_offer AND r.price_npr = 1001, to_json(r)::text);

  -- H: public_get_combo_offers
  SELECT count(*) INTO n FROM public.public_get_combo_offers('nuad-thai-spa') WHERE combo_id = f.co AND offer_percent = 12.5;
  PERFORM pg_temp.rec('H1', 'anon: the combo with an offer is listed with its exact %', n = 1, n::text);
  SELECT count(*) INTO n FROM public.public_get_combo_offers('nuad-thai-spa') WHERE combo_id IN (f.cn, f.chid, f.cnone);
  PERFORM pg_temp.rec('H2', 'no row for a combo without an offer, with a flat price not below the sum, or with no steps', n = 0, n::text);
  SELECT count(*) INTO n FROM public.public_get_combo_offers('zz491-inactive-org');
  PERFORM pg_temp.rec('H3', 'an inactive org returns nothing', n = 0, n::text);
  SELECT count(*) INTO n FROM public.public_get_combo_offers('no-such-org');
  PERFORM pg_temp.rec('H4', 'an unknown org returns nothing', n = 0, n::text);
  SELECT count(*) INTO n FROM public.public_get_combo_offers('nuad-thai-spa') o JOIN public.services s ON s.id = o.combo_id WHERE s.org_id <> f.org OR NOT s.is_combo OR NOT s.is_active;
  PERFORM pg_temp.rec('H5', 'only active combos of the asked org', n = 0, n::text);

  -- I: the marketplace RPC (475) returns exactly the same keys per service as before (no new key leaked)
  SELECT string_agg(k, ',' ORDER BY k) INTO keys FROM jsonb_object_keys((public.public_get_marketplace_studio('nuad-thai-spa')->'services'->0)) k;
  PERFORM pg_temp.rec('I1', 'marketplace services keep exactly the 18 keys of public_get_bookable_services (incl. is_couple, 514) (no new key leaked)',
    keys = (SELECT string_agg(a, ',' ORDER BY a) FROM unnest(string_to_array('id,name,duration_minutes,price_npr,description,image_url,category_name,category_id,category_display_order,effective_price_npr,is_on_offer,original_price_npr,active_campaign_name,is_combo,price_type,min_price,max_price,is_couple', ',')) a),
    COALESCE(keys, 'null'));
END $$;
RESET ROLE;

-- H6 grants by privilege (a denied call crashes some local Postgres builds)
DO $$ BEGIN
  PERFORM pg_temp.rec('H6', 'public_get_combo_offers: anon + authenticated may call it; combo_price_summary stays internal',
    has_function_privilege('anon', 'public.public_get_combo_offers(text)', 'EXECUTE') AND has_function_privilege('authenticated', 'public.public_get_combo_offers(text)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.combo_price_summary(uuid[])', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.combo_price_summary(uuid[])', 'EXECUTE'), '');
END $$;

-- A, B: charges. Staff path (authenticated admin, one statement) and online path (anon), then B (no offer) and the invoice.
SET LOCAL ROLE authenticated;
DO $$ DECLARE f fx; e text; b record; bid uuid; sh numeric[]; BEGIN
  SELECT * INTO f FROM fx;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', f.admin, 'role', 'authenticated')::text, true);

  bid := pg_temp.staff_book(f.co, ARRAY[f.sa, f.sb, f.sc], 40); INSERT INTO bk VALUES ('staff_co', bid);
  SELECT base_amount INTO b FROM public.bookings WHERE id = bid;
  SELECT array_agg(base_share_amount ORDER BY display_order) INTO sh FROM public.booking_combo_items WHERE booking_id = bid;
  PERFORM pg_temp.rec('A1', 'staff combo booking is charged the discounted base 2627.63', b.base_amount = 2627.63, b.base_amount::text);
  PERFORM pg_temp.rec('A2', 'lines = 875.88 / 875.88 / 875.87 (last line absorbs the rounding) and add up to base_amount', sh = ARRAY[875.88, 875.88, 875.87]::numeric[] AND (SELECT sum(x) FROM unnest(sh) x) = 2627.63, sh::text);
  PERFORM pg_temp.rec('A3', 'final_amount follows (no other discount)', (SELECT final_amount FROM public.bookings WHERE id = bid) = 2627.63, (SELECT final_amount FROM public.bookings WHERE id = bid)::text);

  bid := pg_temp.staff_book(f.cn, ARRAY[f.sa, f.sb, f.sc], 41); INSERT INTO bk VALUES ('staff_cn', bid);
  SELECT array_agg(base_share_amount ORDER BY display_order) INTO sh FROM public.booking_combo_items WHERE booking_id = bid;
  PERFORM pg_temp.rec('A5', 'each line records the % it was written with: 12.5 on the offer combo, NULL without an offer',
    (SELECT count(*) FROM public.booking_combo_items WHERE booking_id = bid) = 3 AND NOT EXISTS (SELECT 1 FROM public.booking_combo_items WHERE booking_id = bid AND offer_percent IS DISTINCT FROM NULL),
    'no-offer lines must be NULL');
  PERFORM pg_temp.rec('A6', 'the offer combo lines carry 12.5', (SELECT bool_and(offer_percent = 12.5) FROM public.booking_combo_items WHERE booking_id = (SELECT bk2.id FROM bk bk2 WHERE bk2.k = 'staff_co')), '');
  PERFORM pg_temp.rec('B2', 'no offer: lines are the raw prices and base = 3003, as today', sh = ARRAY[1001, 1001, 1001]::numeric[] AND (SELECT base_amount FROM public.bookings WHERE id = bid) = 3003, sh::text);

  bid := pg_temp.staff_book(f.ct, ARRAY[f.sa, f.st], 42, NULL); INSERT INTO bk VALUES ('staff_ct', bid);
  PERFORM pg_temp.rec('C0', 'tiered combo, no staff, 10%: lines 900.90 + 720.00, base 1620.90',
    (SELECT array_agg(base_share_amount ORDER BY display_order) FROM public.booking_combo_items WHERE booking_id = bid) = ARRAY[900.90, 720.00]::numeric[]
    AND (SELECT base_amount FROM public.bookings WHERE id = bid) = 1620.90, (SELECT base_amount FROM public.bookings WHERE id = bid)::text);
END $$;
RESET ROLE;

SET LOCAL ROLE anon;
DO $$ DECLARE f fx; bid uuid; sh numeric[]; BEGIN
  SELECT * INTO f FROM fx;
  bid := pg_temp.online_book(f.co, ARRAY[f.sa, f.sb, f.sc], 2); INSERT INTO bk VALUES ('online_co', bid);
END $$;
RESET ROLE;
DO $$ DECLARE bid uuid; sh numeric[]; BEGIN
  SELECT bk.id INTO bid FROM bk WHERE k = 'online_co';
  SELECT array_agg(base_share_amount ORDER BY display_order) INTO sh FROM public.booking_combo_items WHERE booking_id = bid;
  PERFORM pg_temp.rec('A4', 'online combo booking: same discounted base 2627.63 and lines (875.88 / 875.88 / 875.87)',
    (SELECT base_amount FROM public.bookings WHERE id = bid) = 2627.63 AND sh = ARRAY[875.88, 875.88, 875.87]::numeric[], COALESCE(sh::text, 'no lines'));
END $$;

-- C: a staff change on an UNPAID booking keeps the booking's own offer ratio; a later change of the combo's offer does not re-price it.
--    CT line 2 (tiered step, raw 800 unassigned / 700 for the tier): 720.00 * 700 / 800 = 630.00 -> base 900.90 + 630.00 = 1530.90
DO $$ DECLARE f fx; bid uuid; BEGIN
  SELECT * INTO f FROM fx; SELECT bk.id INTO bid FROM bk WHERE k = 'staff_ct';
  UPDATE public.booking_combo_items SET therapist_id = f.th WHERE booking_id = bid AND display_order = 1;
  PERFORM pg_temp.rec('C1', 'reassign line 2 to the tiered staff: share 630.00, base 1530.90 (same 10% ratio)',
    (SELECT base_share_amount FROM public.booking_combo_items WHERE booking_id = bid AND display_order = 1) = 630.00 AND (SELECT base_amount FROM public.bookings WHERE id = bid) = 1530.90,
    (SELECT base_amount FROM public.bookings WHERE id = bid)::text);
  UPDATE public.services SET offer_value = 50 WHERE id = f.ct;       -- the combo's offer changes today...
  UPDATE public.booking_combo_items SET therapist_id = NULL WHERE booking_id = bid AND display_order = 1;   -- ...and the staff changes back: 630 * 800 / 700 = 720.00
  PERFORM pg_temp.rec('C2', 'a later change of the combo offer (10 -> 50) does not re-price the booking: line back to 720.00, base 1620.90',
    (SELECT base_share_amount FROM public.booking_combo_items WHERE booking_id = bid AND display_order = 1) = 720.00 AND (SELECT base_amount FROM public.bookings WHERE id = bid) = 1620.90,
    (SELECT base_amount FROM public.bookings WHERE id = bid)::text);
  UPDATE public.services SET offer_value = 10 WHERE id = f.ct;
  PERFORM pg_temp.rec('C3', 'shares still add up to base_amount after the changes', (SELECT sum(base_share_amount) FROM public.booking_combo_items WHERE booking_id = bid) = (SELECT base_amount FROM public.bookings WHERE id = bid), '');
  -- no-offer combo: a reassign behaves as today (the new raw price)
  SELECT bk.id INTO bid FROM bk WHERE k = 'staff_cn';
  UPDATE public.booking_combo_items SET therapist_id = f.th WHERE booking_id = bid AND display_order = 1;
  PERFORM pg_temp.rec('C4', 'no-offer combo: a reassign still re-prices to the new raw price (a fixed step: unchanged 1001, base 3003)', (SELECT base_amount FROM public.bookings WHERE id = bid) = 3003, (SELECT base_amount FROM public.bookings WHERE id = bid)::text);
END $$;

-- C5: price drift + NO offer + reassign => exactly the new raw price (what 382 did), never a ratio. CD = fixed 1001 + tiered step (unassigned 800, tier 700).
DO $$ DECLARE f fx; bid uuid; BEGIN
  SELECT * INTO f FROM fx;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', f.admin, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  bid := pg_temp.staff_book(f.cd, ARRAY[f.sa, f.st], 44, NULL);
  EXECUTE 'RESET ROLE';
  UPDATE public.services SET price_npr = 900 WHERE id = f.st;    -- the unassigned price is edited AFTER the booking
  UPDATE public.booking_combo_items SET therapist_id = f.th WHERE booking_id = bid AND display_order = 1;
  PERFORM pg_temp.rec('C5', 'no offer + price drift + reassign: the line is exactly the new raw price 700 (not a ratio), base 1701',
    (SELECT base_share_amount FROM public.booking_combo_items WHERE booking_id = bid AND display_order = 1) = 700 AND (SELECT base_amount FROM public.bookings WHERE id = bid) = 1701,
    (SELECT base_amount FROM public.bookings WHERE id = bid)::text);
  UPDATE public.services SET price_npr = 800 WHERE id = f.st;
END $$;

-- D: paid = locked
DO $$ DECLARE f fx; bid uuid; BEGIN
  SELECT * INTO f FROM fx; SELECT bk.id INTO bid FROM bk WHERE k = 'staff_ct';
  INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by) VALUES (bid, 100, 'Cash', f.admin);
  UPDATE public.booking_combo_items SET therapist_id = f.th WHERE booking_id = bid AND display_order = 1;
  PERFORM pg_temp.rec('D1', 'a part-paid combo booking is not re-priced on a staff change (base stays 1620.90)', (SELECT base_amount FROM public.bookings WHERE id = bid) = 1620.90, (SELECT base_amount FROM public.bookings WHERE id = bid)::text);
END $$;

-- E: reschedule_booking carries the discounted amount AND each line's offer_percent (bookings has no link back to the original, so the 522 body of
--    reschedule_booking copies it); a staff reassign on the rescheduled booking then keeps the discounted share. E4 = drift guard on the function body.
SET LOCAL ROLE authenticated;
DO $$ DECLARE f fx; bid uuid; nid uuid; r jsonb; e text; BEGIN
  SELECT * INTO f FROM fx; SELECT bk.id INTO bid FROM bk WHERE k = 'staff_co';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', f.admin, 'role', 'authenticated')::text, true);
  BEGIN
    r := public.reschedule_booking(bid, current_date + 50, '12:00', NULL, NULL, 'Zz 517 move', 'Zz 517 override');
    nid := (r->>'id')::uuid;
    PERFORM pg_temp.rec('E1', 'rescheduled combo booking keeps the discounted amount 2627.63', (SELECT base_amount FROM public.bookings WHERE id = nid) = 2627.63, (SELECT base_amount FROM public.bookings WHERE id = nid)::text);
    PERFORM pg_temp.rec('E2', 'the rescheduled lines carry the original offer_percent 12.5 and the same shares 875.88 / 875.88 / 875.87',
      (SELECT array_agg(base_share_amount ORDER BY display_order) FROM public.booking_combo_items WHERE booking_id = nid) = ARRAY[875.88, 875.88, 875.87]::numeric[]
      AND (SELECT bool_and(offer_percent = 12.5) FROM public.booking_combo_items WHERE booking_id = nid), '');
  EXCEPTION WHEN OTHERS THEN e := SQLSTATE || ' ' || SQLERRM; PERFORM pg_temp.rec('E1', 'reschedule_booking on a discounted combo', false, e);
  END;
  -- E3: tiered combo with a 10% offer: reschedule, THEN reassign the tiered step to the tier staff: the line is 700 * 0.9 = 630.00 (not 700), base 900.90 + 630.00
  BEGIN
    bid := pg_temp.staff_book(f.ct, ARRAY[f.sa, f.st], 54, NULL);
    r := public.reschedule_booking(bid, current_date + 56, '12:00', NULL, NULL, 'Zz 517 move', 'Zz 517 override');
    nid := (r->>'id')::uuid;
    UPDATE public.booking_combo_items SET therapist_id = f.th WHERE booking_id = nid AND display_order = 1;
    PERFORM pg_temp.rec('E3', 'reassign after a reschedule keeps the discounted share: line 630.00, base 1530.90, offer_percent still 10',
      (SELECT base_share_amount FROM public.booking_combo_items WHERE booking_id = nid AND display_order = 1) = 630.00
      AND (SELECT base_amount FROM public.bookings WHERE id = nid) = 1530.90
      AND (SELECT bool_and(offer_percent = 10) FROM public.booking_combo_items WHERE booking_id = nid),
      (SELECT string_agg(base_share_amount || '/' || COALESCE(offer_percent::text, 'NULL'), ' ' ORDER BY display_order) FROM public.booking_combo_items WHERE booking_id = nid) || ' base ' || (SELECT base_amount FROM public.bookings WHERE id = nid));
  EXCEPTION WHEN OTHERS THEN e := SQLSTATE || ' ' || SQLERRM; PERFORM pg_temp.rec('E3', 'reassign after a reschedule on a discounted tiered combo', false, e);
  END;
END $$;
RESET ROLE;
-- E4 drift guard: whoever redefines reschedule_booking / _reschedule_booking_impl next must keep copying offer_percent, or a reassign after a reschedule loses the discount again
DO $$ BEGIN
  PERFORM pg_temp.rec('E4', 'reschedule_booking copies booking_combo_items.offer_percent (a later redefinition must keep it)',
    pg_get_functiondef('public._reschedule_booking_impl(uuid,date,time without time zone,uuid,uuid,text,text,uuid,boolean)'::regprocedure) LIKE '%v_line.offer_percent%', '');   -- 527: the body lives in the shared impl; reschedule_booking calls it
END $$;
SET LOCAL ROLE authenticated;

-- F: issue_invoice succeeds on a discounted combo (invoice lines = shares must equal the subtotal)
DO $$ DECLARE f fx; bid uuid; i public.invoices; e text; BEGIN
  SELECT * INTO f FROM fx; SELECT bk.id INTO bid FROM bk WHERE k = 'online_co';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', f.admin, 'role', 'authenticated')::text, true);
  BEGIN
    EXECUTE 'RESET ROLE';
    UPDATE public.organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"billing_enabled": true, "billing_legal_name": "Zz 491 Pvt Ltd", "billing_pan": "123456789", "billing_tax_mode": "inclusive", "billing_vat_rate": 13}'::jsonb WHERE id = f.org;
    INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by) VALUES (bid, 2627.63, 'Cash', f.admin);
    EXECUTE 'SET LOCAL ROLE authenticated';
    i := public.issue_invoice(bid);
    PERFORM pg_temp.rec('F1', 'issue_invoice on a discounted combo: subtotal 2627.63, one line per step', i.subtotal = 2627.63 AND jsonb_array_length(i.line_items) = 3, to_json(i)::text);
  EXCEPTION WHEN OTHERS THEN e := SQLSTATE || ' ' || SQLERRM; PERFORM pg_temp.rec('F1', 'issue_invoice on a discounted combo', false, e);
  END;
END $$;

-- J: the staff picker rows carry offer_percent (and nothing for a no-offer combo)
DO $$ DECLARE f fx; r record; BEGIN
  SELECT * INTO f FROM fx;
  SELECT * INTO r FROM public.service_combo_prices() WHERE combo_id = f.co;
  PERFORM pg_temp.rec('J1', 'service_combo_prices: offer_percent 12.5, min/max still PRE-offer (3003)', r.offer_percent = 12.5 AND r.min_total = 3003 AND r.max_total = 3003, to_json(r)::text);
  SELECT * INTO r FROM public.service_combo_prices() WHERE combo_id = f.cn;
  PERFORM pg_temp.rec('J2', 'service_combo_prices: no offer -> offer_percent NULL', r.offer_percent IS NULL, to_json(r)::text);
  SELECT * INTO r FROM public.service_combo_prices() WHERE combo_id = f.chid;
  PERFORM pg_temp.rec('J3', 'service_combo_prices: a flat price not below the lowest sum is not an offer', r.offer_percent IS NULL AND r.offer_flat IS NULL, to_json(r)::text);
END $$;
RESET ROLE;

-- K: a FLAT price on a combo (offer_type 'fixed': the value IS the combo's whole price, below the lowest sum of its steps). Tiers: st2 = 800 standard, th (tier) 700, th2 (tier 2) 600.
--    cf = 3 fixed steps (raw 3003), flat 2500. cft = sa 1001 + st, flat 1500 (min_total 1601, max 1801). cfx = 2 steps (raw 2002), flat 3000 (>= sum: no offer).
SET LOCAL ROLE authenticated;
DO $$ DECLARE f fx; bid uuid; sh numeric[]; BEGIN
  SELECT * INTO f FROM fx;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', f.admin, 'role', 'authenticated')::text, true);
  bid := pg_temp.staff_book(f.cf, ARRAY[f.sa, f.sb, f.sc], 60); INSERT INTO bk VALUES ('flat_cf', bid);
  SELECT array_agg(base_share_amount ORDER BY display_order) INTO sh FROM public.booking_combo_items WHERE booking_id = bid;
  PERFORM pg_temp.rec('K1', 'flat 2500 on 3 fixed steps: lines 833.33 / 833.33 / 833.34 (last absorbs), base 2500, lines carry offer_flat 2500 and no percent',
    sh = ARRAY[833.33, 833.33, 833.34]::numeric[] AND (SELECT base_amount FROM public.bookings WHERE id = bid) = 2500
    AND (SELECT bool_and(offer_flat = 2500 AND offer_percent IS NULL) FROM public.booking_combo_items WHERE booking_id = bid), sh::text);
  bid := pg_temp.staff_book(f.cfx, ARRAY[f.sa, f.sb], 61); INSERT INTO bk VALUES ('flat_cfx', bid);
  PERFORM pg_temp.rec('K2', 'flat 3000 >= the sum 2002 is no offer: raw lines, base 2002, no offer_flat',
    (SELECT array_agg(base_share_amount ORDER BY display_order) FROM public.booking_combo_items WHERE booking_id = bid) = ARRAY[1001, 1001]::numeric[]
    AND (SELECT base_amount FROM public.bookings WHERE id = bid) = 2002 AND NOT EXISTS (SELECT 1 FROM public.booking_combo_items WHERE booking_id = bid AND offer_flat IS NOT NULL), '');
  bid := pg_temp.staff_book(f.cft, ARRAY[f.sa, f.st2], 62, NULL); INSERT INTO bk VALUES ('flat_cft', bid);
  PERFORM pg_temp.rec('K3', 'tiered combo, flat 1500, no staff (raw 1001 + 800): lines ROUND(1001*1500/1801,2) + the rest, base 1500',
    (SELECT array_agg(base_share_amount ORDER BY display_order) FROM public.booking_combo_items WHERE booking_id = bid) = ARRAY[ROUND(1001 * 1500 / 1801.0, 2), 1500 - ROUND(1001 * 1500 / 1801.0, 2)]
    AND (SELECT base_amount FROM public.bookings WHERE id = bid) = 1500, (SELECT array_agg(base_share_amount ORDER BY display_order)::text FROM public.booking_combo_items WHERE booking_id = bid));
END $$;
RESET ROLE;
-- K4: no flat price (anon / online path): exact total too
SET LOCAL ROLE anon;
DO $$ DECLARE f fx; bid uuid; BEGIN
  SELECT * INTO f FROM fx;
  bid := pg_temp.online_book(f.cf, ARRAY[f.sa, f.sb, f.sc], 3); INSERT INTO bk VALUES ('flat_online', bid);
END $$;
RESET ROLE;
DO $$ DECLARE bid uuid; sh numeric[]; BEGIN
  SELECT id INTO bid FROM bk WHERE k = 'flat_online';
  SELECT array_agg(base_share_amount ORDER BY display_order) INTO sh FROM public.booking_combo_items WHERE booking_id = bid;
  PERFORM pg_temp.rec('K4', 'online (anon) booking of a flat combo: base 2500, lines 833.33 / 833.33 / 833.34', (SELECT base_amount FROM public.bookings WHERE id = bid) = 2500 AND sh = ARRAY[833.33, 833.33, 833.34]::numeric[], COALESCE(sh::text, 'no lines'));
END $$;
-- K5/K6: two staff on different tiers; the flat price holds, the lines are re-split over the new raw prices (the booking's OWN flat price)
DO $$ DECLARE f fx; bid uuid; BEGIN
  SELECT * INTO f FROM fx; SELECT id INTO bid FROM bk WHERE k = 'flat_cft';
  UPDATE public.booking_combo_items SET therapist_id = f.th WHERE booking_id = bid AND display_order = 1;
  PERFORM pg_temp.rec('K5', 'reassign to the tier-700 staff (raw 1001 + 700): base stays 1500, lines ROUND(1001*1500/1701,2) + the rest',
    (SELECT array_agg(base_share_amount ORDER BY display_order) FROM public.booking_combo_items WHERE booking_id = bid) = ARRAY[ROUND(1001 * 1500 / 1701.0, 2), 1500 - ROUND(1001 * 1500 / 1701.0, 2)]
    AND (SELECT base_amount FROM public.bookings WHERE id = bid) = 1500, (SELECT array_agg(base_share_amount ORDER BY display_order)::text FROM public.booking_combo_items WHERE booking_id = bid));
  UPDATE public.booking_combo_items SET therapist_id = f.th2 WHERE booking_id = bid AND display_order = 1;
  PERFORM pg_temp.rec('K6', 'reassign to the tier-600 staff (raw 1001 + 600): base still 1500, lines ROUND(1001*1500/1601,2) + the rest, shares sum to base',
    (SELECT array_agg(base_share_amount ORDER BY display_order) FROM public.booking_combo_items WHERE booking_id = bid) = ARRAY[ROUND(1001 * 1500 / 1601.0, 2), 1500 - ROUND(1001 * 1500 / 1601.0, 2)]
    AND (SELECT base_amount FROM public.bookings WHERE id = bid) = 1500 AND (SELECT sum(base_share_amount) FROM public.booking_combo_items WHERE booking_id = bid) = 1500,
    (SELECT array_agg(base_share_amount ORDER BY display_order)::text FROM public.booking_combo_items WHERE booking_id = bid));
  -- a later change of the combo's flat price does not re-price the booking (it keeps the one it was written with)
  UPDATE public.services SET offer_value = 1000 WHERE id = f.cft;
  UPDATE public.booking_combo_items SET therapist_id = f.th WHERE booking_id = bid AND display_order = 1;
  PERFORM pg_temp.rec('K7', 'the combo flat price edited to 1000 afterwards: the booking keeps 1500', (SELECT base_amount FROM public.bookings WHERE id = bid) = 1500, (SELECT base_amount FROM public.bookings WHERE id = bid)::text);
  UPDATE public.services SET offer_value = 1500 WHERE id = f.cft;
  -- paid = locked
  INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by) VALUES (bid, 100, 'Cash', f.admin);
  UPDATE public.booking_combo_items SET therapist_id = f.th2 WHERE booking_id = bid AND display_order = 1;
  PERFORM pg_temp.rec('K8', 'a part-paid flat booking is not re-split on a staff change (shares as after K7)',
    (SELECT array_agg(base_share_amount ORDER BY display_order) FROM public.booking_combo_items WHERE booking_id = bid) = ARRAY[ROUND(1001 * 1500 / 1701.0, 2), 1500 - ROUND(1001 * 1500 / 1701.0, 2)], '');
END $$;
-- K9: reschedule carries the flat price, a reassign afterwards keeps it
SET LOCAL ROLE authenticated;
DO $$ DECLARE f fx; bid uuid; nid uuid; r jsonb; e text; BEGIN
  SELECT * INTO f FROM fx;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', f.admin, 'role', 'authenticated')::text, true);
  BEGIN
    bid := pg_temp.staff_book(f.cft, ARRAY[f.sa, f.st2], 64, NULL);
    r := public.reschedule_booking(bid, current_date + 66, '12:00', NULL, NULL, 'Zz 517 move', 'Zz 517 override');
    nid := (r->>'id')::uuid;
    PERFORM pg_temp.rec('K9', 'rescheduled flat booking: lines carry offer_flat 1500, base 1500, shares sum to 1500',
      (SELECT base_amount FROM public.bookings WHERE id = nid) = 1500 AND (SELECT sum(base_share_amount) FROM public.booking_combo_items WHERE booking_id = nid) = 1500
      AND (SELECT bool_and(offer_flat = 1500) FROM public.booking_combo_items WHERE booking_id = nid), (SELECT array_agg(base_share_amount ORDER BY display_order)::text FROM public.booking_combo_items WHERE booking_id = nid));
    UPDATE public.booking_combo_items SET therapist_id = f.th WHERE booking_id = nid AND display_order = 1;
    PERFORM pg_temp.rec('K10', 'reassign after the reschedule keeps the flat price: base 1500, lines ROUND(1001*1500/1701,2) + the rest',
      (SELECT array_agg(base_share_amount ORDER BY display_order) FROM public.booking_combo_items WHERE booking_id = nid) = ARRAY[ROUND(1001 * 1500 / 1701.0, 2), 1500 - ROUND(1001 * 1500 / 1701.0, 2)]
      AND (SELECT base_amount FROM public.bookings WHERE id = nid) = 1500, (SELECT array_agg(base_share_amount ORDER BY display_order)::text FROM public.booking_combo_items WHERE booking_id = nid));
  EXCEPTION WHEN OTHERS THEN e := SQLSTATE || ' ' || SQLERRM; PERFORM pg_temp.rec('K9', 'reschedule + reassign on a flat combo', false, e);
  END;
END $$;
-- K11: the staff picker + display + the validity window of a flat price (0 < F < min_total 1601)
DO $$ DECLARE f fx; r record; BEGIN
  SELECT * INTO f FROM fx;
  SELECT * INTO r FROM public.service_combo_prices() WHERE combo_id = f.cft;
  PERFORM pg_temp.rec('K11', 'service_combo_prices: flat 1500, no percent, min/max still PRE-offer (1601 / 1801)', r.offer_flat = 1500 AND r.offer_percent IS NULL AND r.min_total = 1601 AND r.max_total = 1801, to_json(r)::text);
  UPDATE public.services SET offer_value = 1601 WHERE id = f.cft;
  SELECT * INTO r FROM public.service_combo_prices() WHERE combo_id = f.cft;
  PERFORM pg_temp.rec('K12', 'a flat price equal to the lowest sum (1601) is not an offer', r.offer_flat IS NULL, to_json(r)::text);
  UPDATE public.services SET offer_value = 1600 WHERE id = f.cft;
  SELECT * INTO r FROM public.service_combo_prices() WHERE combo_id = f.cft;
  PERFORM pg_temp.rec('K13', 'a flat price just below the lowest sum (1600) is an offer', r.offer_flat = 1600, to_json(r)::text);
  UPDATE public.services SET offer_value = 0 WHERE id = f.cft;
  SELECT * INTO r FROM public.service_combo_prices() WHERE combo_id = f.cft;
  PERFORM pg_temp.rec('K14', 'a flat price of 0 is not an offer', r.offer_flat IS NULL, to_json(r)::text);
  UPDATE public.services SET offer_value = 1500 WHERE id = f.cft;
  PERFORM pg_temp.rec('K15', 'combo_line_shares: a flat price above the sum is the raws; below, the shares add up to it',
    public.combo_line_shares(ARRAY[1001, 1001]::numeric[], NULL, 5000) = ARRAY[1001, 1001]::numeric[]
    AND public.combo_line_shares(ARRAY[1001, 800, 3]::numeric[], NULL, 1500) = ARRAY[ROUND(1001 * 1500 / 1804.0, 2), ROUND(800 * 1500 / 1804.0, 2), 1500 - ROUND(1001 * 1500 / 1804.0, 2) - ROUND(800 * 1500 / 1804.0, 2)]
    AND (SELECT sum(x) FROM unnest(public.combo_line_shares(ARRAY[0.01, 0.01, 0.01]::numeric[], NULL, 0.02)) x) = 0.02, '');
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ DECLARE f fx; r record; n int; BEGIN
  SELECT * INTO f FROM fx;
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.cft;
  PERFORM pg_temp.rec('K16', 'public_get_bookable_services, flat tiered combo: price / effective / min / max all 1500, type fixed, on offer, original = lowest sum 1601',
    r.price_npr = 1500 AND r.effective_price_npr = 1500 AND r.min_price = 1500 AND r.max_price = 1500 AND r.price_type = 'fixed' AND r.is_on_offer AND r.original_price_npr = 1601, to_json(r)::text);
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.cfx;
  PERFORM pg_temp.rec('K17', 'flat above the sum: not on offer, price = the sum 2002', NOT r.is_on_offer AND r.price_npr = 2002 AND r.original_price_npr IS NULL, to_json(r)::text);
  SELECT count(*) INTO n FROM public.public_get_combo_offers('nuad-thai-spa') WHERE combo_id = f.cft AND offer_flat = 1500 AND offer_percent IS NULL;
  PERFORM pg_temp.rec('K18', 'public_get_combo_offers lists the flat combo with offer_flat 1500 and no percent; none for the flat-above-sum combo',
    n = 1 AND NOT EXISTS (SELECT 1 FROM public.public_get_combo_offers('nuad-thai-spa') WHERE combo_id = f.cfx), n::text);
END $$;
RESET ROLE;

-- L: a PRICE OVERRIDE on a combo (services.combo_price_override: the combo's own price, higher OR lower than the sum of its steps; an offer is taken off it).
--    ovh = 3 fixed steps (sum 3003), override 4000. ovl = same steps, override 2000. ovt = sa + st2 (sum 1601..1801), override 1800.
--    ovp = override 2000 + 10% offer (-> 1800). ovf = override 2000 + flat 1500 (-> 1500). ovb = override 1000 + flat 1200 (>= override: not an offer -> 1000).
INSERT INTO public.services (id, org_id, name, duration_minutes, price_npr, is_combo, offer_enabled, offer_type, offer_value, combo_price_override)
  SELECT ovh, org, 'Zz 517 override 4000', 90, 100, true, false, NULL::text, NULL::numeric, 4000 FROM fx
  UNION ALL SELECT ovl, org, 'Zz 517 override 2000', 90, 100, true, false, NULL, NULL, 2000 FROM fx
  UNION ALL SELECT ovt, org, 'Zz 517 override 1800 tiered', 60, 100, true, false, NULL, NULL, 1800 FROM fx
  UNION ALL SELECT ovp, org, 'Zz 517 override 2000 + 10%', 90, 100, true, true, 'percent', 10, 2000 FROM fx
  UNION ALL SELECT ovf, org, 'Zz 517 override 2000 + flat 1500', 90, 100, true, true, 'fixed', 1500, 2000 FROM fx
  UNION ALL SELECT ovb, org, 'Zz 517 override 1000 + flat 1200', 90, 100, true, true, 'fixed', 1200, 1000 FROM fx;
INSERT INTO public.combo_package_components (combo_service_id, service_id, display_order)
  SELECT ovh, sa, 0 FROM fx UNION ALL SELECT ovh, sb, 1 FROM fx UNION ALL SELECT ovh, sc, 2 FROM fx
  UNION ALL SELECT ovl, sa, 0 FROM fx UNION ALL SELECT ovl, sb, 1 FROM fx UNION ALL SELECT ovl, sc, 2 FROM fx
  UNION ALL SELECT ovt, sa, 0 FROM fx UNION ALL SELECT ovt, st2, 1 FROM fx
  UNION ALL SELECT ovp, sa, 0 FROM fx UNION ALL SELECT ovp, sb, 1 FROM fx UNION ALL SELECT ovp, sc, 2 FROM fx
  UNION ALL SELECT ovf, sa, 0 FROM fx UNION ALL SELECT ovf, sb, 1 FROM fx UNION ALL SELECT ovf, sc, 2 FROM fx
  UNION ALL SELECT ovb, sa, 0 FROM fx UNION ALL SELECT ovb, sb, 1 FROM fx UNION ALL SELECT ovb, sc, 2 FROM fx;
SET LOCAL ROLE authenticated;
DO $$ DECLARE f fx; bid uuid; sh numeric[]; BEGIN
  SELECT * INTO f FROM fx;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', f.admin, 'role', 'authenticated')::text, true);
  bid := pg_temp.staff_book(f.ovh, ARRAY[f.sa, f.sb, f.sc], 70); INSERT INTO bk VALUES ('ov_hi', bid);
  SELECT array_agg(base_share_amount ORDER BY display_order) INTO sh FROM public.booking_combo_items WHERE booking_id = bid;
  PERFORM pg_temp.rec('L1', 'override 4000 ABOVE the sum 3003: base 4000, lines 1333.33 / 1333.33 / 1333.34 (sum 4000), fixed_total 4000 and no percent / flat',
    (SELECT base_amount FROM public.bookings WHERE id = bid) = 4000 AND sh = ARRAY[1333.33, 1333.33, 1333.34]::numeric[]
    AND (SELECT bool_and(fixed_total = 4000 AND offer_percent IS NULL AND offer_flat IS NULL) FROM public.booking_combo_items WHERE booking_id = bid), sh::text);
  bid := pg_temp.staff_book(f.ovl, ARRAY[f.sa, f.sb, f.sc], 71); INSERT INTO bk VALUES ('ov_lo', bid);
  SELECT array_agg(base_share_amount ORDER BY display_order) INTO sh FROM public.booking_combo_items WHERE booking_id = bid;
  PERFORM pg_temp.rec('L2', 'override 2000 BELOW the sum 3003: base 2000, lines 666.67 / 666.67 / 666.66 (sum 2000)',
    (SELECT base_amount FROM public.bookings WHERE id = bid) = 2000 AND sh = ARRAY[666.67, 666.67, 666.66]::numeric[] AND (SELECT sum(x) FROM unnest(sh) x) = 2000, sh::text);
  bid := pg_temp.staff_book(f.ovt, ARRAY[f.sa, f.st2], 72, NULL); INSERT INTO bk VALUES ('ov_t', bid);
  PERFORM pg_temp.rec('L3', 'tiered combo, override 1800, no staff (raw 1001 + 800 = 1801): base 1800 (not the sum), lines ROUND(1001*1800/1801,2) + the rest',
    (SELECT array_agg(base_share_amount ORDER BY display_order) FROM public.booking_combo_items WHERE booking_id = bid) = ARRAY[ROUND(1001 * 1800 / 1801.0, 2), 1800 - ROUND(1001 * 1800 / 1801.0, 2)]
    AND (SELECT base_amount FROM public.bookings WHERE id = bid) = 1800, (SELECT base_amount FROM public.bookings WHERE id = bid)::text);
  -- interplay: the override is the base, an offer comes off it
  bid := pg_temp.staff_book(f.ovp, ARRAY[f.sa, f.sb, f.sc], 73);
  PERFORM pg_temp.rec('L4', 'override 2000 + 10% offer: the percent comes off the override, base 1800',
    (SELECT base_amount FROM public.bookings WHERE id = bid) = 1800 AND (SELECT sum(base_share_amount) FROM public.booking_combo_items WHERE booking_id = bid) = 1800 AND (SELECT bool_and(fixed_total = 1800) FROM public.booking_combo_items WHERE booking_id = bid), (SELECT base_amount FROM public.bookings WHERE id = bid)::text);
  bid := pg_temp.staff_book(f.ovf, ARRAY[f.sa, f.sb, f.sc], 74);
  PERFORM pg_temp.rec('L5', 'override 2000 + flat 1500: the flat price is the price, base 1500',
    (SELECT base_amount FROM public.bookings WHERE id = bid) = 1500 AND (SELECT sum(base_share_amount) FROM public.booking_combo_items WHERE booking_id = bid) = 1500, (SELECT base_amount FROM public.bookings WHERE id = bid)::text);
  bid := pg_temp.staff_book(f.ovb, ARRAY[f.sa, f.sb, f.sc], 75);
  PERFORM pg_temp.rec('L6', 'override 1000 + flat 1200 (flat NOT below the override: not an offer): base 1000',
    (SELECT base_amount FROM public.bookings WHERE id = bid) = 1000, (SELECT base_amount FROM public.bookings WHERE id = bid)::text);
END $$;
RESET ROLE;
-- L7: reassign on a tiered overridden combo keeps the override (two staff on different tiers)
DO $$ DECLARE f fx; bid uuid; BEGIN
  SELECT * INTO f FROM fx; SELECT id INTO bid FROM bk WHERE k = 'ov_t';
  UPDATE public.booking_combo_items SET therapist_id = f.th WHERE booking_id = bid AND display_order = 1;
  PERFORM pg_temp.rec('L7', 'reassign to the tier-700 staff (raw 1001 + 700): base stays 1800, lines ROUND(1001*1800/1701,2) + the rest',
    (SELECT array_agg(base_share_amount ORDER BY display_order) FROM public.booking_combo_items WHERE booking_id = bid) = ARRAY[ROUND(1001 * 1800 / 1701.0, 2), 1800 - ROUND(1001 * 1800 / 1701.0, 2)]
    AND (SELECT base_amount FROM public.bookings WHERE id = bid) = 1800, (SELECT array_agg(base_share_amount ORDER BY display_order)::text FROM public.booking_combo_items WHERE booking_id = bid));
  UPDATE public.booking_combo_items SET therapist_id = f.th2 WHERE booking_id = bid AND display_order = 1;
  PERFORM pg_temp.rec('L8', 'reassign to the tier-600 staff (raw 1001 + 600): base still 1800, shares sum to 1800',
    (SELECT base_amount FROM public.bookings WHERE id = bid) = 1800 AND (SELECT sum(base_share_amount) FROM public.booking_combo_items WHERE booking_id = bid) = 1800
    AND (SELECT array_agg(base_share_amount ORDER BY display_order) FROM public.booking_combo_items WHERE booking_id = bid) = ARRAY[ROUND(1001 * 1800 / 1601.0, 2), 1800 - ROUND(1001 * 1800 / 1601.0, 2)], '');
  -- clearing the override: the booking keeps its price, a NEW booking is the sum of the steps again
  UPDATE public.services SET combo_price_override = NULL WHERE id = f.ovt;
  UPDATE public.booking_combo_items SET therapist_id = f.th WHERE booking_id = bid AND display_order = 1;
  PERFORM pg_temp.rec('L9', 'the override cleared afterwards does not re-price the existing booking (still 1800)', (SELECT base_amount FROM public.bookings WHERE id = bid) = 1800, (SELECT base_amount FROM public.bookings WHERE id = bid)::text);
END $$;
SET LOCAL ROLE authenticated;
DO $$ DECLARE f fx; bid uuid; nid uuid; r jsonb; e text; BEGIN
  SELECT * INTO f FROM fx;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', f.admin, 'role', 'authenticated')::text, true);
  bid := pg_temp.staff_book(f.ovt, ARRAY[f.sa, f.st2], 76, NULL);
  PERFORM pg_temp.rec('L10', 'override cleared: a new booking of the same combo is the sum of the steps again (1001 + 800 = 1801), no fixed_total',
    (SELECT base_amount FROM public.bookings WHERE id = bid) = 1801 AND NOT EXISTS (SELECT 1 FROM public.booking_combo_items WHERE booking_id = bid AND fixed_total IS NOT NULL), (SELECT base_amount FROM public.bookings WHERE id = bid)::text);
  UPDATE public.services SET combo_price_override = 1800 WHERE id = f.ovt;
  -- reschedule keeps it, a reassign afterwards still gives exactly the override
  BEGIN
    bid := pg_temp.staff_book(f.ovt, ARRAY[f.sa, f.st2], 77, NULL);
    r := public.reschedule_booking(bid, current_date + 79, '12:00', NULL, NULL, 'Zz 517 move', 'Zz 517 override');
    nid := (r->>'id')::uuid;
    PERFORM pg_temp.rec('L11', 'rescheduled overridden booking: base 1800, lines carry fixed_total 1800, shares sum to 1800',
      (SELECT base_amount FROM public.bookings WHERE id = nid) = 1800 AND (SELECT sum(base_share_amount) FROM public.booking_combo_items WHERE booking_id = nid) = 1800
      AND (SELECT bool_and(fixed_total = 1800) FROM public.booking_combo_items WHERE booking_id = nid), '');
    UPDATE public.booking_combo_items SET therapist_id = f.th WHERE booking_id = nid AND display_order = 1;
    PERFORM pg_temp.rec('L12', 'reassign after the reschedule keeps the override: base 1800, lines ROUND(1001*1800/1701,2) + the rest',
      (SELECT array_agg(base_share_amount ORDER BY display_order) FROM public.booking_combo_items WHERE booking_id = nid) = ARRAY[ROUND(1001 * 1800 / 1701.0, 2), 1800 - ROUND(1001 * 1800 / 1701.0, 2)]
      AND (SELECT base_amount FROM public.bookings WHERE id = nid) = 1800, (SELECT array_agg(base_share_amount ORDER BY display_order)::text FROM public.booking_combo_items WHERE booking_id = nid));
  EXCEPTION WHEN OTHERS THEN e := SQLSTATE || ' ' || SQLERRM; PERFORM pg_temp.rec('L11', 'reschedule + reassign on an overridden combo', false, e);
  END;
END $$;
-- L13: the staff picker rows
DO $$ DECLARE f fx; r record; BEGIN
  SELECT * INTO f FROM fx;
  SELECT * INTO r FROM public.service_combo_prices() WHERE combo_id = f.ovh;
  PERFORM pg_temp.rec('L13', 'service_combo_prices, overridden combo: min = max = override 4000, price_override 4000, no offer', r.min_total = 4000 AND r.max_total = 4000 AND r.price_override = 4000 AND r.offer_percent IS NULL AND r.offer_flat IS NULL, to_json(r)::text);
  SELECT * INTO r FROM public.service_combo_prices() WHERE combo_id = f.ovb;
  PERFORM pg_temp.rec('L14', 'a flat offer at or above the override is not an offer (override 1000, flat 1200)', r.offer_flat IS NULL AND r.price_override = 1000, to_json(r)::text);
  SELECT * INTO r FROM public.service_combo_prices() WHERE combo_id = f.ovf;
  PERFORM pg_temp.rec('L15', 'a flat offer below the override is an offer (override 2000, flat 1500)', r.offer_flat = 1500 AND r.min_total = 2000, to_json(r)::text);
END $$;
-- L16: the table guard: a override must be > 0 and only a combo may have one
DO $$ DECLARE f fx; e1 text; e2 text; BEGIN
  SELECT * INTO f FROM fx;
  BEGIN UPDATE public.services SET combo_price_override = 0 WHERE id = f.ovh; EXCEPTION WHEN check_violation THEN e1 := 'zero refused'; END;
  BEGIN UPDATE public.services SET combo_price_override = 500 WHERE id = f.sa; EXCEPTION WHEN check_violation THEN e2 := 'non-combo refused'; END;
  PERFORM pg_temp.rec('L16', 'combo_price_override must be > 0 and only on a combo (CHECK)', e1 IS NOT NULL AND e2 IS NOT NULL, COALESCE(e1, 'zero allowed') || ' / ' || COALESCE(e2, 'non-combo allowed'));
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ DECLARE f fx; r record; bid uuid; BEGIN
  SELECT * INTO f FROM fx;
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.ovh;
  PERFORM pg_temp.rec('L17', 'public output, override 4000: price / effective / min / max = 4000, type fixed, NOT on offer, no original', r.price_npr = 4000 AND r.effective_price_npr = 4000 AND r.min_price = 4000 AND r.max_price = 4000 AND r.price_type = 'fixed' AND NOT r.is_on_offer AND r.original_price_npr IS NULL, to_json(r)::text);
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.ovp;
  PERFORM pg_temp.rec('L18', 'public output, override 2000 + 10%: 1800, on offer, original 2000 (the override, not the sum)', r.price_npr = 1800 AND r.min_price = 1800 AND r.max_price = 1800 AND r.is_on_offer AND r.original_price_npr = 2000, to_json(r)::text);
  SELECT * INTO r FROM public.public_get_bookable_services('nuad-thai-spa') WHERE id = f.ovf;
  PERFORM pg_temp.rec('L19', 'public output, override 2000 + flat 1500: 1500, on offer, original 2000', r.price_npr = 1500 AND r.is_on_offer AND r.original_price_npr = 2000, to_json(r)::text);
  bid := pg_temp.online_book(f.ovh, ARRAY[f.sa, f.sb, f.sc], 4); INSERT INTO bk VALUES ('ov_online', bid);
END $$;
RESET ROLE;
DO $$ DECLARE bid uuid; sh numeric[]; BEGIN
  SELECT id INTO bid FROM bk WHERE k = 'ov_online';
  SELECT array_agg(base_share_amount ORDER BY display_order) INTO sh FROM public.booking_combo_items WHERE booking_id = bid;
  PERFORM pg_temp.rec('L20', 'online (anon) booking of an overridden combo: base 4000, lines 1333.33 / 1333.33 / 1333.34', (SELECT base_amount FROM public.bookings WHERE id = bid) = 4000 AND sh = ARRAY[1333.33, 1333.33, 1333.34]::numeric[], COALESCE(sh::text, 'no lines'));
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
