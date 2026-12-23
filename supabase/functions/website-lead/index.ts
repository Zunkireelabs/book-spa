// Server to server: the marketing site sends each trial and demo form here, for platform admin "New leads"
// (migration-537). Same shared secret as the other marketplace-* functions, so verify_jwt is off.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getServiceKey } from '../_shared/serviceKey.ts';
import { handleWebsiteLead } from '../_shared/websiteLead.ts';

Deno.serve((req: Request) => {
  const secret = Deno.env.get('MARKETPLACE_BOOKING_SECRET');
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = getServiceKey();
  if (!secret || !url || !serviceKey) return new Response(JSON.stringify({ success: false, error_code: 'SERVER_MISCONFIGURED' }), { status: 500 });
  const supabase = createClient(url, serviceKey, { auth: { persistSession: false } });
  return handleWebsiteLead(req, async (form, body) => await supabase.rpc('website_lead_submit', { p_form: form, p_body: body }), secret);
});
