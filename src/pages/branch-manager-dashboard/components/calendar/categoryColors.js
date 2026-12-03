import { useEffect, useSyncExternalStore } from 'react';
import { useOrg } from '../../../../contexts/OrgContext';
import { fetchCategoryColors } from '../../../../services/api';
import { getCardColors } from '../../../../utils/calendarCategoryColors';

// ZNLY-414: the business's categories (name + colour), read once and shared by every card, the hover card and the legend. Only read while the
// switch is ON, so a business that never turns it on makes no extra request. Settings → Categories calls invalidateCategoryColors() after a save.
let state = { orgId: null, categories: null };
let inflight = null;
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
const getSnapshot = () => state;

export function invalidateCategoryColors() {
  state = { orgId: null, categories: null };
  inflight = null;
  emit();
}

function load(orgId) {
  if (inflight === orgId) return;
  inflight = orgId;
  fetchCategoryColors().then(({ data }) => {
    if (inflight !== orgId) return; // invalidated while loading
    state = { orgId, categories: data || [] };
    emit();
  });
}

// { flagOn, categories, colorsFor(booking, statusKey) } — colorsFor is exactly getBookingStatusColors while the switch is OFF.
export function useCategoryColors() {
  const { calendarColorByCategory: flagOn, orgId } = useOrg();
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const fresh = snap.orgId === orgId ? snap.categories : null;
  useEffect(() => { if (flagOn && orgId && fresh === null) load(orgId); }, [flagOn, orgId, fresh]);
  return {
    flagOn: !!flagOn,
    categories: fresh || [],
    colorsFor: (booking, statusKey) => getCardColors(statusKey, booking?.serviceCategory, fresh || [], !!flagOn),
  };
}
