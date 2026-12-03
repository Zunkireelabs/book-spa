-- migration-442-reports-pin-roles-access.sql  (ZNLY-411)
-- WHY: owners can take access to Staff / Reports / Settings / Payroll away from a role, and ask for a 4-digit PIN before Reports opens.
-- WHAT:
--   1. update_org_profile_settings: body copied from 401 (the latest), plus keys role_access (denials only, validated) and
--      reports_pin_required (boolean; true only when a PIN exists).
--   2. org_report_pins(org_id pk, pin_hash, updated_at, updated_by): RLS on, no browser access. report_pin_attempts: lockout per person
--      (separate from pin_attempts so a wrong Reports PIN never locks someone's login PIN).
--   3. set_reports_pin (admin, 4 digits), check_reports_pin (5 wrong in 15 min -> locked 15 min, per user), reports_pin_status.
-- ROLLBACK: DROP FUNCTION set_reports_pin(text), check_reports_pin(text), reports_pin_status(); DROP TABLE report_pin_attempts, org_report_pins;
--           re-apply 401's update_org_profile_settings.

BEGIN;

SET LOCAL search_path = public, extensions;

CREATE TABLE IF NOT EXISTS public.org_report_pins (
  org_id     uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  pin_hash   text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL
);
ALTER TABLE public.org_report_pins ENABLE ROW LEVEL SECURITY;   -- no policies: only the SECURITY DEFINER functions below touch it
REVOKE ALL ON public.org_report_pins FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.org_report_pins TO service_role;

CREATE TABLE IF NOT EXISTS public.report_pin_attempts (
  user_id        uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  failed_count   integer NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  last_failed_at timestamptz
);
ALTER TABLE public.report_pin_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.report_pin_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.report_pin_attempts TO service_role;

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
    'role_access', 'reports_pin_required'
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


-- Who may open Reports: admin always; manager / admin_viewer unless the org took it away; staff never (as today).
CREATE OR REPLACE FUNCTION public._can_open_reports(p_org uuid, p_role text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_role = 'admin' THEN true
    WHEN p_role IN ('manager', 'admin_viewer') THEN
      COALESCE((SELECT o.settings #> ARRAY['role_access', p_role, 'reports'] FROM public.organizations o WHERE o.id = p_org), 'true'::jsonb) <> 'false'::jsonb
    ELSE false END;
$$;
REVOKE ALL ON FUNCTION public._can_open_reports(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._can_open_reports(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.set_reports_pin(p_pin text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_org uuid := get_user_org_id(); v_first boolean;
BEGIN
  IF get_user_role() IS DISTINCT FROM 'admin' OR v_org IS NULL THEN RAISE EXCEPTION 'set_reports_pin: admin only'; END IF;
  IF p_pin IS NULL OR p_pin !~ '^\d{4}$' THEN RAISE EXCEPTION 'PIN must be exactly 4 digits'; END IF;
  INSERT INTO public.org_report_pins (org_id, pin_hash, updated_by) VALUES (v_org, crypt(p_pin, gen_salt('bf')), auth.uid())
  ON CONFLICT (org_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, updated_at = now(), updated_by = EXCLUDED.updated_by
  RETURNING (xmax = 0) INTO v_first;   -- true only when this INSERT created the row (the FIRST PIN)
  -- The first PIN also turns "Ask for a PIN" on; changing a PIN never touches the switch (the admin can still turn it off on its own).
  IF v_first THEN
    UPDATE public.organizations SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{reports_pin_required}', 'true'::jsonb, true) WHERE id = v_org;
  END IF;
  DELETE FROM public.report_pin_attempts WHERE user_id IN (SELECT id FROM public.users WHERE org_id = v_org);   -- a new PIN starts clean
END $$;
REVOKE ALL ON FUNCTION public.set_reports_pin(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_reports_pin(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reports_pin_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_org uuid := get_user_org_id();
BEGIN
  IF v_org IS NULL THEN RETURN jsonb_build_object('required', false, 'has_pin', false); END IF;
  RETURN jsonb_build_object(
    'has_pin', EXISTS (SELECT 1 FROM public.org_report_pins WHERE org_id = v_org),
    'required', COALESCE((SELECT o.settings -> 'reports_pin_required' FROM public.organizations o WHERE o.id = v_org) = 'true'::jsonb, false));
END $$;
REVOKE ALL ON FUNCTION public.reports_pin_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reports_pin_status() TO authenticated;

CREATE OR REPLACE FUNCTION public.check_reports_pin(p_pin text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_me uuid := auth.uid(); v_org uuid := get_user_org_id(); v_role text := get_user_role();
  v_hash text; v_until timestamptz; v_count integer; v_mins integer;
BEGIN
  IF v_me IS NULL OR v_org IS NULL OR NOT public._can_open_reports(v_org, v_role) THEN RAISE EXCEPTION 'check_reports_pin: not allowed'; END IF;
  SELECT pin_hash INTO v_hash FROM public.org_report_pins WHERE org_id = v_org;
  -- Nothing to check when the PIN is off (or none is set): the switch is the owner's decision.
  IF v_hash IS NULL OR COALESCE((SELECT o.settings -> 'reports_pin_required' FROM public.organizations o WHERE o.id = v_org) = 'true'::jsonb, false) = false THEN RETURN jsonb_build_object('ok', true, 'tries_left', 5, 'locked_minutes', 0); END IF;

  SELECT locked_until INTO v_until FROM public.report_pin_attempts WHERE user_id = v_me FOR UPDATE;
  IF v_until IS NOT NULL AND v_until > now() THEN
    v_mins := greatest(1, ceil(extract(epoch FROM (v_until - now())) / 60))::int;
    RETURN jsonb_build_object('ok', false, 'tries_left', 0, 'locked_minutes', v_mins);
  END IF;

  IF p_pin IS NOT NULL AND crypt(p_pin, v_hash) = v_hash THEN
    DELETE FROM public.report_pin_attempts WHERE user_id = v_me;
    RETURN jsonb_build_object('ok', true, 'tries_left', 5, 'locked_minutes', 0);
  END IF;

  -- Wrong: 5 within 15 minutes of each other lock for 15 minutes; older failures are forgotten.
  INSERT INTO public.report_pin_attempts AS a (user_id, failed_count, last_failed_at) VALUES (v_me, 1, now())
  ON CONFLICT (user_id) DO UPDATE SET
    failed_count = CASE WHEN a.last_failed_at IS NULL OR a.last_failed_at < now() - interval '15 minutes' OR a.locked_until IS NOT NULL THEN 1 ELSE a.failed_count + 1 END,
    locked_until = NULL, last_failed_at = now()
  RETURNING failed_count INTO v_count;
  IF v_count >= 5 THEN
    UPDATE public.report_pin_attempts SET locked_until = now() + interval '15 minutes' WHERE user_id = v_me;
    RETURN jsonb_build_object('ok', false, 'tries_left', 0, 'locked_minutes', 15);
  END IF;
  RETURN jsonb_build_object('ok', false, 'tries_left', 5 - v_count, 'locked_minutes', 0);
END $$;
REVOKE ALL ON FUNCTION public.check_reports_pin(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_reports_pin(text) TO authenticated;

REVOKE ALL ON FUNCTION public.update_org_profile_settings(text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_org_profile_settings(text, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.update_org_profile_settings(text, jsonb) TO authenticated;

INSERT INTO public.schema_migrations (version, name) VALUES ('442', 'reports-pin-roles-access')
ON CONFLICT (version) DO NOTHING;

COMMIT;
