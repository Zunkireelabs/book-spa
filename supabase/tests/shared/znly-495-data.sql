-- ZNLY-495: made-up rows the znly-495-*.sql tests need to bite on an EMPTY database (CI builds one; the local QC database already has plenty).
-- \ir'd INSIDE each test's transaction (it rolls back with the test), so no other test ever sees it. MADE-UP DATA ONLY: invented names, phones, amounts.
-- The booking blocks are skipped when the branch already holds real-looking QC data (the local database: its slots would collide). Needs supabase/tests/fixtures/qc-tenants.sql (the two QC tenants, their branches, services, logins and team). Locally the extra rows are harmless
-- (the tests compare the screens to plain queries over whatever is there); the team members are only added when the QC tenant lacks them.
--   Smoke branch (QC Spa Main): 80 bookings 16-29 Nov 2026 + 6 recent ones for Asha, every status, walk-ins, paid / owed, three team members, 40 customers
--   QC Beauty Main:             700 bookings (560 Completed, so a filtered "done" list is past the 500-row page cap), 40 customers
--   plus the extra team members the home-branch twin test counts, and one product sale to copy.
SET LOCAL session_replication_role = replica;

-- team: the names znly-495-staff-profile.sql moves between branches, plus a few more so "every therapist x instant" is > 5,000 pairs
INSERT INTO public.therapists (id, branch_id, name, gender, org_id, is_service_staff, is_active)
SELECT gen_random_uuid(), 'b0000000-0000-0000-0000-000000000001', v.nm, 'Female', '00000000-0000-0000-0000-000000000001', true, true
  FROM (VALUES ('Hari B.'), ('Mala T.'), ('Nima S.'), ('Pooja R.'), ('Sita G.'), ('Ram K.'), ('Gita L.'), ('Dev P.')) v(nm)
 WHERE NOT EXISTS (SELECT 1 FROM public.therapists t WHERE t.name = v.nm AND t.org_id = '00000000-0000-0000-0000-000000000001');

-- customers: 40 per branch (made-up names, phones 98049xxxxx)
INSERT INTO public.customers (id, org_id, branch_id, full_name, phone, email, created_at)
SELECT gen_random_uuid(), b.org, b.br, 'Zz495 ' || b.tag || ' Customer ' || g, '98049' || b.idx || lpad(g::text, 4, '0'),
       CASE WHEN g % 2 = 0 THEN 'zz495-' || b.idx || '-' || g || '@example.test' END, '2026-10-01 10:00+05:45'::timestamptz + (g || ' days')::interval
  FROM (VALUES ('00000000-0000-0000-0000-000000000001'::uuid, 'b0000000-0000-0000-0000-000000000001'::uuid, 'Spa', 1),
               ('ef1cecbb-ccf3-4029-b2c6-f6e716eecc6a', 'c9300f29-4e99-481e-8a67-897e4a463858', 'Beauty', 2)) b(org, br, tag, idx), generate_series(1, 40) g;

-- Smoke branch bookings. Status by n % 10: 0,1,9 Completed + paid; 2,3 Completed + owed; 4 In-Progress; 5 Confirmed; 6 Pending; 7 Cancelled; 8 No Show.
-- Dates: past statuses 16-23 Nov (the 19-22 window is inside), Confirmed / Pending on or after the fixed "today" 2026-12-05. Staff rotate over the three
-- spa team members (the third is the own-only login's), every 7th is a walk-in, every 11th carries a 10 % discount.
CREATE TEMP TABLE zz495_c AS SELECT id, row_number() OVER (ORDER BY phone) AS rn FROM public.customers WHERE full_name LIKE 'Zz495 Spa Customer %';
CREATE TEMP TABLE zz495_b AS
SELECT gen_random_uuid() AS id, 'BK-ZZ-495-S-' || n AS booking_number, n,
       (n % 10) AS k,
       CASE WHEN n % 10 IN (5, 6) THEN '2026-12-05'::date + (n % 6) ELSE '2026-11-16'::date + ((n - 1) % 8) END AS d,
       make_time(9 + ((n - 1) / 24) % 8, 0, 0) AS st
  FROM generate_series(1, 80) n WHERE (SELECT count(*) FROM public.bookings WHERE branch_id = 'b0000000-0000-0000-0000-000000000001') < 50;
INSERT INTO public.bookings (id, booking_number, branch_id, service_id, therapist_id, customer_id, customer_name, customer_email, customer_phone, date, start_time, end_time, start_datetime, end_datetime,
  status, payment_status, base_amount, discount_amount, final_amount, discount_status, service_name_snapshot, service_duration_snapshot, service_price_snapshot, therapist_name_snapshot,
  is_walk_in, is_locked, created_at)
SELECT b.id, b.booking_number, 'b0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001',
       (ARRAY['d0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000003'])[1 + (b.n - 1) % 3]::uuid,
       c.id, 'Zz495 Spa Customer ' || c.rn, CASE WHEN c.rn % 2 = 0 THEN 'zz495-1-' || c.rn || '@example.test' END, '98049' || '1' || lpad(c.rn::text, 4, '0'),
       b.d, b.st, b.st + interval '1 hour', (b.d + b.st) AT TIME ZONE 'Asia/Kathmandu', (b.d + b.st + interval '1 hour') AT TIME ZONE 'Asia/Kathmandu',
       (CASE b.k WHEN 0 THEN 'Completed' WHEN 1 THEN 'Completed' WHEN 9 THEN 'Completed' WHEN 2 THEN 'Completed' WHEN 3 THEN 'Completed' WHEN 4 THEN 'In-Progress'
                 WHEN 5 THEN 'Confirmed' WHEN 6 THEN 'Pending' WHEN 7 THEN 'Cancelled' ELSE 'No Show' END)::booking_status,
       CASE WHEN b.k IN (0, 1, 9) THEN 'paid' ELSE 'unpaid' END,
       3000, CASE WHEN b.n % 11 = 0 THEN 300 ELSE 0 END, 3000 - CASE WHEN b.n % 11 = 0 THEN 300 ELSE 0 END, 'none', 'QC Spa Ritual', 60, 3000,
       (ARRAY['Asha Smoke', 'Bikash Smoke', 'Chandra Smoke'])[1 + (b.n - 1) % 3], b.n % 7 = 0, false, '2026-11-10 10:00+05:45'
  FROM zz495_b b JOIN zz495_c c ON c.rn = 1 + b.n % 40;
-- the paid ones are paid in full (cash)
INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by)
SELECT id, final_amount, 'cash', 'a0000000-0000-0000-0000-0000000000a1' FROM public.bookings WHERE booking_number LIKE 'BK-ZZ-495-S-%' AND payment_status = 'paid';

