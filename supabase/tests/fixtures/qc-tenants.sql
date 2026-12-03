-- ZNLY-480: the two test tenants several supabase/tests use (they were written against the local QC database). MADE-UP DATA ONLY: invented names,
-- no customers, no real person. The ids, slugs and *.test logins are the ones the tests name. scripts/ci/run-db-tests.sh loads this once into
-- the template every test copies; it is not meant for a database that already holds these tenants.
--   OFF tenant: slug nuad-thai-spa (spa, extend/overlap off by default); logins *@smoke.test
--   ON tenant:  slug samis-import-qc (beauty); logins *@samis-import-qc.test
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO organizations (id, name, code, slug, industry_type, timezone, currency, settings, enforce_staff_availability, allow_staff_overlap) VALUES
  ('00000000-0000-0000-0000-000000000001', 'QC Spa (test)', 'QCSPA', 'nuad-thai-spa', 'spa', 'Asia/Kathmandu', 'NPR',
   '{"enable_group_booking": true, "show_staff_selection": true, "calendar_show_full_day": false}', false, false),
  ('ef1cecbb-ccf3-4029-b2c6-f6e716eecc6a', 'QC Beauty (test)', 'QCBEAUTY', 'samis-import-qc', 'beauty', 'Asia/Kathmandu', 'NPR',
   '{"reports_pin_required": true}', true, true);
-- the other switches as on the local QC database the tests were written against
UPDATE organizations SET marketplace_booking_enabled = true WHERE slug = 'nuad-thai-spa';
UPDATE organizations SET multi_service_bookings = true, require_customer_phone = false WHERE slug = 'samis-import-qc';
INSERT INTO branches (id, name, org_id, open_time, close_time) VALUES
  ('b0000000-0000-0000-0000-000000000001', 'QC Spa Main', '00000000-0000-0000-0000-000000000001', '09:00', '21:00'),
  ('f495ef5b-b8a7-470c-b81a-e022c7b27ead', 'QC Spa Second', '00000000-0000-0000-0000-000000000001', '09:00', '21:00'),
  ('c9300f29-4e99-481e-8a67-897e4a463858', 'QC Beauty Main', 'ef1cecbb-ccf3-4029-b2c6-f6e716eecc6a', '09:00', '20:00');
INSERT INTO rooms (id, branch_id, name, capacity) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'QC Room 1', 1),
  ('c0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'QC Room 2', 2),
  ('c0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000001', 'QC Room 3', 1);
INSERT INTO services (id, name, duration_minutes, price_npr, category, org_id) VALUES
  ('f0000000-0000-0000-0000-000000000001', 'QC Spa Ritual', 60, 3000, 'Spa', '00000000-0000-0000-0000-000000000001'),
  ('4286f5bf-a02c-415d-9dd3-2f02fa107a91', 'QC Massage', 60, 3200, 'Massage', '00000000-0000-0000-0000-000000000001'),
  ('30545e06-6002-45d8-9e1f-a2feb1d7dfdc', 'QC Manicure', 45, 1500, 'Nails', 'ef1cecbb-ccf3-4029-b2c6-f6e716eecc6a'),
  ('9a5495fb-d730-491e-9949-e4babe483eb8', 'QC Pedicure', 60, 2000, 'Nails', 'ef1cecbb-ccf3-4029-b2c6-f6e716eecc6a'),
  ('4ef5f879-b61e-42bf-bd2c-8534f8520e13', 'QC Deluxe Manicure', 60, 2300, 'Nails', 'ef1cecbb-ccf3-4029-b2c6-f6e716eecc6a');

-- logins: auth row first (users.id references it)
INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-0000-0000-0000000000a1', 'admin@smoke.test'), ('b983e8da-36b6-401c-bfdf-120c4dfb344c', 'manager@smoke.test'),
  ('a0000000-0000-0000-0000-0000000000a2', 'staff@smoke.test'), ('a0000000-0000-0000-0000-0000000000a3', 'off@smoke.test'),
  ('0cd6e34d-2e77-4eeb-8579-8456dc124741', 'restricted@smoke.test'), ('e83b61fd-ed63-44c8-b249-e559943998bb', 'viewer@smoke.test'),
  ('a578cb4d-03da-471a-aa1a-deb9716f4600', 'admin@samis-import-qc.test'), ('16fc2919-96fc-43cb-b86a-5f27102e52a1', 'staff@samis-import-qc.test'),
  ('e51fe5e2-b578-4437-85f1-2532ef6d1931', 'restricted@samis-import-qc.test');
INSERT INTO users (id, email, full_name, role, org_id, branch_id, login_access, calendar_visibility)
SELECT a.id, a.email, 'QC ' || split_part(a.email, '@', 1), r::user_role,
       CASE WHEN a.email LIKE '%@smoke.test' THEN '00000000-0000-0000-0000-000000000001' ELSE 'ef1cecbb-ccf3-4029-b2c6-f6e716eecc6a' END::uuid,
       CASE WHEN a.email LIKE '%@smoke.test' THEN 'b0000000-0000-0000-0000-000000000001' ELSE 'c9300f29-4e99-481e-8a67-897e4a463858' END::uuid,
       'email', CASE WHEN a.email = 'restricted@smoke.test' THEN 'own' ELSE 'all' END
FROM auth.users a
CROSS JOIN LATERAL (SELECT CASE split_part(a.email, '@', 1) WHEN 'admin' THEN 'admin' WHEN 'manager' THEN 'manager' WHEN 'viewer' THEN 'admin_viewer' ELSE 'staff' END) x(r)
WHERE a.email LIKE '%@smoke.test' OR a.email LIKE '%@samis-import-qc.test';
INSERT INTO user_branches (user_id, branch_id) VALUES
  ('a0000000-0000-0000-0000-0000000000a1', 'b0000000-0000-0000-0000-000000000001'), ('a0000000-0000-0000-0000-0000000000a2', 'b0000000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-0000000000a3', 'b0000000-0000-0000-0000-000000000001');

INSERT INTO therapists (id, branch_id, name, gender, org_id, user_id, is_service_staff, is_active) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'QC Spa T1', 'Female', '00000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-0000000000a2', true, true),
  ('d0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'QC Spa T2', 'Male',   '00000000-0000-0000-0000-000000000001', NULL, true, true),
  ('d0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000001', 'QC Spa T3', 'Female', '00000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-0000000000a3', true, true),
  ('8f9534ea-406d-5c38-9bf4-4e766dbe3830', 'c9300f29-4e99-481e-8a67-897e4a463858', 'QC Beauty T1', 'Female', 'ef1cecbb-ccf3-4029-b2c6-f6e716eecc6a', NULL, true, true),
  ('27d7c9fd-8296-5563-a0bc-3bbb925b5525', 'c9300f29-4e99-481e-8a67-897e4a463858', 'QC Beauty T2', 'Female', 'ef1cecbb-ccf3-4029-b2c6-f6e716eecc6a', NULL, true, true),
  ('bac7c69d-d761-51d4-ad47-e81306c1aad9', 'c9300f29-4e99-481e-8a67-897e4a463858', 'QC Beauty T3', 'Female', 'ef1cecbb-ccf3-4029-b2c6-f6e716eecc6a', NULL, true, true);
-- service staff lists: every QC Beauty team member is on every QC Beauty service (as locally); QC Spa services have no lists
INSERT INTO service_therapists (service_id, therapist_id)
SELECT s.id, t.id FROM services s JOIN therapists t ON t.org_id = s.org_id WHERE s.org_id = 'ef1cecbb-ccf3-4029-b2c6-f6e716eecc6a';
COMMIT;
