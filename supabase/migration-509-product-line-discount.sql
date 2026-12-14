-- Migration 509: a discount on each product line at checkout (and on a stand-alone product sale line).
-- Before: the server prices every product line from the list price only (retail_price x qty); there is no discount on products.
-- Now: each line may carry `discount` (NPR, whole line). total_amount stays what is PAID (list price x qty - discount), so payments, day totals and
--   reports keep adding up unchanged; product_sales.discount_amount records what was given (list gross = total_amount + discount_amount).
-- Rules (enforced here, not only on the screen): discount >= 0; the line must still cost something (discount < list total); discount / list total
--   <= the caller's role limit (public._visit_discount_limit: staff 50%, manager / admin 100%, the same numbers as booking discounts).
-- Pieces: 1. product_sales.discount_amount   2. _product_discount_check   3. _sell_product_line (+ p_discount, last, default 0)
--   4. checkout_booking_with_products (reads `discount` on each product line; body = live body + the discount lines).
-- Idempotent. Rollback: restore _sell_product_line / checkout_booking_with_products from migration 346 / 392; DROP FUNCTION _product_discount_check;
--   ALTER TABLE product_sales DROP COLUMN discount_amount (loses the recorded discounts).
-- Applied: local only so far.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.product_sales ADD COLUMN IF NOT EXISTS discount_amount numeric(10,2) NOT NULL DEFAULT 0;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'product_sales_discount_nonneg') THEN
    ALTER TABLE public.product_sales ADD CONSTRAINT product_sales_discount_nonneg CHECK (discount_amount >= 0);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public._product_discount_check(p_label text, p_gross numeric, p_disc numeric)
RETURNS void LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $fn$
DECLARE v_limit numeric := public._visit_discount_limit(public.get_user_role());
BEGIN
  IF p_disc IS NULL OR p_disc < 0 THEN RAISE EXCEPTION '%: the discount cannot be negative.', p_label; END IF;
  IF p_disc = 0 THEN RETURN; END IF;
  IF p_disc >= p_gross THEN RAISE EXCEPTION '%: the discount must be less than the price (NPR %).', p_label, p_gross; END IF;
  IF p_disc / p_gross > v_limit THEN
    RAISE EXCEPTION '%', 'DISCOUNT_LIMIT_EXCEEDED: Discount cannot exceed ' || round(v_limit * 100) || '%.';
  END IF;
END $fn$;
REVOKE ALL ON FUNCTION public._product_discount_check(text, numeric, numeric) FROM PUBLIC, anon, authenticated;

-- The old 9-argument line seller is replaced by the 10-argument one (the new argument has a default, so every old call still works).
DROP FUNCTION IF EXISTS public._sell_product_line(uuid, integer, uuid, uuid, uuid, uuid, jsonb, text, text);
CREATE OR REPLACE FUNCTION public._sell_product_line(p_variant_id uuid, p_qty integer, p_branch_id uuid, p_customer_id uuid, p_booking_id uuid, p_sold_by_therapist_id uuid, p_payments jsonb, p_fallback_mode text, p_notes text, p_discount numeric DEFAULT 0)
 RETURNS product_sales
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_org uuid := get_user_org_id(); v_var public.product_variants; v_prod public.products; v_branch text; v_avail integer;
  v_total numeric(10,2); v_label text; v_pay jsonb; v_payments jsonb; v_sum numeric(10,2) := 0; v_mode text; v_amt numeric(10,2);
  v_n integer; v_gross numeric(10,2); v_disc numeric(10,2); v_sale public.product_sales; v_cost numeric;
