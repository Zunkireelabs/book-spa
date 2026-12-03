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
export function skipReason({ e, l, edited, foreignPay, hasPay, invPaid, kept }) {
  if (kept) return 'kept by owner (left exactly as it is in Zennly)';
  if (edited) return 'edited in Zennly after the import (audit log shows a user change)';
  if (foreignPay) return 'a payment was recorded in Zennly (not from Fresha)';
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
