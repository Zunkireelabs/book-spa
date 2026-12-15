// ZNLY-748: body checks for marketplace-create-visit, and the handler's refusals (secret, shape) and pass-through.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { validateCreateVisitBody, toVisitRows, MAX_VISIT_ROWS } from './marketplace';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const good = () => ({
  org_slug: 'nuad', branch_id: U(1), date: '2026-12-20', start_time: '11:15',
  rows: [{ service_id: U(2), therapist_id: U(3) }, { service_id: U(4), therapist_id: null }],
  customer: { full_name: 'A B', email: 'a@b.co', phone: '+9779800000000', gender: 'female' },
  special_requests: null, gender_preference: null, idempotency_key: U(9),
});

describe('validateCreateVisitBody', () => {
  it('accepts a complete body, :15/:45 starts and a lone row', () => {
    expect(validateCreateVisitBody(good())).toBeNull();
    expect(validateCreateVisitBody({ ...good(), start_time: '16:45' })).toBeNull();
    expect(validateCreateVisitBody({ ...good(), rows: [{ service_id: U(2) }] })).toBeNull();
  });
  it('names the first missing field', () => {
    expect(validateCreateVisitBody({ ...good(), org_slug: ' ' })).toBe('Missing required field: org_slug');
    expect(validateCreateVisitBody({ ...good(), rows: undefined })).toBe('Missing required field: rows');
    expect(validateCreateVisitBody({ ...good(), customer: { full_name: 'A' } })).toBe('Missing required field: customer.phone');
    expect(validateCreateVisitBody({ ...good(), idempotency_key: undefined })).toBe('Missing required field: idempotency_key');
  });
  it('refuses bad shapes', () => {
    expect(validateCreateVisitBody(null)).toBe('Body must be a JSON object');
    expect(validateCreateVisitBody([])).toBe('Body must be a JSON object');
    expect(validateCreateVisitBody({ ...good(), branch_id: 'x' })).toBe('branch_id must be a UUID');
    expect(validateCreateVisitBody({ ...good(), idempotency_key: 'x' })).toBe('idempotency_key must be a UUID');
    expect(validateCreateVisitBody({ ...good(), date: '20/12/2026' })).toBe('date must be YYYY-MM-DD');
    expect(validateCreateVisitBody({ ...good(), start_time: '9:00' })).toBe('start_time must be HH:MM in whole minutes');
    expect(validateCreateVisitBody({ ...good(), customer: { full_name: 'A', phone: '9800000000' } }))
      .toBe('customer.phone must be E.164, e.g. +9779800000000');
  });
  it('rows: 1..10, uuid service, uuid-or-null therapist', () => {
    const row = { service_id: U(2), therapist_id: null };
    expect(validateCreateVisitBody({ ...good(), rows: [] })).toBe('rows must be a list of 1 to 10 services');
    expect(validateCreateVisitBody({ ...good(), rows: Array(MAX_VISIT_ROWS).fill(row) })).toBeNull();
    expect(validateCreateVisitBody({ ...good(), rows: Array(MAX_VISIT_ROWS + 1).fill(row) })).toBe('rows must be a list of 1 to 10 services');
    expect(validateCreateVisitBody({ ...good(), rows: { service_id: U(2) } })).toBe('rows must be a list of 1 to 10 services');
    expect(validateCreateVisitBody({ ...good(), rows: [row, null] })).toBe('rows[1] must be an object');
    expect(validateCreateVisitBody({ ...good(), rows: [{ service_id: 'x' }] })).toBe('rows[0].service_id must be a UUID');
    expect(validateCreateVisitBody({ ...good(), rows: [{ service_id: U(2), therapist_id: 'x' }] })).toBe('rows[0].therapist_id must be a UUID or null');
  });
});

