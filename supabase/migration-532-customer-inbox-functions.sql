-- Migration 532 (ZNLY-812): inbox reads and writes, and the marketplace chat receiver.
-- Staff: inbox_list (runs under RLS), inbox_reply, inbox_update. Marketplace server (service role): marketplace_chat.
-- Idempotent. Applied: stage <pending> / prod <pending>.

BEGIN;

CREATE OR REPLACE FUNCTION public.inbox_list(p_status text DEFAULT 'open', p_channel text DEFAULT NULL, p_search text DEFAULT NULL)
RETURNS TABLE (id uuid, channel text, name text, customer_id uuid, status text, unread_count integer,
               last_message_at timestamptz, last_body text, came_from text, assignee_name text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public'
AS $$
  -- g2-ok: small per-org list, served by conversations_list_idx
  SELECT c.id, c.channel, COALESCE(cu.full_name, c.contact_name, 'Visitor'), c.customer_id, c.status, c.unread_count,
         c.last_message_at, m.body, c.came_from, u.full_name
  FROM conversations c
  LEFT JOIN customers cu ON cu.id = c.customer_id
  LEFT JOIN users u ON u.id = c.assignee_id
  LEFT JOIN LATERAL (SELECT body FROM conversation_messages WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1) m ON true
  WHERE c.org_id = (SELECT get_user_org_id())
    AND (p_status IS NULL OR c.status = p_status)
    AND (p_channel IS NULL OR c.channel = p_channel)
    AND (COALESCE(p_search, '') = '' OR strpos(lower(COALESCE(cu.full_name, c.contact_name, '')), lower(p_search)) > 0)
  ORDER BY c.last_message_at DESC
  LIMIT 100;
$$;

-- The write functions bypass RLS, so they repeat the read rule of migration 531. admin_viewer only reads.
CREATE OR REPLACE FUNCTION public._inbox_writable(p_conversation_id uuid)
RETURNS public.conversations
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO force_custom_plan
AS $$
DECLARE v conversations;
BEGIN
  SELECT * INTO v FROM conversations c
  WHERE c.id = p_conversation_id
    AND c.org_id = get_user_org_id()
    AND get_user_role() IN ('admin', 'manager', 'staff')
    AND NOT is_own_bookings_only()
    AND NOT caller_hides_details()
    AND (c.branch_id IS NULL OR get_user_role() = 'admin' OR c.branch_id = ANY (get_user_branch_ids()))
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CONVERSATION_NOT_FOUND'; END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.inbox_reply(p_conversation_id uuid, p_body text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO force_custom_plan
AS $$
DECLARE v conversations; v_id uuid; v_body text := btrim(COALESCE(p_body, ''));
BEGIN
  v := _inbox_writable(p_conversation_id);
  IF v_body = '' OR length(v_body) > 2000 THEN RAISE EXCEPTION 'BAD_MESSAGE'; END IF;
  -- Only our own chat can be delivered today (the visitor's page asks for new replies). Meta sending comes later.
  IF v.channel NOT IN ('marketplace', 'website') THEN RAISE EXCEPTION 'CHANNEL_NOT_CONNECTED'; END IF;
  INSERT INTO conversation_messages (org_id, conversation_id, direction, body, status, sent_by, created_at)
  VALUES (v.org_id, v.id, 'out', v_body, 'sent', auth.uid(), clock_timestamp()) RETURNING id INTO v_id;
  UPDATE conversations SET last_message_at = clock_timestamp(), unread_count = 0, status = 'open',
         assignee_id = COALESCE(assignee_id, auth.uid())
  WHERE id = v.id;
  RETURN v_id;
END $$;

-- Mark read (p_status NULL), or close / reopen.
CREATE OR REPLACE FUNCTION public.inbox_update(p_conversation_id uuid, p_status text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO force_custom_plan
AS $$
DECLARE v conversations;
BEGIN
  v := _inbox_writable(p_conversation_id);
  UPDATE conversations SET status = COALESCE(p_status, status), unread_count = 0 WHERE id = v.id;
END $$;

-- One call from the marketplace server: save the visitor's message (if any) and return the thread.
-- p_thread is a random id the marketplace makes per visitor; holding it is what lets them read the replies.
-- The first draft had no branch; drop it so a scratch database is not left with two versions.
DROP FUNCTION IF EXISTS public.marketplace_chat(text, text, text, text, text, text, text);
CREATE OR REPLACE FUNCTION public.marketplace_chat(
  p_org_slug text, p_thread text, p_message_id text DEFAULT NULL, p_name text DEFAULT NULL,
  p_phone text DEFAULT NULL, p_body text DEFAULT NULL, p_came_from text DEFAULT NULL, p_branch_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO force_custom_plan
AS $$
DECLARE v_org uuid; v_conv uuid; v_body text := btrim(COALESCE(p_body, '')); v_name text := left(btrim(COALESCE(p_name, '')), 120); v_new integer := 0;
BEGIN
  SELECT id INTO v_org FROM organizations WHERE slug = p_org_slug AND is_active AND marketplace_booking_enabled;
  IF v_org IS NULL THEN RETURN jsonb_build_object('success', false, 'error_code', 'ORG_NOT_AVAILABLE'); END IF;
  IF length(COALESCE(p_thread, '')) NOT BETWEEN 32 AND 128 THEN RETURN jsonb_build_object('success', false, 'error_code', 'BAD_THREAD'); END IF;

  IF p_branch_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM branches WHERE id = p_branch_id AND org_id = v_org AND is_active) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'BRANCH_NOT_AVAILABLE');
  END IF;

  SELECT id INTO v_conv FROM conversations
  WHERE org_id = v_org AND channel = 'marketplace' AND connection_id IS NULL AND external_thread_id = p_thread;
  -- One thread belongs to one branch (the marketplace makes a thread per branch), so a message never lands elsewhere.
  IF v_conv IS NOT NULL AND (SELECT branch_id FROM conversations WHERE id = v_conv) IS DISTINCT FROM p_branch_id THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'BAD_THREAD');
  END IF;

  IF v_body <> '' THEN
    IF length(v_body) > 2000 OR COALESCE(p_message_id, '') = '' THEN RETURN jsonb_build_object('success', false, 'error_code', 'BAD_MESSAGE'); END IF;
    IF v_conv IS NULL THEN
      IF v_name = '' OR btrim(COALESCE(p_phone, '')) = '' THEN RETURN jsonb_build_object('success', false, 'error_code', 'NAME_AND_PHONE_REQUIRED'); END IF;
      IF (SELECT count(*) FROM conversations WHERE org_id = v_org AND channel = 'marketplace' AND created_at > now() - interval '1 hour') >= 60 THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'RATE_LIMITED');
      END IF;
      -- Link an existing customer only when name and phone both match; a chat never creates a customer.
      INSERT INTO conversations (org_id, branch_id, channel, external_thread_id, contact_name, customer_id, came_from)
      VALUES (v_org, p_branch_id, 'marketplace', p_thread, v_name,
              (SELECT customer_id FROM public_find_customer_match(p_org_slug, v_name, btrim(p_phone), NULL)),
              NULLIF(left(btrim(COALESCE(p_came_from, '')), 60), ''))
      ON CONFLICT (org_id, channel, connection_id, external_thread_id) DO UPDATE SET status = 'open'
      RETURNING id INTO v_conv;
    END IF;
    IF (SELECT count(*) FROM conversation_messages WHERE conversation_id = v_conv AND direction = 'in' AND created_at > now() - interval '1 minute') >= 20 THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'RATE_LIMITED');
    END IF;
    INSERT INTO conversation_messages (org_id, conversation_id, direction, body, external_message_id, created_at)
    VALUES (v_org, v_conv, 'in', v_body, left(p_message_id, 100), clock_timestamp())
    ON CONFLICT (conversation_id, external_message_id) DO NOTHING;
    GET DIAGNOSTICS v_new = ROW_COUNT;
    IF v_new > 0 THEN
      UPDATE conversations SET unread_count = unread_count + 1, last_message_at = clock_timestamp(), status = 'open' WHERE id = v_conv;
    END IF;
  END IF;

  RETURN jsonb_build_object('success', true, 'messages', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', id, 'direction', direction, 'body', body, 'at', created_at) ORDER BY created_at)
    FROM (SELECT * FROM conversation_messages WHERE conversation_id = v_conv ORDER BY created_at DESC LIMIT 100) m), '[]'::jsonb));
