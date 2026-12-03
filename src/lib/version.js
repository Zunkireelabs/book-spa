/* global __APP_VERSION__ */
// "New version available" logic (ZNLY-462). Pure helpers so the banner and the tests share one source of truth.
export const CURRENT_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : { id: 'dev' };
export const SNOOZE_MS = 30 * 60 * 1000;
export const RELOAD_GUARD_MS = 5 * 60 * 1000;
const SNOOZE_KEY = 'zn_version_snooze_until';
const RELOAD_KEY = 'zn_stale_reload_at';

/** True when the server's version.json names a different build than the one running. */
export const isNewer = (current, remote) => !!remote && typeof remote.id === 'string' && remote.id !== '' && remote.id !== current?.id;

const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };

export const isSnoozed = (now = Date.now(), storage = globalThis.sessionStorage) =>
  safe(() => now < Number(storage.getItem(SNOOZE_KEY) || 0), false);
export const snooze = (now = Date.now(), storage = globalThis.sessionStorage) =>
  safe(() => storage.setItem(SNOOZE_KEY, String(now + SNOOZE_MS)), undefined);

/** Reload once for a missing screen file. A second failure within 5 minutes returns false (no loop): show the banner instead. */
export function reloadOnce({ now = Date.now(), storage = globalThis.sessionStorage, reload = () => window.location.reload() } = {}) {
  const last = safe(() => Number(storage.getItem(RELOAD_KEY) || 0), 0);
  if (last && now - last < RELOAD_GUARD_MS) return false;
  // Storage unavailable (private mode): reloading blind could loop, so don't.
  if (!safe(() => { storage.setItem(RELOAD_KEY, String(now)); return true; }, false)) return false;
  reload();
  return true;
}

export const STALE_EVENT = 'zn-version-stale';
export const markStale = () => { window.__znStale = true; window.dispatchEvent(new Event(STALE_EVENT)); };

/** A screen file that no longer exists on the server (the tab outlived a release). */
export function installStaleTabSafetyNet() {
  const handle = () => { if (!reloadOnce()) markStale(); };
  window.addEventListener('vite:preloadError', (e) => { e.preventDefault(); handle(); });
  window.addEventListener('unhandledrejection', (e) => {
    if (/Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i.test(String(e.reason?.message || e.reason))) handle();
  });
}

export async function fetchRemoteVersion(fetchFn = fetch) {
  try {
    const res = await fetchFn(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const json = await res.json();
    return typeof json?.id === 'string' ? json : null;
  } catch { return null; }
}
