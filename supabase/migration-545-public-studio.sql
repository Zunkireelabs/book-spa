-- Migration 545 (ZNLY-751 step 1): one safe public read of a studio by slug, for every page that runs before login. Each field is named here; settings (billing,
--   PIN and role keys), owner_email and every other column are never returned. An unknown, inactive or NULL slug answers SQL NULL, never an error.
--   Only ADDS a function: access rules on organizations are unchanged (closing them is step 3, migration 546).
-- Idempotent. Rollback: supabase/rollback/545-public-studio.sql. Test: supabase/tests/znly-751.sql.
-- Applied: stage - / prod -.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.public_get_studio(p_org_slug text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
BEGIN
  RETURN (SELECT jsonb_build_object(
    'id', o.id, 'name', o.name, 'code', o.code, 'slug', o.slug, 'timezone', o.timezone, 'currency', o.currency, 'industry_type', o.industry_type,
    'logo_url', o.logo_url, 'hero_image_url', o.hero_image_url,
    'require_customer_phone', COALESCE(o.require_customer_phone, true),
    -- opt-in switches need a JSON true; group booking is opt-out (only a JSON false turns it off)
    'show_staff_selection', COALESCE(o.settings->'show_staff_selection' = 'true'::jsonb, false),
    'enable_staff_ratings', COALESCE(o.settings->'enable_staff_ratings' = 'true'::jsonb, false),
    'enable_group_booking', COALESCE(o.settings->'enable_group_booking' <> 'false'::jsonb, true),
    'industries', CASE WHEN i.id IS NOT NULL THEN jsonb_build_object(
      'id', i.id, 'name', i.name, 'staff_label', i.staff_label, 'staff_label_plural', i.staff_label_plural,
      'location_label', i.location_label, 'location_label_plural', i.location_label_plural,
      'enable_rooms', i.enable_rooms, 'enable_staff_gender', i.enable_staff_gender, 'default_categories', i.default_categories) END)
  FROM public.organizations o LEFT JOIN public.industries i ON i.id = o.industry_type
  WHERE o.slug = p_org_slug AND o.is_active = true);
END $$;
REVOKE ALL ON FUNCTION public.public_get_studio(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_get_studio(text) TO anon, authenticated, service_role;

INSERT INTO public.schema_migrations (version, name) VALUES ('545', 'public-studio') ON CONFLICT (version) DO NOTHING;

COMMIT;
