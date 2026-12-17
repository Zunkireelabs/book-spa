-- ZNLY-748 (migration 514): public visit RPCs. AC1-AC8, AC5b, AC11 (+ the max_online_services settings writer). ROLLS BACK. Prints "748 PASSED".
-- Needs the local smoke org (admin@smoke.test, org nuad-thai-spa) and migration 514 applied. Run: psql "$PGURL" -v ON_ERROR_STOP=1 -f supabase/tests/znly-748.sql
-- AC6 concurrent (two sessions, same key) needs committed data: supabase/tests/znly-748-concurrent.sh.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  v_uid uuid; v_org uuid; v_slug text; v_br uuid;
  sA uuid := gen_random_uuid(); sB uuid := gen_random_uuid(); sC uuid := gen_random_uuid();
  sT uuid := gen_random_uuid(); sO uuid := gen_random_uuid(); sK uuid := gen_random_uuid(); sX uuid := gen_random_uuid();
  t1 uuid := gen_random_uuid(); t2 uuid := gen_random_uuid(); t3 uuid := gen_random_uuid(); t4 uuid := gen_random_uuid(); t5 uuid := gen_random_uuid();
  tier uuid := gen_random_uuid();
  d date := current_date + 30;
  res jsonb; q jsonb; n0 int; n1 int; c0 int; c1 int; k uuid; vid uuid; n int; b uuid; ok boolean; i int;
  cust jsonb := jsonb_build_object('full_name', 'ZZ748 guest', 'email', 'zz748@example.com', 'phone', '9800074801', 'gender', 'Female');
  rowsA jsonb;
  v_other_staff uuid; enf boolean; k2 uuid; sp text; r2 record; v_cnt int; cols_before text;
