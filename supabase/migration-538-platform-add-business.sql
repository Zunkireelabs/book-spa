-- Migration 538: platform admin "Add business" and "Add lead". Needs 529, 530, 537.
-- platform_create_business() is for the service role only: the platform-create-business edge function checks that the
-- caller is a platform admin, makes the auth login, then calls it. One function = one transaction, never half a business.
-- Number 538 is not yet claimed in Plane: claim it and check open PRs before merging. Idempotent.
-- Applied: local only / stage <pending> / prod <pending>.
-- Reversible: DROP FUNCTION platform_create_business(jsonb, uuid), platform_lead_create(jsonb); restore the 537 form CHECK.

BEGIN;

ALTER TABLE public.platform_leads DROP CONSTRAINT IF EXISTS platform_leads_form_check;
ALTER TABLE public.platform_leads ADD CONSTRAINT platform_leads_form_check CHECK (form IN ('trial', 'demo', 'manual'));

CREATE OR REPLACE FUNCTION public.platform_lead_create(p jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM platform_assert_admin();
  INSERT INTO platform_leads (form, business_name, full_name, phone, email, answers)
  VALUES ('manual', btrim(p->>'business'), btrim(p->>'name'), NULLIF(btrim(p->>'phone'), ''), NULLIF(lower(btrim(p->>'email')), ''),
          jsonb_build_object('channel', left(COALESCE(p->>'channel', ''), 40), 'referral_source', left(COALESCE(p->>'heard', ''), 60)))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- p: {name, industry, branches: [..], plan, yearly, price, trial, start, rate, ownerName, email}
CREATE OR REPLACE FUNCTION public.platform_create_business(p jsonb, p_user uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name  text := btrim(COALESCE(p->>'name', ''));
  v_email text := lower(btrim(COALESCE(p->>'email', '')));
  v_plan  text := NULLIF(p->>'plan', 'No plan');
  v_start date := (p->>'start')::date;
  v_year  boolean := COALESCE((p->>'yearly')::boolean, false);
  v_trial boolean := v_plan IS NOT NULL AND COALESCE((p->>'trial')::boolean, false);
  v_rate  numeric := COALESCE((p->>'rate')::numeric, 0);
  v_price numeric;
  v_ind   record;
  v_base  text;
  v_slug  text;
  v_code  text;
  v_org   uuid;
  v_first uuid;
  v_id    uuid;
  v_row   text;
  v_i     int := 0;
BEGIN
  IF v_name = '' OR v_email = '' OR v_start IS NULL OR btrim(COALESCE(p->>'ownerName', '')) = '' THEN RAISE EXCEPTION 'Missing business, owner, email or start date'; END IF;
  IF jsonb_array_length(COALESCE(p->'branches', '[]'::jsonb)) NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'A business needs 1 to 20 branches'; END IF;
  IF v_rate < 0 OR v_rate > 100 THEN RAISE EXCEPTION 'Commission must be between 0 and 100'; END IF;
  SELECT * INTO v_ind FROM industries WHERE id = p->>'industry';
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown business type'; END IF;
  -- The list price comes from the database; only a custom deal takes the typed price.
  IF v_plan = 'Enterprise' THEN v_price := (p->>'price')::numeric; IF COALESCE(v_price, 0) <= 0 THEN RAISE EXCEPTION 'Set the custom price'; END IF;
  ELSIF v_plan IS NOT NULL THEN SELECT price INTO STRICT v_price FROM platform_plan_prices WHERE plan = v_plan; END IF;

  v_base := COALESCE(NULLIF(btrim(regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'), '-'), ''), 'business');
  v_slug := v_base;
  WHILE EXISTS (SELECT 1 FROM organizations WHERE slug = v_slug) LOOP v_i := v_i + 1; v_slug := v_base || '-' || (v_i + 1); END LOOP;
  v_base := upper(left(replace(v_base, '-', ''), 4)); v_code := v_base; v_i := 1;
  WHILE EXISTS (SELECT 1 FROM organizations WHERE code = v_code) LOOP v_i := v_i + 1; v_code := v_base || v_i; END LOOP;

  -- Same safe switches as scripts/onboard-tenant.sql.
  INSERT INTO organizations (name, code, slug, owner_email, timezone, currency, industry_type, settings,
                             enforce_staff_availability, marketplace_booking_enabled, marketplace_lookup_enabled, marketplace_contact_sync_enabled)
  VALUES (v_name, v_code, v_slug, v_email, 'Asia/Kathmandu', 'NPR', v_ind.id, '{}'::jsonb, true, false, false, false)
  RETURNING id INTO v_org;

  FOR v_row IN SELECT btrim(value) FROM jsonb_array_elements_text(p->'branches') LOOP
    IF v_row = '' THEN RAISE EXCEPTION 'Every branch needs a name'; END IF;
    INSERT INTO branches (name, org_id, is_active, timezone, advance_booking_days) VALUES (v_row, v_org, true, 'Asia/Kathmandu', 90) RETURNING id INTO v_id;
    v_first := COALESCE(v_first, v_id);
  END LOOP;

  v_i := 0;
  FOR v_row IN SELECT jsonb_array_elements_text(v_ind.default_categories) LOOP
    v_i := v_i + 1;
    INSERT INTO service_categories (name, org_id, display_order, is_active) VALUES (v_row, v_org, v_i, true) ON CONFLICT (org_id, name) DO NOTHING;
  END LOOP;
  v_i := 0;
  FOR v_row IN SELECT jsonb_array_elements_text(COALESCE(v_ind.default_product_categories, '[]'::jsonb)) LOOP
    v_i := v_i + 1;
    INSERT INTO product_categories (org_id, name, display_order, is_active) VALUES (v_org, v_row, v_i, true) ON CONFLICT (org_id, name) DO NOTHING;
  END LOOP;

  INSERT INTO users (id, email, full_name, role, org_id, branch_id, is_active)
  VALUES (p_user, v_email, btrim(p->>'ownerName'), 'admin', v_org, v_first, true);

  INSERT INTO platform_billing (org_id, plan, yearly, price, commission_vat, sub_state, started_on, renews_on)
  SELECT v_org, v_plan, v_year, v_price, commission_vat,
         CASE WHEN v_plan IS NULL THEN NULL WHEN v_trial THEN 'Trial' ELSE 'Active' END, v_start,
         CASE WHEN v_plan IS NULL THEN NULL ELSE (v_start + CASE WHEN v_trial THEN 14 ELSE 0 END + CASE WHEN v_year THEN interval '1 year' ELSE interval '1 month' END)::date END
  FROM platform_settings;

  IF v_rate > 0 THEN
    INSERT INTO platform_rates (org_id, name, applies_to, value, from_month)
    VALUES (v_org, 'All sales', 'All sales', v_rate, date_trunc('month', GREATEST(v_start, (now() AT TIME ZONE 'Asia/Kathmandu')::date))::date);
  END IF;
  RETURN jsonb_build_object('id', v_org, 'slug', v_slug);
END $$;

REVOKE ALL ON FUNCTION public.platform_lead_create(jsonb), public.platform_create_business(jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_lead_create(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_create_business(jsonb, uuid) TO service_role;

INSERT INTO public.schema_migrations (version, name)
VALUES ('538', 'platform-add-business') ON CONFLICT (version) DO NOTHING;
NOTIFY pgrst, 'reload schema';

COMMIT;
