import { readUse24h } from './clockPref';
import { formatClockRange } from './clockTime';
// Time-aware staff list for the shared Staff picker (ZNLY-300). Pure: callers pass already-fetched data.
// Minutes are Nepal-local minutes since midnight for ONE day. "Assigned" never appears here: it only ever means "on this booking".
const ACTIVE = (b) => !['cancelled', 'no show', 'completed'].includes(String(b.status || '').toLowerCase());
const mins = (t) => { if (t == null || t === '') return null; const [h, m] = String(t).slice(0, 5).split(':').map(Number); return h * 60 + (m || 0); };

/** "1:15pm" / "1–2:30" helpers for the pill and group headings. */
export const clockShort = (m) => { if (readUse24h()) return hhmm(m); const h = Math.floor(m / 60) % 24; return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, '0')}`; };
const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const ap = (m) => (readUse24h() ? '' : Math.floor(m / 60) % 24 >= 12 ? 'pm' : 'am');
const trim0 = (s) => s.replace(/:00$/, '');
/** "11:00am–1:00pm", "2:00–2:30pm" (24h: "11:00–13:00"): the ONE range look, shared with every other staff screen. */
export const rangeLabel = (a, b) => formatClockRange(hhmm(a), hhmm(b), readUse24h());
export const rangeClock = rangeLabel;
export const clockAmPm = (m) => `${clockShort(m)}${ap(m)}`;
export const pillRange = rangeLabel; // Busy / Free lines use the same range look

/** Raw calendar bookings (snake_case) of `date` (no date = all given) -> { [staffId]: [{ start, end, customer, service }] }, active only, `excludeBookingId` / `excludeIds` left out. */
export function staffDayRanges(bookings, { date, excludeBookingId = null, excludeIds = null, defaultMinutes = 60 } = {}) {
  const out = {};
  for (const b of bookings || []) {
    if (!ACTIVE(b) || (date && b.date !== date) || (excludeBookingId && b.id === excludeBookingId) || excludeIds?.has?.(b.id)) continue;
    const start = mins(b.start_time);
    if (start == null) continue;
    const end = mins(b.end_time) ?? start + defaultMinutes;
    const ids = b.booking_therapists?.length ? b.booking_therapists.map((bt) => bt.therapist_id) : b.therapist_id ? [b.therapist_id] : [];
    const customer = b.customer_name || b.walk_in_label || '';
    const service = b.service?.name || b.service_name_snapshot || '';
    // ZNLY-791: a combo's person is held per STEP (booking_combo_items), at the step's own time, not for the whole booking.
    const steps = (b.booking_combo_items || []).filter((i) => i.therapist_id && mins(i.start_time) != null);
    if (steps.length) {
      for (const i of steps) (out[i.therapist_id] ||= []).push({ start: mins(i.start_time), end: mins(i.end_time) ?? mins(i.start_time) + defaultMinutes, customer, service: i.service?.name || service });
      continue;
    }
    for (const id of ids) (out[id] ||= []).push({ start, end, customer, service });
  }
  return out;
}

const overlaps = (r, s, e) => s < r.end && e > r.start;

/** ZNLY-404: the ONE wording for "this person already has a booking then" when the org allows overlaps (nothing is blocked; it only warns). */
export const overlapLine = (c) => `⚠ Overlaps ${[c.customer, formatClockRange(hhmm(c.start), hhmm(c.end), readUse24h()), c.service && `(${c.service})`].filter(Boolean).join(' ')}. You can still book it.`;

/** The first booking (earliest start) of `bookingsOfDay` that `person` (id or {id}) has inside [start, end) minutes, or null. Touching ends (end == start) do not clash. */
export function overlapNote(person, start, end, bookingsOfDay, excludeIds = null) {
  const id = person?.id ?? person;
  const hit = (staffDayRanges(bookingsOfDay, { excludeIds: excludeIds ? new Set(excludeIds) : null })[id] || []).filter((r) => overlaps(r, start, end)).sort((a, b) => a.start - b.start)[0];
  return hit ? { customer: hit.customer, service: hit.service, start: hit.start, end: hit.end } : null;
}

/** Rows of the booking being made ([{ staffId, start, end, service }] minutes) as day bookings, so a person picked twice in ONE booking also warns. */
export const ownRowBookings = (rows, date = null, customer = 'this booking') => (rows || []).filter((r) => r.staffId && Number.isFinite(r.start) && Number.isFinite(r.end))
  .map((r, i) => ({ id: `own-${i}`, date, status: 'Confirmed', therapist_id: r.staffId, start_time: hhmm(r.start), end_time: hhmm(r.end), customer_name: customer, service_name_snapshot: r.service || '' }));

/**
 * ZNLY-418: the ONE "does this person do this service?" rule, the same as the database guard (check_therapist_booking_guards).
 * index = fetchServiceStaffIndex(): { lists, home, names }. A service with NO list rows at the booking's branch = everyone can do it.
 * With rows, only listed staff do it. A visitor (home branch is not the booking's branch) is judged on the home branch's list of the
 * same-named service. Unknown index / service / person = ok (never lock people on missing data). -> { ok, reason: 'not_listed' | null }
 */
export function eligibleFor(index, { serviceId, therapistId, branchId = null } = {}) {
  if (!index || !serviceId || !therapistId) return { ok: true, reason: null };
  const { lists = {}, home = {}, names = {} } = index;
  const onList = (sid) => (lists[sid] || []).includes(therapistId);
  const hasListAt = (sid, b) => !!b && (lists[sid] || []).some((t) => home[t] === b);
  const mine = home[therapistId];
  const at = branchId || mine;
  let ok;
  if (mine && at && mine !== at) {
    const key = names[serviceId];
    const same = key ? Object.keys(names).filter((sid) => names[sid] === key) : [serviceId];
    ok = same.some((sid) => onList(sid) || !hasListAt(sid, mine));
  } else ok = !hasListAt(serviceId, at) || onList(serviceId);
  return ok ? { ok: true, reason: null } : { ok: false, reason: 'not_listed' };
}

/**
 * Group people for a slot [slotStart, slotEnd).
 *  free  = not off, no overlapping booking; eligible (can do the service) first, then fewest booked minutes, last person, A-Z
 *  busy  = overlapping booking (still selectable); busyRange = the overlapping range(s) as { start, end }
 *  off   = off/leave (not selectable), reason from offById
 *  bestIds = up to `max` free + eligible people by the rule above, never one in `excludeIds` (not pickable, e.g. held by another guest); empty when nobody qualifies
 * eligibleIds null/empty = nobody is restricted (everyone can do it). `isEligible(person) => boolean` (eligibleFor) replaces eligibleIds when given.
 */
export function arrangeByTime(people, { slotStart, slotEnd, rangesById = {}, offById = {}, eligibleIds = null, isEligible = null, lastStaffId = null, max = 1, excludeIds = null } = {}) {
  const elig = eligibleIds && eligibleIds.length ? new Set(eligibleIds) : null;
  const booked = (id) => (rangesById[id] || []).reduce((t, r) => t + (r.end - r.start), 0);
  const info = (p) => ({ person: p, bookedMinutes: booked(p.id), bookings: (rangesById[p.id] || []).length, eligible: isEligible ? !!isEligible(p) : (!elig || elig.has(p.id)) });
  const free = []; const busy = []; const off = [];
  for (const p of people) {
    if (offById[p.id]) { off.push({ ...info(p), reason: offById[p.id] }); continue; }
    const hit = (rangesById[p.id] || []).filter((r) => overlaps(r, slotStart, slotEnd));
    if (hit.length) {
      busy.push({ ...info(p), busyRange: { start: Math.min(...hit.map((r) => r.start)), end: Math.max(...hit.map((r) => r.end)) } });
    } else free.push(info(p));
  }
  const nm = (x) => String(x.person.name || '');
  const rank = (a, b) => (b.eligible - a.eligible)
    || (a.bookedMinutes - b.bookedMinutes)
    || ((b.person.id === lastStaffId) - (a.person.id === lastStaffId))
    || nm(a).localeCompare(nm(b));
  free.sort(rank);
  busy.sort((a, b) => a.busyRange.start - b.busyRange.start || nm(a).localeCompare(nm(b)));
  off.sort((a, b) => nm(a).localeCompare(nm(b)));
  const bestIds = free.filter((x) => x.eligible && !(excludeIds && excludeIds.has(x.person.id))).slice(0, Math.max(0, max)).map((x) => x.person.id);
  return { free, busy, off, bestIds, noneFree: free.length === 0 };
}

/**
 * Is the staff pick incomplete? The app's one couple rule: a couple service with staff required needs 2 picks.
 *  optional (service/room needs no staff) -> never incomplete
 *  couple -> fewer than 2 (zeroOk: 0 is allowed, so only 1 pick is incomplete)
 *  single -> 0 picks (zeroOk: never)
 * Booking panel (assigning): zeroOk false. New booking (can save unassigned): zeroOk true.
 */
export function staffPickIncomplete({ isCouple = false, optional = false, count = 0, zeroOk = false } = {}) {
  if (optional) return false;
  if (isCouple) return zeroOk ? count === 1 : count < 2;
  return zeroOk ? false : count === 0;
}

/** ZNLY-310: the Off group heading / row line follow the slot's date: "Off today" stays only for today (Nepal), else "Off Mon 23 Nov". Leave text is untouched. */
export function offDayLabel(date, today) {
  if (!date || date === today) return 'Off today';
  return `Off ${new Date(`${date}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '')}`;
}
export const offReasonFor = (reason, date, today) => (reason === 'Off today' ? offDayLabel(date, today) : reason);

/**
 * ZNLY-310: the ONE rule for a picked-staff row (Rebook / Add service, Waitlist, combo steps).
 * { name, statusLine, pill, problem }. slot = { start, end } minutes; without a valid slot the row is plain (no status).
 * off -> problem "X is off today" / "X is off Mon 23 Nov" (same wording as the list); busy -> pill + line, and `problem` too unless busyOk
 * (the Waitlist: busy is pickable); free -> "Free 2:00–3:00pm".
 */
export function pickedRowStatus(person, { slot = null, rangesById = {}, offById = {}, date = null, today = null, busyOk = false } = {}) {
  if (!person) return { name: '', statusLine: '', pill: null, problem: '' };
  const name = person.name || '';
  const s = slot && Number.isFinite(slot.start) ? slot.start : null;
  const e = slot && Number.isFinite(slot.end) ? slot.end : null;
  if (s == null || e == null) return { name, statusLine: '', pill: null, problem: '' };
  if (offById[person.id]) {
    const label = offReasonFor(offById[person.id], date, today);
    return { name, statusLine: label, pill: null, problem: `${name} is ${label.charAt(0).toLowerCase()}${label.slice(1)}` };
  }
  const hit = (rangesById[person.id] || []).filter((r) => overlaps(r, s, e));
  if (hit.length) {
    const range = pillRange(Math.min(...hit.map((r) => r.start)), Math.max(...hit.map((r) => r.end)));
    const first = [...hit].sort((a, b) => a.start - b.start)[0];
    return { name, statusLine: `Busy ${range}`, pill: 'busy', problem: busyOk ? '' : `${name} is busy ${range}`, note: busyOk ? overlapLine(first) : '' };
  }
  return { name, statusLine: `Free ${rangeLabel(s, e)}`, pill: 'free', problem: '' };
}

/** 'HH:MM' or 'HH:MM:SS' -> minutes since midnight; null for empty / invalid. */
export const clockToMin = (t) => {
  if (!t) return null;
  const [h, m] = String(t).slice(0, 5).split(':').map(Number);
  return Number.isFinite(h) ? h * 60 + (Number.isFinite(m) ? m : 0) : null;
};

/**
 * ZNLY-318: one row for 1-2 picked people (couple service). Same fields as pickedRowStatus: the first problem wins, a busy person
 * makes the pill Busy, else Free; the line is the first non-free line (or the shared free window).
 */
export function pickedRowStatusMulti(people, opts = {}) {
  const list = (people || []).filter(Boolean);
  if (list.length === 0) return { names: [], statusLine: '', pill: null, problem: '' };
  const all = list.map((p) => pickedRowStatus(p, opts));
  const problem = all.find((x) => x.problem)?.problem || '';
  const worst = all.find((x) => x.pill !== 'free' && x.statusLine) || all.find((x) => x.statusLine) || all[0];
  const pill = all.some((x) => x.pill === 'busy') ? 'busy' : all.every((x) => x.pill === 'free') ? 'free' : null;
  return { names: all.map((x) => x.name), statusLine: worst.statusLine, pill, problem, note: all.find((x) => x.note)?.note || '' };
}

/** { [id]: 'Off today' | 'On leave' } from the calendar's attendance map (id -> 'Absent' | 'Leave' | ...) and shift rows for `date`. */
export function offStaffReasons(people, { attendanceMap = {}, shiftsByTherapist = {}, date } = {}) {
  const out = {};
  for (const p of people || []) {
    const a = attendanceMap[p.id];
    const row = shiftsByTherapist?.[p.id]?.[date];
    if (a) out[p.id] = /leave/i.test(a) ? 'On leave' : 'Off today';
    else if (row && row.works === false && (row.source === 'roster' || row.source === 'weekly')) out[p.id] = 'Off today';
  }
  return out;
}

// ── Group booking (ZNLY-303): one staff pick per guest, all guests start together ───────────────────────────────────────────
// guests: [{ idx, staffId, start, end, serviceId }] (minutes). Pure: no React, no fetching.
const overlapGuests = (a, b) => a.start < b.end && a.end > b.start;

/** { [guestIdx]: { [staffId]: otherGuestIdx } }: staff already held by ANOTHER guest whose time overlaps (they can't be picked again here). */
export function staffHeldByOthers(guests, { allowOverlap = false } = {}) {
  const out = {};
  for (const g of guests) {
    const held = {};
    for (const o of guests) {
      if (allowOverlap) break;   // ZNLY-389: the org lets one person hold overlapping bookings
      if (o.idx === g.idx || !o.staffId || !overlapGuests(g, o)) continue;
      if (held[o.staffId] == null) held[o.staffId] = o.idx;
    }
    out[g.idx] = held;
  }
  return out;
}

/**
 * Picks that no longer fit. { [guestIdx]: { kind: 'off' | 'busy' | 'clash', staffId, range?, withIdx? } }.
 *  off   = the person is off/on leave that day; busy = an existing booking overlaps the guest's slot;
 *  clash = the same person is held by an earlier guest at an overlapping time (the earlier guest keeps the pick).
 */
export function pickProblems(guests, { rangesById = {}, offById = {}, allowOverlap = false } = {}) {
  const out = {};
  for (const g of guests) {
    if (!g.staffId) continue;
    if (offById[g.staffId]) { out[g.idx] = { kind: 'off', staffId: g.staffId, reason: offById[g.staffId] }; continue; }
    if (allowOverlap) continue;   // ZNLY-389: the org lets one person hold overlapping bookings, so busy/clash are not problems
    const hit = (rangesById[g.staffId] || []).filter((r) => overlaps(r, g.start, g.end));
    if (hit.length) { out[g.idx] = { kind: 'busy', staffId: g.staffId, range: { start: Math.min(...hit.map((r) => r.start)), end: Math.max(...hit.map((r) => r.end)) } }; continue; }
    const other = guests.find((o) => o.idx < g.idx && o.staffId === g.staffId && overlapGuests(g, o));
    if (other) out[g.idx] = { kind: 'clash', staffId: g.staffId, withIdx: other.idx };
  }
  return out;
}

/**
 * "Fill free staff": gives every guest WITHOUT staff a different free person. Never touches a guest who already has staff,
 * never picks Busy/Off, never a person held by an overlapping guest. Best fit (free + eligible, fewest minutes) first.
 * Returns { picks: { [idx]: staffId }, filled: [idx], unfilled: [idx] }. `unfilled` = empty guests nobody was free for.
 */
export function fillFreeStaff(guests, { people = [], rangesById = {}, offById = {}, eligibility = null, branchId = null, lastStaffId = null } = {}) {
  const current = guests.map((g) => ({ ...g }));
  const picks = {}; const filled = []; const unfilled = [];
  for (const g of current) {
    if (g.staffId) continue;
    const { free } = arrangeByTime(people, {
      slotStart: g.start, slotEnd: g.end, rangesById, offById,
      isEligible: eligibility && g.serviceId ? (p) => eligibleFor(eligibility, { serviceId: g.serviceId, therapistId: p.id, branchId }).ok : null, lastStaffId, max: people.length,
    });
    const held = staffHeldByOthers(current)[g.idx];
    const pick = free.find((x) => x.eligible && held[x.person.id] == null); // ZNLY-418: never auto-pick someone not on the service's staff list
    if (!pick) { unfilled.push(g.idx); continue; }
    g.staffId = pick.person.id;
    picks[g.idx] = pick.person.id; filled.push(g.idx);
  }
  return { picks, filled, unfilled };
}

/** Undo for fillFreeStaff: { [idx]: staffId } of the guests to clear. Restores exactly what was empty; a guest changed since the fill is left alone. */
export function undoFill(staffByIdx, picks) {
  const next = { ...staffByIdx };
  for (const [idx, id] of Object.entries(picks || {})) if (next[idx] === id) next[idx] = '';
  return next;
}

/** ZNLY-404: a 1-service reschedule target that overlaps another booking of the staff member, when the org allows overlaps (else null: today's behaviour). */
export function singleMoveOverlap({ allow, staffId, date, startTime, minutes, bookings, ownId }) {
  const s = clockToMin(startTime);
  if (!allow || !staffId || !minutes || s == null) return null;
  return overlapNote(staffId, s, s + minutes, (bookings || []).filter((b) => b.date === date), [ownId]);
}

/** The customer's own active booking (raw, snake_case) on the day that overlaps [start, end) minutes, or null: one person can't be in two chairs.
 *  Touching ends don't clash. `excludeIds` = the bookings being edited. Returns { start, end, service, staffIds }. */
export function customerOverlap(customerId, start, end, bookingsOfDay, excludeIds = null) {
  if (!customerId || start == null || end == null) return null;
  const skip = excludeIds ? new Set(excludeIds) : null;
  const hits = [];
  for (const b of bookingsOfDay || []) {
    if (b.customer_id !== customerId || !ACTIVE(b) || skip?.has(b.id)) continue;
    const s = mins(b.start_time);
    if (s == null) continue;
    const e = mins(b.end_time) ?? s + 60;
    if (start < e && end > s) hits.push({ start: s, end: e, service: b.service?.name || b.service_name_snapshot || '', staffIds: b.booking_therapists?.length ? b.booking_therapists.map((bt) => bt.therapist_id) : b.therapist_id ? [b.therapist_id] : [] });
  }
  return hits.sort((a, b) => a.start - b.start)[0] || null;
}
