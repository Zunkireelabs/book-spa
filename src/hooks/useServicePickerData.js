import { usePickerList } from '../lib/pickerData';

// ZNLY-320: the extras the service picker needs beyond the service list: booking counts (MOST BOOKED), category order, tier prices.
// ZNLY-474: now read from the shared picker store (preloaded with the service list), so the picker opens with its groups already in place.
const EMPTY = { counts: [], categoryOrder: {}, tiers: {}, combos: null };

export default function useServicePickerData(branchId) {
  return usePickerList('serviceExtras', branchId).data || EMPTY;
}
