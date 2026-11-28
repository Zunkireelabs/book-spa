// ZNLY-411: the Reports PIN unlock window. The PIN itself is checked on the server (check_reports_pin); this only remembers, in
// THIS browser tab (sessionStorage), that it was entered less than 30 minutes ago. It is a client-side unlock window, a
// walk-away / shoulder-surf deterrent like the screen lock, not a security boundary. Keyed by org + user; cleared by the screen
// lock (LockContext) and on sign-out.
export const UNLOCK_MINUTES = 30;
const PREFIX = 'zennly.reports.unlocked.';
const keyOf = (orgId, userId) => `${PREFIX}${orgId}.${userId}`;

export const unlockedUntil = (orgId, userId) => {
  try {
    const t = Number(sessionStorage.getItem(keyOf(orgId, userId)));
    return Number.isFinite(t) && t > Date.now() ? t : 0;
  } catch { return 0; }
};

export const markReportsUnlocked = (orgId, userId) => {
  try { sessionStorage.setItem(keyOf(orgId, userId), String(Date.now() + UNLOCK_MINUTES * 60000)); } catch { /* private mode: the PIN is asked again */ }
};

// Every key of this tab (the screen lock and sign-out do not know which org / user they are clearing for).
export const clearReportsUnlock = () => {
  try {
    Object.keys(sessionStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => sessionStorage.removeItem(k));
  } catch { /* ignore */ }
};
