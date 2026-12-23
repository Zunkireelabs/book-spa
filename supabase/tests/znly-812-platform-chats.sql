-- ZNLY-812 / migration 535: platform admin's read-only record of the marketplace assistant chats. Scratch or local database only.
-- Needs migrations 531-536. Everything is rolled back.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO organizations (id, name, code, slug, settings)
VALUES ('83500000-0000-0000-0000-00000000000a', 'ZZ835 Spa', 'ZZ835', 'zz835-spa', '{}'::jsonb);
INSERT INTO branches (id, name, org_id) VALUES ('83500000-0000-0000-0000-0000000000a1', 'ZZ835 Main', '83500000-0000-0000-0000-00000000000a');
INSERT INTO auth.users (id, email) VALUES
  ('83500000-0000-0000-0000-0000000000f1', 'zz835-platform@example.test'),
  ('83500000-0000-0000-0000-0000000000f2', 'zz835-staff@example.test');
INSERT INTO platform_admins (user_id) VALUES ('83500000-0000-0000-0000-0000000000f1');

DO $$
DECLARE r jsonb; v_rows jsonb; n int;
BEGIN
  -- Anonymous chat, no business yet.
  r := marketplace_assistant_log('zz835-chat-one', 'zz835-m1', 'Any spa open late?', 'Yes, two near you.');
  ASSERT r->>'success' = 'true', r::text;
  -- Sent again (visitor picked a business and gave details): fills in, never a second row.
  PERFORM marketplace_assistant_log('zz835-chat-one', 'zz835-m1', 'Any spa open late?', 'Yes, two near you.', 'Sita', '+9779800000835', NULL, 'zz835-spa', '83500000-0000-0000-0000-0000000000a1');
  SELECT count(*) INTO n FROM platform_assistant_exchanges WHERE chat_id = 'zz835-chat-one';
  ASSERT n = 1, 'resend made a second row';
  ASSERT (SELECT name = 'Sita' AND org_id IS NOT NULL AND branch_id IS NOT NULL FROM platform_assistant_exchanges WHERE exchange_id = 'zz835-m1'), 'details not filled in';
  -- A later exchange without details keeps the earlier ones; a branch outside the org is dropped; an unknown slug is no business.
  PERFORM marketplace_assistant_log('zz835-chat-one', 'zz835-m2', 'Price?', 'NPR 2,500.', NULL, NULL, NULL, 'zz835-spa', gen_random_uuid());
  ASSERT (SELECT branch_id IS NULL AND org_id IS NOT NULL FROM platform_assistant_exchanges WHERE exchange_id = 'zz835-m2'), 'foreign branch kept';
  PERFORM marketplace_assistant_log('zz835-chat-two', 'zz835-m3', 'Hello', 'Hi!', NULL, NULL, NULL, 'no-such-org');
  ASSERT (SELECT org_id IS NULL FROM platform_assistant_exchanges WHERE exchange_id = 'zz835-m3'), 'unknown org stored';
  -- Bad input.
  ASSERT marketplace_assistant_log('short', 'x', 'q', 'a')->>'error_code' = 'BAD_THREAD';
  ASSERT marketplace_assistant_log('zz835-chat-two', 'zz835-m4', '  ', 'a')->>'error_code' = 'BAD_MESSAGE';
  -- 90-day cleanup.
  INSERT INTO platform_assistant_exchanges (chat_id, exchange_id, question, answer, created_at) VALUES ('zz835-chat-old', 'zz835-old', 'q', 'a', now() - interval '91 days');
  PERFORM marketplace_assistant_log('zz835-chat-two', 'zz835-m5', 'Again', 'Sure.');
  ASSERT NOT EXISTS (SELECT 1 FROM platform_assistant_exchanges WHERE exchange_id = 'zz835-old'), 'old chat not removed';
END $$;

-- Only the service role may write.
DO $$ BEGIN
  ASSERT NOT has_function_privilege('authenticated', 'public.marketplace_assistant_log(text, text, text, text, text, text, text, text, uuid)', 'EXECUTE');
  ASSERT NOT has_function_privilege('anon', 'public.marketplace_assistant_log(text, text, text, text, text, text, text, text, uuid)', 'EXECUTE');
  ASSERT NOT has_table_privilege('authenticated', 'public.platform_assistant_exchanges', 'INSERT');
