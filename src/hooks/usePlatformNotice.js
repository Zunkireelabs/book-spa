import { useCallback, useEffect, useState } from 'react';
import { pickNotice } from 'lib/notices';
import { listLiveNotices, listMyDismissals, dismissNotice } from 'services/noticesApi';

const CHECK_MS = 5 * 60 * 1000;
const FIRST_LOAD_MS = 2000;

/** The one platform notice to show in the top strip (ZNLY-466), or null. Same refresh rhythm as the version check. */
export default function usePlatformNotice(enabled, userId) {
  const [notices, setNotices] = useState([]);
  const [dismissed, setDismissed] = useState(() => new Set());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!enabled || !userId) { setNotices([]); return undefined; }
    let alive = true;
    const load = async () => {
      if (navigator.onLine === false) return;
      try {
        const list = await listLiveNotices();
        if (!alive) return;
        setNotices(list || []);
        if (!list?.length) return; // a normal day: one small request, no dismissals call
        const gone = await listMyDismissals();
        if (alive) setDismissed((prev) => new Set([...prev, ...(gone || []).map((d) => d.notice_id)]));
      } catch { /* a failed check never blocks the app: no strip, try again next time */ }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    const timer = setInterval(() => { setNow(Date.now()); if (document.visibilityState === 'visible') load(); }, CHECK_MS);
    const tick = setInterval(() => setNow(Date.now()), 60 * 1000); // a notice starts and ends on time even between checks
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', load);
    // First check after the page settles, not in the first-paint burst of requests (ZNLY-454).
    const settle = typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(load, { timeout: FIRST_LOAD_MS }) : setTimeout(load, FIRST_LOAD_MS);
    return () => { alive = false; if (typeof window.requestIdleCallback === 'function') window.cancelIdleCallback(settle); else clearTimeout(settle); clearInterval(timer); clearInterval(tick); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', load); };
  }, [enabled, userId]);

  const notice = enabled ? pickNotice(notices, dismissed, now) : null;
  const dismiss = useCallback((id) => {
    setDismissed((prev) => new Set(prev).add(id)); // gone at once; the save follows
    dismissNotice(id, userId).catch(() => {});
  }, [userId]);
  return { notice, dismiss };
}