BEGIN
  SELECT u.id, u.org_id INTO v_uid, v_org FROM users u WHERE u.email = 'admin@smoke.test';
  ASSERT v_uid IS NOT NULL, 'fixture: admin@smoke.test missing';
  SELECT slug INTO v_slug FROM organizations WHERE id = v_org;
  UPDATE organizations SET marketplace_booking_enabled = true, multi_service_bookings = true, is_active = true,
         settings = settings - 'max_online_services' WHERE id = v_org;
  INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZ748 b', 365) RETURNING id INTO v_br;
  INSERT INTO rooms (branch_id, name, capacity) SELECT v_br, 'ZZ748 room ' || g, 1 FROM generate_series(1, 8) g;

  INSERT INTO services (id, org_id, name, duration_minutes, price_npr) VALUES
    (sA, v_org, 'ZZ748 A60', 60, 1000), (sB, v_org, 'ZZ748 B30', 30, 800), (sC, v_org, 'ZZ748 C45', 45, 600);
  INSERT INTO services (id, org_id, name, duration_minutes, price_npr, price_type) VALUES (sT, v_org, 'ZZ748 tiered60', 60, 1000, 'tiered');
  INSERT INTO services (id, org_id, name, duration_minutes, price_npr, offer_enabled, offer_type, offer_value) VALUES (sO, v_org, 'ZZ748 offer', 30, 1000, true, 'percent', 20);
  INSERT INTO services (id, org_id, name, duration_minutes, price_npr, is_combo) VALUES (sK, v_org, 'ZZ748 combo', 60, 2000, true);
  INSERT INTO services (id, org_id, name, duration_minutes, price_npr, is_couple) VALUES (sX, v_org, 'ZZ748 couple', 90, 3000, true);
  INSERT INTO price_tiers (id, org_id, name) VALUES (tier, v_org, 'ZZ748 tier');
  INSERT INTO service_tier_prices (service_id, price_tier_id, price_npr) VALUES (sT, tier, 1500);
  INSERT INTO therapists (id, org_id, branch_id, name, gender, show_online) VALUES
    (t1, v_org, v_br, 'ZZ748 t1', 'Female', true), (t2, v_org, v_br, 'ZZ748 t2', 'Female', true), (t3, v_org, v_br, 'ZZ748 t3', 'Female', true),
    (t4, v_org, v_br, 'ZZ748 t4', 'Female', true), (t5, v_org, v_br, 'ZZ748 t5 hidden', 'Female', false);
  UPDATE therapists SET price_tier_id = tier WHERE id = t1;

  ------------------------------------------------------------------ AC1 settings read
  UPDATE organizations SET multi_service_bookings = false WHERE id = v_org;
  res := public_get_online_booking_settings(v_slug);
  ASSERT res = '{"multi_service_bookings":false,"max_online_services":1,"customer_cancel":{"enabled":false,"cutoff_hours":2},"customer_reschedule":{"enabled":false,"cutoff_hours":2}}'::jsonb, 'AC1 OFF org: ' || res::text;
  UPDATE organizations SET multi_service_bookings = true WHERE id = v_org;
  res := public_get_online_booking_settings(v_slug);
  ASSERT res = '{"multi_service_bookings":true,"max_online_services":3,"customer_cancel":{"enabled":false,"cutoff_hours":2},"customer_reschedule":{"enabled":false,"cutoff_hours":2}}'::jsonb, 'AC1 ON default 3: ' || res::text;
  UPDATE organizations SET settings = jsonb_set(settings, '{max_online_services}', '5') WHERE id = v_org;
  ASSERT (public_get_online_booking_settings(v_slug)->>'max_online_services')::int = 5, 'AC1 honours 5';
  UPDATE organizations SET settings = jsonb_set(settings, '{max_online_services}', '1') WHERE id = v_org;
  ASSERT (public_get_online_booking_settings(v_slug)->>'max_online_services')::int = 2, 'AC1 clamps 1 up to 2';
  UPDATE organizations SET settings = jsonb_set(settings, '{max_online_services}', '99') WHERE id = v_org;
  ASSERT (public_get_online_booking_settings(v_slug)->>'max_online_services')::int = 10, 'AC1 clamps 99 down to 10';
  UPDATE organizations SET settings = jsonb_set(settings, '{max_online_services}', '"abc"') WHERE id = v_org;
  ASSERT (public_get_online_booking_settings(v_slug)->>'max_online_services')::int = 3, 'AC1 junk -> default 3';
  UPDATE organizations SET settings = jsonb_set(settings, '{max_online_services}', '5') WHERE id = v_org;
  UPDATE organizations SET marketplace_booking_enabled = false WHERE id = v_org;
  ASSERT public_get_online_booking_settings(v_slug) = '{"multi_service_bookings":false,"max_online_services":1,"customer_cancel":{"enabled":false,"cutoff_hours":2},"customer_reschedule":{"enabled":false,"cutoff_hours":2}}'::jsonb, 'AC1 marketplace off -> OFF';
  UPDATE organizations SET marketplace_booking_enabled = true, is_active = false WHERE id = v_org;
  ASSERT public_get_online_booking_settings(v_slug) = '{"multi_service_bookings":false,"max_online_services":1,"customer_cancel":{"enabled":false,"cutoff_hours":2},"customer_reschedule":{"enabled":false,"cutoff_hours":2}}'::jsonb, 'AC1 inactive -> OFF';
  UPDATE organizations SET is_active = true WHERE id = v_org;
  ASSERT public_get_online_booking_settings('no-such-org') = '{"multi_service_bookings":false,"max_online_services":1,"customer_cancel":{"enabled":false,"cutoff_hours":2},"customer_reschedule":{"enabled":false,"cutoff_hours":2}}'::jsonb, 'AC1 unknown org';
  ASSERT (SELECT count(*) FROM jsonb_object_keys(public_get_online_booking_settings(v_slug))) = 4, 'AC1 leaks only four keys';  -- + customer_cancel since ZNLY-777 (migration 518), + customer_reschedule since ZNLY-792 (migration 524)

  ------------------------------------------------------------------ AC2 quote: chain + prices == what create writes
  rowsA := jsonb_build_array(jsonb_build_object('service_id', sT, 'therapist_id', t1), jsonb_build_object('service_id', sT, 'therapist_id', NULL),
                             jsonb_build_object('service_id', sO), jsonb_build_object('service_id', sA));
  SELECT count(*) INTO n0 FROM bookings; SELECT count(*) INTO c0 FROM customers;
  q := public_quote_visit(v_slug, v_br, d, '10:00', rowsA);
  ASSERT (q->>'success')::boolean, 'AC2 quote ok: ' || q::text;
  ASSERT (SELECT count(*) FROM bookings) = n0 AND (SELECT count(*) FROM customers) = c0, 'AC8 quote wrote something';
  ASSERT (q->'rows'->0->>'start_time') = '10:00:00' AND (q->'rows'->0->>'end_time') = '11:00:00'
     AND (q->'rows'->1->>'start_time') = '11:00:00' AND (q->'rows'->2->>'start_time') = '12:00:00' AND (q->'rows'->2->>'end_time') = '12:30:00'
     AND (q->'rows'->3->>'start_time') = '12:30:00' AND (q->'rows'->3->>'end_time') = '13:30:00', 'AC2 chain: ' || q::text;
  ASSERT (q->'rows'->0->>'final_amount')::numeric = 1500 AND (q->'rows'->1->>'final_amount')::numeric = 1000
     AND (q->'rows'->2->>'final_amount')::numeric = 800 AND (q->'rows'->3->>'final_amount')::numeric = 1000 AND (q->>'total')::numeric = 4300,
     'AC2 prices tiered+named 1500, tiered+Any 1000, offer 800, plain 1000: ' || q::text;
  UPDATE organizations SET settings = jsonb_set(settings, '{max_online_services}', '5') WHERE id = v_org;
  k := gen_random_uuid();
  res := public_create_visit(v_slug, v_br, d, '10:00', rowsA, cust, 'note', NULL, k);
  ASSERT (res->>'success')::boolean, 'AC2 create ok: ' || res::text;
  FOR i IN 0..3 LOOP
    ASSERT (res->'rows'->i->>'final_amount')::numeric = (q->'rows'->i->>'final_amount')::numeric
       AND (res->'rows'->i->>'start_time') = (q->'rows'->i->>'start_time') AND (res->'rows'->i->>'end_time') = (q->'rows'->i->>'end_time'),
       'AC2 row ' || i || ' create <> quote: ' || (res->'rows'->i)::text || ' vs ' || (q->'rows'->i)::text;
  END LOOP;
  ASSERT (res->>'total')::numeric = (q->>'total')::numeric, 'AC2 total equal';
  vid := (res->>'visit_id')::uuid;
  ASSERT (SELECT sum(final_amount) FROM bookings WHERE visit_id = vid) = 4300, 'AC2 stored final_amount sums to the quote';

  ------------------------------------------------------------------ AC4 success shape
  ASSERT (SELECT count(*) FROM bookings WHERE visit_id = vid) = 4, 'AC4 four rows share the visit_id';
  ASSERT (SELECT count(DISTINCT visit_id) FROM bookings WHERE client_request_id = k OR visit_id = vid) = 1, 'AC4 one visit';
  ASSERT NOT EXISTS (SELECT 1 FROM bookings WHERE visit_id = vid AND (booking_source IS DISTINCT FROM 'marketplace' OR status <> 'Pending')), 'AC4 marketplace + Pending';
  ASSERT (SELECT array_agg(therapist_id ORDER BY start_time) FROM bookings WHERE visit_id = vid) = ARRAY[t1, NULL, NULL, NULL]::uuid[], 'AC4 Any rows stay unassigned, named row keeps its person';
  ASSERT (SELECT array_agg(service_id ORDER BY start_time) FROM bookings WHERE visit_id = vid) = ARRAY[sT, sT, sO, sA], 'AC4 pick order';
  ASSERT (SELECT client_request_id FROM bookings WHERE visit_id = vid ORDER BY start_time LIMIT 1) = k
     AND (SELECT count(client_request_id) FROM bookings WHERE visit_id = vid) = 1, 'AC4 key only on row 0';
  ASSERT res->>'status' = 'Pending' AND res ? 'visit_id' AND res->'rows'->0 ?& ARRAY['row_index','booking_number','service_id','service_name_snapshot','therapist_id','date','start_time','end_time','final_amount'], 'AC4 shape';

  ------------------------------------------------------------------ AC6 idempotency (sequential)
  SELECT count(*) INTO n0 FROM bookings;
  res := public_create_visit(v_slug, v_br, d, '10:00', rowsA, cust, 'note', NULL, k);
  ASSERT (res->>'success')::boolean AND (res->>'visit_id')::uuid = vid AND jsonb_array_length(res->'rows') = 4, 'AC6 replay returns the whole visit: ' || res::text;
  ASSERT (SELECT count(*) FROM bookings) = n0, 'AC6 replay wrote nothing';
  -- same key from another org's slug is refused, no data returned
  res := public_create_visit('no-such-org', v_br, d, '10:00', rowsA, cust, NULL, NULL, k);
  ASSERT res->>'error_code' = 'IDEMPOTENCY_KEY_CONFLICT' AND NOT res ? 'rows', 'AC6 other org + same key refused: ' || res::text;

  ------------------------------------------------------------------ AC3 all or nothing (row 1 staff busy)
  d := current_date + 31;
  INSERT INTO bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount)
  VALUES (v_br, sA, t2, 'ZZ748 busy', '9800074802', d, '11:00', '12:00', (d + time '11:00') at time zone 'Asia/Kathmandu', (d + time '12:00') at time zone 'Asia/Kathmandu', 'Confirmed', 1000, 1000);
  SELECT count(*) INTO n0 FROM bookings; SELECT count(*) INTO c0 FROM customers;
  res := public_create_visit(v_slug, v_br, d, '10:00',
           jsonb_build_array(jsonb_build_object('service_id', sA), jsonb_build_object('service_id', sB, 'therapist_id', t2), jsonb_build_object('service_id', sC)),
           jsonb_build_object('full_name', 'ZZ748 fresh', 'email', 'zz748-fresh@example.com', 'phone', '9800074899', 'gender', 'Female'), NULL, NULL, gen_random_uuid());
  ASSERT NOT (res->>'success')::boolean AND (res->>'row_index')::int = 1 AND res->>'error_code' IS NOT NULL, 'AC3 row 1 refused with row_index 1: ' || res::text;
  SELECT count(*) INTO n1 FROM bookings; SELECT count(*) INTO c1 FROM customers;
  ASSERT n1 = n0 AND c1 = c0, 'AC3 nothing written: bookings ' || n0 || '->' || n1 || ', customers ' || c0 || '->' || c1;

  ------------------------------------------------------------------ AC5 B2 (Any rows): free eligible staff > unassigned overlapping. Runs with enforce_staff_availability ON and OFF (a booked person is never free).
  -- In-Progress / Completed on a future date is normally refused (FUTURE_BOOKING); the fixture needs them, so this one trigger is off inside the test (rolled back).
  ALTER TABLE bookings DISABLE TRIGGER trg_bookings_no_future_status;
  FOREACH enf IN ARRAY ARRAY[true, false] LOOP
  UPDATE organizations SET enforce_staff_availability = enf WHERE id = v_org;
  -- slot 14:00-15:00 on a fresh day; eligible = t1..t4 (t5 hidden). Make t1,t2 busy => 2 free (t3,t4).
  d := current_date + 40 + CASE WHEN enf THEN 0 ELSE 10 END;
  INSERT INTO bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount)
  SELECT v_br, sA, x.t, 'ZZ748 busy ' || x.n, '980007481' || x.n, d, '14:00', '15:00', (d + time '14:00') at time zone 'Asia/Kathmandu', (d + time '15:00') at time zone 'Asia/Kathmandu', 'Confirmed', 1000, 1000
  FROM (VALUES (1, t1), (2, t2)) x(n, t);
  rowsA := jsonb_build_array(jsonb_build_object('service_id', sA));
  -- 0 unassigned: 2 free > 0 ok
  res := public_create_visit(v_slug, v_br, d, '14:00', rowsA, cust, NULL, NULL, gen_random_uuid());
  ASSERT (res->>'success')::boolean, 'AC5[enforce=' || enf || '] free 2 > unassigned 0: ' || res::text;           -- now 1 unassigned (this visit's row)
  res := public_create_visit(v_slug, v_br, d, '14:00', rowsA, cust, NULL, NULL, gen_random_uuid());
  ASSERT (res->>'success')::boolean, 'AC5[enforce=' || enf || '] free 2 > unassigned 1: ' || res::text;           -- now 2 unassigned
  res := public_create_visit(v_slug, v_br, d, '14:00', rowsA, cust, NULL, NULL, gen_random_uuid());
  ASSERT res->>'error_code' = 'ANY_CAPACITY_FULL' AND (res->>'row_index')::int = 0, 'AC5[enforce=' || enf || '] free 2 <= unassigned 2 refused: ' || res::text;
  -- each kind of booking counts when it overlaps and has no person: staggered, extended, in-progress, paid, desk-made
  DELETE FROM bookings WHERE branch_id = v_br AND date = d AND therapist_id IS NULL;
  FOR i IN 1..5 LOOP
    -- baseline: 1 unassigned plain booking (2 free > 1 => open)
    INSERT INTO bookings (branch_id, service_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount)
    VALUES (v_br, sA, 'ZZ748 base', '9800074830', d, '14:00', '15:00', (d + time '14:00') at time zone 'Asia/Kathmandu', (d + time '15:00') at time zone 'Asia/Kathmandu', 'Pending', 1000, 1000);
    ASSERT public._online_any_slot_open(v_slug, v_br, sA, d, '14:00', '15:00'), 'AC5[enforce=' || enf || '] kind ' || i || ': baseline still open';
    -- the second unassigned booking, of kind i
    INSERT INTO bookings (branch_id, service_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount, payment_status, created_by)
    VALUES (v_br, sA, 'ZZ748 kind ' || i, '980007484' || i, d,
            CASE i WHEN 1 THEN '14:30' WHEN 2 THEN '13:00' ELSE '14:00' END::time,
            CASE i WHEN 1 THEN '15:30' WHEN 2 THEN '14:15' ELSE '15:00' END::time,
            (d + CASE i WHEN 1 THEN time '14:30' WHEN 2 THEN time '13:00' ELSE time '14:00' END) at time zone 'Asia/Kathmandu',
            (d + CASE i WHEN 1 THEN time '15:30' WHEN 2 THEN time '14:15' ELSE time '15:00' END) at time zone 'Asia/Kathmandu',
            CASE i WHEN 3 THEN 'In-Progress' WHEN 4 THEN 'Completed' ELSE 'Confirmed' END::booking_status, 1000, 1000,
            CASE i WHEN 4 THEN 'paid' ELSE 'unpaid' END, CASE i WHEN 5 THEN v_uid ELSE NULL END);
    -- the end time is computed from the service on insert; an extended booking has it moved later afterwards
    IF i = 2 THEN UPDATE bookings SET end_time = '14:15', end_datetime = (d + time '14:15') at time zone 'Asia/Kathmandu' WHERE branch_id = v_br AND customer_name = 'ZZ748 kind 2'; END IF;
    ASSERT NOT public._online_any_slot_open(v_slug, v_br, sA, d, '14:00', '15:00'),
      'AC5[enforce=' || enf || '] kind ' || i || ' (1 staggered, 2 extended, 3 in-progress, 4 paid, 5 desk-made) must count: free 2 <= unassigned 2';
    DELETE FROM bookings WHERE branch_id = v_br AND date = d AND therapist_id IS NULL;
  END LOOP;
  -- these do NOT count: cancelled, ends exactly when the slot starts, a booking that has a person (junction row)
  INSERT INTO bookings (branch_id, service_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount)
  VALUES (v_br, sA, 'ZZ748 base', '9800074830', d, '14:00', '15:00', (d + time '14:00') at time zone 'Asia/Kathmandu', (d + time '15:00') at time zone 'Asia/Kathmandu', 'Pending', 1000, 1000),
         (v_br, sA, 'ZZ748 cancelled', '9800074831', d, '14:00', '15:00', (d + time '14:00') at time zone 'Asia/Kathmandu', (d + time '15:00') at time zone 'Asia/Kathmandu', 'Cancelled', 1000, 1000),
         (v_br, sA, 'ZZ748 adjacent', '9800074832', d, '13:00', '14:00', (d + time '13:00') at time zone 'Asia/Kathmandu', (d + time '14:00') at time zone 'Asia/Kathmandu', 'Confirmed', 1000, 1000);
  INSERT INTO bookings (branch_id, service_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount)
  VALUES (v_br, sA, 'ZZ748 junction', '9800074833', d, '14:00', '15:00', (d + time '14:00') at time zone 'Asia/Kathmandu', (d + time '15:00') at time zone 'Asia/Kathmandu', 'Confirmed', 1000, 1000)
  RETURNING id INTO b;
  INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time) VALUES (b, t5, '14:00', '15:00');  -- t5 is not an eligible (online) person, so free stays 2
  ASSERT public._online_any_slot_open(v_slug, v_br, sA, d, '14:00', '15:00'), 'AC5[enforce=' || enf || '] cancelled / adjacent / junction rows must not count (1 base unassigned vs 2 free)';

  ------------------------------------------------------------------ AC5b the "Any professional" read counts the same set as B2
  SELECT count(*) INTO n0 FROM public_check_therapist_bookings_range(v_slug, v_br, d, d) r
   WHERE r.source = 'unassigned' AND r.start_time < '15:00' AND r.start_time + (r.duration_minutes * interval '1 minute') > '14:00';
  SELECT count(*) INTO n1 FROM bookings x WHERE x.branch_id = v_br AND x.date = d AND x.status NOT IN ('Cancelled', 'No Show')
     AND public._booking_is_unassigned(x.id, x.therapist_id) AND x.start_time < '15:00' AND x.end_time > '14:00';
  ASSERT n0 = 1 AND n1 = 1, 'AC5b[enforce=' || enf || '] slot: range RPC unassigned=' || n0 || ', B2 count=' || n1 || ' (expected 1 and 1)';
  -- add a desk-made unassigned and an extended one: both sides move together
  INSERT INTO bookings (branch_id, service_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount, created_by)
  VALUES (v_br, sA, 'ZZ748 desk', '9800074834', d, '14:15', '15:15', (d + time '14:15') at time zone 'Asia/Kathmandu', (d + time '15:15') at time zone 'Asia/Kathmandu', 'Confirmed', 1000, 1000, v_uid),
         (v_br, sA, 'ZZ748 ext', '9800074835', d, '13:00', '14:15', (d + time '13:00') at time zone 'Asia/Kathmandu', (d + time '14:15') at time zone 'Asia/Kathmandu', 'Confirmed', 1000, 1000, NULL);
  SELECT count(*) INTO n0 FROM public_check_therapist_bookings_range(v_slug, v_br, d, d) r
   WHERE r.source = 'unassigned' AND r.start_time < '15:00' AND r.start_time + (r.duration_minutes * interval '1 minute') > '14:00';
  SELECT count(*) INTO n1 FROM bookings x WHERE x.branch_id = v_br AND x.date = d AND x.status NOT IN ('Cancelled', 'No Show')
     AND public._booking_is_unassigned(x.id, x.therapist_id) AND x.start_time < '15:00' AND x.end_time > '14:00';
  ASSERT n0 = 2 AND n1 = 2, 'AC5b[enforce=' || enf || '] with desk-made (extended one still ends at 14:00): range RPC=' || n0 || ', B2=' || n1 || ' (expected 2 and 2)';
  UPDATE bookings SET end_time = '14:15', end_datetime = (d + time '14:15') at time zone 'Asia/Kathmandu' WHERE branch_id = v_br AND customer_name = 'ZZ748 ext';
  SELECT count(*) INTO n0 FROM public_check_therapist_bookings_range(v_slug, v_br, d, d) r
   WHERE r.source = 'unassigned' AND r.start_time < '15:00' AND r.start_time + (r.duration_minutes * interval '1 minute') > '14:00';
  SELECT count(*) INTO n1 FROM bookings x WHERE x.branch_id = v_br AND x.date = d AND x.status NOT IN ('Cancelled', 'No Show')
     AND public._booking_is_unassigned(x.id, x.therapist_id) AND x.start_time < '15:00' AND x.end_time > '14:00';
  ASSERT n0 = 3 AND n1 = 3, 'AC5b[enforce=' || enf || '] extended: range RPC=' || n0 || ', B2=' || n1 || ' (expected 3 and 3)';
  DELETE FROM bookings WHERE branch_id = v_br AND date = d AND therapist_id IS NULL AND customer_name <> 'ZZ748 junction';
  DELETE FROM bookings WHERE branch_id = v_br AND date = d AND customer_name = 'ZZ748 junction';

  -- a show_online=false free person does NOT count: t1,t2 busy at 14:00; also make t3,t4 busy; only hidden t5 is free
  INSERT INTO bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount)
  SELECT v_br, sA, x.t, 'ZZ748 busy ' || x.n, '980007485' || x.n, d, '14:00', '15:00', (d + time '14:00') at time zone 'Asia/Kathmandu', (d + time '15:00') at time zone 'Asia/Kathmandu', 'Confirmed', 1000, 1000
  FROM (VALUES (3, t3), (4, t4)) x(n, t);
  ASSERT NOT public._online_any_slot_open(v_slug, v_br, sA, d, '14:00', '15:00'), 'AC5[enforce=' || enf || '] only a hidden (show_online=false) person is free: must not count';
  UPDATE therapists SET show_online = true WHERE id = t5;
  ASSERT public._online_any_slot_open(v_slug, v_br, sA, d, '14:00', '15:00'), 'AC5[enforce=' || enf || '] control: the same person shown online counts';
  UPDATE therapists SET show_online = false WHERE id = t5;
  -- two Any rows in one call, back to back, one free person: each row gets the person (rows do not overlap)
  d := d + 1;
  INSERT INTO bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount)
  SELECT v_br, sA, x.t, 'ZZ748 all day ' || x.n, '980007486' || x.n, d, '09:00', '21:00', (d + time '09:00') at time zone 'Asia/Kathmandu', (d + time '21:00') at time zone 'Asia/Kathmandu', 'Confirmed', 1000, 1000
  FROM (VALUES (1, t1), (2, t2), (3, t3)) x(n, t);   -- only t4 free
  UPDATE bookings SET end_time = '21:00', end_datetime = (d + time '21:00') at time zone 'Asia/Kathmandu' WHERE branch_id = v_br AND date = d AND customer_name LIKE 'ZZ748 all day%';
  res := public_create_visit(v_slug, v_br, d, '16:00', jsonb_build_array(jsonb_build_object('service_id', sA), jsonb_build_object('service_id', sB)), cust, NULL, NULL, gen_random_uuid());
  ASSERT (res->>'success')::boolean, 'AC5[enforce=' || enf || '] two back-to-back Any rows, one free person: ' || res::text;
  -- ... but a different visit asking for an overlapping time now needs a second person
  res := public_create_visit(v_slug, v_br, d, '16:00', jsonb_build_array(jsonb_build_object('service_id', sA)), cust, NULL, NULL, gen_random_uuid());
  ASSERT res->>'error_code' = 'ANY_CAPACITY_FULL', 'AC5[enforce=' || enf || '] second overlapping Any with one free person refused: ' || res::text;
  END LOOP;
  ALTER TABLE bookings ENABLE TRIGGER trg_bookings_no_future_status;

  -- manual block (prevent_online_booking): the range read always counts it, so the person is not free whether or not the org enforces availability
  d := current_date + 60;
  INSERT INTO manual_blocks (org_id, branch_id, therapist_id, block_date, start_time, duration_minutes)
  SELECT v_org, v_br, x, d, '14:00', 60 FROM unnest(ARRAY[t1, t2, t3, t4]) x;
  FOREACH enf IN ARRAY ARRAY[true, false] LOOP
    UPDATE organizations SET enforce_staff_availability = enf WHERE id = v_org;
    ASSERT NOT public._online_any_slot_open(v_slug, v_br, sA, d, '14:00', '15:00'), 'AC5[enforce=' || enf || '] a manual block makes a person not free';
    ASSERT public._online_any_slot_open(v_slug, v_br, sA, d, '15:00', '16:00'), 'AC5[enforce=' || enf || '] control: the hour after the block is free';
  END LOOP;
  DELETE FROM manual_blocks WHERE branch_id = v_br;
  -- enforce-only: a roster day off (shift rule) makes a person not free only when the org enforces availability
  INSERT INTO staff_roster_overrides (therapist_id, branch_id, override_date, is_day_off) SELECT x, v_br, d, true FROM unnest(ARRAY[t1, t2, t3, t4]) x;
  UPDATE organizations SET enforce_staff_availability = true WHERE id = v_org;
  ASSERT NOT public._online_any_slot_open(v_slug, v_br, sA, d, '14:00', '15:00'), 'AC5 enforce ON: a day off is not free';
  UPDATE organizations SET enforce_staff_availability = false WHERE id = v_org;
  ASSERT public._online_any_slot_open(v_slug, v_br, sA, d, '14:00', '15:00'), 'AC5 enforce OFF: a day off does not matter (same as the desk guard)';
  DELETE FROM staff_roster_overrides WHERE override_date = d AND therapist_id IN (t1, t2, t3, t4);
  -- an absence always counts
  INSERT INTO therapist_attendance (branch_id, therapist_id, date, status) SELECT v_br, x, d, 'Leave' FROM unnest(ARRAY[t1, t2, t3, t4]) x;
  ASSERT NOT public._online_any_slot_open(v_slug, v_br, sA, d, '14:00', '15:00'), 'AC5 enforce OFF: absent staff are never free';
  PERFORM set_config('zenly.change_reason', 'ZZ748 test cleanup', true);
  DELETE FROM therapist_attendance WHERE branch_id = v_br;
  -- the range read the rule rests on sees rows inserted earlier in the same transaction (a visit's own earlier rows)
  SELECT count(*) INTO v_cnt FROM public._public_check_therapist_bookings_range_impl(v_slug, v_br, d, d) r WHERE r.source = 'unassigned';
  INSERT INTO bookings (branch_id, service_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount)
  VALUES (v_br, sA, 'ZZ748 vis', '9800074836', d, '10:00', '11:00', (d + time '10:00') at time zone 'Asia/Kathmandu', (d + time '11:00') at time zone 'Asia/Kathmandu', 'Pending', 1000, 1000);
  ASSERT (SELECT count(*) FROM public._public_check_therapist_bookings_range_impl(v_slug, v_br, d, d) r WHERE r.source = 'unassigned') = v_cnt + 1, 'AC5 impl sees a row inserted earlier in the same transaction';
  UPDATE organizations SET enforce_staff_availability = true WHERE id = v_org;

  ------------------------------------------------------------------ AC7 rules
  d := current_date + 34;
  UPDATE organizations SET multi_service_bookings = false WHERE id = v_org;
  res := public_create_visit(v_slug, v_br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sA), jsonb_build_object('service_id', sB)), cust, NULL, NULL, gen_random_uuid());
  ASSERT res->>'error_code' = 'MULTI_SERVICE_OFF', 'AC7 OFF + 2 rows: ' || res::text;
  res := public_create_visit(v_slug, v_br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sA)), cust, NULL, NULL, gen_random_uuid());
  ASSERT (res->>'success')::boolean, 'AC7 OFF + 1 row is fine: ' || res::text;
  UPDATE organizations SET multi_service_bookings = true, settings = jsonb_set(settings, '{max_online_services}', '2') WHERE id = v_org;
  res := public_quote_visit(v_slug, v_br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sA), jsonb_build_object('service_id', sB), jsonb_build_object('service_id', sC)));
  ASSERT res->>'error_code' = 'TOO_MANY_SERVICES', 'AC7 max 2, 3 rows: ' || res::text;
  res := public_create_visit(v_slug, v_br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sA), jsonb_build_object('service_id', sB), jsonb_build_object('service_id', sC)), cust, NULL, NULL, gen_random_uuid());
  ASSERT res->>'error_code' = 'TOO_MANY_SERVICES', 'AC7 create max 2, 3 rows: ' || res::text;
  UPDATE organizations SET settings = jsonb_set(settings, '{max_online_services}', '5') WHERE id = v_org;
  res := public_quote_visit(v_slug, v_br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sA), jsonb_build_object('service_id', sK)));
  ASSERT res->>'error_code' = 'COMBO_NOT_ALONE' AND (res->>'row_index')::int = 1, 'AC7 combo in rows: ' || res::text;
  res := public_quote_visit(v_slug, v_br, d, '10:00', '[]'::jsonb);
  ASSERT res->>'error_code' = 'NO_SERVICES', 'AC7 no rows';
  res := public_quote_visit(v_slug, v_br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', gen_random_uuid())));
  ASSERT res->>'error_code' = 'INVALID_SERVICE' AND (res->>'row_index')::int = 0, 'AC7 unknown service';
  res := public_quote_visit(v_slug, v_br, d, '22:30', jsonb_build_array(jsonb_build_object('service_id', sA), jsonb_build_object('service_id', sA)));
  ASSERT res->>'error_code' = 'BOOKING_CROSSES_MIDNIGHT' AND (res->>'row_index')::int = 1, 'AC7 crosses midnight on row 1: ' || res::text;
  -- chain ends exactly at close (21:00): 18:45 + 60 + 30 + 45 = 21:00 passes
  rowsA := jsonb_build_array(jsonb_build_object('service_id', sA), jsonb_build_object('service_id', sB), jsonb_build_object('service_id', sC));
  res := public_create_visit(v_slug, v_br, d, '18:45', rowsA, cust, NULL, NULL, gen_random_uuid());
  ASSERT (res->>'success')::boolean AND res->'rows'->2->>'end_time' = '21:00:00', 'AC7 chain ending exactly at close passes: ' || res::text;
  -- 15 minutes past close: fails on row 2, nothing written
  SELECT count(*) INTO n0 FROM bookings;
  res := public_create_visit(v_slug, v_br, d, '19:00', rowsA, cust, NULL, NULL, gen_random_uuid());
  ASSERT res->>'error_code' = 'OUTSIDE_OPENING_HOURS' AND (res->>'row_index')::int = 2, 'AC7 15 min past close fails on row 2: ' || res::text;
  ASSERT (SELECT count(*) FROM bookings) = n0, 'AC7 nothing written on the past-close refusal';
  -- other existing codes pass through with row_index (past date)
  res := public_create_visit(v_slug, v_br, current_date - 1, '10:00', jsonb_build_array(jsonb_build_object('service_id', sA)), cust, NULL, NULL, gen_random_uuid());
  ASSERT res->>'error_code' = 'IN_THE_PAST' AND (res->>'row_index')::int = 0, 'AC7 existing code passes through: ' || res::text;
  res := public_create_visit(v_slug, v_br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sA, 'therapist_id', t5)), cust, NULL, NULL, gen_random_uuid());
  ASSERT res->>'error_code' = 'THERAPIST_NOT_ONLINE' AND (res->>'row_index')::int = 0, 'AC7 hidden staff by name refused: ' || res::text;

  ------------------------------------------------------------------ AC11 single path unchanged
  res := public_create_booking(v_slug, v_br, sT, d, '12:00', 'ZZ748 single', 'zz748s@example.com', '9800074850', 'Female', NULL, NULL, ARRAY[t1]);
  ASSERT (res->>'success')::boolean AND (res->'booking'->>'final_amount')::numeric = 1500, 'AC11 single tiered+named price 1500: ' || res::text;
  res := public_create_booking(v_slug, v_br, sT, d, '14:00', 'ZZ748 single', 'zz748s@example.com', '9800074850', 'Female', NULL, NULL, NULL);
  ASSERT (res->>'success')::boolean AND (res->'booking'->>'final_amount')::numeric = 1000, 'AC11 single tiered+Any price 1000: ' || res::text;
  res := public_create_booking(v_slug, v_br, sO, d, '16:00', 'ZZ748 single', 'zz748s@example.com', '9800074850', 'Female', NULL, NULL, NULL);
  ASSERT (res->>'success')::boolean AND (res->'booking'->>'final_amount')::numeric = 800, 'AC11 single offer price 800: ' || res::text;

  res := public_quote_visit(v_slug, v_br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sA), jsonb_build_object('service_id', sX)));
  ASSERT res->>'error_code' = 'COUPLE_NOT_ALONE' AND (res->>'row_index')::int = 1, 'AC7 couple service in a visit: ' || res::text;

  ------------------------------------------------------------------ AC6 extra: a key already used by a single booking (no visit_id) is a conflict
  k2 := gen_random_uuid();
  res := public_create_booking(v_slug, v_br, sA, d, '09:00', 'ZZ748 single k', 'zz748k@example.com', '9800074851', 'Female', NULL, NULL, ARRAY[t4], NULL, NULL, k2);
  ASSERT (res->>'success')::boolean, 'AC6 setup single booking with key: ' || res::text;
  res := public_create_visit(v_slug, v_br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sA)), cust, NULL, NULL, k2);
  ASSERT res->>'error_code' = 'IDEMPOTENCY_KEY_CONFLICT', 'AC6 key on a booking with no visit_id: ' || res::text;

  ------------------------------------------------------------------ minor: a fresh create leaves no audit "edit" rows from the visit_id update
  d := current_date + 70;
  res := public_create_visit(v_slug, v_br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sA), jsonb_build_object('service_id', sB)), cust, NULL, NULL, gen_random_uuid());
  ASSERT (res->>'success')::boolean, 'audit setup: ' || res::text;
  SELECT count(*) INTO v_cnt FROM audit_logs a WHERE a.record_id IN (SELECT id FROM bookings WHERE visit_id = (res->>'visit_id')::uuid);
  ASSERT v_cnt = 0 OR NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.record_id IN (SELECT id FROM bookings WHERE visit_id = (res->>'visit_id')::uuid)
                                   AND a.action_type NOT IN ('CREATE', 'INSERT', 'CREATED')),
         'audit rows after a fresh create: ' || (SELECT string_agg(a.action_type || ' ' || a.table_name || ' ' || left(coalesce(a.old_data::text,'') || ' -> ' || coalesce(a.new_data::text,''), 200), ' | ') FROM audit_logs a WHERE a.record_id IN (SELECT id FROM bookings WHERE visit_id = (res->>'visit_id')::uuid));

  ------------------------------------------------------------------ public_get_bookable_services: is_couple is the last column
  ASSERT (SELECT is_couple FROM public_get_bookable_services(v_slug) WHERE id = sX) IS TRUE, 'is_couple true for the couple service';
  ASSERT (SELECT is_couple FROM public_get_bookable_services(v_slug) WHERE id = sA) IS FALSE, 'is_couple false for a normal service';
  ASSERT (SELECT array_agg(a.attname ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid = 'public.public_get_bookable_services(text)'::regprocedure AND false) IS NULL, 'noop';
  ASSERT (SELECT (proallargtypes IS NOT NULL) FROM pg_proc WHERE oid = 'public.public_get_bookable_services(text)'::regprocedure), 'table function';
  ASSERT (SELECT array_to_string(proargnames, ',') FROM pg_proc WHERE oid = 'public.public_get_bookable_services(text)'::regprocedure)
         = 'p_org_slug,id,name,duration_minutes,price_npr,description,image_url,category_name,category_id,category_display_order,effective_price_npr,is_on_offer,original_price_npr,active_campaign_name,is_combo,price_type,min_price,max_price,is_couple',
         'old columns unchanged, is_couple appended last';

  ------------------------------------------------------------------ public_get_marketplace_studio still lists the same services, same order, same keys (PE BL1)
  ASSERT public_get_marketplace_studio(v_slug)->'services' = (SELECT jsonb_agg(to_jsonb(r)) FROM public_get_bookable_services(v_slug) r), 'studio services = bookable services, in order, same keys';
  ASSERT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public_get_marketplace_studio(v_slug)->'services') e WHERE e ? 'ordinality' OR e ? 'n'), 'studio services have no ordinality / n key';
  ASSERT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public_get_marketplace_studio(v_slug)->'services') e WHERE NOT e ? 'is_couple'), 'studio services carry is_couple';
  ASSERT (SELECT e->>'is_couple' FROM jsonb_array_elements(public_get_marketplace_studio(v_slug)->'services') e WHERE e->>'id' = sX::text) = 'true', 'studio: the couple service says true';

  ------------------------------------------------------------------ 2+ rows need a phone or an email (instead of a later CUSTOMER_MISMATCH)
  res := public_create_visit(v_slug, v_br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sA), jsonb_build_object('service_id', sB)),
                             jsonb_build_object('full_name', 'ZZ748 nocontact', 'gender', 'Female'), NULL, NULL, gen_random_uuid());
  ASSERT res->>'error_code' = 'NO_CONTACT_INFO' AND NOT (res->>'success')::boolean, 'NO_CONTACT_INFO for 2 rows and no phone/email: ' || res::text;

  ------------------------------------------------------------------ settings writer: max_online_services
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  EXECUTE 'set local role authenticated';
  BEGIN PERFORM update_org_profile_settings('max_online_services', '4'::jsonb); END;
  ASSERT (SELECT settings->>'max_online_services' FROM organizations WHERE id = v_org) = '4', 'settings writer saved 4';
  UPDATE organizations SET multi_service_bookings = true WHERE id = v_org;
  ASSERT (public_get_online_booking_settings(v_slug)->>'max_online_services')::int = 4, 'settings read returns 4';
  FOREACH sp IN ARRAY ARRAY['11', '1', '2.5', '"3"', 'null', 'true', '0'] LOOP
    ok := false;
    BEGIN PERFORM update_org_profile_settings('max_online_services', sp::jsonb);
    EXCEPTION WHEN OTHERS THEN ok := SQLERRM LIKE '%max_online_services must be a whole number from 2 to 10%'; END;
    ASSERT ok, 'settings writer must refuse ' || sp;
  END LOOP;
  ASSERT (SELECT settings->>'max_online_services' FROM organizations WHERE id = v_org) = '4', 'refused values changed nothing';
  -- a non-admin is refused
  SELECT u.id INTO v_other_staff FROM users u WHERE u.org_id = v_org AND u.role <> 'admin' LIMIT 1;
  IF v_other_staff IS NOT NULL THEN
    EXECUTE 'reset role';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other_staff, 'role', 'authenticated')::text, true);
    EXECUTE 'set local role authenticated';
    ok := false;
    BEGIN PERFORM update_org_profile_settings('max_online_services', '5'::jsonb);
    EXCEPTION WHEN OTHERS THEN ok := SQLERRM LIKE '%admin only%'; END;
    ASSERT ok, 'non-admin must be refused';
  ELSE RAISE NOTICE 'no non-admin user in the smoke org: non-admin check skipped'; END IF;
  EXECUTE 'reset role';

  ------------------------------------------------------------------ AC8 grants (checked from the privilege tables; a real anon call is made by znly-748-concurrent.sh)
  FOREACH sp IN ARRAY ARRAY['anon', 'authenticated', 'public'] LOOP
    ASSERT NOT has_function_privilege(sp, 'public.public_create_visit(text,uuid,date,time without time zone,jsonb,jsonb,text,text,uuid)', 'EXECUTE'), 'AC8 ' || sp || ' must not execute public_create_visit';
    ASSERT NOT has_function_privilege(sp, 'public._online_row_price(uuid,uuid)', 'EXECUTE'), 'AC8 ' || sp || ' must not execute _online_row_price';
    ASSERT NOT has_function_privilege(sp, 'public._online_any_slot_open(text,uuid,uuid,date,time without time zone,time without time zone,jsonb)', 'EXECUTE'), 'AC8 ' || sp || ' must not execute _online_any_slot_open';
    ASSERT NOT has_function_privilege(sp, 'public._online_visit_plan(text,uuid,date,time without time zone,jsonb,boolean)', 'EXECUTE'), 'AC8 ' || sp || ' must not execute _online_visit_plan';
    ASSERT NOT has_function_privilege(sp, 'public._online_any_eval(text,uuid,date,jsonb,integer[],boolean,jsonb)', 'EXECUTE'), 'AC8 ' || sp || ' must not execute _online_any_eval';
    ASSERT NOT has_function_privilege(sp, 'public._online_any_search(integer[],integer[],boolean[],integer[],integer[],integer[],integer)', 'EXECUTE'), 'AC8 ' || sp || ' must not execute _online_any_search';
    ASSERT NOT has_function_privilege(sp, 'public._online_busy_day(text,uuid,date)', 'EXECUTE'), 'AC8 ' || sp || ' must not execute _online_busy_day';
    ASSERT NOT has_function_privilege(sp, 'public._booking_is_unassigned(uuid,uuid)', 'EXECUTE'), 'AC8 ' || sp || ' must not execute _booking_is_unassigned';
  END LOOP;
  ASSERT has_function_privilege('service_role', 'public.public_create_visit(text,uuid,date,time without time zone,jsonb,jsonb,text,text,uuid)', 'EXECUTE'), 'AC8 service_role executes public_create_visit';
  FOREACH sp IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    ASSERT has_function_privilege(sp, 'public.public_quote_visit(text,uuid,date,time without time zone,jsonb)', 'EXECUTE'), 'AC8 ' || sp || ' executes the quote';
    ASSERT has_function_privilege(sp, 'public.public_get_online_booking_settings(text)', 'EXECUTE'), 'AC8 ' || sp || ' executes the settings read';
    ASSERT has_function_privilege(sp, 'public.public_get_open_any_times(text,uuid,date,jsonb,integer)', 'EXECUTE'), 'AC8 ' || sp || ' executes the Any day read';
    ASSERT has_function_privilege(sp, 'public.public_get_bookable_services(text)', 'EXECUTE'), 'AC8 ' || sp || ' executes public_get_bookable_services';
    ASSERT has_function_privilege(sp, 'public.public_check_therapist_bookings_range(text,uuid,date,date)', 'EXECUTE'), 'AC8 ' || sp || ' executes the therapist range read';
  END LOOP;
  -- quote + settings are STABLE (cannot write); the quote of a fresh slot left no rows behind
  ASSERT (SELECT bool_and(provolatile = 's') FROM pg_proc WHERE proname IN ('public_quote_visit', 'public_get_online_booking_settings', 'public_get_open_any_times')), 'AC8 quote/settings are STABLE';
