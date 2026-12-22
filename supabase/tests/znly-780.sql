-- ZNLY-780 (migration 520): Edit booking > "Add another service". The screen sends ONE date at the top of p_changes; an added service with no date of its own
-- must take it (else the visit's first row date), and a date on the added service wins. Staff check and insert use that same date.
-- Uses the QC Beauty tenant (tests/fixtures/qc-tenants.sql, multi-service ON). ROLLS BACK. Prints "780 added service date PASSED".
\set ON_ERROR_STOP on
BEGIN;
-- people have to be refused when busy (this tenant allows overlap by default)
UPDATE organizations SET allow_staff_overlap = false WHERE id = 'ef1cecbb-ccf3-4029-b2c6-f6e716eecc6a';
-- four visits, each with its own staff member so the cases do not collide:  T1 = AC1, T2 = AC2, T3 = AC3,  AC4 uses T1 on another day
INSERT INTO bookings (id, visit_id, branch_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, therapist_id, therapist_name_snapshot,
                      customer_name, customer_phone, date, start_time, base_amount, created_by)
SELECT ('78000000-0000-0000-0000-00000000000' || n)::uuid, ('78000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'c9300f29-4e99-481e-8a67-897e4a463858',
       '30545e06-6002-45d8-9e1f-a2feb1d7dfdc', 'QC Manicure', 45, 1500, t, 'QC', 'Test 780 ' || n, '+977980007800' || n,
       (now() AT TIME ZONE 'Asia/Kathmandu')::date + d, '10:00', 1500, 'a578cb4d-03da-471a-aa1a-deb9716f4600'
FROM (VALUES (1, '8f9534ea-406d-5c38-9bf4-4e766dbe3830'::uuid, 3), (2, '27d7c9fd-8296-5563-a0bc-3bbb925b5525', 3), (3, 'bac7c69d-d761-51d4-ad47-e81306c1aad9', 3),
             (4, '8f9534ea-406d-5c38-9bf4-4e766dbe3830', 5)) v(n, t, d);
-- T2 is busy on day+5 at 12:00 (another customer's booking, not part of any visit above)
INSERT INTO bookings (id, branch_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, therapist_id, therapist_name_snapshot,
                      customer_name, customer_phone, date, start_time, base_amount, created_by)
VALUES ('78000000-0000-0000-0000-000000000009', 'c9300f29-4e99-481e-8a67-897e4a463858', '9a5495fb-d730-491e-9949-e4babe483eb8', 'QC Pedicure', 60, 2000,
        '27d7c9fd-8296-5563-a0bc-3bbb925b5525', 'QC', 'Test 780 busy', '+9779800078099', (now() AT TIME ZONE 'Asia/Kathmandu')::date + 5, '12:00', 2000,
        'a578cb4d-03da-471a-aa1a-deb9716f4600');
SELECT set_config('request.jwt.claims', json_build_object('sub', 'a578cb4d-03da-471a-aa1a-deb9716f4600', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  d3 date := (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3;
  d5 date := (now() AT TIME ZONE 'Asia/Kathmandu')::date + 5;
  d6 date := (now() AT TIME ZONE 'Asia/Kathmandu')::date + 6;
  ped constant text := '9a5495fb-d730-491e-9949-e4babe483eb8';
  t1 constant text := '8f9534ea-406d-5c38-9bf4-4e766dbe3830'; t2 constant text := '27d7c9fd-8296-5563-a0bc-3bbb925b5525'; t3 constant text := 'bac7c69d-d761-51d4-ad47-e81306c1aad9';
  r jsonb; n int; x record;
BEGIN
  -- AC1: the screen's shape: top-level date = the visit's date, the existing row listed by id, one NEW service with no date
  r := visit_update('78000000-0000-0000-0000-000000000001', jsonb_build_object('date', d3::text, 'services', jsonb_build_array(
         jsonb_build_object('booking_id', '78000000-0000-0000-0000-000000000001'),
         jsonb_build_object('service_id', ped, 'start_time', '14:00', 'therapist_id', t1))));
  ASSERT (r->>'ok')::boolean, 'AC1 save with the date at the top only: ' || r::text;
  SELECT count(*), min(date), max(date) INTO x FROM bookings WHERE visit_id = '78000000-0000-0000-0000-000000000101' AND status::text <> 'Cancelled';
  ASSERT x.count = 2 AND x.min = d3 AND x.max = d3, 'AC1 the added service is on the visit date, got ' || x::text;
  -- AC1b: no date anywhere in the save -> the visit's first row date
  r := visit_update('78000000-0000-0000-0000-000000000001', jsonb_build_object('services', jsonb_build_array(
         jsonb_build_object('service_id', ped, 'start_time', '16:00', 'therapist_id', t1))));
  ASSERT (r->>'ok')::boolean, 'AC1b save with no date at all: ' || r::text;
  SELECT count(*), min(date), max(date) INTO x FROM bookings WHERE visit_id = '78000000-0000-0000-0000-000000000101' AND status::text <> 'Cancelled';
  ASSERT x.count = 3 AND x.min = d3 AND x.max = d3, 'AC1b the added service is on the first row date, got ' || x::text;

  -- AC2: change the date and add in the same save: the existing row AND the added one are on the new date
  r := visit_update('78000000-0000-0000-0000-000000000002', jsonb_build_object('date', d6::text, 'services', jsonb_build_array(
         jsonb_build_object('booking_id', '78000000-0000-0000-0000-000000000002'),
         jsonb_build_object('service_id', ped, 'start_time', '11:00', 'therapist_id', t2))));
  ASSERT (r->>'ok')::boolean, 'AC2 move + add in one save: ' || r::text;
  SELECT count(*), min(date), max(date) INTO x FROM bookings WHERE visit_id = '78000000-0000-0000-0000-000000000102' AND status::text <> 'Cancelled';
  ASSERT x.count = 2 AND x.min = d6 AND x.max = d6, 'AC2 both rows on the new date, got ' || x::text;

  -- AC3: an added service that sends its own date keeps it (the top-level date is a different day)
  r := visit_update('78000000-0000-0000-0000-000000000003', jsonb_build_object('date', d3::text, 'services', jsonb_build_array(
         jsonb_build_object('booking_id', '78000000-0000-0000-0000-000000000003'),
         jsonb_build_object('service_id', ped, 'date', d5::text, 'start_time', '15:00', 'therapist_id', t3))));
  ASSERT (r->>'ok')::boolean, 'AC3 own date: ' || r::text;
  SELECT count(*) INTO n FROM bookings WHERE visit_id = '78000000-0000-0000-0000-000000000103' AND date = d5 AND start_time = '15:00';
  ASSERT n = 1, 'AC3 the added service kept its own date';
  SELECT count(*) INTO n FROM bookings WHERE id = '78000000-0000-0000-0000-000000000003' AND date = d3;
  ASSERT n = 1, 'AC3 the existing row stayed on the top-level date';

  -- AC4: the staff check uses the same date. T2 is busy on day+5 12:00-13:00 (another customer).
  --   visit 4 (T1) sits on day+5; adding T2 at 12:00 with the date at the top only (= day+5) is refused with the usual code ...
  r := visit_update('78000000-0000-0000-0000-000000000004', jsonb_build_object('date', d5::text, 'services', jsonb_build_array(
         jsonb_build_object('booking_id', '78000000-0000-0000-0000-000000000004'),
         jsonb_build_object('service_id', ped, 'start_time', '12:00', 'therapist_id', t2))));
  ASSERT NOT (r->>'ok')::boolean AND r->>'code' = 'OVERLAP', 'AC4 busy on the visit date is refused with the availability code: ' || r::text;
  SELECT count(*) INTO n FROM bookings WHERE visit_id = '78000000-0000-0000-0000-000000000104';
  ASSERT n = 1, 'AC4 a refused save adds nothing';
  --   ... and the same add on another date (the whole visit moves to day+6, where T2 is free at 12:00) saves
  r := visit_update('78000000-0000-0000-0000-000000000004', jsonb_build_object('date', d6::text, 'services', jsonb_build_array(
         jsonb_build_object('booking_id', '78000000-0000-0000-0000-000000000004'),
         jsonb_build_object('service_id', ped, 'start_time', '12:00', 'therapist_id', t2))));
  ASSERT (r->>'ok')::boolean, 'AC4 free on the other date saves: ' || r::text;
  SELECT count(*), min(date), max(date) INTO x FROM bookings WHERE visit_id = '78000000-0000-0000-0000-000000000104' AND status::text <> 'Cancelled';
  ASSERT x.count = 2 AND x.min = d6 AND x.max = d6, 'AC4 both rows on day+6, got ' || x::text;

  -- the preview (p_dry_run) shows the added row at the right start and writes nothing
  r := visit_update('78000000-0000-0000-0000-000000000001', jsonb_build_object('date', d3::text, 'services', jsonb_build_array(
         jsonb_build_object('service_id', ped, 'start_time', '17:30', 'therapist_id', t1))), NULL, true);
  ASSERT (r->>'ok')::boolean AND r->'rows'->>0 IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') e WHERE e->>'verdict' = 'change' AND e->>'reason' = 'Added'),
    'dry run shows the added row: ' || r::text;
  SELECT count(*) INTO n FROM bookings WHERE visit_id = '78000000-0000-0000-0000-000000000101' AND start_time = '17:30';
  ASSERT n = 0, 'dry run wrote nothing';
  RAISE NOTICE '780 added service date PASSED';
END $$;
ROLLBACK;
