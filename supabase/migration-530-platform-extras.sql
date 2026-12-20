-- Platform admin: subscription state, coupons, add-ons and automation switches. Needs migration 529.
-- RLS on with no policies: reachable only through the platform-admin RPCs below.

ALTER TABLE public.platform_billing
  ADD COLUMN IF NOT EXISTS sub_state  text CHECK (sub_state IN ('Trial', 'Active', 'Pending', 'Past due', 'Paused', 'Cancelled', 'Expired', 'Scheduled')),
  ADD COLUMN IF NOT EXISTS started_on date,
  ADD COLUMN IF NOT EXISTS renews_on  date;
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS automation jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS public.platform_extras_list (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       text NOT NULL CHECK (kind IN ('coupon', 'addon')),
  name       text NOT NULL CHECK (length(trim(name)) > 0),
  detail     text NOT NULL CHECK (length(trim(detail)) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, name)
);
ALTER TABLE public.platform_extras_list ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.platform_extras()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM platform_assert_admin();
  RETURN jsonb_build_object(
    'automation', (SELECT automation FROM platform_settings),
    'coupons', (SELECT COALESCE(jsonb_agg(jsonb_build_array(name, detail) ORDER BY created_at DESC), '[]'::jsonb) FROM platform_extras_list WHERE kind = 'coupon'),
    'addons',  (SELECT COALESCE(jsonb_agg(jsonb_build_array(name, detail) ORDER BY created_at DESC), '[]'::jsonb) FROM platform_extras_list WHERE kind = 'addon'),
    'orgs', (SELECT COALESCE(jsonb_object_agg(o.id, jsonb_build_object('type', initcap(o.industry_type), 'state', b.sub_state, 'start', b.started_on, 'renews', b.renews_on)), '{}'::jsonb)
             FROM organizations o LEFT JOIN platform_billing b ON b.org_id = o.id));
END $$;

-- p_patch may hold any of: state, start, renews. A missing key is left as it is. A label only: it blocks nobody.
CREATE OR REPLACE FUNCTION public.platform_set_subscription(p_org uuid, p_patch jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM platform_assert_admin();
  INSERT INTO platform_billing (org_id, commission_vat) SELECT p_org, commission_vat FROM platform_settings ON CONFLICT (org_id) DO NOTHING;
  UPDATE platform_billing SET
    sub_state  = COALESCE(p_patch->>'state', sub_state),
    started_on = COALESCE((p_patch->>'start')::date, started_on),
    renews_on  = COALESCE((p_patch->>'renews')::date, renews_on)
  WHERE org_id = p_org;
END $$;

CREATE OR REPLACE FUNCTION public.platform_add_extra(p_kind text, p_name text, p_detail text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM platform_assert_admin();
  INSERT INTO platform_extras_list (kind, name, detail) VALUES (p_kind, trim(p_name), trim(p_detail));
END $$;

CREATE OR REPLACE FUNCTION public.platform_save_automation(p_automation jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM platform_assert_admin();
  UPDATE platform_settings SET automation = p_automation WHERE id;
END $$;

REVOKE ALL ON FUNCTION public.platform_extras(), public.platform_set_subscription(uuid, jsonb), public.platform_add_extra(text, text, text), public.platform_save_automation(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_extras(), public.platform_set_subscription(uuid, jsonb), public.platform_add_extra(text, text, text), public.platform_save_automation(jsonb) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('530', 'platform-extras') ON CONFLICT (version) DO NOTHING;
