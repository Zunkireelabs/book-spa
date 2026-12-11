-- ZNLY-512 (migration 491): the waitlist through waitlist_entries_safe for hidden-details logins. Scratch DB only (scripts/qc-4c.sh); ROLLS BACK.
-- Logins: 01 staff, no customer details · 02 staff, own-only but sees details · 03 normal staff · 04 manager · 05 staff of ANOTHER branch, no details.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO organizations (id, name, code, slug, settings) VALUES ('51200000-0000-0000-0000-00000000000a', 'ZZ512 Org', 'ZZ512A', 'zz512-org', '{}'::jsonb);
INSERT INTO branches (id, name, org_id) VALUES
  ('51200000-0000-0000-0000-0000000000a1', 'ZZ512 Branch', '51200000-0000-0000-0000-00000000000a'),
  ('51200000-0000-0000-0000-0000000000a2', 'ZZ512 Other',  '51200000-0000-0000-0000-00000000000a');
INSERT INTO auth.users (id, email) SELECT ('51200000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'zz512-u' || n || '@example.test' FROM generate_series(1, 5) n;
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, can_view_customer_details, can_view_prices)
SELECT ('51200000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'zz512-u' || n || '@example.test', 'ZZ512 U' || n,
       (CASE n WHEN 4 THEN 'manager' ELSE 'staff' END)::user_role,
       (CASE n WHEN 5 THEN '51200000-0000-0000-0000-0000000000a2' ELSE '51200000-0000-0000-0000-0000000000a1' END)::uuid,
       '51200000-0000-0000-0000-00000000000a', 'email', CASE n WHEN 2 THEN 'own' ELSE 'all' END, n NOT IN (1, 5), true
FROM generate_series(1, 5) n;
INSERT INTO waitlist_entries (id, org_id, branch_id, customer_name, customer_phone, notes) VALUES
  ('51200000-0000-0000-0000-0000000e0001', '51200000-0000-0000-0000-00000000000a', '51200000-0000-0000-0000-0000000000a1', 'Anisha Thakuri', '+9779801000001', 'Call after 5'),
  ('51200000-0000-0000-0000-0000000e0002', '51200000-0000-0000-0000-00000000000a', '51200000-0000-0000-0000-0000000000a1', 'Bikash Gurung',  '9801000002', NULL);

CREATE OR REPLACE FUNCTION pg_temp.as_login(n int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM set_config('request.jwt.claims', json_build_object('sub', ('51200000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0')), 'role', 'authenticated')::text, true); END $$;

SELECT pg_temp.as_login(1);
SET LOCAL ROLE authenticated;
DO $$
DECLARE n int; r record;
BEGIN
  SELECT count(*) INTO n FROM waitlist_entries;          ASSERT n = 0, 'W1 base waitlist hidden from a no-details login, got ' || n;
  SELECT count(*) INTO n FROM waitlist_entries_safe;     ASSERT n = 2, 'W2 the branch waitlist via the view, got ' || n;
  SELECT count(*) INTO n FROM waitlist_entries_safe WHERE customer_name ~ '(Thakuri|Gurung)' OR customer_phone ~ '9801000' OR notes IS NOT NULL;
  ASSERT n = 0, 'W3 no surname, full phone or notes';
  SELECT * INTO r FROM waitlist_entries_safe WHERE id = '51200000-0000-0000-0000-0000000e0001';
  ASSERT r.customer_name = 'Anisha T.' AND r.customer_phone = '98•••••001', 'W4 same masks as customers_safe: ' || r.customer_name || ' ' || r.customer_phone;
  -- edit through the RPC, sending back what the form showed: the real name/phone/notes survive, the real change lands
  PERFORM restricted_update_waitlist_entry('51200000-0000-0000-0000-0000000e0001',
    '{"customer_name":"Anisha T.","customer_phone":"98•••••001","notes":null,"preferred_date":"2026-12-24"}'::jsonb);
  -- new text from a no-details login is added to the hidden notes, never replaces them
  PERFORM restricted_update_waitlist_entry('51200000-0000-0000-0000-0000000e0001', '{"notes":"prefers Sita"}'::jsonb);
  -- (b) a REAL new number with the same mask as the old one (98•••••002) is saved, not dropped
  PERFORM restricted_update_waitlist_entry('51200000-0000-0000-0000-0000000e0002', '{"customer_phone":"+9779841234002"}'::jsonb);
  -- a name the caller really typed is written
  PERFORM restricted_update_waitlist_entry('51200000-0000-0000-0000-0000000e0002', '{"customer_name":"Bikash Gurung Jr"}'::jsonb);
  BEGIN PERFORM restricted_update_waitlist_entry('51200000-0000-0000-0000-0000000e0002', '{"customer_name":"  "}'::jsonb); ASSERT false, 'W5 blank name refused';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM restricted_update_waitlist_entry('51200000-0000-0000-0000-0000000e0002', '{"status":"removed"}'::jsonb);
  SELECT count(*) INTO n FROM waitlist_entries_safe WHERE status = 'waiting'; ASSERT n = 1, 'W6 removed through the RPC, got ' || n;
  -- a plain INSERT (no RETURNING) still works for this login
  INSERT INTO waitlist_entries (org_id, branch_id, customer_name) VALUES ('51200000-0000-0000-0000-00000000000a', '51200000-0000-0000-0000-0000000000a1', 'Chandra Lama');
  SELECT count(*) INTO n FROM waitlist_entries_safe WHERE customer_name = 'Chandra L.'; ASSERT n = 1, 'W7 new entry added and shown masked';
END $$;
RESET ROLE;
DO $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM waitlist_entries WHERE id = '51200000-0000-0000-0000-0000000e0001';
  ASSERT r.customer_name = 'Anisha Thakuri' AND r.customer_phone = '+9779801000001', 'W8 masked values never written back: ' || r.customer_name || ' ' || r.customer_phone;
  ASSERT r.notes = E'Call after 5\nprefers Sita', 'W9 notes appended: ' || coalesce(r.notes, 'null');
  ASSERT r.preferred_date = '2026-12-24', 'W10 the real edit landed';
  SELECT * INTO r FROM waitlist_entries WHERE id = '51200000-0000-0000-0000-0000000e0002';
  ASSERT r.customer_name = 'Bikash Gurung Jr' AND r.status = 'removed' AND r.removed_at IS NOT NULL
         AND r.removed_by = '51200000-0000-0000-0000-000000000101', 'W11 typed name written; removal stamped';
  ASSERT r.customer_phone = '+9779841234002', 'W11b a real number with the same mask is saved: ' || coalesce(r.customer_phone, 'null');
END $$;

SELECT pg_temp.as_login(5);   -- no details, other branch
SET LOCAL ROLE authenticated;
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM waitlist_entries_safe;     ASSERT n = 0, 'W12 the view keeps branch isolation, got ' || n;
  BEGIN PERFORM restricted_update_waitlist_entry('51200000-0000-0000-0000-0000000e0001', '{"status":"removed"}'::jsonb); ASSERT false, 'W13 other branch write refused';
  EXCEPTION WHEN no_data_found THEN NULL; END;
END $$;
RESET ROLE;

SELECT pg_temp.as_login(2);   -- own-only, sees details: unchanged
SET LOCAL ROLE authenticated;
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM waitlist_entries WHERE customer_name = 'Anisha Thakuri'; ASSERT n = 1, 'W14 own-only with details still reads the base table';
  SELECT count(*) INTO n FROM waitlist_entries_safe WHERE customer_name = 'Anisha Thakuri' AND customer_phone = '+9779801000001'; ASSERT n = 1, 'W15 and the view unmasked';
  PERFORM restricted_update_waitlist_entry('51200000-0000-0000-0000-0000000e0001', '{"customer_phone":"+9779801999999"}'::jsonb);
  SELECT count(*) INTO n FROM waitlist_entries WHERE customer_phone = '+9779801999999'; ASSERT n = 1, 'W16 a details login edits the phone through the RPC';
END $$;
RESET ROLE;

SELECT pg_temp.as_login(4);   -- manager: full rows, both ways
SET LOCAL ROLE authenticated;
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM waitlist_entries WHERE customer_name ~ '(Thakuri|Gurung|Lama)'; ASSERT n = 3, 'W17 manager reads full base rows, got ' || n;
  SELECT count(*) INTO n FROM waitlist_entries_safe WHERE notes IS NOT NULL AND customer_name = 'Anisha Thakuri'; ASSERT n = 1, 'W18 manager sees notes and names via the view';
END $$;
RESET ROLE;
SELECT pg_temp.as_login(1);   -- the view is read-only for everyone: a definer view would write as its owner, past RLS
SET LOCAL ROLE authenticated;
DO $$
DECLARE n int;
BEGIN
  BEGIN DELETE FROM waitlist_entries_safe; ASSERT false, 'W19 view DELETE must be refused'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE waitlist_entries_safe SET status = 'removed'; ASSERT false, 'W20 view UPDATE must be refused'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN INSERT INTO waitlist_entries_safe (org_id, branch_id) VALUES ('51200000-0000-0000-0000-00000000000a', '51200000-0000-0000-0000-0000000000a2'); ASSERT false, 'W21 view INSERT must be refused'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN ASSERT (SELECT count(*) FROM waitlist_entries) = 3, 'W22 nothing was deleted'; END $$;
\echo 'ZNLY-512 ALL PASSED'
ROLLBACK;
