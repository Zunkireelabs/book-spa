// Delta "apply changes" (ZNLY-391): pure decisions, no DB. history.js feeds it rows and runs the SQL.
import { normName } from './parse.js';

const cents = (n) => Math.round(Number(n) * 100);
export const addMin = (time, m) => { const t = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) + m; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}:00`; };
export const CLOSED = ['Completed', 'Cancelled', 'No Show'];

// e: the stored booking {status, base_amount, discount_amount, date, start_time, dur, th, sv}; l: the Fresha plan line.
export function kindsOf(e, l) {
  const k = [];
  if (e.status !== l.status) k.push('status');
  if (cents(e.base_amount) !== l.price) k.push('price');
  if (cents(e.discount_amount) !== l.discount) k.push('discount');
  if (String(e.date).slice(0, 10) !== l.date) k.push('date');
  if (String(e.start_time).slice(0, 8) !== l.time) k.push('time');
  if (Number(e.dur) !== l.duration) k.push('duration');
  if (normName(e.th) !== normName(l.staff)) k.push('staff');
  if (normName(e.sv) !== normName(l.service)) k.push('service');
  return k;
}

// Why a changed booking must NOT be overwritten (null = safe to apply). The import only ever writes Confirmed for a Booked appointment,
// so any other stored status means a person changed it in Zennly. edited = an audit_logs row with a session user (changed_by not null) after the cutoff; the importer itself has no session user.
// A closed booking (same status in Fresha) whose only difference is price/discount is a money CORRECTION of the import's own value (ZNLY-478), allowed
// unless its day is closed in Zennly (locked) or a person touched it. Any other change to a closed booking stays refused.
export const MONEY_ONLY = (kinds = []) => kinds.length > 0 && kinds.every((k) => k === 'price' || k === 'discount');
export function skipReason({ e, l, edited, foreignPay, hasPay, invPaid, kept, locked, kinds }) {
  if (kept) return 'kept by owner (left exactly as it is in Zennly)';
  if (locked) return 'its day is closed in Zennly (day close locks the booking)';
  if (edited) return 'edited in Zennly after the import (audit log shows a user change)';
  if (foreignPay) return 'a payment was recorded in Zennly (not from Fresha)';
  if (CLOSED.includes(e.status) && e.status === l.status && MONEY_ONLY(kinds)) return null;
  if (CLOSED.includes(e.status)) return `already ${e.status} in Zennly (closed bookings are immutable)`;
  if (e.status !== 'Confirmed') return `status in Zennly is ${e.status} (the import never writes that: someone changed it)`;
  if ((l.status === 'Cancelled' || l.status === 'No Show') && (hasPay || invPaid)) return `${l.status} in Fresha but money is attached (refund handling is not part of this step)`;
  return null;
}

// Column values for the field update (status is applied separately, last: Completed is immutable). Fresha's duration is kept, not the menu's.
export function fieldPatch(l, { sv, thId, thName, adminId }) {
  return {
    service_id: sv.id, therapist_id: thId, date: l.date, start_time: l.time, end_time: addMin(l.time, l.duration),
    base_amount: l.price / 100, discount_amount: l.discount / 100, final_amount: (l.price - l.discount) / 100,
    discount_status: l.discount > 0 ? 'approved' : 'none', discount_approved_by: l.discount > 0 ? adminId : null, discount_reason: l.discount > 0 ? 'Discount from Fresha import' : null,
    service_name_snapshot: sv.name, service_duration_snapshot: l.duration, service_price_snapshot: l.price / 100, therapist_name_snapshot: thName, service_category_snapshot: sv.category,
  };
}

// Pure (ZNLY-478): how one Fresha bill's payments split, in paisa, nothing rounded and nothing lost. Slots in order: each appointment line up to its
// final price (price - discount), then the bill's extra (sold besides the appointments), then the tip (only what was paid above gross). What is left is orphan.
// parts: { slot: line index or 'extra', pay, amount }.
export function splitInvoice(inv) {
  const pays = inv.payments.filter((p) => p.type === 'Sale');
  const caps = [...inv.lines.map((l) => l.price - l.discount), ...(inv.extra > 0 ? [inv.extra] : [])];
  const total = pays.reduce((a, p) => a + p.amount, 0);
  let tip = inv.tips;
  if (inv.tips > 0 && total < inv.gross + inv.tips) tip = Math.max(0, total - Math.min(total, inv.gross)); // a tip is only what was paid above gross
  const parts = [], orphan = []; let li = 0, used = 0;
  pays.forEach((p, i) => {
    let amt = p.amount - (i === pays.length - 1 ? tip : 0);
    while (amt > 0 && li < caps.length) {
      const take = Math.min(amt, caps[li] - used);
      if (take > 0) { parts.push({ slot: li < inv.lines.length ? li : 'extra', pay: p, amount: take }); used += take; amt -= take; }
      if (used >= caps[li]) { li++; used = 0; } else if (take <= 0) break;
    }
    if (amt > 0) orphan.push({ pay: p, amount: amt });
  });
  return { parts, tip, orphan };
}

// ZNLY-558 double entry. zn = Zennly bookings of the org that carry NO Fresha key of this export (made in Zennly, marketplace, a ref Fresha no longer has).
// Same customer (id, phone or typed name; a walk-in never matches by name) on the same day: hit = same start time (the same visit), others = other times (check only).
export const digits10 = (s) => String(s || '').replace(/\D/g, '').slice(-10);
export function visitMatch(l, zn, { cid, phone }) {
  const ph = digits10(phone);
  const sameCust = (z) => (cid && z.cid === cid) || (ph.length >= 7 && digits10(z.ph) === ph) || (!l.walkIn && z.nm === String(l.name).trim().toLowerCase());
  const day = zn.filter((z) => z.date === l.date && sameCust(z));
  const hit = day.find((z) => z.time === l.time.slice(0, 5)) || null;
  return { hit, others: hit ? [] : day };
}

// ZNLY-558: Fresha money not in Zennly yet (first payments, extra, tip) lands only on bookings no guard protects. guard: id -> reason or null.
export const guardedOf = (ids, guard) => [...new Set(ids)].filter((id) => guard.get(id));
