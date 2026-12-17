// Server-to-server reschedule of a marketplace booking by its customer (ZNLY-793, migrations 521 and 525). Thin like marketplace-cancel-booking: it verifies the
// caller, checks the body's shape, calls ONE database function and passes its answer through. Every business rule and error code lives in the database.
//
//   { action: 'busy_times',  org_slug, booking_number, email, branch_id, start_date, end_date }                          -> marketplace_reschedule_busy_times (521)
//   { action: 'branch_busy', org_slug, booking_number, email, branch_id, start_date, end_date, service_id?, duration_minutes? } -> marketplace_reschedule_branch_busy (521)
//   { action: 'open_times',  org_slug, booking_number, email, branch_id, date, rows:[{service_id, therapist_id?}], step_min? } -> marketplace_reschedule_open_times (521)
//   { action: 'move',        org_slug, booking_number, email, idempotency_key, new_date, new_start, professional_id?, expected_price, expected_starts? } -> marketplace_reschedule_booking (525)
//
// Auth: MARKETPLACE_SELF_SERVICE_SECRET (Bearer, timing-safe), the cancel's secret. The caller vouches for `email` being the signed-in customer's verified address,
// so a leaked secret lets a caller move bookings: rotate it on any suspected leak.
// Answers: business refusals are HTTP 200 {success:false, error_code, ...}; ORG_NOT_ENABLED is 404; a retryable database error (40001, 40P01, 23505) is 503 RETRY (send the
// SAME idempotency key again); a reader's "not found" (PT404) is 200 BOOKING_NOT_FOUND; anything else is 500 UNEXPECTED_ERROR.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getServiceKey } from '../_shared/serviceKey.ts';
import {
  isAuthorized,
  isNotFoundRpcError,
  isRetryableRpcError,
  rescheduleRpc,
  statusForBookingResult,
  validateRescheduleBody,
  type RescheduleBody,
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

  const expectedSecret = Deno.env.get('MARKETPLACE_SELF_SERVICE_SECRET');
  if (!expectedSecret) {
    console.error('MARKETPLACE_SELF_SERVICE_SECRET is not configured');
    return json({ success: false, error_code: 'SERVER_MISCONFIGURED', message: 'Server misconfigured' }, 500);
  }
  if (!isAuthorized(req.headers.get('Authorization'), expectedSecret)) {
    return json({ success: false, error_code: 'UNAUTHORIZED', message: 'Unauthorized' }, 401);
  }

  let body: RescheduleBody;
  try {
    body = (await req.json()) as RescheduleBody;
  } catch (_err) {
    return json({ success: false, error_code: 'INVALID_JSON', message: 'Invalid JSON body' }, 400);
  }

  const problem = validateRescheduleBody(body);
  if (problem) {
    return json({ success: false, error_code: 'MISSING_FIELD', message: problem }, 400);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = getServiceKey();
  if (!supabaseUrl || !serviceKey) {
    console.error('Missing Supabase configuration');
    return json({ success: false, error_code: 'SERVER_MISCONFIGURED', message: 'Server misconfigured' }, 500);
  }
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const { fn, args } = rescheduleRpc(body);
  try {
    const { data, error } = await supabase.rpc(fn, args);

    if (error) {
      if (isNotFoundRpcError(error)) {
        return json({ success: false, error_code: 'BOOKING_NOT_FOUND', message: 'We could not find this booking.' }, 200);
      }
      if (isRetryableRpcError(error)) {
        console.warn(`${fn} retryable error:`, error.code);
        return json({ success: false, error_code: 'RETRY', message: 'Busy, please try again.' }, 503);
      }
      console.error(`${fn} RPC error:`, error.message);
      return json({ success: false, error_code: 'UNEXPECTED_ERROR', message: 'Something went wrong rescheduling the booking.' }, 500);
    }

    // The two table readers answer a list; the move and open_times answer an object that already carries `success`.
    if (body.action === 'busy_times' || body.action === 'branch_busy') {
      return json({ success: true, action: body.action, rows: data ?? [] }, 200);
    }
    return json(data, statusForBookingResult(data));
  } catch (err) {
    console.error('marketplace-reschedule unhandled error:', err instanceof Error ? err.message : String(err));
    return json({ success: false, error_code: 'UNEXPECTED_ERROR', message: 'Something went wrong rescheduling the booking.' }, 500);
  }
});
