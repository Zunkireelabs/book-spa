import { displayPrice } from '../../../../utils/serviceCatalog';
// ZNLY-402 piece 3b: pure helpers for "+ Add another service" in the New booking panel (orgs with "Several services in one booking" ON).
// The first service is the panel's own Service row; every extra row is { key, serviceId, therapistId, start } where `start` is '' until the user edits
// it (then the row starts when the previous service ends).

const toMin = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
export const minToClock = (v) => `${String(Math.floor(v / 60) % 24).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;

let seq = 0;
export const newRow = () => ({ key: `x${Date.now().toString(36)}${seq++}`, serviceId: '', therapistId: '', start: '' });

/** [{ start, end, startMin, endMin, edited }] for each extra row, chained from the first service's end. */
// `freeFrom(staffId, from, minutes)` (optional) moves a row that has no hand-set start past that staff's own bookings: same staff stays, the service waits for them.
export function rowTimes(rows, services, firstStart, firstDuration, freeFrom) {
  const byId = new Map((services || []).map((s) => [s.id, s]));
  let prevEnd = (toMin(firstStart) ?? 0) + (firstDuration || 60);
  return (rows || []).map((r) => {
    const own = toMin(r.start);
    const dur = byId.get(r.serviceId)?.duration_minutes || 0;
    const startMin = own ?? (freeFrom && r.therapistId && dur ? freeFrom(r.therapistId, prevEnd, dur) : prevEnd);
    const endMin = startMin + dur;
    const waitFrom = own == null && startMin > prevEnd ? prevEnd : null;   // the staff is busy right after the previous service: the row waits, the user may start it now with someone else
    prevEnd = endMin;
    return { start: minToClock(startMin), end: minToClock(endMin), startMin, endMin, edited: own != null, waitFrom };
  });
}

/** The booking total over the first service and the extra rows. `approx` = a tiered service is in it (its price depends on who does it). */
export function bookingTotal(first, rows, services, tiers = {}, firstPrice = '') {
  const byId = new Map((services || []).map((s) => [s.id, s]));
  const all = [[first, firstPrice], ...(rows || []).map((r) => [byId.get(r.serviceId), r.price])].filter(([sv]) => sv);
  let total = 0; let approx = false; let known = true;
  for (const [s, typed] of all) {
    if (typed !== '' && typed != null && Number.isFinite(Number(typed))) { total += Number(typed); continue; }
    const p = displayPrice(s, tiers[s.id]);
    if (!p) { known = false; continue; }
    total += p.amount;
    if (s.price_type === 'tiered') approx = true;
  }
  return { total, approx, known, count: all.length };
}

/** Why Create must wait, or '' when every extra row is filled. */
export const rowsIncompleteReason = (rows, offset = 0) => {
  const k = (rows || []).findIndex((r) => !r.serviceId);
  return k < 0 ? '' : `Pick a service for service ${k + 2 + offset}`;
};

/** A changed price with its reason, saved through edit_checkout_line once the booking exists; undefined = the list price. */
export const priceEditOf = (price, reason) => (price !== '' && price != null ? { price: Number(price), reason } : undefined);

/** The `services` list createBookingGroup takes: the first service, then each extra row, with its own start and staff. */
export function toGroupServices({ first, firstStart, firstTherapistIds, firstPrice, rows, services, overrides = [], overrideNotes = [], freeFrom }) {
  const byId = new Map((services || []).map((s) => [s.id, s]));
  const times = rowTimes(rows, services, firstStart, first?.duration_minutes, freeFrom);
  return [
    { id: first.id, name: first.name, duration_minutes: first.duration_minutes, startTime: firstStart, therapistIds: firstTherapistIds?.length ? firstTherapistIds : null, priceEdit: firstPrice, ...(overrides[0] ? { overrideNeeded: true, overrideNote: overrideNotes[0] } : {}) },
    ...rows.map((r, i) => {
      const s = byId.get(r.serviceId);
      return { id: s.id, name: s.name, duration_minutes: s.duration_minutes, startTime: times[i].start, therapistIds: r.therapistId ? [r.therapistId] : null, priceEdit: priceEditOf(r.price, r.priceReason), ...(overrides[i + 1] ? { overrideNeeded: true, overrideNote: overrideNotes[i + 1] } : {}) };
    }),
  ];
}

/**
 * The same staff member in two services of THIS booking at overlapping times (refused by the database unless the org allows overlap).
 * `slots`: [{ ids: [staffId], startMin, endMin }] in service order (the first service, then each extra row). Returns { rowIndex (0 = first service): text } for the LATER service of each clash.
 */
export function ownOverlaps(slots, nameOf = () => 'This person', offset = 0) {
  const out = {};
  for (let i = 1; i < slots.length; i++) {
    for (let j = 0; j < i && out[i] == null; j++) {
      const shared = (slots[i].ids || []).find((id) => id && (slots[j].ids || []).includes(id));
      if (shared && slots[i].startMin < slots[j].endMin && slots[j].startMin < slots[i].endMin) {
        out[i] = `${nameOf(shared)} is already in service ${j + 1 + offset} at this time. Pick another time or someone else.`;
      }
    }
  }
  return out;
}

/** What the STAFF row of a service card must say: its own live problem, else a refusal about this card's staff (so it never shows "Free" next to a "busy" refusal). '' = show the normal Free / Busy chip. */
export const staffRowProblem = ({ liveText = '', refused = false, errorStaff = false, hasStaff = false, errorText = '', staffName = '' }) => {
  if (liveText) return liveText;
  if (!(refused && errorStaff && hasStaff && errorText)) return '';
  // Pickers that cannot tell which one the refusal is about (group guests, combo steps) match the refusal text to the picked person's name.
  if (staffName && !errorText.toLowerCase().includes(String(staffName).toLowerCase())) return '';
  return errorText;
};

/**
 * Where each person of a group starts (minutes). A start typed by hand (`manual`) stays. Otherwise it is `base`, pushed to when the same staff
 * member is free if a person above (or that person's extra services, from `rowsAt(i, start)`) or one of their own bookings that day (`freeFrom`) has them then.
 */
export function stackGuestStarts(guests, base, allowOverlap, rowsAt = () => [], freeFrom = null) {
  const busy = {};
  const take = (id, s0, e0) => { if (id) (busy[id] ||= []).push([s0, e0]); };
  return guests.map((g, i) => {
    let start = g.manual ?? base;
    if (!allowOverlap && g.staffId && g.manual == null) {
      for (let moved = true; moved;) { moved = false; for (const [b0, b1] of busy[g.staffId] || []) if (start < b1 && start + g.dur > b0) { start = b1; moved = true; }
        const free = freeFrom ? freeFrom(g.staffId, start, g.dur) : start; // the staff member's own bookings that day
        if (free > start) { start = free; moved = true; } }
    }
    take(g.staffId, start, start + g.dur);
    rowsAt(i, start).forEach((r) => take(r.staffId, r.start, r.end));
    return start;
  });
}
