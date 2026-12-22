-- Rollback of migration 524 (ZNLY-792): the booking page settings, the settings writer and the lookup go back to their 518 / 519 bodies (CREATE OR REPLACE, same signatures
-- and grants); the new check, the helper, the request table and the index are dropped; the ledger row is removed so 524 can be applied again. One transaction.
-- Data note: dropping marketplace_reschedule_requests loses the customer's recorded moves (empty until 525 ships). The settings keys in organizations.settings are left
-- alone (nothing reads them any more; delete them with: UPDATE organizations SET settings = settings - 'customer_reschedule_enabled' - 'customer_reschedule_cutoff_hours').
BEGIN;
SET LOCAL lock_timeout = '5s';

-- the lookup first: it calls the check we are about to drop
CREATE OR REPLACE FUNCTION public.marketplace_lookup_customer(
  p_org_slug text,
  p_identifier_kind text,
  p_identifier_value text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET plan_cache_mode = force_custom_plan
AS $$
DECLARE
  v_org_id uuid;
  v_org_enabled boolean;
  v_staff_label text;
  v_staff_label_plural text;
  v_customer_id uuid;
  v_bookings jsonb;
  v_membership jsonb;
  v_packages jsonb;
  v_vouchers jsonb;
  v_total_visits bigint;
  v_referral_earnings numeric;
  v_owner text := lower(btrim(p_identifier_value));
  v_cancel jsonb;
  v_self_service jsonb;
BEGIN
  IF p_identifier_kind IS DISTINCT FROM 'email' THEN
    RAISE EXCEPTION 'unsupported identifier kind: %', p_identifier_kind
      USING ERRCODE = '22023'; -- invalid_parameter_value
  END IF;

  IF p_identifier_value IS NULL OR btrim(p_identifier_value) = '' THEN
    RAISE EXCEPTION 'identifier value is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT o.id, (o.marketplace_lookup_enabled = true OR o.marketplace_booking_enabled = true),
         COALESCE(i.staff_label, 'Staff'), COALESCE(i.staff_label_plural, 'Staff'),
         public._customer_cancel_settings(o.settings)
  INTO v_org_id, v_org_enabled, v_staff_label, v_staff_label_plural, v_cancel
  FROM public.organizations o
  LEFT JOIN public.industries i ON i.id = o.industry_type
  WHERE o.slug = p_org_slug
    AND o.is_active = true;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'org not found or not marketplace-enabled: %', p_org_slug
      USING ERRCODE = 'BSNF1';
  END IF;

  v_self_service := jsonb_build_object('cancel_enabled', v_cancel->'enabled', 'cutoff_hours', v_cancel->'cutoff_hours');

  SELECT c.id INTO v_customer_id
  FROM public.customers c
  WHERE c.org_id = v_org_id
    AND lower(c.email) = lower(p_identifier_value)
  LIMIT 1;

  -- Studio switched off after the customer booked: they still see what they booked (booking_source
  -- from migration 412, read at call time so apply order does not matter). Anyone else is refused
  -- exactly as before, including "no such customer", so a disabled org leaks nothing.
  IF NOT v_org_enabled AND (
       v_customer_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.bookings bk
                      WHERE bk.customer_id = v_customer_id AND bk.booking_source = 'marketplace'
                        AND bk.branch_id IN (SELECT id FROM public.branches WHERE org_id = v_org_id))
     ) THEN
    IF NOT EXISTS (SELECT 1 FROM public.bookings bk
                   WHERE bk.marketplace_owner_email = v_owner
                     AND bk.branch_id IN (SELECT id FROM public.branches WHERE org_id = v_org_id)) THEN
      RAISE EXCEPTION 'org not found or not marketplace-enabled: %', p_org_slug
        USING ERRCODE = 'BSNF1';
    END IF;
    -- ZNLY-777: let in by ownership only, so only the owned bookings come back: nothing from the customer record holding this email.
    v_customer_id := NULL;
  END IF;

  -- Bookings: this customer's bookings at this org plus the ones this email owns (ZNLY-777: create can attach by phone, so
  -- those can sit on another customer record), most recent first.
  SELECT coalesce(jsonb_agg(row_to_json(b) ORDER BY b.date DESC, b.start_time DESC), '[]'::jsonb)
  INTO v_bookings
  FROM (
    SELECT
      bk.booking_number,
      bk.status,
      bk.date,
      bk.start_time,
      bk.end_time,
      bk.service_name_snapshot,
      bk.service_duration_snapshot,
      bk.service_price_snapshot,
      bk.service_category_snapshot,
      bk.room_name_snapshot,
      bk.therapist_name_snapshot,
      bk.final_amount,
      bk.discount_amount,
      -- ZNLY-778: a row the caller sees only as "staff added this to my visit" keeps its notes and gender to itself
      CASE WHEN bk.marketplace_owner_email = v_owner OR bk.customer_id = v_customer_id THEN bk.special_requests END AS special_requests,
      CASE WHEN bk.marketplace_owner_email = v_owner OR bk.customer_id = v_customer_id THEN bk.customer_gender END AS customer_gender,
      bk.payment_status::text AS payment_status,
      -- what was really paid: payment records minus refunds (migration 099), never below 0, never the base/final price
      GREATEST(0,
        (SELECT COALESCE(SUM(pay.amount), 0) FROM public.payments pay WHERE pay.booking_id = bk.id)
        - (SELECT COALESCE(SUM(rf.amount), 0) FROM public.payment_refunds rf WHERE rf.booking_id = bk.id)) AS paid_amount,
      bk.visit_id,
      bk.service_id,
      bk.therapist_id,
      jsonb_build_object('id', br.id, 'name', br.name, 'phone', br.phone) AS branch,
      public.marketplace_cancel_check(bk.id, p_identifier_value) AS self_service
    FROM public.bookings bk
    JOIN public.branches br ON br.id = bk.branch_id AND br.org_id = v_org_id
    -- index reads (customer, owner, the owner's visits) instead of an OR over all bookings
    WHERE bk.id IN (SELECT x.id FROM public.bookings x WHERE x.customer_id = v_customer_id
                    UNION ALL
                    SELECT x.id FROM public.bookings x WHERE x.marketplace_owner_email = v_owner
                    UNION ALL
                    -- ZNLY-778: rows with no owner in a visit this email owns, unless the visit has a second owner (the cancel's own rule)
                    SELECT x.id FROM public.bookings o JOIN public.bookings x ON x.visit_id = o.visit_id AND x.marketplace_owner_email IS NULL
                    WHERE o.marketplace_owner_email = v_owner
                      AND NOT EXISTS (SELECT 1 FROM public.bookings z WHERE z.visit_id = o.visit_id AND z.marketplace_owner_email <> v_owner))
      AND NOT EXISTS (SELECT 1 FROM public.bookings nx WHERE nx.id = bk.moved_to_id)   -- ZNLY-778: a moved booking is listed once, as its new row
  ) b;

  IF v_customer_id IS NULL THEN
    RETURN jsonb_build_object(
      'found', v_bookings <> '[]'::jsonb,
      'self_service', v_self_service,
      'staff_label', v_staff_label,
      'staff_label_plural', v_staff_label_plural,
      'bookings', v_bookings,
      'membership', NULL,
      'packages', '[]'::jsonb,
      'vouchers', '[]'::jsonb,
      'total_visits', 0,
      'referral_earnings', 0
    );
  END IF;

  -- Total visits: completed bookings only -- "booked" and "visited" aren't the same thing,
  -- and a cross-studio profile tile titled "visits" should count the latter.
  SELECT count(*) INTO v_total_visits
  FROM public.bookings bk
  WHERE bk.customer_id = v_customer_id
    AND bk.status = 'Completed'
    AND bk.branch_id IN (SELECT id FROM public.branches WHERE org_id = v_org_id);

  -- Membership: most recent enrollment, same status computation
  -- list_membership_status_for_org (migration-087) uses, but including balance/dates since
  -- this is the customer reading their OWN record (that function deliberately hides balance
  -- because it's staff-facing).
  SELECT jsonb_build_object(
    'tier_name', t.name,
    'membership_number', m.membership_number,
    'balance', m.balance,
    'total_deposited', m.total_deposited,
    'activation_date', m.activation_date,
    'expiry_date', m.expiry_date,
    'status', CASE
      WHEN m.activation_date IS NULL THEN
        CASE
          WHEN m.balance <= 0 AND m.total_deposited > 0 THEN 'depleted'
          WHEN m.total_deposited >= t.advance_amount THEN 'active'
          ELSE 'pending'
        END
      WHEN m.balance <= 0 THEN 'depleted'
      WHEN m.expiry_date IS NOT NULL AND m.expiry_date < (now() AT TIME ZONE 'Asia/Kathmandu')::date THEN 'lapsed'
      ELSE 'active'
    END
  )
  INTO v_membership
  FROM public.memberships m
  JOIN public.membership_tiers t ON t.id = m.tier_id
  WHERE m.org_id = v_org_id
    AND m.customer_id = v_customer_id
  ORDER BY m.created_at DESC
  LIMIT 1;

  -- Packages: this customer's packages at this org, using the existing package_balances
  -- view for sessions_used/remaining/status.
  SELECT coalesce(jsonb_agg(row_to_json(p) ORDER BY p.issued_date DESC), '[]'::jsonb)
  INTO v_packages
  FROM (
    SELECT
      pk.package_code,
      pt.name AS package_type_name,
      pb.expiry_date,
      pb.sessions_total,
      pb.sessions_used,
      pb.sessions_remaining,
      pb.status,
      pk.issued_date,
      pk.paid_amount
    FROM public.package_balances pb
    JOIN public.packages pk ON pk.id = pb.package_id
    JOIN public.package_types pt ON pt.id = pk.package_type_id
    WHERE pb.org_id = v_org_id
      AND pb.customer_id = v_customer_id
  ) p;

  -- Vouchers: count + remaining balance only (not full redemption history -- a summary
  -- tile, not a ledger). voucher_balances (migration-072) predates vouchers.customer_id
  -- (migration-082) and was never re-created to expose it, so this joins vouchers directly
  -- rather than relying on that view having the column.
  SELECT coalesce(jsonb_agg(row_to_json(v) ORDER BY v.issued_date DESC), '[]'::jsonb)
  INTO v_vouchers
  FROM (
    SELECT
      vo.voucher_code,
      vo.issued_date,
      vo.expiry_date,
      vo.total_amount_issued,
      vo.total_amount_issued - COALESCE(vc.total_claimed, 0) AS remaining_balance
    FROM public.vouchers vo
    LEFT JOIN (
      SELECT voucher_id, SUM(amount_claimed) AS total_claimed
      FROM public.voucher_claims
      GROUP BY voucher_id
    ) vc ON vc.voucher_id = vo.id
    WHERE vo.org_id = v_org_id
      AND vo.customer_id = v_customer_id
  ) v;

  -- Referral earnings: sum of this customer's own referral_credits ledger (migration-067)
  -- at this org -- the reward actually credited, not the pending/not-yet-earned amount.
  SELECT coalesce(SUM(rc.amount), 0) INTO v_referral_earnings
  FROM public.customer_referral_credits rc
  WHERE rc.org_id = v_org_id
    AND rc.customer_id = v_customer_id;

  RETURN jsonb_build_object(
    'found', true,
    'self_service', v_self_service,
    'staff_label', v_staff_label,
    'staff_label_plural', v_staff_label_plural,
    'bookings', v_bookings,
    'membership', v_membership,
    'packages', v_packages,
    'vouchers', v_vouchers,
    'total_visits', v_total_visits,
    'referral_earnings', v_referral_earnings
  );
END;
$$;
REVOKE ALL ON FUNCTION public.marketplace_lookup_customer(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_lookup_customer(text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.public_get_online_booking_settings(p_org_slug text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $$
DECLARE v_multi boolean; v_settings jsonb; v_found boolean := false;
BEGIN
  SELECT true, COALESCE(o.multi_service_bookings, false), COALESCE(o.settings, '{}'::jsonb) INTO v_found, v_multi, v_settings
  FROM public.organizations o WHERE o.slug = p_org_slug AND o.is_active = true AND o.marketplace_booking_enabled = true;
  IF NOT COALESCE(v_found, false) OR NOT v_multi THEN
    RETURN jsonb_build_object('multi_service_bookings', false, 'max_online_services', 1, 'customer_cancel', public._customer_cancel_settings(v_settings));
  END IF;
  RETURN jsonb_build_object('multi_service_bookings', true, 'max_online_services', public._online_max_services(true, v_settings),
                            'customer_cancel', public._customer_cancel_settings(v_settings));
END $$;
REVOKE ALL ON FUNCTION public.public_get_online_booking_settings(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_get_online_booking_settings(text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.update_org_profile_settings(p_key text, p_value jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_org_id   uuid := get_user_org_id();
  v_role     text := get_user_role();
  v_settings jsonb;
BEGIN
  IF v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'update_org_profile_settings: admin only';
  END IF;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'update_org_profile_settings: no organization context';
  END IF;

  IF p_key NOT IN (
    'about', 'amenities', 'included_with_visit', 'optional_extras',
    'cancellation_policy', 'use_provider_profile_layout',
    'calendar_start_time', 'calendar_end_time', 'calendar_interval_minutes',
    'calendar_show_full_day', 'cancellation_reasons',
    'billing_legal_name', 'billing_pan', 'billing_address', 'billing_phone',
    'billing_email', 'billing_tax_mode', 'billing_vat_rate',
    'billing_invoice_prefix', 'billing_footer_text', 'billing_enabled',
    'role_access', 'reports_pin_required', 'max_online_services',
    'customer_cancel_enabled', 'customer_cancel_cutoff_hours'
  ) THEN
    RAISE EXCEPTION 'update_org_profile_settings: unknown setting key %', p_key;
  END IF;

  IF p_key = 'billing_tax_mode' AND p_value::text NOT IN ('"inclusive"', '"addon"', '"none"') THEN
    RAISE EXCEPTION 'update_org_profile_settings: billing_tax_mode must be inclusive, addon, or none';
  END IF;
  IF p_key = 'billing_enabled' AND jsonb_typeof(p_value) <> 'boolean' THEN
    RAISE EXCEPTION 'update_org_profile_settings: billing_enabled must be a boolean';
  END IF;

  -- ZNLY-411: role_access holds DENIALS only, e.g. {"manager":{"reports":false}}. Missing = allowed (today's default).
  IF p_key = 'role_access' THEN
    IF jsonb_typeof(p_value) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_each(p_value) r
                  WHERE r.key NOT IN ('manager', 'admin_viewer')
                     OR jsonb_typeof(r.value) <> 'object'
                     OR EXISTS (SELECT 1 FROM jsonb_each(r.value) a
                                WHERE a.key NOT IN ('staff', 'reports', 'settings', 'payroll') OR a.value <> 'false'::jsonb))
    THEN
      RAISE EXCEPTION 'update_org_profile_settings: role_access only takes away staff, reports, settings or payroll from manager or admin_viewer';
    END IF;
  END IF;
  -- ZNLY-748: services per online booking, a whole number 2..10 (a JSON number: "3" as text is refused).
  IF p_key = 'max_online_services'
     AND NOT COALESCE(CASE WHEN jsonb_typeof(p_value) = 'number'
                           THEN (p_value #>> '{}')::numeric BETWEEN 2 AND 10 AND (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric) END, false) THEN
    RAISE EXCEPTION 'update_org_profile_settings: max_online_services must be a whole number from 2 to 10';
  END IF;
  IF p_key = 'max_online_services' THEN p_value := to_jsonb((p_value #>> '{}')::numeric::int); END IF;   -- stored as an integer: 4.0 -> 4
  -- ZNLY-777: customer self-service cancellation
  IF p_key = 'customer_cancel_enabled' AND jsonb_typeof(p_value) IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'update_org_profile_settings: customer_cancel_enabled must be a boolean';
  END IF;
  IF p_key = 'customer_cancel_cutoff_hours' THEN
    IF NOT COALESCE(CASE WHEN jsonb_typeof(p_value) = 'number'
                         THEN (p_value #>> '{}')::numeric BETWEEN 0 AND 168 AND (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric) END, false) THEN
      RAISE EXCEPTION 'update_org_profile_settings: customer_cancel_cutoff_hours must be a whole number from 0 to 168';
    END IF;
    p_value := to_jsonb((p_value #>> '{}')::numeric::int);
  END IF;
  IF p_key = 'reports_pin_required' THEN
    IF jsonb_typeof(p_value) <> 'boolean' THEN
      RAISE EXCEPTION 'update_org_profile_settings: reports_pin_required must be a boolean';
    END IF;
    IF p_value = 'true'::jsonb AND NOT EXISTS (SELECT 1 FROM public.org_report_pins WHERE org_id = v_org_id) THEN
      RAISE EXCEPTION 'update_org_profile_settings: set a Reports PIN first';
    END IF;
  END IF;

  UPDATE public.organizations
  SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), ARRAY[p_key], p_value, true)
  WHERE id = v_org_id
  RETURNING settings INTO v_settings;

  IF v_settings IS NULL THEN
    RAISE EXCEPTION 'update_org_profile_settings: organization % not found', v_org_id;
  END IF;

  RETURN v_settings;
END;
$function$;

DROP FUNCTION IF EXISTS public.marketplace_reschedule_check(uuid, text, timestamptz);
DROP TABLE IF EXISTS public.marketplace_reschedule_requests;
DROP FUNCTION IF EXISTS public._customer_reschedule_settings(jsonb);
DROP INDEX IF EXISTS public.idx_bookings_moved_to_id;
DELETE FROM public.schema_migrations WHERE version = '524';
NOTIFY pgrst, 'reload schema';
COMMIT;
