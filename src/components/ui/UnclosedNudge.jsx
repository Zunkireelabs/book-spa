import { friendlyError } from '../../utils/friendlyError';
import React, { useState } from 'react';
import { closePastBooking } from '../../services/api';
import { shortDate } from '../../utils/customerDirectory';
import Button from 'components/ui/Button';
import Icon from '../AppIcon';

// Quiet amber row for past bookings that were never closed (still Pending/Confirmed), plus visits left In-Progress from an earlier day.
// "Mark completed" and "Mark no-show" go through the normal status path, so locks, roles and the no-show reason rule all apply.
// Hidden actions for read-only users; closed days say "Closed day: can't be changed".
const UnclosedNudge = ({ unclosed = [], stale = [], readOnly, onChanged }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [askReason, setAskReason] = useState(false);
  const [reason, setReason] = useState('');
  const [showAll, setShowAll] = useState(false);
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
    <div role="group" aria-label="Past visit not closed" className="border border-border-button-default bg-background-secondary-default rounded-xl px-3.5 py-3 text-body-regular">
      <p className="flex items-center gap-2 text-body-medium text-text-primary"><Icon name="AlertTriangle" size={16} className="shrink-0 text-warning" />{first.stale ? 'Visit still in progress' : items.length === 1 ? '1 past visit isn’t closed' : `${items.length} past visits aren’t closed`}</p>
      <p className="mt-0.5 text-text-secondary">{first.stale ? `Since ${shortDate(first.date)} · ${first.service}` : `${shortDate(first.date)} · ${first.service} (${first.status})`}</p>
      {first.isLocked && <p className="mt-1 text-text-secondary">Closed day: can’t be changed.</p>}
      {!readOnly && !first.isLocked && !askReason && (
        <div className={`grid gap-2 mt-3 ${first.stale ? 'grid-cols-1' : 'grid-cols-2'}`}>
          <Button variant="secondary" fullWidth disabled={busy} onClick={() => run('completed')}>Mark completed</Button>
          {!first.stale && <Button variant="secondary" fullWidth disabled={busy} onClick={() => setAskReason(true)}>Mark no-show</Button>}
        </div>
      )}
      {!readOnly && !first.isLocked && askReason && (
        <div className="mt-2 flex gap-2 items-center">
          <input aria-label="No-show reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required)" className="h-9 flex-1 min-w-0 border border-border-button-default rounded-2lg px-2.5 text-body-regular bg-background-primary-default" />
          <Button disabled={!reason.trim()} loading={busy} onClick={() => run('no_show', reason.trim())}>Confirm</Button>
          <Button variant="ghost" onClick={() => setAskReason(false)}>Cancel</Button>
        </div>
      )}
      {more > 0 && (
        <div className="mt-3 pt-2 border-t border-separator-border">
          <Button variant="ghost" size="sm" iconName={showAll ? 'ChevronUp' : 'ChevronDown'} fullWidth aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>{showAll ? 'Hide other visits' : `Show ${more} more`}</Button>
          {showAll && (
            <ul className="divide-y divide-separator-border" aria-label="Other unclosed visits">
              {items.slice(1).map((x) => (
                <li key={x.id} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="min-w-0 truncate text-text-primary">{x.service}</span>
                  <span className="shrink-0 text-text-secondary">{shortDate(x.date)} · {x.stale ? 'in progress' : x.status}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-body-regular text-text-error-primary">{error}</p>}
    </div>
  );
};

export default UnclosedNudge;
