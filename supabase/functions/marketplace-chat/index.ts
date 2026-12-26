// Server-to-server chat for the Zennly marketplace (ZNLY-812): the marketplace server posts a visitor's message and
// reads back the thread. Same shared secret as marketplace-create-booking; all rules live in public.marketplace_chat()
// (migration-532). The marketplace must create `thread` (random, 32+ chars) and `message_id`, and rate limit by visitor.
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
  const { data, error } = await supabase.rpc('marketplace_chat', {
    p_org_slug: text(body.org_slug),
    p_thread: text(body.thread),
    p_message_id: text(body.message_id),
    p_name: text(body.name),
    p_phone: text(body.phone),
    p_body: text(body.body),
    p_came_from: text(body.came_from),
    p_branch_id: text(body.branch_id),
  });
  if (error) {
    console.error('marketplace_chat RPC error:', error.message);
    return json({ success: false, error_code: 'UNEXPECTED_ERROR' }, 500);
  }
  return json(data, data?.error_code === 'ORG_NOT_AVAILABLE' ? 404 : 200);
});
