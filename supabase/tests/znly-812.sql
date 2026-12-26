-- ZNLY-812: two orgs cannot see, write or link into each other's inbox. Scratch or local database only.
-- Needs migrations 531 and 532. Everything is rolled back.
\set ON_ERROR_STOP on
BEGIN;
-- Org A (a) and org B (b): one admin and one manager each (the manager is on branch 1; org A also has branch 2).
INSERT INTO organizations (id, name, code, slug, settings)
SELECT ('81200000-0000-0000-0000-00000000000' || o)::uuid, 'ZZ812 ' || o, 'ZZ812' || o, 'zz812-' || o, '{}'::jsonb FROM unnest(ARRAY['a','b']) o;
INSERT INTO branches (id, name, org_id)
SELECT ('81200000-0000-0000-0000-0000000000' || o || n)::uuid, 'ZZ812 ' || o || n, ('81200000-0000-0000-0000-00000000000' || o)::uuid
FROM (VALUES ('a', 1), ('a', 2), ('b', 1)) v(o, n);
INSERT INTO auth.users (id, email)
SELECT ('81200000-0000-0000-0000-000000000' || o || n || '0')::uuid, 'zz812-' || o || n || '@example.test'
FROM unnest(ARRAY['a','b']) o, unnest(ARRAY[1,2]) n;
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access)
SELECT ('81200000-0000-0000-0000-000000000' || o || n || '0')::uuid, 'zz812-' || o || n || '@example.test', 'ZZ812 ' || o || n,
       (CASE n WHEN 1 THEN 'admin' ELSE 'manager' END)::user_role,
       ('81200000-0000-0000-0000-0000000000' || o || '1')::uuid, ('81200000-0000-0000-0000-00000000000' || o)::uuid, 'email'
FROM unnest(ARRAY['a','b']) o, unnest(ARRAY[1,2]) n;
INSERT INTO customers (id, full_name, phone, branch_id, org_id)
VALUES ('81200000-0000-0000-0000-0000000000cb', 'ZZ812 B cust', '9800000812', '81200000-0000-0000-0000-0000000000b1', '81200000-0000-0000-0000-00000000000b');

INSERT INTO channel_connections (id, org_id, channel, external_account_id) VALUES
  ('81200000-0000-0000-0000-00000000cc0a', '81200000-0000-0000-0000-00000000000a', 'facebook', 'zz812-page-a'),
  ('81200000-0000-0000-0000-00000000cc0b', '81200000-0000-0000-0000-00000000000b', 'facebook', 'zz812-page-b');
INSERT INTO conversations (id, org_id, channel, external_thread_id, branch_id) VALUES
  ('81200000-0000-0000-0000-0000000d000a', '81200000-0000-0000-0000-00000000000a', 'marketplace', 't1', '81200000-0000-0000-0000-0000000000a1'),
  ('81200000-0000-0000-0000-0000000d002a', '81200000-0000-0000-0000-00000000000a', 'marketplace', 't2', '81200000-0000-0000-0000-0000000000a2'),
  ('81200000-0000-0000-0000-0000000d000b', '81200000-0000-0000-0000-00000000000b', 'marketplace', 't1', '81200000-0000-0000-0000-0000000000b1');
INSERT INTO conversation_messages (org_id, conversation_id, direction, body)
SELECT org_id, id, 'in', 'hello' FROM conversations WHERE external_thread_id IN ('t1', 't2') AND org_id::text LIKE '81200000-%';