-- recent work for Asha (the staff profile's 90-day services tab counts from the real "now")
INSERT INTO public.bookings (id, booking_number, branch_id, service_id, therapist_id, customer_name, date, start_time, end_time, start_datetime, end_datetime, status, payment_status,
  base_amount, discount_amount, final_amount, discount_status, service_name_snapshot, service_duration_snapshot, service_price_snapshot, therapist_name_snapshot, is_locked)
SELECT gen_random_uuid(), 'BK-ZZ-495-R-' || g, 'b0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', 'Zz495 Recent ' || g,
       d, '11:00', '12:00', (d + time '11:00') AT TIME ZONE 'Asia/Kathmandu', (d + time '12:00') AT TIME ZONE 'Asia/Kathmandu', 'Completed', 'unpaid', 3000, 0, 3000, 'none', 'QC Spa Ritual', 60, 3000, 'Asha Smoke', false
  FROM (SELECT g, ((now() AT TIME ZONE 'Asia/Kathmandu')::date - g) AS d FROM generate_series(1, 6) g) x
 WHERE (SELECT count(*) FROM public.bookings WHERE branch_id = 'b0000000-0000-0000-0000-000000000001') < 50;

-- QC Beauty: 700 bookings, 10 % Cancelled, 10 % Confirmed, the rest (560) Completed; spread over 2026 so no day is crowded
CREATE TEMP TABLE zz495_lc AS SELECT id, row_number() OVER (ORDER BY phone) AS rn FROM public.customers WHERE full_name LIKE 'Zz495 Beauty Customer %';
INSERT INTO public.bookings (id, booking_number, branch_id, service_id, therapist_id, customer_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime,
  status, payment_status, base_amount, discount_amount, final_amount, discount_status, service_name_snapshot, service_duration_snapshot, service_price_snapshot, therapist_name_snapshot,
  is_walk_in, is_locked, created_at)
SELECT gen_random_uuid(), 'BK-ZZ-495-L-' || n, 'c9300f29-4e99-481e-8a67-897e4a463858',
       (ARRAY['30545e06-6002-45d8-9e1f-a2feb1d7dfdc', '9a5495fb-d730-491e-9949-e4babe483eb8', '4ef5f879-b61e-42bf-bd2c-8534f8520e13'])[1 + n % 3]::uuid,
       (ARRAY['8f9534ea-406d-5c38-9bf4-4e766dbe3830', '27d7c9fd-8296-5563-a0bc-3bbb925b5525', 'bac7c69d-d761-51d4-ad47-e81306c1aad9'])[1 + n % 3]::uuid,
       c.id, 'Zz495 Beauty Customer ' || c.rn, '98049' || '2' || lpad(c.rn::text, 4, '0'),
       d, make_time(9 + (n % 9), 0, 0), make_time(10 + (n % 9), 0, 0), (d + make_time(9 + (n % 9), 0, 0)) AT TIME ZONE 'Asia/Kathmandu', (d + make_time(10 + (n % 9), 0, 0)) AT TIME ZONE 'Asia/Kathmandu',
       (CASE n % 10 WHEN 0 THEN 'Cancelled' WHEN 1 THEN 'Confirmed' ELSE 'Completed' END)::booking_status, CASE WHEN n % 10 IN (0, 1) THEN 'unpaid' ELSE 'paid' END,
       2000, 0, 2000, 'none', 'QC Beauty service', 60, 2000, 'QC Beauty T' || (1 + n % 3), n % 13 = 0, false, '2026-01-01 10:00+05:45'
  FROM (SELECT n, ('2026-01-01'::date + (n % 330)) AS d FROM generate_series(1, 700) n) x JOIN zz495_lc c ON c.rn = 1 + x.n % 40
 WHERE (SELECT count(*) FROM public.bookings WHERE branch_id = 'c9300f29-4e99-481e-8a67-897e4a463858') < 600;
INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by)
SELECT id, final_amount, 'cash', 'a578cb4d-03da-471a-aa1a-deb9716f4600' FROM public.bookings WHERE booking_number LIKE 'BK-ZZ-495-L-%' AND payment_status = 'paid';

