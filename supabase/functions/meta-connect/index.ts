// A spa admin connects its Facebook Pages, linked Instagram accounts or a WhatsApp number (ZNLY-812).
// start -> the Meta sign-in URL. finish -> exchange the code, subscribe each Page, store its token server side.
// whatsapp -> the admin pastes the number's ids and token (until Embedded Signup, which needs Tech Provider status).
// Secrets: META_APP_ID, META_APP_SECRET, optional META_LOGIN_CONFIG_ID (Facebook Login for Business).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getServiceKey } from '../_shared/serviceKey.ts';
import { cors, reply } from '../_shared/http.ts';
import { GRAPH, checkState, signState } from '../_shared/meta.ts';

const SCOPES = 'pages_show_list,pages_manage_metadata,pages_messaging,instagram_basic,instagram_manage_messages';

async function graph(path: string, params: Record<string, string>, method = 'GET') {
  const res = await fetch(`${GRAPH}/${path}?${new URLSearchParams(params)}`, { method });
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(data.error?.message ?? `Meta returned ${res.status}`);
  return data;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ ok: false, error: 'Method not allowed' }, 405);
  const appId = Deno.env.get('META_APP_ID');
  const secret = Deno.env.get('META_APP_SECRET');
  if (!appId || !secret) return reply({ ok: false, error: 'The Meta app is not set up yet.' });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, getServiceKey()!, { auth: { persistSession: false } });
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
  const { data: auth } = await db.auth.getUser(jwt);
  if (!auth?.user) return reply({ ok: false, error: 'Sign in again.' }, 401);
  const { data: me } = await db.from('users').select('role, org_id, is_active').eq('id', auth.user.id).maybeSingle();
  if (!me?.is_active || me.role !== 'admin') return reply({ ok: false, error: 'Only an admin can connect accounts.' }, 403);

  const body = await req.json().catch(() => ({}));
  if (body.action === 'whatsapp') {
    const phone = String(body.phone_number_id ?? '').trim();
    const waba = String(body.waba_id ?? '').trim();
    const token = String(body.access_token ?? '').trim();
    if (!/^\d{5,20}$/.test(phone) || !/^\d{5,20}$/.test(waba) || !token) return reply({ ok: false, error: 'Enter both IDs (numbers only) and the access token.' });
    try {
      // The token must really own the number, and the number must belong to the account we subscribe to.
      const numbers = await graph(`${waba}/phone_numbers`, { access_token: token, fields: 'id,display_phone_number', limit: '100' });
      const found = (numbers.data ?? []).find((n: { id: string }) => n.id === phone);
      if (!found) return reply({ ok: false, error: 'That number is not in that WhatsApp Business account.' });
      await graph(`${waba}/subscribed_apps`, { access_token: token }, 'POST');
      const name = String(found.display_phone_number ?? phone);
      const { data, error } = await db.rpc('meta_connect', { p_org: me.org_id, p_channel: 'whatsapp', p_account_id: phone, p_name: name, p_token: token });
      if (error) throw new Error(error.message);
      if (data !== 'OK') return reply({ ok: false, error: 'That number is already connected to another business.' });
      return reply({ ok: true, connected: [name], skipped: [] });
    } catch (e) {
      console.error('whatsapp connect failed:', (e as Error).message);
      return reply({ ok: false, error: 'Meta did not accept those details. Check the IDs and token.' });
    }
  }

  const redirect = String(body.redirect_uri ?? ''); // Meta only accepts addresses listed on the app
  if (!redirect) return reply({ ok: false, error: 'Missing redirect_uri' }, 400);

  if (body.action === 'start') {
    const config = Deno.env.get('META_LOGIN_CONFIG_ID');
    const q = new URLSearchParams({
      client_id: appId, redirect_uri: redirect, response_type: 'code', state: await signState(auth.user.id, secret),
      ...(config ? { config_id: config } : { scope: SCOPES }),
    });
    return reply({ ok: true, url: `https://www.facebook.com/dialog/oauth?${q}` });
  }

  if (body.action !== 'finish' || !body.code) return reply({ ok: false, error: 'Unknown request' }, 400);
  if (!(await checkState(String(body.state ?? ''), auth.user.id, secret))) {
    return reply({ ok: false, error: 'That sign-in expired. Please connect again.' });
  }
  try {
    const app = { client_id: appId, client_secret: secret };
    const short = await graph('oauth/access_token', { ...app, redirect_uri: redirect, code: String(body.code) });
    const long = await graph('oauth/access_token', { ...app, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token });
    // shortcut: first 100 Pages only, page through when a spa has more
    const pages = await graph('me/accounts', { access_token: long.access_token, fields: 'id,name,access_token,instagram_business_account{id,username}', limit: '100' });

    const connected: string[] = [];
    const skipped: string[] = [];
    for (const page of pages.data ?? []) {
      try {
        await graph(`${page.id}/subscribed_apps`, { access_token: page.access_token, subscribed_fields: 'messages,message_echoes' }, 'POST');
        const ig = page.instagram_business_account;
        const accounts = [['facebook', page.id, page.name], ...(ig ? [['instagram', ig.id, ig.username ?? page.name]] : [])];
        for (const [channel, id, name] of accounts) {
          const { data, error } = await db.rpc('meta_connect', { p_org: me.org_id, p_channel: channel, p_account_id: id, p_name: name, p_token: page.access_token });
          if (error) throw new Error(error.message);
          (data === 'OK' ? connected : skipped).push(name);
        }
      } catch (e) {
        console.error('connect page failed:', (e as Error).message);
        skipped.push(page.name);
      }
    }
    if (!connected.length) return reply({ ok: false, error: skipped.length ? `Could not connect ${skipped.join(', ')}. It may already be connected to another business.` : 'No Facebook Page was shared.' });
    return reply({ ok: true, connected, skipped });
  } catch (e) {
    console.error('meta-connect failed:', (e as Error).message);
    return reply({ ok: false, error: 'Meta did not accept the sign-in. Please try again.' });
  }
});