END $$;

-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- ZNLY-757: the exact "Any" rule. One search (_online_any_eval) behind create, the day read public_get_open_any_times and _online_any_slot_open.
-- Same transaction as above (the smoke org is already enabled for marketplace + multi-service); rolled back at the end.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
CREATE FUNCTION pg_temp.nbr(p_org uuid, p_genders text[]) RETURNS uuid[] LANGUAGE plpgsql AS $f$
DECLARE v_br uuid; v_out uuid[]; i int; v_t uuid;
BEGIN
  INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), p_org, 'ZZ757 b', 365) RETURNING id INTO v_br;
  INSERT INTO rooms (branch_id, name, capacity) SELECT v_br, 'ZZ757 room ' || g, 1 FROM generate_series(1, 8) g;
  v_out := ARRAY[v_br];                                  -- [1] = the branch, [2..] = the people, in order
  FOR i IN 1..cardinality(p_genders) LOOP
    v_t := gen_random_uuid();
    INSERT INTO therapists (id, org_id, branch_id, name, gender, show_online) VALUES (v_t, p_org, v_br, 'ZZ757 t' || i, p_genders[i], true);
    v_out := v_out || v_t;
  END LOOP;
  RETURN v_out;
END $f$;
-- a booking of exact length (the insert sets the end from the service; the real end is written after, like the desk does for an extended booking)
CREATE FUNCTION pg_temp.bk(p_br uuid, p_svc uuid, p_t uuid, p_d date, p_s time, p_e time, p_pref text DEFAULT NULL, p_status text DEFAULT 'Confirmed') RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_id uuid;
BEGIN
  INSERT INTO bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount, gender_preference)
  VALUES (p_br, p_svc, p_t, 'ZZ757 bk', '9800075700', p_d, p_s, p_e, (p_d + p_s) AT TIME ZONE 'Asia/Kathmandu', (p_d + p_e) AT TIME ZONE 'Asia/Kathmandu', p_status::booking_status, 1000, 1000, p_pref)
  RETURNING id INTO v_id;
  UPDATE bookings SET end_time = p_e, end_datetime = (p_d + p_e) AT TIME ZONE 'Asia/Kathmandu' WHERE id = v_id;
