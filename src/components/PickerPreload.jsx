import { useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useActiveBranchId, OVERALL_BRANCH_ID } from '../contexts/BranchContext';
import { preloadPickers } from '../lib/pickerData';

// ZNLY-474: after login and on every branch switch, warm the lists the booking pickers show (services, customers, recent customers, staff
// eligibility) in idle time, so by the time a picker opens its options are already in memory. Renders nothing.
const PickerPreload = () => {
  const { profile } = useAuth();
  const branchId = useActiveBranchId();
  const userId = profile?.id || null;
  useEffect(() => {
    if (!userId || !branchId || branchId === OVERALL_BRANCH_ID) return undefined; // Overall is read-only: no booking is created there
    const run = () => preloadPickers(userId, branchId);
    if (typeof window.requestIdleCallback === 'function') {
      const h = window.requestIdleCallback(run, { timeout: 2000 });
      return () => window.cancelIdleCallback(h);
    }
    const t = setTimeout(run, 300);
    return () => clearTimeout(t);
  }, [userId, branchId]);
  return null;
};

export default PickerPreload;
