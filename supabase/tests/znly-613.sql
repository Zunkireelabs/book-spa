-- ZNLY-613 (migration 490): public_branches(slug, branch) + the online-capacity trigger as SECURITY DEFINER. Scratch DB only (scripts/qc-4c.sh); ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO organizations (id, name, code, slug, settings, is_active) VALUES
  ('61300000-0000-0000-0000-00000000000a', 'ZZ613 A', 'ZZ613A', 'zz613-a', '{}'::jsonb, true),
  ('61300000-0000-0000-0000-00000000000b', 'ZZ613 B', 'ZZ613B', 'zz613-b', '{}'::jsonb, true),
  ('61300000-0000-0000-0000-00000000000c', 'ZZ613 C', 'ZZ613C', 'zz613-c', '{}'::jsonb, false);
INSERT INTO branches (id, name, org_id, is_active, online_booking_capacity) VALUES
  ('61300000-0000-0000-0000-0000000000a1', 'ZZ613 A1', '61300000-0000-0000-0000-00000000000a', true, 1),
  ('61300000-0000-0000-0000-0000000000a2', 'ZZ613 A2', '61300000-0000-0000-0000-00000000000a', true, NULL),
  ('61300000-0000-0000-0000-0000000000a3', 'ZZ613 A3 closed', '61300000-0000-0000-0000-00000000000a', false, NULL),
  ('61300000-0000-0000-0000-0000000000b1', 'ZZ613 B1', '61300000-0000-0000-0000-00000000000b', true, NULL),
  ('61300000-0000-0000-0000-0000000000c1', 'ZZ613 C1', '61300000-0000-0000-0000-00000000000c', true, NULL);
INSERT INTO rooms (id, branch_id, name, capacity) VALUES ('61300000-0000-0000-0000-0000000e0001', '61300000-0000-0000-0000-0000000000a1', 'ZZ613 Room', 5);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id) VALUES ('61300000-0000-0000-0000-0000000f0001', 'ZZ613 Massage', 60, 1000, '61300000-0000-0000-0000-00000000000a');

DO $$
DECLARE n int; m int; ids uuid[]; ok boolean;
BEGIN
  SET LOCAL ROLE anon;
  -- slug A: only A's active branches
  SELECT count(*), count(*) FILTER (WHERE id::text NOT LIKE '61300000-0000-0000-0000-0000000000a%') INTO n, m FROM public_branches('zz613-a');
  ASSERT n = 2 AND m = 0, 'slug A returns 2 own branches, got ' || n || ' / foreign ' || m;
  SELECT count(*) INTO n FROM public_branches('zz613-b');            ASSERT n = 1, 'slug B returns its 1 branch, got ' || n;
  SELECT count(*) INTO n FROM public_branches('no-such-org');        ASSERT n = 0, 'unknown slug returns nothing';
  SELECT count(*) INTO n FROM public_branches('zz613-c');            ASSERT n = 0, 'inactive org returns nothing';
  SELECT count(*) INTO n FROM public_branches(NULL);                 ASSERT n = 0, 'NULL slug returns nothing';
  -- by id: active branch of the named org only
  SELECT count(*) INTO n FROM public_branches('zz613-a', '61300000-0000-0000-0000-0000000000a1');  ASSERT n = 1, 'by id: own active branch';
  SELECT count(*) INTO n FROM public_branches('zz613-a', '61300000-0000-0000-0000-0000000000b1');  ASSERT n = 0, 'by id: another org''s branch via slug A returns nothing';
  SELECT count(*) INTO n FROM public_branches('zz613-a', '61300000-0000-0000-0000-0000000000a3');  ASSERT n = 0, 'by id: inactive branch returns nothing';
  SELECT count(*) INTO n FROM public_branches('zz613-c', '61300000-0000-0000-0000-0000000000c1');  ASSERT n = 0, 'by id: branch of an inactive org returns nothing';
  -- public columns only (no org_id and nothing internal)
  SELECT array_agg(a.attname ORDER BY a.attnum) FILTER (WHERE a.attname IN ('org_id','timezone','late_grace_minutes','open_checkout_hours','expect_check_in')) IS NULL INTO ok
    FROM pg_proc p, LATERAL unnest(p.proargnames, p.proargmodes) WITH ORDINALITY u(nm, md, i) JOIN pg_attribute a ON a.attname = u.nm AND a.attrelid = 'branches'::regclass AND u.md = 't'
    WHERE p.proname = 'public_branches';
  ASSERT ok, 'public_branches exposes an internal column';
  RESET ROLE;
  -- the live bug: a user signed in to org A opens org B's public page and still gets B's active branches
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', '{"sub":"61300000-0000-0000-0000-0000000a0001","role":"authenticated"}', true);
  SELECT count(*) INTO n FROM public_branches('zz613-b');
  ASSERT n = 1, 'signed in to another org still gets org B''s branches, got ' || n;
  RESET ROLE;
  -- a signed-out caller and a signed-in one both may execute it; PUBLIC may not beyond that
  ASSERT has_function_privilege('anon', 'public.public_branches(text,uuid)', 'EXECUTE') AND has_function_privilege('authenticated', 'public.public_branches(text,uuid)', 'EXECUTE'), 'anon and authenticated execute';
  ASSERT (SELECT prosecdef FROM pg_proc WHERE proname = 'check_branch_online_capacity'), 'capacity trigger is SECURITY DEFINER';
  RAISE NOTICE 'znly-613 rpc part passed';
