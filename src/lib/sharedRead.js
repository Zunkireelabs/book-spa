// One shared in-flight/recent read per key-less query, so screens that each need the same list make ONE request (ZNLY-454).
// Never caches a failure; invalidate() drops the entry after a write; invalidateSharedReads() drops all on sign-out / user change.
const all = new Set();

export function createSharedRead(load, ttlMs = 30000) {
  let entry = null; // { at, promise }
  const read = () => {
    if (entry && Date.now() - entry.at < ttlMs) return entry.promise;
    const promise = Promise.resolve().then(load);
    const mine = { at: Date.now(), promise };
    entry = mine;
    promise.catch(() => { if (entry === mine) entry = null; });
    return promise;
  };
  read.invalidate = () => { entry = null; };
  all.add(read);
  return read;
}

const extra = new Set();
/** Other shared stores (lib/pickerData) register here so sign-out / user change clears them too. */
export function onInvalidateAll(fn) { extra.add(fn); }
export function invalidateSharedReads() { all.forEach((r) => r.invalidate()); extra.forEach((fn) => fn()); }
