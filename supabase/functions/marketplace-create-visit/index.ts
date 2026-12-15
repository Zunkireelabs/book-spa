// Server-to-server visit creation for the Zennly marketplace (ZNLY-748): 1..10 services for one person, back to
// back, all or nothing. Thin like marketplace-create-booking: it verifies the caller, checks the body's shape,
// calls public.public_create_visit() (migration 514, service_role only) and passes its jsonb result through.
// Every business rule and error code lives in that RPC. Single bookings stay on marketplace-create-booking.
//
// Auth: the same shared secret as marketplace-create-booking (MARKETPLACE_BOOKING_SECRET, Bearer, timing-safe).
// A leaked secret lets a caller hold real staff/room time: rotate it on any suspected leak.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getServiceKey } from '../_shared/serviceKey.ts';
import {
  isAuthorized,
  statusForBookingResult,
  toVisitRows,
  validateCreateVisitBody,
  isRealDate,
  type CreateVisitBody,
} from '../_shared/marketplace.ts';

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return json({ success: false, error_code: 'METHOD_NOT_ALLOWED', message: 'POST only' }, 405);
  }

  const expectedSecret = Deno.env.get('MARKETPLACE_BOOKING_SECRET');
  const authHeader = req.headers.get('Authorization');
  if (!expectedSecret) {
    console.error('MARKETPLACE_BOOKING_SECRET is not configured');
    return json({ success: false, error_code: 'SERVER_MISCONFIGURED', message: 'Server misconfigured' }, 500);
  }
  if (!isAuthorized(authHeader, expectedSecret)) {
    return json({ success: false, error_code: 'UNAUTHORIZED', message: 'Unauthorized' }, 401);
  }

  let body: CreateVisitBody;
  try {
    body = (await req.json()) as CreateVisitBody;
  } catch (_err) {
    return json({ success: false, error_code: 'INVALID_JSON', message: 'Invalid JSON body' }, 400);
  }

  const problem = validateCreateVisitBody(body);
  if (problem) {
    return json({ success: false, error_code: 'MISSING_FIELD', message: problem }, 400);
  }

  if (!isRealDate(body.date)) {
    return json({ success: false, error_code: 'INVALID_DATE', message: 'date is not a real calendar day' }, 400);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = getServiceKey();
  if (!supabaseUrl || !serviceKey) {
    console.error('Missing Supabase configuration');
    return json({ success: false, error_code: 'SERVER_MISCONFIGURED', message: 'Server misconfigured' }, 500);
  }
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  try {
    const { data, error } = await supabase.rpc('public_create_visit', {
      p_org_slug: body.org_slug,
      p_branch_id: body.branch_id,
      p_date: body.date,
      p_start_time: body.start_time,
      p_rows: toVisitRows(body.rows),
      p_customer: {
        full_name: body.customer.full_name,
        email: body.customer.email ?? null,
        phone: body.customer.phone,
        gender: body.customer.gender ?? null,
      },
      p_special_requests: body.special_requests ?? null,
      p_gender_preference: body.gender_preference ?? null,
      p_idempotency_key: body.idempotency_key,
    });

    if (error) {
      // Deadlock / serialization failure (rare: a visit and a single online booking for the same phone at a capped
      // branch), or a unique violation (two requests racing on one idempotency_key). Postgres rolled our side back,
      // so the marketplace can safely retry with the same idempotency_key: the retry replays the saved visit.
      if (error.code === '40P01' || error.code === '40001' || error.code === '23505') {
        console.warn('public_create_visit retryable error:', error.code);
        return json({ success: false, error_code: 'RETRY', message: 'Busy, please try again.' }, 503);
      }
      // An exception the RPC did not map to an error_code: infra/unexpected, the one 500 path (same as create-booking).
      console.error('public_create_visit RPC error:', error.message);
      return json({ success: false, error_code: 'UNEXPECTED_ERROR', message: 'Something went wrong creating the booking.' }, 500);
    }

    // Business refusals ({success:false, error_code, row_index}) stay 200; only ORG_NOT_ENABLED is 404.
    return json(data, statusForBookingResult(data));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('marketplace-create-visit unhandled error:', message);
    return json({ success: false, error_code: 'UNEXPECTED_ERROR', message: 'Something went wrong creating the booking.' }, 500);
  }
});
