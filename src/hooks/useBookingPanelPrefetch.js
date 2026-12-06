// ZNLY-495 step 9 (audit P3): warm the booking panel's one read (get_booking_panel) while the pointer rests on a card / row, so the click opens it with 0 requests.
// Read-only (never acknowledges anything: that stays in the panel's open effect), debounced 150 ms, at most one read in flight, the last booking asked wins.
// Touch has no hover: skipped (the tap itself opens the panel).
import { useContext, useCallback, useRef } from 'react';
import OrgContext from '../contexts/OrgContext';
import { useActiveBranchId } from '../contexts/BranchContext';
import { prefetchBookingPanel } from '../services/api';

const DELAY_MS = 150;
let timer = null; let inflight = false; let next = null;
function run(opts) {
  if (inflight) { next = opts; return; }
  inflight = true;
  prefetchBookingPanel(opts).finally(() => { inflight = false; if (next) { const n = next; next = null; run(n); } });
}
export const schedulePanelPrefetch = (opts) => { clearTimeout(timer); timer = setTimeout(() => run(opts), DELAY_MS); };
export const cancelPanelPrefetch = () => { clearTimeout(timer); timer = null; };

/** { onEnter(e), onLeave() } for a card or row. `booking` is the calendar / list booking (bookingId, customerId, customerPhone). */
export function useBookingPanelPrefetch(booking) {
  const multi = !!useContext(OrgContext)?.multiServiceBookings;
  const branchId = useActiveBranchId();
  const ref = useRef(booking); ref.current = booking;
  const onEnter = useCallback((e) => {
    const b = ref.current;
    if (!b?.bookingId || !branchId || e?.pointerType === 'touch') return;
    schedulePanelPrefetch({ booking: b, multi, branchId });
  }, [multi, branchId]);
  return { onEnter, onLeave: cancelPanelPrefetch };
}