BEGIN
  IF p_qty IS NULL OR p_qty <= 0 THEN RAISE EXCEPTION 'Quantity must be greater than zero.'; END IF;
  SELECT * INTO v_var FROM public.product_variants WHERE id = p_variant_id AND org_id = v_org;
  IF v_var.id IS NULL THEN RAISE EXCEPTION 'That product was not found in your organization.'; END IF;
  SELECT * INTO v_prod FROM public.products WHERE id = v_var.product_id FOR UPDATE;
  v_label := btrim(v_prod.name || ' ' || COALESCE(v_var.name, ''));
  IF NOT v_prod.is_active OR NOT v_var.is_active THEN RAISE EXCEPTION '%: this product is not active.', v_label; END IF;
  IF NOT v_prod.sell_at_checkout THEN RAISE EXCEPTION '%: this product is not for sale.', v_label; END IF;
  IF v_var.retail_price <= 0 THEN RAISE EXCEPTION '%: this product has no price yet.', v_label; END IF;

  IF p_sold_by_therapist_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.therapists t WHERE t.id = p_sold_by_therapist_id AND t.org_id = v_org AND t.is_active IS NOT FALSE) THEN
    RAISE EXCEPTION 'The seller was not found in your organization.';
  END IF;

  IF v_prod.track_stock THEN
    INSERT INTO public.product_branch_stock (product_id, variant_id, branch_id, quantity)
    VALUES (v_prod.id, p_variant_id, p_branch_id, 0) ON CONFLICT (variant_id, branch_id) DO NOTHING;
    SELECT quantity INTO v_avail FROM public.product_branch_stock WHERE variant_id = p_variant_id AND branch_id = p_branch_id FOR UPDATE;
    IF COALESCE(v_avail, 0) < p_qty THEN
      SELECT name INTO v_branch FROM public.branches WHERE id = p_branch_id;
      -- HINT lets the checkout screen mark exactly this line ("STOCK:<variant>:<left>").
      RAISE EXCEPTION '%: only % left at %', v_label, COALESCE(v_avail, 0), v_branch
        USING ERRCODE = 'P0001', HINT = 'STOCK:' || p_variant_id || ':' || COALESCE(v_avail, 0);
    END IF;
  END IF;

  v_gross := round(v_var.retail_price * p_qty, 2);
  v_disc := round(COALESCE(p_discount, 0), 2);
  PERFORM public._product_discount_check(v_label, v_gross, v_disc);
  v_total := round(v_gross - v_disc, 2);
  v_payments := COALESCE(p_payments, jsonb_build_array(jsonb_build_object('payment_mode', p_fallback_mode, 'amount', v_total)));
  IF jsonb_typeof(v_payments) <> 'array' OR jsonb_array_length(v_payments) = 0 THEN RAISE EXCEPTION '%: no payment given.', v_label; END IF;
  FOR v_pay IN SELECT * FROM jsonb_array_elements(v_payments) LOOP
    v_mode := v_pay->>'payment_mode'; v_amt := (v_pay->>'amount')::numeric;
    IF v_mode IS NULL OR length(btrim(v_mode)) = 0 OR length(v_mode) > 40 THEN RAISE EXCEPTION 'A payment method is required (40 characters or fewer).'; END IF;
    IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'Each payment amount must be greater than zero.'; END IF;
    v_sum := round(v_sum + v_amt, 2);
  END LOOP;
  IF v_sum <> v_total THEN RAISE EXCEPTION '%: payments (NPR %) must add up to the price (NPR %).', v_label, v_sum, v_total; END IF;
  v_n := jsonb_array_length(v_payments);

  INSERT INTO public.product_sales (org_id, branch_id, product_id, variant_id, variant_name, product_name, quantity, unit_price_npr, discount_amount, total_amount,
                                    payment_mode, customer_id, sold_by, notes, booking_id, sold_by_therapist_id)
  VALUES (v_org, p_branch_id, v_prod.id, p_variant_id, NULLIF(btrim(v_var.name), ''), v_prod.name, p_qty, v_var.retail_price, v_disc, v_total,
          CASE WHEN v_n = 1 THEN v_payments->0->>'payment_mode' ELSE 'Split' END, p_customer_id, auth.uid(), p_notes, p_booking_id, p_sold_by_therapist_id)
  RETURNING * INTO v_sale;

  INSERT INTO public.product_sale_payments (sale_id, org_id, payment_mode, amount)
  SELECT v_sale.id, v_org, e->>'payment_mode', (e->>'amount')::numeric FROM jsonb_array_elements(v_payments) e;

  IF v_prod.track_stock THEN
    v_cost := public._inv_unit_cost(p_variant_id);
    PERFORM public._inv_apply(p_variant_id, p_branch_id, -p_qty, 'sale', v_cost, NULL, v_sale.id, NULL, NULL);
  END IF;
  RETURN v_sale;
END $function$;
REVOKE ALL ON FUNCTION public._sell_product_line(uuid, integer, uuid, uuid, uuid, uuid, jsonb, text, text, numeric) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.checkout_booking_with_products(p_booking_id uuid, p_tenders jsonb, p_products jsonb, p_notes text DEFAULT NULL::text, p_due_holder_name text DEFAULT NULL::text, p_additional jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role user_role := get_user_role(); v_org uuid := get_user_org_id();
  v_b record; v_line jsonb; v_lines jsonb := '[]'::jsonb; v_price numeric(10,2); v_var record;
  v_total numeric(10,2) := 0; v_need numeric(10,2); v_t jsonb; v_mode text; v_amt numeric(10,2); v_take numeric(10,2);
  v_treat jsonb := '[]'::jsonb; v_sl_mode text[] := '{}'; v_sl_amt numeric[] := '{}'; v_seen uuid[] := '{}'; v_disc numeric(10,2);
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
    v_disc := round(COALESCE(NULLIF(v_line->>'discount', '')::numeric, 0), 2);
    PERFORM public._product_discount_check(v_var.name, v_price, v_disc);
    v_price := round(v_price - v_disc, 2);
    v_total := round(v_total + v_price, 2);
    v_lines := v_lines || jsonb_build_array(v_line || jsonb_build_object('line_total', v_price, 'disc', v_disc));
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
                                          NULLIF(v_line->>'sold_by_therapist_id', '')::uuid, v_pays, NULL, NULL, COALESCE((v_line->>'disc')::numeric, 0));
      v_after := COALESCE((SELECT quantity FROM public.product_branch_stock WHERE variant_id = v_sale.variant_id AND branch_id = v_b.branch_id), 0);
      v_sales := v_sales || jsonb_build_array(jsonb_build_object(
        'id', v_sale.id, 'variant_id', v_sale.variant_id, 'product_name', v_sale.product_name, 'variant_name', v_sale.variant_name,
        'quantity', v_sale.quantity, 'unit_price', v_sale.unit_price_npr, 'discount', v_sale.discount_amount, 'total_amount', v_sale.total_amount,
        'stock_before', v_before, 'stock_after', v_after, 'sold_by_therapist_id', v_sale.sold_by_therapist_id));
    END LOOP;
  END IF;

  -- 4. The treatment: exactly the existing group payment, with what the products left over.
  v_entry := jsonb_build_object('booking_id', p_booking_id, 'tenders', v_treat, 'notes', p_notes);
  IF NULLIF(btrim(COALESCE(p_due_holder_name, '')), '') IS NOT NULL THEN v_entry := v_entry || jsonb_build_object('due_holder_name', p_due_holder_name); END IF;
  v_pay_result := public.record_group_payment(jsonb_build_array(v_entry) || COALESCE(p_additional, '[]'::jsonb));

  RETURN jsonb_build_object('payments', v_pay_result, 'sales', v_sales, 'products_total', v_total, 'product_payments', v_prod_pays);
END $function$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('509', 'product-line-discount')
ON CONFLICT (version) DO NOTHING;

COMMIT;
