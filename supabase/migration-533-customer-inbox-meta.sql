-- Migration 533 (ZNLY-812): Facebook / Instagram / WhatsApp connection, receiving, sending and disconnect.
-- Needs 531-532. Idempotent. Applied: stage <pending> / prod <pending>.

BEGIN;

-- Page access tokens: server only. No grant and no policy, so no signed-in or anonymous user can read them.
-- shortcut: stored as plain text behind those grants; move to Supabase Vault if more than page tokens land here.
CREATE TABLE IF NOT EXISTS public.channel_tokens (
  connection_id uuid PRIMARY KEY REFERENCES public.channel_connections(id) ON DELETE CASCADE,
  access_token  text NOT NULL CHECK (access_token <> ''),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.channel_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.channel_tokens FROM PUBLIC, anon, authenticated;

-- Server only. An account that is live on another org is never taken over.
CREATE OR REPLACE FUNCTION public.meta_connect(p_org uuid, p_channel text, p_account_id text, p_name text, p_token text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO force_custom_plan
AS $$
DECLARE v_id uuid;
BEGIN
  IF p_channel NOT IN ('facebook', 'instagram', 'whatsapp') THEN RAISE EXCEPTION 'BAD_CHANNEL'; END IF;
  IF EXISTS (SELECT 1 FROM channel_connections WHERE channel = p_channel AND external_account_id = p_account_id
             AND status = 'active' AND org_id <> p_org) THEN
    RETURN 'IN_USE';
  END IF;
  -- Reconnecting reuses the old row, so its chats stay together.
  SELECT id INTO v_id FROM channel_connections WHERE org_id = p_org AND channel = p_channel AND external_account_id = p_account_id
  ORDER BY created_at DESC LIMIT 1;
  IF v_id IS NULL THEN
    INSERT INTO channel_connections (org_id, channel, external_account_id, display_name)
    VALUES (p_org, p_channel, p_account_id, p_name) RETURNING id INTO v_id;
  ELSE
    UPDATE channel_connections SET status = 'active', display_name = p_name WHERE id = v_id;
  END IF;
  INSERT INTO channel_tokens (connection_id, access_token) VALUES (v_id, p_token)
  ON CONFLICT (connection_id) DO UPDATE SET access_token = EXCLUDED.access_token, updated_at = now();
  RETURN 'OK';
END $$;

-- Admin: stop receiving and sending for one account, and forget its token. Chats are kept.
CREATE OR REPLACE FUNCTION public.inbox_disconnect(p_connection_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO force_custom_plan
AS $$
BEGIN
  UPDATE channel_connections SET status = 'disconnected'
  WHERE id = p_connection_id AND org_id = get_user_org_id() AND get_user_role() = 'admin';
  IF NOT FOUND THEN RAISE EXCEPTION 'CONNECTION_NOT_FOUND'; END IF;
  DELETE FROM channel_tokens WHERE connection_id = p_connection_id;
END $$;

-- Server only: one incoming message, or (p_direction 'out') a reply sent from Meta's own apps. Unknown accounts are ignored; a repeated delivery is saved once.
DROP FUNCTION IF EXISTS public.meta_receive(text, text, text, text, text, jsonb);
CREATE OR REPLACE FUNCTION public.meta_receive(p_channel text, p_account_id text, p_thread text, p_message_id text,
  p_body text, p_attachments jsonb DEFAULT '[]'::jsonb, p_direction text DEFAULT 'in')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO force_custom_plan
AS $$
DECLARE v_conn channel_connections; v_conv uuid; v_named boolean; v_new integer;
BEGIN
  SELECT * INTO v_conn FROM channel_connections
  WHERE channel = p_channel AND external_account_id = p_account_id AND status = 'active';
  IF NOT FOUND THEN RETURN jsonb_build_object('saved', false); END IF;
  INSERT INTO conversations (org_id, connection_id, branch_id, channel, external_thread_id)
  VALUES (v_conn.org_id, v_conn.id, v_conn.branch_id, p_channel, p_thread)
  ON CONFLICT (org_id, channel, connection_id, external_thread_id) DO NOTHING;
  SELECT id, contact_name IS NOT NULL INTO v_conv, v_named FROM conversations
  WHERE org_id = v_conn.org_id AND channel = p_channel AND connection_id = v_conn.id AND external_thread_id = p_thread;
  -- Our own send can echo back before meta-send has stored its Meta id.
  IF p_direction = 'out' AND EXISTS (SELECT 1 FROM conversation_messages WHERE conversation_id = v_conv
       AND direction = 'out' AND status = 'queued' AND body = p_body) THEN
    RETURN jsonb_build_object('saved', false);
  END IF;
  INSERT INTO conversation_messages (org_id, conversation_id, direction, body, attachments, external_message_id, status, created_at)
  VALUES (v_conn.org_id, v_conv, p_direction, p_body, p_attachments, p_message_id,
          CASE p_direction WHEN 'in' THEN 'received' ELSE 'sent' END, clock_timestamp())
  ON CONFLICT (conversation_id, external_message_id) DO NOTHING;
  GET DIAGNOSTICS v_new = ROW_COUNT;
  IF v_new > 0 THEN
    UPDATE conversations SET unread_count = CASE p_direction WHEN 'in' THEN unread_count + 1 ELSE 0 END,
           last_message_at = clock_timestamp(), status = 'open' WHERE id = v_conv;
  END IF;
  RETURN jsonb_build_object('saved', v_new > 0, 'conversation_id', v_conv, 'connection_id', v_conn.id, 'needs_name', NOT v_named);
END $$;

-- inbox_reply: migration-532's body, now also queueing Meta replies for the meta-send function.
CREATE OR REPLACE FUNCTION public.inbox_reply(p_conversation_id uuid, p_body text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO force_custom_plan
AS $$
DECLARE v conversations; v_id uuid; v_body text := btrim(COALESCE(p_body, '')); v_ours boolean;
BEGIN
  v := _inbox_writable(p_conversation_id);
  IF v_body = '' OR length(v_body) > 2000 THEN RAISE EXCEPTION 'BAD_MESSAGE'; END IF;
  v_ours := v.channel IN ('marketplace', 'website');
  IF NOT v_ours AND NOT EXISTS (SELECT 1 FROM channel_connections
       WHERE id = v.connection_id AND status = 'active' AND channel IN ('facebook', 'instagram', 'whatsapp')) THEN
    RAISE EXCEPTION 'CHANNEL_NOT_CONNECTED';
  END IF;
  INSERT INTO conversation_messages (org_id, conversation_id, direction, body, status, sent_by, created_at)
  VALUES (v.org_id, v.id, 'out', v_body, CASE WHEN v_ours THEN 'sent' ELSE 'queued' END, auth.uid(), clock_timestamp())
  RETURNING id INTO v_id;
  UPDATE conversations SET last_message_at = clock_timestamp(), unread_count = 0, status = 'open',
         assignee_id = COALESCE(assignee_id, auth.uid())
  WHERE id = v.id;
  RETURN v_id;
END $$;

REVOKE ALL ON FUNCTION public.meta_connect(uuid, text, text, text, text), public.meta_receive(text, text, text, text, text, jsonb, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.meta_connect(uuid, text, text, text, text), public.meta_receive(text, text, text, text, text, jsonb, text)
  TO service_role;
REVOKE ALL ON FUNCTION public.inbox_disconnect(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inbox_disconnect(uuid) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('533', 'customer-inbox-meta')
ON CONFLICT (version) DO NOTHING;

COMMIT;
