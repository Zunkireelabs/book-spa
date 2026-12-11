-- migration-491-waitlist-restricted.sql  (ZNLY-512)
--
-- waitlist_entries (327/399) had no restricted-login guard: a staff login with can_view_customer_details = false read every
-- customer name, phone and note of its branch's waitlist straight from the API (the app only masked them on screen).
-- Same pattern as ZNLY-235 / migration 393, no new rules:
--  * a hidden-details login gets nothing from the base table (RESTRICTIVE SELECT on caller_hides_details(), as notifications);
--  * it reads waitlist_entries_safe (src/lib/restrictedReads.js SAFE_VIEWS): same rows as the base SELECT policies of 399,
--    name/phone masked with mask_person_name / mask_phone_digits, notes hidden (as customers_safe and the app's redactRows);
--  * its writes go through restricted_update_waitlist_entry (UPDATE ... WHERE needs SELECT visibility, as 393's booking RPCs).
--    The RPC never writes back a value the caller could not see: a masked name/phone sent back unchanged keeps the real one (phone: any value holding the mask dot •),
--    and new notes are appended to the hidden ones instead of replacing them. Adding an entry stays a plain INSERT (no RETURNING).
--  * Normal roles (manager, admin, admin_viewer, staff who see details) are unchanged: the new policy is true for them.
--
-- Rollback:
--   DROP POLICY IF EXISTS "Hidden details read waitlist via waitlist_entries_safe" ON public.waitlist_entries;
--   DROP VIEW IF EXISTS public.waitlist_entries_safe;
--   DROP FUNCTION IF EXISTS public.restricted_update_waitlist_entry(uuid, jsonb);
--   DELETE FROM public.schema_migrations WHERE version = '491';
--   (and remove waitlist_entries from SAFE_VIEWS in src/lib/restrictedReads.js first, or restricted logins see an empty waitlist)

BEGIN;

DROP POLICY IF EXISTS "Hidden details read waitlist via waitlist_entries_safe" ON public.waitlist_entries;
CREATE POLICY "Hidden details read waitlist via waitlist_entries_safe" ON public.waitlist_entries AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT public.caller_hides_details()));

-- Definer view: the WHERE is the two permissive SELECT policies of 399, so it never shows a row RLS would hide.
DROP VIEW IF EXISTS public.waitlist_entries_safe;
CREATE VIEW public.waitlist_entries_safe AS
SELECT w.id, w.org_id, w.branch_id, w.customer_id,
  CASE WHEN (SELECT public.caller_hides_details()) THEN public.mask_person_name(w.customer_name) ELSE w.customer_name END AS customer_name,
  CASE WHEN (SELECT public.caller_hides_details()) THEN public.mask_phone_digits(w.customer_phone) ELSE w.customer_phone END AS customer_phone,
  w.service_id, w.preferred_date, w.preferred_time, w.preferred_therapist_id,
  CASE WHEN (SELECT public.caller_hides_details()) THEN NULL ELSE w.notes END AS notes,
  w.status, w.booking_id, w.created_at, w.created_by, w.updated_at, w.removed_at, w.removed_by
FROM public.waitlist_entries w   -- (SELECT caller_hides_details()) is an initplan: once per query, not once per row
WHERE w.branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])
   OR ((SELECT public.get_user_role()) IN ('admin'::user_role, 'admin_viewer'::user_role)
       AND EXISTS (SELECT 1 FROM public.branches br WHERE br.id = w.branch_id AND br.org_id = (SELECT public.get_user_org_id())));

-- authenticated gets INSERT/UPDATE/DELETE on a new public relation by default, and a definer view is auto-updatable AS ITS OWNER (RLS bypassed):
-- without this revoke a hidden-details login could DELETE the whole branch waitlist (the base table has no DELETE policy) or flip status/booking_id.
REVOKE ALL ON public.waitlist_entries_safe FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.waitlist_entries_safe TO authenticated;

-- Edit / book-in / remove for a login reading through the view. p_patch keys are column names; a missing key leaves the column.
-- Same row rule as the "Staff can update branch waitlist" policy (399).
CREATE OR REPLACE FUNCTION public.restricted_update_waitlist_entry(p_id uuid, p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET plan_cache_mode TO force_custom_plan AS $$
DECLARE
  w public.waitlist_entries;
  hide boolean := public.caller_hides_details();
  v_name text; v_phone text; v_notes text;
BEGIN
  SELECT * INTO w FROM public.waitlist_entries WHERE id = p_id;
  IF auth.uid() IS NULL OR w.id IS NULL OR NOT (
       w.branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])
       OR ((SELECT public.get_user_role()) = 'admin'::user_role
           AND EXISTS (SELECT 1 FROM public.branches br WHERE br.id = w.branch_id AND br.org_id = (SELECT public.get_user_org_id())))) THEN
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

INSERT INTO public.schema_migrations (version, name) VALUES ('491', 'waitlist-restricted')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
