-- ZNLY-482 (migration 454): a booking's copied names follow a change of service / team member / room, and a save that gives no copies fills them.
-- Uses the QC test tenant (tests/fixtures/qc-tenants.sql). ROLLS BACK. Prints "480 booking copies PASSED".
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO bookings (id, branch_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, therapist_id, therapist_name_snapshot,
                      customer_name, customer_phone, date, start_time, base_amount, created_by)
VALUES ('48000000-0000-0000-0000-000000000001', 'c9300f29-4e99-481e-8a67-897e4a463858', '30545e06-6002-45d8-9e1f-a2feb1d7dfdc', 'Caller copy', 45, 1400,
        '8f9534ea-406d-5c38-9bf4-4e766dbe3830', 'QC Beauty T1', 'Test 480', '+9779800048001', (now() AT TIME ZONE 'Asia/Kathmandu')::date + 2, '11:00', 1500,
        'a578cb4d-03da-471a-aa1a-deb9716f4600');
SELECT set_config('request.jwt.claims', json_build_object('sub', 'a578cb4d-03da-471a-aa1a-deb9716f4600', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE bid uuid := '48000000-0000-0000-0000-000000000001'; b record; r jsonb;
BEGIN
  SELECT * INTO b FROM bookings WHERE id = bid;
  ASSERT b.service_name_snapshot = 'Caller copy' AND b.service_price_snapshot = 1400, 'C1 a copy given by the caller is kept on insert';

  r := visit_set_staff(bid, jsonb_build_array(jsonb_build_object('booking_id', bid, 'therapist_id', '27d7c9fd-8296-5563-a0bc-3bbb925b5525')));
  ASSERT (r->>'ok')::boolean, 'C2 staff change saved: ' || r::text;
  SELECT * INTO b FROM bookings WHERE id = bid;
  ASSERT b.therapist_name_snapshot = 'QC Beauty T2', 'C3 the booking shows the NEW team member, got ' || COALESCE(b.therapist_name_snapshot, 'null');
  ASSERT b.service_name_snapshot = 'Caller copy', 'C4 a staff change does not touch the service copy';

  r := visit_update(bid, jsonb_build_object('services', jsonb_build_array(jsonb_build_object('booking_id', bid, 'service_id', '9a5495fb-d730-491e-9949-e4babe483eb8'))));
  ASSERT (r->>'ok')::boolean, 'C5 service change saved: ' || r::text;
  SELECT * INTO b FROM bookings WHERE id = bid;
  ASSERT b.service_name_snapshot = 'QC Pedicure' AND b.service_duration_snapshot = 60 AND b.service_price_snapshot = 2000,
    'C6 the bill reads the NEW service, got ' || b.service_name_snapshot || ' ' || b.service_duration_snapshot || ' ' || b.service_price_snapshot;
  ASSERT b.base_amount = 2000, 'C7 and its price';

  r := visit_create('c9300f29-4e99-481e-8a67-897e4a463858', '{"name":"Test 480b","phone":"+9779800048002","gender":"female"}',
         jsonb_build_array(jsonb_build_object('service_id', '4ef5f879-b61e-42bf-bd2c-8534f8520e13', 'date', ((now() AT TIME ZONE 'Asia/Kathmandu')::date + 3)::text,
                                              'start_time', '10:00', 'therapist_id', '8f9534ea-406d-5c38-9bf4-4e766dbe3830')), NULL, false);
  ASSERT (r->>'ok')::boolean, 'C8 visit_create saves (no copies given): ' || r::text;
  SELECT * INTO b FROM bookings WHERE id = (r->'rows'->0->>'booking_id')::uuid;
  ASSERT b.service_name_snapshot = 'QC Deluxe Manicure' AND b.therapist_name_snapshot = 'QC Beauty T1' AND b.service_category_snapshot = 'Nails', 'C9 copies filled';
  RAISE NOTICE '480 booking copies PASSED';
END $$;
ROLLBACK;

-- Part 2: the finished-booking repair touches only what the history proves (zero guessing).
BEGIN;
ALTER TABLE bookings DISABLE TRIGGER trg_booking_snapshots;   -- replay prod's history (no copy trigger)
INSERT INTO bookings (id, branch_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, therapist_id, therapist_name_snapshot,
                      customer_name, customer_phone, date, start_time, base_amount)
SELECT ('48200000-0000-0000-0000-00000000000' || n)::uuid, 'c9300f29-4e99-481e-8a67-897e4a463858', '30545e06-6002-45d8-9e1f-a2feb1d7dfdc', 'QC Manicure', 45, 1500,
       '8f9534ea-406d-5c38-9bf4-4e766dbe3830', 'QC Beauty T1', 'Test 482 ' || n, '+977980004820' || n, (now() AT TIME ZONE 'Asia/Kathmandu')::date, make_time(8 + n, 0, 0), 1500
FROM generate_series(1, 3) n;
-- 1 = the bug: staff + service changed, names kept.  2 = a correct edit (names refreshed).  3 = no edit at all (its old name is honest history).
UPDATE bookings SET therapist_id = '27d7c9fd-8296-5563-a0bc-3bbb925b5525', service_id = '9a5495fb-d730-491e-9949-e4babe483eb8' WHERE id = '48200000-0000-0000-0000-000000000001';
UPDATE bookings SET therapist_id = '27d7c9fd-8296-5563-a0bc-3bbb925b5525', therapist_name_snapshot = 'QC Beauty T2' WHERE id = '48200000-0000-0000-0000-000000000002';
UPDATE bookings SET status = 'Completed' WHERE id::text LIKE '48200000-%';
ALTER TABLE bookings ENABLE TRIGGER trg_booking_snapshots;
-- later: T2 and T1 are renamed (finished bookings keep their names by design)
UPDATE therapists SET name = 'QC Beauty T2 renamed' WHERE id = '27d7c9fd-8296-5563-a0bc-3bbb925b5525';
UPDATE therapists SET name = 'QC Beauty T1 renamed' WHERE id = '8f9534ea-406d-5c38-9bf4-4e766dbe3830';
UPDATE audit_logs SET changed_at = changed_at + interval '1 minute' WHERE table_name = 'therapists';   -- one transaction: put the renames after the edits
DO $$
DECLARE r jsonb;
BEGIN
  r := public._repair_booking_copies_482();
  ASSERT (r->>'staff_names')::int = 1 AND (r->>'service_names')::int = 1, 'R1 exactly the proven booking is repaired, got ' || r::text;
  ASSERT (SELECT therapist_name_snapshot FROM bookings WHERE id = '48200000-0000-0000-0000-000000000001') = 'QC Beauty T2', 'R2 the name the new team member had AT THE EDIT, not today''s';
  ASSERT (SELECT service_name_snapshot FROM bookings WHERE id = '48200000-0000-0000-0000-000000000001') = 'QC Pedicure', 'R3 the service it was changed to';
  ASSERT (SELECT therapist_name_snapshot FROM bookings WHERE id = '48200000-0000-0000-0000-000000000002') = 'QC Beauty T2', 'R4 a correct edit is untouched';
  ASSERT (SELECT therapist_name_snapshot FROM bookings WHERE id = '48200000-0000-0000-0000-000000000003') = 'QC Beauty T1', 'R5 no proof, no change (honest rename history)';
  ASSERT (SELECT bool_and(status = 'Completed' AND final_amount = 1500 OR id = '48200000-0000-0000-0000-000000000001') FROM bookings WHERE id::text LIKE '48200000-%'), 'R6 status and money untouched';
  ASSERT (public._repair_booking_copies_482()->>'staff_names')::int = 0, 'R7 a second run changes nothing';
  RAISE NOTICE '482 finished-booking repair PASSED';
END $$;
ROLLBACK;