-- Cross-org and duplicate links are refused even for the server.
DO $$
DECLARE sql text;
BEGIN
  FOREACH sql IN ARRAY ARRAY[
    -- org B takes org A's Page
    $q$INSERT INTO channel_connections (org_id, channel, external_account_id) VALUES ('81200000-0000-0000-0000-00000000000b', 'facebook', 'zz812-page-a')$q$,
    -- org A conversation on org B's connection, customer, staff member
    $q$INSERT INTO conversations (org_id, channel, external_thread_id, connection_id) VALUES ('81200000-0000-0000-0000-00000000000a', 'facebook', 'x', '81200000-0000-0000-0000-00000000cc0b')$q$,
    $q$UPDATE conversations SET customer_id = '81200000-0000-0000-0000-0000000000cb' WHERE id = '81200000-0000-0000-0000-0000000d000a'$q$,
    $q$UPDATE conversations SET assignee_id = '81200000-0000-0000-0000-000000000b10' WHERE id = '81200000-0000-0000-0000-0000000d000a'$q$,
    -- org A message inside org B's conversation
    $q$INSERT INTO conversation_messages (org_id, conversation_id, direction) VALUES ('81200000-0000-0000-0000-00000000000a', '81200000-0000-0000-0000-0000000d000b', 'out')$q$,
    -- the same marketplace thread twice
    $q$INSERT INTO conversations (org_id, channel, external_thread_id) VALUES ('81200000-0000-0000-0000-00000000000a', 'marketplace', 't1')$q$
  ] LOOP
    BEGIN
      EXECUTE sql;
      RAISE EXCEPTION 'allowed: %', sql;
    EXCEPTION WHEN unique_violation OR foreign_key_violation THEN NULL;
    END;
  END LOOP;
END $$;

-- What each signed-in user reads, and that none of them can write.
DO $$
DECLARE r record; chats int; msgs int; conns int; sql text;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('a1', 2, 1), ('a2', 1, 1), ('b1', 1, 1)) v(who, chats, conns) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '81200000-0000-0000-0000-000000000' || r.who || '0', 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO chats FROM conversations;
    SELECT count(*) INTO msgs FROM conversation_messages;
    SELECT count(*) INTO conns FROM channel_connections;
    ASSERT chats = r.chats AND msgs = r.chats AND conns = r.conns, format('%s reads %s chats, %s messages, %s connections', r.who, chats, msgs, conns);
    FOREACH sql IN ARRAY ARRAY['UPDATE conversations SET status = ''closed''', 'DELETE FROM conversation_messages', 'DELETE FROM channel_connections'] LOOP
      BEGIN
        EXECUTE sql;
        RAISE EXCEPTION '% may run: %', r.who, sql;
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
    END LOOP;
    RESET ROLE;
  END LOOP;

  SET LOCAL ROLE anon;
  BEGIN
    PERFORM 1 FROM conversations;
    RAISE EXCEPTION 'anon reads conversations';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
END $$;

