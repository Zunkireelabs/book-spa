-- ZNLY-461: editing a booking that has a staff member + a room must not count the booking against itself (migration 447). ROLLS BACK.
-- Needs the local smoke admin (admin@smoke.test). Prints "461 PASSED".
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  v_uid uuid; v_org uuid; v_br uuid;
  r1 uuid := gen_random_uuid(); r2 uuid := gen_random_uuid(); r3 uuid := gen_random_uuid(); r4 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid();
  t1 uuid := gen_random_uuid(); t2 uuid := gen_random_uuid(); t3 uuid := gen_random_uuid(); t4 uuid := gen_random_uuid(); t5 uuid := gen_random_uuid();
  a uuid; b1 uuid; b2 uuid; c uuid; res jsonb;
  d date := current_date + 30; refused boolean := false; n_before int; n_after int; n_override int;
BEGIN
  SELECT u.id, u.org_id INTO v_uid, v_org FROM users u WHERE u.email = 'admin@smoke.test';
  ASSERT v_uid IS NOT NULL, 'fixture: admin@smoke.test missing';
  INSERT INTO branches (id, org_id, name) VALUES (gen_random_uuid(), v_org, 'ZZ461 b') RETURNING id INTO v_br;
  INSERT INTO rooms (id, branch_id, name, capacity) VALUES (r1, v_br, 'ZZ461 one-bed', 1), (r2, v_br, 'ZZ461 two-place', 2), (r3, v_br, 'ZZ461 couple main', 1), (r4, v_br, 'ZZ461 couple second', 1);
  INSERT INTO services (id, org_id, name, duration_minutes, price_npr) VALUES (s1, v_org, 'ZZ461 s1', 60, 1000), (s2, v_org, 'ZZ461 s2', 60, 1000);
  INSERT INTO therapists (id, org_id, branch_id, name, gender) VALUES
    (t1, v_org, v_br, 'ZZ461 t1', 'Female'), (t2, v_org, v_br, 'ZZ461 t2', 'Female'), (t3, v_org, v_br, 'ZZ461 t3', 'Female'),
    (t4, v_org, v_br, 'ZZ461 t4', 'Female'), (t5, v_org, v_br, 'ZZ461 t5', 'Female');

  -- bookings (the junction row is made by trg_sync_booking_therapists with room_id NULL)
  INSERT INTO bookings (branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount)
  SELECT v_br, x.room, s1, x.t, 'ZZ461 ' || x.n, '98000046' || x.n, d, '10:00', '11:00', (d + time '10:00') at time zone 'Asia/Kathmandu', (d + time '11:00') at time zone 'Asia/Kathmandu', 'Confirmed', 1000, 1000
  FROM (VALUES ('1', r1, t1), ('2', r2, t2), ('3', r2, t3), ('4', r3, t5)) AS x(n, room, t);
  SELECT id INTO a FROM bookings WHERE branch_id = v_br AND room_id = r1;
  SELECT id INTO b1 FROM bookings WHERE branch_id = v_br AND therapist_id = t2;
  SELECT id INTO c FROM bookings WHERE branch_id = v_br AND therapist_id = t5;
  -- (d) couple: the second person is in another room = a real override
  UPDATE booking_therapists SET room_id = r4 WHERE booking_id = c;

  -- act as the admin
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  EXECUTE 'set local role authenticated';

  -- (a) 1-bed room: change the service, then move +15 min
  res := visit_update(a, jsonb_build_object('services', jsonb_build_array(jsonb_build_object('booking_id', a, 'service_id', s2))));
  ASSERT (res->>'error') IS NULL AND (res->>'ok')::boolean IS NOT FALSE, '(a) service change refused: ' || res::text;
  ASSERT (SELECT service_id FROM bookings WHERE id = a) = s2, '(a) service not saved';
  res := visit_update(a, jsonb_build_object('services', jsonb_build_array(jsonb_build_object('booking_id', a, 'start_time', '10:15'))));
  ASSERT (res->>'error') IS NULL AND (res->>'ok')::boolean IS NOT FALSE, '(a) move refused: ' || res::text;
  ASSERT (SELECT start_time FROM bookings WHERE id = a) = '10:15', '(a) time not saved';

  -- (b) 2-place room, 2 overlapping bookings: edit one
  res := visit_update(b1, jsonb_build_object('services', jsonb_build_array(jsonb_build_object('booking_id', b1, 'start_time', '10:15'))));
  ASSERT (res->>'error') IS NULL AND (res->>'ok')::boolean IS NOT FALSE, '(b) edit refused: ' || res::text;
  ASSERT (SELECT start_time FROM bookings WHERE id = b1) = '10:15', '(b) time not saved';

  -- (c) a real overlap is still blocked: a 3rd booking into the full 2-place room
  BEGIN
    INSERT INTO bookings (branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount)
    VALUES (v_br, r2, s1, t4, 'ZZ461 x', '9800046099', d, '10:30', '11:30', (d + time '10:30') at time zone 'Asia/Kathmandu', (d + time '11:30') at time zone 'Asia/Kathmandu', 'Confirmed', 1000, 1000);
  EXCEPTION WHEN OTHERS THEN
    refused := SQLERRM LIKE 'ROOM_AT_CAPACITY%';
  END;
  ASSERT refused, '(c) overbooked room must still be refused';

  -- (d) couple booking: edit it, the override room survives
  res := visit_update(c, jsonb_build_object('services', jsonb_build_array(jsonb_build_object('booking_id', c, 'service_id', s2))));
  ASSERT (res->>'error') IS NULL AND (res->>'ok')::boolean IS NOT FALSE, '(d) edit refused: ' || res::text;
  ASSERT (SELECT room_id FROM booking_therapists WHERE booking_id = c) = r4, '(d) override room lost';
  -- ... and the edited one-bed booking got no copy of its own room
  ASSERT (SELECT room_id FROM booking_therapists WHERE booking_id = a) IS NULL, '(a) junction room must stay NULL';

  -- (e) cleanup statement of migration 447: identical-room junction rows -> 0, override rows unchanged
  EXECUTE 'reset role';
  UPDATE booking_therapists bt SET room_id = b.room_id FROM bookings b WHERE b.id = bt.booking_id AND bt.booking_id IN (a, b1);   -- old-style rows
  SELECT count(*) INTO n_before FROM booking_therapists bt JOIN bookings b ON b.id = bt.booking_id WHERE bt.room_id = b.room_id AND b.branch_id = v_br;
  ASSERT n_before = 2, '(e) fixture: expected 2 identical-room rows, got ' || n_before;
  UPDATE public.booking_therapists bt SET room_id = NULL FROM public.bookings b WHERE b.id = bt.booking_id AND bt.room_id = b.room_id;
  SELECT count(*) INTO n_after FROM booking_therapists bt JOIN bookings b ON b.id = bt.booking_id WHERE bt.room_id = b.room_id AND b.branch_id = v_br;
  SELECT count(*) INTO n_override FROM booking_therapists WHERE booking_id = c AND room_id = r4;
  ASSERT n_after = 0 AND n_override = 1, '(e) cleanup wrong: after=' || n_after || ' override=' || n_override;
  RAISE NOTICE 'identical-room junction rows: % -> %, override rows kept: %', n_before, n_after, n_override;
END $$;
ROLLBACK;
\echo 461 PASSED