END $f$;
CREATE FUNCTION pg_temp.try_create(p_slug text, p_br uuid, p_d date, p_t time, p_rows jsonb, p_gp text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE res jsonb;
BEGIN
  BEGIN
    res := public.public_create_visit(p_slug, p_br, p_d, p_t, p_rows, jsonb_build_object('full_name', 'ZZ757 guest', 'email', 'zz757@example.com', 'phone', '9800075701', 'gender', 'Female'),
                                      NULL, p_gp, gen_random_uuid());
    RAISE EXCEPTION 'undo' USING ERRCODE = 'P0902';      -- the visit is written, read back, and undone: the next probe sees the same day
  EXCEPTION WHEN SQLSTATE 'P0902' THEN NULL;
  END;
  RETURN res;
END $f$;
-- the open times of a day; a refused read (success false, or no times list) raises (CodeRabbit r2: it must not pass as an empty day)
CREATE FUNCTION pg_temp.times(p_slug text, p_br uuid, p_d date, p_rows jsonb, p_step int DEFAULT 30) RETURNS text[] LANGUAGE plpgsql AS $f$
DECLARE r jsonb := public.public_get_open_any_times(p_slug, p_br, p_d, p_rows, p_step);
BEGIN
  IF (r->>'success')::boolean IS NOT TRUE OR jsonb_typeof(r->'times') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'times(): the read was refused or has no times list: %', r;
  END IF;
  RETURN ARRAY(SELECT jsonb_array_elements_text(r->'times'));
END $f$;
DO $$
DECLARE
  v_org uuid; v_slug text; d date := current_date + 60; x uuid[]; br uuid;
  sA uuid := gen_random_uuid(); sB uuid := gen_random_uuid(); sC uuid := gen_random_uuid(); sX uuid := gen_random_uuid(); sY uuid := gen_random_uuid(); sK uuid := gen_random_uuid();
  res jsonb; rows1 jsonb; rows3 jsonb; v_t time; ok_create boolean; in_read boolean; n_yes int; n_no int; i int; tt text[]; k int;
BEGIN
  SELECT u.org_id INTO v_org FROM users u WHERE u.email = 'admin@smoke.test';
  SELECT slug INTO v_slug FROM organizations WHERE id = v_org;
  UPDATE organizations SET marketplace_booking_enabled = true, multi_service_bookings = true, is_active = true, enforce_staff_availability = false WHERE id = v_org;
  INSERT INTO services (id, org_id, name, duration_minutes, price_npr) VALUES
    (sA, v_org, 'ZZ757 A60', 60, 1000), (sB, v_org, 'ZZ757 B30', 30, 800), (sC, v_org, 'ZZ757 C45', 45, 600), (sX, v_org, 'ZZ757 X60', 60, 900), (sY, v_org, 'ZZ757 Y60', 60, 900);
  INSERT INTO services (id, org_id, name, duration_minutes, price_npr, is_couple) VALUES (sK, v_org, 'ZZ757 couple', 60, 3000, true);
  rows1 := jsonb_build_array(jsonb_build_object('service_id', sA));

  -------------------------------------------------------------- QE case A: 2 free, unassigned 10:00-10:30 and 10:30-11:00, new 60 at 10:00 -> ACCEPTED (p1 takes the new row, p2 takes both small ones)
  x := pg_temp.nbr(v_org, ARRAY['Female', 'Female']); br := x[1];
  PERFORM pg_temp.bk(br, sB, NULL, d, '10:00', '10:30'); PERFORM pg_temp.bk(br, sB, NULL, d, '10:30', '11:00');
  res := pg_temp.try_create(v_slug, br, d, '10:00', rows1);
  ASSERT (res->>'success')::boolean, '757 QE-A create accepted: ' || res::text;
  ASSERT '10:00' = ANY (pg_temp.times(v_slug, br, d, rows1)), '757 QE-A the day read offers 10:00';
  -- the old rule's way of wrongly refusing: 3 unassigned (10:00-10:30, 10:30-11:00, and a third 30 at 10:00) -> p2 takes the first and p1 ... new 60 needs a whole hour: refuse
  PERFORM pg_temp.bk(br, sB, NULL, d, '10:00', '10:30');
  res := pg_temp.try_create(v_slug, br, d, '10:00', rows1);
  ASSERT res->>'error_code' = 'ANY_CAPACITY_FULL' AND (res->>'row_index')::int = 0, '757 QE-A+ third small booking: refused: ' || res::text;

  -------------------------------------------------------------- QE case B: p1 busy 10:00-10:30, p2 busy 10:30-11:00 (named), new 60 at 10:00 -> REFUSED (nobody is free for the whole hour)
  x := pg_temp.nbr(v_org, ARRAY['Female', 'Female']); br := x[1];
  PERFORM pg_temp.bk(br, sB, x[2], d, '10:00', '10:30'); PERFORM pg_temp.bk(br, sB, x[3], d, '10:30', '11:00');
  res := pg_temp.try_create(v_slug, br, d, '10:00', rows1);
  ASSERT res->>'error_code' = 'ANY_CAPACITY_FULL', '757 QE-B refused: ' || res::text;
  ASSERT NOT ('10:00' = ANY (pg_temp.times(v_slug, br, d, rows1))), '757 QE-B the day read hides 10:00';
  ASSERT '11:00' = ANY (pg_temp.times(v_slug, br, d, rows1)), '757 QE-B control: 11:00 is open';

  -------------------------------------------------------------- PE wrong-accept: p1 free 10-11, p2 free only 10:00-10:30, p3 free only 10:30-11:00, U unassigned 10-11, new 60 at 10:00 -> REFUSED
  x := pg_temp.nbr(v_org, ARRAY['Female', 'Female', 'Female']); br := x[1];
  PERFORM pg_temp.bk(br, sB, x[3], d, '10:30', '11:00');    -- p2 busy in the second half
  PERFORM pg_temp.bk(br, sB, x[4], d, '10:00', '10:30');    -- p3 busy in the first half
  PERFORM pg_temp.bk(br, sA, NULL, d, '10:00', '11:00');     -- U
  res := pg_temp.try_create(v_slug, br, d, '10:00', rows1);
  ASSERT res->>'error_code' = 'ANY_CAPACITY_FULL', '757 PE wrong-accept (per-step counting would accept): ' || res::text;
  ASSERT NOT ('10:00' = ANY (pg_temp.times(v_slug, br, d, rows1))), '757 PE wrong-accept: the read hides 10:00';

  -------------------------------------------------------------- PE wrong-refuse: p1 only does X, p2 only Y, U (unassigned, Y) at 10:00 -> new X at 10:00 ACCEPTED; new Y at 10:00 REFUSED
  x := pg_temp.nbr(v_org, ARRAY['Female', 'Female']); br := x[1];
  INSERT INTO service_therapists (service_id, therapist_id) VALUES (sX, x[2]), (sY, x[3]);
  PERFORM pg_temp.bk(br, sY, NULL, d, '10:00', '11:00');
  res := pg_temp.try_create(v_slug, br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sX)));
  ASSERT (res->>'success')::boolean, '757 PE wrong-refuse: X accepted: ' || res::text;
  res := pg_temp.try_create(v_slug, br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sY)));
  ASSERT res->>'error_code' = 'ANY_CAPACITY_FULL', '757 PE wrong-refuse: Y refused (U needs the same person): ' || res::text;
  ASSERT '10:00' = ANY (pg_temp.times(v_slug, br, d, jsonb_build_array(jsonb_build_object('service_id', sX)))), '757 PE wrong-refuse: the read offers X at 10:00';
  ASSERT NOT ('10:00' = ANY (pg_temp.times(v_slug, br, d, jsonb_build_array(jsonb_build_object('service_id', sY))))), '757 PE wrong-refuse: the read hides Y at 10:00';

  -------------------------------------------------------------- exact minutes: a 10:15 desk booking and a 45-minute service (a 30-minute grid cannot see these)
  x := pg_temp.nbr(v_org, ARRAY['Female', 'Female']); br := x[1];
  PERFORM pg_temp.bk(br, sB, x[2], d, '10:00', '10:30');       -- p1 busy 10:00-10:30
  PERFORM pg_temp.bk(br, sC, NULL, d, '10:15', '11:00');       -- U 10:15-11:00 (45): p1 is busy at 10:15, so U needs p2
  res := pg_temp.try_create(v_slug, br, d, '10:30', jsonb_build_array(jsonb_build_object('service_id', sB)));
  ASSERT (res->>'success')::boolean, '757 exact minutes: 30 at 10:30 goes to p1: ' || res::text;
  res := pg_temp.try_create(v_slug, br, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sB)));
  ASSERT res->>'error_code' = 'ANY_CAPACITY_FULL', '757 exact minutes: 30 at 10:00 needs p2 and U needs p2: ' || res::text;

  -------------------------------------------------------------- couple: an unassigned couple booking is 2 people
  x := pg_temp.nbr(v_org, ARRAY['Female', 'Female', 'Female']); br := x[1];
  PERFORM pg_temp.bk(br, sK, NULL, d, '10:00', '11:00');                    -- couple: 2 units
  res := pg_temp.try_create(v_slug, br, d, '10:00', rows1);
  ASSERT (res->>'success')::boolean, '757 couple: 3 people, couple (2) + new (1) fits: ' || res::text;
  PERFORM pg_temp.bk(br, sA, NULL, d, '10:00', '11:00');                    -- one more plain unassigned: 4 units, 3 people
  res := pg_temp.try_create(v_slug, br, d, '10:00', rows1);
  ASSERT res->>'error_code' = 'ANY_CAPACITY_FULL', '757 couple counted once would accept this: ' || res::text;

  -------------------------------------------------------------- gender: one man (p3). U is an unassigned booking that asked for a man.
  x := pg_temp.nbr(v_org, ARRAY['Female', 'Female', 'Male']); br := x[1];
  PERFORM pg_temp.bk(br, sA, NULL, d, '10:00', '11:00', 'male');
  res := pg_temp.try_create(v_slug, br, d, '10:00', rows1, 'male');
  ASSERT res->>'error_code' = 'ANY_CAPACITY_FULL', '757 gender: the only man is taken by U: ' || res::text;
  res := pg_temp.try_create(v_slug, br, d, '10:00', rows1, 'female');
  ASSERT (res->>'success')::boolean, '757 gender: a woman is free: ' || res::text;
  res := pg_temp.try_create(v_slug, br, d, '10:00', rows1, 'no-preference');
  ASSERT (res->>'success')::boolean, '757 gender: no preference is free: ' || res::text;
  ASSERT NOT ('10:00' = ANY (pg_temp.times(v_slug, br, d, jsonb_build_array(jsonb_build_object('service_id', sA, 'gender_preference', 'male'))))), '757 gender: the read hides the man''s hour';
  ASSERT '10:00' = ANY (pg_temp.times(v_slug, br, d, jsonb_build_array(jsonb_build_object('service_id', sA, 'gender_preference', 'female')))), '757 gender: the read offers the women''s hour';
  -- two women asked for, one free woman and U asked for a woman too
  x := pg_temp.nbr(v_org, ARRAY['Female', 'Male', 'Male']); br := x[1];
  PERFORM pg_temp.bk(br, sA, NULL, d, '10:00', '11:00', 'female');
  res := pg_temp.try_create(v_slug, br, d, '10:00', rows1, 'female');
  ASSERT res->>'error_code' = 'ANY_CAPACITY_FULL', '757 gender: one woman, two requests for a woman: ' || res::text;

  -------------------------------------------------------------- the cap: 11 people, 11 overlapping unassigned bookings + the new row = 12 units for 11 people. Nobody can serve all; the search gives up -> ANY_CHECK_LIMIT
  x := pg_temp.nbr(v_org, ARRAY['Female','Female','Female','Female','Female','Female','Female','Female','Female','Female','Female']); br := x[1];
  FOR i IN 1..11 LOOP PERFORM pg_temp.bk(br, sA, NULL, d, '10:00', '11:00'); END LOOP;
  res := pg_temp.try_create(v_slug, br, d, '10:00', rows1);
  ASSERT res->>'error_code' = 'ANY_CHECK_LIMIT' AND (res->>'row_index')::int = 0, '757 cap: ' || res::text;
  ASSERT NOT ('10:00' = ANY (pg_temp.times(v_slug, br, d, rows1))), '757 cap: the read leaves that time out';
  ASSERT public._online_any_search(ARRAY[600,600], ARRAY[660,660], ARRAY[true,true], ARRAY[0,1], ARRAY[1,1], ARRAY[1,2], 1) = -1, '757 cap: tiny cap returns -1';

  -------------------------------------------------------------- an unassigned booking nobody can do is left out (a desk problem), the new row is still judged on its own
  x := pg_temp.nbr(v_org, ARRAY['Female', 'Female']); br := x[1];
  INSERT INTO service_therapists (service_id, therapist_id) VALUES (sX, x[2]);          -- only p1 does X; hide p1 from Y? Y is unrestricted here
  UPDATE therapists SET show_online = false WHERE id IN (x[2], x[3]);
  INSERT INTO therapists (id, org_id, branch_id, name, gender, show_online) VALUES (gen_random_uuid(), v_org, br, 'ZZ757 shown', 'Female', true);
  PERFORM pg_temp.bk(br, sX, NULL, d, '10:00', '11:00');                                 -- X is allow-listed to hidden p1: nobody online can do it
  res := pg_temp.try_create(v_slug, br, d, '10:00', rows1);
  ASSERT (res->>'success')::boolean, '757 impossible desk row does not block the online row: ' || res::text;

  -------------------------------------------------------------- INVALID_DATE and the open read's shape
  res := public.public_get_open_any_times(v_slug, br, 'infinity'::date, rows1);
  ASSERT res->>'error_code' = 'INVALID_DATE' AND NOT (res->>'success')::boolean, '757 read: infinity -> INVALID_DATE: ' || res::text;
  res := public.public_create_visit(v_slug, br, 'infinity'::date, '10:00', rows1, '{"full_name":"x","phone":"9800075702"}', NULL, NULL, gen_random_uuid());
  ASSERT res->>'error_code' = 'INVALID_DATE', '757 create: infinity -> INVALID_DATE: ' || res::text;
  res := public.public_get_open_any_times(v_slug, br, d, '[]'::jsonb);
  ASSERT res->>'error_code' = 'NO_SERVICES', '757 read: no rows: ' || res::text;
  res := public.public_get_open_any_times('no-such-org', br, d, rows1);
  ASSERT res->>'error_code' = 'ORG_NOT_ENABLED', '757 read: unknown org: ' || res::text;
  res := public.public_get_open_any_times(v_slug, br, d, jsonb_build_array(jsonb_build_object('service_id', sK)));
  ASSERT res->>'error_code' = 'COUPLE_NOT_ALONE', '757 read: couple service refused: ' || res::text;
  res := public.public_get_open_any_times(v_slug, br, d, rows1, 20);
  ASSERT res->>'error_code' = 'INVALID_STEP', '757 read: step 20 refused: ' || res::text;
  res := public.public_get_open_any_times(v_slug, br, d, rows1, NULL);
  ASSERT res->>'error_code' = 'INVALID_STEP', '757 read: null step refused: ' || res::text;
  -- yesterday and a closed weekday return no times, not an error
  ASSERT pg_temp.times(v_slug, br, current_date - 1, rows1) = '{}', '757 read: a past day has no times';
  -- anon can call the read (a definer function), nothing else
  EXECUTE 'set local role anon';
  res := public.public_get_open_any_times(v_slug, br, d, rows1);
  EXECUTE 'reset role';
  ASSERT (res->>'success')::boolean AND jsonb_array_length(res->'times') > 0, '757 anon read works: ' || res::text;

  -------------------------------------------------------------- screen == create at EVERY grid time, for a 1-row and a 3-row visit, on a busy day with every kind of row
  x := pg_temp.nbr(v_org, ARRAY['Female', 'Female', 'Male', 'Female']); br := x[1];
  PERFORM pg_temp.bk(br, sA, x[2], d, '10:00', '12:00');            -- p1 named 10-12
  PERFORM pg_temp.bk(br, sA, x[3], d, '11:00', '13:00');            -- p2 named 11-13
  PERFORM pg_temp.bk(br, sB, x[3], d, '15:00', '16:00');            -- p2 named 15-16
  PERFORM pg_temp.bk(br, sC, x[4], d, '13:30', '14:15');            -- p3 (the man) named 13:30-14:15
  PERFORM pg_temp.bk(br, sA, NULL, d, '10:00', '11:00');            -- U1
  PERFORM pg_temp.bk(br, sC, NULL, d, '12:00', '12:45');            -- U2 (45)
  PERFORM pg_temp.bk(br, sB, NULL, d, '14:00', '14:30', 'male');    -- U3 asked for a man
  PERFORM pg_temp.bk(br, sA, NULL, d, '10:15', '11:15');            -- U4 desk-made at :15
  PERFORM pg_temp.bk(br, sK, NULL, d, '17:00', '18:00');            -- couple
  PERFORM pg_temp.bk(br, sA, NULL, d, '17:30', '18:30');
  rows3 := jsonb_build_array(jsonb_build_object('service_id', sA), jsonb_build_object('service_id', sB), jsonb_build_object('service_id', sC));
  FOR k IN 1..4 LOOP   -- 1,2 = step 30 (1 and 3 rows); 3,4 = step 15
    n_yes := 0; n_no := 0;
    tt := pg_temp.times(v_slug, br, d, CASE k % 2 WHEN 1 THEN rows1 ELSE rows3 END, CASE WHEN k <= 2 THEN 30 ELSE 15 END);
    FOR v_t IN SELECT g::time FROM generate_series(timestamp '2000-01-01 09:00', timestamp '2000-01-01 21:00', CASE WHEN k <= 2 THEN interval '30 minutes' ELSE interval '15 minutes' END) g(g) LOOP
      res := pg_temp.try_create(v_slug, br, d, v_t, CASE k % 2 WHEN 1 THEN rows1 ELSE rows3 END);
      ok_create := COALESCE((res->>'success')::boolean, false);
      in_read := to_char(v_t, 'HH24:MI') = ANY (tt);
      ASSERT ok_create = in_read, format('757 AC1 %s-row visit, step %s, at %s: create=%s read=%s (%s)', CASE k % 2 WHEN 1 THEN 1 ELSE 3 END, CASE WHEN k <= 2 THEN 30 ELSE 15 END, v_t, ok_create, in_read, res::text);
      IF ok_create THEN n_yes := n_yes + 1; ELSE n_no := n_no + 1; END IF;
    END LOOP;
    ASSERT n_yes > 0 AND n_no > 0, format('757 AC1 fixture must have both open and closed times: yes=%s no=%s', n_yes, n_no);
  END LOOP;
