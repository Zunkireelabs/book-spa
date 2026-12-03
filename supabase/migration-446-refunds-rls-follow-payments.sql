-- Migration 446 (ZNLY-386, step D of ZNLY-412): refunds are read by the same access rule as payments.
--
-- Why: "Staff can read own org payment refunds" only matched the caller's single home branch (get_user_branch_id()) or role admin. Payments
-- (migration 445) honour every branch the caller is granted (get_user_branch_ids(): extra branch grants and transfers) and let admin_viewer
-- read the whole org. So a manager with two branches saw the payment but not its refund, and admin_viewer saw every payment but no refund.
--
-- Recorded lead decision: admin_viewer gains READ access to org refunds (it already reads all org payments). Nobody loses access.
--   Intended differences vs today, and only these:  admin_viewer: + every refund of its org.  manager/staff with extra branch grants (or a
--   transfer): + the refunds of those branches' bookings.  Same org check as before (org_id = caller's org). Written as a per-row EXISTS on the booking's primary key (not a join to the org-wide view): the refunds table is small, so a pk probe per refund beats building the org's accessible set (measured 1.5 ms vs 7 ms on 40k bookings).
-- Unchanged: the RESTRICTIVE "Restricted staff money rows" policy (hides-prices and own-bookings-only stay ANDed), the INSERT policy,
--   payment_refunds_safe. No write path is touched; admin_viewer still has no insert/update/delete.
--
-- Gate: scripts/perf/equivalence-payments-rls.sql -v m445=1 -v m446=1 (lists every difference by role). Idempotent. Self-recording.
--
-- ROLLBACK (manual), the old policy:
--   DROP POLICY "Staff can read own org payment refunds" ON public.payment_refunds;
--   CREATE POLICY "Staff can read own org payment refunds" ON public.payment_refunds FOR SELECT TO authenticated
--     USING (org_id = (SELECT public.get_user_org_id()) AND EXISTS (SELECT 1 FROM public.bookings bk WHERE bk.id = payment_refunds.booking_id
--       AND (bk.branch_id = (SELECT public.get_user_branch_id()) OR (SELECT public.get_user_role()) = 'admin'::user_role)));
--   DELETE FROM public.schema_migrations WHERE version = '446';

BEGIN;
SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS "Staff can read own org payment refunds" ON public.payment_refunds;
CREATE POLICY "Staff can read own org payment refunds" ON public.payment_refunds FOR SELECT TO authenticated
  USING (
    org_id = (SELECT public.get_user_org_id())
    AND EXISTS (
      SELECT 1 FROM public.bookings bk
      WHERE bk.id = payment_refunds.booking_id
        AND (
          bk.branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])
          OR bk.branch_id = (SELECT public.get_user_branch_id())
          OR (SELECT public.get_user_role()) IN ('admin'::user_role, 'admin_viewer'::user_role)
        )
    )
  );

INSERT INTO public.schema_migrations (version, name) VALUES ('446', 'refunds-rls-follow-payments')
ON CONFLICT (version) DO NOTHING;

COMMIT;