describe('validateCreateVisitBody: types (CodeRabbit r2)', () => {
  it('start_time: HH:MM and HH:MM:00 accepted, non-zero seconds or fractions refused', () => {
    expect(validateCreateVisitBody({ ...good(), start_time: '16:00:00' })).toBeNull();   // what the marketplace sends today
    expect(validateCreateVisitBody({ ...good(), start_time: '16:00' })).toBeNull();
    for (const t of ['16:00:45', '16:00:00.5', '16:00:60']) {
      expect(validateCreateVisitBody({ ...good(), start_time: t })).toBe('start_time must be HH:MM in whole minutes');
    }
  });
  it('null stays valid where it means "none": Any row, no email / gender / requests / preference', () => {
    expect(validateCreateVisitBody({ ...good(), rows: [{ service_id: U(2), therapist_id: null }] })).toBeNull();
    expect(validateCreateVisitBody({ ...good(), customer: { full_name: 'A', phone: '+9779800000000', email: null, gender: null } })).toBeNull();
    expect(validateCreateVisitBody({ ...good(), special_requests: null, gender_preference: null })).toBeNull();
    const { special_requests: _s, gender_preference: _g, ...omitted } = good();
    expect(validateCreateVisitBody(omitted)).toBeNull();
    expect(validateCreateVisitBody({ ...good(), special_requests: 'quiet room', gender_preference: 'female' })).toBeNull();
  });
  it('a value of the wrong type is a message, never a throw or an object passed on', () => {
    const weird = { toString: null };   // String(weird) throws
    expect(validateCreateVisitBody({ ...good(), date: weird })).toBe('date must be YYYY-MM-DD');
    expect(validateCreateVisitBody({ ...good(), date: ['2026-12-20'] })).toBe('date must be YYYY-MM-DD');
    expect(validateCreateVisitBody({ ...good(), date: 20261220 })).toBe('date must be YYYY-MM-DD');
    expect(validateCreateVisitBody({ ...good(), start_time: weird })).toBe('start_time must be HH:MM in whole minutes');
    expect(validateCreateVisitBody({ ...good(), branch_id: [U(1)] })).toBe('branch_id must be a UUID');
    expect(validateCreateVisitBody({ ...good(), idempotency_key: weird })).toBe('idempotency_key must be a UUID');
    expect(validateCreateVisitBody({ ...good(), org_slug: ['nuad'] })).toBe('org_slug must be a string');
    expect(validateCreateVisitBody({ ...good(), rows: [{ service_id: [U(2)] }] })).toBe('rows[0].service_id must be a UUID');
    expect(validateCreateVisitBody({ ...good(), rows: [{ service_id: U(2), therapist_id: [U(3)] }] })).toBe('rows[0].therapist_id must be a UUID or null');
    expect(validateCreateVisitBody({ ...good(), rows: [[U(2)]] })).toBe('rows[0] must be an object');
    expect(validateCreateVisitBody({ ...good(), customer: { full_name: 'A', phone: ['+9779800000000'] } }))
      .toBe('customer.phone must be E.164, e.g. +9779800000000');
    expect(validateCreateVisitBody({ ...good(), customer: { full_name: 'A', phone: '+9779800000000', email: {} } })).toBe('customer.email must be a string or null');
    expect(validateCreateVisitBody({ ...good(), customer: { full_name: 'A', phone: '+9779800000000', gender: 1 } })).toBe('customer.gender must be a string or null');
    expect(validateCreateVisitBody({ ...good(), customer: 'A' })).toBe('Missing required field: customer.full_name');
    expect(validateCreateVisitBody({ ...good(), special_requests: {} })).toBe('special_requests must be a string or null');
    expect(validateCreateVisitBody({ ...good(), gender_preference: ['male'] })).toBe('gender_preference must be a string or null');
  });
});

describe('toVisitRows', () => {
  it('keeps pick order and only the two keys; missing therapist = null', () => {
    expect(toVisitRows([{ service_id: U(2), therapist_id: U(3), extra: 1 } as never, { service_id: U(4) }]))
      .toEqual([{ service_id: U(2), therapist_id: U(3) }, { service_id: U(4), therapist_id: null }]);
  });
});

// ---- the handler itself: Deno.serve and supabase-js are stubbed; no network, no database ----
const rpc = vi.fn();
vi.mock('https://esm.sh/@supabase/supabase-js@2', () => ({ createClient: () => ({ rpc }) }));
let handler: (req: Request) => Promise<Response>;
const env: Record<string, string | undefined> = {};

beforeAll(async () => {
  (globalThis as Record<string, unknown>).Deno = {
    env: { get: (k: string) => env[k] },
    serve: (h: typeof handler) => { handler = h; },
  };
  await import('../marketplace-create-visit/index.ts');
});
beforeEach(() => {
  rpc.mockReset();
  Object.assign(env, { MARKETPLACE_BOOKING_SECRET: 's3cret', SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_SECRET_KEYS: undefined });
});
const call = (body: unknown, auth: string | null = 'Bearer s3cret', method = 'POST') =>
  handler(new Request('http://x', { method, headers: auth ? { Authorization: auth } : {}, body: method === 'POST' ? JSON.stringify(body) : undefined }));

