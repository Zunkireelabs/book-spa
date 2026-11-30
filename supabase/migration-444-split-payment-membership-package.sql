-- Migration 444: split payment (multiple tenders) for membership enroll / top-up / renew and package sale.
-- Additive + backward compatible: every changed RPC gains `p_tenders jsonb DEFAULT NULL`; NULL keeps the
-- old single-p_payment_mode path unchanged, so a frontend that predates this keeps working mid-deploy.
--
--   * public._split_tenders(): one shared validator (each amount > 0, mode non-empty <= 40 chars and not a
--     wallet mode, rounded-2dp sum must equal the expected total) used by all five RPCs.
--   * Membership: one membership_transactions row per tender (ledger + trg_membership_recompute + every
--     money reader already work per row, so no reader change).
--   * Package: new append-only package_payments table + package_tenders view (security_invoker) = split rows
--     UNION legacy packages that have no package_payments rows (paid_amount / payment_method as before).
--     No backfill, no history rewrite, no double count. packages.payment_method = the single mode or the
--     display-only label 'Split'.
--   * Readers repointed to package_tenders: _dashboard_money_in (live body, was mig 392) and _rbh_period
--     (live body, was mig 420); the two JS readers move in the same PR.
--
-- NOTE on DROP FUNCTION: adding a parameter creates a NEW overload, and the old one would make
-- named-argument PostgREST calls ambiguous, so the old signatures are dropped first (the new ones accept
-- every old call because p_tenders defaults to NULL).
--
-- Reversal (only if no split rows exist yet; otherwise the new objects must stay):
--   restore migrations 234/156/236/156/185 function bodies + 392/420 reader bodies; DROP VIEW public.package_tenders;
--   DROP TABLE public.package_payments; DROP FUNCTION public._split_tenders(jsonb, numeric, text);
--   DELETE FROM public.schema_migrations WHERE version = '444';
-- Applied: stage 2026-11-29 (user-approved, psql) / prod HELD (CI applies it on merge to main, behind the production-db reviewer).

BEGIN;

-- ---- shared tender validator ------------------------------------------------
CREATE OR REPLACE FUNCTION public._split_tenders(p_tenders jsonb, p_expected numeric, p_ctx text)
RETURNS TABLE (amount numeric, payment_mode text)
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $fn$
DECLARE
  v_el   jsonb;
  v_amt  numeric;
  v_mode text;
  v_sum  numeric := 0;
BEGIN
  IF p_tenders IS NULL OR jsonb_typeof(p_tenders) <> 'array' OR jsonb_array_length(p_tenders) = 0 THEN
    RAISE EXCEPTION '%: at least one payment tender is required', p_ctx;
  END IF;
  FOR v_el IN SELECT * FROM jsonb_array_elements(p_tenders) LOOP
    BEGIN
      v_amt := round((v_el->>'amount')::numeric, 2);
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION '%: each tender amount must be a number', p_ctx;
    END;
    v_mode := btrim(v_el->>'payment_mode');
    IF v_amt IS NULL OR v_amt <= 0 THEN
      RAISE EXCEPTION '%: each tender amount must be greater than zero', p_ctx;
    END IF;
    IF v_mode IS NULL OR length(v_mode) = 0 OR length(v_mode) > 40 THEN
      RAISE EXCEPTION '%: each tender needs a payment_mode of 1-40 characters', p_ctx;
    END IF;
    IF public._dashboard_canon_mode(v_mode) IN ('Membership','ReferralWallet','VoucherWallet','ReferralVoucher','SessionPackage') THEN
      RAISE EXCEPTION '%: % cannot be used to pay this (it is a wallet, not money received)', p_ctx, v_mode;
    END IF;
    v_sum := v_sum + v_amt;
    amount := v_amt;
    payment_mode := v_mode;
    RETURN NEXT;
  END LOOP;
  IF v_sum <> round(p_expected, 2) THEN
    RAISE EXCEPTION '%: tenders total % does not match the amount % ', p_ctx, v_sum, round(p_expected, 2);
  END IF;
END;
$fn$;
REVOKE ALL ON FUNCTION public._split_tenders(jsonb, numeric, text) FROM PUBLIC, anon, authenticated;

-- ---- package_payments + package_tenders -------------------------------------
CREATE TABLE IF NOT EXISTS public.package_payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id   uuid NOT NULL REFERENCES public.packages(id),
  org_id       uuid NOT NULL,
  branch_id    uuid NOT NULL,
  amount       numeric(10,2) NOT NULL CHECK (amount > 0),
  payment_mode text NOT NULL,
  recorded_by  uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT package_payments_payment_mode_check
    CHECK (length(btrim(payment_mode)) > 0 AND length(payment_mode) <= 40)
);
CREATE INDEX IF NOT EXISTS package_payments_package_id_idx ON public.package_payments(package_id);
CREATE INDEX IF NOT EXISTS package_payments_branch_created_idx ON public.package_payments(branch_id, created_at);

ALTER TABLE public.package_payments ENABLE ROW LEVEL SECURITY;
-- Read access mirrors "Staff can read own org packages" (staff included: they see package sales today).
DROP POLICY IF EXISTS "Staff can read own org package payments" ON public.package_payments;
CREATE POLICY "Staff can read own org package payments"
  ON public.package_payments FOR SELECT TO authenticated
  USING (org_id = (SELECT get_user_org_id())
         AND (SELECT get_user_role()) IN ('staff','manager','admin','admin_viewer'));
-- Append-only: no INSERT/UPDATE/DELETE policy; writes only via issue_package() (SECURITY DEFINER).
REVOKE ALL ON public.package_payments FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.package_payments FROM authenticated;

CREATE OR REPLACE VIEW public.package_tenders WITH (security_invoker = true) AS
  SELECT pp.id AS payment_id, pp.package_id, pp.org_id, pp.branch_id, pk.issued_date,
         pp.amount, pp.payment_mode, pp.created_at, 'split'::text AS source
    FROM public.package_payments pp
    JOIN public.packages pk ON pk.id = pp.package_id
  UNION ALL
  SELECT pk.id, pk.id, pk.org_id, pk.branch_id, pk.issued_date,
         pk.paid_amount, COALESCE(pk.payment_method, 'Cash'), pk.created_at, 'legacy'::text
    FROM public.packages pk
   WHERE pk.paid_amount > 0
     AND NOT EXISTS (SELECT 1 FROM public.package_payments pp WHERE pp.package_id = pk.id);
REVOKE ALL ON public.package_tenders FROM anon;
GRANT SELECT ON public.package_tenders TO authenticated, service_role;

