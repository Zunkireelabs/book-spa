-- Migration 512 (ZNLY-691 slice 1): the server refuses a payment made against a stale price.
-- Before: the payment RPCs refused only an OVER-payment. If the price went UP on another device while checkout was open, the old screen paid
-- the old, lower amount and the server took it (booking left short, or a due recorded against the wrong amount).
-- Now the client sends expected_final = the booking's final_amount as it last saw it (NOT the balance: a part payment elsewhere is no price change).
-- The server compares it with round(final_amount, 2); a different price raises PRICE_CHANGED and writes nothing. NULL = an older client / a caller not
-- changed yet: checked as before. The check lives in ONE place per booking: record_group_payment (per entry, so a stale 2nd booking refuses the
-- whole group); checkout_booking_with_products passes its own p_expected_final into the first entry (additional entries carry expected_final in their
-- JSON), and a RAISE rolls back products and stock too. record_booking_payment (single booking, slice 2 callers) gets the same optional argument.
-- New signatures: record_booking_payment 4 -> 5 args, checkout_booking_with_products 6 -> 7, record_membership_payment 3 -> 4, redeem_package_session 5 -> 9 and the voucher / referral payment functions (see the ZNLY-691 CodeRabbit block below),
-- record_group_payment unchanged (the field is in its JSON).
-- Order matters (PE review): DROP the old overload, CREATE the new one, REVOKE from PUBLIC/anon, GRANT to authenticated/service_role, reload PostgREST.
-- DEPLOY: this migration must reach prod BEFORE the app (deploy.yml: deploy needs migrate): a new app on the old database is PGRST202 on every payment.
-- Bodies are the live ones (record_group_payment 392, record_booking_payment 380, checkout 392:592 chain) plus plan_cache_mode (CI rule G2 for jsonb functions).
BEGIN;

