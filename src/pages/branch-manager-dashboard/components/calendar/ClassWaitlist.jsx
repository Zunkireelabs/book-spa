import React, { useState } from 'react';
import { InlineError, OverflowMenu, formatShortDate } from 'components/ui/PanelFormKit';
import { bookFromClassWaitlist, fetchClassPayOptions } from '../../../../services/api';
import { useClock } from '../../../../hooks/useUse24h';
import { formatPhoneGrouped } from '../../../../utils/phone';
import { Avatar, MiniButton } from '../Area/listKit';
import { contactOf, useClassAccess } from './classPeople';

// The two lists of a fitness studio's waitlist: full classes, and private times.
const LIST = 'divide-y divide-[#F1F1EF]';
const ROW = 'flex items-center gap-3 min-h-[52px] py-1.5';
const NOTE = 'block text-[12.5px] text-text-tertiary truncate';
const Empty = () => <p className="text-[13px] text-text-tertiary py-3">No one is waiting.</p>;

// onAdded(message): someone got a spot, so the calendar must be read again.
export const ClassWaitlist = ({ classWl, onOpenClass, onAdded }) => {
  const clock = useClock();
  const { act, sell } = useClassAccess();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  // They pay with the pack that ends first, else at the studio. The database checks the spot and the pack again.
  const add = async (c, w) => {
    setBusy(w.id); setError('');
    const pay = await fetchClassPayOptions(c.id, w.customer_id);
    const pack = pay.data?.packs?.[0];
    const problem = pay.error?.message || (!pack && !pay.data.drop_ins ? `${w.name} needs a pack for this class. ${sell ? 'Open the class to sell one.' : 'A manager can sell one.'}` : '');
    const r = problem ? { error: { message: problem } } : await bookFromClassWaitlist(w.id, pack?.id || null);
    setBusy('');
    if (r.error) { setError(r.error.message); return; }
    onAdded(`${w.name} added to ${c.name}. ${pack ? `Uses ${pack.name}.` : 'Pays at studio.'}`);
  };
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3.5 pb-3.5 space-y-4">
      <InlineError message={classWl.error || error} />
      {!classWl.list.length && !classWl.error && <Empty />}
      {classWl.list.map((c) => (
        <div key={c.id}>
          <button type="button" onClick={() => onOpenClass(c.id)} className="w-full flex justify-between gap-3 text-left text-[13px] hover:underline max-md:min-h-11 max-md:items-center">
            <span className="font-medium text-text-primary">{c.name}</span><span className="text-text-secondary">{formatShortDate(c.date)}, {clock(c.start_time)}</span>
          </button>
          <ul className={LIST}>{c.waitlist.map((w, i) => (
            <li key={w.id} className={ROW}>
              <Avatar name={w.name} size={30} />
              <span className="flex-1 min-w-0"><span className="block text-[13px] truncate">{w.name}</span><span className={NOTE}>{contactOf(w)}</span></span>
              {c.booked >= c.spots || !act ? <span className="text-[12.5px] text-text-tertiary">Number {i + 1}</span>
                : <MiniButton primary disabled={!!busy} aria-label={`Add ${w.name} to ${c.name}`} onClick={() => add(c, w)}>Add to class</MiniButton>}
            </li>
          ))}</ul>
        </div>
      ))}
    </div>
  );
};

export const PrivateWaitlist = ({ wl, therapistName, staffLabel, overall, onAdd, onBookIn, onEdit, onRemove, seeDetails }) => {
  const clock = useClock();
  const wants = (e) => [e.service?.name, e.preferred_date ? formatShortDate(e.preferred_date) : 'Any day', e.preferred_time ? clock(e.preferred_time) : 'any time',
    e.preferred_therapist_id && therapistName[e.preferred_therapist_id] ? `with ${therapistName[e.preferred_therapist_id]}` : `any ${staffLabel.toLowerCase()}`].filter(Boolean).join(' · ');
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3.5 pb-3.5">
      {wl.error && <div className="flex items-center gap-2"><InlineError message={wl.error} /><MiniButton onClick={wl.reload}>Retry</MiniButton></div>}
      {wl.loading ? <p className="text-[13px] text-text-secondary py-3">Loading…</p> : !wl.entries.length ? !wl.error && <Empty /> : (
        <ul className={LIST}>{wl.entries.map((e) => (
          <li key={e.id} className={ROW}>
            <Avatar name={e.customer_name} size={30} />
            <span className="flex-1 min-w-0">
              <span className="block text-[13px] font-medium truncate">{e.customer_name}</span>
              <span className={NOTE}>{e.customer_phone ? formatPhoneGrouped(e.customer_phone) : 'No phone'}</span>
              <span className={NOTE}>{wants(e)}</span>
              {e.notes && <span className={NOTE}>{e.notes}</span>}
            </span>
            {onBookIn && !overall && (seeDetails || e.customer_id) && <MiniButton primary aria-label={`Book ${e.customer_name}`} onClick={() => onBookIn(e)}>Book</MiniButton>}
            {onEdit && <OverflowMenu label={`More for ${e.customer_name}`} items={[{ key: 'edit', label: 'Edit', icon: 'Pencil', run: () => onEdit(e) }, { key: 'remove', label: 'Remove', icon: 'XCircle', run: () => onRemove(e) }]} />}
          </li>
        ))}</ul>
      )}
      {onAdd && !overall && <button type="button" onClick={onAdd} className="mt-2 text-[13px] font-medium text-primary hover:underline max-md:min-h-11">+ Add to waitlist</button>}
    </div>
  );
};