END $$;

-- The online cap still blocks with the definer change, even when anon has NO read on branches (the step-2 state, simulated here and rolled back).
DROP POLICY IF EXISTS "Anonymous can read active branches" ON branches;
DROP POLICY IF EXISTS "Public can read active branches" ON branches;
DO $$
DECLARE n int;
BEGIN
  SET LOCAL ROLE anon;
  SELECT count(*) INTO n FROM branches WHERE org_id::text LIKE '61300000-%';
  ASSERT n = 0, 'simulated step 2: anon sees no branch rows, got ' || n;
  INSERT INTO bookings (id, branch_id, room_id, service_id, service_duration_snapshot, service_price_snapshot, service_name_snapshot, customer_name, customer_phone, therapist_id, date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, status)
  VALUES ('61300000-0000-0000-0000-0000000b0001', '61300000-0000-0000-0000-0000000000a1', '61300000-0000-0000-0000-0000000e0001', '61300000-0000-0000-0000-0000000f0001', 60, 1000, 'ZZ613 Massage', 'Online One', '+9779801613001', NULL, CURRENT_DATE + 1, '10:00', '11:00', (CURRENT_DATE + 1 + time '10:00') AT TIME ZONE 'Asia/Kathmandu', (CURRENT_DATE + 1 + time '11:00') AT TIME ZONE 'Asia/Kathmandu', 1000, 1000, 'Pending');
  BEGIN
    INSERT INTO bookings (id, branch_id, room_id, service_id, service_duration_snapshot, service_price_snapshot, service_name_snapshot, customer_name, customer_phone, therapist_id, date, start_time, end_time, start_datetime, end_datetime, base_amount, final_amount, status)
    VALUES ('61300000-0000-0000-0000-0000000b0002', '61300000-0000-0000-0000-0000000000a1', '61300000-0000-0000-0000-0000000e0001', '61300000-0000-0000-0000-0000000f0001', 60, 1000, 'ZZ613 Massage', 'Online Two', '+9779801613002', NULL, CURRENT_DATE + 1, '10:00', '11:00', (CURRENT_DATE + 1 + time '10:00') AT TIME ZONE 'Asia/Kathmandu', (CURRENT_DATE + 1 + time '11:00') AT TIME ZONE 'Asia/Kathmandu', 1000, 1000, 'Pending');
    RAISE EXCEPTION 'second online booking was accepted: the cap did not block';
  EXCEPTION WHEN SQLSTATE 'P0005' THEN NULL;
  END;
  RESET ROLE;
  RAISE NOTICE 'ZNLY-613 PASSED';
END $$;
ROLLBACK;
