// Server-to-server (ZNLY-812): the marketplace assistant sends every exchange here. It is kept for platform admin, and
// with a `thread` (a business was picked) also copied into that business's customer messages, read-only. Same shared secret as marketplace-chat; all rules live in public.marketplace_assistant_copy() (migration-534).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getServiceKey } from '../_shared/serviceKey.ts';
import { isAuthorized } from '../_shared/marketplace.ts';

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return json({ success: false, error_code: 'METHOD_NOT_ALLOWED' }, 405);
  const secret = Deno.env.get('MARKETPLACE_BOOKING_SECRET');
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = getServiceKey();
  if (!secret || !url || !serviceKey) return json({ success: false, error_code: 'SERVER_MISCONFIGURED' }, 500);
  if (!isAuthorized(req.headers.get('Authorization'), secret)) return json({ success: false, error_code: 'UNAUTHORIZED' }, 401);

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ success: false, error_code: 'INVALID_JSON' }, 400);
  const text = (v: unknown) => (typeof v === 'string' ? v : null);

  const supabase = createClient(url, serviceKey, { auth: { persistSession: false } });
  // Every exchange goes to the platform admin record (migration-535); the business copy below only when one was picked.
  const log = await supabase.rpc('marketplace_assistant_log', {
    p_chat_id: text(body.chat_id),
    p_exchange_id: text(body.exchange_id),
    p_question: text(body.question),
    p_answer: text(body.answer),
    p_name: text(body.name),
    p_phone: text(body.phone),
    p_email: text(body.email),
    p_org_slug: text(body.org_slug),
    p_branch_id: text(body.branch_id),
  });
  if (log.error) {
    console.error('marketplace_assistant_log RPC error:', log.error.message);
    return json({ success: false, error_code: 'UNEXPECTED_ERROR' }, 500);
  }
  if (!text(body.thread)) return json(log.data, log.data?.success ? 200 : 400);

  const { data, error } = await supabase.rpc('marketplace_assistant_copy', {
    p_org_slug: text(body.org_slug),
    p_thread: text(body.thread),
    p_exchange_id: text(body.exchange_id),
    p_question: text(body.question),
    p_answer: text(body.answer),
    p_name: text(body.name),
    p_phone: text(body.phone),
    p_branch_id: text(body.branch_id),
  });
  if (error) {
    console.error('marketplace_assistant_copy RPC error:', error.message);
    return json({ success: false, error_code: 'UNEXPECTED_ERROR' }, 500);
  }
  return json(data, data?.error_code === 'ORG_NOT_AVAILABLE' ? 404 : 200);
});
