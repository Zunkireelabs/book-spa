-- Migration 453 (ZNLY-258, found by ZNLY-480): the dashboard Close card's "cash expected" subtracts only CASH refunds again.
--
-- Migration 398 made cash_expected = cash in - cash refunds (a card/online refund never leaves the drawer) in get_day_money, _dashboard_at_close,
-- _dashboard_after_close and, by an in-place patch, _get_dashboard_unmasked. Migration 405 then recreated _get_dashboard_unmasked from a body copied
-- before 398, so the dashboard went back to "cash in - ALL refunds" while the Daily Reconciliation (get_day_money) kept the right figure: on any day
-- with a non-cash refund the two screens disagree and the dashboard understates the drawer. supabase/tests/znly-232.sql pins them equal; it failed on
-- prod's structure in the new CI database job.
-- Same patch as 398, from the live definition (the rest stays byte for byte); it RAISES if the expected text is missing, and is a no-op if already fixed.
-- Reversible: re-run migration 405's definition of _get_dashboard_unmasked.

BEGIN;

DO $patch$
DECLARE
  v_def text;
  v_old text := $o$'cash_expected', COALESCE((SELECT sum(mi.amount) FROM public._dashboard_money_in(v_ids, v_date) mi WHERE mi.payment_mode = 'Cash'), 0)
                  - public._dashboard_refunds(v_ids, v_date),$o$;
  v_new text := $n$'cash_refunds', public._dashboard_cash_refunds(v_ids, v_date),
             'cash_expected', COALESCE((SELECT sum(mi.amount) FROM public._dashboard_money_in(v_ids, v_date) mi WHERE mi.payment_mode = 'Cash'), 0)
                  - public._dashboard_cash_refunds(v_ids, v_date),$n$;
BEGIN
  SELECT pg_get_functiondef('public._get_dashboard_unmasked(uuid[], date)'::regprocedure) INTO v_def;
  IF position(v_new IN v_def) > 0 THEN
    RAISE NOTICE 'migration 453: already subtracts cash refunds only, nothing to do';
  ELSIF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'migration 453: _get_dashboard_unmasked cash_expected text not found, definition changed; patch by hand';
  ELSE
    EXECUTE replace(v_def, v_old, v_new);
  END IF;
END
$patch$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('453', 'dashboard-cash-expected-cash-refunds')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