DROP FUNCTION IF EXISTS public.record_booking_payment(uuid, jsonb, uuid, text);
DROP FUNCTION IF EXISTS public.checkout_booking_with_products(uuid, jsonb, jsonb, text, text, jsonb);
DROP FUNCTION IF EXISTS public.record_membership_payment(uuid, numeric, text);
DROP FUNCTION IF EXISTS public.record_membership_payment(uuid, numeric, text, numeric);
DROP FUNCTION IF EXISTS public.redeem_package_session(uuid, uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public.redeem_package_session(uuid, uuid, uuid, text, text, numeric);
DROP FUNCTION IF EXISTS public.record_referral_wallet_payment(uuid, numeric, text);
DROP FUNCTION IF EXISTS public.redeem_referral_voucher(uuid, uuid);
DROP FUNCTION IF EXISTS public.record_voucher_wallet_payment(uuid, uuid, numeric, text);
DROP FUNCTION IF EXISTS public.record_voucher_wallet_payment_pooled(uuid, numeric, text);

CREATE OR REPLACE FUNCTION public.record_booking_payment(p_booking_id uuid, p_rows jsonb, p_idempotency_key uuid, p_notes text DEFAULT NULL::text, p_expected_final numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_actor uuid := auth.uid(); v_role user_role := get_user_role(); v_org uuid := get_user_org_id();
  v_b record; v_req record; v_row jsonb; v_mode text; v_amt numeric(10,2);
  v_total numeric(10,2) := 0; v_collected numeric(10,2); v_remaining numeric(10,2); v_ids uuid[] := '{}'; v_id uuid; v_first boolean := true;
BEGIN
  IF v_actor IS NULL OR v_role IS NULL OR v_role NOT IN ('staff', 'manager', 'admin') THEN
    RAISE EXCEPTION 'record_booking_payment: staff, manager, or admin role required';
  END IF;
  IF p_idempotency_key IS NULL THEN RAISE EXCEPTION 'record_booking_payment: an idempotency key is required'; END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN RAISE EXCEPTION 'record_booking_payment: rows must be a list'; END IF;

  SELECT b.id, b.branch_id, b.status, b.payment_status, b.final_amount, b.is_locked, br.org_id AS org INTO v_b
    FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id WHERE b.id = p_booking_id FOR UPDATE OF b;
  IF v_b.id IS NULL THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND: booking not found'; END IF;
  IF v_b.org IS DISTINCT FROM v_org
     OR (v_role <> 'admin' AND NOT (v_b.branch_id = ANY ((get_user_branch_ids())::uuid[]))) THEN
    RAISE EXCEPTION 'record_booking_payment: booking is not in your organization or branch';
  END IF;

  -- ZNLY-691: checked BEFORE the replay below: a replay of a lost answer after the price moved is refused, never counted toward the new balance. The price the client showed (final_amount, not the balance); a different price refuses the call, nothing written. NULL = an older client.
  IF p_expected_final IS NOT NULL AND round(p_expected_final, 2) IS DISTINCT FROM round(v_b.final_amount::numeric, 2) THEN
    RAISE EXCEPTION 'PRICE_CHANGED: The price changed while you were paying. Check the new total and pay again.';
  END IF;
  -- a retry of the same checkout attempt: hand back the first result (checked after the lock, so a parallel twin waits for it)
  SELECT * INTO v_req FROM public.payment_requests WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_req.booking_id <> p_booking_id THEN RAISE EXCEPTION 'record_booking_payment: this key was used for another booking'; END IF;
    RETURN jsonb_build_object('payment_ids', to_jsonb(v_req.payment_ids), 'replayed', true);
  END IF;

  -- ZNLY-234: a closed day no longer blocks a payment on its booking (it lands today; the closed report never changes).

  FOR v_row IN SELECT e FROM jsonb_array_elements(p_rows) e LOOP
    v_mode := btrim(COALESCE(v_row->>'payment_mode', ''));
    v_amt := round(COALESCE((v_row->>'amount')::numeric, -1), 2);
    IF v_mode = '' OR length(v_mode) > 40 THEN RAISE EXCEPTION 'INVALID_PAYMENT_MODE: Invalid payment method.'; END IF;
    IF v_mode IN ('Membership', 'ReferralWallet', 'ReferralVoucher', 'VoucherWallet') THEN
      RAISE EXCEPTION 'INVALID_PAYMENT_MODE: % payments go through their own function.', v_mode;
    END IF;
    IF v_amt < 0 THEN RAISE EXCEPTION 'INVALID_AMOUNT: amount must not be negative'; END IF;
    v_total := v_total + v_amt;
  END LOOP;


  SELECT COALESCE(SUM(amount), 0) INTO v_collected FROM public.payments WHERE booking_id = p_booking_id;
  v_remaining := round(v_b.final_amount - v_collected, 2);

  IF v_total > 0 THEN
    IF v_b.payment_status = 'paid' OR v_remaining <= 0 THEN RAISE EXCEPTION 'ALREADY_PAID: Payment has already been recorded for this booking.'; END IF;
    IF v_b.status NOT IN ('Confirmed', 'In-Progress', 'Completed') THEN
      RAISE EXCEPTION 'INVALID_PAYMENT_STATE: Payment can only be recorded for Confirmed, In-Progress, or Completed bookings.';
    END IF;
    IF v_total > v_remaining THEN RAISE EXCEPTION 'OVERPAYMENT: Payment exceeds the remaining balance.'; END IF;   -- no amounts in the text: price-restricted staff
  ELSIF v_remaining > 0 THEN
    RAISE EXCEPTION 'OVERPAYMENT: a zero payment can only settle a booking with nothing left to pay.';
  END IF;

  -- nothing left to pay and already settled: a zero settle is a no-op
  IF NOT (v_total = 0 AND v_b.payment_status = 'paid') THEN
    FOR v_row IN SELECT e FROM jsonb_array_elements(p_rows) e LOOP
      INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by, notes)
      VALUES (p_booking_id, round((v_row->>'amount')::numeric, 2), btrim(v_row->>'payment_mode'), v_actor, CASE WHEN v_first THEN p_notes END)
      RETURNING id INTO v_id;
      v_ids := v_ids || v_id; v_first := false;
    END LOOP;
  END IF;

  INSERT INTO public.payment_requests (idempotency_key, booking_id, payment_ids, created_by) VALUES (p_idempotency_key, p_booking_id, v_ids, v_actor);
  RETURN jsonb_build_object('payment_ids', to_jsonb(v_ids), 'replayed', false);
END $function$;

CREATE OR REPLACE FUNCTION public.checkout_booking_with_products(p_booking_id uuid, p_tenders jsonb, p_products jsonb, p_notes text DEFAULT NULL::text, p_due_holder_name text DEFAULT NULL::text, p_additional jsonb DEFAULT '[]'::jsonb, p_expected_final numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_role user_role := get_user_role(); v_org uuid := get_user_org_id();
  v_b record; v_line jsonb; v_lines jsonb := '[]'::jsonb; v_price numeric(10,2); v_var record;
  v_total numeric(10,2) := 0; v_need numeric(10,2); v_t jsonb; v_mode text; v_amt numeric(10,2); v_take numeric(10,2);
  v_treat jsonb := '[]'::jsonb; v_sl_mode text[] := '{}'; v_sl_amt numeric[] := '{}'; v_seen uuid[] := '{}';
  v_line_total numeric(10,2); v_pays jsonb; v_i integer; v_left numeric(10,2); v_member numeric(10,2) := 0;
  v_sale public.product_sales; v_sales jsonb := '[]'::jsonb; v_pay_result jsonb; v_entry jsonb; v_before integer; v_after integer;
  v_prod_pays jsonb := '[]'::jsonb; v_given numeric(10,2) := 0;
  v_tm text[]; v_ta numeric[]; v_tj jsonb[]; v_pass integer; v_i2 integer;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('staff', 'manager', 'admin') THEN
    RAISE EXCEPTION 'checkout_booking_with_products: staff, manager, or admin role required';
  END IF;

  SELECT b.id, b.branch_id, b.customer_id, b.status, b.is_locked, br.org_id AS org INTO v_b
    FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id WHERE b.id = p_booking_id FOR UPDATE OF b;
  IF v_b.id IS NULL THEN RAISE EXCEPTION 'checkout_booking_with_products: booking not found'; END IF;
  IF v_b.org IS DISTINCT FROM v_org THEN RAISE EXCEPTION 'checkout_booking_with_products: booking is not in your organization'; END IF;
  IF jsonb_typeof(COALESCE(p_tenders, '[]'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'checkout_booking_with_products: tenders must be a list'; END IF;
  IF p_products IS NOT NULL AND jsonb_typeof(p_products) <> 'array' THEN RAISE EXCEPTION 'checkout_booking_with_products: products must be a list'; END IF;

  -- 1. Price every line from the database (never from the client). Sorted by size so two checkouts lock in the same order.
  FOR v_line IN SELECT e FROM jsonb_array_elements(COALESCE(p_products, '[]'::jsonb)) e ORDER BY e->>'variant_id' LOOP
    IF (v_line->>'variant_id') IS NULL OR COALESCE((v_line->>'qty')::integer, 0) <= 0 THEN
      RAISE EXCEPTION 'Each product line needs a size and a quantity above zero.';
    END IF;
    IF (v_line->>'variant_id')::uuid = ANY (v_seen) THEN RAISE EXCEPTION 'The same product appears twice; use the quantity instead.'; END IF;
    v_seen := v_seen || (v_line->>'variant_id')::uuid;
    SELECT pv.id, pv.retail_price, p.name INTO v_var FROM public.product_variants pv JOIN public.products p ON p.id = pv.product_id
     WHERE pv.id = (v_line->>'variant_id')::uuid AND pv.org_id = v_org;
    IF v_var.id IS NULL THEN RAISE EXCEPTION 'That product was not found in your organization.'; END IF;
    v_price := round(v_var.retail_price * (v_line->>'qty')::integer, 2);
    v_total := round(v_total + v_price, 2);
    v_lines := v_lines || jsonb_build_array(v_line || jsonb_build_object('line_total', v_price));
  END LOOP;

  -- 2. Allocate the tenders. Treatment-only credits never pay products. PLAIN money methods (cash, card, wallets of the org's list...)
  --    fill the products first, in the order listed; the Membership wallet only covers what they leave unpaid; the treatment gets
  --    whatever is left, in the original order (so by default the wallet goes to the treatment).
  v_need := v_total;
  SELECT array_agg(x.e->>'payment_mode' ORDER BY x.o), array_agg(round(COALESCE((x.e->>'amount')::numeric, 0), 2) ORDER BY x.o), array_agg(x.e ORDER BY x.o)
    INTO v_tm, v_ta, v_tj
    FROM jsonb_array_elements(COALESCE(p_tenders, '[]'::jsonb)) WITH ORDINALITY AS x(e, o);
  FOR v_pass IN 1 .. 2 LOOP                      -- pass 1: plain money, pass 2: the Membership wallet
    FOR v_i IN 1 .. COALESCE(array_length(v_tm, 1), 0) LOOP
      CONTINUE WHEN v_need <= 0 OR v_ta[v_i] <= 0 OR public._is_treatment_only_mode(v_tm[v_i]);
      CONTINUE WHEN (v_pass = 1) = (v_tm[v_i] = 'Membership');
      v_take := least(v_ta[v_i], v_need);
      v_sl_mode := v_sl_mode || v_tm[v_i]; v_sl_amt := v_sl_amt || v_take;
      v_prod_pays := v_prod_pays || jsonb_build_array(jsonb_build_object('payment_mode', v_tm[v_i], 'amount', v_take));
      v_ta[v_i] := round(v_ta[v_i] - v_take, 2);
      v_need := round(v_need - v_take, 2);
    END LOOP;
  END LOOP;
  FOR v_i IN 1 .. COALESCE(array_length(v_tm, 1), 0) LOOP
    IF v_ta[v_i] > 0 THEN v_treat := v_treat || jsonb_set(v_tj[v_i], '{amount}', to_jsonb(v_ta[v_i])); END IF;
  END LOOP;
  IF v_need > 0 THEN
    SELECT COALESCE(SUM(round((e->>'amount')::numeric, 2)), 0) INTO v_given FROM jsonb_array_elements(COALESCE(p_tenders, '[]'::jsonb)) e
     WHERE NOT public._is_treatment_only_mode(e->>'payment_mode');
    RAISE EXCEPTION 'Products are paid in full today: they come to NPR %, but cash, card, wallets and the membership wallet only cover NPR %. Vouchers and packages pay the treatment only.', v_total, v_given
      USING ERRCODE = 'P0001', HINT = 'PRODUCTS_UNDERPAID';
  END IF;

  -- 3. Products (only when there are some)
  IF v_total > 0 THEN
    IF public._inv_day_locked(v_b.branch_id) THEN RAISE EXCEPTION 'Today has been closed at this branch, so products cannot be sold.'; END IF;
    IF v_b.is_locked THEN RAISE EXCEPTION 'DAY_LOCKED: This booking''s day has been closed. Only the balance can be collected; products cannot be added.'; END IF;   -- ZNLY-234
    IF v_b.status IN ('Cancelled', 'No Show') THEN RAISE EXCEPTION 'This booking was %.', lower(v_b.status); END IF;

    SELECT COALESCE(SUM(a), 0) INTO v_member FROM unnest(v_sl_mode, v_sl_amt) AS s(m, a) WHERE m = 'Membership';
    IF v_member > 0 THEN PERFORM public._checkout_membership_deduct(p_booking_id, v_member); END IF;

    FOR v_line IN SELECT e FROM jsonb_array_elements(v_lines) e LOOP
      -- take this line's share from the product slices, in order
      v_line_total := (v_line->>'line_total')::numeric; v_left := v_line_total; v_pays := '[]'::jsonb;
      FOR v_i IN 1 .. COALESCE(array_length(v_sl_mode, 1), 0) LOOP
        EXIT WHEN v_left <= 0;
        CONTINUE WHEN v_sl_amt[v_i] <= 0;
        v_take := least(v_sl_amt[v_i], v_left);
        v_pays := v_pays || jsonb_build_array(jsonb_build_object('payment_mode', v_sl_mode[v_i], 'amount', v_take));
        v_sl_amt[v_i] := round(v_sl_amt[v_i] - v_take, 2); v_left := round(v_left - v_take, 2);
      END LOOP;

      v_before := COALESCE((SELECT quantity FROM public.product_branch_stock
                             WHERE variant_id = (v_line->>'variant_id')::uuid AND branch_id = v_b.branch_id), 0);
      v_sale := public._sell_product_line((v_line->>'variant_id')::uuid, (v_line->>'qty')::integer, v_b.branch_id, v_b.customer_id, p_booking_id,
                                          NULLIF(v_line->>'sold_by_therapist_id', '')::uuid, v_pays, NULL, NULL);
      v_after := COALESCE((SELECT quantity FROM public.product_branch_stock WHERE variant_id = v_sale.variant_id AND branch_id = v_b.branch_id), 0);
      v_sales := v_sales || jsonb_build_array(jsonb_build_object(
        'id', v_sale.id, 'variant_id', v_sale.variant_id, 'product_name', v_sale.product_name, 'variant_name', v_sale.variant_name,
        'quantity', v_sale.quantity, 'unit_price', v_sale.unit_price_npr, 'total_amount', v_sale.total_amount,
        'stock_before', v_before, 'stock_after', v_after, 'sold_by_therapist_id', v_sale.sold_by_therapist_id));
    END LOOP;
  END IF;

  -- 4. The treatment: exactly the existing group payment, with what the products left over.
  v_entry := jsonb_build_object('booking_id', p_booking_id, 'tenders', v_treat, 'notes', p_notes, 'expected_final', p_expected_final);   -- ZNLY-691: record_group_payment checks it per entry (p_additional entries carry their own)
  IF NULLIF(btrim(COALESCE(p_due_holder_name, '')), '') IS NOT NULL THEN v_entry := v_entry || jsonb_build_object('due_holder_name', p_due_holder_name); END IF;
  v_pay_result := public.record_group_payment(jsonb_build_array(v_entry) || COALESCE(p_additional, '[]'::jsonb));

  RETURN jsonb_build_object('payments', v_pay_result, 'sales', v_sales, 'products_total', v_total, 'product_payments', v_prod_pays);
END $function$;

CREATE OR REPLACE FUNCTION public.record_group_payment(p_payments jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_role                user_role := get_user_role();
  v_org                 uuid      := get_user_org_id();
  v_entry                jsonb;
  v_tender                jsonb;
  v_booking_id            uuid;
  v_booking               record;
  v_branch_org            uuid;
  v_collected             numeric(10,2);
  v_remaining             numeric(10,2);
  v_notes                 text;
  v_due_holder            text;
  v_npr_tender_total      numeric(10,2);
  v_tender_amt            numeric(10,2);
  v_tender_mode           text;
  v_session_package_count int;
  v_session_package_residual numeric(10,2);
  v_session_package_share numeric(10,2);
  v_session_package_idx   int;
  v_session_package_distributed numeric(10,2);
  v_tender_total          numeric(10,2);
  v_leftover              numeric(10,2);
  v_other_count           int;
  v_membership_total      numeric(10,2);
  v_referral_wallet_total numeric(10,2);
  v_voucher_pool_total    numeric(10,2);
  v_any_prior             boolean;
  v_row_notes             text;
  v_payment_id            uuid;
  v_results               jsonb := '[]'::jsonb;
BEGIN
  IF v_role NOT IN ('staff','manager','admin') THEN
    RAISE EXCEPTION 'record_group_payment: staff, manager, or admin role required';
  END IF;

  IF p_payments IS NULL OR jsonb_typeof(p_payments) != 'array' OR jsonb_array_length(p_payments) = 0 THEN
    RAISE EXCEPTION 'record_group_payment: p_payments must be a non-empty JSON array';
  END IF;

  FOR v_entry IN SELECT * FROM jsonb_array_elements(p_payments)
  LOOP
    v_booking_id := (v_entry->>'booking_id')::uuid;
    v_notes := v_entry->>'notes';

    IF v_booking_id IS NULL THEN
      RAISE EXCEPTION 'record_group_payment: each entry requires a booking_id';
    END IF;

    -- Lock the row for the duration of this transaction — prevents two
    -- concurrent calls to THIS RPC from racing each other on the same
    -- booking. Does not protect against a concurrent plain recordPayment()
    -- call (src/services/api.js), which takes no lock — that race
    -- pre-exists this migration and isn't introduced or closed by it.
    SELECT b.id, b.branch_id, b.status, b.payment_status, b.final_amount,
           b.is_locked, b.due_holder_name
      INTO v_booking
      FROM public.bookings b
      WHERE b.id = v_booking_id
      FOR UPDATE;

    IF v_booking IS NULL THEN
      RAISE EXCEPTION 'record_group_payment: booking % not found', v_booking_id;
    END IF;

    SELECT org_id INTO v_branch_org FROM public.branches WHERE id = v_booking.branch_id;
    IF v_branch_org IS NULL OR v_branch_org IS DISTINCT FROM v_org THEN
      RAISE EXCEPTION 'record_group_payment: booking % is not in your organization', v_booking_id;
    END IF;

    -- ZNLY-234: a closed day no longer blocks a payment on its booking (it lands today; the closed report never changes).

    -- ZNLY-691: the client names the price it showed (final_amount, not the balance: a part payment elsewhere is not a price change).
    -- Checked BEFORE "already paid": a booking repriced and paid elsewhere answers PRICE_CHANGED (the screen re-reads), not a Close-only refusal. A different price refuses the whole call (nothing written); no expected_final = an older client, checked as before.
    IF NULLIF(v_entry->>'expected_final', '') IS NOT NULL
       AND round((v_entry->>'expected_final')::numeric, 2) IS DISTINCT FROM round(v_booking.final_amount::numeric, 2) THEN
      RAISE EXCEPTION 'PRICE_CHANGED: The price changed while you were paying. Check the new total and pay again.';   -- no amounts: price-restricted staff
    END IF;

    IF v_booking.payment_status = 'paid' THEN
      RAISE EXCEPTION 'record_group_payment: booking % has already been paid', v_booking_id;
    END IF;

    IF v_booking.status NOT IN ('Confirmed','In-Progress','Completed') THEN
      RAISE EXCEPTION 'record_group_payment: booking % is not in a payable state (%)', v_booking_id, v_booking.status;
    END IF;

    SELECT COALESCE(SUM(amount), 0) INTO v_collected
    FROM public.payments WHERE booking_id = v_booking_id;
    v_remaining := round((v_booking.final_amount - v_collected)::numeric, 2);

    -- Nothing left to collect (e.g. a 100%-discounted booking) but
    -- payment_status isn't 'paid' yet since no payments row exists — settle
    -- with a $0 row (same trigger-firing path recordPayment's own
    -- zero-balance branch uses) and move to the next booking.
    IF v_remaining <= 0 THEN
      INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by, notes)
      VALUES (v_booking_id, 0, 'No Charge', auth.uid(), v_notes);

      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'booking_id', v_booking_id, 'amount_paid', 0, 'amount_due', 0, 'fully_paid', true
      ));
      CONTINUE;
    END IF;

    -- Validate every non-SessionPackage tender (basic shape + required refs),
    -- mirroring recordPayment()'s per-tender validation loop.
    v_npr_tender_total := 0;
    FOR v_tender IN SELECT * FROM jsonb_array_elements(COALESCE(v_entry->'tenders', '[]'::jsonb))
      WHERE (value->>'payment_mode') IS DISTINCT FROM 'SessionPackage'
    LOOP
      v_tender_amt := (v_tender->>'amount')::numeric;
      v_tender_mode := v_tender->>'payment_mode';

      IF v_tender_amt IS NULL OR v_tender_amt <= 0 THEN
        RAISE EXCEPTION 'record_group_payment: booking % — each tender amount must be greater than zero', v_booking_id;
      END IF;
      IF v_tender_mode IS NULL OR length(btrim(v_tender_mode)) = 0 OR length(v_tender_mode) > 40 THEN
        RAISE EXCEPTION 'record_group_payment: booking % — invalid payment method %', v_booking_id, v_tender_mode;
      END IF;
      IF v_tender_mode = 'ReferralVoucher' AND (v_tender->>'referral_id') IS NULL THEN
        RAISE EXCEPTION 'record_group_payment: booking % — missing referral reference for referral voucher tender', v_booking_id;
      END IF;

      v_npr_tender_total := round((v_npr_tender_total + v_tender_amt)::numeric, 2);
    END LOOP;

    -- SessionPackage shape validation (package_id required) runs BEFORE the
    -- overpayment check below, same order recordPayment() validates in —
    -- so a submission with both a missing package_id AND an overpaying
    -- non-package total gets the same "missing package reference" error
    -- either path would give, not a misleading OVERPAYMENT instead.
    SELECT count(*) INTO v_session_package_count
    FROM jsonb_array_elements(COALESCE(v_entry->'tenders', '[]'::jsonb))
    WHERE value->>'payment_mode' = 'SessionPackage';

    FOR v_tender IN SELECT * FROM jsonb_array_elements(COALESCE(v_entry->'tenders', '[]'::jsonb))
      WHERE value->>'payment_mode' = 'SessionPackage'
    LOOP
      IF (v_tender->>'package_id') IS NULL THEN
        RAISE EXCEPTION 'record_group_payment: booking % — missing package reference for session package tender', v_booking_id;
      END IF;
    END LOOP;

    IF v_npr_tender_total > v_remaining THEN
      RAISE EXCEPTION 'record_group_payment: booking % — payment (NPR %) exceeds remaining balance (NPR %)', v_booking_id, v_npr_tender_total, v_remaining;
    END IF;

    -- SessionPackage tenders settle whatever balance is left after every
    -- other tender above, split evenly (remainder to the last one) — same
    -- residual logic as recordPayment()'s sessionPackageAmounts.
    v_session_package_residual := round((v_remaining - v_npr_tender_total)::numeric, 2);
    v_session_package_share := 0;
    IF v_session_package_count > 0 THEN
      v_session_package_share := floor((v_session_package_residual / v_session_package_count) * 100) / 100;
    END IF;

    -- v_session_package_residual already IS remaining - npr_total (by
    -- construction, never more), so tenderTotal is exactly npr + residual —
    -- any rounding remainder is folded into the LAST session-package
    -- tender's row (handled per-row below), not into this running total.
    -- FIX (migration-346): the residual belongs to SessionPackage tenders only. It used to be added even with none, which made
    -- v_tender_total = the whole remaining balance and v_leftover always 0 (so a part payment reported amount_due 0 /
    -- fully_paid true and the due-holder check below never fired).
    v_tender_total := CASE WHEN v_session_package_count > 0
                           THEN round((v_npr_tender_total + v_session_package_residual)::numeric, 2)
                           ELSE round(v_npr_tender_total::numeric, 2) END;

    v_leftover := round((v_remaining - v_tender_total)::numeric, 2);
    v_due_holder := COALESCE(NULLIF(btrim(v_entry->>'due_holder_name'), ''), v_booking.due_holder_name);

    IF v_leftover > 0 AND v_due_holder IS NULL THEN
      RAISE EXCEPTION 'record_group_payment: booking % — a due holder name is required to leave a balance unpaid', v_booking_id;
    END IF;

    -- ---- Insert/redeem, one category at a time, exactly mirroring
    -- ---- recordPayment()'s step 9. `notes` is attached to whichever row
    -- ---- ends up first, tracked via v_any_prior.
    v_any_prior := false;

    -- "Other" (standard) tenders — plain payments rows.
    v_other_count := 0;
    FOR v_tender IN SELECT * FROM jsonb_array_elements(COALESCE(v_entry->'tenders', '[]'::jsonb))
      WHERE value->>'payment_mode' NOT IN ('Membership','ReferralWallet','ReferralVoucher','VoucherWallet','SessionPackage')
    LOOP
      v_row_notes := CASE WHEN NOT v_any_prior THEN v_notes ELSE NULL END;
      INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by, notes)
      VALUES (v_booking_id, (v_tender->>'amount')::numeric, v_tender->>'payment_mode', auth.uid(), v_row_notes);
      v_any_prior := true;
      v_other_count := v_other_count + 1;
    END LOOP;

    -- Membership — single pooled deduction.
    SELECT COALESCE(SUM((value->>'amount')::numeric), 0) INTO v_membership_total
    FROM jsonb_array_elements(COALESCE(v_entry->'tenders', '[]'::jsonb))
    WHERE value->>'payment_mode' = 'Membership';

    IF v_membership_total > 0 THEN
      v_row_notes := CASE WHEN NOT v_any_prior THEN v_notes ELSE NULL END;
      PERFORM public.record_membership_payment(v_booking_id, v_membership_total, v_row_notes);
      v_any_prior := true;
    END IF;

    -- ReferralWallet — single pooled deduction.
    SELECT COALESCE(SUM((value->>'amount')::numeric), 0) INTO v_referral_wallet_total
    FROM jsonb_array_elements(COALESCE(v_entry->'tenders', '[]'::jsonb))
    WHERE value->>'payment_mode' = 'ReferralWallet';

    IF v_referral_wallet_total > 0 THEN
      v_row_notes := CASE WHEN NOT v_any_prior THEN v_notes ELSE NULL END;
      PERFORM public.record_referral_wallet_payment(v_booking_id, v_referral_wallet_total, v_row_notes);
      v_any_prior := true;
    END IF;

    -- ReferralVoucher — one discrete redemption per tender (not poolable).
    FOR v_tender IN SELECT * FROM jsonb_array_elements(COALESCE(v_entry->'tenders', '[]'::jsonb))
      WHERE value->>'payment_mode' = 'ReferralVoucher'
    LOOP
      PERFORM public.redeem_referral_voucher((v_tender->>'referral_id')::uuid, v_booking_id);
      v_any_prior := true;
    END LOOP;

    -- VoucherWallet with a voucher_id — one redemption per specific voucher.
    FOR v_tender IN SELECT * FROM jsonb_array_elements(COALESCE(v_entry->'tenders', '[]'::jsonb))
      WHERE value->>'payment_mode' = 'VoucherWallet' AND (value->>'voucher_id') IS NOT NULL
    LOOP
      PERFORM public.record_voucher_wallet_payment(v_booking_id, (v_tender->>'voucher_id')::uuid, (v_tender->>'amount')::numeric, v_notes);
      v_any_prior := true;
    END LOOP;

    -- VoucherWallet with no voucher_id — pooled draw across the customer's vouchers.
    SELECT COALESCE(SUM((value->>'amount')::numeric), 0) INTO v_voucher_pool_total
    FROM jsonb_array_elements(COALESCE(v_entry->'tenders', '[]'::jsonb))
    WHERE value->>'payment_mode' = 'VoucherWallet' AND (value->>'voucher_id') IS NULL;

    IF v_voucher_pool_total > 0 THEN
      v_row_notes := CASE WHEN NOT v_any_prior THEN v_notes ELSE NULL END;
      PERFORM public.record_voucher_wallet_payment_pooled(v_booking_id, v_voucher_pool_total, v_row_notes);
      v_any_prior := true;
    END IF;

    -- SessionPackage — one redemption per tender, each posting its own
    -- payments row (redeem_package_session itself inserts no payments row).
    v_session_package_idx := 0;
    v_session_package_distributed := 0;
    FOR v_tender IN SELECT * FROM jsonb_array_elements(COALESCE(v_entry->'tenders', '[]'::jsonb))
      WHERE value->>'payment_mode' = 'SessionPackage'
    LOOP
      v_session_package_idx := v_session_package_idx + 1;
      PERFORM public.redeem_package_session(
        p_package_id := (v_tender->>'package_id')::uuid,
        p_booking_id := v_booking_id,
        p_branch_claimed_id := v_booking.branch_id
      );

      v_row_notes := CASE WHEN NOT v_any_prior THEN v_notes ELSE NULL END;
      IF v_session_package_idx = v_session_package_count THEN
        -- Last one absorbs any rounding remainder, same as recordPayment().
        INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by, notes)
        VALUES (v_booking_id, v_session_package_residual - v_session_package_distributed, 'SessionPackage', auth.uid(), v_row_notes);
      ELSE
        INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by, notes)
        VALUES (v_booking_id, v_session_package_share, 'SessionPackage', auth.uid(), v_row_notes);
        v_session_package_distributed := round((v_session_package_distributed + v_session_package_share)::numeric, 2);
      END IF;
      v_any_prior := true;
    END LOOP;

    -- ZNLY-234: on a closed-day booking the responsible person cannot be (re)written, the payment itself still goes through
    IF v_due_holder IS DISTINCT FROM v_booking.due_holder_name AND NOT v_booking.is_locked THEN
      UPDATE public.bookings SET due_holder_name = v_due_holder WHERE id = v_booking_id;
    END IF;

    -- Non-blocking referral credit, matching recordPayment()'s step 10 —
    -- a crediting failure must never abort the payment itself.
    IF v_leftover = 0 THEN
      BEGIN
        PERFORM public.credit_pending_referral_for_booking(v_booking_id);
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'booking_id', v_booking_id,
      'amount_paid', v_tender_total,
      'amount_due', v_leftover,
      'fully_paid', v_leftover = 0
    ));
  END LOOP;

  RETURN v_results;
