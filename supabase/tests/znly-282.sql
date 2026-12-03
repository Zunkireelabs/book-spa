-- ZNLY-282: 'own_view' is own-only in RLS (migration 404). ROLLS BACK. Own made-up org below (staff linked to a team member, admin,
-- manager). Each case: set the login's calendar_visibility, act as it (`authenticated` + jwt sub), count the bookings it can read (bookings_safe: this login hides customer details, so the base table is closed to it).
\set ON_ERROR_STOP on
BEGIN;
-- own made-up org (the test must not depend on local data): staff linked to T1, admin, manager; T1 has 2 bookings today, T2 has 3
INSERT INTO organizations (id, name, code, slug) VALUES ('28200000-0000-0000-0000-00000000000a', 'ZZ282 Org', 'ZZ282A', 'zz282-org');
INSERT INTO branches (id, name, org_id) VALUES ('28200000-0000-0000-0000-0000000000a1', 'ZZ282 Branch', '28200000-0000-0000-0000-00000000000a');
INSERT INTO auth.users (id, email) VALUES ('28200000-0000-0000-0000-000000000101', 'staff@samis.test'), ('28200000-0000-0000-0000-000000000102', 'admin@samis.test'), ('28200000-0000-0000-0000-000000000103', 'manager@samis.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access) VALUES
  ('28200000-0000-0000-0000-000000000101', 'staff@samis.test', 'ZZ282 staff', 'staff', '28200000-0000-0000-0000-0000000000a1', '28200000-0000-0000-0000-00000000000a', 'email'),
  ('28200000-0000-0000-0000-000000000102', 'admin@samis.test', 'ZZ282 admin', 'admin', '28200000-0000-0000-0000-0000000000a1', '28200000-0000-0000-0000-00000000000a', 'email'),
  ('28200000-0000-0000-0000-000000000103', 'manager@samis.test', 'ZZ282 manager', 'manager', '28200000-0000-0000-0000-0000000000a1', '28200000-0000-0000-0000-00000000000a', 'email');
INSERT INTO therapists (id, branch_id, name, gender, org_id, user_id) VALUES
  ('28200000-0000-0000-0000-0000000a0001', '28200000-0000-0000-0000-0000000000a1', 'ZZ282 T1', 'Female', '28200000-0000-0000-0000-00000000000a', '28200000-0000-0000-0000-000000000101'),
  ('28200000-0000-0000-0000-0000000a0002', '28200000-0000-0000-0000-0000000000a1', 'ZZ282 T2', 'Female', '28200000-0000-0000-0000-00000000000a', NULL);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id) VALUES ('28200000-0000-0000-0000-0000000f0001', 'ZZ282 Massage', 60, 1000, '28200000-0000-0000-0000-00000000000a');
ALTER TABLE bookings DISABLE TRIGGER USER;   -- plain rows; visibility (RLS) is what this test checks
INSERT INTO bookings (branch_id, service_id, service_name_snapshot, service_duration_snapshot, service_price_snapshot, therapist_id, customer_name, customer_phone,
                      date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, status)
SELECT '28200000-0000-0000-0000-0000000000a1', '28200000-0000-0000-0000-0000000f0001', 'ZZ282 Massage', 60, 1000,
       CASE WHEN n <= 2 THEN '28200000-0000-0000-0000-0000000a0001' ELSE '28200000-0000-0000-0000-0000000a0002' END::uuid, 'ZZ282 c' || n, '98000282' || lpad(n::text, 2, '0'),
       d, make_time(9 + n, 0, 0), make_time(10 + n, 0, 0), (d + make_time(9 + n, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', (d + make_time(10 + n, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', 1000, 1000, 'Confirmed'
FROM generate_series(1, 5) n, (SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date AS d) t;
ALTER TABLE bookings ENABLE TRIGGER USER;
CREATE TEMP TABLE seen (who text, vis text, n int);
GRANT ALL ON seen TO authenticated;
CREATE TEMP TABLE ids AS SELECT email, id FROM users WHERE email IN ('staff@samis.test', 'admin@samis.test', 'manager@samis.test');
GRANT SELECT ON ids TO authenticated;

\set ROLE_STAFF  'SELECT set_config(''request.jwt.claims'', json_build_object(''sub'', (SELECT id FROM ids WHERE email = ''staff@samis.test''), ''role'', ''authenticated'')::text, true)'
\set ROLE_ADMIN  'SELECT set_config(''request.jwt.claims'', json_build_object(''sub'', (SELECT id FROM ids WHERE email = ''admin@samis.test''), ''role'', ''authenticated'')::text, true)'
\set ROLE_MGR    'SELECT set_config(''request.jwt.claims'', json_build_object(''sub'', (SELECT id FROM ids WHERE email = ''manager@samis.test''), ''role'', ''authenticated'')::text, true)'

-- staff: all, own, own_view, all_view
UPDATE users SET calendar_visibility = 'all' WHERE email = 'staff@samis.test';
:ROLE_STAFF \gset
SET LOCAL ROLE authenticated; INSERT INTO seen SELECT 'staff', 'all', count(*) FROM bookings_safe; RESET ROLE;
UPDATE users SET calendar_visibility = 'own' WHERE email = 'staff@samis.test';
SET LOCAL ROLE authenticated; INSERT INTO seen SELECT 'staff', 'own', count(*) FROM bookings_safe; RESET ROLE;
UPDATE users SET calendar_visibility = 'own_view' WHERE email = 'staff@samis.test';
SET LOCAL ROLE authenticated; INSERT INTO seen SELECT 'staff', 'own_view', count(*) FROM bookings_safe; RESET ROLE;
UPDATE users SET calendar_visibility = 'all_view' WHERE email = 'staff@samis.test';
SET LOCAL ROLE authenticated; INSERT INTO seen SELECT 'staff', 'all_view', count(*) FROM bookings_safe; RESET ROLE;
-- admin and manager with a stray own_view: never restricted
UPDATE users SET calendar_visibility = 'own_view' WHERE email IN ('admin@samis.test', 'manager@samis.test');
:ROLE_ADMIN \gset
SET LOCAL ROLE authenticated; INSERT INTO seen SELECT 'admin', 'own_view', count(*) FROM bookings_safe; RESET ROLE;
:ROLE_MGR \gset
SET LOCAL ROLE authenticated; INSERT INTO seen SELECT 'manager', 'own_view', count(*) FROM bookings_safe; RESET ROLE;

SELECT * FROM seen ORDER BY who, vis;
DO $$
DECLARE a int; o int; ov int; av int; adm int; mg int;
BEGIN
  SELECT n INTO a  FROM seen WHERE who = 'staff' AND vis = 'all';
  SELECT n INTO o  FROM seen WHERE who = 'staff' AND vis = 'own';
  SELECT n INTO ov FROM seen WHERE who = 'staff' AND vis = 'own_view';
  SELECT n INTO av FROM seen WHERE who = 'staff' AND vis = 'all_view';
  SELECT n INTO adm FROM seen WHERE who = 'admin'; SELECT n INTO mg FROM seen WHERE who = 'manager';
  ASSERT a > 0, 'staff with all must see the branch';
  ASSERT o < a, 'own must see fewer bookings than all';
  ASSERT ov = o, 'own_view must see exactly what own sees';
  ASSERT av = a, 'all_view must see the branch';
  ASSERT adm = a AND mg = a, 'admin and manager are never restricted';
  RAISE NOTICE 'ZNLY-282 ok: all=% own=% own_view=% all_view=% admin=% manager=%', a, o, ov, av, adm, mg;
END $$;
ROLLBACK;