-- Migration 532: the marketplace chat lands in the right org; replies stay inside it.
UPDATE organizations SET marketplace_booking_enabled = (id = '81200000-0000-0000-0000-00000000000a') WHERE id::text LIKE '81200000-%';
DO $$
DECLARE r jsonb; conv uuid; n int; thread text := repeat('z', 40);
BEGIN
  r := marketplace_chat('zz812-a', thread, 'm1', 'Visitor', '9800000999', 'Hi', 'facebook');
  ASSERT (r->>'success')::boolean AND jsonb_array_length(r->'messages') = 1, 'first message: ' || r::text;
  r := marketplace_chat('zz812-a', thread, 'm1', 'Visitor', '9800000999', 'Hi');
  ASSERT jsonb_array_length(r->'messages') = 1, 'a repeat is saved once';
  ASSERT marketplace_chat('zz812-b', thread, 'm2', 'V', '98', 'Hi')->>'error_code' = 'ORG_NOT_AVAILABLE', 'org not on marketplace';
  ASSERT marketplace_chat('zz812-a', 'short')->>'error_code' = 'BAD_THREAD', 'short thread id';
  -- A branch's chat is stored on that branch; another org's branch and a reused thread are refused.
  r := marketplace_chat('zz812-a', repeat('b', 32), 'm3', 'Visitor', '9800000998', 'Hi', NULL, '81200000-0000-0000-0000-0000000000a2');
  ASSERT (SELECT branch_id FROM conversations WHERE external_thread_id = repeat('b', 32)) = '81200000-0000-0000-0000-0000000000a2', 'branch not stored';
  ASSERT marketplace_chat('zz812-a', repeat('b', 32), 'm4', 'Visitor', '9800000998', 'Hi', NULL, '81200000-0000-0000-0000-0000000000a1')->>'error_code' = 'BAD_THREAD', 'thread moved branch';
  ASSERT marketplace_chat('zz812-a', repeat('c', 32), 'm5', 'V', '98', 'Hi', NULL, '81200000-0000-0000-0000-0000000000b1')->>'error_code' = 'BRANCH_NOT_AVAILABLE', 'other org branch';
  SELECT id INTO conv FROM conversations WHERE external_thread_id = thread;
  ASSERT (SELECT unread_count = 1 AND came_from = 'facebook' AND org_id::text LIKE '%00a' FROM conversations WHERE id = conv), 'saved on org A';

  PERFORM set_config('request.jwt.claims', '{"sub":"81200000-0000-0000-0000-000000000b10","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM inbox_list('open') WHERE id = conv;
  ASSERT n = 0, 'org B lists org A chat';
  BEGIN PERFORM inbox_reply(conv, 'x'); RAISE EXCEPTION 'org B replied';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'CONVERSATION_NOT_FOUND', SQLERRM; END;
  BEGIN PERFORM inbox_update(conv, 'closed'); RAISE EXCEPTION 'org B closed';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'CONVERSATION_NOT_FOUND', SQLERRM; END;
  BEGIN PERFORM marketplace_chat('zz812-a', thread); RAISE EXCEPTION 'staff ran marketplace_chat';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM set_config('request.jwt.claims', '{"sub":"81200000-0000-0000-0000-000000000a10","role":"authenticated"}', true);
  SELECT count(*) INTO n FROM inbox_list('open', 'marketplace', 'visi') WHERE id = conv AND last_body = 'Hi';
  ASSERT n = 1, 'org A lists it';
  PERFORM inbox_reply(conv, 'Hello');
  PERFORM inbox_update(conv, 'closed');
  RESET ROLE;
  r := marketplace_chat('zz812-a', thread);
  ASSERT r->'messages'->1->>'body' = 'Hello', 'visitor reads the reply: ' || r::text;
END $$;
-- Merging two customers moves the chat to the one that stays.
INSERT INTO customers (id, full_name, phone, branch_id, org_id)
SELECT ('81200000-0000-0000-0000-0000000000c' || n)::uuid, 'ZZ812 A cust ' || n, '980000081' || n,
       '81200000-0000-0000-0000-0000000000a1', '81200000-0000-0000-0000-00000000000a' FROM generate_series(1, 2) n;
UPDATE conversations SET customer_id = '81200000-0000-0000-0000-0000000000c2' WHERE id = '81200000-0000-0000-0000-0000000d000a';
DO $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"81200000-0000-0000-0000-000000000a10","role":"authenticated"}', true);
  PERFORM merge_customers('81200000-0000-0000-0000-0000000000c1', '81200000-0000-0000-0000-0000000000c2');
  ASSERT (SELECT customer_id = '81200000-0000-0000-0000-0000000000c1' FROM conversations WHERE id = '81200000-0000-0000-0000-0000000d000a'), 'merge keeps the chat';
END $$;
\echo 812 PASSED
ROLLBACK;

-- Migration 533: a Page belongs to one org, its messages land there, and only the server touches tokens.
BEGIN;
INSERT INTO organizations (id, name, code, slug, settings)
SELECT ('81300000-0000-0000-0000-00000000000' || o)::uuid, 'ZZ813 ' || o, 'ZZ813' || o, 'zz813-' || o, '{}'::jsonb FROM unnest(ARRAY['a','b']) o;
DO $$
DECLARE a uuid := '81300000-0000-0000-0000-00000000000a'; b uuid := '81300000-0000-0000-0000-00000000000b'; r jsonb; sql text;
BEGIN
  ASSERT meta_connect(a, 'facebook', 'zz813-page', 'Page', 'token-a') = 'OK', 'connect';
  ASSERT meta_connect(b, 'facebook', 'zz813-page', 'Page', 'token-b') = 'IN_USE', 'org B takes a live Page';
  r := meta_receive('facebook', 'zz813-page', 'c1', 'mid1', 'Hi');
  ASSERT (r->>'saved')::boolean AND (r->>'needs_name')::boolean, r::text;
  ASSERT NOT (meta_receive('facebook', 'zz813-page', 'c1', 'mid1', 'Hi')->>'saved')::boolean, 'a repeat is saved once';
  ASSERT NOT (meta_receive('facebook', 'zz813-unknown', 'c1', 'mid2', 'Hi')->>'saved')::boolean, 'unknown Page';
  ASSERT (SELECT count(*) = 1 AND bool_and(org_id = a AND unread_count = 1) FROM conversations WHERE external_thread_id = 'c1' AND org_id IN (a, b)), 'on org A only';
  FOR sql IN SELECT unnest(ARRAY['SELECT * FROM channel_tokens', 'SELECT meta_receive(''facebook'',''x'',''y'',''z'',''w'')']) LOOP
    SET LOCAL ROLE authenticated;
    BEGIN EXECUTE sql; RAISE EXCEPTION 'allowed: %', sql; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
  END LOOP;
