-- ZNLY-523: a signed-in user reads only their own org's branches (migration 488). Scratch database only (scripts/qc-4c.sh).
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO organizations (id, name, code, slug, settings) VALUES
  ('52300000-0000-0000-0000-00000000000a', 'ZZ523 A', 'ZZ523A', 'zz523-a', '{}'::jsonb),
  ('52300000-0000-0000-0000-00000000000b', 'ZZ523 B', 'ZZ523B', 'zz523-b', '{}'::jsonb);
INSERT INTO branches (id, name, org_id, is_active) VALUES
  ('52300000-0000-0000-0000-0000000000a1', 'ZZ523 A1', '52300000-0000-0000-0000-00000000000a', true),
  ('52300000-0000-0000-0000-0000000000a2', 'ZZ523 A2', '52300000-0000-0000-0000-00000000000a', true),
  ('52300000-0000-0000-0000-0000000000b1', 'ZZ523 B1', '52300000-0000-0000-0000-00000000000b', true);
INSERT INTO auth.users (id, email) VALUES ('52300000-0000-0000-0000-000000000101', 'zz523-admin@example.test'), ('52300000-0000-0000-0000-000000000102', 'zz523-staff@example.test');
INSERT INTO auth.users (id, email) VALUES ('52300000-0000-0000-0000-0000000000c1', 'zz523-cust@example.test');
INSERT INTO customer_accounts (org_id, auth_user_id, email, full_name) VALUES ('52300000-0000-0000-0000-00000000000a', '52300000-0000-0000-0000-0000000000c1', 'zz523-cust@example.test', 'ZZ523 Cust');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access) VALUES
  ('52300000-0000-0000-0000-000000000101', 'zz523-admin@example.test', 'ZZ523 Admin', 'admin', '52300000-0000-0000-0000-0000000000a1', '52300000-0000-0000-0000-00000000000a', 'email'),
  ('52300000-0000-0000-0000-000000000102', 'zz523-staff@example.test', 'ZZ523 Staff', 'staff', '52300000-0000-0000-0000-0000000000a1', '52300000-0000-0000-0000-00000000000a', 'email');
COMMIT;

DO $$
DECLARE n int; m int; uid text;
BEGIN
  FOREACH uid IN ARRAY ARRAY['52300000-0000-0000-0000-000000000101', '52300000-0000-0000-0000-000000000102'] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM branches WHERE org_id = '52300000-0000-0000-0000-00000000000a';
    SELECT count(*) INTO m FROM branches WHERE org_id <> '52300000-0000-0000-0000-00000000000a';
    RESET ROLE;
    ASSERT n = 2, 'own org rows for ' || uid || ' = ' || n;
    ASSERT m = 0, 'other orgs rows for ' || uid || ' = ' || m;
  END LOOP;
  -- a customer account still reads its own org's active branches, and nothing else
  PERFORM set_config('request.jwt.claims', '{"sub":"52300000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM branches WHERE org_id::text LIKE '52300000-%';
  RESET ROLE;
  ASSERT n = 2, 'customer sees own org active branches ' || n;
  -- the anon booking path is untouched
  SET LOCAL ROLE anon;
  SELECT count(*) INTO n FROM branches WHERE id = '52300000-0000-0000-0000-0000000000b1' AND is_active;
  RESET ROLE;
  ASSERT n = 1, 'anon still reads an active branch';
  RAISE NOTICE 'znly-523 passed';
END $$;
-- clean up
DELETE FROM customer_accounts WHERE org_id::text LIKE '52300000-%'; DELETE FROM users WHERE id::text LIKE '52300000-%'; DELETE FROM auth.users WHERE id::text LIKE '52300000-%';
DELETE FROM branches WHERE org_id::text LIKE '52300000-%'; DELETE FROM organizations WHERE id::text LIKE '52300000-%';
