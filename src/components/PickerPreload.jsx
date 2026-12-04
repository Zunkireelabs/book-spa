import { useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useActiveBranchId, OVERALL_BRANCH_ID } from '../contexts/BranchContext';
import { preloadPickers } from '../lib/pickerData';
import { rum } from '../lib/rum';

// ZNLY-474: after login and on every branch switch, warm the lists the booking pickers show (services, customers, recent customers, staff
// eligibility) so by the time a picker opens its options are already in memory. Renders nothing.
// ZNLY-490: it no longer competes with the screen. It starts only once the screen has settled (screen_ready fired, then 500 ms with no request),
// then at a true idle moment, and its requests are invisible to screen_ready. A picker opened before it finishes reads its own list once (usePickerList).
let running = 0; // preloads in flight (a branch switch can start a second before the first ends)
const PickerPreload = () => {
  const { profile } = useAuth();
  const branchId = useActiveBranchId();
  const userId = profile?.id || null;
  useEffect(() => {
    if (!userId || !branchId || branchId === OVERALL_BRANCH_ID) return undefined; // Overall is read-only: no booking is created there
    let idle = null;
    let timer = null;
    const run = () => {
      running += 1;
      rum.setBackground(true);
      preloadPickers(userId, branchId).finally(() => { running -= 1; if (running === 0) rum.setBackground(false); });
    };
    const cancelSettled = rum.whenSettled(() => {
      if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(run, { timeout: 3000 });
      else timer = setTimeout(run, 300);
    });
    return () => { cancelSettled(); if (idle != null) window.cancelIdleCallback(idle); clearTimeout(timer); };
  }, [userId, branchId]);
  return null;
};

export default PickerPreload;
