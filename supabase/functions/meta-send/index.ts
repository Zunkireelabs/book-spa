// Sends a staff reply to Messenger, Instagram or WhatsApp (ZNLY-812). Who may reply is decided by inbox_reply() running
// as the caller; only then is the Page token read and the message sent. Meta refuses free replies after 24 hours.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getServiceKey } from '../_shared/serviceKey.ts';
import { cors, reply } from '../_shared/http.ts';
import { GRAPH } from '../_shared/meta.ts';

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ ok: false, error: 'Method not allowed' }, 405);
  const url = Deno.env.get('SUPABASE_URL')!;
  const body = await req.json().catch(() => ({}));
  if (!body.conversation_id || typeof body.body !== 'string') return reply({ ok: false, error: 'BAD_MESSAGE' }, 400);

  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false }, global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: messageId, error } = await asUser.rpc('inbox_reply', { p_conversation_id: body.conversation_id, p_body: body.body });
  if (error) return reply({ ok: false, error: error.message });

  const db = createClient(url, getServiceKey()!, { auth: { persistSession: false } });
  let failure = '';
  let sentId: string | null = null;
  try {
    const { data: c } = await db.from('conversations').select('channel, external_thread_id, connection_id, channel_connections(external_account_id)').eq('id', body.conversation_id).single();
    const { data: t } = await db.from('channel_tokens').select('access_token').eq('connection_id', c!.connection_id).single();
    const wa = c!.channel === 'whatsapp';
    const text = body.body.trim();
    const account = (c as any).channel_connections.external_account_id;
    const res = await fetch(wa ? `${GRAPH}/${encodeURIComponent(account)}/messages` : `${GRAPH}/me/messages`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t!.access_token}` },
      body: JSON.stringify(wa
        ? { messaging_product: 'whatsapp', to: c!.external_thread_id, type: 'text', text: { body: text } }
        : { recipient: { id: c!.external_thread_id }, messaging_type: 'RESPONSE', message: { text } }),
    });
    const data = await res.json();
    if (!res.ok || data.error) failure = data.error?.message ?? `Meta returned ${res.status}`;
    else sentId = data.message_id ?? data.messages?.[0]?.id ?? null;
  } catch (e) {
    failure = (e as Error).message;
  }
  await db.from('conversation_messages')
    .update(failure ? { status: 'failed', error: failure.slice(0, 500) } : { status: 'sent', external_message_id: sentId })
    .eq('id', messageId);
  // The failed message stays in the chat marked "Not sent".
  if (failure) console.error('meta send failed:', failure);
  return reply(failure ? { ok: false, error: 'META_REFUSED' } : { ok: true });
});
