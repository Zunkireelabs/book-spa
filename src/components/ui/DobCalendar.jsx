import React, { useState } from 'react';
import { CalendarDate, today, getLocalTimeZone } from '@internationalized/date';
import { DateCalendar } from '../base/date-picker/date-calendar';
import Icon from '../AppIcon';
import { CONTROL } from './control';

// Birthday picker = the BoardUI date calendar (a month of days) plus a year field to jump straight to a birth year.
// Same { month, day, year } strings as DobFields, so BirthdayChip's save / clear / validation are unchanged.
const DobCalendar = ({ parts, setParts, error, setError }) => {
  const now = today(getLocalTimeZone());
  const m = Number(parts.month), d = Number(parts.day), y = Number(parts.year);
  const valid = m >= 1 && m <= 12 && d >= 1 && /^\d{4}$/.test(parts.year) && d <= new Date(y, m, 0).getDate();
  const value = valid ? new CalendarDate(y, m, d) : null;
  const [focus, setFocus] = useState(value || new CalendarDate(Math.max(now.year - 30, 1900), m >= 1 && m <= 12 ? m : 1, 1));
  const pickYear = (txt) => {
    setParts((p) => ({ ...p, year: txt, ...(value && /^\d{4}$/.test(txt) && Number(p.day) > new Date(Number(txt), Number(p.month), 0).getDate() ? { day: '' } : {}) }));
    setError('');
    if (/^(19|20)\d{2}$/.test(txt) && Number(txt) <= now.year) setFocus((f) => new CalendarDate(Number(txt), f.month, 1));
  };
  return (
    <div className="flex flex-col gap-3" data-dob-picker>
      <div className="flex items-center gap-2">
        <label htmlFor="dob-year" className="flex-1 text-body-medium text-text-secondary">Year</label>
        <input id="dob-year" type="text" inputMode="numeric" autoComplete="off" maxLength={4} placeholder="1994" value={parts.year}
          onChange={(e) => pickYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
          className={`${CONTROL} min-w-0 !w-24 text-center ${error ? 'ring-error!' : ''}`} />
      </div>
      <DateCalendar aria-label="Date of birth" showToday={false} className="w-full" maxValue={now}
        value={value} focusedValue={focus} onFocusChange={setFocus}
        onChange={(v) => { setParts({ month: String(v.month), day: String(v.day), year: String(v.year) }); setError(''); }} />
      {error && <p role="alert" className="flex items-center gap-1.5 text-caption-1-medium text-error"><Icon name="AlertCircle" size={13} className="shrink-0" />{error}</p>}
    </div>
  );
};

export default DobCalendar;
