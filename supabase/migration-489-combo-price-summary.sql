-- Migration 489 (ZNLY-611): a combo's price on screen = the sum of its steps, the amount the server really charges (migration 484/487).
--   Before: pickers, the Services page, the customer flow and the marketplace showed services.price_npr of the combo (e.g. NPR 100) while the
--   booking is charged the sum of its step lines (e.g. 6,200). Nothing on screen may be readable two ways.
--   combo_price_summary(uuid[]) = THE one rule, set-based, no per-row calls: per combo, each step's lowest and highest price (its Unassigned rate and every
--   tier price, same rule as service_price_range, 323), summed. min_total = max_total -> every step is fixed, the price is exact; otherwise "from min_total".
--   missing_steps counts steps with no price set (price type no_default / calendar_only and no tier price: they add 0, the screens say "price needs setting").
--   services.price_npr is NOT NULL, so COMBO_PRICE_MISSING (487) is a guard only; this is the real "no price" case. A combo with no steps has no row.
--   It is internal (EXECUTE revoked from everyone but the definer chain); it is reached through:
--     public_get_bookable_services (same signature): a combo's price_npr / effective_price_npr / min_price / max_price are the step sums, no offer is shown
--       (the charge ignores offers), price_type is 'tiered' when the sum is a range, else 'fixed'; a combo with no steps or an unpriced step is NOT offered (and public_create_combo_booking_items refuses it, COMBO_PRICE_MISSING, same rule).
--       The marketplace RPC (475) reads this function, so zennly.io gets the right price with no change on its side. Non-combo rows are unchanged.
--     service_combo_prices() (authenticated): the same numbers for the caller's org, for the staff pickers; nothing for a login that may not see prices.
--     service_prices_for_staff(jsonb) (authenticated): exact price per (service, staff) pair via service_price_for_therapist, for "staff chosen" on a combo.
-- Idempotent: CREATE OR REPLACE. Rollback (manual): restore the 333 body of public_get_bookable_services; restore the 487 body of public_create_combo_booking_items; DROP FUNCTION the three new functions.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.combo_price_summary(p_combo_ids uuid[])
RETURNS TABLE (combo_id uuid, step_count integer, missing_steps integer, min_total numeric, max_total numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT c.combo_service_id,
         count(*)::int,
         (count(*) FILTER (WHERE r.unpriced))::int,
         sum(r.lo),
         sum(r.hi)
  FROM public.combo_package_components c
  JOIN public.services st ON st.id = c.service_id
  CROSS JOIN LATERAL (
    SELECT LEAST(st.price_npr, t.lo) AS lo, GREATEST(st.price_npr, t.hi) AS hi,
           (st.price_type IN ('no_default', 'calendar_only') AND t.lo IS NULL) AS unpriced
    FROM (SELECT min(stp.price_npr) AS lo, max(stp.price_npr) AS hi FROM public.service_tier_prices stp WHERE stp.service_id = st.id) t
  ) r
  WHERE c.combo_service_id = ANY (p_combo_ids)
  GROUP BY c.combo_service_id;
$$;
REVOKE ALL ON FUNCTION public.combo_price_summary(uuid[]) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.public_get_bookable_services(p_org_slug text)
RETURNS TABLE(id uuid, name text, duration_minutes integer, price_npr numeric, description text, image_url text, category_name text, category_id uuid, category_display_order integer, effective_price_npr numeric, is_on_offer boolean, original_price_npr numeric, active_campaign_name text, is_combo boolean, price_type text, min_price numeric, max_price numeric)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    s.id,
    s.name,
    s.duration_minutes,
    CASE WHEN s.price_type = 'calendar_only' THEN NULL WHEN s.is_combo THEN cs.min_total ELSE s.price_npr END AS price_npr,
    s.description,
    s.image_url,
    s.category AS category_name,
    sc.id      AS category_id,
    COALESCE(sc.display_order, 2147483647) AS category_display_order,
    CASE
      WHEN s.price_type = 'calendar_only' THEN NULL
      WHEN s.is_combo THEN cs.min_total
      WHEN camp.discount_percent IS NOT NULL THEN ROUND(s.price_npr * (1 - camp.discount_percent / 100.0), 2)
      ELSE p.effective_price_npr
    END AS effective_price_npr,
    (NOT s.is_combo AND (camp.discount_percent IS NOT NULL OR p.is_on_offer)) AS is_on_offer,
    CASE
      WHEN s.price_type = 'calendar_only' OR s.is_combo THEN NULL
      WHEN camp.discount_percent IS NOT NULL THEN s.price_npr
      ELSE p.original_price_npr
    END AS original_price_npr,
    CASE WHEN s.is_combo THEN NULL ELSE camp.campaign_name END AS active_campaign_name,
    s.is_combo,
    CASE WHEN s.is_combo AND s.price_type <> 'calendar_only' THEN (CASE WHEN cs.min_total IS DISTINCT FROM cs.max_total THEN 'tiered' ELSE 'fixed' END) ELSE s.price_type END AS price_type,
    CASE WHEN s.price_type = 'calendar_only' THEN NULL WHEN s.is_combo THEN cs.min_total ELSE range.min_price END AS min_price,
    CASE WHEN s.price_type = 'calendar_only' THEN NULL WHEN s.is_combo THEN cs.max_total ELSE range.max_price END AS max_price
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
    -- a combo with no steps, or a step with no price, is not offered online (the same rule the online writer enforces below)
    AND (NOT s.is_combo OR (cs.combo_id IS NOT NULL AND cs.missing_steps = 0))
  ORDER BY category_display_order, s.category, s.name;
$function$;

CREATE OR REPLACE FUNCTION public.service_combo_prices()
RETURNS TABLE (combo_id uuid, step_count integer, missing_steps integer, min_total numeric, max_total numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT cs.combo_id, cs.step_count, cs.missing_steps, cs.min_total, cs.max_total
  FROM public.combo_price_summary(
    (SELECT array_agg(x.id) FROM public.services x WHERE x.org_id = public.get_user_org_id() AND x.is_combo)
  ) cs
  WHERE NOT public.caller_hides_prices();
$$;
REVOKE ALL ON FUNCTION public.service_combo_prices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_combo_prices() TO authenticated;

-- p_pairs: [{"service_id": uuid, "therapist_id": uuid|null}, ...]. One price per pair, the same number the booking charges for that line.
-- has_tiers: the service has tier prices, so with no staff its price is not final (the screen says "depends on who does it").
CREATE OR REPLACE FUNCTION public.service_prices_for_staff(p_pairs jsonb)
RETURNS TABLE (service_id uuid, therapist_id uuid, price_npr numeric, has_tiers boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT sv.id, tid.v, public.service_price_for_therapist(sv.id, tid.v), EXISTS (SELECT 1 FROM public.service_tier_prices stp WHERE stp.service_id = sv.id)
  FROM (SELECT DISTINCT (e->>'service_id')::uuid AS sid, NULLIF(e->>'therapist_id', '')::uuid AS v
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_pairs) = 'array' THEN p_pairs ELSE '[]'::jsonb END) e) tid
  JOIN public.services sv ON sv.id = tid.sid AND sv.org_id = public.get_user_org_id()
  WHERE NOT public.caller_hides_prices();
$$;
REVOKE ALL ON FUNCTION public.service_prices_for_staff(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_prices_for_staff(jsonb) TO authenticated;

-- Online writer: same body as 487 plus one check. The booking's service, when it is a combo, must be offered online (a summary row, no unpriced step),
-- so a stale id from zennly.io or the customer flow is refused, never charged a partial sum. The staff path (trigger -> _combo_write_lines) is unchanged.
CREATE OR REPLACE FUNCTION public.public_create_combo_booking_items(p_booking_id uuid, p_items jsonb)
RETURNS SETOF booking_combo_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = p_booking_id) THEN
    RAISE EXCEPTION 'public_create_combo_booking_items: booking % not found', p_booking_id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.bookings WHERE id = p_booking_id AND created_by IS NOT NULL) THEN
    RAISE EXCEPTION 'public_create_combo_booking_items: booking % was not created anonymously', p_booking_id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.booking_combo_items WHERE booking_id = p_booking_id) THEN
    RAISE EXCEPTION 'public_create_combo_booking_items: booking % already has combo items', p_booking_id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.bookings WHERE id = p_booking_id AND payment_status = 'paid') THEN
    RAISE EXCEPTION 'public_create_combo_booking_items: booking % is already paid', p_booking_id;
  END IF;

  -- ZNLY-611: the combo must be priced (combo_price_summary: at least one step, none unpriced), the rule public_get_bookable_services lists by.
  IF EXISTS (SELECT 1 FROM public.bookings b JOIN public.services s ON s.id = b.service_id AND s.is_combo
             WHERE b.id = p_booking_id
               AND NOT EXISTS (SELECT 1 FROM public.combo_price_summary(ARRAY[s.id]) cs WHERE cs.missing_steps = 0)) THEN
    RAISE EXCEPTION 'COMBO_PRICE_MISSING: A step in this combo has no price set. Set the service price first.';
  END IF;

  -- ZNLY-547: refuse a staff member hidden from online booking (migration 472). One set-based check; an item without a therapist_id is not checked.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) AS item
             JOIN public.therapists t ON t.id = NULLIF(item->>'therapist_id', '')::uuid
             WHERE NOT t.show_online) THEN
    RAISE EXCEPTION 'THERAPIST_NOT_ONLINE: One or more selected staff are not available for online booking.';
  END IF;

  PERFORM public._combo_write_lines(p_booking_id, p_items, NULL);

  RETURN QUERY
  SELECT * FROM public.booking_combo_items WHERE booking_id = p_booking_id ORDER BY display_order;
END;
$function$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('489', 'combo-price-summary')
ON CONFLICT (version) DO NOTHING;
COMMIT;
