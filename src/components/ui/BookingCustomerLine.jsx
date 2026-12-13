import React, { useEffect, useRef, useState } from 'react';
import { updateCustomerProfileDetails, fetchCustomerDateOfBirth } from '../../services/api';
import { friendlyError } from '../../utils/friendlyError';
import { nepalNow } from '../../utils/customerDirectory';
import { parseDobParts, splitIsoDob, formatBirthdayShort, birthdaySoonLabel } from '../../utils/dobInput';
import { formatPhoneGrouped } from '../../utils/phone';
import BottomSheet, { useMediaQuery } from './BottomSheet';
import Icon from '../AppIcon';
import Tooltip from 'components/ui/Tooltip';
import DobFields, { MONTH_OPTIONS } from './DobFields';
import Button from 'components/ui/Button';
// One compact size on every screen; phones only get an invisible 44px tap area (the ::before).
const BTN = "relative inline-flex items-center justify-center h-9 px-3 rounded-2lg text-body-medium border before:content-[''] before:absolute before:-inset-1 disabled:opacity-60";

// Panel header subline: phone · birthday chip, plus the inline Birthday editor (opened by the chip, or from outside via openSignal).
// Restricted viewers never reach this component's data: nothing is rendered and no DOB is fetched.
// knownDob: the date the panel read already returned ('' = none); undefined = that read is still coming; null = it failed, so read it here.
const BookingCustomerLine = ({ booking, restricted, canEdit, onSaved, knownDob, openSignal = 0 }) => {
  const customerId = booking?.customerId || null;
  const [dob, setDob] = useState('');           // stored ISO date or ''
  const [editing, setEditing] = useState(false);
  const [parts, setParts] = useState({ month: '', day: '', year: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const wrapRef = useRef(null);
  const phoneViewport = useMediaQuery('(max-width: 767px)');

  useEffect(() => { setEditing(false); setError(''); }, [customerId]);
  useEffect(() => { if (openSignal > 0 && !restricted && customerId) open(); }, [openSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setDob(knownDob || '');
    if (restricted || !customerId || knownDob !== null) return undefined;
    let live = true;
    fetchCustomerDateOfBirth(customerId).then(({ data }) => { if (live) setDob(data || ''); });
    return () => { live = false; };
  }, [customerId, restricted, knownDob]);

  // Popover: a press outside or Esc closes it (the phone bottom sheet has its own).
  useEffect(() => {
    if (!editing || phoneViewport) return undefined;
    const out = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setEditing(false); };
    const esc = (e) => { if (e.key === 'Escape') setEditing(false); };
    document.addEventListener('mousedown', out); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc); };
  }, [editing, phoneViewport]);

  if (restricted) return null;

  const phone = booking.customerPhone ? formatPhoneGrouped(booking.customerPhone) : '';
  const soon = birthdaySoonLabel(dob, nepalNow().today);

  const open = () => {
    const p = splitIsoDob(dob);
    setParts(p ? { month: String(p.month), day: String(p.day), year: String(p.year) } : { month: '', day: '', year: '' });
    setError(''); setEditing(true);
  };
  const save = async (override) => {
    const r = parseDobParts(override || parts, new Date(`${nepalNow().today}T00:00:00`));
    if (r.error) { setError(r.error); return; }
    setSaving(true); setError('');
    try {
      const { data, error: err } = await updateCustomerProfileDetails(customerId, { dateOfBirth: r.iso });
      if (err) { setError(friendlyError(err, "Couldn't save the date of birth. Please try again.")); return; }
      setDob(data?.date_of_birth || r.iso || '');
      setEditing(false);
      onSaved?.();
    } catch (e) {
      setError(friendlyError(e, "Couldn't save the date of birth. Please try again."));
    } finally { setSaving(false); }
  };

  const chip = !customerId ? null : dob ? (
    <Tooltip label="Tap to change" className="contents"><Button variant={soon ? 'ghost' : 'secondary'} size="xs" onClick={open}>
      <span aria-hidden="true">🎂</span>{soon || formatBirthdayShort(dob)}
    </Button></Tooltip>
  ) : canEdit ? (
    <Button variant="ghost" size="xs" onClick={open}>
      <Icon name="Cake" size={14} className="shrink-0" />Add date of birth
    </Button>
  ) : null;

  // Mockup section 6: month grid, day grid, year, Clear / Save · 12 Mar. Popover under the chip; a bottom sheet on a phone.
  // The year stays required: customers.date_of_birth is a full date and the profile pages show the age and validate 4-digit years.
  const monthN = Number(parts.month) || 0, dayN = Number(parts.day) || 0;
  const empty = !parts.month && !parts.day && !parts.year;
  const ready = empty ? !!dob : !!(monthN && dayN && /^\d{4}$/.test(parts.year));
  const picker = <DobFields parts={parts} setParts={setParts} error={error} setError={setError} />;
  const clearBtn = <Button variant="secondary" className="flex-1" disabled={!dob && empty} onClick={() => { if (dob) { setParts({ month: '', day: '', year: '' }); save({ month: '', day: '', year: '' }); } else setParts({ month: '', day: '', year: '' }); }}>Clear</Button>;
  const saveBtn = <Button className="flex-1" onClick={() => save()} loading={saving} disabled={!ready}>{saving ? 'Saving…' : monthN && dayN ? `Save · ${dayN} ${MONTH_OPTIONS[monthN - 1].label}` : 'Save'}</Button>;
  const buttons = <div className="flex gap-2">{clearBtn}{saveBtn}</div>;

  return (
    <div ref={wrapRef} className="px-5 pb-3 -mt-1 relative">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0 text-body-regular text-text-secondary">
        {phone && (
          <span className="inline-flex items-center gap-1.5 h-7 leading-none">
            <Icon name="Phone" size={14} className="text-text-tertiary shrink-0" />
            <a href={`tel:${String(booking.customerPhone).replace(/\s/g, '')}`} className="text-text-secondary hover:text-accent-600 hover:underline tabular-nums whitespace-nowrap">{phone}</a>
          </span>
        )}
        {phone && chip && <span className="text-text-tertiary h-7 inline-flex items-center" aria-hidden="true">·</span>}
        {chip}
      </div>
      {editing && !phoneViewport && (
        <div role="dialog" aria-label="Date of birth" className="absolute left-5 top-full z-popover mt-1 w-[300px] max-w-[calc(100%-40px)] p-3.5 rounded-[14px] bg-surface shadow-spa-elevated border border-border flex flex-col gap-2.5">
          <p className="text-body-medium text-text-primary">Date of birth</p>
          {picker}
          {buttons}
        </div>
      )}
      {phoneViewport && <BottomSheet isOpen={editing} title="Date of birth" onClose={() => { setEditing(false); setError(''); }} footer={buttons}>{picker}</BottomSheet>}
    </div>
  );
};

export default BookingCustomerLine;
