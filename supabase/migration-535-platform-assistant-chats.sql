-- Migration 535 (ZNLY-812): platform admin sees every marketplace assistant chat, a read-only record of what the AI said,
-- with the name, phone and email the visitor left (if any) and the businesses the chat went to. Replaces the EdgeX/Chatwoot copy.
-- Writes only through marketplace_assistant_log() (service role); reads only for platform admins. Kept 90 days like the
-- marketplace's own copy (chats can hold health details). Needs 534. Idempotent. Applied: stage <pending> / prod <pending>.
-- Reversible: DROP FUNCTION platform_assistant_chats, marketplace_assistant_log; DROP TABLE platform_assistant_exchanges.

BEGIN;

CREATE TABLE IF NOT EXISTS public.platform_assistant_exchanges (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chat_id text NOT NULL CHECK (length(chat_id) BETWEEN 8 AND 128),
  exchange_id text NOT NULL UNIQUE CHECK (length(exchange_id) BETWEEN 1 AND 128),
  question text NOT NULL CHECK (length(question) BETWEEN 1 AND 2000),
  answer text NOT NULL CHECK (length(answer) BETWEEN 1 AND 4000),
  name text CHECK (length(name) <= 120),
  phone text CHECK (length(phone) <= 50),
  email text CHECK (length(email) <= 254),
  org_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_assistant_exchanges_chat_idx ON public.platform_assistant_exchanges (chat_id, id);
CREATE INDEX IF NOT EXISTS platform_assistant_exchanges_created_idx ON public.platform_assistant_exchanges (created_at);

ALTER TABLE public.platform_assistant_exchanges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_assistant_exchanges_read ON public.platform_assistant_exchanges;
CREATE POLICY platform_assistant_exchanges_read ON public.platform_assistant_exchanges
  FOR SELECT TO authenticated USING ((SELECT public.is_platform_admin()));
REVOKE ALL ON TABLE public.platform_assistant_exchanges FROM anon, authenticated;
GRANT SELECT ON TABLE public.platform_assistant_exchanges TO authenticated;

-- Server only (service role). One visitor question and the assistant's answer, saved once per p_exchange_id, whether or not
-- the visitor left details or picked a business. Sent again (the visitor picked a business later), it only fills in the
-- details and business it lacked. An unknown org slug or a branch outside it is stored as no business.
CREATE OR REPLACE FUNCTION public.marketplace_assistant_log(
  p_chat_id text, p_exchange_id text, p_question text, p_answer text,
  p_name text DEFAULT NULL, p_phone text DEFAULT NULL, p_email text DEFAULT NULL,
  p_org_slug text DEFAULT NULL, p_branch_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_org uuid; v_q text := btrim(COALESCE(p_question, '')); v_a text := btrim(COALESCE(p_answer, ''));
BEGIN
  IF length(COALESCE(p_chat_id, '')) NOT BETWEEN 8 AND 128 OR length(COALESCE(p_exchange_id, '')) NOT BETWEEN 1 AND 128 THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'BAD_THREAD');
  END IF;
  IF v_q = '' OR v_a = '' OR length(v_q) > 2000 OR length(v_a) > 4000 THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'BAD_MESSAGE');
  END IF;
  IF p_org_slug IS NOT NULL THEN SELECT id INTO v_org FROM organizations WHERE slug = p_org_slug; END IF;

  INSERT INTO platform_assistant_exchanges (chat_id, exchange_id, question, answer, name, phone, email, org_id, branch_id, created_at)
  VALUES (p_chat_id, p_exchange_id, v_q, v_a,
          NULLIF(left(btrim(COALESCE(p_name, '')), 120), ''), NULLIF(left(btrim(COALESCE(p_phone, '')), 50), ''),
          NULLIF(left(lower(btrim(COALESCE(p_email, ''))), 254), ''),
          v_org, (SELECT id FROM branches WHERE id = p_branch_id AND org_id = v_org), clock_timestamp())
  ON CONFLICT (exchange_id) DO UPDATE SET
    name = COALESCE(EXCLUDED.name, platform_assistant_exchanges.name), phone = COALESCE(EXCLUDED.phone, platform_assistant_exchanges.phone),
    email = COALESCE(EXCLUDED.email, platform_assistant_exchanges.email), org_id = COALESCE(platform_assistant_exchanges.org_id, EXCLUDED.org_id),
    branch_id = CASE WHEN platform_assistant_exchanges.org_id IS NULL THEN EXCLUDED.branch_id ELSE platform_assistant_exchanges.branch_id END
  WHERE platform_assistant_exchanges.chat_id = EXCLUDED.chat_id;
  DELETE FROM platform_assistant_exchanges WHERE created_at < now() - interval '90 days';
  RETURN jsonb_build_object('success', true);
END $$;

REVOKE ALL ON FUNCTION public.marketplace_assistant_log(text, text, text, text, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_assistant_log(text, text, text, text, text, text, text, text, uuid) TO service_role;

-- Platform admin list: chats with any message in [p_from, p_to] (Nepal dates), newest first, one row each with the latest
-- details the visitor left and the businesses it went to. Totals cover the whole match; rows stop at p_limit.
CREATE OR REPLACE FUNCTION public.platform_assistant_chats(
  p_from date, p_to date, p_search text DEFAULT NULL, p_with_details boolean DEFAULT false,
  p_org_id uuid DEFAULT NULL, p_limit integer DEFAULT 500)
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
  ), hit AS (
    SELECT * FROM chats c
    WHERE (NOT p_with_details OR c.name IS NOT NULL OR c.phone IS NOT NULL OR c.email IS NOT NULL)
      AND (p_org_id IS NULL OR p_org_id = ANY (c.org_ids))
      AND (v_q = '%%' OR c.name ILIKE v_q OR c.phone ILIKE v_q OR c.email ILIKE v_q OR c.first_question ILIKE v_q)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM hit),
    'with_details', (SELECT count(*) FROM hit WHERE name IS NOT NULL OR phone IS NOT NULL OR email IS NOT NULL),
    'rows', COALESCE((SELECT jsonb_agg(r ORDER BY r.last_at DESC) FROM (
      SELECT h.chat_id, h.started_at, h.last_at, h.exchanges, h.first_question, h.name, h.phone, h.email,
             COALESCE((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) ORDER BY o.name)
                       FROM organizations o WHERE o.id = ANY (h.org_ids)), '[]'::jsonb) AS businesses
      FROM hit h ORDER BY h.last_at DESC LIMIT LEAST(GREATEST(COALESCE(p_limit, 500), 1), 1000)) r), '[]'::jsonb))
  INTO v;
  RETURN v;
END $$;

REVOKE ALL ON FUNCTION public.platform_assistant_chats(date, date, text, boolean, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_assistant_chats(date, date, text, boolean, uuid, integer) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('535', 'platform-assistant-chats')
ON CONFLICT (version) DO NOTHING;

COMMIT;