END;
$function$;

-- ZNLY-691 (CodeRabbit round): every tender that moves money through its own function is checked by the SERVER too, under the booking lock, before
-- any balance is touched or anything is redeemed (PRICE_CHANGED, nothing written). Each new argument is the LAST one, DEFAULT NULL = the old behaviour,
-- so record_group_payment's internal calls and older callers resolve unchanged:
--   record_membership_payment 3 -> 4, record_referral_wallet_payment 3 -> 4, record_voucher_wallet_payment 4 -> 5, record_voucher_wallet_payment_pooled 3 -> 4,
--   redeem_referral_voucher 2 -> 3.
--   redeem_package_session 5 -> 8: p_expected_final, plus p_payment_amount / p_idempotency_key / p_payment_notes. With p_payment_amount the redemption and its
--   SessionPackage payment row (through record_booking_payment) are ONE transaction: a refused price or payment never consumes a session; a retry with the
--   same key returns the first redemption instead of consuming another.
CREATE OR REPLACE FUNCTION public.record_membership_payment(p_booking_id uuid, p_amount numeric, p_notes text DEFAULT NULL::text, p_expected_final numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_caller_org    uuid := get_user_org_id();
  v_actor         uuid := auth.uid();
  v_customer_id   uuid;
  v_booking_org   uuid;
  v_booking_branch uuid;
  v_final         numeric(10,2);
  v_membership_id uuid;
  v_balance       numeric(12,2);
  v_payment_id    uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'record_membership_payment: must be signed in';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'record_membership_payment: amount must be positive';
  END IF;

  -- Resolve the booking → customer → org. Walk-ins (NULL customer_id) cannot
  -- use a wallet because there's nothing to bill against.
  -- ZNLY-691: the booking row is locked FIRST (same order as record_group_payment: booking, then wallet), so the price check below and the
  -- wallet debit see one price.
  SELECT b.customer_id, br.org_id, b.branch_id, b.final_amount
    INTO v_customer_id, v_booking_org, v_booking_branch, v_final
  FROM public.bookings b
  JOIN public.branches br ON br.id = b.branch_id
  WHERE b.id = p_booking_id
  FOR UPDATE OF b;

  IF v_booking_org IS NULL THEN
    RAISE EXCEPTION 'record_membership_payment: booking % not found', p_booking_id;
  END IF;

  IF v_booking_org IS DISTINCT FROM v_caller_org THEN
    RAISE EXCEPTION 'record_membership_payment: booking is not in your organization';
  END IF;

  -- ZNLY-691: the price the client showed (final_amount, never the balance). A different price refuses the call BEFORE the wallet is touched,
  -- nothing written. NULL = an older caller / record_group_payment, which already checked it under this same lock.
  IF p_expected_final IS NOT NULL AND round(p_expected_final, 2) IS DISTINCT FROM round(v_final, 2) THEN
    RAISE EXCEPTION 'PRICE_CHANGED: The price changed while you were paying. Check the new total and pay again.';
  END IF;

  IF v_customer_id IS NULL THEN
    RAISE EXCEPTION 'record_membership_payment: booking has no linked customer (walk-in cannot use a wallet)';
  END IF;

  -- Find the most recent membership for this customer in the org and lock it.
  -- (One non-depleted membership per customer is enforced by the partial unique
  -- index in migration-045, so this is unambiguous in practice.)
  SELECT id, balance
    INTO v_membership_id, v_balance
  FROM public.memberships
  WHERE org_id = v_caller_org AND customer_id = v_customer_id
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_membership_id IS NULL THEN
    RAISE EXCEPTION 'record_membership_payment: customer has no membership';
  END IF;

  IF v_balance < p_amount THEN
    RAISE EXCEPTION 'record_membership_payment: insufficient wallet balance (have %, need %)',
      v_balance, p_amount;
  END IF;

  -- Atomic pair: payments INSERT first so we can link the deduction back to it.
  PERFORM public._assert_payment_within_due(p_booking_id, p_amount);   -- ZNLY-615/618: never past the price
  INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by, notes)
  VALUES (p_booking_id, p_amount, 'Membership', v_actor, p_notes)
  RETURNING id INTO v_payment_id;

  INSERT INTO public.membership_transactions
    (membership_id, org_id, kind, amount, payment_mode, booking_id, payment_id, performed_by, notes, branch_id)
  VALUES
    (v_membership_id, v_caller_org, 'deduction', -p_amount, NULL, p_booking_id, v_payment_id, v_actor,
     COALESCE(p_notes, 'Booking checkout'), v_booking_branch);

  RETURN v_payment_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_referral_wallet_payment(p_booking_id uuid, p_amount numeric, p_notes text DEFAULT NULL::text, p_expected_final numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_final           numeric(10,2);
  v_caller_org    uuid := get_user_org_id();
  v_actor         uuid := auth.uid();
  v_customer_id   uuid;
  v_booking_org   uuid;
  v_is_locked     boolean;
  v_balance       numeric(12,2);
  v_payment_id    uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'record_referral_wallet_payment: must be signed in';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'record_referral_wallet_payment: amount must be positive';
  END IF;

  SELECT b.customer_id, br.org_id, b.is_locked, b.final_amount
    INTO v_customer_id, v_booking_org, v_is_locked, v_final
  FROM public.bookings b
  JOIN public.branches br ON br.id = b.branch_id
  WHERE b.id = p_booking_id
  FOR UPDATE OF b;

  IF v_booking_org IS NULL THEN
    RAISE EXCEPTION 'record_referral_wallet_payment: booking % not found', p_booking_id;
  END IF;

  IF v_booking_org IS DISTINCT FROM v_caller_org THEN
    RAISE EXCEPTION 'record_referral_wallet_payment: booking is not in your organization';
  END IF;

  -- ZNLY-691: the price the client showed (final_amount, never the balance). A different price refuses the call BEFORE any balance is touched or
  -- anything is redeemed, nothing written. NULL = an older caller / record_group_payment, which already checked it under this same booking lock.
  IF p_expected_final IS NOT NULL AND round(p_expected_final, 2) IS DISTINCT FROM round(v_final, 2) THEN
    RAISE EXCEPTION 'PRICE_CHANGED: The price changed while you were paying. Check the new total and pay again.';
  END IF;

  -- ZNLY-234: paying the balance with a wallet / voucher stays allowed on a closed-day booking (wallets are not money in, the closed day is unaffected).

  IF v_customer_id IS NULL THEN
    RAISE EXCEPTION 'record_referral_wallet_payment: booking has no linked customer';
  END IF;

  -- Lock the customer row so a concurrent wallet payment on a DIFFERENT
  -- booking for the same customer can't race the balance check below —
  -- the booking-row lock above only serializes calls on this booking_id.
  PERFORM 1 FROM public.customers WHERE id = v_customer_id FOR UPDATE;

  -- Re-derive the balance server-side rather than trusting the client's read —
  -- never trust a client-computed balance for a spend.
  v_balance := public.get_referral_credit_balance(v_customer_id);

  IF v_balance < p_amount THEN
    RAISE EXCEPTION 'record_referral_wallet_payment: insufficient referral wallet balance (have %, need %)',
      v_balance, p_amount;
  END IF;

  PERFORM public._assert_payment_within_due(p_booking_id, p_amount);   -- ZNLY-615/618: never past the price

  INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by, notes)
  VALUES (p_booking_id, p_amount, 'ReferralWallet', v_actor, p_notes)
  RETURNING id INTO v_payment_id;

  INSERT INTO public.customer_referral_debits
    (org_id, customer_id, amount, booking_id, payment_id, created_by)
  VALUES
    (v_caller_org, v_customer_id, p_amount, p_booking_id, v_payment_id, v_actor);

  RETURN v_payment_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.redeem_referral_voucher(p_referral_id uuid, p_booking_id uuid, p_expected_final numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_final           numeric(10,2);
  v_caller_org      uuid := get_user_org_id();
  v_actor           uuid := auth.uid();
  v_referral_org    uuid;
  v_referring_cust  uuid;
  v_reward_type     text;
  v_reward_status   text;
  v_redeemed_at     timestamptz;
  v_catalog_value   numeric(12,2);
  v_requested       numeric(12,2);
  v_value           numeric(12,2);
  v_booking_org     uuid;
  v_booking_customer uuid;
  v_is_locked       boolean;
  v_payment_id      uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'redeem_referral_voucher: must be signed in';
  END IF;

  SELECT cr.org_id, cr.referring_customer_id, cr.reward_type, cr.reward_status,
         cr.redeemed_at, rc.value, cr.requested_reward_amount
    INTO v_referral_org, v_referring_cust, v_reward_type, v_reward_status,
         v_redeemed_at, v_catalog_value, v_requested
  FROM public.customer_referrals cr
  LEFT JOIN public.reward_catalog rc ON rc.id = cr.reward_catalog_id
  WHERE cr.id = p_referral_id
  FOR UPDATE OF cr;

  IF v_referral_org IS NULL THEN
    RAISE EXCEPTION 'redeem_referral_voucher: referral % not found', p_referral_id;
  END IF;
  IF v_referral_org IS DISTINCT FROM v_caller_org THEN
    RAISE EXCEPTION 'redeem_referral_voucher: referral is not in your organization';
  END IF;
  IF v_reward_type IS DISTINCT FROM 'voucher' THEN
    RAISE EXCEPTION 'redeem_referral_voucher: referral % is not a voucher reward', p_referral_id;
  END IF;
  IF v_reward_status IS DISTINCT FROM 'credited' THEN
    RAISE EXCEPTION 'redeem_referral_voucher: reward has not been credited yet';
  END IF;
  IF v_redeemed_at IS NOT NULL THEN
    RAISE EXCEPTION 'redeem_referral_voucher: voucher has already been redeemed';
  END IF;

  SELECT b.customer_id, br.org_id, b.is_locked, b.final_amount
    INTO v_booking_customer, v_booking_org, v_is_locked, v_final
  FROM public.bookings b
  JOIN public.branches br ON br.id = b.branch_id
  WHERE b.id = p_booking_id
  FOR UPDATE OF b;

  IF v_booking_org IS NULL THEN
    RAISE EXCEPTION 'redeem_referral_voucher: booking % not found', p_booking_id;
  END IF;
  IF v_booking_org IS DISTINCT FROM v_caller_org THEN
    RAISE EXCEPTION 'redeem_referral_voucher: booking is not in your organization';
  END IF;
  -- ZNLY-691: the price the client showed (final_amount, never the balance). A different price refuses the call BEFORE any balance is touched or
  -- anything is redeemed, nothing written. NULL = an older caller / record_group_payment, which already checked it under this same booking lock.
  IF p_expected_final IS NOT NULL AND round(p_expected_final, 2) IS DISTINCT FROM round(v_final, 2) THEN
    RAISE EXCEPTION 'PRICE_CHANGED: The price changed while you were paying. Check the new total and pay again.';
  END IF;

  -- ZNLY-234: paying the balance with a wallet / voucher stays allowed on a closed-day booking (wallets are not money in, the closed day is unaffected).
  IF v_booking_customer IS DISTINCT FROM v_referring_cust THEN
    RAISE EXCEPTION 'redeem_referral_voucher: voucher belongs to a different customer than this booking';
  END IF;

  v_value := COALESCE(v_catalog_value, v_requested);
  IF v_value IS NULL OR v_value <= 0 THEN
    RAISE EXCEPTION 'redeem_referral_voucher: voucher has no redeemable value';
  END IF;


  INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by, notes)
  VALUES (p_booking_id, v_value, 'ReferralVoucher', v_actor, NULL)
  RETURNING id INTO v_payment_id;

  UPDATE public.customer_referrals
     SET redeemed_at         = now(),
         redeemed_booking_id = p_booking_id,
         redeemed_by         = v_actor
   WHERE id = p_referral_id;

  RETURN v_payment_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_voucher_wallet_payment(p_booking_id uuid, p_voucher_id uuid, p_amount numeric, p_notes text DEFAULT NULL::text, p_expected_final numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_final           numeric(10,2);
  v_caller_org      uuid := get_user_org_id();
  v_actor           uuid := auth.uid();
  v_booking_org     uuid;
  v_branch_id       uuid;
  v_customer_name   text;
  v_is_locked       boolean;
  v_voucher_org     uuid;
  v_total_issued    numeric(10,2);
  v_expiry_date     date;
  v_already_claimed numeric(10,2);
  v_payment_id      uuid;
  v_claim_id        uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment: must be signed in';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment: amount must be positive';
  END IF;

  SELECT br.org_id, b.branch_id, b.customer_name, b.is_locked, b.final_amount
    INTO v_booking_org, v_branch_id, v_customer_name, v_is_locked, v_final
  FROM public.bookings b
  JOIN public.branches br ON br.id = b.branch_id
  WHERE b.id = p_booking_id
  FOR UPDATE OF b;

  IF v_booking_org IS NULL THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment: booking % not found', p_booking_id;
  END IF;

  IF v_booking_org IS DISTINCT FROM v_caller_org THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment: booking is not in your organization';
  END IF;

  -- ZNLY-691: the price the client showed (final_amount, never the balance). A different price refuses the call BEFORE any balance is touched or
  -- anything is redeemed, nothing written. NULL = an older caller / record_group_payment, which already checked it under this same booking lock.
  IF p_expected_final IS NOT NULL AND round(p_expected_final, 2) IS DISTINCT FROM round(v_final, 2) THEN
    RAISE EXCEPTION 'PRICE_CHANGED: The price changed while you were paying. Check the new total and pay again.';
  END IF;

  -- ZNLY-234: paying the balance with a wallet / voucher stays allowed on a closed-day booking (wallets are not money in, the closed day is unaffected).

  -- Lock the voucher row so a concurrent claim/payment can't race the balance check.
  SELECT org_id, total_amount_issued, expiry_date
    INTO v_voucher_org, v_total_issued, v_expiry_date
  FROM public.vouchers
  WHERE id = p_voucher_id
  FOR UPDATE;

  IF v_voucher_org IS NULL THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment: voucher % not found', p_voucher_id;
  END IF;
  IF v_voucher_org IS DISTINCT FROM v_caller_org THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment: voucher is not in your organization';
  END IF;

  IF v_expiry_date < (now() AT TIME ZONE 'Asia/Kathmandu')::date THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment: voucher expired on %', v_expiry_date;
  END IF;

  -- Re-derive the balance server-side rather than trusting the client's read —
  -- never trust a client-computed balance for a spend.
  SELECT COALESCE(SUM(amount_claimed), 0) INTO v_already_claimed
  FROM public.voucher_claims
  WHERE voucher_id = p_voucher_id;

  IF p_amount > (v_total_issued - v_already_claimed) THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment: amount % exceeds remaining voucher balance %',
      p_amount, (v_total_issued - v_already_claimed);
  END IF;

  PERFORM public._assert_payment_within_due(p_booking_id, p_amount);   -- ZNLY-615/618: never past the price

  INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by, notes)
  VALUES (p_booking_id, p_amount, 'VoucherWallet', v_actor, p_notes)
  RETURNING id INTO v_payment_id;

  INSERT INTO public.voucher_claims (
    voucher_id, org_id, redeemed_date, guest_name_used_by, service_claimed,
    branch_claimed_id, amount_claimed, notes, performed_by, booking_id, payment_id
  )
  VALUES (
    p_voucher_id, v_caller_org, (now() AT TIME ZONE 'Asia/Kathmandu')::date, v_customer_name, NULL,
    v_branch_id, p_amount, p_notes, v_actor, p_booking_id, v_payment_id
  )
  RETURNING id INTO v_claim_id;

  RETURN v_payment_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_voucher_wallet_payment_pooled(p_booking_id uuid, p_amount numeric, p_notes text DEFAULT NULL::text, p_expected_final numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_final           numeric(10,2);
  v_caller_org        uuid := get_user_org_id();
  v_actor             uuid := auth.uid();
  v_booking_org       uuid;
  v_branch_id         uuid;
  v_customer_id       uuid;
  v_customer_name     text;
  v_is_locked         boolean;
  v_payment_id        uuid;
  v_remaining         numeric(10,2);
  v_take              numeric(10,2);
  v_voucher_id        uuid;
  v_total_issued      numeric(10,2);
  v_already_claimed   numeric(10,2);
  v_voucher_remaining numeric(10,2);
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment_pooled: must be signed in';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment_pooled: amount must be positive';
  END IF;

  SELECT br.org_id, b.branch_id, b.customer_id, b.customer_name, b.is_locked, b.final_amount
    INTO v_booking_org, v_branch_id, v_customer_id, v_customer_name, v_is_locked, v_final
  FROM public.bookings b
  JOIN public.branches br ON br.id = b.branch_id
  WHERE b.id = p_booking_id
  FOR UPDATE OF b;

  IF v_booking_org IS NULL THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment_pooled: booking % not found', p_booking_id;
  END IF;
  IF v_booking_org IS DISTINCT FROM v_caller_org THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment_pooled: booking is not in your organization';
  END IF;
  -- ZNLY-691: the price the client showed (final_amount, never the balance). A different price refuses the call BEFORE any balance is touched or
  -- anything is redeemed, nothing written. NULL = an older caller / record_group_payment, which already checked it under this same booking lock.
  IF p_expected_final IS NOT NULL AND round(p_expected_final, 2) IS DISTINCT FROM round(v_final, 2) THEN
    RAISE EXCEPTION 'PRICE_CHANGED: The price changed while you were paying. Check the new total and pay again.';
  END IF;

  -- ZNLY-234: paying the balance with a wallet / voucher stays allowed on a closed-day booking (wallets are not money in, the closed day is unaffected).
  IF v_customer_id IS NULL THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment_pooled: this booking has no linked customer account';
  END IF;

  PERFORM public._assert_payment_within_due(p_booking_id, p_amount);   -- ZNLY-615/618: never past the price

  INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by, notes)
  VALUES (p_booking_id, p_amount, 'VoucherWallet', v_actor, p_notes)
  RETURNING id INTO v_payment_id;

  v_remaining := p_amount;

  -- Lock soonest-expiring vouchers first (so nothing is left to expire
  -- unused), one row at a time via the cursor's FOR UPDATE -- no join here,
  -- so the lock is acquired against the bare voucher row, exactly like
  -- record_voucher_wallet_payment's single-voucher lock.
  FOR v_voucher_id, v_total_issued IN
    SELECT v.id, v.total_amount_issued
    FROM public.vouchers v
    WHERE v.customer_id = v_customer_id
      AND v.org_id = v_caller_org
      AND v.expiry_date >= (now() AT TIME ZONE 'Asia/Kathmandu')::date
    ORDER BY v.expiry_date ASC, v.created_at ASC
    FOR UPDATE OF v
  LOOP
    EXIT WHEN v_remaining <= 0;

    -- Row is locked now -- re-derive the balance server-side rather than
    -- trusting anything computed before the lock. Any concurrent claim
    -- against this voucher (pooled or single) must already have committed
    -- (and released the lock) or be blocked waiting behind us, so this SUM
    -- is guaranteed accurate.
    SELECT COALESCE(SUM(amount_claimed), 0) INTO v_already_claimed
    FROM public.voucher_claims
    WHERE voucher_id = v_voucher_id;

    v_voucher_remaining := v_total_issued - v_already_claimed;
    IF v_voucher_remaining <= 0 THEN
      CONTINUE;
    END IF;

    v_take := LEAST(v_remaining, v_voucher_remaining);

    INSERT INTO public.voucher_claims (
      voucher_id, org_id, redeemed_date, guest_name_used_by, service_claimed,
      branch_claimed_id, amount_claimed, notes, performed_by, booking_id, payment_id
    )
    VALUES (
      v_voucher_id, v_caller_org, (now() AT TIME ZONE 'Asia/Kathmandu')::date, v_customer_name, NULL,
      v_branch_id, v_take, p_notes, v_actor, p_booking_id, v_payment_id
    );

    v_remaining := round(v_remaining - v_take, 2);
  END LOOP;

  IF v_remaining > 0 THEN
    RAISE EXCEPTION 'record_voucher_wallet_payment_pooled: amount % exceeds combined voucher balance (short by %)',
      p_amount, v_remaining;
  END IF;

  RETURN v_payment_id;
