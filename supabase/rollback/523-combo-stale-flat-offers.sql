-- Rollback of migration 523 (ZNLY-787): nothing to undo in the schema. 523 only set services.offer_enabled = false on combos whose stored flat offer was not an offer
-- (offer_type / offer_value were kept). The ids it switched off were printed as a NOTICE when it ran ("523: N combo flat offer(s) switched off: {ids}"; in CI that is
-- in the migrate job log). To switch one back on, ONLY after checking it is wanted (a flat price at or above the combo's lowest price is not a discount today, and
-- becomes one if the steps are re-priced down):
--   UPDATE public.services SET offer_enabled = true WHERE is_combo AND offer_type = 'fixed' AND id IN ('<id from the NOTICE>', ...);
-- This file only removes the ledger row so 523 can be applied again (it is idempotent: it switches off the same combos again).
BEGIN;
DELETE FROM public.schema_migrations WHERE version = '523';
COMMIT;