-- one product sale in the Smoke branch for znly-495-staff-profile-fixtures.sql to copy (only when the branch has none)
INSERT INTO public.products (id, org_id, name, price_npr)
SELECT 'cc000000-0000-0000-0000-000000000495', '00000000-0000-0000-0000-000000000001', 'QC Oil', 500
 WHERE NOT EXISTS (SELECT 1 FROM public.product_sales WHERE branch_id = 'b0000000-0000-0000-0000-000000000001');
INSERT INTO public.product_sales (org_id, branch_id, product_id, product_name, quantity, unit_price_npr, total_amount, payment_mode, sold_by)
SELECT '00000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'cc000000-0000-0000-0000-000000000495', 'QC Oil', 1, 500, 500, 'cash', 'a0000000-0000-0000-0000-0000000000a1'
 WHERE NOT EXISTS (SELECT 1 FROM public.product_sales WHERE branch_id = 'b0000000-0000-0000-0000-000000000001');

-- the three spa team members carry the names the staff profile tests match referrals by ("Asha Smoke" ...); locally they already do
UPDATE public.therapists t SET name = v.nm FROM (VALUES ('d0000000-0000-0000-0000-000000000001'::uuid, 'Asha Smoke'), ('d0000000-0000-0000-0000-000000000002', 'Bikash Smoke'),
  ('d0000000-0000-0000-0000-000000000003', 'Chandra Smoke')) v(id, nm) WHERE t.id = v.id AND t.name <> v.nm;

-- a third tenant (the tests call its logins *@samis.test): an admin and a plain staff login, 40 customers; only when the database lacks that branch
INSERT INTO public.organizations (id, name, code, slug, industry_type, timezone, currency, settings, enforce_staff_availability, allow_staff_overlap)
SELECT '35000000-0000-0000-0000-000000000495', 'QC Third (test)', 'QCTHIRD', 'qc-third-495', 'beauty', 'Asia/Kathmandu', 'NPR', '{}', false, true
 WHERE NOT EXISTS (SELECT 1 FROM public.branches WHERE id = '352de17a-4a18-459d-8262-607426049f65');
INSERT INTO public.branches (id, name, org_id, open_time, close_time)
SELECT '352de17a-4a18-459d-8262-607426049f65', 'QC Third Main', '35000000-0000-0000-0000-000000000495', '09:00', '20:00'
 WHERE NOT EXISTS (SELECT 1 FROM public.branches WHERE id = '352de17a-4a18-459d-8262-607426049f65');
INSERT INTO auth.users (id, email)
SELECT v.id, v.em FROM (VALUES ('35000000-0000-0000-0000-0000000000a1'::uuid, 'admin@samis.test'), ('35000000-0000-0000-0000-0000000000a2', 'nopin@samis.test')) v(id, em)
 WHERE NOT EXISTS (SELECT 1 FROM auth.users a WHERE a.email = v.em);
INSERT INTO public.users (id, email, full_name, role, org_id, branch_id, login_access, calendar_visibility)
SELECT a.id, a.email, 'QC ' || split_part(a.email, '@', 1), (CASE a.email WHEN 'admin@samis.test' THEN 'admin' ELSE 'staff' END)::user_role,
       b.org_id, b.id, 'email', 'all'
  FROM auth.users a, public.branches b
 WHERE b.id = '352de17a-4a18-459d-8262-607426049f65' AND a.email IN ('admin@samis.test', 'nopin@samis.test') AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = a.id);
INSERT INTO public.customers (id, org_id, branch_id, full_name, phone, created_at)
SELECT gen_random_uuid(), b.org_id, b.id, 'Zz495 Third Customer ' || g, '98049' || '3' || lpad(g::text, 4, '0'), '2026-10-01 10:00+05:45'::timestamptz + (g || ' days')::interval
  FROM public.branches b, generate_series(1, 40) g WHERE b.id = '352de17a-4a18-459d-8262-607426049f65';

DROP TABLE zz495_c, zz495_lc, zz495_b;
SET LOCAL session_replication_role = origin;
