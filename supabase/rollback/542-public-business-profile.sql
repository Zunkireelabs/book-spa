-- Rollback of migration 542 (ZNLY-836): drops public_get_business_profile and its ledger row so 542 can be applied again. No data is changed.
-- A marketplace build that calls it must be rolled back first.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.public_get_business_profile(text);
DELETE FROM public.schema_migrations WHERE version = '542';
COMMIT;
