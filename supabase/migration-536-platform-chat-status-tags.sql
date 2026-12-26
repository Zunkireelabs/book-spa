-- Migration 536 (ZNLY-812): platform admins can close, reopen and tag a marketplace assistant chat, and the list updates live.
-- A chat counts as closed only while nothing new came in after it was closed: a new visitor message reopens it by itself.
-- Writes only through platform_assistant_chat_update() (platform admins). Needs 535. Idempotent. Applied: stage <pending> / prod <pending>.
-- Reversible: DROP FUNCTION platform_assistant_chat_update; DROP TABLE platform_assistant_chat_state; restore 535's
-- platform_assistant_chats; ALTER PUBLICATION supabase_realtime DROP TABLE platform_assistant_exchanges.

BEGIN;

CREATE TABLE IF NOT EXISTS public.platform_assistant_chat_state (
  chat_id text PRIMARY KEY CHECK (length(chat_id) BETWEEN 8 AND 128),
  closed_at timestamptz,
  tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 10),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_assistant_chat_state_tags_idx ON public.platform_assistant_chat_state USING gin (tags);

ALTER TABLE public.platform_assistant_chat_state ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_assistant_chat_state_read ON public.platform_assistant_chat_state;
CREATE POLICY platform_assistant_chat_state_read ON public.platform_assistant_chat_state
  FOR SELECT TO authenticated USING ((SELECT public.is_platform_admin()));
REVOKE ALL ON TABLE public.platform_assistant_chat_state FROM anon, authenticated;
GRANT SELECT ON TABLE public.platform_assistant_chat_state TO authenticated;

-- Platform admins only. p_closed: true closes, false reopens, NULL leaves it. p_tags: the chat's whole tag list (trimmed,
-- lower case, no repeats, up to 10 of 1-30 characters), NULL leaves it. A chat the record no longer holds is refused.
CREATE OR REPLACE FUNCTION public.platform_assistant_chat_update(p_chat_id text, p_closed boolean DEFAULT NULL, p_tags text[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_tags text[];
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM platform_assistant_exchanges WHERE chat_id = p_chat_id) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'NOT_FOUND');
  END IF;
  IF p_tags IS NOT NULL THEN
    SELECT COALESCE(array_agg(t ORDER BY first), '{}') INTO v_tags FROM (
      SELECT lower(btrim(x)) AS t, min(o) AS first FROM unnest(p_tags) WITH ORDINALITY u(x, o)
      WHERE btrim(COALESCE(x, '')) <> '' GROUP BY 1) s;
    IF cardinality(v_tags) > 10 OR EXISTS (SELECT 1 FROM unnest(v_tags) t WHERE length(t) > 30) THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'BAD_TAGS');
    END IF;
  END IF;

  INSERT INTO platform_assistant_chat_state (chat_id, closed_at, tags, updated_by, updated_at)
  VALUES (p_chat_id, CASE WHEN p_closed THEN clock_timestamp() END, COALESCE(v_tags, '{}'), auth.uid(), now())
  ON CONFLICT (chat_id) DO UPDATE SET
    closed_at = CASE WHEN p_closed IS NULL THEN platform_assistant_chat_state.closed_at WHEN p_closed THEN clock_timestamp() END,
    tags = COALESCE(v_tags, platform_assistant_chat_state.tags), updated_by = auth.uid(), updated_at = now();
  -- The chats themselves go after 90 days (535); their status goes with them.
  DELETE FROM platform_assistant_chat_state s WHERE NOT EXISTS (SELECT 1 FROM platform_assistant_exchanges e WHERE e.chat_id = s.chat_id);
  RETURN jsonb_build_object('success', true);
END $$;

