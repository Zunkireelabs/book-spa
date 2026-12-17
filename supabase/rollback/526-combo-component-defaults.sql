-- Rollback of migration 526 (ZNLY-791): restore the three combo_package_components columns (original defaults and CHECK), the old function bodies, and the archived values; then drop the archive.
-- Rows that were all-default come back with the defaults; rows that were archived get their old values back (matched by combo + service). A component added AFTER 526 gets the defaults.
BEGIN;

ALTER TABLE public.combo_package_components ADD COLUMN IF NOT EXISTS default_timing text NOT NULL DEFAULT 'sequential';
ALTER TABLE public.combo_package_components ADD COLUMN IF NOT EXISTS default_same_staff boolean NOT NULL DEFAULT true;
ALTER TABLE public.combo_package_components ADD COLUMN IF NOT EXISTS default_same_room boolean NOT NULL DEFAULT true;
ALTER TABLE public.combo_package_components DROP CONSTRAINT IF EXISTS combo_package_components_default_timing_check;
ALTER TABLE public.combo_package_components ADD CONSTRAINT combo_package_components_default_timing_check CHECK (default_timing = ANY (ARRAY['sequential'::text, 'concurrent'::text]));

-- values back FIRST, the archive is dropped only after
UPDATE public.combo_package_components c
   SET default_timing = a.default_timing, default_same_staff = a.default_same_staff, default_same_room = a.default_same_room
  FROM public.combo_component_defaults_archive a
 WHERE a.combo_service_id = c.combo_service_id AND a.service_id = c.service_id;

CREATE OR REPLACE FUNCTION public.set_service_combo_components(p_combo_service_id uuid, p_components jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_org_id uuid := get_user_org_id();
  v_role   text := get_user_role();
  v_count  integer;
BEGIN
  IF v_role != 'admin' THEN
    RAISE EXCEPTION 'set_service_combo_components: admin only';
  END IF;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'set_service_combo_components: no organization context';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.services s WHERE s.id = p_combo_service_id AND s.org_id = v_org_id
  ) THEN
    RAISE EXCEPTION 'set_service_combo_components: combo service % not found in your organization', p_combo_service_id;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(COALESCE(p_components, '[]'::jsonb)) AS elem
    WHERE NOT EXISTS (
      SELECT 1 FROM public.services s
      WHERE s.id = (elem->>'service_id')::uuid AND s.org_id = v_org_id
    )
  ) THEN
    RAISE EXCEPTION 'set_service_combo_components: one or more component service ids do not belong to your organization';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(p_components, '[]'::jsonb)) AS elem
    WHERE (elem->>'service_id')::uuid = p_combo_service_id
  ) THEN
    RAISE EXCEPTION 'set_service_combo_components: a combo cannot include itself as a component';
  END IF;

  DELETE FROM public.combo_package_components WHERE combo_service_id = p_combo_service_id;

  INSERT INTO public.combo_package_components (combo_service_id, service_id, display_order, default_timing, default_same_staff, default_same_room)
  SELECT
    p_combo_service_id,
    (elem->>'service_id')::uuid,
    COALESCE((elem->>'display_order')::integer, 0),
    COALESCE(elem->>'default_timing', 'sequential'),
    COALESCE((elem->>'default_same_staff')::boolean, true),
    COALESCE((elem->>'default_same_room')::boolean, true)
  FROM jsonb_array_elements(COALESCE(p_components, '[]'::jsonb)) AS elem;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public._public_get_bookable_therapists_impl(p_org_slug text, p_branch_id uuid, p_service_ids uuid[] DEFAULT NULL::uuid[], p_for_group_booking boolean DEFAULT false)
 RETURNS TABLE(id uuid, name text, "position" text, photo_url text, rating numeric, experience_years integer, bio text, display_order integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    t.id,
    CASE WHEN show_sel THEN t.name             ELSE NULL END AS name,
    CASE WHEN show_sel THEN t.position         ELSE NULL END AS "position",
    CASE WHEN show_sel THEN t.photo_url        ELSE NULL END AS photo_url,
    CASE WHEN show_sel THEN t.rating           ELSE NULL END AS rating,
    CASE WHEN show_sel THEN t.experience_years ELSE NULL END AS experience_years,
    CASE WHEN show_sel THEN t.bio              ELSE NULL END AS bio,
    CASE WHEN show_sel THEN t.display_order    ELSE NULL END AS display_order
  FROM public.therapists t
  JOIN public.branches b ON b.id = t.branch_id
  JOIN public.organizations o ON o.id = b.org_id
  CROSS JOIN LATERAL (
    SELECT COALESCE((o.settings->>'show_staff_selection')::boolean, false) AS show_sel
  ) flags
  -- ZNLY-582: a combo's "same staff" components count as selected too: the person picked does those steps, so must be able to.
  CROSS JOIN LATERAL (
    SELECT p_service_ids || ARRAY(SELECT cpc.service_id FROM public.combo_package_components cpc
                                   WHERE cpc.combo_service_id = ANY (p_service_ids) AND cpc.default_same_staff) AS sids
  ) sel
  WHERE o.slug = p_org_slug
    AND o.is_active = true
    AND (flags.show_sel = true OR p_for_group_booking = true)
    -- ZNLY-113: lent staff count too (per-slot rules live in public_check_therapist_bookings_range)
    AND (t.branch_id = p_branch_id OR public._therapist_has_window_into(t.id, p_branch_id))
    AND t.is_active = true
    AND t.is_service_staff = true
    AND t.show_online = true   -- ZNLY-539: per-staff switch, off = not listed online
    -- Eligible for every selected service. A service with no allow-list rows AT THIS BRANCH stays unrestricted here.
    AND (
      p_service_ids IS NULL
      OR cardinality(p_service_ids) = 0
      OR (t.branch_id = p_branch_id AND NOT EXISTS (
        SELECT 1
        FROM unnest(sel.sids) AS sid
        WHERE EXISTS (
          SELECT 1
          FROM public.service_therapists st
          JOIN public.therapists st_t ON st_t.id = st.therapist_id
          WHERE st.service_id = sid AND st_t.branch_id = p_branch_id
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.service_therapists st
          WHERE st.service_id = sid AND st.therapist_id = t.id
        )
      ))
      OR (t.branch_id <> p_branch_id AND NOT EXISTS (   -- visitor: judged on the HOME allow-list, by service name
        SELECT 1 FROM unnest(sel.sids) AS sid WHERE NOT public._visitor_service_ok(t.id, sid)
      ))
    )
  ORDER BY COALESCE(t.display_order, 2147483647), t.name;
$function$;

DROP TABLE IF EXISTS public.combo_component_defaults_archive;
DELETE FROM public.schema_migrations WHERE version = '526';
NOTIFY pgrst, 'reload schema';
COMMIT;
