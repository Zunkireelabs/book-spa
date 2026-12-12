-- Migration 495 (ZNLY-637): everything the checkout "Edit line" sheet needs about ONE booking, in ONE call.
-- Before: 3 parallel reads, then services.price_type, then therapists.user_id = 3 round trips in a row before the sheet could draw (5-7 s on prod latency).
-- After: get_line_edit_context(p_booking_id) returns { found, booking, lastEdit, comboItems, tiered, userIdOf }, the same shape fetchLineEditContext returned.
-- Security: SECURITY INVOKER, so RLS answers who may see the booking (another org's / an "own bookings only" login's booking comes back found:false).
--   A restricted login reads the same safe views the booking panel uses (bookings_safe / payments_safe), so masked names and hidden prices stay masked.
--   A login whose prices are hidden gets no edit-history price and no combo share amount (migration 494's rule: hidden prices stay hidden).
--   search_path is pinned to public (the RLS helpers run under it use unqualified names: an empty path breaks them, as in get_booking_panel); every name here is qualified. Granted to authenticated only.
-- Read-only (STABLE). Idempotent. Rollback: DROP FUNCTION public.get_line_edit_context(uuid);
BEGIN;

CREATE OR REPLACE FUNCTION public.get_line_edit_context(p_booking_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $fn$
DECLARE
  v_r boolean := (SELECT public._screen_restricted());
  v_hide boolean := (SELECT public.caller_hides_prices());
  v_bk text := CASE WHEN v_r THEN 'bookings_safe' ELSE 'bookings' END;
  v_pay text := CASE WHEN v_r THEN 'payments_safe' ELSE 'payments' END;
  v_booking jsonb; v_last jsonb; v_combo jsonb; v_tiered boolean; v_users jsonb;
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

  SELECT s.price_type = 'tiered' INTO v_tiered FROM public.services s WHERE s.id = (v_booking ->> 'service_id')::uuid;

  SELECT coalesce(jsonb_object_agg(t.id::text, t.user_id), '{}'::jsonb) INTO v_users FROM public.therapists t
    WHERE t.id = (v_booking ->> 'therapist_id')::uuid
       OR t.id IN (SELECT (x ->> 'therapist_id')::uuid FROM jsonb_array_elements(v_booking -> 'booking_therapists') x);

  RETURN jsonb_build_object('found', true, 'booking', v_booking, 'lastEdit', v_last, 'comboItems', v_combo, 'tiered', coalesce(v_tiered, false), 'userIdOf', v_users);
END;
$fn$;
REVOKE ALL ON FUNCTION public.get_line_edit_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_line_edit_context(uuid) TO authenticated;

INSERT INTO public.schema_migrations (version, name) VALUES ('495', 'line-edit-context') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