-- ---- RPCs (old signatures dropped: see header) --------------------------------
DROP FUNCTION IF EXISTS public.enroll_member(uuid, uuid, numeric, text, text, uuid, date);
CREATE OR REPLACE FUNCTION public.enroll_member(p_customer_id uuid, p_tier_id uuid, p_initial_deposit numeric, p_payment_mode text, p_notes text DEFAULT NULL::text, p_branch_id uuid DEFAULT NULL::uuid, p_activation_date date DEFAULT NULL::date, p_tenders jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role        user_role := get_user_role();
  v_caller_org  uuid      := get_user_org_id();
  v_cust_org    uuid;
  v_tier_org    uuid;
  v_membership  uuid;
  v_validity    int;
  v_today       date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
  v_tenders_given boolean := p_tenders IS NOT NULL AND jsonb_typeof(p_tenders) = 'array' AND jsonb_array_length(p_tenders) > 0;
  v_t            record;
  v_row_id       uuid;
BEGIN
  IF v_role NOT IN ('manager', 'admin', 'staff') THEN
    RAISE EXCEPTION 'enroll_member: manager, admin, or staff role required';
  END IF;

  IF p_initial_deposit IS NULL OR p_initial_deposit <= 0 THEN
    RAISE EXCEPTION 'enroll_member: initial deposit must be positive';
  END IF;

  IF p_tenders IS NOT NULL AND jsonb_typeof(p_tenders) <> 'array' THEN
    RAISE EXCEPTION 'enroll_member: p_tenders must be a JSON array';
  END IF;

  -- With p_tenders the per-row modes are validated by _split_tenders; p_payment_mode is then ignored.
  IF NOT v_tenders_given AND (p_payment_mode IS NULL
     OR length(trim(p_payment_mode)) = 0
     OR length(p_payment_mode) > 40) THEN
    RAISE EXCEPTION 'enroll_member: invalid payment_mode %', p_payment_mode;
  END IF;

  IF p_activation_date IS NOT NULL THEN
    IF v_role <> 'admin' THEN
      RAISE EXCEPTION 'enroll_member: only admin can backdate activation';
    END IF;
    IF p_activation_date > v_today THEN
      RAISE EXCEPTION 'enroll_member: activation date cannot be in the future';
    END IF;
  END IF;

  SELECT org_id INTO v_cust_org FROM public.customers      WHERE id = p_customer_id;
  SELECT org_id, validity_days INTO v_tier_org, v_validity FROM public.membership_tiers WHERE id = p_tier_id;

  IF v_cust_org IS NULL THEN
    RAISE EXCEPTION 'enroll_member: customer % not found', p_customer_id;
  END IF;
  IF v_tier_org IS NULL THEN
    RAISE EXCEPTION 'enroll_member: tier % not found', p_tier_id;
  END IF;
  IF v_cust_org IS DISTINCT FROM v_caller_org OR v_tier_org IS DISTINCT FROM v_caller_org THEN
    RAISE EXCEPTION 'enroll_member: customer and tier must be in your organization';
  END IF;

  INSERT INTO public.memberships (org_id, customer_id, tier_id, notes, created_by)
  VALUES (v_caller_org, p_customer_id, p_tier_id, p_notes, auth.uid())
  RETURNING id INTO v_membership;

  -- Initial deposit, inserted directly (not via record_membership_transaction,
  -- which is manager/admin-only) so a staff-enrolled member's first deposit
  -- still goes through the same trigger-driven balance recompute.
  IF v_tenders_given THEN
    -- Split payment: one deposit row per tender (the ledger and every money
    -- reader already work per row). _split_tenders enforces sum == deposit.
    FOR v_t IN SELECT * FROM public._split_tenders(p_tenders, p_initial_deposit, 'enroll_member') LOOP
      INSERT INTO public.membership_transactions
        (membership_id, org_id, kind, amount, payment_mode, performed_by, notes, branch_id)
      VALUES
        (v_membership, v_caller_org, 'deposit', v_t.amount, v_t.payment_mode, auth.uid(), 'Initial enrollment deposit', p_branch_id);
    END LOOP;
  ELSE
    INSERT INTO public.membership_transactions
      (membership_id, org_id, kind, amount, payment_mode, performed_by, notes, branch_id)
    VALUES
      (v_membership, v_caller_org, 'deposit', p_initial_deposit, p_payment_mode, auth.uid(), 'Initial enrollment deposit', p_branch_id);
  END IF;

  IF p_activation_date IS NOT NULL THEN
    -- trg_membership_recompute already ran via the INSERT above. It only sets
    -- activation_date when this deposit crossed the tier's advance_amount
    -- threshold; if it didn't, there is no activation event to backdate.
    IF NOT EXISTS (
      SELECT 1 FROM public.memberships
      WHERE id = v_membership AND activation_date IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'enroll_member: deposit does not meet the tier threshold -- nothing to backdate';
    END IF;

    UPDATE public.memberships
       SET activation_date = p_activation_date,
           expiry_date     = p_activation_date + (v_validity || ' days')::interval,
           created_at      = p_activation_date::timestamp AT TIME ZONE 'Asia/Kathmandu'
     WHERE id = v_membership;

    UPDATE public.membership_transactions
       SET created_at = p_activation_date::timestamp AT TIME ZONE 'Asia/Kathmandu'
     WHERE membership_id = v_membership AND kind = 'deposit';
  END IF;

  RETURN v_membership;
END;
$function$;
REVOKE ALL ON FUNCTION public.enroll_member(uuid, uuid, numeric, text, text, uuid, date, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enroll_member(uuid, uuid, numeric, text, text, uuid, date, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.enroll_member(uuid, uuid, numeric, text, text, uuid, date, jsonb) TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.record_membership_transaction(uuid, text, numeric, text, uuid, uuid, text, uuid);
CREATE OR REPLACE FUNCTION public.record_membership_transaction(p_membership_id uuid, p_kind text, p_amount numeric, p_payment_mode text DEFAULT NULL::text, p_booking_id uuid DEFAULT NULL::uuid, p_payment_id uuid DEFAULT NULL::uuid, p_notes text DEFAULT NULL::text, p_branch_id uuid DEFAULT NULL::uuid, p_tenders jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role         user_role := get_user_role();
  v_caller_org   uuid      := get_user_org_id();
  v_mem_org      uuid;
  v_balance      numeric(12,2);
  v_activation   date;
  v_expiry       date;
  v_perk_used    timestamptz;
  v_txn_id       uuid;
  v_tenders_given boolean := p_tenders IS NOT NULL AND jsonb_typeof(p_tenders) = 'array' AND jsonb_array_length(p_tenders) > 0;
  v_t            record;
  v_row_id       uuid;
BEGIN
  IF p_kind NOT IN ('deposit','deduction','birthday_perk','adjustment') THEN
    RAISE EXCEPTION 'record_membership_transaction: invalid kind %', p_kind;
  END IF;

  IF p_tenders IS NOT NULL AND jsonb_typeof(p_tenders) <> 'array' THEN
    RAISE EXCEPTION 'record_membership_transaction: p_tenders must be a JSON array';
  END IF;

  IF v_tenders_given AND p_kind <> 'deposit' THEN
    RAISE EXCEPTION 'record_membership_transaction: p_tenders is only valid for a deposit';
  END IF;

  -- Lock the membership row + load current state.
  SELECT org_id, balance, activation_date, expiry_date, birthday_perk_used_at
    INTO v_mem_org, v_balance, v_activation, v_expiry, v_perk_used
  FROM public.memberships
  WHERE id = p_membership_id
  FOR UPDATE;

  IF v_mem_org IS NULL THEN
    RAISE EXCEPTION 'record_membership_transaction: membership % not found', p_membership_id;
  END IF;

  IF v_mem_org IS DISTINCT FROM v_caller_org THEN
    RAISE EXCEPTION 'record_membership_transaction: membership is not in your organization';
  END IF;

  -- Per-kind authorization + sign/business-rule checks.
  IF p_kind IN ('deposit','deduction','birthday_perk') THEN
    IF v_role NOT IN ('manager','admin') THEN
      RAISE EXCEPTION 'record_membership_transaction: manager or admin role required';
    END IF;
  ELSIF p_kind = 'adjustment' THEN
    IF v_role <> 'admin' THEN
      RAISE EXCEPTION 'record_membership_transaction: adjustments are admin-only';
    END IF;
    IF p_notes IS NULL OR length(btrim(p_notes)) = 0 THEN
      RAISE EXCEPTION 'record_membership_transaction: adjustment requires a note';
    END IF;
  END IF;

  IF p_kind = 'deposit' AND p_amount <= 0 THEN
    RAISE EXCEPTION 'record_membership_transaction: deposit amount must be positive';
  END IF;

  IF p_kind = 'deduction' THEN
    IF p_amount >= 0 THEN
      RAISE EXCEPTION 'record_membership_transaction: deduction amount must be negative';
    END IF;
    IF abs(p_amount) > v_balance THEN
      RAISE EXCEPTION 'record_membership_transaction: insufficient balance (have %, need %)',
        v_balance, abs(p_amount);
    END IF;
  END IF;

  IF p_kind = 'birthday_perk' THEN
    IF p_amount <> 0 THEN
      RAISE EXCEPTION 'record_membership_transaction: birthday_perk amount must be 0';
    END IF;
    IF v_activation IS NULL THEN
      RAISE EXCEPTION 'record_membership_transaction: birthday perk requires an active membership';
    END IF;
    IF v_perk_used IS NOT NULL
       AND v_perk_used::date >= v_activation
       AND v_perk_used::date <= COALESCE(v_expiry, v_activation) THEN
      RAISE EXCEPTION 'record_membership_transaction: birthday perk already used in current cycle';
    END IF;
  END IF;

  -- Append the ledger row.
  IF v_tenders_given THEN
    -- Split deposit: one ledger row per tender; returns the first row's id.
    FOR v_t IN SELECT * FROM public._split_tenders(p_tenders, p_amount, 'record_membership_transaction') LOOP
      INSERT INTO public.membership_transactions
        (membership_id, org_id, kind, amount, payment_mode, booking_id, payment_id, performed_by, notes, branch_id)
      VALUES
        (p_membership_id, v_mem_org, p_kind, v_t.amount, v_t.payment_mode, p_booking_id, p_payment_id, auth.uid(), p_notes, p_branch_id)
      RETURNING id INTO v_row_id;
      IF v_txn_id IS NULL THEN v_txn_id := v_row_id; END IF;
    END LOOP;
  ELSE
    INSERT INTO public.membership_transactions
      (membership_id, org_id, kind, amount, payment_mode, booking_id, payment_id, performed_by, notes, branch_id)
    VALUES
      (p_membership_id, v_mem_org, p_kind, p_amount, p_payment_mode, p_booking_id, p_payment_id, auth.uid(), p_notes, p_branch_id)
    RETURNING id INTO v_txn_id;
  END IF;

  -- Birthday perk side-effect: stamp the membership so we can block another in
  -- the same cycle. (The trigger handles balance/total_deposited/activation.)
  IF p_kind = 'birthday_perk' THEN
    UPDATE public.memberships
       SET birthday_perk_used_at = now()
     WHERE id = p_membership_id;
  END IF;

  RETURN v_txn_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.record_membership_transaction(uuid, text, numeric, text, uuid, uuid, text, uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_membership_transaction(uuid, text, numeric, text, uuid, uuid, text, uuid, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.record_membership_transaction(uuid, text, numeric, text, uuid, uuid, text, uuid, jsonb) TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.record_membership_transaction_backdated(uuid, text, numeric, text, text, uuid, date);
CREATE OR REPLACE FUNCTION public.record_membership_transaction_backdated(p_membership_id uuid, p_kind text, p_amount numeric, p_payment_mode text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_branch_id uuid DEFAULT NULL::uuid, p_backdated_at date DEFAULT NULL::date, p_tenders jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role        user_role := get_user_role();
  v_caller_org  uuid      := get_user_org_id();
  v_mem_org     uuid;
  v_balance     numeric(12,2);
  v_activation  date;
  v_today       date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
  v_backdated_ts timestamptz;
  v_txn_id      uuid;
  v_tenders_given boolean := p_tenders IS NOT NULL AND jsonb_typeof(p_tenders) = 'array' AND jsonb_array_length(p_tenders) > 0;
  v_t            record;
  v_row_id       uuid;
BEGIN
  IF v_role <> 'admin' THEN
    RAISE EXCEPTION 'record_membership_transaction_backdated: admin role required';
  END IF;

  IF p_kind NOT IN ('deposit','deduction','adjustment') THEN
    RAISE EXCEPTION 'record_membership_transaction_backdated: invalid kind %', p_kind;
  END IF;

  IF p_tenders IS NOT NULL AND jsonb_typeof(p_tenders) <> 'array' THEN
    RAISE EXCEPTION 'record_membership_transaction_backdated: p_tenders must be a JSON array';
  END IF;

  IF v_tenders_given AND p_kind <> 'deposit' THEN
    RAISE EXCEPTION 'record_membership_transaction_backdated: p_tenders is only valid for a deposit';
  END IF;

  IF p_backdated_at IS NULL THEN
    RAISE EXCEPTION 'record_membership_transaction_backdated: backdated_at is required';
  END IF;

  IF p_backdated_at > v_today THEN
    RAISE EXCEPTION 'record_membership_transaction_backdated: date cannot be in the future';
  END IF;

  -- Lock the membership row + load current state.
  SELECT org_id, balance, activation_date
    INTO v_mem_org, v_balance, v_activation
  FROM public.memberships
  WHERE id = p_membership_id
  FOR UPDATE;

  IF v_mem_org IS NULL THEN
    RAISE EXCEPTION 'record_membership_transaction_backdated: membership % not found', p_membership_id;
  END IF;

  IF v_mem_org IS DISTINCT FROM v_caller_org THEN
    RAISE EXCEPTION 'record_membership_transaction_backdated: membership is not in your organization';
  END IF;

  IF v_activation IS NULL THEN
    RAISE EXCEPTION 'record_membership_transaction_backdated: membership is not yet active — use enroll_member backdating instead';
  END IF;

  -- A closed day's daily_reports snapshot is permanent and never recomputed (no
  -- reopen mechanism exists) — backdating into it would leave memberships.balance
  -- correct but that day's reported revenue silently wrong forever. Mirror the
  -- DAY_LOCKED posture other mutation paths already enforce for closed days.
  IF p_branch_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.daily_reports
      WHERE branch_id = p_branch_id
        AND report_date = p_backdated_at
    ) THEN
      RAISE EXCEPTION 'record_membership_transaction_backdated: that day has already been closed for this branch';
    END IF;
  END IF;

  -- Per-kind sign/business-rule checks (mirrors record_membership_transaction).
  IF p_kind = 'deposit' AND p_amount <= 0 THEN
    RAISE EXCEPTION 'record_membership_transaction_backdated: deposit amount must be positive';
  END IF;

  IF p_kind = 'deduction' THEN
    IF p_amount >= 0 THEN
      RAISE EXCEPTION 'record_membership_transaction_backdated: deduction amount must be negative';
    END IF;
    IF abs(p_amount) > v_balance THEN
      RAISE EXCEPTION 'record_membership_transaction_backdated: insufficient balance (have %, need %)',
        v_balance, abs(p_amount);
    END IF;
  END IF;

  IF p_kind = 'adjustment' THEN
    IF p_notes IS NULL OR length(btrim(p_notes)) = 0 THEN
      RAISE EXCEPTION 'record_membership_transaction_backdated: adjustment requires a note';
    END IF;
  END IF;

  v_backdated_ts := p_backdated_at::timestamp AT TIME ZONE 'Asia/Kathmandu';

  -- Append the ledger row with an explicit created_at. trg_membership_recompute
  -- (migration-045) fires normally — see header note on why that's safe.
  IF v_tenders_given THEN
    FOR v_t IN SELECT * FROM public._split_tenders(p_tenders, p_amount, 'record_membership_transaction_backdated') LOOP
      INSERT INTO public.membership_transactions
        (membership_id, org_id, kind, amount, payment_mode, performed_by, notes, branch_id, created_at)
      VALUES
        (p_membership_id, v_mem_org, p_kind, v_t.amount, v_t.payment_mode, auth.uid(), p_notes, p_branch_id, v_backdated_ts)
      RETURNING id INTO v_row_id;
      IF v_txn_id IS NULL THEN v_txn_id := v_row_id; END IF;
    END LOOP;
  ELSE
    INSERT INTO public.membership_transactions
      (membership_id, org_id, kind, amount, payment_mode, performed_by, notes, branch_id, created_at)
    VALUES
      (p_membership_id, v_mem_org, p_kind, p_amount, p_payment_mode, auth.uid(), p_notes, p_branch_id, v_backdated_ts)
    RETURNING id INTO v_txn_id;
  END IF;

  RETURN v_txn_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.record_membership_transaction_backdated(uuid, text, numeric, text, text, uuid, date, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_membership_transaction_backdated(uuid, text, numeric, text, text, uuid, date, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.record_membership_transaction_backdated(uuid, text, numeric, text, text, uuid, date, jsonb) TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.renew_membership(uuid, numeric, text, uuid, text, uuid);
CREATE OR REPLACE FUNCTION public.renew_membership(p_membership_id uuid, p_amount numeric, p_payment_mode text, p_tier_id uuid DEFAULT NULL::uuid, p_notes text DEFAULT NULL::text, p_branch_id uuid DEFAULT NULL::uuid, p_tenders jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role         user_role := get_user_role();
  v_caller_org   uuid      := get_user_org_id();
  v_mem_org      uuid;
  v_current_tier uuid;
  v_final_tier   uuid;
  v_tier_org     uuid;
  v_validity     int;
  v_activation   date;
  v_balance      numeric(12,2);
  v_txn_id       uuid;
BEGIN
  IF v_role NOT IN ('manager','admin') THEN
    RAISE EXCEPTION 'renew_membership: manager or admin role required';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'renew_membership: amount must be positive';
  END IF;

  -- Lock the membership row + load current state.
  SELECT org_id, tier_id, balance
    INTO v_mem_org, v_current_tier, v_balance
  FROM public.memberships
  WHERE id = p_membership_id
  FOR UPDATE;

  IF v_mem_org IS NULL THEN
    RAISE EXCEPTION 'renew_membership: membership % not found', p_membership_id;
  END IF;

  IF v_mem_org IS DISTINCT FROM v_caller_org THEN
    RAISE EXCEPTION 'renew_membership: membership is not in your organization';
  END IF;

  -- Optional tier change.
  v_final_tier := COALESCE(p_tier_id, v_current_tier);
  IF p_tier_id IS NOT NULL AND p_tier_id IS DISTINCT FROM v_current_tier THEN
    SELECT org_id INTO v_tier_org FROM public.membership_tiers WHERE id = p_tier_id;
    IF v_tier_org IS NULL THEN
      RAISE EXCEPTION 'renew_membership: tier % not found', p_tier_id;
    END IF;
    IF v_tier_org IS DISTINCT FROM v_caller_org THEN
      RAISE EXCEPTION 'renew_membership: tier must be in your organization';
    END IF;
    UPDATE public.memberships SET tier_id = p_tier_id WHERE id = p_membership_id;
  END IF;

  SELECT validity_days INTO v_validity FROM public.membership_tiers WHERE id = v_final_tier;

  -- Forfeit any balance left over from the expired cycle -- renewal starts a
  -- fresh cycle, so old unspent money is written off (visible in history as
  -- an adjustment row, not dropped).
  IF v_balance <> 0 THEN
    INSERT INTO public.membership_transactions
      (membership_id, org_id, kind, amount, performed_by, notes, branch_id)
    VALUES
      (p_membership_id, v_mem_org, 'adjustment', -v_balance, auth.uid(),
       'Previous cycle balance forfeited on renewal.', p_branch_id);
  END IF;

  -- Record the deposit (trigger recomputes total_deposited/balance; won't
  -- touch activation_date/expiry_date since they're already set).
  v_txn_id := public.record_membership_transaction(
    p_membership_id, 'deposit', p_amount, p_payment_mode, NULL, NULL,
    COALESCE(p_notes, 'Renewal deposit'), p_branch_id, p_tenders
  );

  -- Start a fresh cycle on this same row.
  v_activation := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
  UPDATE public.memberships
     SET activation_date = v_activation,
         expiry_date     = v_activation + (v_validity || ' days')::interval
   WHERE id = p_membership_id;

  RETURN v_txn_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.renew_membership(uuid, numeric, text, uuid, text, uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.renew_membership(uuid, numeric, text, uuid, text, uuid, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.renew_membership(uuid, numeric, text, uuid, text, uuid, jsonb) TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.issue_package(uuid, uuid, uuid, uuid, text, text, date, date, numeric, integer, text, text, numeric, text, text);
CREATE OR REPLACE FUNCTION public.issue_package(p_org_id uuid, p_branch_id uuid, p_package_type_id uuid, p_customer_id uuid DEFAULT NULL::uuid, p_guest_name text DEFAULT NULL::text, p_guest_info text DEFAULT NULL::text, p_issued_date date DEFAULT NULL::date, p_expiry_date date DEFAULT NULL::date, p_paid_amount numeric DEFAULT NULL::numeric, p_sessions_total integer DEFAULT NULL::integer, p_remarks text DEFAULT NULL::text, p_discount_type text DEFAULT NULL::text, p_discount_value numeric DEFAULT NULL::numeric, p_due_holder_name text DEFAULT NULL::text, p_payment_method text DEFAULT NULL::text, p_tenders jsonb DEFAULT NULL::jsonb)
 RETURNS packages
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role            user_role := get_user_role();
  v_org             uuid      := get_user_org_id();
  v_branch_org      uuid;
  v_customer_org    uuid;
  v_type            record;
  v_issued          date := COALESCE(p_issued_date, (now() AT TIME ZONE 'Asia/Kathmandu')::date);
  v_expiry          date;
  v_base_amount     numeric(10,2);
  v_discount_amount numeric(10,2) := 0;
  v_final_amount    numeric(10,2);
  v_row             public.packages;
  v_tenders_given   boolean := p_tenders IS NOT NULL AND jsonb_typeof(p_tenders) = 'array' AND jsonb_array_length(p_tenders) > 0;
  v_pay_method      text := NULLIF(btrim(COALESCE(p_payment_method, '')), '');
  v_t               record;
BEGIN
  IF v_role NOT IN ('manager','admin') THEN
    RAISE EXCEPTION 'issue_package: manager or admin role required';
  END IF;

  IF p_org_id IS NULL OR p_org_id IS DISTINCT FROM v_org THEN
    RAISE EXCEPTION 'issue_package: org_id does not match your organization';
  END IF;

  IF p_customer_id IS NULL AND (p_guest_name IS NULL OR length(btrim(p_guest_name)) = 0) THEN
    RAISE EXCEPTION 'issue_package: either customer_id or guest_name is required';
  END IF;

  SELECT org_id INTO v_branch_org FROM public.branches WHERE id = p_branch_id;
  IF v_branch_org IS NULL OR v_branch_org IS DISTINCT FROM v_org THEN
    RAISE EXCEPTION 'issue_package: branch is not in your organization';
  END IF;

  IF p_customer_id IS NOT NULL THEN
    SELECT org_id INTO v_customer_org FROM public.customers WHERE id = p_customer_id;
    IF v_customer_org IS NULL OR v_customer_org IS DISTINCT FROM v_org THEN
      RAISE EXCEPTION 'issue_package: customer is not in your organization';
    END IF;
  END IF;

  SELECT * INTO v_type FROM public.package_types
  WHERE id = p_package_type_id AND org_id = v_org;
  IF v_type IS NULL THEN
    RAISE EXCEPTION 'issue_package: package type not found in your organization';
  END IF;

  v_expiry := COALESCE(p_expiry_date, v_issued + make_interval(days => v_type.validity_days));

  IF v_expiry < v_issued THEN
    RAISE EXCEPTION 'issue_package: expiry_date cannot be before issued_date';
  END IF;

  IF p_paid_amount IS NULL OR p_paid_amount < 0 THEN
    RAISE EXCEPTION 'issue_package: paid_amount must be zero or greater';
  END IF;

  IF p_tenders IS NOT NULL AND jsonb_typeof(p_tenders) <> 'array' THEN
    RAISE EXCEPTION 'issue_package: p_tenders must be a JSON array';
  END IF;

  -- Split payment: validate tenders (sum == paid_amount, no wallet modes) before
  -- anything is written. packages.payment_method keeps the single mode, or the
  -- display-only label 'Split'; money readers use package_tenders, not this column.
  IF v_tenders_given THEN
    SELECT CASE WHEN count(DISTINCT payment_mode) = 1 THEN min(payment_mode) ELSE 'Split' END
      INTO v_pay_method
      FROM public._split_tenders(p_tenders, p_paid_amount, 'issue_package');
  END IF;

  IF COALESCE(p_sessions_total, v_type.default_sessions) IS NULL
     OR COALESCE(p_sessions_total, v_type.default_sessions) <= 0 THEN
    RAISE EXCEPTION 'issue_package: sessions_total must be greater than zero';
  END IF;

  -- Discount + due-balance: the type's price is fixed (base_amount), staff
  -- can discount it (percentage or a flat NPR amount), and if paid_amount
  -- falls short of the discounted total, a responsible person is required —
  -- mirrors migration-177's v_due_holder IS NULL guard for bookings. A type
  -- with no standard_price (e.g. a legacy seed row) skips all of this —
  -- base_amount/final_amount stay NULL, meaning "not tracked", not "settled".
  v_base_amount := v_type.standard_price;

  IF v_base_amount IS NOT NULL THEN
    IF p_discount_type IS NOT NULL THEN
      IF p_discount_type NOT IN ('percentage','fixed') THEN
        RAISE EXCEPTION 'issue_package: discount_type must be percentage or fixed';
      END IF;
      -- Reject an out-of-range discount_value outright rather than silently
      -- clamping it — clamping-only would still charge the correct amount
      -- but persist a misleading raw value (e.g. a typed "500" for a
      -- percentage discount would store discount_value=500 even though only
      -- 100% was actually applied), corrupting any future reporting off this
      -- column. Matches BookingActionModal's existing hard-reject pattern
      -- for the equivalent booking-discount input.
      IF p_discount_value IS NOT NULL AND p_discount_value < 0 THEN
        RAISE EXCEPTION 'issue_package: discount_value cannot be negative';
      END IF;
      IF p_discount_type = 'percentage' THEN
        IF COALESCE(p_discount_value, 0) > 100 THEN
          RAISE EXCEPTION 'issue_package: percentage discount cannot exceed 100';
        END IF;
        v_discount_amount := round(v_base_amount * COALESCE(p_discount_value, 0) / 100, 2);
      ELSE
        IF COALESCE(p_discount_value, 0) > v_base_amount THEN
          RAISE EXCEPTION 'issue_package: fixed discount cannot exceed the package price';
        END IF;
        v_discount_amount := COALESCE(p_discount_value, 0);
      END IF;
    END IF;

    v_final_amount := v_base_amount - v_discount_amount;

    IF p_paid_amount > v_final_amount THEN
      RAISE EXCEPTION 'issue_package: paid_amount cannot exceed the discounted total';
    END IF;

    IF p_paid_amount < v_final_amount AND btrim(COALESCE(p_due_holder_name, '')) = '' THEN
      RAISE EXCEPTION 'issue_package: a responsible person name is required when paid_amount is less than the total due';
    END IF;
  END IF;

  INSERT INTO public.packages (
    org_id, branch_id, package_type_id, service_id, customer_id, guest_name,
    guest_info, issued_date, expiry_date, paid_amount, sessions_total, remarks,
    issued_by, base_amount, discount_type, discount_value, discount_amount,
    final_amount, due_holder_name, payment_method
  )
  VALUES (
    v_org, p_branch_id, p_package_type_id, v_type.service_id, p_customer_id,
    btrim(p_guest_name), p_guest_info, v_issued, v_expiry, p_paid_amount,
    COALESCE(p_sessions_total, v_type.default_sessions), p_remarks, auth.uid(),
    v_base_amount, p_discount_type, p_discount_value, v_discount_amount,
    v_final_amount, NULLIF(btrim(COALESCE(p_due_holder_name, '')), ''),
    v_pay_method
  )
  RETURNING * INTO v_row;

  IF v_tenders_given THEN
    FOR v_t IN SELECT * FROM public._split_tenders(p_tenders, p_paid_amount, 'issue_package') LOOP
      INSERT INTO public.package_payments (package_id, org_id, branch_id, amount, payment_mode, recorded_by)
      VALUES (v_row.id, v_org, p_branch_id, v_t.amount, v_t.payment_mode, auth.uid());
    END LOOP;
  END IF;

  RETURN v_row;
END;
$function$;
REVOKE ALL ON FUNCTION public.issue_package(uuid, uuid, uuid, uuid, text, text, date, date, numeric, integer, text, text, numeric, text, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.issue_package(uuid, uuid, uuid, uuid, text, text, date, date, numeric, integer, text, text, numeric, text, text, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.issue_package(uuid, uuid, uuid, uuid, text, text, date, date, numeric, integer, text, text, numeric, text, text, jsonb) TO authenticated, service_role;

-- ---- money readers -> package_tenders (CREATE OR REPLACE keeps existing grants) ----
CREATE OR REPLACE FUNCTION public._dashboard_money_in(p_branches uuid[], p_day date)
 RETURNS TABLE(payment_mode text, amount numeric, src text, branch_id uuid, at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH w AS (SELECT p_day::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d0, (p_day + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d1),
  skip AS (SELECT unnest(ARRAY['Membership', 'ReferralWallet', 'VoucherWallet', 'ReferralVoucher', 'SessionPackage']) AS m)
  SELECT public._dashboard_canon_mode(x.payment_mode) AS payment_mode, x.amount, x.src, x.branch_id, x.at FROM (
    SELECT p.payment_mode, p.amount, 'booking'::text AS src, pb.branch_id, p.created_at AS at FROM public.payments p JOIN public.bookings pb ON pb.id = p.booking_id, w
     WHERE pb.branch_id = ANY (p_branches) AND p.created_at >= w.d0 AND p.created_at < w.d1
    UNION ALL
    SELECT sp.payment_mode, sp.amount, 'product', ps.branch_id, sp.created_at FROM public.product_sale_payments sp JOIN public.product_sales ps ON ps.id = sp.sale_id, w
     WHERE ps.branch_id = ANY (p_branches) AND ps.refunded_at IS NULL AND ps.created_at >= w.d0 AND ps.created_at < w.d1
    UNION ALL
    SELECT vp.payment_mode, vp.amount, 'voucher', v.branch_id, vp.created_at FROM public.voucher_payments vp JOIN public.vouchers v ON v.id = vp.voucher_id
     WHERE v.branch_id = ANY (p_branches) AND v.issued_date = p_day
    UNION ALL
    SELECT COALESCE(mt.payment_mode, 'Cash'), mt.amount, 'membership', mt.branch_id, mt.created_at FROM public.membership_transactions mt, w
     WHERE mt.kind = 'deposit' AND mt.branch_id = ANY (p_branches) AND mt.created_at >= w.d0 AND mt.created_at < w.d1
    UNION ALL
    SELECT pt.payment_mode, pt.amount, 'package', pt.branch_id, pt.created_at FROM public.package_tenders pt
     WHERE pt.branch_id = ANY (p_branches) AND pt.issued_date = p_day
  ) x WHERE public._dashboard_canon_mode(x.payment_mode) NOT IN (SELECT m FROM skip) AND x.amount <> 0;
$function$;

CREATE OR REPLACE FUNCTION public._rbh_period(p_org uuid, p_ids uuid[], p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  d0 timestamptz := p_from::timestamp AT TIME ZONE 'Asia/Kathmandu';
  d1 timestamptz := (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu';
  v_prepaid text[] := ARRAY['Membership', 'SessionPackage', 'VoucherWallet', 'ReferralWallet', 'ReferralVoucher'];
  v_refunds numeric; v_prod numeric; v_delivered numeric; v_sales numeric;
  v_use_mem numeric; v_use_pkg numeric; v_use_vch numeric; v_use_oth numeric; v_use numeric; v_prod_wallet numeric;
  v_sold_mem numeric; v_sold_vch numeric; v_sold_pkg numeric; v_sold numeric;
  v_cash numeric; v_card numeric; v_qr numeric; v_other numeric; v_cash_in numeric;
  v_notpaid numeric; v_overpaid numeric; v_refunded_delivered numeric; v_before numeric; v_earlier numeric; v_advance numeric; v_other_net numeric; v_refunds_line numeric;
  v_made int; v_active int; v_completed int; v_open int; v_cancelled int; v_noshow int;
  v_rows jsonb; v_booked int; v_working int; v_custs int; v_ret int; v_top_name text; v_top_share numeric;
BEGIN
  SELECT COALESCE(sum(rf.amount), 0) INTO v_refunds
    FROM public.payment_refunds rf JOIN public.bookings b ON b.id = rf.booking_id
   WHERE b.branch_id = ANY (p_ids) AND rf.created_at >= d0 AND rf.created_at < d1;
  SELECT COALESCE(sum(ps.total_amount), 0) INTO v_prod
    FROM public.product_sales ps
   WHERE ps.branch_id = ANY (p_ids) AND ps.refunded_at IS NULL AND ps.created_at >= d0 AND ps.created_at < d1;

  -- Services delivered: Completed bookings dated in the period at their final price less refunds on them, plus the payments kept on No Show
  -- bookings dated in the period. The same per-booking rows feed the bridge lines below, so Sales and the bridge cannot drift apart.
  SELECT COALESCE(jsonb_agg(to_jsonb(r)), '[]'::jsonb) INTO v_rows FROM (
    SELECT b.id, b.status::text AS st, b.date AS dt, b.final_amount AS final,
           COALESCE(pp.pay, 0) AS pay, COALESCE(pp.bef, 0) AS bef, COALESCE(pp.inp, 0) AS inp,
           COALESCE(pp.pm, 0) AS pm, COALESCE(pp.pk, 0) AS pk, COALESCE(pp.pv, 0) AS pv, COALESCE(pp.po, 0) AS po,
           COALESCE(rr.thru, 0) AS ref_thru, COALESCE(rr.inn, 0) AS ref_in, COALESCE(NULLIF(b.service_name_snapshot, ''), 'Other') AS svc
      FROM public.bookings b
      LEFT JOIN LATERAL (
        SELECT sum(p.amount) AS pay,
               sum(p.amount) FILTER (WHERE NOT (public._dashboard_canon_mode(p.payment_mode) = ANY (v_prepaid)) AND p.created_at < d0) AS bef,
               sum(p.amount) FILTER (WHERE NOT (public._dashboard_canon_mode(p.payment_mode) = ANY (v_prepaid)) AND p.created_at >= d0) AS inp,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) = 'Membership') AS pm,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) = 'SessionPackage') AS pk,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) = 'VoucherWallet') AS pv,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) = ANY (v_prepaid) AND public._dashboard_canon_mode(p.payment_mode) NOT IN ('Membership', 'SessionPackage', 'VoucherWallet')) AS po
          FROM public.payments p WHERE p.booking_id = b.id AND p.created_at < d1) pp ON true
      LEFT JOIN LATERAL (
        SELECT sum(rf.amount) AS thru, sum(rf.amount) FILTER (WHERE rf.created_at >= d0) AS inn
          FROM public.payment_refunds rf WHERE rf.booking_id = b.id AND rf.created_at < d1) rr ON true
     WHERE b.branch_id = ANY (p_ids)
       AND ((b.date >= p_from AND b.date <= p_to AND b.status::text IN ('Completed', 'No Show'))
            OR EXISTS (SELECT 1 FROM public.payments p WHERE p.booking_id = b.id AND p.created_at >= d0 AND p.created_at < d1)
            OR EXISTS (SELECT 1 FROM public.payment_refunds rf WHERE rf.booking_id = b.id AND rf.created_at >= d0 AND rf.created_at < d1))
  ) r;

  WITH k AS (
    SELECT t.*, (t.st = 'Completed' AND t.dt >= p_from AND t.dt <= p_to) AS is_c, (t.st = 'No Show' AND t.dt >= p_from AND t.dt <= p_to) AS is_n,
           t.final - t.pay AS s
      FROM jsonb_to_recordset(v_rows) AS t(id uuid, st text, dt date, final numeric, pay numeric, bef numeric, inp numeric, pm numeric, pk numeric, pv numeric, po numeric, ref_thru numeric, ref_in numeric, svc text)
  )
  SELECT
    COALESCE(sum(final - ref_thru) FILTER (WHERE is_c), 0) + COALESCE(sum(pay) FILTER (WHERE is_n), 0),
    COALESCE(sum(GREATEST(s, 0)) FILTER (WHERE is_c), 0),
    COALESCE(sum(GREATEST(-s, 0)) FILTER (WHERE is_c), 0),
    COALESCE(sum(bef) FILTER (WHERE is_c OR is_n), 0),
    COALESCE(sum(inp) FILTER (WHERE st IN ('Completed', 'No Show') AND NOT is_c AND NOT is_n AND dt < p_from), 0),
    COALESCE(sum(inp) FILTER (WHERE st <> 'Cancelled' AND NOT is_c AND NOT is_n AND NOT (st IN ('Completed', 'No Show') AND dt < p_from)), 0),
    COALESCE(sum(inp - ref_in) FILTER (WHERE st = 'Cancelled'), 0),
    COALESCE(sum(ref_in) FILTER (WHERE st <> 'Cancelled'), 0),
    COALESCE(sum(pm) FILTER (WHERE is_c OR is_n), 0), COALESCE(sum(pk) FILTER (WHERE is_c OR is_n), 0),
    COALESCE(sum(pv) FILTER (WHERE is_c OR is_n), 0), COALESCE(sum(po) FILTER (WHERE is_c OR is_n), 0),
    COALESCE(sum(ref_thru) FILTER (WHERE is_c), 0)
    INTO v_delivered, v_notpaid, v_overpaid, v_before, v_earlier, v_advance, v_other_net, v_refunds_line, v_use_mem, v_use_pkg, v_use_vch, v_use_oth, v_refunded_delivered
    FROM k;
  v_sales := v_delivered + v_prod;

  -- Paid from prepaid: the prepaid-mode payments above (on the period's delivered bookings) + wallet-mode product payments in the period.
  SELECT v_use_mem + COALESCE(sum(amount) FILTER (WHERE mode = 'Membership'), 0), v_use_pkg + COALESCE(sum(amount) FILTER (WHERE mode = 'SessionPackage'), 0),
         v_use_vch + COALESCE(sum(amount) FILTER (WHERE mode = 'VoucherWallet'), 0),
         v_use_oth + COALESCE(sum(amount) FILTER (WHERE mode NOT IN ('Membership', 'SessionPackage', 'VoucherWallet')), 0)
    INTO v_use_mem, v_use_pkg, v_use_vch, v_use_oth
    FROM (SELECT public._dashboard_canon_mode(COALESCE(pp.payment_mode, ps.payment_mode)) AS mode, COALESCE(pp.amount, ps.total_amount) AS amount
            FROM public.product_sales ps LEFT JOIN public.product_sale_payments pp ON pp.sale_id = ps.id
           WHERE ps.branch_id = ANY (p_ids) AND ps.refunded_at IS NULL AND ps.created_at >= d0 AND ps.created_at < d1
             AND public._dashboard_canon_mode(COALESCE(pp.payment_mode, ps.payment_mode)) = ANY (v_prepaid)) w;
  v_use := v_use_mem + v_use_pkg + v_use_vch + v_use_oth;

  -- Cash in, on its own: every real-mode money movement of the period (service payments, product payments, prepaid sold) less refunds paid out.
  WITH flows AS (
    SELECT 'svc'::text AS src, public._dashboard_canon_mode(p.payment_mode) AS mode, p.amount
      FROM public.payments p JOIN public.bookings b ON b.id = p.booking_id
     WHERE b.branch_id = ANY (p_ids) AND p.created_at >= d0 AND p.created_at < d1
    UNION ALL
    SELECT 'prod', public._dashboard_canon_mode(COALESCE(pp.payment_mode, ps.payment_mode)), COALESCE(pp.amount, ps.total_amount)
      FROM public.product_sales ps LEFT JOIN public.product_sale_payments pp ON pp.sale_id = ps.id
     WHERE ps.branch_id = ANY (p_ids) AND ps.refunded_at IS NULL AND ps.created_at >= d0 AND ps.created_at < d1
    UNION ALL
    SELECT 'mem', COALESCE(mt.payment_mode, 'Cash'), mt.amount
      FROM public.membership_transactions mt
     WHERE mt.kind = 'deposit' AND mt.voucher_payment_id IS NULL AND mt.branch_id = ANY (p_ids) AND mt.created_at >= d0 AND mt.created_at < d1
    UNION ALL
    SELECT 'vch', COALESCE(vp.payment_mode, 'Cash'), vp.amount
      FROM public.voucher_payments vp
     WHERE vp.branch_id = ANY (p_ids) AND vp.created_at >= d0 AND vp.created_at < d1
    UNION ALL
    SELECT 'pkg', pt.payment_mode, pt.amount
      FROM public.package_tenders pt
     WHERE pt.branch_id = ANY (p_ids) AND pt.issued_date >= p_from AND pt.issued_date <= p_to
  ), kind AS (
    SELECT f.*, (public._dashboard_canon_mode(f.mode) = ANY (v_prepaid)) AS is_prepaid,
           CASE WHEN public._dashboard_canon_mode(f.mode) = 'Cash' THEN 'cash'
                WHEN public._dashboard_canon_mode(f.mode) ILIKE '%card%' OR public._dashboard_canon_mode(f.mode) ILIKE 'visa%' OR public._dashboard_canon_mode(f.mode) ILIKE 'master%' THEN 'card'
                WHEN public._dashboard_canon_mode(f.mode) ILIKE 'fonepay%' OR public._dashboard_canon_mode(f.mode) ILIKE 'esewa%' OR public._dashboard_canon_mode(f.mode) ILIKE 'khalti%' OR public._dashboard_canon_mode(f.mode) ILIKE '%qr%' OR public._dashboard_canon_mode(f.mode) ILIKE 'mobilebanking%' THEN 'qr'
                ELSE 'other' END AS method
      FROM flows f
  )
  SELECT
    COALESCE(sum(amount) FILTER (WHERE src = 'mem' AND NOT is_prepaid), 0),
    COALESCE(sum(amount) FILTER (WHERE src = 'vch' AND NOT is_prepaid), 0),
    COALESCE(sum(amount) FILTER (WHERE src = 'pkg' AND NOT is_prepaid), 0),
    COALESCE(sum(amount) FILTER (WHERE NOT is_prepaid AND method = 'cash'), 0),
    COALESCE(sum(amount) FILTER (WHERE NOT is_prepaid AND method = 'card'), 0),
    COALESCE(sum(amount) FILTER (WHERE NOT is_prepaid AND method = 'qr'), 0),
    COALESCE(sum(amount) FILTER (WHERE NOT is_prepaid AND method = 'other'), 0)
    INTO v_sold_mem, v_sold_vch, v_sold_pkg, v_cash, v_card, v_qr, v_other
    FROM kind;
  v_sold := v_sold_mem + v_sold_vch + v_sold_pkg;
  v_cash_in := v_cash + v_card + v_qr + v_other - v_refunds;

  SELECT count(*), count(*) FILTER (WHERE b.status <> 'Cancelled'), count(*) FILTER (WHERE b.status = 'Completed'),
         count(*) FILTER (WHERE b.status IN ('Pending', 'Confirmed', 'In-Progress')),
         count(*) FILTER (WHERE b.status = 'Cancelled'), count(*) FILTER (WHERE b.status = 'No Show')
    INTO v_made, v_active, v_completed, v_open, v_cancelled, v_noshow
    FROM public.bookings b
   WHERE b.branch_id = ANY (p_ids) AND b.date >= p_from AND b.date <= p_to;

  -- the service with the biggest share of services delivered
  SELECT t.svc, round(t.amt / NULLIF(v_delivered, 0), 3) INTO v_top_name, v_top_share
    FROM (SELECT k2.svc, sum(CASE WHEN k2.st = 'Completed' THEN k2.final - k2.ref_thru ELSE k2.pay END) AS amt
            FROM jsonb_to_recordset(v_rows) AS k2(id uuid, st text, dt date, final numeric, pay numeric, ref_thru numeric, svc text)
           WHERE k2.dt >= p_from AND k2.dt <= p_to AND k2.st IN ('Completed', 'No Show')
           GROUP BY k2.svc ORDER BY 2 DESC, 1 LIMIT 1) t;

  SELECT COALESCE(sum((EXTRACT(EPOCH FROM COALESCE(bt.end_time, b.end_time) - COALESCE(bt.start_time, b.start_time)) / 60)::int), 0)::int INTO v_booked
    FROM public.booking_therapists bt JOIN public.bookings b ON b.id = bt.booking_id
   WHERE b.branch_id = ANY (p_ids) AND b.date >= p_from AND b.date <= p_to AND b.status NOT IN ('Cancelled', 'No Show');

  SELECT COALESCE(sum(GREATEST(0, (EXTRACT(EPOCH FROM s.end_time - s.start_time) / 60)::int
           - COALESCE((SELECT sum((y->>'end_min')::int - (y->>'start_min')::int) FROM jsonb_array_elements(s.breaks) y), 0)
           - COALESCE((SELECT sum((y->>'end_min')::int - (y->>'start_min')::int) FROM jsonb_array_elements(s.off) y), 0))), 0)::int
    INTO v_working
    FROM unnest(p_ids) bid
         CROSS JOIN LATERAL public.therapist_shifts_for_range(bid, p_from, p_to) s
         JOIN public.therapists st ON st.id = s.therapist_id
   WHERE s.works AND s.start_time IS NOT NULL AND s.source IS DISTINCT FROM 'none' AND st.is_service_staff IS NOT FALSE;

  -- Return rate in ONE pass (ZNLY-370; was a correlated EXISTS per completed booking: ~3.2M buffer reads and ~3.3 s per call on prod).
  -- Same rule: customer key = customer_id, else phone (a customer_id booking never matches a phone-only one, and vice versa). A key counts as
  -- returning when one of its period days has an earlier Completed day within the 60 days before it, org-wide. Distinct (key, day) rows,
  -- then LAG gives each day's previous Completed day; same-day bookings never count as a return (the old rule was h.date < per.date).
  WITH h AS (
    SELECT COALESCE(b.customer_id::text, NULLIF(b.customer_phone, '')) AS ck, b.date AS d,
           bool_or(b.branch_id = ANY (p_ids) AND b.date >= p_from AND b.date <= p_to) AS inp
      FROM public.bookings b JOIN public.branches hb ON hb.id = b.branch_id
     WHERE hb.org_id = p_org AND b.status = 'Completed' AND b.date >= p_from - 60 AND b.date <= p_to
       AND COALESCE(b.customer_id::text, NULLIF(b.customer_phone, '')) IS NOT NULL
     GROUP BY 1, 2
  ), l AS (
    SELECT ck, d, inp, lag(d) OVER (PARTITION BY ck ORDER BY d) AS pd FROM h
  ), cust AS (
    SELECT ck, bool_or(pd IS NOT NULL AND pd >= d - 60) AS ret FROM l WHERE inp GROUP BY ck
  )
  SELECT count(*), count(*) FILTER (WHERE ret) INTO v_custs, v_ret FROM cust;

  RETURN jsonb_build_object(
    'sales', v_sales, 'service_sales', v_delivered, 'product_sales', v_prod, 'refunds', v_refunds,
    'paid_from_prepaid', v_use,
    'paid_from_prepaid_by', jsonb_build_object('membership', v_use_mem, 'package', v_use_pkg, 'voucher', v_use_vch, 'other', v_use_oth),
    'prepaid_sold', v_sold,
    'prepaid_sold_by', jsonb_build_object('membership', v_sold_mem, 'voucher', v_sold_vch, 'package', v_sold_pkg),
    'cash_in', v_cash_in,
    'bridge', jsonb_build_object('not_paid', v_notpaid, 'overpaid', v_overpaid, 'paid_before', v_before, 'earlier', v_earlier, 'advance', v_advance,
                                 'other', v_other_net, 'refunds', v_refunds_line, 'refunded_delivered', v_refunded_delivered),
    'by_method', jsonb_build_object('cash', v_cash, 'card', v_card, 'qr', v_qr, 'other', v_other),
    'top_service', CASE WHEN v_top_name IS NOT NULL THEN jsonb_build_object('name', v_top_name, 'share', v_top_share) END,
    'bookings', v_active, 'made', v_made, 'completed', v_completed, 'open', v_open, 'cancelled', v_cancelled, 'no_show', v_noshow,
    'avg_ticket', CASE WHEN v_completed > 0 THEN round(v_delivered / v_completed, 2) END,
    'busy', jsonb_build_object('booked_min', v_booked, 'working_min', v_working,
                               'share', CASE WHEN v_working > 0 THEN round(v_booked::numeric / v_working, 3) END),
    'return_rate', jsonb_build_object('customers', v_custs, 'returning', v_ret,
                                      'rate', CASE WHEN v_custs > 0 THEN round(v_ret::numeric / v_custs, 3) END));
END;
$function$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('444', 'split-payment-membership-package')
ON CONFLICT (version) DO NOTHING;

COMMIT;
