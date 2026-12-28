-- Migration 542 (ZNLY-836): one public read of a studio's Business Profile for zennly.io: logo, cover (organizations.logo_url / hero_image_url) and the settings keys
--   about, amenities, included_with_visit, optional_extras, cancellation_policy. Each field is named here; settings (which also holds billing, PIN and role keys) is never
--   returned or looped over. An unknown or inactive studio answers the same shape with nulls and empty lists; so does a missing or wrongly typed value.
-- Idempotent. Rollback: supabase/rollback/542-public-business-profile.sql. Test: supabase/tests/znly-836.sql.
-- Applied: stage - / prod -.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.public_get_business_profile(p_org_slug text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
DECLARE v_logo text; v_cover text; v jsonb;
BEGIN
  SELECT o.logo_url, o.hero_image_url, o.settings INTO v_logo, v_cover, v
  FROM public.organizations o WHERE o.slug = p_org_slug AND o.is_active = true;
  -- strict mode: lax would unwrap a nested array into the list
  RETURN jsonb_build_object(
    'logo_url', NULLIF(v_logo, ''),
    'hero_image_url', NULLIF(v_cover, ''),
    'about', CASE WHEN jsonb_typeof(v->'about') = 'string' THEN NULLIF(v->>'about', '') END,
    'amenities', jsonb_path_query_array(CASE WHEN jsonb_typeof(v->'amenities') = 'array' THEN v->'amenities' ELSE '[]'::jsonb END, 'strict $[*] ? (@.type() == "string")'),
    'included_with_visit', jsonb_path_query_array(CASE WHEN jsonb_typeof(v->'included_with_visit') = 'array' THEN v->'included_with_visit' ELSE '[]'::jsonb END, 'strict $[*] ? (@.type() == "string")'),
    'optional_extras', jsonb_path_query_array(CASE WHEN jsonb_typeof(v->'optional_extras') = 'array' THEN v->'optional_extras' ELSE '[]'::jsonb END, 'strict $[*] ? (@.type() == "string")'),
    'cancellation_policy', CASE WHEN jsonb_typeof(v->'cancellation_policy') = 'string' THEN NULLIF(v->>'cancellation_policy', '') END);
END $$;
REVOKE ALL ON FUNCTION public.public_get_business_profile(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_get_business_profile(text) TO anon, authenticated, service_role;

INSERT INTO public.schema_migrations (version, name) VALUES ('542', 'public-business-profile') ON CONFLICT (version) DO NOTHING;

COMMIT;
