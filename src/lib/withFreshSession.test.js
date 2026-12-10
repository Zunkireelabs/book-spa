import { describe, it, expect, vi } from 'vitest';
import { withFreshSession } from './withFreshSession';
import { createRetryingFetch } from './supabaseRetry';

const expired = () => new Response(JSON.stringify({ code: 'PGRST303', message: 'JWT expired' }), { status: 401 });
const ok = () => new Response('[]', { status: 200 });
const call = (wrapped, method = 'GET') =>
  wrapped('https://x.supabase.co/rest/v1/bookings', { method, headers: { Authorization: 'Bearer old' }, body: method === 'GET' ? undefined : '{}' });

describe('withFreshSession (ZNLY-616)', () => {
  it('refreshes the session, then replays an expired-JWT 401 with the new token', async () => {
    const order = [];
    const fetchImpl = vi.fn(async (_u, init) => { order.push(`fetch ${init.headers.get ? init.headers.get('Authorization') : init.headers.Authorization}`); return order.length === 1 ? expired() : ok(); });
    const getToken = vi.fn(async () => { order.push('refresh'); return 'new'; });
    const res = await call(withFreshSession(fetchImpl, getToken));
    expect(res.status).toBe(200);
    expect(order).toEqual(['fetch Bearer old', 'refresh', 'fetch Bearer new']);
  });

  it('replays a write too: a 401 means nothing ran', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(expired()).mockResolvedValueOnce(ok());
    const res = await call(withFreshSession(fetchImpl, async () => 'new'), 'POST');
    expect(res.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('returns the 401 when the session has no newer token', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(expired());
    const res = await call(withFreshSession(fetchImpl, async () => 'old'));
    expect(res.status).toBe(401);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('leaves other 401s and other statuses alone', async () => {
    const getToken = vi.fn();
    const other = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: '42501' }), { status: 401 }));
    expect((await call(withFreshSession(other, getToken))).status).toBe(401);
    const fine = vi.fn().mockResolvedValue(ok());
    expect((await call(withFreshSession(fine, getToken))).status).toBe(200);
    expect(getToken).not.toHaveBeenCalled();
  });

  it('inside the retrying fetch: PGRST303 → replay → 200 reports nothing; an unfixable 401 reports once', async () => {
    const onError = vi.fn();
    const fixed = vi.fn().mockResolvedValueOnce(expired()).mockResolvedValueOnce(ok());
    const staff = createRetryingFetch({ fetchImpl: withFreshSession(fixed, async () => 'new'), onError });
    expect((await call(staff)).status).toBe(200);
    expect(onError).not.toHaveBeenCalled();

    const stuck = vi.fn().mockResolvedValue(expired());
    const staff2 = createRetryingFetch({ fetchImpl: withFreshSession(stuck, async () => 'old'), onError });
    expect((await call(staff2)).status).toBe(401);
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
