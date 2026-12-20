import { formatClockNow, formatStampNow } from '../utils/clockTime';
// ZNLY-807: staff see where a booking a CUSTOMER moved (migration 527) came from and went to. Pure text/rule helpers (no React, no Supabase): unit-tested in movedBooking.test.js.

export const CUSTOMER_MOVE_REASON = 'Rescheduled by customer on Zennly';
export const GUEST_CANCEL_REASON = 'Cancelled by customer on Zennly';
export const MOVE_ACTOR = 'Zennly (customer)';

/** R1: a customer move is the old row with EXACTLY this reason AND a moved_to_id. A staff move (other reason) or a plain cancel is not. */
export const isCustomerMove = (b) => !!b && b.cancellation_reason === CUSTOMER_MOVE_REASON && !!b.moved_to_id;
/** R4: the guest cancelled it themselves on Zennly (migration 519 writes this reason on the row). */
export const isGuestCancel = (b) => !!b && b.status === 'Cancelled' && b.cancellation_reason === GUEST_CANCEL_REASON;

const dayOf = (date) => {
  const d = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
};
/** "Wed 23 Dec, 10:00am" (a link's brackets, the panel). */
export const slotLabel = (date, time) => (date ? [dayOf(date), time ? formatClockNow(String(time).slice(0, 8)) : ''].filter(Boolean).join(', ') : '');
/** "Wed 23 Dec 10:00am" (the inbox item's second line: no comma, the arrow follows). */
export const slotInline = (date, time) => (date ? [dayOf(date), time ? formatClockNow(String(time).slice(0, 8)) : ''].filter(Boolean).join(' ') : '');

/**
 * The inbox / bell item "Customer rescheduled": body is "<customer> · <services> · <new day, time>" (migration 527). AC1: line 1 = customer · services,
 * line 2 = old -> new. Needs the old row (row.move.from) and the new date/time (the embedded booking); anything missing -> null (the body shows as today).
 */
export function rescheduleLinesFor(row) {
  if (row?.type !== 'booking_rescheduled_by_guest') return null;
  const from = row.move?.from;
  const b = row.booking;
  const parts = String(row.body || '').split(' · ');
  if (!from?.date || !b?.date || parts.length < 2) return null;
  return { head: parts.slice(0, -1).join(' · '), from: slotInline(from.date, from.start_time), to: slotInline(b.date, b.start_time) };
}

/**
 * R4: the chip on the old "New online booking" item. `clock` formats the time as the inbox does (inboxActions.clockOf).
 * customer move -> "Moved by customer · 11:19" (time = the NEW row's created_at, D2); guest cancel -> "Cancelled by customer · 11:19" (the time of the guest-cancel inbox item, move.cancelledAt; the booking's updated_at moves when someone opens it); else null.
 */
export function moveChipText(row, clock) {
  const b = row?.booking;
  if (isCustomerMove(b)) return row.move?.movedAt ? `Moved by customer · ${clock(row.move.movedAt)}` : 'Moved by customer';
  if (isGuestCancel(b)) return row.move?.cancelledAt ? `Cancelled by customer · ${clock(row.move.cancelledAt)}` : 'Cancelled by customer';
  return null;
}

/**
 * The panel's "Moved" lines (R2): `from` = the customer-moved row that led here, `to` = the row this one was moved to, `arrivedAt` = this row's own created_at.
 * One entry per hop; a booking moved twice has both ("Moved again" for the second). Each: { text, link: { label, when, id } }.
 */
export function movedLines({ from, to, arrivedAt }) {
  const out = [];
  if (from) out.push({ text: `Moved by customer on Zennly · ${formatStampNow(arrivedAt, false)}`, link: { id: from.id, label: `from ${from.booking_number}`, when: slotLabel(from.date, from.start_time) } });
  if (to) out.push({ text: `${from ? 'Moved again' : 'Moved'} by customer on Zennly · ${formatStampNow(to.created_at, false)}`, link: { id: to.id, label: `to ${to.booking_number}`, when: slotLabel(to.date, to.start_time) } });
  return out;
}

/**
 * History rows (admin / manager only, as today). The old booking's "Status ... -> Cancelled" row becomes "Rescheduled by customer on Zennly"; the new booking gets a row at its own
 * created_at. `rows` are audit rows; returns new rows (never mutates). `away` = this booking was moved away, `arrivedAt` = created_at when it was reached by a customer move.
 */
export function withMoveHistory(rows, { away, arrivedAt, movedAt }) {
  let out = rows;
  if (away) {
    const i = out.findIndex((r) => r.action_type === 'STATUS_CHANGE' && r.new_data?.status === 'Cancelled');
    const made = (r) => ({ ...r, action_type: 'CUSTOMER_MOVE', changed_by_name: MOVE_ACTOR });
    out = i >= 0 ? out.map((r, j) => (j === i ? made(r) : r)) : (movedAt ? [...out, made({ id: 'move-away', changed_at: movedAt })] : out);
  }
  if (arrivedAt) out = [...out, { id: 'move-arrived', action_type: 'CUSTOMER_MOVE', changed_at: arrivedAt, changed_by_name: MOVE_ACTOR }];
  return out;
}
