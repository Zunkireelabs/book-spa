import React from 'react';
import { CONTROL } from './control';
import Icon from '../AppIcon';
import Button from './Button';
import { MONTH_NAMES } from '../../utils/dobInput';

// The birthday picker body (mockup section 6): month grid, day grid, year typed as free 4-digit text. Shared by BookingCustomerLine and BirthdayChip.
// The year stays required: customers.date_of_birth is a full date and the profile pages show the age.
export const MONTH_OPTIONS = MONTH_NAMES.map((n, i) => ({ value: String(i + 1), label: n.slice(0, 3) }));
export const DOB_CHIP = "relative inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-caption-1-medium font-medium border before:content-[''] before:absolute before:-inset-x-1 before:-inset-y-2 cursor-pointer";
export const DOB_BTN = "relative inline-flex items-center justify-center h-9 px-3 rounded-2lg text-body-medium font-medium border shadow-xs before:content-[''] before:absolute before:-inset-1 disabled:opacity-60";
const FIELD = `${CONTROL} min-w-0`;

const DobFields = ({ parts, setParts, error, setError }) => {
  const monthN = Number(parts.month) || 0;
  const daysIn = monthN ? new Date(2000, monthN, 0).getDate() : 31; // 2000 is a leap year, so 29 Feb stays pickable
  const pick = (k, v) => { setParts((p) => ({ ...p, [k]: v, ...(k === 'month' && Number(p.day) > new Date(2000, Number(v), 0).getDate() ? { day: '' } : {}) })); setError(''); };
  return (
    <div className="flex flex-col gap-3" data-dob-picker>
      <div className="grid grid-cols-6 max-md:grid-cols-4 gap-1.5" role="group" aria-label="Month">
        {MONTH_OPTIONS.map((m) => (
          <Button key={m.value} size="sm" variant={parts.month === m.value ? 'ghost' : 'secondary'} aria-pressed={parts.month === m.value} onClick={() => pick('month', m.value)}
            className="w-full px-0 max-md:h-10">{m.label}</Button>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-[5px]" role="group" aria-label="Day">
        {Array.from({ length: daysIn }, (_, i) => String(i + 1)).map((d) => (
          <Button key={d} size="sm" variant={parts.day === d ? 'ghost' : 'secondary'} aria-pressed={parts.day === d} onClick={() => pick('day', d)}
            className="w-full px-0 max-md:h-10">{d}</Button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <label htmlFor="dob-year" className="flex-1 text-body-medium text-text-secondary">Year</label>
        <input id="dob-year" type="text" inputMode="numeric" autoComplete="off" maxLength={4} placeholder="1994" value={parts.year}
          onChange={(e) => pick('year', e.target.value.replace(/\D/g, '').slice(0, 4))}
          className={`${FIELD} !w-24 text-center ${error ? 'border-error!' : ''}`} />
      </div>
      {error && <p role="alert" className="flex items-center gap-1.5 text-caption-1-medium text-error"><Icon name="AlertCircle" size={13} className="shrink-0" />{error}</p>}
    </div>
  );
};

export default DobFields;
