-- ZNLY-751 (migration 545): public_get_studio returns exactly the named fields and nothing private.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK. Prints "znly-751: all passed".
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ751 test fixture', true);

INSERT INTO industries (id, name, staff_label, staff_label_plural, location_label, location_label_plural, enable_rooms, enable_staff_gender, default_categories) VALUES
  ('zz751', 'ZZ751 Industry', 'Stylist', 'Stylists', 'Chair', 'Chairs', false, true, '["Cuts"]');
INSERT INTO organizations (id, name, code, slug, owner_email, industry_type, logo_url, hero_image_url, require_customer_phone, settings, is_active) VALUES
  ('75100000-0000-0000-0000-00000000000a', 'ZZ751 A', 'ZZ751A', 'zz751-a', 'SECRET-OWNER@x.test', 'zz751', 'https://x.test/l.png', 'https://x.test/h.png', false,
   '{"show_staff_selection": true, "enable_staff_ratings": true, "enable_group_booking": false, "about": "About", "billing_pan": "SECRET-PAN",
     "billing_legal_name": "SECRET-LEGAL", "role_access": {"manager": {"reports": false}}, "reports_pin": "SECRET-PIN", "paymentMethods": ["SECRET-PAY"]}', true),
  ('75100000-0000-0000-0000-00000000000b', 'ZZ751 Off', 'ZZ751B', 'zz751-off', 'SECRET-OFF@x.test', 'zz751', NULL, NULL, true, '{}', false),
  ('75100000-0000-0000-0000-00000000000c', 'ZZ751 Empty', 'ZZ751C', 'zz751-empty', NULL, NULL, NULL, NULL, true, NULL, true),
  ('75100000-0000-0000-0000-00000000000d', 'ZZ751 Bad', 'ZZ751D', 'zz751-bad', NULL, NULL, NULL, NULL, true,
   '{"show_staff_selection": "true", "enable_staff_ratings": 1, "enable_group_booking": "false"}', true),
  ('75100000-0000-0000-0000-00000000000e', 'ZZ751 Arr', 'ZZ751E', 'zz751-arr', NULL, NULL, NULL, NULL, true, '["SECRET-ARR"]', true);

CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;

-- ── AC1 / AC2, read as anon ──
SET LOCAL ROLE anon;
DO $$
DECLARE r jsonb; slug text;
  flags_default constant jsonb := '{"require_customer_phone": true, "show_staff_selection": false, "enable_staff_ratings": false, "enable_group_booking": true}';
BEGIN
  PERFORM pg_temp.eq('AC1 full answer', '{"id": "75100000-0000-0000-0000-00000000000a", "name": "ZZ751 A", "code": "ZZ751A", "slug": "zz751-a", "timezone": "Asia/Kathmandu",
    "currency": "NPR", "industry_type": "zz751", "logo_url": "https://x.test/l.png", "hero_image_url": "https://x.test/h.png", "require_customer_phone": false,
    "show_staff_selection": true, "enable_staff_ratings": true, "enable_group_booking": false,
    "industries": {"id": "zz751", "name": "ZZ751 Industry", "staff_label": "Stylist", "staff_label_plural": "Stylists", "location_label": "Chair",
      "location_label_plural": "Chairs", "enable_rooms": false, "enable_staff_gender": true, "default_categories": ["Cuts"]}}'::jsonb::text,
    public.public_get_studio('zz751-a')::text);
  FOREACH slug IN ARRAY ARRAY['zz751-off', 'zz751-nope', 'ZZ751-A', '', NULL] LOOP
    PERFORM pg_temp.eq('AC2 no studio ' || COALESCE(slug, 'null slug'), NULL, public.public_get_studio(slug)::text);
  END LOOP;
  FOREACH slug IN ARRAY ARRAY['zz751-empty', 'zz751-bad', 'zz751-arr'] LOOP
    r := public.public_get_studio(slug);
    PERFORM pg_temp.eq('AC2 flags ' || slug, 'true', (r @> flags_default)::text);
  END LOOP;
  PERFORM pg_temp.eq('AC2 no industry', 'null', (public.public_get_studio('zz751-empty')->'industries')::text);
  FOREACH slug IN ARRAY ARRAY['zz751-a', 'zz751-empty', 'zz751-bad', 'zz751-arr'] LOOP
    r := public.public_get_studio(slug);
    PERFORM pg_temp.eq('AC1 no private value ' || slug, 'false', (r::text ~* 'SECRET|billing|owner|settings|pin"|reports|role|payment')::text);
    PERFORM pg_temp.eq('AC1 exact keys ' || slug,
      'code,currency,enable_group_booking,enable_staff_ratings,hero_image_url,id,industries,industry_type,logo_url,name,require_customer_phone,show_staff_selection,slug,timezone',
      (SELECT string_agg(k, ',' ORDER BY k COLLATE "C") FROM jsonb_object_keys(r) k));
  END LOOP;
END $$;
RESET ROLE;

-- ── AC5: who may call; read-only ──
DO $$
DECLARE role_ text; f constant text := 'public.public_get_studio(text)';
BEGIN
  FOREACH role_ IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    PERFORM pg_temp.eq('AC5 ' || role_ || ' executes', 'true', has_function_privilege(role_, f, 'EXECUTE')::text);
  END LOOP;
  PERFORM pg_temp.eq('AC5 not PUBLIC', 'false', (SELECT bool_or(a.grantee = 0)::text FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = f::regprocedure));
  PERFORM pg_temp.eq('AC5 definer, stable', 'true', (SELECT (prosecdef AND provolatile = 's' AND proconfig @> ARRAY['search_path=public'])::text FROM pg_proc WHERE oid = f::regprocedure));
  RAISE WARNING 'znly-751: all passed';
END $$;
ROLLBACK;
