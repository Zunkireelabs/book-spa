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
// A combo's offer (migration 522), the ONE rule, same as combo_offer_price / combo_offer_amount in SQL. Percent: ROUND(amount * (1 - pct/100), 2). Flat price: the
// combo's whole price, never above the amount (LEAST(flat, amount): an offer never raises a price). pct and flat both null/undefined = no offer.
// toFixed(6) first so a binary-float .4999999 at a cent boundary can't round the wrong way.
export const applyOffer = (amount, pct, flat = null) => {
  if (flat != null) return Math.min(Number(flat), Number(amount));
  return pct == null ? Number(amount) : Math.round(Number((Number(amount) * (100 - Number(pct))).toFixed(6))) / 100;
};

// ZNLY-611: what a combo costs = the sum of its steps (the server charges that, never the combo's own price_npr). summary = one row of
// service_combo_prices(): { step_count, missing_steps, min_total, max_total, offer_percent, offer_flat }. Every step fixed (min = max) -> exact "NPR X"; any step tiered -> "from NPR X".
// A flat price is the whole price whoever does the steps -> always exact "NPR F".
// min_total / max_total are BEFORE the combo's offer; comboPriceText applies it (the price charged), comboOriginalText is the pre-offer text (struck through).
// `combos` is null until the picker store has loaded it: then say nothing about the price (duration only) rather than show the combo's own number.
const comboText = (summary, pct, flat = null) => {
  const lo = Number(summary.min_total);
  return flat != null || Number(summary.max_total) === lo ? formatNPR(applyOffer(lo, pct, flat)) : `from ${formatNPR(applyOffer(lo, pct))}`;
};
export function comboPriceText(summary) {
  if (!summary || !(Number(summary.step_count) > 0)) return 'no steps yet';
  if (Number(summary.missing_steps) > 0) return 'price needs setting';
  return comboText(summary, summary.offer_percent, summary.offer_flat);
}
// The pre-offer text of a combo that has an offer ("NPR 1,800"), else null.
export const comboOriginalText = (summary) =>
  (summary && Number(summary.step_count) > 0 && Number(summary.missing_steps) === 0 && (summary.offer_percent != null || summary.offer_flat != null) ? comboText(summary, null) : null);

// The combo price field in the editor (migration 522). input = null while the field is untouched (it follows the steps), else the text in it. stepsMin = the lowest-tier sum of
// the steps. The override to SAVE: null (follow the steps) when untouched, cleared, not > 0, or EQUAL to the sum (a combo that was never really overridden keeps following its
// steps when their prices change); else the typed number. Never returns an override equal to the sum.
export function comboOverrideFromInput(input, stepsMin) {
  if (input == null || String(input).trim() === '') return null;
  const n = Number(input);
  if (!(n > 0)) return null;
  return Math.abs(n - Number(stepsMin)) < 0.005 ? null : n;
}
// What the field shows: what was typed, else the sum of the steps ('' while there is none to show).
export const comboPriceFieldValue = (input, stepsMin) => (input != null ? String(input) : Number(stepsMin) > 0 ? String(Number(stepsMin)) : '');

// The same summary computed in the browser from the steps the manager is editing (nothing saved yet): steps = [{ price_npr, price_type, tiers: [tier prices] }].
// Mirrors combo_price_summary (migration 489/522): each step's lowest / highest of its standard price and tier prices, summed; no price set = price type no_default / calendar_only.
// offerPercent / offerFlat: the combo's % or flat-price offer being edited (null = none), carried so comboPriceText shows the after-offer price. A flat price counts only
// while it is > 0 and below the lowest sum (the server's rule, combo_price_summary): else offer_flat is null, like an offer that is off.
// priceOverride: the admin's own price for the combo (null = none): it replaces the sum as the base (min = max = override), the sum stays in steps_min_total / steps_max_total.
export function comboSummaryFromSteps(steps, offerPercent = null, offerFlat = null, priceOverride = null) {
  const sum = { step_count: steps.length, missing_steps: 0, min_total: 0, max_total: 0, offer_percent: offerPercent, offer_flat: null, price_override: null };
  steps.forEach((st) => {
    const tiers = (st.tiers || []).map(Number);
    const all = [Number(st.price_npr), ...tiers];
    if (['no_default', 'calendar_only'].includes(st.price_type) && tiers.length === 0) sum.missing_steps += 1;
    sum.min_total += Math.min(...all);
    sum.max_total += Math.max(...all);
  });
  sum.steps_min_total = sum.min_total;
  sum.steps_max_total = sum.max_total;
  if (priceOverride != null && Number(priceOverride) > 0) { sum.price_override = Number(priceOverride); sum.min_total = sum.max_total = sum.price_override; }
  if (offerFlat != null && Number(offerFlat) > 0 && Number(offerFlat) < sum.min_total) sum.offer_flat = Number(offerFlat);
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
