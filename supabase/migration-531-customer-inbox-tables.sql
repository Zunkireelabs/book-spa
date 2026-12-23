-- Migration 531 (ZNLY-812): customer inbox tables with tenant isolation.
-- Connected accounts, conversations and messages. Every cross-table link carries org_id, so a row can never point at
-- another org's data. Signed-in users may only read; all writes will come from server functions (service role).
-- No access tokens here: they arrive with the connect flow and stay out of any table a browser can read.
-- Idempotent. Applied: stage <pending> / prod <pending>.

BEGIN;

-- Targets for the (id, org_id) foreign keys below.
CREATE UNIQUE INDEX IF NOT EXISTS customers_id_org_uidx ON public.customers (id, org_id);
CREATE UNIQUE INDEX IF NOT EXISTS branches_id_org_uidx ON public.branches (id, org_id);
CREATE UNIQUE INDEX IF NOT EXISTS users_id_org_uidx ON public.users (id, org_id);

CREATE TABLE IF NOT EXISTS public.channel_connections (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  branch_id           uuid,
  channel             text NOT NULL CHECK (channel IN ('marketplace', 'website', 'whatsapp', 'instagram', 'facebook')),
  external_account_id text NOT NULL CHECK (external_account_id <> ''),
  display_name        text,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disconnected')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id, channel),
  FOREIGN KEY (branch_id, org_id) REFERENCES public.branches (id, org_id) ON DELETE SET NULL (branch_id)
);

-- One Page / Instagram account / number is live on one org only, so an incoming message has one owner.
CREATE UNIQUE INDEX IF NOT EXISTS channel_connections_account_uidx
  ON public.channel_connections (channel, external_account_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.conversations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id             uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  connection_id      uuid,            -- NULL for our own marketplace / website chat
  branch_id          uuid,
  customer_id        uuid,
  assignee_id        uuid,
  channel            text NOT NULL CHECK (channel IN ('marketplace', 'website', 'whatsapp', 'instagram', 'facebook')),
  external_thread_id text NOT NULL CHECK (external_thread_id <> ''),
  contact_name       text,
  came_from          text,
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  unread_count       integer NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  last_message_at    timestamptz NOT NULL DEFAULT now(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id),
  UNIQUE NULLS NOT DISTINCT (org_id, channel, connection_id, external_thread_id),
  -- Connections are disconnected, not deleted, so no ON DELETE action.
  FOREIGN KEY (connection_id, org_id, channel) REFERENCES public.channel_connections (id, org_id, channel),
  FOREIGN KEY (branch_id, org_id) REFERENCES public.branches (id, org_id) ON DELETE SET NULL (branch_id),
  FOREIGN KEY (customer_id, org_id) REFERENCES public.customers (id, org_id) ON DELETE SET NULL (customer_id),
  FOREIGN KEY (assignee_id, org_id) REFERENCES public.users (id, org_id) ON DELETE SET NULL (assignee_id)
);

CREATE INDEX IF NOT EXISTS conversations_list_idx
  ON public.conversations (org_id, status, last_message_at DESC);

CREATE TABLE IF NOT EXISTS public.conversation_messages (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  conversation_id     uuid NOT NULL,
  direction           text NOT NULL CHECK (direction IN ('in', 'out')),
  body                text NOT NULL DEFAULT '',
  attachments         jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(attachments) = 'array'),
  external_message_id text,            -- the channel's own id: a repeated webhook is not saved twice
  status              text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'queued', 'sent', 'delivered', 'failed')),
  error               text,
  sent_by             uuid,            -- NULL for incoming and automatic replies
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, external_message_id),
  FOREIGN KEY (conversation_id, org_id) REFERENCES public.conversations (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (sent_by, org_id) REFERENCES public.users (id, org_id) ON DELETE SET NULL (sent_by)
);

CREATE INDEX IF NOT EXISTS conversation_messages_thread_idx
  ON public.conversation_messages (conversation_id, created_at);

ALTER TABLE public.channel_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.channel_connections, public.conversations, public.conversation_messages FROM anon, authenticated;
GRANT SELECT ON public.channel_connections, public.conversations, public.conversation_messages TO authenticated;

DROP POLICY IF EXISTS channel_connections_read ON public.channel_connections;
CREATE POLICY channel_connections_read ON public.channel_connections
  FOR SELECT TO authenticated
  USING (org_id = (SELECT public.get_user_org_id())
         AND (SELECT public.get_user_role()) IN ('manager', 'admin'));

-- Own org; admins see every branch, others their branches plus chats not yet routed to a branch.
-- Staff who may not see customer details see no chats.
DROP POLICY IF EXISTS conversations_read ON public.conversations;
CREATE POLICY conversations_read ON public.conversations
  FOR SELECT TO authenticated
  USING (org_id = (SELECT public.get_user_org_id())
         AND NOT (SELECT public.is_own_bookings_only())
         AND NOT (SELECT public.caller_hides_details())
         -- ZNLY-812: customer messages are for admins and managers only, for now.
         AND (SELECT public.get_user_role()) IN ('admin', 'admin_viewer', 'manager')
         AND (branch_id IS NULL
              OR (SELECT public.get_user_role()) IN ('admin', 'admin_viewer')
              OR branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])));

-- A message is visible exactly when its conversation is (the subquery runs under the policy above).
DROP POLICY IF EXISTS conversation_messages_read ON public.conversation_messages;
CREATE POLICY conversation_messages_read ON public.conversation_messages
  FOR SELECT TO authenticated
  USING (org_id = (SELECT public.get_user_org_id())
         AND EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = conversation_id));

INSERT INTO public.schema_migrations (version, name)
VALUES ('531', 'customer-inbox-tables')
ON CONFLICT (version) DO NOTHING;

COMMIT;
