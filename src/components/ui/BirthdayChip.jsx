import React, { useEffect, useRef, useState } from 'react';
import Icon from '../AppIcon';
import usePopoverIntoView from '../../hooks/usePopoverIntoView';
import BottomSheet, { useMediaQuery } from './BottomSheet';
import DobCalendar from './DobCalendar';
import { MONTH_OPTIONS } from './DobFields';
import { parseDobParts, splitIsoDob, formatBirthdayShort } from '../../utils/dobInput';
import { nepalNow } from '../../utils/customerDirectory';
import Button from 'components/ui/Button';

// A birthday chip for a customer who has no profile yet (New booking, guest cards): the picked date is held by the caller (`value` ISO, '' = none)
// and written after the booking is made. Same picker as the booking panel's chip: popover under the chip, bottom sheet on a phone.
// `inline`: no chip, the picker itself (the booking panel's birthday icon opens it straight away); `onDone` fires after Save / Clear.
const initParts = (value) => { const p = splitIsoDob(value); return p ? { month: String(p.month), day: String(p.day), year: String(p.year) } : { month: '', day: '', year: '' }; };
const BirthdayChip = ({ value, onChange, label = 'Date of birth', inline = false, onDone }) => {
  const [editing, setEditing] = useState(false);
  const [parts, setParts] = useState(() => (inline ? initParts(value) : { month: '', day: '', year: '' }));
  const [error, setError] = useState('');
  const wrapRef = useRef(null);
  const phone = useMediaQuery('(max-width: 767px)');
  const intoView = usePopoverIntoView(editing && !phone); // near the panel's bottom: scroll it up so Save is never under the footer

  useEffect(() => {
    if (!editing || phone) return undefined;
    const out = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setEditing(false); };
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); setEditing(false); } }; // claimed: the panel must not close too
    document.addEventListener('mousedown', out); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc); };
  }, [editing, phone]);

  const open = () => {
    const p = splitIsoDob(value);
    setParts(p ? { month: String(p.month), day: String(p.day), year: String(p.year) } : { month: '', day: '', year: '' });
    setError(''); setEditing(true);
  };
  const save = (override) => {
    const r = parseDobParts(override || parts, new Date(`${nepalNow().today}T00:00:00`));
    if (r.error) { setError(r.error); return; }
    onChange(r.iso || ''); setEditing(false); onDone?.();
  };
  const monthN = Number(parts.month) || 0, dayN = Number(parts.day) || 0;
  const empty = !parts.month && !parts.day && !parts.year;
  const ready = empty ? !!value : !!(monthN && dayN && /^\d{4}$/.test(parts.year));
  const buttons = (
    <div className="flex gap-2">
      <Button variant="secondary" className="flex-1" disabled={!value && empty} onClick={() => { setParts({ month: '', day: '', year: '' }); if (value) save({ month: '', day: '', year: '' }); }}>Clear</Button>
      <Button className="flex-1" onClick={() => save()} disabled={!ready}>{monthN && dayN ? `Save · ${dayN} ${MONTH_OPTIONS[monthN - 1].label}` : 'Save'}</Button>
    </div>
  );
  const picker = <DobCalendar parts={parts} setParts={setParts} error={error} setError={setError} />;
  if (inline) return <div className="space-y-3" data-birthday-inline>{picker}{buttons}</div>;
  return (
    <div ref={wrapRef} className="relative inline-block" data-birthday-chip>
      {value ? (
        <Button variant="secondary" size="sm" onClick={open}><span aria-hidden="true">🎂</span>{formatBirthdayShort(value)}</Button>
      ) : (
        <Button variant="ghost" size="sm" iconName="Cake" onClick={open}>Add date of birth</Button>
      )}
      {editing && !phone && (
        <div ref={intoView} role="dialog" aria-label={label} className="absolute left-0 top-full z-popover mt-1 w-[300px] max-w-[calc(100vw-48px)] p-3.5 rounded-[14px] bg-background-primary-default shadow-dropdown border border-border-button-default flex flex-col gap-2.5">
          <p className="text-body-medium font-medium text-text-primary">{label}</p>
          {picker}
          {buttons}
        </div>
      )}
      {phone && <BottomSheet isOpen={editing} title={label} onClose={() => { setEditing(false); setError(''); }} footer={buttons}>{picker}</BottomSheet>}
    </div>
  );
};

export default BirthdayChip;
