-- Migration 466: get_booking_panel: everything the booking side panel reads when it opens, in ONE request (ZNLY-495 step 9, audit P3).
--
-- Before: opening a booking fired ~11 requests (the visit's rows, related unpaid services, siblings, the customer's earlier dues, creator, referral,
-- product sales, first-visit flag, membership x2, invoice, member-discount context). This returns the RAW rows of all of those in the exact shape the
-- old PostgREST reads had; the browser keeps every rule and every money figure (paidPaisa, summarizeMoney, dueSummary, transformMembership...), so no
-- rule or amount is ported or recomputed here. Only the row SELECTION lives in SQL, with the same predicates as the old queries.
--
-- Restricted logins (own-only calendar, hidden details, hidden prices): bookings, payments, refunds, product sales and customers are read through the
-- *_safe views (via _screen_restricted(), migration 455), exactly what the old reads did after lib/restrictedReads rewrote them. The views null the
-- amounts / mask the names themselves, so a restricted login gets no more than before: no price, payment, invoice amount or previous due beyond what
-- the views show. The invoice is returned as a yes/no only (the panel only asks "does one exist").
--   p_multi        the org setting multi_service_bookings (the client knows it): visit rules vs booking-group / name + date rules.
--   p_due_branch   the branch the earlier-balance read is scoped to (NULL = Overall, no branch filter), as withBranch.
--   p_due_customer / p_due_phone   the earlier-balance key (utils/earlierBalance: the customer, else the full normalised phone), computed by the client.
-- One dynamic statement per section only to pick the table or the *_safe view by name (identifiers via %I from a fixed list; no caller text is spliced).
-- plpgsql + SET plan_cache_mode = force_custom_plan (migration 462: a generic plan is minutes slower on big data). SECURITY INVOKER, search_path pinned,
-- no table / policy / role change. Idempotent.
-- Reversible: DROP FUNCTION public.get_booking_panel(uuid, boolean, uuid, uuid, text);
BEGIN;