REVOKE ALL ON FUNCTION public.platform_assistant_chat_update(text, boolean, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_assistant_chat_update(text, boolean, text[]) TO authenticated;

-- 535's list, plus status ('open' | 'closed', NULL = both) and tag filters. Each row carries its status and tags; the
-- result carries every tag in use for the filter, and open/closed counts for the whole match before the status filter.
DROP FUNCTION IF EXISTS public.platform_assistant_chats(date, date, text, boolean, uuid, integer);
CREATE OR REPLACE FUNCTION public.platform_assistant_chats(
  p_from date, p_to date, p_search text DEFAULT NULL, p_with_details boolean DEFAULT false,
  p_org_id uuid DEFAULT NULL, p_limit integer DEFAULT 500, p_status text DEFAULT NULL, p_tag text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_q text := '%' || replace(replace(replace(btrim(COALESCE(p_search, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%'; v jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;
  WITH ids AS (
    SELECT DISTINCT chat_id FROM platform_assistant_exchanges
    WHERE created_at >= (p_from::timestamp AT TIME ZONE 'Asia/Kathmandu') AND created_at < ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu')
  ), chats AS (
    SELECT e.chat_id, min(e.created_at) AS started_at, max(e.created_at) AS last_at, count(*) AS exchanges,
           (array_agg(e.question ORDER BY e.id))[1] AS first_question,
           (array_agg(e.name ORDER BY e.id DESC) FILTER (WHERE e.name IS NOT NULL))[1] AS name,
           (array_agg(e.phone ORDER BY e.id DESC) FILTER (WHERE e.phone IS NOT NULL))[1] AS phone,
           (array_agg(e.email ORDER BY e.id DESC) FILTER (WHERE e.email IS NOT NULL))[1] AS email,
           array_agg(DISTINCT e.org_id) FILTER (WHERE e.org_id IS NOT NULL) AS org_ids
    FROM platform_assistant_exchanges e JOIN ids USING (chat_id)
    GROUP BY e.chat_id
  ), marked AS (
    SELECT c.*, COALESCE(s.tags, '{}') AS tags,
           CASE WHEN s.closed_at >= c.last_at THEN 'closed' ELSE 'open' END AS status
    FROM chats c LEFT JOIN platform_assistant_chat_state s USING (chat_id)
  ), hit AS (
    SELECT * FROM marked c
    WHERE (NOT p_with_details OR c.name IS NOT NULL OR c.phone IS NOT NULL OR c.email IS NOT NULL)
      AND (p_org_id IS NULL OR p_org_id = ANY (c.org_ids))
      AND (p_tag IS NULL OR c.tags @> ARRAY[lower(p_tag)])
      AND (v_q = '%%' OR c.name ILIKE v_q OR c.phone ILIKE v_q OR c.email ILIKE v_q OR c.first_question ILIKE v_q)
  ), shown AS (
    SELECT * FROM hit WHERE p_status IS NULL OR status = p_status
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM shown),
    'with_details', (SELECT count(*) FROM shown WHERE name IS NOT NULL OR phone IS NOT NULL OR email IS NOT NULL),
    'open', (SELECT count(*) FROM hit WHERE status = 'open'),
    'closed', (SELECT count(*) FROM hit WHERE status = 'closed'),
    'tags', COALESCE((SELECT jsonb_agg(DISTINCT t ORDER BY t) FROM marked, unnest(marked.tags) t), '[]'::jsonb),
    'rows', COALESCE((SELECT jsonb_agg(r ORDER BY r.last_at DESC) FROM (
      SELECT h.chat_id, h.started_at, h.last_at, h.exchanges, h.first_question, h.name, h.phone, h.email, h.status, h.tags,
             COALESCE((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) ORDER BY o.name)
                       FROM organizations o WHERE o.id = ANY (h.org_ids)), '[]'::jsonb) AS businesses
      FROM shown h ORDER BY h.last_at DESC LIMIT LEAST(GREATEST(COALESCE(p_limit, 500), 1), 1000)) r), '[]'::jsonb))
  INTO v;
  RETURN v;
END $$;

REVOKE ALL ON FUNCTION public.platform_assistant_chats(date, date, text, boolean, uuid, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_assistant_chats(date, date, text, boolean, uuid, integer, text, text) TO authenticated;

-- Live updates: the page listens for new messages and status changes (Realtime applies the read policies above).
DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['platform_assistant_exchanges', 'platform_assistant_chat_state'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END LOOP;
  END IF;
END $$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('536', 'platform-chat-status-tags')
ON CONFLICT (version) DO NOTHING;

COMMIT;
