-- Migration 441 (ZNLY-414): colour calendar cards by service category. Local-first; reversible (notes at the end).
--
--   * service_categories.color: one of 12 palette keys (nullable; NULL = no colour, the card stays white while the switch is on).
--     Backfill: per business, in display_order then created_at, cycling the palette, only rows that have no colour yet.
--   * organizations.calendar_color_by_category boolean NOT NULL DEFAULT false: the one switch per business. Off = nothing changes.
--   * set_calendar_color_by_category(p_value): manager/admin of the business only (staff are refused), same shape as set_extend_by_drag.
--   Writing the colour itself goes through the existing service_categories RLS (manager/admin create/update, migration 340).

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.service_categories ADD COLUMN IF NOT EXISTS color text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_categories_color_check') THEN
    ALTER TABLE public.service_categories ADD CONSTRAINT service_categories_color_check
      CHECK (color IS NULL OR color IN ('sky','indigo','lavender','pink','coral','orange','amber','lime','green','teal','cyan','grey'));
  END IF;
END $$;

UPDATE public.service_categories c
SET color = (ARRAY['sky','indigo','lavender','pink','coral','orange','amber','lime','green','teal','cyan','grey'])[1 + (r.rn - 1) % 12]
FROM (
  SELECT id, row_number() OVER (PARTITION BY org_id ORDER BY display_order NULLS LAST, created_at, id) AS rn
  FROM public.service_categories
) r
WHERE c.id = r.id AND c.color IS NULL;

ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS calendar_color_by_category boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.set_calendar_color_by_category(p_value boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_org uuid := (SELECT get_user_org_id());
BEGIN
  IF (SELECT get_user_role()) IS NULL OR (SELECT get_user_role())::text NOT IN ('manager', 'admin') THEN
    RAISE EXCEPTION 'set_calendar_color_by_category: manager or admin only' USING ERRCODE = '42501';
  END IF;
  UPDATE public.organizations SET calendar_color_by_category = COALESCE(p_value, false) WHERE id = v_org;
  RETURN COALESCE(p_value, false);
END $$;
REVOKE ALL ON FUNCTION public.set_calendar_color_by_category(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_calendar_color_by_category(boolean) TO authenticated, service_role;

INSERT INTO public.schema_migrations (version, name)
VALUES ('441', 'category-calendar-colours')
ON CONFLICT (version) DO NOTHING;

-- Reversible: DROP FUNCTION set_calendar_color_by_category; ALTER TABLE organizations DROP COLUMN calendar_color_by_category;
-- ALTER TABLE service_categories DROP CONSTRAINT service_categories_color_check, DROP COLUMN color.
COMMIT;
