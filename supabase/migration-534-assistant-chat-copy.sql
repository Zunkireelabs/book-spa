-- Migration 534 (ZNLY-812): the marketplace assistant's chat about one business is stored in that business's customer
-- messages under the name and phone the visitor gave, read-only: the assistant keeps answering, staff cannot reply. Marked came_from = 'assistant-chat' (no new column).
-- Needs 531-533. Idempotent. Applied: stage <pending> / prod <pending>.
-- Number 534 is not yet claimed in Plane: claim it and check open PRs before merging.

BEGIN;

-- inbox_reply: migration-533's body, plus the read-only guard.
CREATE OR REPLACE FUNCTION public.inbox_reply(p_conversation_id uuid, p_body text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO force_custom_plan
AS $$
DECLARE v conversations; v_id uuid; v_body text := btrim(COALESCE(p_body, '')); v_ours boolean;
BEGIN
  v := _inbox_writable(p_conversation_id);
  IF v.came_from = 'assistant-chat' THEN RAISE EXCEPTION 'READ_ONLY'; END IF;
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

-- Server only (service role). One visitor question and the assistant's answer, saved once per p_exchange_id.
-- The visitor gives name and phone when they pick the business, so the chat has a name from its first message. p_thread is
-- made by the marketplace per chat and branch (32-128 chars). An existing customer is linked only when name and phone both match; a chat never creates one.
CREATE OR REPLACE FUNCTION public.marketplace_assistant_copy(
  p_org_slug text, p_thread text, p_exchange_id text, p_question text, p_answer text,
  p_name text, p_phone text, p_branch_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO force_custom_plan
AS $$
DECLARE v_org uuid; v_conv uuid; v_name text := left(btrim(COALESCE(p_name, '')), 120); v_q text := btrim(COALESCE(p_question, '')); v_a text := btrim(COALESCE(p_answer, '')); v_new integer;
BEGIN
  SELECT id INTO v_org FROM organizations WHERE slug = p_org_slug AND is_active AND marketplace_booking_enabled;
  IF v_org IS NULL THEN RETURN jsonb_build_object('success', false, 'error_code', 'ORG_NOT_AVAILABLE'); END IF;
  IF length(COALESCE(p_thread, '')) NOT BETWEEN 32 AND 128 THEN RETURN jsonb_build_object('success', false, 'error_code', 'BAD_THREAD'); END IF;
  IF v_q = '' OR v_a = '' OR length(v_q) > 2000 OR length(v_a) > 4000 OR COALESCE(p_exchange_id, '') = '' THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'BAD_MESSAGE');
  END IF;
  IF p_branch_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM branches WHERE id = p_branch_id AND org_id = v_org AND is_active) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'BRANCH_NOT_AVAILABLE');
  END IF;

  SELECT id INTO v_conv FROM conversations
  WHERE org_id = v_org AND channel = 'marketplace' AND connection_id IS NULL AND external_thread_id = p_thread;
  IF v_conv IS NULL THEN
    IF v_name = '' OR btrim(COALESCE(p_phone, '')) = '' THEN RETURN jsonb_build_object('success', false, 'error_code', 'NAME_AND_PHONE_REQUIRED'); END IF;
    IF (SELECT count(*) FROM conversations WHERE org_id = v_org AND channel = 'marketplace' AND created_at > now() - interval '1 hour') >= 60 THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'RATE_LIMITED');
    END IF;
    INSERT INTO conversations (org_id, branch_id, channel, external_thread_id, contact_name, customer_id, came_from)
    VALUES (v_org, p_branch_id, 'marketplace', p_thread, v_name,
            (SELECT customer_id FROM public_find_customer_match(p_org_slug, v_name, btrim(p_phone), NULL)), 'assistant-chat')
    ON CONFLICT (org_id, channel, connection_id, external_thread_id) DO UPDATE SET status = 'open'
    RETURNING id INTO v_conv;
  ELSIF (SELECT came_from FROM conversations WHERE id = v_conv) IS DISTINCT FROM 'assistant-chat' THEN
    -- A thread the customer started themselves is theirs: the assistant never writes into it.
    RETURN jsonb_build_object('success', false, 'error_code', 'BAD_THREAD');
  END IF;

  INSERT INTO conversation_messages (org_id, conversation_id, direction, body, status, external_message_id, created_at)
  VALUES (v_org, v_conv, 'in', v_q, 'received', left(p_exchange_id, 90) || ':q', clock_timestamp())
  ON CONFLICT (conversation_id, external_message_id) DO NOTHING;
  GET DIAGNOSTICS v_new = ROW_COUNT;
  IF v_new > 0 THEN
    INSERT INTO conversation_messages (org_id, conversation_id, direction, body, status, external_message_id, created_at)
    VALUES (v_org, v_conv, 'out', v_a, 'sent', left(p_exchange_id, 90) || ':a', clock_timestamp())
    ON CONFLICT (conversation_id, external_message_id) DO NOTHING;
    UPDATE conversations SET unread_count = unread_count + 1, last_message_at = clock_timestamp(), status = 'open' WHERE id = v_conv;
  END IF;
  RETURN jsonb_build_object('success', true, 'saved', v_new > 0);
END $$;

REVOKE ALL ON FUNCTION public.marketplace_assistant_copy(text, text, text, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_assistant_copy(text, text, text, text, text, text, text, uuid) TO service_role;

INSERT INTO public.schema_migrations (version, name)
VALUES ('534', 'assistant-chat-copy')
ON CONFLICT (version) DO NOTHING;

COMMIT;
