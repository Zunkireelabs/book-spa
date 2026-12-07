-- Migration 470 (ZNLY-515): get_dashboard stops computing branches[].needs. Nothing reads it: the Business view and the Branch view take their needs from
-- get_dashboard_screen (migration 464: exact counts, per-branch totals, waiting aggregates, discounts). The block ran _dashboard_need_kind over every open / owed /
-- pending booking of every branch, a second time on the same load.
-- An IN-PLACE patch of the live _get_dashboard_unmasked (like migration 453): it removes exactly the needs block and nothing else, so every other byte of the
-- live definition stays (453's cash_expected = cash in - CASH refunds included: a copied body would have dropped it). It RAISES if the block text is not found,
-- and is a no-op if it is already gone. Money to the paisa: scripts/znly-515-dashboard-golden.sh; supabase/tests/znly-515.sql.
-- _dashboard_need_kind stays (the golden tests compare _screen_need_kind with it).
-- Reversible: re-run migration 405's definition of _get_dashboard_unmasked, then migration 453.

BEGIN;

DO $patch$
DECLARE
  v_def text;
  v_old text := $o$,
           -- needs someone: per-kind counts of the one rule (_dashboard_need_kind)
           'needs',     (SELECT jsonb_build_object('discount', count(*) FILTER (WHERE q.k = 'discount'), 'owed', count(*) FILTER (WHERE q.k = 'owed'),
                                'not_closed', count(*) FILTER (WHERE q.k = 'not_closed'), 'unconfirmed', count(*) FILTER (WHERE q.k = 'unconfirmed'),
                                'unassigned', count(*) FILTER (WHERE q.k = 'unassigned'), 'total', count(*),
                                'oldest_not_closed', min(q.d) FILTER (WHERE q.k = 'not_closed'))
                           FROM (SELECT bk.date AS d, public._dashboard_need_kind(bk, v_now, v_date) AS k FROM public.bookings bk
                                  WHERE bk.branch_id = br.id AND bk.date <= v_date
                                    AND (bk.status IN ('Pending', 'Confirmed', 'In-Progress') OR bk.discount_status::text = 'pending'
                                         OR (bk.status = 'Completed' AND bk.payment_status <> 'paid'))) q
                          WHERE q.k IS NOT NULL)$o$;
BEGIN
  SELECT pg_get_functiondef('public._get_dashboard_unmasked(uuid[], date)'::regprocedure) INTO v_def;
  IF position(v_old IN v_def) > 0 THEN
    EXECUTE replace(v_def, v_old, '');
  ELSIF position('-- needs someone' IN v_def) = 0 THEN
    RAISE NOTICE 'migration 470: branches[].needs already gone, nothing to do';
  ELSE
    RAISE EXCEPTION 'migration 470: _get_dashboard_unmasked needs block not found as expected, definition changed; patch by hand';
  END IF;
END
$patch$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('470', 'dashboard-drop-branch-needs')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