END $$;

REVOKE ALL ON FUNCTION public.inbox_list(text, text, text), public._inbox_writable(uuid), public.inbox_reply(uuid, text),
  public.inbox_update(uuid, text), public.marketplace_chat(text, text, text, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_list(text, text, text), public.inbox_reply(uuid, text), public.inbox_update(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_chat(text, text, text, text, text, text, text, uuid) TO service_role;

-- Live inbox: the screen reloads when a conversation changes (RLS applies to what each user hears).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'conversations') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.conversations;
  END IF;
END $$;

-- merge_customers(): migration-297's body plus one line, so a merge keeps the customer's chats.
CREATE OR REPLACE FUNCTION public.merge_customers(p_canonical_id uuid, p_duplicate_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_role       user_role;
  v_org_can    uuid;
  v_org_dup    uuid;
  v_dup_row    jsonb;
  v_nphone     text;
  v_can_branch uuid;
BEGIN
  IF p_canonical_id = p_duplicate_id THEN
    RAISE EXCEPTION 'merge_customers: canonical and duplicate are the same customer';
  END IF;

  v_role := get_user_role();
  IF v_role NOT IN ('manager', 'admin') THEN
    RAISE EXCEPTION 'merge_customers: requires manager or admin role';
  END IF;

  SELECT org_id INTO v_org_can FROM public.customers WHERE id = p_canonical_id;
  SELECT org_id INTO v_org_dup FROM public.customers WHERE id = p_duplicate_id;

  IF v_org_can IS NULL OR v_org_dup IS NULL THEN
    RAISE EXCEPTION 'merge_customers: canonical or duplicate customer not found';
  END IF;
  IF v_org_can <> v_org_dup THEN
    RAISE EXCEPTION 'merge_customers: canonical and duplicate belong to different orgs';
  END IF;
  IF v_org_can <> get_user_org_id() THEN
    RAISE EXCEPTION 'merge_customers: not authorized for this organization';
  END IF;

  SELECT to_jsonb(c) INTO v_dup_row FROM public.customers c WHERE c.id = p_duplicate_id;
  v_nphone := public.normalize_phone_e164((v_dup_row->>'phone'));

  -- Repoint every table that references customers.id. Order doesn't matter for FK
  -- validity (none of these reference each other), but outreach_messages is CASCADE —
  -- it MUST be repointed before the delete below, or its rows for the duplicate would be
  -- silently deleted instead of preserved.
  UPDATE public.bookings SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.customer_accounts SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.customer_referral_credits SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.customer_referral_debits SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.customer_referrals SET referring_customer_id = p_canonical_id WHERE referring_customer_id = p_duplicate_id;
  UPDATE public.customer_referrals SET referred_customer_id = p_canonical_id WHERE referred_customer_id = p_duplicate_id;
  UPDATE public.memberships SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.outreach_messages SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.vouchers SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.packages SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.product_sales SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;
  UPDATE public.conversations SET customer_id = p_canonical_id WHERE customer_id = p_duplicate_id;

  -- Coalesce nullable fields onto the canonical row (extends migration-035's
  -- email/notes coalesce with gender and date_of_birth, which didn't exist in April).
  UPDATE public.customers can
     SET email         = COALESCE(can.email, dup.email),
         notes         = COALESCE(can.notes, dup.notes),
         gender        = COALESCE(can.gender, dup.gender),
         date_of_birth = COALESCE(can.date_of_birth, dup.date_of_birth)
    FROM public.customers dup
   WHERE can.id = p_canonical_id AND dup.id = p_duplicate_id;

  -- Snapshot before delete.
  INSERT INTO public.customer_merge_log (merged_id, canonical_id, org_id, nphone, merged_row)
  VALUES (p_duplicate_id, p_canonical_id, v_org_dup, v_nphone, v_dup_row);

  SELECT branch_id INTO v_can_branch FROM public.customers WHERE id = p_canonical_id;
  INSERT INTO public.audit_logs (branch_id, table_name, record_id, action_type, old_data, new_data, changed_by)
  VALUES (
    v_can_branch, 'customers', p_canonical_id, 'MERGE',
    NULL,
    jsonb_build_object('merged_customer_id', p_duplicate_id, 'merged_customer_name', v_dup_row->>'full_name', 'merged_customer_phone', v_dup_row->>'phone'),
    auth.uid()
  );

  DELETE FROM public.customers WHERE id = p_duplicate_id;

  IF EXISTS (SELECT 1 FROM public.customers WHERE id = p_duplicate_id) THEN
    RAISE EXCEPTION 'merge_customers: duplicate row % still present after delete', p_duplicate_id;
  END IF;
END;
$function$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('532', 'customer-inbox-functions')
ON CONFLICT (version) DO NOTHING;

COMMIT;
