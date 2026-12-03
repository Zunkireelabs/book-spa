-- ZNLY-472 (migration 449): bookings follow source name/contact while unfinished. Local DB only, everything rolled back.
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/znly-472.sql      (last line: ALL PASSED)
\set ON_ERROR_STOP on
BEGIN;
-- own made-up rows in the QC Spa test tenant (tests/fixtures/qc-tenants.sql): two customers; bookings = one unfinished with customer/staff/room,
-- a second unfinished one, a Completed one, and an unfinished walk-in (no customer). Plain rows: the triggers are what the steps below test.
INSERT INTO customers (id, org_id, branch_id, full_name, phone) VALUES
  ('47200000-0000-0000-0000-0000000c0001', '00000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Test 472 One', '+9779800047201'),
  ('47200000-0000-0000-0000-0000000c0002', '00000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Test 472 Two', '+9779800047202');
SET LOCAL session_replication_role = replica;
INSERT INTO bookings (id, branch_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, service_category_snapshot, therapist_id, therapist_name_snapshot,
                      room_id, room_name_snapshot, customer_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, status)
SELECT ('47200000-0000-0000-0000-0000000b000' || n)::uuid, 'b0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001', 'QC Spa Ritual', 60, 3000, 'Spa',
       'd0000000-0000-0000-0000-000000000001', 'QC Spa T1', 'c0000000-0000-0000-0000-000000000001', 'QC Room 1',
       CASE WHEN n = 4 THEN NULL ELSE '47200000-0000-0000-0000-0000000c0001'::uuid END, CASE WHEN n = 4 THEN 'Walk-in' ELSE 'Test 472 One' END, '+9779800047201',
       DATE '2027-05-01', make_time(9 + n, 0, 0), make_time(10 + n, 0, 0), TIMESTAMP '2027-05-01 00:00' + make_interval(hours => 3 + n), TIMESTAMP '2027-05-01 01:00' + make_interval(hours => 3 + n),
       3000, 3000, (CASE n WHEN 3 THEN 'Completed' ELSE 'Confirmed' END)::booking_status
FROM generate_series(1, 4) n;
SET LOCAL session_replication_role = origin;
DO $$
DECLARE
  u uuid; d uuid; c uuid; cu uuid; svc uuid; th uuid; rm uuid; lk uuid; fin uuid; comp uuid; comp_before text; n int; aud int; ph text; price numeric; dur int; cat text;
