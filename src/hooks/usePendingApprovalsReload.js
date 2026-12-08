import { useEffect } from 'react';

// ZNLY-526/556: pending-discount lists reload on events, never on a timer: on mount / when `load` changes,
// on 'pending-approvals-changed' (a decision here, a new request, or a realtime discount change), and when a hidden tab is shown again.
export function usePendingApprovalsReload(load) {
  useEffect(() => {
    load();
    const onChange = () => load();
    const onVisible = () => { if (!document.hidden) load({ fresh: true }); }; // another device may have changed it while hidden
    window.addEventListener('pending-approvals-changed', onChange);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('pending-approvals-changed', onChange);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);
}
