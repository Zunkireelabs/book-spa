-- Migration 523 (ZNLY-787, after 522): switch off a combo's stored FLAT offer that is not an offer today.
-- Since 522 a flat price is an offer only while 0 < price < the combo's lowest price (combo_price_summary.min_total: its price override, else the lowest sum of
-- its steps). A stored 'fixed' value at or above that is ignored today, so it changes nothing now; but it would silently become a discount the day the steps
-- are re-priced down. offer_enabled -> false; offer_type / offer_value stay, so an admin can switch it back on. Same rule as 522, for every tenant.
-- A combo with a step that has no price yet (combo_price_summary.missing_steps > 0) is skipped: its min_total only counts the priced steps, so it is too low
-- and a flat offer that is a real offer once that step is priced would be switched off by mistake (this is a one-way data change).
-- Not touched: percent offers, flat offers that ARE offers (value < min_total), single services, any booking / booking_combo_items row. Combos with no steps
-- have no min_total and are left alone. Idempotent: a second run finds nothing left to switch off.
-- Which combos were switched off is printed as a NOTICE (ids), so the change can be reversed one by one.
-- Applied: stage - / prod -.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE v_ids uuid[];
BEGIN
  WITH stale AS (
    UPDATE public.services s
       SET offer_enabled = false
      FROM public.combo_price_summary(ARRAY(SELECT id FROM public.services WHERE is_combo)) cs
     WHERE cs.combo_id = s.id
       AND s.is_combo
       AND s.offer_enabled
       AND cs.missing_steps = 0
       AND s.offer_type = 'fixed'
       AND s.offer_value >= cs.min_total
    RETURNING s.id
  )
  SELECT array_agg(id) INTO v_ids FROM stale;
  RAISE NOTICE '523: % combo flat offer(s) switched off: %', COALESCE(cardinality(v_ids), 0), COALESCE(v_ids::text, '-');
END $$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('523', 'combo-stale-flat-offers')
ON CONFLICT (version) DO NOTHING;
COMMIT;