CREATE OR REPLACE FUNCTION public.get_booking_panel(
  p_booking_id uuid, p_multi boolean DEFAULT false, p_due_branch uuid DEFAULT NULL, p_due_customer uuid DEFAULT NULL, p_due_phone text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $$
DECLARE
  v_r boolean := public._screen_restricted();
  v_bk text := CASE WHEN v_r THEN 'bookings_safe' ELSE 'bookings' END;
  v_pay text := CASE WHEN v_r THEN 'payments_safe' ELSE 'payments' END;
  v_ref text := CASE WHEN v_r THEN 'payment_refunds_safe' ELSE 'payment_refunds' END;
  v_ps text := CASE WHEN v_r THEN 'product_sales_safe' ELSE 'product_sales' END;
  v_tip text := CASE WHEN v_r THEN 'booking_tips_safe' ELSE 'booking_tips' END;
  v_role text; v_ubranch uuid; v_booking jsonb; v_hist jsonb;
  me record;
  v_money text; -- payments / refunds embeds, as payments(amount), payment_refunds(amount)
  v_emb text;   -- service / room / therapist embeds
  v_block jsonb; v_related jsonb; v_sib jsonb; v_due jsonb; v_creator jsonb; v_ref_row jsonb; v_sales jsonb; v_first boolean;
  v_member jsonb; v_mb jsonb; v_mpay jsonb; v_inv boolean := false;
  v_visit_ok boolean; v_cust_pred text;
BEGIN
  EXECUTE format('SELECT id, customer_id, visit_id, booking_group_id, customer_name, date, start_time, payment_status FROM %I WHERE id = $1', v_bk) INTO me USING p_booking_id;
  IF me.id IS NULL THEN RETURN jsonb_build_object('found', false); END IF;

  v_money := format($f$'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', a.amount)) FROM %I a WHERE a.booking_id = r.id), '[]'::jsonb),
      'payment_refunds', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', f.amount)) FROM %I f WHERE f.booking_id = r.id), '[]'::jsonb)$f$, v_pay, v_ref);
  v_emb := $f$'service', (SELECT jsonb_build_object('name', s.name, 'duration_minutes', s.duration_minutes, 'is_couple', s.is_couple) FROM services s WHERE s.id = r.service_id),
      'room', (SELECT jsonb_build_object('name', rm.name) FROM rooms rm WHERE rm.id = r.room_id),
      'therapist', (SELECT jsonb_build_object('name', t.name) FROM therapists t WHERE t.id = r.therapist_id)$f$;
  v_cust_pred := CASE WHEN me.customer_id IS NULL THEN 'true' ELSE format('r.customer_id = %L::uuid', me.customer_id) END;

  -- 1) every row of this booking's visit (fetchBookingServices): the visit's rows, or just this booking when it has no visit
  EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'booking_number', r.booking_number, 'customer_id', r.customer_id, 'date', r.date, 'start_time', r.start_time, 'end_time', r.end_time,
      'base_amount', r.base_amount, 'discount_amount', r.discount_amount, 'final_amount', r.final_amount, 'payment_status', r.payment_status, 'status', r.status,
      'service_id', r.service_id, 'room_id', r.room_id, 'therapist_id', r.therapist_id, 'service_name_snapshot', r.service_name_snapshot,
      %2$s,
      'booking_therapists', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', bt.therapist_id, 'therapist', (SELECT jsonb_build_object('name', t2.name) FROM therapists t2 WHERE t2.id = bt.therapist_id)) ORDER BY bt.start_time, bt.therapist_id)
        FROM booking_therapists bt WHERE bt.booking_id = r.id), '[]'::jsonb),
      %3$s) ORDER BY r.start_time, r.id), '[]'::jsonb)
    FROM %1$I r WHERE (CASE WHEN $2 IS NOT NULL THEN r.visit_id = $2 ELSE r.id = $1 END) AND %4$s$q$, v_bk, v_emb, v_money, v_cust_pred)
    INTO v_block USING p_booking_id, me.visit_id;

  -- 2) related services (fetchVisitRelatedUnpaidBookings / fetchRelatedUnpaidBookings) BEFORE the "nothing paid" filter, which stays in JS (paidPaisa)
  -- 3) siblings, for display (fetchVisitSiblings / fetchGroupBookings)
  v_visit_ok := me.visit_id IS NOT NULL;
  IF p_multi AND NOT v_visit_ok THEN
    v_related := '[]'::jsonb; v_sib := '[]'::jsonb;
  ELSE
    DECLARE v_scope text := CASE
      WHEN p_multi THEN 'r.visit_id = $2'
      WHEN me.booking_group_id IS NOT NULL THEN 'r.booking_group_id = $3'
      ELSE 'r.customer_name = $4 AND r.date = $5' END;
    BEGIN
      EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', r.id, 'booking_number', r.booking_number, 'customer_id', r.customer_id, 'customer_name', r.customer_name, 'date', r.date, 'start_time', r.start_time, 'end_time', r.end_time,
          'base_amount', r.base_amount, 'discount_amount', r.discount_amount, 'final_amount', r.final_amount, 'payment_status', r.payment_status, 'status', r.status,
          'service', (SELECT jsonb_build_object('name', s.name, 'duration_minutes', s.duration_minutes) FROM services s WHERE s.id = r.service_id),
          'room', (SELECT jsonb_build_object('name', rm.name) FROM rooms rm WHERE rm.id = r.room_id),
          'therapist', (SELECT jsonb_build_object('name', t.name) FROM therapists t WHERE t.id = r.therapist_id),
          %3$s) ORDER BY r.start_time, r.id), '[]'::jsonb)
        FROM %1$I r WHERE r.status NOT IN ('Cancelled', 'No Show') AND r.id <> $1 AND %2$s AND %4$s$q$, v_bk, v_scope, v_money, v_cust_pred)
        INTO v_related USING p_booking_id, me.visit_id, me.booking_group_id, me.customer_name, me.date;
      -- legacy rule: no group and no name + date = no siblings
      IF NOT p_multi AND me.booking_group_id IS NULL AND (coalesce(me.customer_name, '') = '' OR me.date IS NULL) THEN
        v_sib := '[]'::jsonb;
      ELSE
        EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', r.id, 'booking_number', r.booking_number, 'payment_status', r.payment_status, 'status', r.status, 'final_amount', r.final_amount,
            'service', (SELECT jsonb_build_object('name', s.name) FROM services s WHERE s.id = r.service_id)) ORDER BY r.booking_number), '[]'::jsonb)
          FROM %1$I r WHERE r.status NOT IN ('Cancelled', 'No Show') AND r.id <> $1 AND %2$s AND %3$s$q$, v_bk, v_scope, v_cust_pred)
          INTO v_sib USING p_booking_id, me.visit_id, me.booking_group_id, me.customer_name, me.date;
      END IF;
    END;
  END IF;

  -- 4) the customer's earlier dues (getCustomerOutstandingBalance's rows; summarizeMoney / dueSummary stay in JS). Same key rule: the customer, else a phone on rows with no customer.
  IF p_due_customer IS NULL AND p_due_phone IS NULL THEN
    v_due := '[]'::jsonb;
  ELSE
    EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'booking_number', r.booking_number, 'customer_id', r.customer_id, 'customer_name', r.customer_name, 'customer_phone', r.customer_phone, 'date', r.date,
        'status', r.status, 'final_amount', r.final_amount, 'payment_status', r.payment_status, 'is_locked', r.is_locked, 'service_name_snapshot', r.service_name_snapshot,
        %2$s) ORDER BY r.id), '[]'::jsonb)
      FROM %1$I r WHERE r.status IN ('In-Progress', 'Completed') AND r.id <> $1
        AND (CASE WHEN $2 IS NOT NULL THEN r.customer_id = $2 ELSE r.customer_phone = $3 AND r.customer_id IS NULL END)
        AND ($4 IS NULL OR r.branch_id = $4)$q$, v_bk, v_money)
      INTO v_due USING p_booking_id, p_due_customer, p_due_phone, p_due_branch;
  END IF;

  -- 5) who created / acknowledged it (fetchBookingCreator)
  EXECUTE format($q$SELECT jsonb_build_object('created_at', r.created_at, 'acknowledged_at', r.acknowledged_at,
      'creator', (SELECT jsonb_build_object('full_name', u.full_name) FROM users u WHERE u.id = r.created_by),
      'acknowledger', (SELECT jsonb_build_object('full_name', u.full_name) FROM users u WHERE u.id = r.acknowledged_by))
    FROM %1$I r WHERE r.id = $1$q$, v_bk) INTO v_creator USING p_booking_id;

  -- 6) customer-to-customer referral on this booking (fetchCustomerReferralForBooking; the flag check stays in JS). The referrer embed is a hinted embed: not rewritten to the safe view before either.
  SELECT jsonb_build_object('id', cr.id, 'reward_type', cr.reward_type, 'reward_status', cr.reward_status, 'reward_amount', cr.reward_amount,
      'requested_reward_amount', cr.requested_reward_amount, 'reward_label', cr.reward_label, 'requires_manual_reward', cr.requires_manual_reward,
      'referrer', (SELECT jsonb_build_object('id', c.id, 'full_name', c.full_name, 'phone', c.phone) FROM customers c WHERE c.id = cr.referring_customer_id))
    INTO v_ref_row FROM customer_referrals cr WHERE cr.booking_id = p_booking_id LIMIT 1;

  -- 7) product sales of this booking (fetchBookingProductSales)
  EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'product_name', r.product_name, 'variant_name', r.variant_name, 'quantity', r.quantity, 'unit_price_npr', r.unit_price_npr, 'total_amount', r.total_amount,
      'payment_mode', r.payment_mode, 'created_at', r.created_at, 'refunded_at', r.refunded_at, 'sold_by_therapist_id', r.sold_by_therapist_id,
      'therapists', (SELECT jsonb_build_object('name', t.name) FROM therapists t WHERE t.id = r.sold_by_therapist_id),
      'product_sale_payments', coalesce((SELECT jsonb_agg(jsonb_build_object('payment_mode', sp.payment_mode, 'amount', sp.amount) ORDER BY sp.created_at, sp.id)
        FROM product_sale_payments sp WHERE sp.sale_id = r.id), '[]'::jsonb)) ORDER BY r.created_at, r.id), '[]'::jsonb)
    FROM %1$I r WHERE r.booking_id = $1$q$, v_ps) INTO v_sales USING p_booking_id;

  -- 8) is there an earlier visit (getCustomerFirstBookingFlag's predicate; the walk-in rule for "no customer" stays in JS)
  IF me.customer_id IS NULL THEN
    v_first := NULL;
  ELSE
    EXECUTE format($q$SELECT NOT EXISTS (SELECT 1 FROM %1$I r WHERE r.customer_id = $2 AND r.id <> $1 AND r.status <> 'Cancelled'
      AND (CASE WHEN $4 IS NOT NULL THEN (r.date < $3 OR (r.date = $3 AND r.start_time < $4)) ELSE r.date <= $3 END))$q$, v_bk)
      INTO v_first USING p_booking_id, me.customer_id, me.date, me.start_time;
  END IF;

  -- 9) the customer's latest membership (fetchMembershipForCustomer's row; tier embedded). The customer embed reads the BASE table under the caller's RLS, as the old select did (its
  --    'customer:customers ( ...' embed was never rewritten to the view): a restricted login's RLS returns no customer there, so no customer contact data is added for them.
  IF me.customer_id IS NOT NULL THEN
    EXECUTE format($q$SELECT jsonb_build_object('id', m.id, 'org_id', m.org_id, 'customer_id', m.customer_id, 'tier_id', m.tier_id, 'membership_number', m.membership_number,
        'total_deposited', m.total_deposited, 'balance', m.balance, 'activation_date', m.activation_date, 'expiry_date', m.expiry_date,
        'birthday_perk_used_at', m.birthday_perk_used_at, 'notes', m.notes, 'created_by', m.created_by, 'created_at', m.created_at,
        'customer', (SELECT jsonb_build_object('id', c.id, 'full_name', c.full_name, 'phone', c.phone, 'email', c.email, 'gender', c.gender, 'date_of_birth', c.date_of_birth) FROM customers c WHERE c.id = m.customer_id),
        'tier', (SELECT jsonb_build_object('id', t.id, 'name', t.name, 'code_prefix', t.code_prefix, 'advance_amount', t.advance_amount, 'validity_days', t.validity_days, 'discount_rules', t.discount_rules)
                 FROM membership_tiers t WHERE t.id = m.tier_id))
      FROM memberships m WHERE m.customer_id = $1 ORDER BY m.created_at DESC LIMIT 1$q$) INTO v_member USING me.customer_id;
  END IF;

  -- 10) member-discount context (fetchMemberDiscountContext): this booking's row + its payments; the membership above is the same latest row
  EXECUTE format($q$SELECT jsonb_build_object('id', r.id, 'customer_id', r.customer_id, 'status', r.status, 'is_locked', r.is_locked, 'payment_status', r.payment_status,
      'base_amount', r.base_amount, 'discount_amount', r.discount_amount, 'discount_status', r.discount_status, 'discount_reason', r.discount_reason,
      'discount_approved_by', r.discount_approved_by, 'updated_at', r.updated_at, 'member_discount', r.member_discount, 'final_amount', r.final_amount,
      'approver', (SELECT jsonb_build_object('id', u.id, 'full_name', u.full_name) FROM users u WHERE u.id = r.discount_approved_by),
      'service', (SELECT jsonb_build_object('id', s.id, 'name', s.name, 'category', s.category, 'duration_minutes', s.duration_minutes) FROM services s WHERE s.id = r.service_id))
    FROM %1$I r WHERE r.id = $1$q$, v_bk) INTO v_mb USING p_booking_id;
  EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object('booking_id', a.booking_id, 'amount', a.amount)), '[]'::jsonb) FROM %1$I a WHERE a.booking_id = $1$q$, v_pay)
    INTO v_mpay USING p_booking_id;

  -- 11) does an invoice exist (only the panel's "paid booking" warning asks; the invoice itself, with its amounts, is not returned)
  IF me.payment_status = 'paid' THEN
    SELECT EXISTS (SELECT 1 FROM invoices i WHERE i.booking_id = p_booking_id) INTO v_inv;
  END IF;


  -- 12) the booking itself, as fetchBookingById selected it (`*` + embeds). The browser applies the same role redaction after (finishBookingRow), so the calendar opens a booking from this one request.
  EXECUTE format($q$SELECT to_jsonb(r) || jsonb_build_object(
      'service', (SELECT jsonb_build_object('id', s.id, 'name', s.name, 'duration_minutes', s.duration_minutes, 'price_npr', s.price_npr) FROM services s WHERE s.id = r.service_id),
      'therapist', (SELECT jsonb_build_object('id', t.id, 'name', t.name, 'gender', t.gender) FROM therapists t WHERE t.id = r.therapist_id),
      'room', (SELECT jsonb_build_object('id', rm.id, 'name', rm.name) FROM rooms rm WHERE rm.id = r.room_id),
      'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'amount', a.amount, 'payment_mode', a.payment_mode, 'created_at', a.created_at) ORDER BY a.created_at, a.id) FROM %2$I a WHERE a.booking_id = r.id), '[]'::jsonb),
      'payment_refunds', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'amount', f.amount, 'reason', f.reason, 'created_at', f.created_at) ORDER BY f.created_at, f.id) FROM %3$I f WHERE f.booking_id = r.id), '[]'::jsonb),
      'booking_tips', coalesce((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'amount', k.amount, 'created_at', k.created_at,
          'receiver', (SELECT jsonb_build_object('full_name', u.full_name) FROM users u WHERE u.id = k.received_by)) ORDER BY k.created_at, k.id) FROM %4$I k WHERE k.booking_id = r.id), '[]'::jsonb),
      'booking_therapists', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', bt.therapist_id, 'start_time', bt.start_time, 'end_time', bt.end_time, 'room_id', bt.room_id,
          'therapist', (SELECT jsonb_build_object('id', t2.id, 'name', t2.name, 'gender', t2.gender) FROM therapists t2 WHERE t2.id = bt.therapist_id),
          'room', (SELECT jsonb_build_object('id', r2.id, 'name', r2.name) FROM rooms r2 WHERE r2.id = bt.room_id)) ORDER BY bt.start_time, bt.therapist_id)
        FROM booking_therapists bt WHERE bt.booking_id = r.id), '[]'::jsonb))
    FROM %1$I r WHERE r.id = $1$q$, v_bk, v_pay, v_ref, v_tip) INTO v_booking USING p_booking_id;

  -- 13) the booking's history (fetchAuditLogs for the booking + each of its payments, with changed_by_name). Same rule as fetchAuditLogs: staff get none, a manager only their own branch;
  --     the table's RLS still applies on top.
  SELECT u.role, u.branch_id INTO v_role, v_ubranch FROM users u WHERE u.id = auth.uid();
  IF v_role IS NULL OR v_role = 'staff' THEN
    v_hist := '[]'::jsonb;
  ELSE
    EXECUTE format($q$SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'branch_id', h.branch_id, 'table_name', h.table_name, 'record_id', h.record_id, 'action_type', h.action_type,
        'old_data', h.old_data, 'new_data', h.new_data, 'changed_by', h.changed_by, 'changed_at', h.changed_at,
        'changed_by_name', coalesce(nullif((SELECT u.full_name FROM users u WHERE u.id = h.changed_by), ''), CASE WHEN h.changed_by IS NOT NULL THEN 'Unknown' ELSE 'System' END)) ORDER BY h.changed_at DESC, h.id), '[]'::jsonb)
      FROM (
        (SELECT a.* FROM audit_logs a WHERE a.table_name = 'bookings' AND a.record_id = $1 AND ($2 IS NULL OR a.branch_id = $2) ORDER BY a.changed_at DESC LIMIT 30)
        UNION ALL
        SELECT x.* FROM %1$I pm, LATERAL (SELECT a.* FROM audit_logs a WHERE a.table_name = 'payments' AND a.record_id = pm.id AND ($2 IS NULL OR a.branch_id = $2) ORDER BY a.changed_at DESC LIMIT 10) x
        WHERE pm.booking_id = $1
      ) h$q$, v_pay) INTO v_hist USING p_booking_id, CASE WHEN v_role = 'manager' THEN v_ubranch END;
  END IF;

  RETURN jsonb_build_object(
    'found', true, 'booking', v_booking, 'history', v_hist, 'block', v_block, 'related', v_related, 'siblings', v_sib, 'due_rows', v_due, 'creator', v_creator, 'referral', v_ref_row,
    'product_sales', v_sales, 'first_booking', v_first, 'membership', v_member, 'member_booking', v_mb, 'member_payments', v_mpay, 'has_invoice', v_inv);
END;
$$;

REVOKE ALL ON FUNCTION public.get_booking_panel(uuid, boolean, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_booking_panel(uuid, boolean, uuid, uuid, text) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('466', 'booking-panel')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
