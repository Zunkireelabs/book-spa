// Pure helpers for the Checkout dialog (PaymentModal): the cash change helper
// and the success-state receipt (WhatsApp summary; the printed bill is utils/buildBill.js since ZNLY-410). UI-only — none
// of this is persisted, and none of it touches the payment write path.
import { toE164 } from './phone';

const round2 = (n) => Math.round(Number(n) * 100) / 100;

export const fmtNum = (n) => Number(n || 0).toLocaleString('en-IN');

/**
 * Change owed back for a cash tender. Only meaningful when the guest handed
 * over MORE than the cash amount being collected — otherwise null (the helper
 * row stays hidden).
 */
export function computeChange(received, cashAmount) {
  const r = Number(received);
  const c = Number(cashAmount);
  if (!(r > 0) || !(c >= 0) || !(r > c)) return null;
  return round2(r - c);
}

/**
 * Quick-cash buttons for the change helper: the next convenient note amounts
 * strictly above the cash amount (the next multiple of 500, 1,000, 5,000 and
 * 10,000), deduped, ascending, at most 3. Empty when there is no cash to collect.
 */
export function quickCashOptions(cashAmount) {
  const c = Number(cashAmount);
  if (!(c > 0)) return [];
  const next = [500, 1000, 5000, 10000].map((step) => (Math.floor(c / step) + 1) * step);
  return [...new Set(next)].filter((v) => v > c).sort((a, b) => a - b).slice(0, 3);
}

/**
 * A bundled payment where some bookings were NOT saved: the receipt shows only what was really paid, names what was not recorded, and counts what those
 * bookings still owe as still to pay. `shortfalls` = what `r.leftover` already counted for each unsaved booking (removed before its current balance is added). `dues` = the CURRENT balance of each unsaved booking, read after the failure ({ [bookingId]: amount }): the refused
 * amount is not the balance (the price may have moved). `dues` null/missing = the read failed: the receipt then says the balance could not be checked
 * and adds nothing to what is still to pay. `unallocated` = entered money no payment request received (more tenders than the bookings it could pay whole): not paid, so it leaves `total` and is still to pay.
 */
/** The one sentence for a membership payment whose outcome could not be confirmed (ZNLY-691). */
export const UNCONFIRMED_MEMBERSHIP_TEXT = "We couldn't confirm the membership payment. Check payment history before collecting again.";

/** The notice tail after "Payment recorded for X" when bundled bookings did not save; null when all did. Definite failures say "NOT recorded ... still owed"; unconfirmed ones (may be stored) only "Not confirmed". `owedSubject` = who still shows as owed ("Those bookings" / "Those"). */
export function notRecordedNotice(notRecorded = [], owedSubject = 'Those bookings') {
  const failures = notRecorded.filter((f) => !f.unconfirmed).map((f) => f.text);
  const unconfirmed = notRecorded.filter((f) => f.unconfirmed).map((f) => f.text);
  if (!failures.length && !unconfirmed.length) return null;
  return `${failures.length ? `, but NOT recorded for: ${failures.join('; ')}. ${owedSubject} still show as owed.` : '.'}${unconfirmed.length ? ` Not confirmed: ${unconfirmed.join('; ')}` : ''}`;
}

export function withNotRecorded(r, notRecorded = [], dues = null, shortfalls = {}, unallocated = 0) {
  const un = Math.max(0, Number(unallocated) || 0);
  const missed = round2(notRecorded.reduce((n, f) => n + (Number(f.amount) || 0), 0));
  const known = !!dues && notRecorded.every((f) => dues[f.bookingId] != null);
  const owed = known ? round2(notRecorded.reduce((n, f) => n + Number(dues[f.bookingId]), 0)) : 0;
  // `r.leftover` already holds the shortfall each unsaved booking had before the submit (`shortfalls`); its current balance REPLACES that, never adds to it
  const counted = known ? round2(notRecorded.reduce((n, f) => n + (Number(shortfalls?.[f.bookingId]) || 0), 0)) : 0;
  return { ...r, ...(notRecorded.some((f) => f.unconfirmed) ? { walletAfter: [] } : {}), notRecorded, notRecordedAmount: missed, balanceUnknown: !known, tenders: [], total: round2(r.total - missed - un), leftover: round2(Math.max(0, (r.leftover || 0) - counted) + owed + un) };
}

