// Pure Meta helpers (ZNLY-812). Web Crypto only, so Vitest can test them (meta.test.ts).
import { timingSafeEqual } from './marketplace.ts';

export const GRAPH = 'https://graph.facebook.com';

async function hmacHex(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** X-Hub-Signature-256 check over the raw body exactly as received. */
export async function verifySignature(body: string, header: string | null, secret: string): Promise<boolean> {
  if (!secret || !header) return false;
  return timingSafeEqual(header, `sha256=${await hmacHex(secret, body)}`);
}

/** The login `state`: ties the Meta sign-in to the Zennly user who started it, for 10 minutes. */
export async function signState(userId: string, secret: string, now = Date.now()): Promise<string> {
  const data = `${userId}.${now + 600_000}`;
  return `${data}.${await hmacHex(secret, `state:${data}`)}`;
}
export async function checkState(state: string, userId: string, secret: string, now = Date.now()): Promise<boolean> {
  const [uid, exp, sig] = state.split('.');
  if (!sig || uid !== userId || !(Number(exp) > now)) return false;
  return timingSafeEqual(sig, await hmacHex(secret, `state:${uid}.${exp}`));
}

export interface Incoming {
  channel: 'facebook' | 'instagram' | 'whatsapp';
  direction: 'in' | 'out';
  name?: string;
  accountId: string;
  threadId: string;
  messageId: string;
  body: string;
  attachments: { type: string; url: string | null }[];
}

/** WhatsApp Cloud API: messages arrive under entry.changes, keyed by the business phone number id. */
function parseWhatsApp(payload: any): Incoming[] {
  const out: Incoming[] = [];
  for (const entry of payload.entry ?? []) {
    for (const { value: v } of entry.changes ?? []) {
      for (const m of v?.messages ?? []) {
        if (!m.id || !m.from || !v.metadata?.phone_number_id) continue;
        // shortcut: media is only announced; download it with the token when spas need to see it
        const body = m.text?.body || '[Attachment]';
        out.push({ channel: 'whatsapp', direction: 'in', name: v.contacts?.find((c: any) => c.wa_id === m.from)?.profile?.name,
          accountId: String(v.metadata.phone_number_id), threadId: String(m.from), messageId: String(m.id), body, attachments: [] });
      }
    }
  }
  return out;
}

/** WhatsApp reports a refused send later, by message id. */
export function failedSends(payload: any): { messageId: string; error: string }[] {
  return (payload?.entry ?? []).flatMap((e: any) => e.changes ?? []).flatMap((c: any) => c.value?.statuses ?? [])
    .filter((s: any) => s.status === 'failed' && s.id)
    .map((s: any) => ({ messageId: String(s.id), error: String(s.errors?.[0]?.title ?? 'Not delivered') }));
}

/** The messages in a webhook payload, including replies sent from Meta's own apps. Other events are dropped. */
export function parseEvents(payload: any): Incoming[] {
  if (payload?.object === 'whatsapp_business_account') return parseWhatsApp(payload);
  const channel = payload?.object === 'page' ? 'facebook' : payload?.object === 'instagram' ? 'instagram' : null;
  if (!channel) return [];
  const out: Incoming[] = [];
  for (const entry of payload.entry ?? []) {
    for (const e of entry.messaging ?? []) {
      const m = e.message;
      if (!m?.mid || m.is_deleted || !e.sender?.id) continue;
      const out_ = Boolean(m.is_echo) || e.sender.id === entry.id;
      const threadId = out_ ? e.recipient?.id : e.sender.id; // the thread is always the customer
      if (!threadId) continue;
      const attachments = (m.attachments ?? []).map((a: any) => ({ type: String(a.type ?? 'file'), url: a.payload?.url ?? null }));
      const body = typeof m.text === 'string' && m.text ? m.text : attachments.length ? '[Attachment]' : '';
      if (body) out.push({ channel, direction: out_ ? 'out' : 'in', accountId: String(entry.id), threadId: String(threadId), messageId: String(m.mid), body, attachments });
    }
  }
  return out;
}
