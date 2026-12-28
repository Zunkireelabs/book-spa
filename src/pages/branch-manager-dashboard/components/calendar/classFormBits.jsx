import React, { useEffect, useState } from 'react';
import { Field, TextInput, MoneyInput, SelectField, InlineError, formatShortDate } from 'components/ui/PanelFormKit';
import { fetchActiveCategories, fetchRooms, fetchTherapists } from '../../../../services/api';
import { useUse24h } from '../../../../hooks/useUse24h';
import { formatClockTime } from '../../../../utils/clockTime';
import { addDays, nepalNow } from '../../../../utils/nepalTime';
import Icon from 'components/AppIcon';
import { CLASS_DAYS, WEEKDAYS, firstName, hm, reasonInClock, weekdayOf } from './classes';

// Shared by Add class, Edit class and the class type panel.
const LENGTHS = [30, 45, 50, 60, 75, 90, 120];
export const EMPTY_TYPE = { name: '', category: '', minutes: '60', price: '', description: '' };

export const typeProblem = (t, isClass = true) => {
  const minutes = Number(t.minutes);
  if (!t.name.trim()) return isClass ? 'Enter a class name' : 'Enter a name';
  if (!t.category) return 'Pick a category';
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 720) return `A ${isClass ? 'class' : 'session'} is between 5 minutes and 12 hours`;
  if (!(Number(t.price) > 0)) return isClass ? 'Enter the drop-in price' : 'Enter a price';
  return '';
};

