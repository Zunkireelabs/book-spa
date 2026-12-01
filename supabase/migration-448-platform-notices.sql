-- Migration 448 (ZNLY-466): platform notices in the top strip (Christmas, New Year, maintenance, new features).
-- Zunkiree (platform admins) post a notice with a start and end, a tone, an optional link, and "all tenants" (org_ids NULL) or a list of tenants.
-- Staff of the targeted tenants read the LIVE ones (RLS does the time window + tenant filter) and dismiss them per user (platform_notice_dismissals).
-- Same for every tenant and industry: no per-tenant code. Writes: platform admins only (is_platform_admin(), migration 113).
-- Reversible: DROP FUNCTION platform_list_orgs; DROP TABLE platform_notice_dismissals, platform_notices.
BEGIN;

CREATE TABLE IF NOT EXISTS public.platform_notices (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message     text NOT NULL,
  tone        text NOT NULL,
  emoji       text NULL,
  link_url    text NULL,
  link_label  text NULL,
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  org_ids     uuid[] NULL,   -- NULL = every tenant
  created_by  uuid NULL DEFAULT auth.uid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_notices_message_len CHECK (char_length(btrim(message)) BETWEEN 1 AND 90),
  CONSTRAINT platform_notices_tone CHECK (tone IN ('celebration', 'info', 'warning')),
  CONSTRAINT platform_notices_emoji_len CHECK (emoji IS NULL OR char_length(emoji) BETWEEN 1 AND 8),
  -- https:// or an in-app path. "//host" is refused: it would leave the app like an external link.
  CONSTRAINT platform_notices_link CHECK (link_url IS NULL OR link_url ~ '^https://[^[:space:]]+$' OR link_url ~ '^/([^/[:space:]][^[:space:]]*)?$'),
  CONSTRAINT platform_notices_link_label CHECK (link_url IS NULL OR char_length(btrim(coalesce(link_label, ''))) BETWEEN 1 AND 30),
  CONSTRAINT platform_notices_window CHECK (ends_at > starts_at),
  CONSTRAINT platform_notices_orgs CHECK (org_ids IS NULL OR cardinality(org_ids) > 0)
);
CREATE INDEX IF NOT EXISTS idx_platform_notices_ends_at ON public.platform_notices (ends_at);

CREATE TABLE IF NOT EXISTS public.platform_notice_dismissals (
  notice_id    uuid NOT NULL REFERENCES public.platform_notices(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  dismissed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notice_id, user_id)
);

ALTER TABLE public.platform_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_notice_dismissals ENABLE ROW LEVEL SECURITY;

-- Staff: only notices that are live now and aimed at their tenant.
DROP POLICY IF EXISTS platform_notices_staff_select ON public.platform_notices;
CREATE POLICY platform_notices_staff_select ON public.platform_notices FOR SELECT TO authenticated
  USING (starts_at <= now() AND ends_at > now() AND (org_ids IS NULL OR (SELECT get_user_org_id()) = ANY (org_ids)));
-- Platform admins: everything (list, post, edit, end, remove).
DROP POLICY IF EXISTS platform_notices_admin_all ON public.platform_notices;
CREATE POLICY platform_notices_admin_all ON public.platform_notices FOR ALL TO authenticated
  USING ((SELECT public.is_platform_admin())) WITH CHECK ((SELECT public.is_platform_admin()));

-- Dismissals: a user sees and writes only their own. No update/delete: a dismissal is for good.
DROP POLICY IF EXISTS platform_notice_dismissals_select ON public.platform_notice_dismissals;
CREATE POLICY platform_notice_dismissals_select ON public.platform_notice_dismissals FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS platform_notice_dismissals_insert ON public.platform_notice_dismissals;
CREATE POLICY platform_notice_dismissals_insert ON public.platform_notice_dismissals FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

REVOKE ALL ON public.platform_notices, public.platform_notice_dismissals FROM anon;   -- Supabase grants anon on new public tables by default
REVOKE ALL ON public.platform_notices, public.platform_notice_dismissals FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_notices TO authenticated;      -- RLS: staff read live rows only, admins everything
GRANT SELECT, INSERT ON public.platform_notice_dismissals TO authenticated;

-- The tenant picker in the admin form (organizations is not readable across tenants).
CREATE OR REPLACE FUNCTION public.platform_list_orgs()
RETURNS TABLE (id uuid, name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT o.id, o.name FROM public.organizations o ORDER BY o.name;
END $$;
REVOKE ALL ON FUNCTION public.platform_list_orgs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_list_orgs() TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('448', 'platform-notices') ON CONFLICT (version) DO NOTHING;

COMMIT;
