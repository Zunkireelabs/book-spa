-- Migration 475 (ZNLY-552, links ZMKT-41): public_get_marketplace_studio(p_org_slug) = ONE anon call for the marketplace studio page.
-- Replaces the 5 dependent anon PostgREST reads in zennly-marketplace src/lib/booking/engine-live-services.ts (1.4-3.4 s) with one round trip.
-- Returns exactly what those reads return, nothing more:
--   services              = public_get_bookable_services(p_org_slug), same rows, keys and order
--   org                   = { id, enable_rooms }   (industries.enable_rooms; missing = true, as the marketplace reads it)
--   branches              = active branches of the org by name: id, name, open_time, close_time, excluded_service_categories,
--                           weekly_hours [{day_of_week, start_time, end_time, is_day_off}], active_room_count
--   service_branch_links  = [{service_id, branch_id}] for the returned services (all links, as the old read; the marketplace narrows)
-- Unknown or inactive org slug -> NULL (the whole result).
-- Anon visibility (why SECURITY DEFINER shows nothing new): anon RLS is organizations is_active = true, branches is_active = true,
--   rooms is_active = true, industries / branch_working_hours / branch_service_links true; the same filters are applied here.
--   An inactive branch is never returned (385 rule). No booking status, availability or slots.
-- plpgsql + SET plan_cache_mode = force_custom_plan (rule P7). One statement; no table / policy change.
-- Rollback (manual): DROP FUNCTION public.public_get_marketplace_studio(text);

BEGIN;

CREATE OR REPLACE FUNCTION public.public_get_marketplace_studio(p_org_slug text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $$
BEGIN
  RETURN (
  WITH o AS (
    SELECT org.id, COALESCE(ind.enable_rooms, true) AS enable_rooms
      FROM organizations org LEFT JOIN industries ind ON ind.id = org.industry_type
     WHERE org.slug = p_org_slug AND org.is_active = true
  ), s AS (
    SELECT to_jsonb(r) AS row, r.id, n FROM public_get_bookable_services(p_org_slug) WITH ORDINALITY AS r(
      id, name, duration_minutes, price_npr, description, image_url, category_name, category_id, category_display_order,
      effective_price_npr, is_on_offer, original_price_npr, active_campaign_name, is_combo, price_type, min_price, max_price, n)
  )
  SELECT jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'enable_rooms', o.enable_rooms),
    'services', COALESCE((SELECT jsonb_agg(s.row - 'n' ORDER BY s.n) FROM s), '[]'::jsonb),
    'branches', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', b.id, 'name', b.name, 'open_time', b.open_time, 'close_time', b.close_time,
               'excluded_service_categories', b.excluded_service_categories,
               'weekly_hours', COALESCE((SELECT jsonb_agg(jsonb_build_object('day_of_week', h.day_of_week, 'start_time', h.start_time,
                                                  'end_time', h.end_time, 'is_day_off', h.is_day_off) ORDER BY h.day_of_week)
                                           FROM branch_working_hours h WHERE h.branch_id = b.id), '[]'::jsonb),
               'active_room_count', (SELECT count(*) FROM rooms rm WHERE rm.branch_id = b.id AND rm.is_active = true))
             ORDER BY b.name)
        FROM branches b WHERE b.org_id = o.id AND b.is_active = true), '[]'::jsonb),
    'service_branch_links', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('service_id', l.service_id, 'branch_id', l.branch_id) ORDER BY l.service_id, l.branch_id)
        FROM branch_service_links l WHERE l.service_id IN (SELECT s.id FROM s)), '[]'::jsonb))
  FROM o);
END $$;

REVOKE ALL ON FUNCTION public.public_get_marketplace_studio(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_get_marketplace_studio(text) TO anon, authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('475', 'marketplace-studio-rpc')
ON CONFLICT (version) DO NOTHING;

COMMIT;