describe('marketplace-create-visit handler', () => {
  it('a field of the wrong type is a 400, never a throw; the RPC is not called (CodeRabbit r2)', async () => {
    for (const bad of [{ date: { toString: null } }, { customer: { full_name: 'A', phone: '+9779800000000', email: {} } }, { start_time: '16:00:45' }]) {
      const r = await call({ ...good(), ...bad });
      expect(r.status).toBe(400);
      expect((await r.json()).success).toBe(false);
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it('AC8: refuses without the secret, with a wrong one, and when none is configured; the RPC is never called', async () => {
    for (const auth of [null, 'Bearer nope', 's3cret']) {
      const r = await call(good(), auth);
      expect(r.status).toBe(401);
      expect(await r.json()).toEqual({ success: false, error_code: 'UNAUTHORIZED', message: 'Unauthorized' });
    }
    env.MARKETPLACE_BOOKING_SECRET = undefined;
    expect((await call(good())).status).toBe(500);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('POST only; bad JSON and bad body are 400 without an RPC call', async () => {
    expect((await call(undefined, 'Bearer s3cret', 'GET')).status).toBe(405);
    const bad = await handler(new Request('http://x', { method: 'POST', headers: { Authorization: 'Bearer s3cret' }, body: '{' }));
    expect(bad.status).toBe(400);
    const empty = await call({});
    expect(empty.status).toBe(400);
    expect((await empty.json()).error_code).toBe('MISSING_FIELD');
    const r = await call({ ...good(), rows: [] });
    expect(r.status).toBe(400);
    expect((await r.json()).error_code).toBe('MISSING_FIELD');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('757: an impossible date (30 Feb) is 400 INVALID_DATE, never a 500, and the RPC is not called; ANY_CHECK_LIMIT passes through as a 200 refusal', async () => {
    for (const date of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-04-31']) {
      const r = await call({ ...good(), date });
      expect(r.status).toBe(400);
      expect((await r.json()).error_code).toBe('INVALID_DATE');
    }
    expect(rpc).not.toHaveBeenCalled();
    const limit = { success: false, error_code: 'ANY_CHECK_LIMIT', message: 'x', row_index: 0 };
    rpc.mockResolvedValueOnce({ data: limit, error: null });
    const ok = await call({ ...good(), date: '2028-02-29' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual(limit);
  });
  it('calls public_create_visit with the contract params and passes the result through unchanged', async () => {
    const result = { success: true, visit_id: U(7), total: 3000, status: 'Pending', rows: [{ row_index: 0 }] };
    rpc.mockResolvedValue({ data: result, error: null });
    const r = await call({ ...good(), rows: [{ service_id: U(2), therapist_id: U(3) }, { service_id: U(4) }] });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual(result);
    expect(rpc).toHaveBeenCalledWith('public_create_visit', {
      p_org_slug: 'nuad', p_branch_id: U(1), p_date: '2026-12-20', p_start_time: '11:15',
      p_rows: [{ service_id: U(2), therapist_id: U(3) }, { service_id: U(4), therapist_id: null }],
      p_customer: { full_name: 'A B', email: 'a@b.co', phone: '+9779800000000', gender: 'female' },
      p_special_requests: null, p_gender_preference: null, p_idempotency_key: U(9),
    });
  });
  it('business refusals stay 200 (ORG_NOT_ENABLED 404); deadlock/serialization/unique race is 503 RETRY; any other RPC or transport error is the create-booking 500 shape', async () => {
    const refusal = { success: false, error_code: 'ANY_CAPACITY_FULL', message: 'Full', row_index: 1 };
    rpc.mockResolvedValueOnce({ data: refusal, error: null });
    let r = await call(good());
    expect([r.status, await r.json()]).toEqual([200, refusal]);
    rpc.mockResolvedValueOnce({ data: { success: false, error_code: 'ORG_NOT_ENABLED' }, error: null });
    expect((await call(good())).status).toBe(404);
    const unexpected = { success: false, error_code: 'UNEXPECTED_ERROR', message: 'Something went wrong creating the booking.' };
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    r = await call(good());
    expect([r.status, await r.json()]).toEqual([500, unexpected]);
    for (const code of ['40P01', '40001', '23505']) {
      rpc.mockResolvedValueOnce({ data: null, error: { code, message: 'deadlock detected' } });
      r = await call(good());
      expect([r.status, await r.json()]).toEqual([503, { success: false, error_code: 'RETRY', message: 'Busy, please try again.' }]);
    }
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'internal' } });
    expect((await call(good())).status).toBe(500);
    rpc.mockRejectedValueOnce(new Error('network'));
    r = await call(good());
    expect([r.status, await r.json()]).toEqual([500, unexpected]);
  });
});
