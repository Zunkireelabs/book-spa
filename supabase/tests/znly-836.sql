-- ZNLY-836 (migration 542): public_get_business_profile returns exactly the seven profile fields.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK. Prints "znly-836: all passed".
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ836 test fixture', true);

INSERT INTO organizations (id, name, code, slug, logo_url, hero_image_url, settings, is_active) VALUES
  ('83600000-0000-0000-0000-00000000000a', 'ZZ836 A', 'ZZ836A', 'zz836-a', 'https://x.test/logo.png', 'https://x.test/cover.png',
   '{"about": "About us", "amenities": ["WiFi", "Parking"], "included_with_visit": ["Tea"], "optional_extras": ["Mask"], "cancellation_policy": "24h notice",
     "billing_pan": "SECRET-PAN", "billing_legal_name": "SECRET-LEGAL", "billing_phone": "SECRET-PHONE", "role_access": {"manager": {"reports": false}},
     "reports_pin_required": true, "reports_pin": "SECRET-PIN"}', true),
  ('83600000-0000-0000-0000-00000000000b', 'ZZ836 Off', 'ZZ836B', 'zz836-off', 'https://x.test/off.png', NULL, '{"about": "SECRET-OFF"}', false),
  ('83600000-0000-0000-0000-00000000000c', 'ZZ836 Empty', 'ZZ836C', 'zz836-empty', NULL, '', '{}', true),
  ('83600000-0000-0000-0000-00000000000d', 'ZZ836 Bad', 'ZZ836D', 'zz836-bad', NULL, NULL,
   '{"about": {"billing_pan": "SECRET-NESTED"}, "amenities": "WiFi", "included_with_visit": {"a": "b"}, "optional_extras": ["Ok", 5, null, {"pin": "SECRET-OBJ"}, ["SECRET-ARR"]], "cancellation_policy": 7}', true);
INSERT INTO branches (id, name, org_id, is_active) VALUES ('83600000-0000-0000-0000-0000000000a1', 'ZZ836 A1', '83600000-0000-0000-0000-00000000000a', true);
INSERT INTO auth.users (id, email) VALUES ('83600000-0000-0000-0000-000000000101', 'zz836-admin@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES
  ('83600000-0000-0000-0000-000000000101', 'zz836-admin@example.test', 'ZZ Admin', 'admin', '83600000-0000-0000-0000-0000000000a1', '83600000-0000-0000-0000-00000000000a', 'email', 'all', true);

CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;

-- ── AC1 / AC2 / AC4, read as anon ──
SET LOCAL ROLE anon;
DO $$
DECLARE r jsonb; slug text;
  empty constant jsonb := '{"logo_url": null, "hero_image_url": null, "about": null, "amenities": [], "included_with_visit": [], "optional_extras": [], "cancellation_policy": null}';
BEGIN
  r := public.public_get_business_profile('zz836-a');
  PERFORM pg_temp.eq('AC1 full answer', (empty || '{"logo_url": "https://x.test/logo.png", "hero_image_url": "https://x.test/cover.png", "about": "About us",
    "amenities": ["WiFi", "Parking"], "included_with_visit": ["Tea"], "optional_extras": ["Mask"], "cancellation_policy": "24h notice"}')::text, r::text);
  FOREACH slug IN ARRAY ARRAY['zz836-off', 'zz836-empty', 'zz836-nope', NULL] LOOP
    PERFORM pg_temp.eq('AC2 empty answer ' || COALESCE(slug, 'null slug'), empty::text, public.public_get_business_profile(slug)::text);
  END LOOP;
  r := public.public_get_business_profile('zz836-bad');
  PERFORM pg_temp.eq('AC4 wrong types', (empty || '{"optional_extras": ["Ok"]}')::text, r::text);
  FOREACH slug IN ARRAY ARRAY['zz836-a', 'zz836-bad', 'zz836-off'] LOOP
    r := public.public_get_business_profile(slug);
    PERFORM pg_temp.eq('AC1 no private value ' || slug, 'false', (r::text ~* 'SECRET|billing|pin"|role')::text);
    PERFORM pg_temp.eq('AC1 exactly seven keys ' || slug, 'about,amenities,cancellation_policy,hero_image_url,included_with_visit,logo_url,optional_extras',
      (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(r) k));
  END LOOP;
END $$;
RESET ROLE;

-- ── AC3: what Business Profile saves is on the next read (the screen's own two writers, as the studio's admin) ──
SELECT set_config('request.jwt.claims', '{"sub": "83600000-0000-0000-0000-000000000101", "role": "authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM public.update_org_profile_settings('about', '"New about"');
  PERFORM public.update_org_profile_settings('amenities', '["Sauna"]');
  PERFORM public.update_org_profile_settings('included_with_visit', '[]');
  PERFORM public.update_org_profile_settings('optional_extras', '["Scrub"]');
  PERFORM public.update_org_profile_settings('cancellation_policy', '""');
  PERFORM public.update_org_branding('https://x.test/new-logo.png', '');
  r := public.public_get_business_profile('zz836-a');
  PERFORM pg_temp.eq('AC3 saved values', '{"logo_url": "https://x.test/new-logo.png", "hero_image_url": null, "about": "New about", "amenities": ["Sauna"], "included_with_visit": [], "optional_extras": ["Scrub"], "cancellation_policy": null}'::jsonb::text, r::text);
END $$;
RESET ROLE;

-- ── AC5: who may call; read-only ──
DO $$
DECLARE role_ text; f constant text := 'public.public_get_business_profile(text)';
BEGIN
  FOREACH role_ IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    PERFORM pg_temp.eq('AC5 ' || role_ || ' executes', 'true', has_function_privilege(role_, f, 'EXECUTE')::text);
  END LOOP;
  PERFORM pg_temp.eq('AC5 not PUBLIC', 'false', (SELECT bool_or(a.grantee = 0)::text FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = f::regprocedure));
  PERFORM pg_temp.eq('AC5 definer, stable', 'true', (SELECT (prosecdef AND provolatile = 's' AND proconfig @> ARRAY['search_path=public'])::text FROM pg_proc WHERE oid = f::regprocedure));
  RAISE WARNING 'znly-836: all passed';
END $$;
ROLLBACK;
