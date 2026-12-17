-- ZNLY-791 (migration 526): the combo per-component settings (default_timing / default_same_staff / default_same_room) are gone.
--   A the archive table is closed to anon / authenticated   B the columns and the timing CHECK are gone   C set_service_combo_components keeps its signature, ignores the old keys
--   D _public_get_bookable_therapists_impl: a default combo offers the same people as before; every component counts (a former "different staff" one too)
--   E ROLLBACK ROUND TRIP: the rollback script restores the columns, their defaults and CHECK, the old function bodies and the archived values; re-running 526 archives them again
-- Scratch / CI database only. ONE transaction, ROLLS BACK. Last line: FAILS: 0. The rollback / migration scripts are run without their own BEGIN / COMMIT (via sed into /tmp).
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ791c test fixture', true);
CREATE TEMP TABLE res (n text, what text, ok boolean, evidence text);
GRANT ALL ON res TO anon, authenticated;
CREATE FUNCTION pg_temp.rec(p_n text, p_what text, p_ok boolean, p_ev text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN INSERT INTO res VALUES (p_n, p_what, COALESCE(p_ok, false), p_ev); END $$;

INSERT INTO organizations (id, name, code, slug, settings, allow_staff_overlap, enforce_staff_availability) VALUES
  ('79100000-0000-0000-0000-0000000c000a', 'ZZ791c A', 'ZZ791CA', 'zz791c-a', '{}', false, false);
INSERT INTO branches (id, name, org_id, is_active, phone, open_time, close_time) VALUES
  ('79100000-0000-0000-0000-0000000c00a1', 'ZZ791c A1', '79100000-0000-0000-0000-0000000c000a', true, '015550791', '06:00', '23:00');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, is_combo, offer_enabled, price_type, requires_therapist) VALUES
  ('79100000-0000-0000-0000-0000000c0001', 'ZZc step a', 30, 1000, '79100000-0000-0000-0000-0000000c000a', false, false, 'fixed', true),
  ('79100000-0000-0000-0000-0000000c0002', 'ZZc step b', 30, 1000, '79100000-0000-0000-0000-0000000c000a', false, false, 'fixed', true),
  ('79100000-0000-0000-0000-0000000c0003', 'ZZc step c', 30, 1000, '79100000-0000-0000-0000-0000000c000a', false, false, 'fixed', true),
  ('79100000-0000-0000-0000-0000000c00c1', 'ZZc combo a+b', 60, 100, '79100000-0000-0000-0000-0000000c000a', true, false, 'fixed', true),
  ('79100000-0000-0000-0000-0000000c00c2', 'ZZc combo a+c', 60, 100, '79100000-0000-0000-0000-0000000c000a', true, false, 'fixed', true),
  ('79100000-0000-0000-0000-0000000c00c3', 'ZZc combo b+c (set by the RPC)', 60, 100, '79100000-0000-0000-0000-0000000c000a', true, false, 'fixed', true);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('79100000-0000-0000-0000-0000000c0101', '79100000-0000-0000-0000-0000000c00a1', 'ZZc T1', 'Female', '79100000-0000-0000-0000-0000000c000a', true, true, true),
  ('79100000-0000-0000-0000-0000000c0102', '79100000-0000-0000-0000-0000000c00a1', 'ZZc T2', 'Female', '79100000-0000-0000-0000-0000000c000a', true, true, true);
-- T1 does a, b and c; T2 does only a (b and c each have an allow-list at this branch)
INSERT INTO service_therapists (service_id, therapist_id) VALUES
  ('79100000-0000-0000-0000-0000000c0001', '79100000-0000-0000-0000-0000000c0101'), ('79100000-0000-0000-0000-0000000c0001', '79100000-0000-0000-0000-0000000c0102'),
  ('79100000-0000-0000-0000-0000000c0002', '79100000-0000-0000-0000-0000000c0101'), ('79100000-0000-0000-0000-0000000c0003', '79100000-0000-0000-0000-0000000c0101');
