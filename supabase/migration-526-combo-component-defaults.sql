-- Migration 526 (ZNLY-791): remove the per-component settings of a combo (combo_package_components.default_timing, default_same_staff, default_same_room).
-- Every combo step now runs back to back, and (as the booking's own defaults always did) the booking's professional and room go on every step; the booking panel
-- assigns each step afterwards. The service page no longer shows the three settings (commit "remove the toggles") and the app no longer reads or writes them.
--   1. Archive first: every row whose values are not the plain defaults (timing <> 'sequential' OR same_staff = false OR same_room = false) is copied into
--      public.combo_component_defaults_archive (RLS on, no policy, no grants to anon / authenticated: postgres / service_role only), so nothing is lost and
--      supabase/rollback/526-combo-component-defaults.sql can restore the columns AND those values.
--   2. set_service_combo_components(uuid, jsonb): same signature, no longer writes the three columns; extra keys in the JSON (an older frontend still sends them) are IGNORED.
--   3. _public_get_bookable_therapists_impl (migration 482 body): the ONLY change is that every component of a combo counts as a selected service (was: only default_same_staff ones).
--      For a combo of default rows (every real combo except the ones the PR lists) the result is identical.
--   4. DROP the three columns (and the timing CHECK).
-- Existing bookings are untouched (they carry their own booking_combo_items).
-- ROLLOUT ORDER: either order works. An OLD frontend after this migration: its set_service_combo_components call still succeeds (extra keys ignored) but its read of the three
--   columns (fetchServiceComboComponents) fails, so the old combo service page / group booking cannot load components until the new frontend is out. The NEW frontend before
--   this migration works (it neither reads nor writes the columns; the old function fills the column defaults).
-- OPEN RISK (marketplace, a separate project not visible from this repo): anon can read combo_package_components directly (RLS "Anonymous can read active combo components"),
--   and public_get_bookable_therapists used default_same_staff. A marketplace query that NAMES default_timing / default_same_staff / default_same_room explicitly would
--   error after this migration; `select=*` would simply stop returning them.
-- Affected combos on prod (run read-only BEFORE deploying; these are the rows that change behaviour):
--   SELECT o.slug AS tenant, s.name AS combo, cs.name AS component, c.display_order, c.default_timing, c.default_same_staff, c.default_same_room
--     FROM combo_package_components c JOIN services s ON s.id = c.combo_service_id JOIN services cs ON cs.id = c.service_id JOIN organizations o ON o.id = s.org_id
--    WHERE c.default_timing <> 'sequential' OR c.default_same_staff = false OR c.default_same_room = false ORDER BY o.slug, s.name, c.display_order;
-- Rollback: supabase/rollback/526-combo-component-defaults.sql (restores the columns, the old function bodies and the archived values, then drops the archive).
-- Applied: stage - / prod -.

BEGIN;

-- 1. archive (idempotent: a re-run keeps what is already archived, and once the columns are gone there is nothing left to archive)
CREATE TABLE IF NOT EXISTS public.combo_component_defaults_archive (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  combo_service_id   uuid NOT NULL,
  service_id         uuid NOT NULL,
  display_order      integer NOT NULL,
  default_timing     text NOT NULL,
  default_same_staff boolean NOT NULL,
  default_same_room  boolean NOT NULL,
  archived_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_combo_component_defaults_archive UNIQUE (combo_service_id, service_id)
);
ALTER TABLE public.combo_component_defaults_archive ENABLE ROW LEVEL SECURITY;   -- no policy on purpose: postgres / service_role only
REVOKE ALL ON public.combo_component_defaults_archive FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER "_00_view_only" BEFORE INSERT OR UPDATE OR DELETE ON public.combo_component_defaults_archive FOR EACH ROW EXECUTE FUNCTION public.refuse_view_only();   -- the repo rule for every public table (migration 505)

DO $arch$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'combo_package_components' AND column_name = 'default_timing') THEN
    INSERT INTO public.combo_component_defaults_archive (combo_service_id, service_id, display_order, default_timing, default_same_staff, default_same_room)
    SELECT c.combo_service_id, c.service_id, c.display_order, c.default_timing, c.default_same_staff, c.default_same_room
      FROM public.combo_package_components c
     WHERE c.default_timing <> 'sequential' OR c.default_same_staff = false OR c.default_same_room = false
    ON CONFLICT (combo_service_id, service_id) DO NOTHING;
  END IF;
END
$arch$;

-- 2. set_service_combo_components: same signature, ignores the three keys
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

  -- the order of the elements is the order of the steps; default_timing / default_same_staff / default_same_room keys (an older frontend) are ignored
  INSERT INTO public.combo_package_components (combo_service_id, service_id, display_order)
  SELECT
    p_combo_service_id,
    (elem->>'service_id')::uuid,
    COALESCE((elem->>'display_order')::integer, 0)
  FROM jsonb_array_elements(COALESCE(p_components, '[]'::jsonb)) AS elem;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

-- 3. the public bookable-therapists rule (482 body, one line changed)
-- g2-ok: the 482 body, LANGUAGE sql, kept as is apart from the removed condition (a rewrite to plpgsql would change what it is tested against); no new query shape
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
  -- ZNLY-582 / ZNLY-791: every component of a combo counts as selected too: the person picked does those steps, so must be able to.
  CROSS JOIN LATERAL (
    SELECT p_service_ids || ARRAY(SELECT cpc.service_id FROM public.combo_package_components cpc
                                   WHERE cpc.combo_service_id = ANY (p_service_ids)) AS sids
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


-- 4. the columns
ALTER TABLE public.combo_package_components DROP CONSTRAINT IF EXISTS combo_package_components_default_timing_check;
ALTER TABLE public.combo_package_components DROP COLUMN IF EXISTS default_timing;
ALTER TABLE public.combo_package_components DROP COLUMN IF EXISTS default_same_staff;
ALTER TABLE public.combo_package_components DROP COLUMN IF EXISTS default_same_room;

INSERT INTO public.schema_migrations (version, name)
VALUES ('526', 'combo-component-defaults')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
COMMIT;