END $$;

-- Staff (not a platform admin): sees nothing, the list refuses.
SELECT set_config('request.jwt.claims', '{"sub":"83500000-0000-0000-0000-0000000000f2","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM platform_assistant_exchanges) = 0, 'staff can read the record';
  BEGIN PERFORM platform_assistant_chats(current_date - 1, current_date + 1); ASSERT false, 'staff got the list';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- Platform admin: one row per chat, latest details, the business, filters.
SELECT set_config('request.jwt.claims', '{"sub":"83500000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE d jsonb; one jsonb; today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
BEGIN
  d := platform_assistant_chats(today, today, 'zz835');
  ASSERT (d->>'total')::int = 0, 'search hit nothing expected: ' || d::text;
  d := platform_assistant_chats(today, today);
  SELECT x INTO one FROM jsonb_array_elements(d->'rows') x WHERE x->>'chat_id' = 'zz835-chat-one';
  ASSERT one->>'name' = 'Sita' AND one->>'phone' = '+9779800000835' AND (one->>'exchanges')::int = 2, one::text;
  ASSERT one->'businesses'->0->>'name' = 'ZZ835 Spa', one::text;
  ASSERT one->>'first_question' = 'Any spa open late?';
  d := platform_assistant_chats(today, today, 'sita');
  ASSERT (d->>'total')::int = 1, d::text;
  d := platform_assistant_chats(today, today, NULL, true);
  ASSERT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d->'rows') x WHERE x->>'chat_id' = 'zz835-chat-two'), 'no-details chat shown';
  d := platform_assistant_chats(today, today, NULL, false, '83500000-0000-0000-0000-00000000000a');
  ASSERT (d->>'total')::int = 1, d::text;
  d := platform_assistant_chats(today - 30, today - 1);
  ASSERT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d->'rows') x WHERE x->>'chat_id' LIKE 'zz835-%'), 'date range ignored';
  ASSERT (SELECT count(*) FROM platform_assistant_exchanges WHERE chat_id = 'zz835-chat-one') = 2, 'admin cannot read the thread';
END $$;

-- Migration 536: close, reopen, tags, status filter. A new message reopens a closed chat.
DO $$
DECLARE d jsonb; one jsonb; today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
BEGIN
  ASSERT platform_assistant_chat_update('no-such-chat-xx', true)->>'error_code' = 'NOT_FOUND';
  ASSERT (platform_assistant_chat_update('zz835-chat-one', true, ARRAY[' VIP ', 'vip', 'Follow up'])->>'success')::boolean;
  d := platform_assistant_chats(today, today, NULL, false, NULL, 500, 'closed');
  SELECT x INTO one FROM jsonb_array_elements(d->'rows') x WHERE x->>'chat_id' = 'zz835-chat-one';
  ASSERT one->>'status' = 'closed' AND one->'tags' = '["vip", "follow up"]'::jsonb, one::text;
  ASSERT (d->>'closed')::int >= 1 AND d->'tags' @> '["vip"]'::jsonb, d::text;
  d := platform_assistant_chats(today, today, NULL, false, NULL, 500, 'open', 'vip');
  ASSERT (d->>'total')::int = 0, 'closed chat shown as open';
END $$;
RESET ROLE;
SELECT marketplace_assistant_log('zz835-chat-one', 'zz835-m6', 'One more thing', 'Sure.');
SELECT set_config('request.jwt.claims', '{"sub":"83500000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE d jsonb; today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
BEGIN
  d := platform_assistant_chats(today, today, NULL, false, NULL, 500, 'open', 'vip');
  ASSERT (d->>'total')::int = 1, 'new message did not reopen the chat';
  ASSERT platform_assistant_chat_update('zz835-chat-one', NULL, ARRAY(SELECT 't' || g FROM generate_series(1, 11) g))->>'error_code' = 'BAD_TAGS';
END $$;
RESET ROLE;

\echo 'znly-812 platform chats: all checks passed'
ROLLBACK;