/** The success line under the amount. `leftover` is everything still to pay on the booking (this checkout's shortfall + services left unticked), never a waiting-for-confirmation one. */
export function receiptStatus(r) {
  // `waiting` = NPR of services of this booking still waiting for confirmation: never say "fully paid" while one is open.
  if (r.notRecorded?.length) {
    // ZNLY-691: a membership payment whose answer was lost is NOT "not recorded" (it may be stored): say so, and send staff to the history before collecting again.
    const unc = r.notRecorded.filter((f) => f.unconfirmed);
    const rec = r.notRecorded.filter((f) => !f.unconfirmed);
    const names = rec.map((f) => `${f.bookingNumber}${f.reason ? ` (${String(f.reason).replace(/[.\s]+$/, '')})` : ''}`).join('; ');
    const tail = r.balanceUnknown ? `NPR ${fmtNum(rec.reduce((n, f) => n + (Number(f.amount) || 0), 0))} not recorded, current balance could not be checked${r.leftover > 0 ? `; NPR ${fmtNum(r.leftover)} still to pay on this booking` : ''}` : `NPR ${fmtNum(r.leftover)} still to pay`;
    const uncText = `NPR ${fmtNum(unc.reduce((n, f) => n + (Number(f.amount) || 0), 0))} membership payment not confirmed. ${UNCONFIRMED_MEMBERSHIP_TEXT}`;
    const paid = r.total > 0 ? `Paid NPR ${fmtNum(r.total)}. ` : '';
    if (unc.length) return { due: true, text: `${paid}${rec.length ? `Not recorded: ${names}. ` : ''}${uncText}` }; // the balance is not quoted: the unconfirmed amount may already be taken from it
    return { due: true, text: `Paid NPR ${fmtNum(r.total)}. Not recorded: ${names}. ${tail}` };
  }
  const waiting = r.waiting > 0 ? ` · NPR ${fmtNum(r.waiting)} waiting for confirmation` : '';
  if (r.leftover > 0) return { due: true, text: `Paid NPR ${fmtNum(r.total)} · NPR ${fmtNum(r.leftover)} still to pay${waiting}` };
  if (r.waiting > 0) return { due: true, text: `Paid NPR ${fmtNum(r.total)}${waiting}` };
  return { due: false, text: `${r.bookingNumber}${r.extraCount > 0 ? ` + ${r.extraCount} more` : ''} ${r.extraCount > 0 ? 'are' : 'is'} fully paid` };
}

/** Plain-text receipt summary — used as the WhatsApp message body. */
export function buildReceiptText(r) {
  const lines = [];
  lines.push(`${r.orgName || 'Receipt'}${r.branchName ? ` · ${r.branchName}` : ''}`);
  lines.push(`Payment received: NPR ${fmtNum(r.total)}`);
  if (r.bookingNumber) lines.push(`Booking ${r.bookingNumber}${r.dateLabel ? ` · ${r.dateLabel}` : ''}`);
  (r.lines || []).forEach((l) => lines.push(`${l.label}: NPR ${fmtNum(l.amount)}`));
  (r.tenders || []).forEach((t) => lines.push(`Paid by ${t.label}: NPR ${fmtNum(t.amount)}`));
  // Products bought on the same bill (V26): their own lines and the methods that paid them.
  if (r.products && r.products.lines?.length) {
    lines.push('Products:');
    r.products.lines.forEach((l) => lines.push(`${l.label} × ${l.qty}: NPR ${fmtNum(l.amount)}`));
    (r.products.tenders || []).forEach((t) => lines.push(`Paid by ${t.label}: NPR ${fmtNum(t.amount)}`));
  }
  const unconfirmed = (r.notRecorded || []).some((f) => f.unconfirmed);
  // ZNLY-691: with an unconfirmed payment the leftover may already include it, so no "Still to pay" figure
  if (r.leftover > 0 && !unconfirmed) lines.push(`Still to pay: NPR ${fmtNum(r.leftover)}`);
  // a partial payment always names what was NOT recorded; the balance warning only when that balance could not be read
  (r.notRecorded || []).forEach((f) => lines.push(f.unconfirmed ? `Membership payment NPR ${fmtNum(f.amount)}: not yet confirmed. We'll confirm it with you.` : `Not recorded: ${f.bookingNumber} NPR ${fmtNum(f.amount)}`));
  if (r.balanceUnknown && r.notRecordedAmount > 0) lines.push('Current balance not checked');
  if (r.tipTotal > 0) lines.push(`Tip (separate): NPR ${fmtNum(r.tipTotal)}`);
  lines.push('Thank you!');
  return lines.join('\n');
}

/** wa.me link for the guest's phone, or null when there is no usable number. */
export function buildWhatsAppUrl(phone, text) {
  const e164 = toE164(phone);
  if (!e164) return null;
  return `https://wa.me/${e164.replace(/^\+/, '')}?text=${encodeURIComponent(text)}`;
}
