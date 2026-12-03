// ZNLY-474: tells shared caches (lib/pickerData) that a write finished, so a list read before it is refreshed. Emitted from the one
// place every Supabase request passes (lib/dedupeFetch), so no call site has to remember to invalidate.
const subs = new Set();
export const onWrite = (fn) => { subs.add(fn); return () => subs.delete(fn); };
export const emitWrite = (url, method) => subs.forEach((fn) => { try { fn(String(url), method); } catch { /* a listener must never break a write */ } });
