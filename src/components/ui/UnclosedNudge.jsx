import { friendlyError } from '../../utils/friendlyError';
import React, { useState } from 'react';
import { closePastBooking } from '../../services/api';
import { shortDate } from '../../utils/customerDirectory';
import Button from 'components/ui/Button';

// Quiet amber row for past bookings that were never closed (still Pending/Confirmed), plus visits left In-Progress from an earlier day.
// "Mark completed" and "Mark no-show" go through the normal status path, so locks, roles and the no-show reason rule all apply.
// Hidden actions for read-only users; closed days say "Closed day: can't be changed".
const UnclosedNudge = ({ unclosed = [], stale = [], readOnly, onChanged }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [askReason, setAskReason] = useState(false);
  const [reason, setReason] = useState('');
  const items = [...unclosed, ...stale.map((x) => ({ ...x, stale: true }))];
  if (!items.length) return null;
  const first = items[0];
  const more = items.length - 1;

  const run = async (outcome, why) => {
    setBusy(true); setError(null);
    const { error: err } = await closePastBooking({ bookingId: first.id, outcome, reason: why });
    setBusy(false);
    if (err) {
      setError(friendlyError(err, 'Could not update this booking.'));
      if (err.code === 'PARTIAL') onChanged?.(); // the booking is mid-way: refresh so the panel shows its real state
      return;
    }
    setAskReason(false); setReason('');
    onChanged?.();
  };

  return (
    <div role="group" aria-label="Past visit not closed" className="border border-[#F5D9A8] bg-[#FFFAF0] rounded-lg px-3.5 py-3 text-body-2-regular">
      <p className="text-[#7A4A06]">
        <span className="font-medium">{first.stale ? 'Visit still in progress' : items.length === 1 ? '1 past visit isn’t closed' : `${items.length} past visits aren’t closed`}</span>
        <span className="text-[#8A6A2E]"> · {first.stale ? `since ${shortDate(first.date)} · ${first.service}` : `${shortDate(first.date)} ${first.service} (${first.status})`}</span>
        {more > 0 && <span className="text-[#8A6A2E]"> · +{more} more</span>}
      </p>
      {first.isLocked && <p className="mt-1 text-caption-1-regular text-[#8A6A2E]">Closed day: can’t be changed.</p>}
      {!readOnly && !first.isLocked && !askReason && (
        <div className="flex gap-2 mt-2">
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => run('completed')}>Mark completed</Button>
          {!first.stale && <Button variant="secondary" size="sm" disabled={busy} onClick={() => setAskReason(true)}>Mark no-show</Button>}
        </div>
      )}
      {!readOnly && !first.isLocked && askReason && (
        <div className="mt-2 flex gap-2 items-center">
          <input aria-label="No-show reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required)" className="h-7 flex-1 min-w-0 border border-[#E8C98C] rounded-md px-2 text-caption-1-regular bg-white" />
          <Button size="sm" disabled={!reason.trim()} loading={busy} onClick={() => run('no_show', reason.trim())}>Confirm</Button>
          <Button variant="ghost" size="sm" onClick={() => setAskReason(false)}>Cancel</Button>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-caption-1-regular text-[#B42318]">{error}</p>}
    </div>
  );
};

export default UnclosedNudge;
