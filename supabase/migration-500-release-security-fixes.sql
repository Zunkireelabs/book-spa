-- Migration 500 (ZNLY-658): three fixes before release #583.
--   1. booking_implied_payment_status (497) is SECURITY DEFINER and was callable over /rpc by anon and any login: any booking UUID of any tenant
--      gave paid/partial/unpaid, and trying p_final values gave the exact paid sum (hidden-price logins included). Now it answers only inside a
--      trigger (pg_trigger_depth() > 0) and returns NULL to a direct call; anon loses EXECUTE. Its two callers are triggers: the payment trigger
--      (definer) and enforce_booking_column_guard (invoker, so authenticated keeps EXECUTE; the definer body still sums every payment, so a
--      hidden-price login's legit write sees the true sum). A trigger runs only on a write the caller's RLS allows, with the row's own id.
--   2. restricted_update_waitlist_entry (491): the scope test could be NULL (get_user_branch_ids() holds NULL for a login with no branch) and
--      NOT NULL did not raise, so the definer UPDATE ran on another org's entry. Now ( <scope> ) IS NOT TRUE refuses. Body otherwise = 491.
--   3. get_line_edit_context (495) returns booking.service.name again (the edit sheet's title), read in the services lookup it already makes.
-- Idempotent. Rollback: re-run the function bodies + grants of migrations 497 (booking_implied_payment_status), 491
--   (restricted_update_waitlist_entry) and 495 (get_line_edit_context); DELETE FROM public.schema_migrations WHERE version = '500';
BEGIN;

-- 1 -------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.booking_implied_payment_status(p_booking_id uuid, p_final numeric)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
  SELECT CASE WHEN s.paid >= p_final THEN 'paid' WHEN s.paid > 0 THEN 'partial' ELSE 'unpaid' END
  FROM (SELECT COALESCE(SUM(amount), 0) AS paid FROM public.payments WHERE booking_id = p_booking_id) s
  WHERE pg_trigger_depth() > 0;   -- a direct /rpc call gets NULL: the payments sum is only for the booking triggers
$fn$;
REVOKE ALL ON FUNCTION public.booking_implied_payment_status(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.booking_implied_payment_status(uuid, numeric) TO authenticated;

-- 2 -------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.restricted_update_waitlist_entry(p_id uuid, p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET plan_cache_mode TO force_custom_plan AS $$
DECLARE
  w public.waitlist_entries;
  hide boolean := public.caller_hides_details();
  v_name text; v_phone text; v_notes text;
BEGIN
  SELECT * INTO w FROM public.waitlist_entries WHERE id = p_id;
  IF auth.uid() IS NULL OR w.id IS NULL OR (
       w.branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])
       OR ((SELECT public.get_user_role()) = 'admin'::user_role
           AND EXISTS (SELECT 1 FROM public.branches br WHERE br.id = w.branch_id AND br.org_id = (SELECT public.get_user_org_id())))) IS NOT TRUE THEN   -- NULL (no branch) is a refusal
    RAISE EXCEPTION 'Waitlist entry not found' USING ERRCODE = 'P0002';
  END IF;

  v_name := CASE WHEN NOT p_patch ? 'customer_name' THEN w.customer_name
                 WHEN hide AND p_patch->>'customer_name' = public.mask_person_name(w.customer_name) THEN w.customer_name
                 ELSE nullif(btrim(p_patch->>'customer_name'), '') END;
  IF v_name IS NULL THEN RAISE EXCEPTION 'Customer name is required' USING ERRCODE = '22023'; END IF;
  v_phone := CASE WHEN NOT p_patch ? 'customer_phone' THEN w.customer_phone
                  -- an untouched field sends back the masked string it was shown (phoneToSave returns the original); typed digits are a real number
                  WHEN hide AND p_patch->>'customer_phone' LIKE '%•%' THEN w.customer_phone
                  ELSE nullif(p_patch->>'customer_phone', '') END;
  v_notes := CASE WHEN NOT p_patch ? 'notes' OR (hide AND coalesce(btrim(p_patch->>'notes'), '') = '') THEN w.notes
                  WHEN hide THEN concat_ws(E'\n', nullif(w.notes, ''), btrim(p_patch->>'notes'))
                  ELSE nullif(p_patch->>'notes', '') END;

  UPDATE public.waitlist_entries SET
    customer_name = v_name, customer_phone = v_phone, notes = v_notes,
    customer_id = CASE WHEN p_patch ? 'customer_id' THEN (p_patch->>'customer_id')::uuid ELSE customer_id END,
    service_id = CASE WHEN p_patch ? 'service_id' THEN (p_patch->>'service_id')::uuid ELSE service_id END,
    preferred_date = CASE WHEN p_patch ? 'preferred_date' THEN (p_patch->>'preferred_date')::date ELSE preferred_date END,
    preferred_time = CASE WHEN p_patch ? 'preferred_time' THEN (p_patch->>'preferred_time')::time ELSE preferred_time END,
    preferred_therapist_id = CASE WHEN p_patch ? 'preferred_therapist_id' THEN (p_patch->>'preferred_therapist_id')::uuid ELSE preferred_therapist_id END,
    booking_id = CASE WHEN p_patch ? 'booking_id' THEN (p_patch->>'booking_id')::uuid ELSE booking_id END,
    status = coalesce(p_patch->>'status', status),
    removed_at = CASE WHEN p_patch->>'status' = 'removed' THEN now() ELSE removed_at END,
    removed_by = CASE WHEN p_patch->>'status' = 'removed' THEN auth.uid() ELSE removed_by END
  WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'status', coalesce(p_patch->>'status', w.status));
END $$;
REVOKE ALL ON FUNCTION public.restricted_update_waitlist_entry(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restricted_update_waitlist_entry(uuid, jsonb) TO authenticated;

-- 3 -------------------------------------------------------------------------------------------------------------------------------------------
-- Body = migration 495, except the services lookup also reads the name and adds booking.service = { name }.
CREATE OR REPLACE FUNCTION public.get_line_edit_context(p_booking_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $fn$
DECLARE
  v_r boolean := (SELECT public._screen_restricted());
  v_hide boolean := (SELECT public.caller_hides_prices());
  v_bk text := CASE WHEN v_r THEN 'bookings_safe' ELSE 'bookings' END;
  v_pay text := CASE WHEN v_r THEN 'payments_safe' ELSE 'payments' END;
  v_booking jsonb; v_last jsonb; v_combo jsonb; v_tiered boolean; v_users jsonb; v_service text;
BEGIN
  EXECUTE format($q$SELECT jsonb_build_object(
      'id', r.id, 'service_id', r.service_id, 'branch_id', r.branch_id, 'therapist_id', r.therapist_id, 'date', r.date,
      'start_time', r.start_time, 'end_time', r.end_time, 'status', r.status,
      'base_amount', r.base_amount, 'discount_amount', r.discount_amount, 'discount_reason', r.discount_reason, 'member_discount', r.member_discount,
      'therapist', (SELECT jsonb_build_object('id', t.id, 'name', t.name) FROM public.therapists t WHERE t.id = r.therapist_id),
      'booking_therapists', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', bt.therapist_id) ORDER BY bt.start_time, bt.therapist_id)
                                       FROM public.booking_therapists bt WHERE bt.booking_id = r.id), '[]'::jsonb),
      'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'amount', a.amount)) FROM public.%2$I a WHERE a.booking_id = r.id), '[]'::jsonb))
    FROM public.%1$I r WHERE r.id = $1$q$, v_bk, v_pay) INTO v_booking USING p_booking_id;
  IF v_booking IS NULL THEN RETURN jsonb_build_object('found', false); END IF;

  IF NOT v_hide THEN
    SELECT jsonb_build_object('booked_price', e.booked_price, 'new_base', e.new_base, 'edited_at', e.edited_at) INTO v_last
      FROM public.booking_line_edits e WHERE e.booking_id = p_booking_id ORDER BY e.edited_at DESC LIMIT 1;
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'display_order', c.display_order,
           'base_share_amount', CASE WHEN v_hide THEN NULL ELSE c.base_share_amount END,
           'service', (SELECT jsonb_build_object('name', s.name) FROM public.services s WHERE s.id = c.service_id),
           'therapist', (SELECT jsonb_build_object('name', t.name) FROM public.therapists t WHERE t.id = c.therapist_id)) ORDER BY c.display_order), '[]'::jsonb)
    INTO v_combo FROM public.booking_combo_items c WHERE c.booking_id = p_booking_id;

  SELECT s.price_type = 'tiered', s.name INTO v_tiered, v_service FROM public.services s WHERE s.id = (v_booking ->> 'service_id')::uuid;
  IF v_service IS NOT NULL THEN v_booking := v_booking || jsonb_build_object('service', jsonb_build_object('name', v_service)); END IF;

  SELECT coalesce(jsonb_object_agg(t.id::text, t.user_id), '{}'::jsonb) INTO v_users FROM public.therapists t
    WHERE t.id = (v_booking ->> 'therapist_id')::uuid
       OR t.id IN (SELECT (x ->> 'therapist_id')::uuid FROM jsonb_array_elements(v_booking -> 'booking_therapists') x);

  RETURN jsonb_build_object('found', true, 'booking', v_booking, 'lastEdit', v_last, 'comboItems', v_combo, 'tiered', coalesce(v_tiered, false), 'userIdOf', v_users);
END;
$fn$;
REVOKE ALL ON FUNCTION public.get_line_edit_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_line_edit_context(uuid) TO authenticated;

INSERT INTO public.schema_migrations (version, name) VALUES ('500', 'release-security-fixes') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