// Active categories; a new class starts on the first one.
export function useCategories(current, setFirst) {
  const [categories, setCategories] = useState([]);
  useEffect(() => {
    let live = true;
    fetchActiveCategories().then(({ data }) => {
      if (!live) return;
      setCategories(data || []);
      if (data?.length) setFirst(data[0].name);
    });
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const names = categories.map((c) => c.name);
  if (current && !names.includes(current)) names.unshift(current);
  return names.map((n) => ({ value: n, label: n }));
}

// `inForm`: a new class made inside Add class, so it also says where it is kept.
export const ClassTypeFields = ({ value, onChange, categories, lengthLocked = false, withDescription = false, priceHint, inForm = false, placeholder = 'e.g. Mat Pilates', priceLabel = 'Drop-in price', children }) => {
  const set = (k) => (v) => onChange({ ...value, [k]: v });
  const lengths = [...new Set([...LENGTHS, Number(value.minutes) || 60])].sort((a, b) => a - b); // a length set elsewhere stays
  return (
    <>
      <Field label={inForm ? 'Class name' : 'Name'} required id="class-name" hint={inForm ? 'Saved to Classes & sessions, so you can pick it next time.' : undefined}>
        <TextInput id="class-name" value={value.name} maxLength={120} onChange={(e) => set('name')(e.target.value)} placeholder={placeholder} />
      </Field>
      <Field label="Category" required hint={inForm ? undefined : 'Sets its colour on the calendar.'}>
        <SelectField value={value.category} onChange={set('category')} options={categories} placeholder="Pick a category" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Length" hint={lengthLocked ? 'Fixed while it has classes on the calendar.' : undefined}>
          <SelectField value={String(value.minutes)} onChange={set('minutes')} options={lengths.map((m) => ({ value: String(m), label: `${m} min` }))} disabled={lengthLocked} />
        </Field>
        <Field label={priceLabel} required id="class-price" hint={priceHint}>
          <MoneyInput id="class-price" value={value.price} onChange={set('price')} />
        </Field>
      </div>
      {children}
      {withDescription && (
        <Field label="Description" id="class-description">
          <TextInput id="class-description" value={value.description} maxLength={500} onChange={(e) => set('description')(e.target.value)} placeholder="Optional" />
        </Field>
      )}
    </>
  );
};

// Instructors and studios of one location.
export function useStaffAndStudios(branchId) {
  const [data, setData] = useState({ therapists: [], rooms: [], loading: true, error: '' });
  useEffect(() => {
    let live = true;
    Promise.all([fetchTherapists(branchId), fetchRooms(branchId)]).then(([t, r]) => {
      if (!live) return;
      setData({ therapists: t.data || [], rooms: r.data || [], loading: false, error: t.error || r.error ? "Couldn't load instructors and studios." : '' });
    });
    return () => { live = false; };
  }, [branchId]);
  return data;
}

// Pick one of the 14 days from `from`; a day without one of `classes` cannot be picked. null = still loading.
export const ClassDays = ({ from, classes, value, onPick }) => (
  <div className="grid grid-cols-7 gap-1" role="group" aria-label="Day">
    {Array.from({ length: CLASS_DAYS }, (_, i) => addDays(from, i)).map((d) => {
      const on = d === value;
      return (
        <button key={d} type="button" aria-pressed={on} aria-label={formatShortDate(d)} disabled={!classes?.some((c) => c.date === d)} onClick={() => onPick(d)}
          className={`h-12 rounded-spa border flex flex-col items-center justify-center leading-tight spa-transition-fast outline-hidden focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-35 disabled:cursor-not-allowed ${on ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:bg-background'}`}>
          <span className={`text-[11px] ${on ? 'text-white/80' : 'text-text-secondary'}`}>{d === nepalNow().today ? 'Today' : WEEKDAYS[weekdayOf(d)].slice(0, 3)}</span>
          <span className="text-[14px] font-medium tabular-nums">{Number(d.slice(8))}</span>
        </button>
      );
    })}
  </div>
);

// Pick one class of a day.
export const ClassChoices = ({ classes, value, onPick }) => {
  const [use24h] = useUse24h();
  return (
    <div role="group" aria-label="Class" className="border border-border rounded-spa divide-y divide-border overflow-hidden">
      {classes.map((c) => {
        const on = c.id === value;
        const free = c.spots - c.booked;
        return (
          <button key={c.id} type="button" aria-pressed={on} onClick={() => onPick(c.id)}
            className={`w-full min-h-[56px] px-3 py-2 flex items-center gap-3 text-left spa-transition-fast outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50 ${on ? 'bg-primary/5' : 'bg-surface hover:bg-background'}`}>
            <span className="w-[62px] shrink-0 text-[13px] font-medium tabular-nums text-text-primary">{formatClockTime(hm(c.start_time), use24h)}</span>
            <span className="min-w-0 flex-1">
              <span className={`block text-[13px] font-medium truncate ${on ? 'text-primary' : 'text-text-primary'}`}>{c.name}</span>
              <span className="block text-[12.5px] text-text-tertiary truncate">{[firstName(c.therapist_name), c.room_name, `${c.minutes} min`].filter(Boolean).join(' · ')}</span>
            </span>
            <span className={`shrink-0 text-[12.5px] font-medium ${free > 0 ? 'text-text-secondary' : 'text-[#92400e]'}`}>{free > 0 ? `${free} free` : 'Full'}</span>
            <Icon name="Check" size={16} className={`shrink-0 text-primary ${on ? '' : 'invisible'}`} />
          </button>
        );
      })}
    </div>
  );
};

export const ClashList = ({ clashes }) => {
  const [use24h] = useUse24h();
  return clashes?.length ? (
    <div className="space-y-2">
      <InlineError message="Nothing was saved. These dates are not free:" />
      <ul className="border border-border rounded-spa divide-y divide-border text-[13px]">
        {clashes.map((c) => (
          <li key={`${c.date}-${c.reason}`} className="px-3 py-2 flex justify-between gap-3">
            <span className="text-text-primary whitespace-nowrap">{formatShortDate(c.date)}</span>
            <span className="text-text-secondary text-right">{reasonInClock(c.reason, use24h)}</span>
          </li>
        ))}
      </ul>
    </div>
  ) : null;
};
