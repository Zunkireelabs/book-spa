// Server-to-server cancel of a marketplace visit by its customer (ZNLY-778). Thin like marketplace-create-visit: it verifies the
// caller, checks the body's shape, calls public.marketplace_cancel_booking() (migration 519, service_role only) and passes its
// jsonb result through. Every business rule and error code lives in that RPC.
//
// Auth: MARKETPLACE_SELF_SERVICE_SECRET (Bearer, timing-safe). The caller vouches for `email` being the signed-in customer's
// verified address, so a leaked secret lets a caller cancel bookings: rotate it on any suspected leak.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getServiceKey } from '../_shared/serviceKey.ts';
import {
  isAuthorized,
  isRetryableRpcError,
  statusForBookingResult,
  validateCancelBookingBody,
  type CancelBookingBody,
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

  let body: CancelBookingBody;
  try {
    body = (await req.json()) as CancelBookingBody;
  } catch (_err) {
    return json({ success: false, error_code: 'INVALID_JSON', message: 'Invalid JSON body' }, 400);
  }

  const problem = validateCancelBookingBody(body);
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

  try {
    const { data, error } = await supabase.rpc('marketplace_cancel_booking', {
      p_org_slug: body.org_slug,
      p_booking_number: body.booking_number,
      p_email: body.email,
      p_idempotency_key: body.idempotency_key,
      ...(body.expected_starts != null && { p_expected_starts: body.expected_starts }),
    });

    if (error) {
      if (isRetryableRpcError(error)) {
        console.warn('marketplace_cancel_booking retryable error:', error.code);
        return json({ success: false, error_code: 'RETRY', message: 'Busy, please try again.' }, 503);
      }
      console.error('marketplace_cancel_booking RPC error:', error.message);
      return json({ success: false, error_code: 'UNEXPECTED_ERROR', message: 'Something went wrong cancelling the booking.' }, 500);
    }

    // Business refusals stay 200; only ORG_NOT_ENABLED is 404.
    return json(data, statusForBookingResult(data));
  } catch (err) {
    console.error('marketplace-cancel-booking unhandled error:', err instanceof Error ? err.message : String(err));
    return json({ success: false, error_code: 'UNEXPECTED_ERROR', message: 'Something went wrong cancelling the booking.' }, 500);
  }
});
