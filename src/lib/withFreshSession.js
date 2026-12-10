import { readPgCode } from './supabaseRetry';

// ZNLY-616: a request sent before a phone slept carries a login token that has expired by the time the
// page wakes, so the server answers 401 PGRST303 (30 in one burst on one device). supabase-js already
// refreshes at SEND time (getSession), so only these already-in-flight requests are hit. Replay them
// once with a fresh token. A 401 means the server ran nothing, so replaying is safe for writes too.
export function withFreshSession(fetchImpl, getAccessToken) {
  return async function freshSessionFetch(input, init) {
    const res = await fetchImpl(input, init);
    if (res.status !== 401 || typeof input !== 'string' || typeof init?.body === 'object' && init.body !== null) return res;
    if ((await readPgCode(res)) !== 'PGRST303') return res;

    const sent = new Headers(init?.headers).get('Authorization');
    const token = await getAccessToken().catch(() => null);
    if (!token || sent === `Bearer ${token}`) return res; // no newer token: hand back the original 401
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return fetchImpl(input, { ...init, headers });
  };
}