END $$;
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- CodeRabbit findings on PR #632 (ZNLY-748). Each check prints "F<n> PASS|FAIL: ..." and the block fails at the end if any FAILED, so one run shows every result.
-- F1 is a client bug (DateTimeSelection sent only the first service): its test is src/utils/openAnyRows.test.js; the server check here shows why the full list matters.
-- F6 (desk insert racing a visit) needs two sessions: supabase/tests/znly-748-concurrent.sh.
-- Fixtures: staggered, extended, in-progress, paid and junction bookings; a visit mixing a named person with Any. enforce_staff_availability ON and OFF.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
CREATE TEMP TABLE zz_f (n serial, label text, ok boolean);
CREATE FUNCTION pg_temp.chk(p_ok boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO zz_f (label, ok) VALUES (p_label, COALESCE(p_ok, false));
  RAISE NOTICE '% %: %', split_part(p_label, ' ', 1), CASE WHEN COALESCE(p_ok, false) THEN 'PASS' ELSE 'FAIL' END, p_label;
END $f$;
-- one shown person at a branch, ordered by p_ord (public_get_bookable_therapists lists by display_order)
CREATE FUNCTION pg_temp.person(p_org uuid, p_br uuid, p_name text, p_ord int DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE v uuid := gen_random_uuid();
BEGIN
  INSERT INTO therapists (id, org_id, branch_id, name, gender, show_online, display_order) VALUES (v, p_org, p_br, p_name, 'Female', true, COALESCE(p_ord, 0));
  RETURN v;
END $f$;
-- a temporary transfer of p_t from its home into p_to, open [p_from_d p_from_t, p_to_d 00:00)
CREATE FUNCTION pg_temp.lend(p_org uuid, p_t uuid, p_home uuid, p_to uuid, p_from_d date, p_from_t time, p_until date) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO staff_transfers (therapist_id, org_id, from_branch_id, to_branch_id, effective_date, start_time, revert_at, is_permanent)
  VALUES (p_t, p_org, p_home, p_to, p_from_d, p_from_t, (p_until + time '00:00') AT TIME ZONE 'Asia/Kathmandu', false);
  UPDATE therapists SET branch_id = p_home WHERE id = p_t;   -- the live branch stays home (as before a transfer is applied)
END $f$;
-- a booking of exact length and status (in-progress / paid / extended need the end written after the insert, like the desk does)
CREATE FUNCTION pg_temp.bk2(p_br uuid, p_svc uuid, p_t uuid, p_d date, p_s time, p_e time, p_kind text DEFAULT 'plain') RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE v_id uuid; v_e time := CASE WHEN p_kind = 'extended' THEN p_e - interval '15 minutes' ELSE p_e END;
BEGIN
  INSERT INTO bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount, payment_status)
  VALUES (p_br, p_svc, p_t, 'ZZF bk ' || p_kind, '9800074900', p_d, p_s, v_e, (p_d + p_s) AT TIME ZONE 'Asia/Kathmandu', (p_d + v_e) AT TIME ZONE 'Asia/Kathmandu',
          CASE p_kind WHEN 'in-progress' THEN 'In-Progress' WHEN 'paid' THEN 'Completed' ELSE 'Confirmed' END::booking_status, 1000, 1000,
          CASE p_kind WHEN 'paid' THEN 'paid' ELSE 'unpaid' END)
  RETURNING id INTO v_id;
  PERFORM set_config('zz.bk2_insert_end', (SELECT end_time::text FROM bookings WHERE id = v_id), true);
  IF p_kind = 'extended' THEN UPDATE bookings SET end_time = p_e, end_datetime = (p_d + p_e) AT TIME ZONE 'Asia/Kathmandu' WHERE id = v_id; END IF;   -- the end moves later after the insert
  RETURN v_id;
END $f$;
DO $$
DECLARE
  v_org uuid; v_slug text; d date := current_date + 90; brA uuid; brB uuid; enf boolean; kind text; res jsonb; tt text[]; v_id uuid; k uuid; vid uuid; n0 int; n1 int;
  pL uuid; pV uuid; pX uuid; pY uuid; pZ uuid; pA uuid; pB uuid; s uuid[] := '{}'; i int;
  s30a uuid := gen_random_uuid(); s30b uuid := gen_random_uuid(); s60 uuid := gen_random_uuid();
  sU uuid := gen_random_uuid(); sOnlyB uuid := gen_random_uuid(); sOnlyA uuid := gen_random_uuid();
  sXY uuid := gen_random_uuid(); sBlk uuid := gen_random_uuid(); sZ uuid := gen_random_uuid(); sX uuid := gen_random_uuid();
  cust jsonb := jsonb_build_object('full_name', 'ZZF guest', 'email', 'zzf@example.com', 'phone', '9800074901', 'gender', 'Female');
BEGIN
  SELECT u.org_id INTO v_org FROM users u WHERE u.email = 'admin@smoke.test';
  SELECT slug INTO v_slug FROM organizations WHERE id = v_org;
  UPDATE organizations SET marketplace_booking_enabled = true, multi_service_bookings = true, is_active = true,
         settings = jsonb_set(settings, '{max_online_services}', '5') WHERE id = v_org;
  INSERT INTO services (id, org_id, name, duration_minutes, price_npr) VALUES
    (s30a, v_org, 'ZZF a30', 30, 500), (s30b, v_org, 'ZZF b30', 30, 500), (s60, v_org, 'ZZF s60', 60, 1000),
    (sU, v_org, 'ZZF U60', 60, 1000), (sOnlyB, v_org, 'ZZF onlyB30', 30, 500), (sOnlyA, v_org, 'ZZF onlyA30', 30, 500),
    (sXY, v_org, 'ZZF XY60', 60, 1000), (sBlk, v_org, 'ZZF blk30', 30, 500), (sZ, v_org, 'ZZF Z30', 30, 500), (sX, v_org, 'ZZF X30', 30, 500);
  ALTER TABLE bookings DISABLE TRIGGER trg_bookings_no_future_status;   -- in-progress / completed on a future date (rolled back)

  ------------------------------------------------------------------ F1 (server side): a 2-service visit needs the whole hour; only the first 30 minutes is not the same question
  INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZF b1', 365) RETURNING id INTO brB;
  INSERT INTO rooms (branch_id, name, capacity) SELECT brB, 'ZZF room ' || g, 1 FROM generate_series(1, 4) g;
  pA := pg_temp.person(v_org, brB, 'ZZF p1');
  PERFORM pg_temp.bk2(brB, s30a, NULL, d, '10:30', '11:00');                         -- unassigned 10:30: needs the only person
  tt := pg_temp.times(v_slug, brB, d, jsonb_build_array(jsonb_build_object('service_id', s30a)));
  PERFORM pg_temp.chk('10:00' = ANY (tt), 'F1 server: the first service alone fits at 10:00');
  tt := pg_temp.times(v_slug, brB, d, jsonb_build_array(jsonb_build_object('service_id', s30a), jsonb_build_object('service_id', s30b)));
  PERFORM pg_temp.chk(NOT ('10:00' = ANY (tt)), 'F1 server: both services at 10:00 do not fit (the client must send every service)');

  FOREACH enf IN ARRAY ARRAY[false, true] LOOP
    UPDATE organizations SET enforce_staff_availability = enf WHERE id = v_org;
    d := current_date + 90 + CASE WHEN enf THEN 20 ELSE 0 END;

    ---------------------------------------------------------------- F2: a lent person's booking at their HOME branch makes them busy at the branch they are lent to
    INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZF home', 365) RETURNING id INTO brA;
    INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZF lent', 365) RETURNING id INTO brB;
    INSERT INTO rooms (branch_id, name, capacity) SELECT x.b, 'ZZF room ' || g, 1 FROM generate_series(1, 4) g, (VALUES (brA), (brB)) x(b);
    pL := pg_temp.person(v_org, brA, 'ZZF lent L');
    PERFORM pg_temp.lend(v_org, pL, brA, brB, d - 1, '00:00', d + 2);                 -- at B all day d; B has nobody else
    res := pg_temp.try_create(v_slug, brB, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', s60)));
    PERFORM pg_temp.chk((res->>'success')::boolean, format('F2[enforce=%s] control: L is free, Any at B 10:00 accepted %s', enf, res));
    FOREACH kind IN ARRAY ARRAY['plain', 'staggered', 'extended', 'in-progress', 'paid', 'junction'] LOOP
      UPDATE organizations SET enforce_staff_availability = false WHERE id = v_org;   -- the home booking was made before L was lent (the guard would refuse it now)
      v_id := pg_temp.bk2(brA, s60, CASE WHEN kind = 'junction' THEN NULL ELSE pL END, d,
                          CASE kind WHEN 'staggered' THEN '10:15' WHEN 'extended' THEN '09:00' ELSE '09:30' END::time, CASE kind WHEN 'staggered' THEN '11:15' ELSE '10:30' END::time, kind);
      -- extended: a 60-minute service from 09:00 ends 10:00 by itself; only the extension to 10:30 can block the 10:00 visit
      IF kind = 'extended' THEN
        PERFORM pg_temp.chk(current_setting('zz.bk2_insert_end') = '10:00:00' AND (SELECT end_time FROM bookings WHERE id = v_id) = '10:30',
          format('F2[enforce=%s] extended fixture: insert end %s, stored end %s (want 10:00 then 10:30)', enf, current_setting('zz.bk2_insert_end'), (SELECT end_time FROM bookings WHERE id = v_id)));
      END IF;
      IF kind = 'junction' THEN INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time) VALUES (v_id, pL, '09:30', '10:30'); END IF;
      UPDATE organizations SET enforce_staff_availability = enf WHERE id = v_org;
      res := pg_temp.try_create(v_slug, brB, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', s60)));
      tt := pg_temp.times(v_slug, brB, d, jsonb_build_array(jsonb_build_object('service_id', s60)));
      PERFORM pg_temp.chk(res->>'error_code' = 'ANY_CAPACITY_FULL' AND NOT ('10:00' = ANY (tt)) AND '11:30' = ANY (tt),
        format('F2[enforce=%s] %s booking of L at home: Any at B 10:00 refused by create and read (11:30 still open): create=%s read=%s', enf, kind, res->>'error_code', tt));
      PERFORM set_config('zenly.change_reason', 'ZZF test', true);
      DELETE FROM booking_therapists WHERE booking_id = v_id; DELETE FROM bookings WHERE id = v_id;
    END LOOP;

    ---------------------------------------------------------------- F3: a person lent on OTHER days, or later in the day, is not free outside the transfer window
    INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZF home3', 365) RETURNING id INTO brA;
    INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZF lent3', 365) RETURNING id INTO brB;
    INSERT INTO rooms (branch_id, name, capacity) SELECT brB, 'ZZF room ' || g, 1 FROM generate_series(1, 4) g;
    pV := pg_temp.person(v_org, brA, 'ZZF visitor V');
    PERFORM pg_temp.lend(v_org, pV, brA, brB, d + 7, '12:00', d + 9);                -- at B from d+7 12:00 until d+9 00:00
    res := pg_temp.try_create(v_slug, brB, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', s60)));
    tt := pg_temp.times(v_slug, brB, d, jsonb_build_array(jsonb_build_object('service_id', s60)));
    PERFORM pg_temp.chk(res->>'error_code' = 'ANY_CAPACITY_FULL' AND cardinality(tt) = 0,
      format('F3[enforce=%s] a week before the window: nobody at B, create and read refuse: create=%s read=%s', enf, res, tt));
    res := pg_temp.try_create(v_slug, brB, d + 7, '10:00', jsonb_build_array(jsonb_build_object('service_id', s60)));
    tt := pg_temp.times(v_slug, brB, d + 7, jsonb_build_array(jsonb_build_object('service_id', s60)));
    PERFORM pg_temp.chk(res->>'error_code' = 'ANY_CAPACITY_FULL' AND NOT ('10:00' = ANY (tt)) AND NOT ('11:30' = ANY (tt)) AND '12:00' = ANY (tt),
      format('F3[enforce=%s] window opens 12:00: 10:00 and 11:30 (ends 12:30) refused, 12:00 open: create=%s read=%s', enf, res->>'error_code', tt));
    res := pg_temp.try_create(v_slug, brB, d + 8, '10:00', jsonb_build_array(jsonb_build_object('service_id', s60)));
    PERFORM pg_temp.chk((res->>'success')::boolean, format('F3[enforce=%s] control: inside the window (d+8 10:00) accepted: %s', enf, res));

    ---------------------------------------------------------------- F5: a named row reserves its person in the Any search (mixed visit)
    INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZF mixed', 365) RETURNING id INTO brB;
    INSERT INTO rooms (branch_id, name, capacity) SELECT brB, 'ZZF room ' || g, 1 FROM generate_series(1, 6) g;
    pA := pg_temp.person(v_org, brB, 'ZZF A'); pB := pg_temp.person(v_org, brB, 'ZZF B');
    INSERT INTO service_therapists (service_id, therapist_id) VALUES (sOnlyB, pB), (sOnlyA, pA);   -- sU: both (no list)
    FOREACH kind IN ARRAY ARRAY['plain', 'staggered', 'extended', 'in-progress', 'paid'] LOOP
      -- U, unassigned, overlaps both rows of the visit (10:00-10:30 named A, 10:30-11:00 Any = only B)
      v_id := pg_temp.bk2(brB, sU, NULL, d, CASE kind WHEN 'staggered' THEN '10:15' ELSE '10:00' END::time, CASE kind WHEN 'staggered' THEN '10:45' ELSE '11:00' END::time, kind);
      res := pg_temp.try_create(v_slug, brB, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sOnlyA, 'therapist_id', pA), jsonb_build_object('service_id', sOnlyB)));
      tt := pg_temp.times(v_slug, brB, d, jsonb_build_array(jsonb_build_object('service_id', sOnlyA, 'therapist_id', pA), jsonb_build_object('service_id', sOnlyB)));
      PERFORM pg_temp.chk(res->>'error_code' = 'ANY_CAPACITY_FULL' AND NOT ('10:00' = ANY (tt)),
        format('F5[enforce=%s] %s U + visit (A named, Any=B): U would have nobody; create and read refuse: create=%s read has 10:00=%s', enf, kind, res, '10:00' = ANY (tt)));
      res := pg_temp.try_create(v_slug, brB, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sOnlyA, 'therapist_id', pA)));
      PERFORM pg_temp.chk((res->>'success')::boolean, format('F5[enforce=%s] %s control: named A alone is fine (U takes B): %s', enf, kind, res));
      res := pg_temp.try_create(v_slug, brB, d, '11:00', jsonb_build_array(jsonb_build_object('service_id', sOnlyA, 'therapist_id', pA), jsonb_build_object('service_id', sOnlyB)));
      PERFORM pg_temp.chk((res->>'success')::boolean, format('F5[enforce=%s] %s control: the same mixed visit at 11:00 is fine: %s', enf, kind, res));
      PERFORM set_config('zenly.change_reason', 'ZZF test', true);
      DELETE FROM bookings WHERE id = v_id;
    END LOOP;
  END LOOP;
  UPDATE organizations SET enforce_staff_availability = false WHERE id = v_org;
  d := current_date + 130;

  ------------------------------------------------------------------ F4: create must give the same verdict as the read (the full visit), not stop on a prefix that hit the cap
  -- X,Y,Z + s1..s7. U = unassigned 10:00-11:00 (X or Y, X listed first). 8 unassigned 10:00-10:30 (X or s1..s7). Visit: row 0 = Z only (10:00), row 1 = X only (10:30).
  -- Row 0 alone: U takes X, then 8 units for s1..s7 -> exhaustive search over the cap. Whole visit: row 1 takes X, U takes Y, the 8 fit at once.
  INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZF cap', 365) RETURNING id INTO brB;
  INSERT INTO rooms (branch_id, name, capacity) SELECT brB, 'ZZF room ' || g, 1 FROM generate_series(1, 14) g;
  pX := pg_temp.person(v_org, brB, 'ZZF X', 1); pY := pg_temp.person(v_org, brB, 'ZZF Y', 2); pZ := pg_temp.person(v_org, brB, 'ZZF Z', 3);
  FOR i IN 1..7 LOOP s := s || pg_temp.person(v_org, brB, 'ZZF s' || i, 10 + i); END LOOP;
  INSERT INTO service_therapists (service_id, therapist_id) VALUES (sXY, pX), (sXY, pY), (sZ, pZ), (sX, pX), (sBlk, pX);
  INSERT INTO service_therapists (service_id, therapist_id) SELECT sBlk, x FROM unnest(s) x;
  PERFORM pg_temp.bk2(brB, sXY, NULL, d, '10:00', '11:00');
  FOR i IN 1..8 LOOP PERFORM pg_temp.bk2(brB, sBlk, NULL, d, '10:00', '10:30'); END LOOP;
  tt := pg_temp.times(v_slug, brB, d, jsonb_build_array(jsonb_build_object('service_id', sZ), jsonb_build_object('service_id', sX)));
  res := pg_temp.try_create(v_slug, brB, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', sZ), jsonb_build_object('service_id', sX)));
  PERFORM pg_temp.chk(('10:00' = ANY (tt)) = COALESCE((res->>'success')::boolean, false) AND '10:00' = ANY (tt),
    format('F4 read and create agree on 10:00 (read lists it, create accepts): read has 10:00=%s create=%s', '10:00' = ANY (tt), res));

  ------------------------------------------------------------------ F7: deleting the visit's first booking keeps its request key (a retry does not book again)
  INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZF key', 365) RETURNING id INTO brB;
  INSERT INTO rooms (branch_id, name, capacity) SELECT brB, 'ZZF room ' || g, 1 FROM generate_series(1, 4) g;
  PERFORM pg_temp.person(v_org, brB, 'ZZF k1'); PERFORM pg_temp.person(v_org, brB, 'ZZF k2');
  k := gen_random_uuid();
  res := public_create_visit(v_slug, brB, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', s30a), jsonb_build_object('service_id', s30b)), cust, NULL, NULL, k);
  vid := (res->>'visit_id')::uuid;
  PERFORM pg_temp.chk((res->>'success')::boolean, 'F7 setup: visit created ' || res::text);
  PERFORM set_config('zenly.change_reason', 'ZZF test', true);
  DELETE FROM bookings WHERE visit_id = vid AND client_request_id = k;               -- the admin deletes row 0 (the one that held the key)
  SELECT count(*) INTO n0 FROM bookings WHERE branch_id = brB;
  res := public_create_visit(v_slug, brB, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', s30a), jsonb_build_object('service_id', s30b)), cust, NULL, NULL, k);
  SELECT count(*) INTO n1 FROM bookings WHERE branch_id = brB;
  PERFORM pg_temp.chk(n1 = n0 AND (res->>'visit_id')::uuid IS NOT DISTINCT FROM vid AND jsonb_array_length(res->'rows') = 1,
    format('F7 retry with the same key books nothing and replays the visit (rows %s -> %s): %s', n0, n1, res));
  -- the other row deleted too: the key still books nothing
  DELETE FROM bookings WHERE visit_id = vid;
  res := public_create_visit(v_slug, brB, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', s30a), jsonb_build_object('service_id', s30b)), cust, NULL, NULL, k);
  PERFORM pg_temp.chk(res->>'error_code' = 'IDEMPOTENCY_KEY_CONFLICT' AND NOT EXISTS (SELECT 1 FROM bookings WHERE branch_id = brB),
    'F7 every row deleted: the key is refused, nothing booked: ' || res::text);

  ALTER TABLE bookings ENABLE TRIGGER trg_bookings_no_future_status;
  IF EXISTS (SELECT 1 FROM zz_f WHERE NOT ok) THEN
    RAISE EXCEPTION 'CodeRabbit findings: % FAILED: %', (SELECT count(*) FROM zz_f WHERE NOT ok), (SELECT string_agg(label, E'\n' ORDER BY n) FROM zz_f WHERE NOT ok);
  END IF;
END $$;
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- CodeRabbit round 2 on PR #632 (R2-A .. R2-E). Same chk table; this block fails at the end if any R2 check FAILED.
-- R2-B / R2-C need a commit landing in the middle of public_create_visit. One session cannot do that, so the test hooks pg_temp.inject() into
-- _online_busy_day (runs after the key lookup, before row 0 is written) and _online_visit_result: the hook does what the other session's commit would.
-- READ COMMITTED: later statements in this transaction see the hook's rows, exactly like a commit from another session. Rolled back.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
CREATE FUNCTION pg_temp.inject(p_visit uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_mode text := current_setting('zz.inject', true); v jsonb;
BEGIN
  IF COALESCE(v_mode, '') = '' THEN RETURN; END IF;
  PERFORM set_config('zz.inject', '', true);                                 -- once
  IF v_mode IN ('standalone', 'visit') THEN                                  -- a booking with the visit's key commits on another day
    v := public.public_create_booking(current_setting('zz.slug'), current_setting('zz.br')::uuid, current_setting('zz.svc')::uuid, current_setting('zz.d')::date + 1, '09:00',
                                      'ZZR2 other', 'zzr2o@example.com', '9800074990', 'Female', NULL, NULL, NULL, NULL, NULL, current_setting('zz.key')::uuid);
    IF NOT (v->>'success')::boolean THEN RAISE EXCEPTION 'inject: setup booking refused %', v; END IF;
    IF v_mode = 'visit' THEN UPDATE public.bookings SET visit_id = gen_random_uuid() WHERE id = (v->'booking'->>'id')::uuid; END IF;
  ELSIF v_mode = 'delete' AND p_visit IS NOT NULL THEN                       -- an admin deletes the visit's last rows
    PERFORM set_config('zenly.change_reason', 'ZZR2 test', true);
    DELETE FROM public.bookings WHERE visit_id = p_visit;
  END IF;
END $f$;
DO $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef('public._online_busy_day(text,uuid,date)'::regprocedure) INTO d;
  ASSERT position(E'BEGIN\n  RETURN COALESCE((' IN d) > 0, 'R2 hook: _online_busy_day body changed, update the test hook';
  EXECUTE replace(d, E'BEGIN\n  RETURN COALESCE((', E'BEGIN\n  PERFORM pg_temp.inject();\n  RETURN COALESCE((');
  SELECT pg_get_functiondef('public._online_visit_result(uuid)'::regprocedure) INTO d;
  ASSERT position(E'BEGIN\n  RETURN (' IN d) > 0, 'R2 hook: _online_visit_result body changed, update the test hook';
  EXECUTE replace(d, E'BEGIN\n  RETURN (', E'BEGIN\n  PERFORM pg_temp.inject(p_visit_id);\n  RETURN (');
  ALTER FUNCTION public._online_visit_result(uuid) VOLATILE;                -- so its read sees the hook's delete (a new snapshot, like a concurrent commit)
END $$;
DO $$
DECLARE
  v_org uuid; v_uid uuid; v_slug text; d date := current_date + 200; brA uuid; brB uuid; pL uuid; enf boolean; res jsonb; tt text[]; k uuid; vid uuid; ok boolean; st text; n int;
  s60 uuid := gen_random_uuid(); s30 uuid := gen_random_uuid();
  cust jsonb := jsonb_build_object('full_name', 'ZZR2 guest', 'email', 'zzr2@example.com', 'phone', '9800074991', 'gender', 'Female');
BEGIN
  SELECT u.id, u.org_id INTO v_uid, v_org FROM users u WHERE u.email = 'admin@smoke.test';
  SELECT slug INTO v_slug FROM organizations WHERE id = v_org;
  UPDATE organizations SET marketplace_booking_enabled = true, multi_service_bookings = true, is_active = true,
         settings = jsonb_set(settings, '{max_online_services}', '5') WHERE id = v_org;
  INSERT INTO services (id, org_id, name, duration_minutes, price_npr) VALUES (s60, v_org, 'ZZR2 s60', 60, 1000), (s30, v_org, 'ZZR2 s30', 30, 500);

  ------------------------------------------------------------------ R2-A: a person lent OUT of their home branch is not free at home during the lend
  FOREACH enf IN ARRAY ARRAY[false, true] LOOP
    UPDATE organizations SET enforce_staff_availability = enf WHERE id = v_org;
    d := current_date + 200 + CASE WHEN enf THEN 10 ELSE 0 END;
    INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZR2 home', 365) RETURNING id INTO brA;
    INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZR2 away', 365) RETURNING id INTO brB;
    INSERT INTO rooms (branch_id, name, capacity) SELECT x.b, 'ZZR2 room ' || g, 1 FROM generate_series(1, 4) g, (VALUES (brA), (brB)) x(b);
    pL := pg_temp.person(v_org, brA, 'ZZR2 L');                              -- home A's only person
    INSERT INTO staff_transfers (therapist_id, org_id, from_branch_id, to_branch_id, effective_date, start_time, revert_at, is_permanent)
    VALUES (pL, v_org, brA, brB, d, '10:00', (d + time '12:00') AT TIME ZONE 'Asia/Kathmandu', false);   -- lent to B 10:00-12:00 on d
    res := pg_temp.try_create(v_slug, brA, d, '10:30', jsonb_build_array(jsonb_build_object('service_id', s60)));
    tt := pg_temp.times(v_slug, brA, d, jsonb_build_array(jsonb_build_object('service_id', s60)));
    PERFORM pg_temp.chk(res->>'error_code' = 'ANY_CAPACITY_FULL' AND NOT ('10:30' = ANY (tt)) AND NOT ('09:30' = ANY (tt)) AND NOT ('11:30' = ANY (tt)),
      format('R2-A[enforce=%s] L lent out 10:00-12:00: Any at home 10:30 refused by create, read hides 09:30..11:30: create=%s read=%s', enf, res->>'error_code', tt));
    PERFORM pg_temp.chk('09:00' = ANY (tt) AND '12:00' = ANY (tt), format('R2-A[enforce=%s] control: home 09:00 and 12:00 still open: %s', enf, tt));
    res := pg_temp.try_create(v_slug, brA, d, '12:00', jsonb_build_array(jsonb_build_object('service_id', s60)));
    PERFORM pg_temp.chk((res->>'success')::boolean, format('R2-A[enforce=%s] control: after the lend, home 12:00 accepted: %s', enf, res));
  END LOOP;
  UPDATE organizations SET enforce_staff_availability = false WHERE id = v_org;
  d := current_date + 230;
  INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZR2 b', 365) RETURNING id INTO brB;
  INSERT INTO rooms (branch_id, name, capacity) SELECT brB, 'ZZR2 room ' || g, 1 FROM generate_series(1, 4) g;
  PERFORM pg_temp.person(v_org, brB, 'ZZR2 p1'); PERFORM pg_temp.person(v_org, brB, 'ZZR2 p2');
  PERFORM set_config('zz.slug', v_slug, true); PERFORM set_config('zz.br', brB::text, true); PERFORM set_config('zz.svc', s30::text, true); PERFORM set_config('zz.d', d::text, true);

  ------------------------------------------------------------------ R2-B: a booking with the visit's key that commits AFTER the key lookup is never adopted
  FOREACH st IN ARRAY ARRAY['standalone', 'visit'] LOOP
    k := gen_random_uuid(); PERFORM set_config('zz.key', k::text, true);
    PERFORM set_config('zz.inject', st, true);
    ok := false;
    BEGIN
      res := public_create_visit(v_slug, brB, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', s30)), cust, NULL, NULL, k);
    EXCEPTION WHEN unique_violation THEN ok := true;                           -- the edge answers 23505 "retry"; the retry replays or refuses (R2-B retry below)
    END;
    PERFORM set_config('zz.inject', '', true);
    PERFORM pg_temp.chk(ok, format('R2-B %s with the key commits mid-call: the visit stops on the key (23505, the edge retries), does not adopt it: %s', st, res));
    res := NULL;
  END LOOP;
  -- the retry, once that booking is there: a standalone -> refused, untouched; an existing visit -> returned as it is
  k := gen_random_uuid();
  res := public_create_booking(v_slug, brB, s30, d + 1, '09:00', 'ZZR2 other', 'zzr2o@example.com', '9800074990', 'Female', NULL, NULL, NULL, NULL, NULL, k);
  res := public_create_visit(v_slug, brB, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', s30)), cust, NULL, NULL, k);
  PERFORM pg_temp.chk(res->>'error_code' = 'IDEMPOTENCY_KEY_CONFLICT' AND (SELECT visit_id IS NULL FROM bookings WHERE client_request_id = k),
    'R2-B retry, standalone: refused and the standalone booking keeps no visit: ' || res::text);
  vid := gen_random_uuid();
  UPDATE bookings SET visit_id = vid WHERE client_request_id = k;
  res := public_create_visit(v_slug, brB, d, '10:00', jsonb_build_array(jsonb_build_object('service_id', s30)), cust, NULL, NULL, k);
  PERFORM pg_temp.chk((res->>'visit_id')::uuid = vid AND (SELECT count(*) FROM bookings WHERE visit_id = vid) = 1 AND (SELECT date FROM bookings WHERE visit_id = vid) = d + 1,
    'R2-B retry, existing visit: returned unchanged: ' || res::text);
  -- control: a normal visit still carries its key on row 0 (written with the visit stamp)
  k := gen_random_uuid();
  res := public_create_visit(v_slug, brB, d, '11:00', jsonb_build_array(jsonb_build_object('service_id', s30), jsonb_build_object('service_id', s30)), cust, NULL, NULL, k);
  PERFORM pg_temp.chk((res->>'success')::boolean AND (SELECT count(*) FROM bookings WHERE client_request_id = k AND visit_id = (res->>'visit_id')::uuid AND start_time = '11:00') = 1,
    'R2-B control: a fresh visit stores the key on row 0: ' || res::text);

  ------------------------------------------------------------------ R2-C: a replay never answers success with no rows
  vid := (res->>'visit_id')::uuid;
  PERFORM set_config('zz.inject', 'delete', true);                            -- the rows go between the replay's checks and its read
  res := public_create_visit(v_slug, brB, d, '11:00', jsonb_build_array(jsonb_build_object('service_id', s30), jsonb_build_object('service_id', s30)), cust, NULL, NULL, k);
  PERFORM set_config('zz.inject', '', true);
  PERFORM pg_temp.chk(res->>'error_code' = 'IDEMPOTENCY_KEY_CONFLICT', 'R2-C rows deleted mid-replay: refused, not success with no rows: ' || res::text);

  ------------------------------------------------------------------ R2-D: a start that is not whole minutes is refused, never rounded
  FOREACH st IN ARRAY ARRAY['10:00:45', '10:00:00.5'] LOOP
    res := public_quote_visit(v_slug, brB, d, st::time, jsonb_build_array(jsonb_build_object('service_id', s30)));
    PERFORM pg_temp.chk(res->>'error_code' = 'INVALID_TIME', format('R2-D quote %s refused: %s', st, res));
    SELECT count(*) INTO n FROM bookings WHERE branch_id = brB;
    res := public_create_visit(v_slug, brB, d, st::time, jsonb_build_array(jsonb_build_object('service_id', s30)), cust, NULL, NULL, gen_random_uuid());
    PERFORM pg_temp.chk(res->>'error_code' = 'INVALID_TIME' AND (SELECT count(*) FROM bookings WHERE branch_id = brB) = n, format('R2-D create %s refused, nothing booked: %s', st, res));
  END LOOP;
  res := public_quote_visit(v_slug, brB, d, '14:00:00', jsonb_build_array(jsonb_build_object('service_id', s30)));
  PERFORM pg_temp.chk((res->>'success')::boolean, 'R2-D control: 14:00:00 quoted: ' || res::text);

  ------------------------------------------------------------------ R2-E: a whole-number limit stored as 4.0 reads as 4; the writer stores an integer
  UPDATE organizations SET settings = jsonb_set(settings, '{max_online_services}', '4.0') WHERE id = v_org;
  res := public_get_online_booking_settings(v_slug);
  PERFORM pg_temp.chk((res->>'max_online_services')::int = 4, 'R2-E stored 4.0 reads as 4: ' || res::text);
  UPDATE organizations SET settings = jsonb_set(settings, '{max_online_services}', '4.5') WHERE id = v_org;
  PERFORM pg_temp.chk((public_get_online_booking_settings(v_slug)->>'max_online_services')::int = 3, 'R2-E control: stored 4.5 is junk -> default 3');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  EXECUTE 'set local role authenticated';
  PERFORM update_org_profile_settings('max_online_services', '6.0'::jsonb);
  EXECUTE 'reset role';
  PERFORM pg_temp.chk((SELECT settings->>'max_online_services' FROM organizations WHERE id = v_org) = '6', 'R2-E writer stores 6.0 as the integer 6: '
    || (SELECT settings->>'max_online_services' FROM organizations WHERE id = v_org));

  IF EXISTS (SELECT 1 FROM zz_f f WHERE f.label LIKE 'R2%' AND NOT f.ok) THEN
    RAISE EXCEPTION 'CodeRabbit round 2: % FAILED: %', (SELECT count(*) FROM zz_f f WHERE f.label LIKE 'R2%' AND NOT f.ok),
      (SELECT string_agg(f.label, E'\n' ORDER BY f.n) FROM zz_f f WHERE f.label LIKE 'R2%' AND NOT f.ok);
  END IF;
END $$;
ROLLBACK;
SELECT '748 PASSED' AS result;
