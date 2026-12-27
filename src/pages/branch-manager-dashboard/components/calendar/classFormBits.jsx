import React, { useEffect, useState } from 'react';
import { Field, TextInput, MoneyInput, NumberInput, SelectField, InlineError, formatShortDate } from 'components/ui/PanelFormKit';
import { fetchActiveCategories, fetchRooms, fetchTherapists } from '../../../../services/api';
import { useUse24h } from '../../../../hooks/useUse24h';
import { reasonInClock } from './classes';

// Shared by Add class, Edit class and the class type panel.
export const EMPTY_TYPE = { name: '', category: '', minutes: '60', price: '', description: '' };

export const typeProblem = (t) => {
  const minutes = Number(t.minutes);
  if (!t.name.trim()) return 'Give the class a name.';
  if (!t.category) return 'Choose a category.';
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 720) return 'A class is between 5 minutes and 12 hours.';
  if (!(Number(t.price) > 0)) return 'Enter a price above zero.';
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

export const ClassTypeFields = ({ value, onChange, categories, lengthLocked = false, withDescription = false }) => {
  const set = (k) => (v) => onChange({ ...value, [k]: v });
  return (
    <>
      <Field label="Name" required id="class-name">
        <TextInput id="class-name" value={value.name} maxLength={120} onChange={(e) => set('name')(e.target.value)} />
      </Field>
      <Field label="Category" required>
        <SelectField value={value.category} onChange={set('category')} options={categories} placeholder="Choose a category" />
      </Field>
      <Field label="Length (minutes)" required id="class-length" hint={lengthLocked ? 'Locked while classes are on the calendar.' : undefined}>
        <NumberInput id="class-length" min={5} max={720} step={5} disabled={lengthLocked} value={value.minutes} onChange={(e) => set('minutes')(e.target.value)} />
      </Field>
      <Field label="Price" required id="class-price">
        <MoneyInput id="class-price" value={value.price} onChange={set('price')} />
      </Field>
      {withDescription && (
        <Field label="Description" id="class-description">
          <TextInput id="class-description" value={value.description} maxLength={500} onChange={(e) => set('description')(e.target.value)} />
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