INSERT INTO auth.users (id, email) VALUES ('79100000-0000-0000-0000-0000000c0201', 'zz791c-admin@example.test'), ('79100000-0000-0000-0000-0000000c0202', 'zz791c-staff@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('79100000-0000-0000-0000-0000000c0201', 'zz791c-admin@example.test', 'ZZc Admin', 'admin', '79100000-0000-0000-0000-0000000c00a1', '79100000-0000-0000-0000-0000000c000a', 'email', 'all'),
  ('79100000-0000-0000-0000-0000000c0202', 'zz791c-staff@example.test', 'ZZc Staff', 'staff', '79100000-0000-0000-0000-0000000c00a1', '79100000-0000-0000-0000-0000000c000a', 'email', 'all');
INSERT INTO user_branches (user_id, branch_id) VALUES ('79100000-0000-0000-0000-0000000c0201', '79100000-0000-0000-0000-0000000c00a1'), ('79100000-0000-0000-0000-0000000c0202', '79100000-0000-0000-0000-0000000c00a1');
-- combo a+b (default rows) and combo a+c
INSERT INTO combo_package_components (combo_service_id, service_id, display_order) VALUES
  ('79100000-0000-0000-0000-0000000c00c1', '79100000-0000-0000-0000-0000000c0001', 0), ('79100000-0000-0000-0000-0000000c00c1', '79100000-0000-0000-0000-0000000c0002', 1),
  ('79100000-0000-0000-0000-0000000c00c2', '79100000-0000-0000-0000-0000000c0001', 0), ('79100000-0000-0000-0000-0000000c00c2', '79100000-0000-0000-0000-0000000c0003', 1);

CREATE FUNCTION pg_temp.err(p_sql text, p_role text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN EXECUTE p_sql; r := 'OK';
  EXCEPTION WHEN OTHERS THEN r := SQLSTATE || ' ' || SQLERRM; END;
  RESET ROLE; RETURN r;
END $$;
CREATE FUNCTION pg_temp.as_user(p_who uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN PERFORM set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true); END $$;
CREATE FUNCTION pg_temp.bookable(p_services uuid[]) RETURNS text LANGUAGE sql AS
$$ SELECT COALESCE(string_agg(right(id::text, 4), ',' ORDER BY id), '-') FROM public._public_get_bookable_therapists_impl('zz791c-a', '79100000-0000-0000-0000-0000000c00a1', p_services, true) $$;

-- ── A: the archive table is closed ──
DO $$ DECLARE r text; BEGIN
  PERFORM pg_temp.rec('A1', 'the archive table has RLS on', (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.combo_component_defaults_archive'::regclass), '');
  r := pg_temp.err('SELECT count(*) FROM public.combo_component_defaults_archive', 'anon');
  PERFORM pg_temp.rec('A2', 'anon cannot read it', r LIKE '42501%', r);
  r := pg_temp.err('SELECT count(*) FROM public.combo_component_defaults_archive', 'authenticated');
  PERFORM pg_temp.rec('A3', 'a signed-in user cannot read it', r LIKE '42501%', r);
  r := pg_temp.err($q$INSERT INTO public.combo_component_defaults_archive (combo_service_id, service_id, display_order, default_timing, default_same_staff, default_same_room) VALUES (gen_random_uuid(), gen_random_uuid(), 0, 'sequential', true, true)$q$, 'authenticated');
  PERFORM pg_temp.rec('A4', 'a signed-in user cannot write it', r LIKE '42501%', r);
  r := pg_temp.err($q$INSERT INTO public.combo_component_defaults_archive (combo_service_id, service_id, display_order, default_timing, default_same_staff, default_same_room) VALUES (gen_random_uuid(), gen_random_uuid(), 0, 'sequential', true, true)$q$, 'anon');
  PERFORM pg_temp.rec('A5', 'anon cannot write it', r LIKE '42501%', r);
  PERFORM pg_temp.rec('A6', 'no table privilege at all for anon / authenticated',
    NOT has_table_privilege('anon', 'public.combo_component_defaults_archive', 'SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('authenticated', 'public.combo_component_defaults_archive', 'SELECT,INSERT,UPDATE,DELETE'), '');
END $$;

-- ── B: the columns are gone ──
DO $$ BEGIN
  PERFORM pg_temp.rec('B1', 'default_timing / default_same_staff / default_same_room no longer exist',
    NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'combo_package_components' AND column_name IN ('default_timing', 'default_same_staff', 'default_same_room')),
    (SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'combo_package_components'));
  PERFORM pg_temp.rec('B2', 'the timing CHECK is gone', NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'combo_package_components_default_timing_check'), '');
  PERFORM pg_temp.rec('B3', 'the (combo, service) uniqueness and the FK from booking_combo_items stay',
    EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_combo_component_service') AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_combo_items_component_id_fkey'), '');
END $$;

-- ── C: set_service_combo_components: same signature, old keys ignored ──
DO $$ DECLARE r text; n int; BEGIN
  PERFORM pg_temp.as_user('79100000-0000-0000-0000-0000000c0201');
  SET LOCAL ROLE authenticated;
  n := public.set_service_combo_components('79100000-0000-0000-0000-0000000c00c3', jsonb_build_array(
    jsonb_build_object('service_id', '79100000-0000-0000-0000-0000000c0003', 'display_order', 0), jsonb_build_object('service_id', '79100000-0000-0000-0000-0000000c0002', 'display_order', 1)));
  RESET ROLE;
  PERFORM pg_temp.rec('C1', 'the new payload (service + order only) saves 2 components in order', n = 2 AND
    (SELECT string_agg(right(service_id::text, 4), ',' ORDER BY display_order) FROM combo_package_components WHERE combo_service_id = '79100000-0000-0000-0000-0000000c00c3') = '0003,0002', n::text);
  SET LOCAL ROLE authenticated;
  n := public.set_service_combo_components('79100000-0000-0000-0000-0000000c00c3', jsonb_build_array(
    jsonb_build_object('service_id', '79100000-0000-0000-0000-0000000c0002', 'display_order', 0, 'default_timing', 'concurrent', 'default_same_staff', false, 'default_same_room', false),
    jsonb_build_object('service_id', '79100000-0000-0000-0000-0000000c0003', 'display_order', 1, 'default_timing', 'sequential', 'default_same_staff', true, 'default_same_room', true)));
  RESET ROLE;
  PERFORM pg_temp.rec('C2', 'an OLD frontend payload (with the three keys) still saves; the keys are ignored', n = 2 AND
    (SELECT string_agg(right(service_id::text, 4), ',' ORDER BY display_order) FROM combo_package_components WHERE combo_service_id = '79100000-0000-0000-0000-0000000c00c3') = '0002,0003', n::text);
  PERFORM pg_temp.as_user('79100000-0000-0000-0000-0000000c0202');
  r := pg_temp.err($q$SELECT public.set_service_combo_components('79100000-0000-0000-0000-0000000c00c3', '[]'::jsonb)$q$, 'authenticated');
  PERFORM pg_temp.rec('C3', 'a non-admin is still refused', r LIKE '%admin only%', r);
  PERFORM pg_temp.rec('C4', 'the signature is unchanged (uuid, jsonb) and authenticated can still execute it',
    has_function_privilege('authenticated', 'public.set_service_combo_components(uuid, jsonb)', 'EXECUTE') AND NOT has_function_privilege('anon', 'public.set_service_combo_components(uuid, jsonb)', 'EXECUTE'), '');
END $$;

-- ── D: the professionals list ──
DO $$ BEGIN
  PERFORM pg_temp.rec('D1', 'a single service a: T1 and T2', pg_temp.bookable(ARRAY['79100000-0000-0000-0000-0000000c0001'::uuid]) = '0101,0102', pg_temp.bookable(ARRAY['79100000-0000-0000-0000-0000000c0001'::uuid]));
  PERFORM pg_temp.rec('D2', 'combo a+b (default rows): only T1, who does both (same as before 526)', pg_temp.bookable(ARRAY['79100000-0000-0000-0000-0000000c00c1'::uuid]) = '0101', pg_temp.bookable(ARRAY['79100000-0000-0000-0000-0000000c00c1'::uuid]));
  PERFORM pg_temp.rec('D3', 'combo a+c: only T1', pg_temp.bookable(ARRAY['79100000-0000-0000-0000-0000000c00c2'::uuid]) = '0101', pg_temp.bookable(ARRAY['79100000-0000-0000-0000-0000000c00c2'::uuid]));
  PERFORM pg_temp.rec('D4', 'combo b+c (saved by the old payload that marked step b "different staff"): every component counts now, only T1',
    pg_temp.bookable(ARRAY['79100000-0000-0000-0000-0000000c00c3'::uuid]) = '0101', pg_temp.bookable(ARRAY['79100000-0000-0000-0000-0000000c00c3'::uuid]));
  PERFORM pg_temp.rec('D5', 'anon still reaches it only through the public wrapper',
    has_function_privilege('anon', 'public.public_get_bookable_therapists(text, uuid, uuid[], boolean)', 'EXECUTE') AND NOT has_function_privilege('anon', 'public._public_get_bookable_therapists_impl(text, uuid, uuid[], boolean)', 'EXECUTE'), '');
END $$;

-- ── E: rollback round trip ──
-- Pre-migration state to restore: combo a+b's step b was archived by 526 as concurrent / different staff / different room (an archive row); step a was all-default (no row).
INSERT INTO public.combo_component_defaults_archive (combo_service_id, service_id, display_order, default_timing, default_same_staff, default_same_room)
  VALUES ('79100000-0000-0000-0000-0000000c00c1', '79100000-0000-0000-0000-0000000c0002', 1, 'concurrent', false, false);
\! sed '/^BEGIN;$/d;/^COMMIT;$/d' supabase/rollback/526-combo-component-defaults.sql > /tmp/zt526-rollback.sql
\! sed '/^BEGIN;$/d;/^COMMIT;$/d' supabase/migration-526-combo-component-defaults.sql > /tmp/zt526-forward.sql
\i /tmp/zt526-rollback.sql
DO $$ BEGIN
  PERFORM pg_temp.rec('E1', 'rollback: the three columns are back', (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'combo_package_components' AND column_name IN ('default_timing', 'default_same_staff', 'default_same_room')) = 3, '');
  PERFORM pg_temp.rec('E2', 'rollback: original defaults (sequential / true / true) and NOT NULL',
    (SELECT string_agg(column_name || '=' || column_default || '/' || is_nullable, ' ' ORDER BY column_name) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'combo_package_components' AND column_name LIKE 'default\_%')
      = 'default_same_room=true/NO default_same_staff=true/NO default_timing=''sequential''::text/NO', '');
  PERFORM pg_temp.rec('E3', 'rollback: the timing CHECK is back and refuses a bad value',
    EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'combo_package_components_default_timing_check')
    AND pg_temp.err($q$UPDATE public.combo_package_components SET default_timing = 'sideways'$q$, 'postgres') LIKE '23514%', '');
  PERFORM pg_temp.rec('E4', 'rollback: the archived values are back on step b of combo a+b',
    (SELECT (default_timing, default_same_staff, default_same_room) = ('concurrent', false, false) FROM combo_package_components WHERE combo_service_id = '79100000-0000-0000-0000-0000000c00c1' AND service_id = '79100000-0000-0000-0000-0000000c0002'), '');
  PERFORM pg_temp.rec('E5', 'rollback: every other row has the defaults',
    NOT EXISTS (SELECT 1 FROM combo_package_components WHERE combo_service_id IN (SELECT id FROM services WHERE org_id = '79100000-0000-0000-0000-0000000c000a') AND NOT (combo_service_id = '79100000-0000-0000-0000-0000000c00c1' AND service_id = '79100000-0000-0000-0000-0000000c0002') AND (default_timing <> 'sequential' OR NOT default_same_staff OR NOT default_same_room)), '');
  PERFORM pg_temp.rec('E6', 'rollback: the archive is dropped only after the values were applied (E4) and is gone now', to_regclass('public.combo_component_defaults_archive') IS NULL, '');
  PERFORM pg_temp.rec('E7', 'rollback: the old set_service_combo_components writes the three keys again',
    (SELECT prosrc LIKE '%default_same_room%' FROM pg_proc WHERE oid = 'public.set_service_combo_components(uuid, jsonb)'::regprocedure), '');
  PERFORM pg_temp.rec('E8', 'rollback: the old professionals rule is back (only same-staff components count: a "different staff" step b no longer limits the list)',
    pg_temp.bookable(ARRAY['79100000-0000-0000-0000-0000000c00c1'::uuid]) = '0101,0102', pg_temp.bookable(ARRAY['79100000-0000-0000-0000-0000000c00c1'::uuid]));
  PERFORM pg_temp.rec('E9', 'rollback: the ledger row is gone', NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = '526'), '');
END $$;
-- and forward again: the same rows are archived, the columns go
\i /tmp/zt526-forward.sql
DO $$ BEGIN
  PERFORM pg_temp.rec('E10', 'forward again: the non-default row is archived with its values',
    (SELECT count(*) = 1 AND bool_and((default_timing, default_same_staff, default_same_room) = ('concurrent', false, false)) FROM combo_component_defaults_archive
      WHERE combo_service_id = '79100000-0000-0000-0000-0000000c00c1' AND service_id = '79100000-0000-0000-0000-0000000c0002'), '');
  PERFORM pg_temp.rec('E11', 'forward again: only non-default rows are archived', (SELECT count(*) FROM combo_component_defaults_archive WHERE combo_service_id = '79100000-0000-0000-0000-0000000c00c1') = 1, '');
  PERFORM pg_temp.rec('E12', 'forward again: columns gone, archive closed, ledger row present',
    NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'combo_package_components' AND column_name LIKE 'default\_%')
    AND NOT has_table_privilege('authenticated', 'public.combo_component_defaults_archive', 'SELECT') AND EXISTS (SELECT 1 FROM schema_migrations WHERE version = '526'), '');
  PERFORM pg_temp.rec('E13', 'forward again: the professionals rule is the new one', pg_temp.bookable(ARRAY['79100000-0000-0000-0000-0000000c00c1'::uuid]) = '0101', '');
END $$;

SELECT n || ' | ' || what || ' | ' || CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || COALESCE(evidence, '') FROM res ORDER BY length(n), n;
SELECT 'FAILS: ' || count(*) FROM res WHERE ok IS NOT TRUE;
ROLLBACK;
