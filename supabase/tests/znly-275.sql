-- ZNLY-275: no Start / Complete / No-show for a booking on a later day (migration 403). ROLLS BACK, safe on any database.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  b uuid; fut date := (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3; today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
  st booking_status; ok boolean; msg text;
BEGIN
  -- own made-up tenant (the test must not depend on what a database happens to hold)
  INSERT INTO organizations (id, name, code, slug) VALUES ('27500000-0000-0000-0000-00000000000a', 'ZZ275 Org', 'ZZ275A', 'zz275-org');
  INSERT INTO branches (id, name, org_id) VALUES ('27500000-0000-0000-0000-0000000000a1', 'ZZ275 Branch', '27500000-0000-0000-0000-00000000000a');
  INSERT INTO services (id, name, duration_minutes, price_npr, org_id) VALUES ('27500000-0000-0000-0000-0000000f0001', 'ZZ275 Massage', 60, 1000, '27500000-0000-0000-0000-00000000000a');
  INSERT INTO therapists (id, branch_id, name, gender, org_id) VALUES ('27500000-0000-0000-0000-0000000a0001', '27500000-0000-0000-0000-0000000000a1', 'ZZ275 T1', 'Female', '27500000-0000-0000-0000-00000000000a');
  b := '27500000-0000-0000-0000-0000000b0001';
  ALTER TABLE bookings DISABLE TRIGGER USER;  -- a plain Confirmed row for today; the guards are what the steps below test
  INSERT INTO bookings (id, branch_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, therapist_id, therapist_name_snapshot, customer_name, customer_phone,
                        date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, status)
  VALUES (b, '27500000-0000-0000-0000-0000000000a1', '27500000-0000-0000-0000-0000000f0001', 'ZZ275 Massage', 60, 1000, '27500000-0000-0000-0000-0000000a0001', 'ZZ275 T1', 'ZZ275 c', '9800000275',
          today, '11:00', '12:00', (today + time '11:00') AT TIME ZONE 'Asia/Kathmandu', (today + time '12:00') AT TIME ZONE 'Asia/Kathmandu', 1000, 1000, 'Confirmed');
  ALTER TABLE bookings ENABLE TRIGGER USER;
  ALTER TABLE bookings DISABLE TRIGGER USER;  -- move the row's date without the other guards (capacity, window); re-enabled right after
  UPDATE bookings SET date = fut WHERE id = b;
  ALTER TABLE bookings ENABLE TRIGGER USER;
  -- 1-3: future booking can't start / complete / no-show
  FOREACH st IN ARRAY ARRAY['In-Progress','Completed','No Show']::booking_status[] LOOP
    ok := false;
    BEGIN UPDATE bookings SET status = st WHERE id = b;
    EXCEPTION WHEN SQLSTATE 'P0275' THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; ok := true; END;
    ASSERT ok, format('future booking must not move to %s', st);
    ASSERT msg LIKE 'FUTURE_BOOKING: This booking is for %. Move it to today to %.', 'message shape: ' || msg;
  END LOOP;
  -- 4: cancel passes; a non-status edit of an existing future Completed row passes
  UPDATE bookings SET status = 'Cancelled', cancellation_reason = 'test' WHERE id = b;
  ALTER TABLE bookings DISABLE TRIGGER USER;
  UPDATE bookings SET status = 'Completed' WHERE id = b;   -- an existing future-dated Completed row
  ALTER TABLE bookings ENABLE TRIGGER USER;
  UPDATE bookings SET special_requests = 'edited' WHERE id = b;
  RAISE NOTICE 'ZNLY-275 future: blocked x3, cancel ok, edit of future Completed ok';
  -- 5: today's booking passes
  ALTER TABLE bookings DISABLE TRIGGER USER;
  UPDATE bookings SET date = today, status = 'Confirmed' WHERE id = b;
  ALTER TABLE bookings ENABLE TRIGGER USER;
  UPDATE bookings SET status = 'In-Progress' WHERE id = b;
  UPDATE bookings SET status = 'Completed' WHERE id = b;
  RAISE NOTICE 'ZNLY-275 today: start + complete ok';
END $$;
ROLLBACK;
