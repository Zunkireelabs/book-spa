-- Migration 531 (was 491 on the BoardUI branch, renumbered in ZNLY-566): org booking-settings toggle — use_confirmation_step
-- (additive, REVERSIBLE)
--
-- ON (default, also when the key is unset): bookings go Pending -> Confirmed as today.
-- OFF: the panel drops the "waiting for confirmation" strip; the footer says "Confirm" on a
-- Pending booking and turns into "Checkout" once confirmed. Booking statuses are unchanged, so
-- nothing in the database depends on the setting; this only allow-lists the key in the same
-- update_org_booking_settings(p_key, p_value) RPC as migration 309 (frontend reads `!== false`).
--
-- Reversible: re-run migration-309's body (drops the key back out of the allow-list).
-- Number 531: claimed in ZNLY-566 after stage reached 528 (the number was 491 when written, 2026-12-10).

BEGIN;

CREATE OR REPLACE FUNCTION public.update_org_booking_settings(p_key text, p_value boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET plan_cache_mode TO 'force_custom_plan'
AS $$
DECLARE
  v_org_id   uuid := get_user_org_id();
  v_role     text := get_user_role();
  v_settings jsonb;
BEGIN
  IF v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'update_org_booking_settings: admin only';
  END IF;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'update_org_booking_settings: no organization context';
  END IF;

  IF p_key NOT IN ('show_staff_selection', 'enable_staff_ratings', 'enable_group_booking', 'use_confirmation_step') THEN
    RAISE EXCEPTION 'update_org_booking_settings: unknown setting key %', p_key;
  END IF;

  UPDATE public.organizations
  SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), ARRAY[p_key], to_jsonb(p_value), true)
  WHERE id = v_org_id
  RETURNING settings INTO v_settings;

  IF v_settings IS NULL THEN
    RAISE EXCEPTION 'update_org_booking_settings: organization % not found', v_org_id;
  END IF;

  RETURN v_settings;
END;
$$;

REVOKE ALL ON FUNCTION public.update_org_booking_settings(text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_org_booking_settings(text, boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.update_org_booking_settings(text, boolean) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('531', 'org-use-confirmation-step')
ON CONFLICT (version) DO NOTHING;

COMMIT;
