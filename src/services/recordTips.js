// ZNLY-513: a tip is a second, best-effort write after the payment (the payment must never be undone), but a failed tip must never read as
// recorded. Every host calls this instead of recordTip directly; the returned note (or null) goes back to PaymentModal in the result.
import { recordTip as apiRecordTip } from './api';
import { formatNPR } from './bookingTransformers';

// No screen can add a tip to a booking that is already paid, so the note tells staff to keep the amount and pass it on.
export async function recordTips({ bookingId, tipSplits = [], record = apiRecordTip }) {
  let lost = 0;
  for (const split of tipSplits || []) {
    const r = await record({ bookingId, amount: split.amount, receivedBy: split.receivedBy });
    if (r?.error) { lost += Number(split.amount) || 0; console.warn('[Tips] recordTip failed:', r.error.message); }
  }
  return lost > 0 ? `Payment saved, but the tip of ${formatNPR(lost)} was not recorded. Note it and tell your manager.` : null;
}
