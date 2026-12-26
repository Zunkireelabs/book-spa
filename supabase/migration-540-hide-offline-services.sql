-- Migration 540 (ZNLY-828): services switched off for online booking (services.bookable_online = false) or calendar only (price_type = 'calendar_only') are no longer
--   listed to online customers. The settings screen already says both hide a service online; public_create_booking already refuses the switched-off ones.
--   public_get_bookable_services (so also public_get_marketplace_studio, which reads it) and public_get_combo_offers: the 522 bodies plus those filters only.
--   Same signatures, columns, order, security, search_path and grants (CREATE OR REPLACE keeps the grants). Both columns are NOT NULL.
--   A booking that already exists is not touched: staff reads and the customer reschedule path do not use these two functions.
-- Idempotent. Rollback: supabase/rollback/540-hide-offline-services.sql (the 522 bodies). Test: supabase/tests/znly-828.sql.
-- Applied: stage - / prod -.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.public_get_bookable_services(p_org_slug text)
RETURNS TABLE(id uuid, name text, duration_minutes integer, price_npr numeric, description text, image_url text, category_name text, category_id uuid, category_display_order integer, effective_price_npr numeric, is_on_offer boolean, original_price_npr numeric, active_campaign_name text, is_combo boolean, price_type text, min_price numeric, max_price numeric, is_couple boolean)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    s.id,
    s.name,
    s.duration_minutes,
    CASE WHEN s.price_type = 'calendar_only' THEN NULL WHEN s.is_combo THEN public.combo_offer_price(cs.min_total, cs.offer_percent, cs.offer_flat) ELSE s.price_npr END AS price_npr,
    s.description,
    s.image_url,
    s.category AS category_name,
    sc.id      AS category_id,
    COALESCE(sc.display_order, 2147483647) AS category_display_order,
    CASE
      WHEN s.price_type = 'calendar_only' THEN NULL
      WHEN s.is_combo THEN public.combo_offer_price(cs.min_total, cs.offer_percent, cs.offer_flat)
      WHEN camp.discount_percent IS NOT NULL THEN ROUND(s.price_npr * (1 - camp.discount_percent / 100.0), 2)
      ELSE p.effective_price_npr
    END AS effective_price_npr,
    CASE
      WHEN s.is_combo THEN (s.price_type <> 'calendar_only' AND (cs.offer_percent IS NOT NULL OR cs.offer_flat IS NOT NULL))
      ELSE (camp.discount_percent IS NOT NULL OR p.is_on_offer)
    END AS is_on_offer,
    CASE
      WHEN s.price_type = 'calendar_only' THEN NULL
      WHEN s.is_combo THEN (CASE WHEN cs.offer_percent IS NOT NULL OR cs.offer_flat IS NOT NULL THEN cs.min_total END)
      WHEN camp.discount_percent IS NOT NULL THEN s.price_npr
      ELSE p.original_price_npr
    END AS original_price_npr,
    CASE WHEN s.is_combo THEN NULL ELSE camp.campaign_name END AS active_campaign_name,
    s.is_combo,
    CASE WHEN s.is_combo AND s.price_type <> 'calendar_only' THEN (CASE WHEN cs.offer_flat IS NULL AND cs.min_total IS DISTINCT FROM cs.max_total THEN 'tiered' ELSE 'fixed' END) ELSE s.price_type END AS price_type,
    CASE WHEN s.price_type = 'calendar_only' THEN NULL WHEN s.is_combo THEN public.combo_offer_price(cs.min_total, cs.offer_percent, cs.offer_flat) ELSE range.min_price END AS min_price,
    CASE WHEN s.price_type = 'calendar_only' THEN NULL WHEN s.is_combo THEN public.combo_offer_price(cs.max_total, cs.offer_percent, cs.offer_flat) ELSE range.max_price END AS max_price,
    s.is_couple
  FROM public.services s
  JOIN public.organizations o ON o.id = s.org_id
  LEFT JOIN public.service_categories sc
    ON sc.org_id = s.org_id
   AND sc.name = s.category
  CROSS JOIN LATERAL public.compute_service_offer_pricing(
    s.price_npr, s.offer_enabled, s.offer_type, s.offer_value,
    COALESCE(sc.offer_enabled, false), sc.offer_percent
  ) p
  LEFT JOIN LATERAL public.get_active_campaign_discount_percent(s.id, sc.id, s.org_id) camp ON true
  CROSS JOIN LATERAL public.service_price_range(s.id) range
  -- one call for every combo of the org (uncorrelated: evaluated once), never one per row
  LEFT JOIN public.combo_price_summary(
    (SELECT array_agg(x.id) FROM public.services x WHERE x.org_id = o.id AND x.is_combo)
  ) cs ON cs.combo_id = s.id AND s.is_combo
  WHERE o.slug = p_org_slug
    AND o.is_active = true
    AND s.is_active = true
    -- ZNLY-828: switched off for online booking, or calendar only, is never offered online
    AND s.bookable_online
    AND s.price_type <> 'calendar_only'
    -- a combo with no steps, or a step with no price, is not offered online (the same rule the online writer enforces below)
    AND (NOT s.is_combo OR (cs.combo_id IS NOT NULL AND cs.missing_steps = 0))
  ORDER BY category_display_order, s.category, s.name;
$function$;

CREATE OR REPLACE FUNCTION public.public_get_combo_offers(p_org_slug text)
RETURNS TABLE (combo_id uuid, offer_percent numeric, offer_flat numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT cs.combo_id, cs.offer_percent, cs.offer_flat
  FROM public.organizations o
  CROSS JOIN LATERAL public.combo_price_summary(
    (SELECT array_agg(x.id) FROM public.services x WHERE x.org_id = o.id AND x.is_combo AND x.is_active AND x.bookable_online AND x.price_type <> 'calendar_only')
  ) cs
  WHERE o.slug = p_org_slug
    AND o.is_active = true
    AND cs.missing_steps = 0
    AND (cs.offer_percent IS NOT NULL OR cs.offer_flat IS NOT NULL);
$$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('540', 'hide-offline-services')
ON CONFLICT (version) DO NOTHING;

COMMIT;