BEGIN
  -- an unfinished booking with a customer, a service, a therapist and a room
  SELECT id, customer_id, service_id, therapist_id, room_id INTO u, c, svc, th, rm FROM bookings
   WHERE status IN ('Pending','Confirmed') AND customer_id IS NOT NULL AND therapist_id IS NOT NULL AND room_id IS NOT NULL AND NOT is_locked LIMIT 1;
  ASSERT u IS NOT NULL, 'fixture: need an unfinished booking with customer/therapist/room';
  -- a finished booking of the same customer, service, therapist, room (copy the unfinished one's links onto a Completed row)
  SELECT id INTO comp FROM bookings WHERE status = 'Completed' AND NOT is_locked LIMIT 1;
  SET LOCAL session_replication_role = replica;  -- fixture setup only: skip the capacity/guard triggers
  UPDATE bookings SET customer_id = c, service_id = svc, therapist_id = th, room_id = rm, start_datetime = '2099-01-01 04:00+00', end_datetime = '2099-01-01 05:00+00' WHERE id = comp;
  -- a locked (closed-day) unfinished booking, same links
  SELECT id INTO lk FROM bookings WHERE status IN ('Pending','Confirmed') AND id <> u AND NOT is_locked LIMIT 1;
  UPDATE bookings SET customer_id = c, service_id = svc, therapist_id = th, room_id = rm, is_locked = true, start_datetime = '2099-01-01 07:00+00', end_datetime = '2099-01-01 08:00+00' WHERE id = lk;
  SET LOCAL session_replication_role = origin;
  SELECT service_price_snapshot, service_duration_snapshot, service_category_snapshot INTO price, dur, cat FROM bookings WHERE id = u;
  SELECT customer_name INTO comp_before FROM bookings WHERE id = comp;

  -- 1. customer rename + phone + email (customers_normalize_phone normalises the phone)
  UPDATE customers SET full_name = 'Zz Renamed Customer', phone = '9800000472', email = 'zz472@example.com' WHERE id = c;
  SELECT phone INTO ph FROM customers WHERE id = c;
  ASSERT (SELECT customer_name FROM bookings WHERE id = u) = 'Zz Renamed Customer', '1a unfinished follows name';
  ASSERT (SELECT customer_phone FROM bookings WHERE id = u) = ph, '1b phone copied in normalised form (= customers.phone)';
  ASSERT (SELECT customer_email FROM bookings WHERE id = u) = 'zz472@example.com', '1c email follows';
  ASSERT (SELECT customer_name FROM bookings WHERE id = lk) = 'Zz Renamed Customer', '1d unfinished on a CLOSED day follows too';
  ASSERT (SELECT customer_name FROM bookings WHERE id = comp) = comp_before, '1e Completed keeps its name';
  ASSERT (SELECT count(*) FROM audit_logs WHERE table_name='bookings' AND action_type='UPDATE' AND record_id IN (u, lk) AND changed_at > now() - interval '1 minute' AND new_data->>'customer_name' = 'Zz Renamed Customer') = 0, '1f no full-row audit per booking';
  ASSERT (SELECT count(*) FROM audit_logs WHERE table_name='customers' AND record_id = c AND new_data->>'full_name' = 'Zz Renamed Customer') >= 1, '1g customer edit still audited';
  UPDATE customers SET full_name = 'Zz Renamed Customer' WHERE id = c; -- no-op rename: nothing else changes
  -- 2. service / therapist / room renames
  UPDATE services SET name = 'Zz Svc 472' WHERE id = svc;
  UPDATE therapists SET name = 'Zz Th 472' WHERE id = th;
  UPDATE rooms SET name = 'Zz Room 472' WHERE id = rm;
  ASSERT (SELECT service_name_snapshot FROM bookings WHERE id = u) = 'Zz Svc 472', '2a service name follows';
  ASSERT (SELECT therapist_name_snapshot FROM bookings WHERE id = u) = 'Zz Th 472', '2b therapist name follows';
  ASSERT (SELECT room_name_snapshot FROM bookings WHERE id = u) = 'Zz Room 472', '2c room name follows';
  ASSERT (SELECT room_name_snapshot FROM bookings WHERE id = lk) = 'Zz Room 472', '2d closed-day unfinished follows';
  ASSERT (SELECT service_name_snapshot FROM bookings WHERE id = comp) IS DISTINCT FROM 'Zz Svc 472', '2e Completed keeps service name';
  ASSERT (SELECT therapist_name_snapshot FROM bookings WHERE id = comp) IS DISTINCT FROM 'Zz Th 472', '2f Completed keeps therapist name';
  ASSERT (SELECT room_name_snapshot FROM bookings WHERE id = comp) IS DISTINCT FROM 'Zz Room 472', '2g Completed keeps room name';
  ASSERT (SELECT (service_price_snapshot, service_duration_snapshot, service_category_snapshot) FROM bookings WHERE id = u) = (price, dur, cat), '2h price/duration/category untouched';
  SELECT count(*) INTO aud FROM audit_logs WHERE action_type = 'BOOKING_COPIES_SYNCED' AND record_id IN (svc, th, rm) AND (new_data->>'bookings_updated')::int >= 2;
  ASSERT aud = 3, '2i one summary audit row per rename with a count, got ' || aud;
  -- 3. merge: bookings.customer_id moves to the kept customer (what merge_customers does); unfinished take the kept customer's copy
  SELECT id INTO cu FROM customers WHERE id <> c AND org_id = (SELECT org_id FROM customers WHERE id = c) LIMIT 1;
  UPDATE customers SET full_name = 'Zz Kept Customer' WHERE id = cu;
  UPDATE bookings SET customer_id = cu WHERE id = u;  -- the unfinished one goes through the real triggers
  SET LOCAL session_replication_role = replica;
  UPDATE bookings SET customer_id = cu WHERE id = comp;  -- Completed is immutable by design; move it directly to prove the copy stays
  SET LOCAL session_replication_role = origin;
  ASSERT (SELECT customer_name FROM bookings WHERE id = u) = 'Zz Kept Customer', '3a moved unfinished shows the kept customer';
  ASSERT (SELECT customer_name FROM bookings WHERE id = comp) = comp_before, '3b moved Completed keeps the old name';
  -- 4. walk-in (no customer_id) is untouched by a customer rename
  SELECT id INTO fin FROM bookings WHERE customer_id IS NULL AND status IN ('Pending','Confirmed') AND NOT is_locked LIMIT 1;
  IF fin IS NOT NULL THEN
    SELECT customer_name INTO comp_before FROM bookings WHERE id = fin;
    UPDATE customers SET full_name = 'Zz Kept Customer Two' WHERE id = cu;
    ASSERT (SELECT customer_name FROM bookings WHERE id = fin) = comp_before, '4 walk-in untouched';
  END IF;
  -- 5. the hatch does not open anything else: a price change on a locked booking is still blocked
  BEGIN
    PERFORM set_config('app.copy_sync', 'on', true);
    UPDATE bookings SET base_amount = base_amount + 1 WHERE id = lk;
    ASSERT false, '5 locked price change must stay blocked';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL;
  END;
  -- 6. an old In-Progress booking with no therapist (room needs one) must not break a customer rename
  SET LOCAL session_replication_role = replica;
  UPDATE bookings SET status = 'In-Progress', therapist_id = NULL WHERE id = lk;
  UPDATE bookings SET customer_id = cu WHERE id = lk;
  UPDATE rooms SET requires_therapist = true WHERE id = rm;
  SET LOCAL session_replication_role = origin;
  UPDATE customers SET full_name = 'Zz Rename Over Old Row' WHERE id = cu;
  ASSERT (SELECT customer_name FROM bookings WHERE id = lk) = 'Zz Rename Over Old Row', '6 rename succeeds over an In-Progress booking with no therapist';
  RAISE NOTICE 'ZNLY-472 ALL PASSED';
END $$;
ROLLBACK;