END;
$function$;

-- ZNLY-691: the redemption remembers the key of the payment that made it, so a retry gets back exactly ITS redemption (not another one of the same
-- package and booking) and a key that belongs to some other payment is refused instead of burning a session.
ALTER TABLE public.package_redemptions ADD COLUMN IF NOT EXISTS idempotency_key uuid;
CREATE UNIQUE INDEX IF NOT EXISTS package_redemptions_idempotency_key_uniq ON public.package_redemptions (idempotency_key) WHERE idempotency_key IS NOT NULL;

DROP FUNCTION IF EXISTS public.redeem_package_session(uuid, uuid, uuid, text, text, numeric, numeric, uuid, text);   -- the return type changes (row -> jsonb)
CREATE OR REPLACE FUNCTION public.redeem_package_session(p_package_id uuid, p_booking_id uuid DEFAULT NULL::uuid, p_branch_claimed_id uuid DEFAULT NULL::uuid, p_guest_name_used_by text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_expected_final numeric DEFAULT NULL::numeric, p_payment_amount numeric DEFAULT NULL::numeric, p_idempotency_key uuid DEFAULT NULL::uuid, p_payment_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_role          user_role := get_user_role();
  v_org           uuid      := get_user_org_id();
  v_package_org   uuid;
  v_package_service uuid;
  v_sessions_total int;
  v_expiry_date   date;
  v_branch_org    uuid;
  v_booking_org   uuid;
  v_booking_service uuid;
  v_booking_final numeric(10,2);
  v_sessions_used int;
  v_row           public.package_redemptions;
  v_key           uuid;
  v_ids           uuid[];
  v_pay           jsonb;
BEGIN
  IF v_role NOT IN ('staff','manager','admin') THEN
    RAISE EXCEPTION 'redeem_package_session: staff, manager, or admin role required';
  END IF;

  -- ZNLY-691: with p_payment_amount the redemption AND its SessionPackage payment row are ONE transaction (the payment goes through
  -- record_booking_payment: same lock, price check, overpayment check, idempotency). A refusal of either rolls both back, so a session is never
  -- consumed with nothing paid. Without it (the older callers) the function only redeems, as before.
  IF p_payment_amount IS NOT NULL AND p_booking_id IS NULL THEN
    RAISE EXCEPTION 'redeem_package_session: a payment needs a booking';
  END IF;
  IF p_payment_amount IS NOT NULL AND round(p_payment_amount, 2) <= 0 THEN
    RAISE EXCEPTION 'redeem_package_session: the payment amount must be more than zero';   -- a zero payment records nothing but would still burn a session
  END IF;
  v_key := CASE WHEN p_payment_amount IS NOT NULL THEN COALESCE(p_idempotency_key, gen_random_uuid()) END;

  IF p_branch_claimed_id IS NULL THEN
    RAISE EXCEPTION 'redeem_package_session: branch_claimed_id is required';
  END IF;

  SELECT org_id INTO v_branch_org FROM public.branches WHERE id = p_branch_claimed_id;
  IF v_branch_org IS NULL OR v_branch_org IS DISTINCT FROM v_org THEN
    RAISE EXCEPTION 'redeem_package_session: redeeming branch is not in your organization';
  END IF;

  IF p_booking_id IS NOT NULL THEN
    -- bookings has no org_id column (only branch_id) so org_id is resolved
    -- via branches, same as migration-108.
    SELECT br.org_id, b.service_id, b.final_amount INTO v_booking_org, v_booking_service, v_booking_final
    FROM public.bookings b
    JOIN public.branches br ON br.id = b.branch_id
    WHERE b.id = p_booking_id
    FOR UPDATE OF b;   -- ZNLY-691: lock the booking (then the package, below) so the price check and the redemption see one price
    IF v_booking_org IS NULL OR v_booking_org IS DISTINCT FROM v_org THEN
      RAISE EXCEPTION 'redeem_package_session: booking is not in your organization';
    END IF;
    -- ZNLY-691: a session is only consumed at the price the client showed (final_amount, never the balance). A different price refuses the call
    -- (a replay of an earlier payment too: it is never counted toward a new price) BEFORE the redemption is written, so a refused payment never burns a session. NULL = an older caller: checked as before.
    IF p_expected_final IS NOT NULL AND round(p_expected_final, 2) IS DISTINCT FROM round(v_booking_final, 2) THEN
      RAISE EXCEPTION 'PRICE_CHANGED: The price changed while you were paying. Check the new total and pay again.';
    END IF;
    -- a retry of a committed payment (price unchanged) is answered here, after the price check.
    -- The key must belong to a redemption of this very package and booking; a key of any other payment is refused, nothing written.
    IF v_key IS NOT NULL THEN
      SELECT * INTO v_row FROM public.package_redemptions WHERE idempotency_key = v_key;
      IF v_row.id IS NOT NULL THEN
        IF v_row.org_id IS DISTINCT FROM v_org OR v_row.package_id IS DISTINCT FROM p_package_id OR v_row.booking_id IS DISTINCT FROM p_booking_id THEN
          RAISE EXCEPTION 'redeem_package_session: this key was used for another payment';
        END IF;
        -- an exact replay only: the same key with another amount is NOT the same request (the caller recomputed its shares), so it must not look like success
        SELECT payment_ids INTO v_ids FROM public.payment_requests WHERE idempotency_key = v_key;
        IF COALESCE((SELECT SUM(amount) FROM public.payments WHERE id = ANY (v_ids)), 0) <> round(p_payment_amount, 2) THEN
          RAISE EXCEPTION 'REPLAY_AMOUNT_MISMATCH: This payment was already recorded with a different amount. Reopen checkout to see the current balance.';
        END IF;
        RETURN to_jsonb(v_row) || jsonb_build_object('payment_ids', to_jsonb(COALESCE(v_ids, '{}'::uuid[])), 'replayed', true);
      END IF;
      IF EXISTS (SELECT 1 FROM public.payment_requests WHERE idempotency_key = v_key) THEN
        RAISE EXCEPTION 'redeem_package_session: this key was used for another payment';
      END IF;
    END IF;
  END IF;

  -- Lock the package row so a concurrent redemption can't race the
  -- sessions-remaining check.
  SELECT org_id, service_id, sessions_total, expiry_date
  INTO v_package_org, v_package_service, v_sessions_total, v_expiry_date
  FROM public.packages
  WHERE id = p_package_id
  FOR UPDATE;

  IF v_package_org IS NULL THEN
    RAISE EXCEPTION 'redeem_package_session: package % not found', p_package_id;
  END IF;
  IF v_package_org IS DISTINCT FROM v_org THEN
    RAISE EXCEPTION 'redeem_package_session: package is not in your organization';
  END IF;

  -- A package only covers the one service it was issued for — a booking for
  -- a different service must not silently burn a session against it.
  IF p_booking_id IS NOT NULL AND v_package_service IS NOT NULL
     AND v_booking_service IS DISTINCT FROM v_package_service THEN
    RAISE EXCEPTION 'redeem_package_session: booking service does not match this package''s service';
  END IF;

  SELECT COUNT(*) INTO v_sessions_used
  FROM public.package_redemptions
  WHERE package_id = p_package_id;

  IF v_expiry_date < ((now() AT TIME ZONE 'Asia/Kathmandu')::date) THEN
    RAISE EXCEPTION 'redeem_package_session: package expired on %', v_expiry_date;
  END IF;

  IF v_sessions_used >= v_sessions_total THEN
    RAISE EXCEPTION 'redeem_package_session: no sessions remaining on this package';
  END IF;

  INSERT INTO public.package_redemptions (
    package_id, org_id, redeemed_date, branch_id, booking_id,
    guest_name_used_by, notes, performed_by, idempotency_key
  )
  VALUES (
    p_package_id, v_org, (now() AT TIME ZONE 'Asia/Kathmandu')::date, p_branch_claimed_id,
    p_booking_id, p_guest_name_used_by, p_notes, auth.uid(), v_key
  )
  RETURNING * INTO v_row;

  IF p_payment_amount IS NOT NULL THEN
    v_pay := public.record_booking_payment(p_booking_id,
      jsonb_build_array(jsonb_build_object('amount', p_payment_amount, 'payment_mode', 'SessionPackage')),
      v_key, p_payment_notes, p_expected_final);
  END IF;

  RETURN to_jsonb(v_row) || jsonb_build_object('payment_ids', COALESCE(v_pay->'payment_ids', '[]'::jsonb), 'replayed', false);
END;
$function$;

REVOKE ALL ON FUNCTION public.record_booking_payment(uuid, jsonb, uuid, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_booking_payment(uuid, jsonb, uuid, text, numeric) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.checkout_booking_with_products(uuid, jsonb, jsonb, text, text, jsonb, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.checkout_booking_with_products(uuid, jsonb, jsonb, text, text, jsonb, numeric) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_membership_payment(uuid, numeric, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_membership_payment(uuid, numeric, text, numeric) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_referral_wallet_payment(uuid, numeric, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_referral_wallet_payment(uuid, numeric, text, numeric) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.redeem_referral_voucher(uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_referral_voucher(uuid, uuid, numeric) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_voucher_wallet_payment(uuid, uuid, numeric, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_voucher_wallet_payment(uuid, uuid, numeric, text, numeric) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_voucher_wallet_payment_pooled(uuid, numeric, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_voucher_wallet_payment_pooled(uuid, numeric, text, numeric) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.redeem_package_session(uuid, uuid, uuid, text, text, numeric, numeric, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_package_session(uuid, uuid, uuid, text, text, numeric, numeric, uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_group_payment(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_group_payment(jsonb) TO authenticated, service_role;

INSERT INTO public.schema_migrations (version, name) VALUES ('512', 'payment-expected-final') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