END $$;
-- A reply from Meta's apps is saved as ours, our own echo is not doubled, and only the owning admin disconnects.
DO $$
DECLARE a uuid := '81300000-0000-0000-0000-00000000000a'; conv uuid; page uuid;
BEGIN
  SELECT id INTO page FROM channel_connections WHERE external_account_id = 'zz813-page';
  SELECT id INTO conv FROM conversations WHERE external_thread_id = 'c1' AND org_id = a;
  ASSERT (meta_receive('facebook', 'zz813-page', 'c1', 'mid3', 'From the app', '[]', 'out')->>'saved')::boolean, 'echo saved';
  ASSERT (SELECT unread_count = 0 FROM conversations WHERE id = conv), 'our reply clears unread';
  INSERT INTO conversation_messages (org_id, conversation_id, direction, body, status) VALUES (a, conv, 'out', 'From Zennly', 'queued');
  ASSERT NOT (meta_receive('facebook', 'zz813-page', 'c1', 'mid4', 'From Zennly', '[]', 'out')->>'saved')::boolean, 'own echo skipped';
  BEGIN PERFORM inbox_disconnect(page); RAISE EXCEPTION 'no user disconnected';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM = 'CONNECTION_NOT_FOUND', SQLERRM; END;
END $$;
-- The assistant's copy: saved once per exchange, read-only for staff, never into a customer's own thread.
DO $$
DECLARE a uuid := '81300000-0000-0000-0000-00000000000a'; t text := repeat('a', 40); conv uuid; r jsonb;
BEGIN
  UPDATE organizations SET marketplace_booking_enabled = true, is_active = true WHERE id = a;
  r := marketplace_assistant_copy('zz813-a', t, 'x1', 'Is there parking?', 'Yes, behind the shop.', 'Sabin', '9800000813');
  ASSERT (r->>'saved')::boolean, r::text;
  ASSERT NOT (marketplace_assistant_copy('zz813-a', t, 'x1', 'Is there parking?', 'Yes, behind the shop.', 'Sabin', '9800000813')->>'saved')::boolean, 'a repeat is saved once';
  SELECT id INTO conv FROM conversations WHERE external_thread_id = t AND org_id = a;
  ASSERT (SELECT count(*) = 2 AND count(*) FILTER (WHERE direction = 'out' AND sent_by IS NULL) = 1 FROM conversation_messages WHERE conversation_id = conv), 'one question, one answer';
  ASSERT (SELECT came_from = 'assistant-chat' AND unread_count = 1 AND contact_name = 'Sabin' FROM conversations WHERE id = conv), 'marked, named, unread';
  ASSERT marketplace_assistant_copy('zz813-a', repeat('c', 40), 'x4', 'q', 'a', '', '')->>'error_code' = 'NAME_AND_PHONE_REQUIRED', 'a new chat needs name and phone';
  ASSERT marketplace_assistant_copy('zz813-a', 't1', 'x2', 'q', 'a', 'S', '9800000813')->>'error_code' = 'BAD_THREAD', 'short thread';
  INSERT INTO conversations (org_id, channel, external_thread_id, came_from) VALUES (a, 'marketplace', repeat('b', 40), 'facebook');
  ASSERT marketplace_assistant_copy('zz813-a', repeat('b', 40), 'x3', 'q', 'a', 'S', '9800000813')->>'error_code' = 'BAD_THREAD', 'not into a customer thread';
END $$;
\echo 812 META PASSED
ROLLBACK;
