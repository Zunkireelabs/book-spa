// Meta calls this for Messenger, Instagram and WhatsApp messages (ZNLY-812). Public URL: every POST is checked against the
// app secret. The spa is found from the connected account id, in public.meta_receive().
// Secrets: META_APP_SECRET, META_VERIFY_TOKEN.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getServiceKey } from '../_shared/serviceKey.ts';
import { GRAPH, failedSends, parseEvents, verifySignature } from '../_shared/meta.ts';

Deno.serve(async (req: Request): Promise<Response> => {
  const url = new URL(req.url);
  if (req.method === 'GET') {
    const token = Deno.env.get('META_VERIFY_TOKEN');
    const ok = token && url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === token;
    return ok ? new Response(url.searchParams.get('hub.challenge') ?? '') : new Response('Forbidden', { status: 403 });
  }
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const raw = await req.text();
  if (!(await verifySignature(raw, req.headers.get('x-hub-signature-256'), Deno.env.get('META_APP_SECRET') ?? ''))) {
    return new Response('Bad signature', { status: 401 });
  }
  const db = createClient(Deno.env.get('SUPABASE_URL')!, getServiceKey()!, { auth: { persistSession: false } });

  const payload = JSON.parse(raw);
  for (const f of failedSends(payload)) {
    await db.from('conversation_messages').update({ status: 'failed', error: f.error.slice(0, 500) })
      .eq('external_message_id', f.messageId).eq('direction', 'out');
  }
  for (const m of parseEvents(payload)) {
    const { data, error } = await db.rpc('meta_receive', {
      p_channel: m.channel, p_account_id: m.accountId, p_thread: m.threadId,
      p_message_id: m.messageId, p_body: m.body, p_attachments: m.attachments, p_direction: m.direction,
    });
    // A non-200 makes Meta deliver again; saved messages are not doubled.
    if (error) {
      console.error('meta_receive error:', error.message);
      return new Response('Retry', { status: 500 });
    }
    if (data?.needs_name && m.name) {
      await db.from('conversations').update({ contact_name: m.name.slice(0, 120) }).eq('id', data.conversation_id);
    } else if (data?.needs_name && m.channel !== 'whatsapp') {
      // Best effort: a chat without a name shows as "Visitor".
      try {
        const { data: t } = await db.from('channel_tokens').select('access_token').eq('connection_id', data.connection_id).single();
        const fields = m.channel === 'instagram' ? 'name,username' : 'name';
        const p = await (await fetch(`${GRAPH}/${encodeURIComponent(m.threadId)}?fields=${fields}&access_token=${encodeURIComponent(t!.access_token)}`)).json();
        const name = p.name || p.username;
        if (name) await db.from('conversations').update({ contact_name: String(name).slice(0, 120) }).eq('id', data.conversation_id);
      } catch (e) {
        console.error('name lookup failed:', (e as Error).message);
      }
    }
  }
  return new Response('OK');
});
