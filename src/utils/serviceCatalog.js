// ZNLY-320: pure logic behind the shared service picker (ServicePicker / ServicePickRow).
import { formatNPR } from '../services/bookingTransformers';

export const MOST_BOOKED_MIN_EACH = 5;
export const MOST_BOOKED_MIN_TOTAL = 20;
export const MOST_BOOKED_MAX = 3;
export const HEADERS_MIN_CATEGORIES = 2;
export const HEADERS_MIN_SERVICES = 8; // headers show when there are MORE than this many services

// counts: [{ service_id, booking_count, last_booked_at }] (last 90 days, one branch). bookable: the services this picker may offer.
// Returns up to 3 service ids: ≥5 bookings each, [] when the branch total in the window is <20. Ties: later last_booked_at, then name.
export function mostBooked(counts, bookable) {
  if (!Array.isArray(counts) || !Array.isArray(bookable) || bookable.length === 0) return [];
  const total = counts.reduce((n, c) => n + (Number(c.booking_count) || 0), 0);
  if (total < MOST_BOOKED_MIN_TOTAL) return [];
  const byId = new Map(bookable.map((s) => [s.id, s]));
  return counts
    .filter((c) => byId.has(c.service_id) && Number(c.booking_count) >= MOST_BOOKED_MIN_EACH)
    .sort((a, b) =>
      (Number(b.booking_count) - Number(a.booking_count))
      || ((Date.parse(b.last_booked_at) || 0) - (Date.parse(a.last_booked_at) || 0))
      || String(byId.get(a.service_id).name).localeCompare(String(byId.get(b.service_id).name)))
    .slice(0, MOST_BOOKED_MAX)
    .map((c) => c.service_id);
}

// categoryOrder: { [categoryName]: display_order }. Ordered categories first (by display_order), unordered ones A–Z after them.
export function categoryGroups(services, categoryOrder = {}) {
  const key = (c) => (Object.prototype.hasOwnProperty.call(categoryOrder, c) ? [0, Number(categoryOrder[c]), ''] : [1, 0, String(c).toLowerCase()]);
  const names = [...new Set(services.map((s) => s.category || 'Other'))];
  names.sort((a, b) => { const x = key(a); const y = key(b); return (x[0] - y[0]) || (x[1] - y[1]) || x[2].localeCompare(y[2]) || String(a).localeCompare(String(b)); });
  return names.map((name) => ({ name, items: services.filter((s) => (s.category || 'Other') === name) }));
}

// Headers rule: 2+ categories AND more than 8 services.
export const showCategoryHeaders = (services) =>
  new Set(services.map((s) => s.category || 'Other')).size >= HEADERS_MIN_CATEGORIES && services.length > HEADERS_MIN_SERVICES;

// The price to show before staff is known: { amount, from }. A tiered service WITH tier rows shows its lowest price ("from"),
// since the booked price depends on who does it. One rule for the list, the Next button, Review and totals.
export function displayPrice(service, tiers) {
  const base = service?.effective_price_npr ?? service?.price_npr;
  if (base == null) return null;
  if (service.price_type === 'tiered' && Array.isArray(tiers) && tiers.length > 0) return { amount: Math.min(Number(service.price_npr ?? base), ...tiers.map(Number)), from: true };
  return { amount: Number(base), from: false };
}

// ZNLY-611: what a combo costs = the sum of its steps (the server charges that, never the combo's own price_npr). summary = one row of
// service_combo_prices(): { step_count, missing_steps, min_total, max_total }. Every step fixed (min = max) -> exact "NPR X"; any step tiered -> "from NPR X".
// `combos` is null until the picker store has loaded it: then say nothing about the price (duration only) rather than show the combo's own number.
export function comboPriceText(summary) {
  if (!summary || !(Number(summary.step_count) > 0)) return 'no steps yet';
  if (Number(summary.missing_steps) > 0) return 'price needs setting';
  const lo = Number(summary.min_total);
  return Number(summary.max_total) === lo ? formatNPR(lo) : `from ${formatNPR(lo)}`;
}

// The same summary computed in the browser from the steps the manager is editing (nothing saved yet): steps = [{ price_npr, price_type, tiers: [tier prices] }].
// Mirrors combo_price_summary (migration 489): each step's lowest / highest of its standard price and tier prices, summed; no price set = price type no_default / calendar_only.
export function comboSummaryFromSteps(steps) {
  const sum = { step_count: steps.length, missing_steps: 0, min_total: 0, max_total: 0 };
  steps.forEach((st) => {
    const tiers = (st.tiers || []).map(Number);
    const all = [Number(st.price_npr), ...tiers];
    if (['no_default', 'calendar_only'].includes(st.price_type) && tiers.length === 0) sum.missing_steps += 1;
    sum.min_total += Math.min(...all);
    sum.max_total += Math.max(...all);
  });
  return sum;
}

// tiers: [price_npr, ...] of the service's tier rows. "from" only for price_type='tiered' WITH tier rows: lowest of base and tiers.
export function priceLine(service, tiers, canViewPrices = true, combos = null) {
  const dur = service.duration_minutes ? `${service.duration_minutes} min` : '';
  if (!canViewPrices) return dur;
  if (service.is_combo) return combos ? [dur, comboPriceText(combos[service.id])].filter(Boolean).join(' · ') : dur;
  const p = displayPrice(service, tiers);
  if (!p) return dur;
  return [dur, `${p.from ? 'from ' : ''}${formatNPR(p.amount)}`].filter(Boolean).join(' · ');
}

// Search: case-insensitive name match, today's order, no grouping.
export const searchServices = (services, q) => {
  const t = String(q || '').trim().toLowerCase();
  return t ? services.filter((s) => String(s.name).toLowerCase().includes(t)) : services;
};

// ZNLY-322: "Fill free staff" only makes sense once a service (so a length) exists: Same = the group service; Different = at least one guest has one.
export const shouldShowFillFree = ({ serviceMode, groupServiceId, people }) =>
  serviceMode === 'same' ? !!groupServiceId : (people || []).some((p) => !!p.serviceId);
