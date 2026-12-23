// The marketing site's lead intake, without Deno or Supabase so it can be tested. Server to server only: the website's
// own server calls it with the marketplace shared secret. The checks and hourly cap are in website_lead_submit().
import { isAuthorized } from './marketplace.ts';

type Submit = (form: string, body: Record<string, unknown>) => Promise<{ error: { message: string; code?: string } | null }>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fail = (error_code: string, status: number) => json({ success: false, error_code }, status);

export async function handleWebsiteLead(req: Request, submit: Submit, secret: string): Promise<Response> {
  if (req.method !== 'POST') return fail('METHOD_NOT_ALLOWED', 405);
  if (!isAuthorized(req.headers.get('Authorization'), secret)) return fail('UNAUTHORIZED', 401);
  const raw = await req.text();
  if (raw.length > 10000) return fail('TOO_LARGE', 413);
  let body: Record<string, unknown> | null = null;
  try { body = JSON.parse(raw); } catch { /* handled below */ }
  const form = body?.form;
  if (!body || (form !== 'trial' && form !== 'demo')) return fail('INVALID', 400);
  const { error } = await submit(form, body);
  if (!error) return json({ success: true });
  if (error.message === 'BUSY') return fail('BUSY', 429);
  // 23xxx: a table check refused it (no name, no email or phone, too long).
  if (error.code?.startsWith('23')) return fail('INVALID', 400);
  console.error('website_lead_submit error:', error.message);
  return fail('UNEXPECTED_ERROR', 500);
}
