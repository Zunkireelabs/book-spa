import { LinkButton } from 'components/base/buttons/link-button';
import React, { useState } from 'react';
import { CONTROL } from './control';
import CustomerPickRow from './CustomerPickRow';
import PhoneField from './PhoneField';
import Icon from '../AppIcon';
import { linkWalkInClient } from '../../services/api';
import { friendlyError } from '../../utils/friendlyError';
import { phoneProblem } from '../../utils/phone';
import { seedFromSearch } from '../../utils/customerPick';
import { useClock } from '../../hooks/useUse24h';
import Button from 'components/ui/Button';

// ZNLY-327: the booking-panel header line for a walk-in that has no client yet: "＋ Add client · No customer profile yet".
// "＋ Add client" opens the shared customer list WITHOUT the Walk-in row. Pick an existing customer: linked at once. New customer: name + a valid
// phone (same validator as New booking), then linked. The booking stays a walk-in (history). `openSignal` opens the list from outside (Payment tab).
const FIELD = `${CONTROL} min-w-0`;
const PlusIcon = ({ className }) => <Icon name="Plus" size={16} className={className} />;

const WalkInClientLine = ({ booking, canAdd, openSignal = 0, onLinked }) => {
  const clock = useClock();
  const [form, setForm] = useState(null); // { name, phone, dial } while a new client is being typed
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const when = [booking?.date ? new Date(`${booking.date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : '', booking?.startTime ? clock(String(booking.startTime).slice(0, 5)) : ''].filter(Boolean).join(' · ');

  const link = async (args) => {
    setSaving(true); setError('');
    const { error: err } = await linkWalkInClient({ bookingId: booking.bookingId, ...args });
    setSaving(false);
    if (err) { setError(friendlyError(err, "Couldn't add the client. Please try again.")); return false; }
    setForm(null);
    onLinked?.();
    return true;
  };
  const onPick = (choice) => {
    if (choice.kind === 'existing') link({ customerId: choice.customer.id });
    else { const s = seedFromSearch(choice.seed); setError(''); setForm({ name: s.name, phone: s.phone, dial: '+977' }); }
  };
  const submitNew = () => {
    if (!form.name.trim()) { setError("Enter the client's name."); return; }
    if (!form.phone.replace(/\D/g, '')) { setError("Enter the client's phone number."); return; }
    const bad = phoneProblem(form.dial, form.phone);
    if (bad) { setError(''); return; } // the message is already under the field
    link({ customerName: form.name.trim(), customerPhone: form.dial + form.phone.replace(/\D/g, '') });
  };

  return (
    <div className="px-5 pb-3 -mt-1">
      <div className="flex flex-wrap items-center gap-x-2 text-body-2-regular text-text-secondary">
        {canAdd && (
          <CustomerPickRow kind={null} branchId={booking?.branchId} showWalkIn={false} title="Add client to this booking" sub={when} onPick={onPick} openSignal={openSignal}
            renderTrigger={({ open, toggle, btnRef }) => (
              <LinkButton ref={btnRef} variant="primary" size="small" leadingIcon={PlusIcon} onClick={toggle} aria-haspopup="dialog" aria-expanded={open} data-add-client>Add client</LinkButton>)} />
        )}
        <span className="inline-flex items-center h-7">No customer profile yet</span>
      </div>
      {form && (
        <div className="mt-2.5 p-2.5 rounded-lg border border-border bg-background space-y-2">
          <p className="text-caption-2-semibold uppercase tracking-wider text-text-secondary">New client</p>
          <input type="text" aria-label="Client name" placeholder="Name" value={form.name} onChange={(e) => { setForm((f) => ({ ...f, name: e.target.value })); setError(''); }} className={FIELD} />
          <PhoneField
            id="walkin-client-phone" ariaLabel="Client phone" walkInHint
            dial={form.dial} national={form.phone}
            onChange={({ dial, national }) => { setForm((f) => ({ ...f, dial, phone: national })); setError(''); }}
          />
          <div className="flex gap-2">
            <Button variant="primary" onClick={submitNew} disabled={saving}>{saving ? 'Saving…' : 'Add client'}</Button>
            <Button variant="secondary" onClick={() => { setForm(null); setError(''); }} disabled={saving}>Cancel</Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-1.5 text-xs text-error">{error}</p>}
    </div>
  );
};

export default WalkInClientLine;
