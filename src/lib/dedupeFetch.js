// ZNLY-454: screens (and shared hooks) ask for the same list at the same moment; the baseline saw up to 17 identical requests on one
// screen. This wraps fetch so concurrent IDENTICAL GETs (same url, same headers = same user, token, range) share ONE network request.
// Safety rules, so a shared answer can never be stale or wrong:
//  - only while a request is in flight: nothing is kept after it finishes (no TTL, no cache);
//  - any write or RPC (every non-GET) clears the in-flight map when it starts AND when it ends, so a read issued after a write never
//    joins a read that started before it;
//  - a request with an AbortSignal is never shared (one caller cancelling must not cancel the other's read);
//  - every caller gets its own clone of the Response, so each can read the body.
const keyOf = (url, init, extra) => {
  const h = init?.headers;
  const pairs = h instanceof Headers ? [...h.entries()] : Object.entries(h || {}).map(([k, v]) => [String(k).toLowerCase(), String(v)]);
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return `${extra}|${url}|${pairs.map(([k, v]) => `${k}:${v}`).join('\n')}`;
};

export function dedupeFetch(baseFetch, { extraKey = () => '', onWrite = null } = {}) {
  const inflight = new Map();
  return (input, init) => {
    const isUrl = typeof input === 'string' || input instanceof URL;
    const method = String(init?.method || (isUrl ? 'GET' : input.method) || 'GET').toUpperCase();
    if (method !== 'GET' || !isUrl || init?.signal) {
      if (method !== 'GET') {
        inflight.clear();
        return Promise.resolve(baseFetch(input, init)).finally(() => { inflight.clear(); onWrite?.(isUrl ? String(input) : input.url, method); });
      }
      return baseFetch(input, init);
    }
    const key = keyOf(String(input), init, extraKey());
    let shared = inflight.get(key);
    if (!shared) {
      shared = Promise.resolve(baseFetch(input, init));
      inflight.set(key, shared);
      const drop = () => { if (inflight.get(key) === shared) inflight.delete(key); };
      shared.then(drop, drop);
    }
    return shared.then((res) => res.clone());
  };
}
