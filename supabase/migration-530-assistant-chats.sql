-- Migration 530 (ZNLY-580; was 482 on the BoardUI branch, renumbered in ZNLY-566): save Assistant chats so the Assistant can list, reopen and search past chats.
-- One row per chat; messages are a JSON array [{role, content, at}] because a chat is always read and written whole.
-- Own rows only: a user sees and writes just their own chats, inside their own org. branch_id is the branch the chat
-- was started on (null for the admin's Overall view).
-- Idempotent. Applied: local 2026-12-08 / stage <pending> / prod <pending>.

BEGIN;

CREATE TABLE IF NOT EXISTS public.assistant_chats (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  branch_id   uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  title       text NOT NULL DEFAULT 'New chat',
  messages    jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(messages) = 'array'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Search box text: PostgREST filters cannot cast jsonb to text, so keep a plain text copy (title + messages).
ALTER TABLE public.assistant_chats
  ADD COLUMN IF NOT EXISTS search_text text GENERATED ALWAYS AS (title || ' ' || messages::text) STORED;

-- The list is always "my chats, newest first".
CREATE INDEX IF NOT EXISTS assistant_chats_user_updated_idx
  ON public.assistant_chats (user_id, updated_at DESC);

ALTER TABLE public.assistant_chats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS assistant_chats_own ON public.assistant_chats;
CREATE POLICY assistant_chats_own ON public.assistant_chats
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()) AND org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND org_id = (SELECT public.get_user_org_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.assistant_chats TO authenticated;

-- A view-only login may not write chats (rule from migration 5xx: every public table is guarded by refuse_view_only or listed in view_only_exemptions()).
CREATE OR REPLACE TRIGGER "_00_view_only" BEFORE INSERT OR UPDATE OR DELETE ON public.assistant_chats FOR EACH ROW EXECUTE FUNCTION public.refuse_view_only();

INSERT INTO public.schema_migrations (version, name)
VALUES ('530', 'assistant-chats')
ON CONFLICT (version) DO NOTHING;

COMMIT;
