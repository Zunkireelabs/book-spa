// The service key for server-side clients: the new secret key (SUPABASE_SECRET_KEYS.default), else the legacy one.
// shortcut: legacy fallback only until NEW's legacy keys are revoked (ZNLY-548); remove after cutover
let logged = false;
const src = (name: string) => { if (!logged) { logged = true; console.log(`service key source: ${name}`); } };

export function getServiceKey(get: (name: string) => string | undefined = (n) => Deno.env.get(n)): string | undefined {
  const raw = get('SUPABASE_SECRET_KEYS');
  if (raw) {
    try {
      const k = JSON.parse(raw)?.default;
      if (typeof k === 'string' && k) { src('secret_keys'); return k; }
    } catch {
      console.error('SUPABASE_SECRET_KEYS is not valid JSON; falling back to SUPABASE_SERVICE_ROLE_KEY');
    }
  }
  const legacy = get('SUPABASE_SERVICE_ROLE_KEY') || undefined;
  if (legacy) src('legacy');
  return legacy;
}
