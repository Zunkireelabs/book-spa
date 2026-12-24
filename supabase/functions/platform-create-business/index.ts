// Platform admin "Add business": makes the owner's login, then the business (platform_create_business, migration 538).
// The caller must be a platform admin. The service key never leaves the edge runtime.
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { getServiceKey } from '../_shared/serviceKey.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = getServiceKey();
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !serviceKey || !anonKey) return reply({ error: 'Server misconfigured' }, 500);

  const caller = createClient(url, anonKey, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } }, auth: { persistSession: false } });
  const { data: isAdmin, error: adminError } = await caller.rpc('is_platform_admin');
  if (adminError || isAdmin !== true) return reply({ error: 'Platform admins only' }, 403);

  const p = await req.json().catch(() => null);
  const email = String(p?.email || '').trim().toLowerCase();
  const password = String(p?.password || '');
  if (!/^\S+@\S+\.\S+$/.test(email)) return reply({ error: 'Give a valid email' }, 400);
  if (password.length < 8) return reply({ error: 'The password needs 8 characters or more' }, 400);

  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: made, error: userError } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (userError) return reply({ error: /already/i.test(userError.message) ? 'That email already has a login' : 'Could not create the login' }, 400);

  const { password: _drop, ...business } = p;
  const { data, error } = await admin.rpc('platform_create_business', { p: { ...business, email }, p_user: made.user.id });
  if (error) {
    await admin.auth.admin.deleteUser(made.user.id); // no login without a business
    return reply({ error: error.message }, 400);
  }
  return reply(data);
});
