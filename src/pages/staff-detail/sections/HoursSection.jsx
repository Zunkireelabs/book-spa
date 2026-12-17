import React from 'react';
import Button from 'components/ui/Button';
import WorkingHoursSection from '../components/WorkingHoursSection';
import { Note, Loading, Problem } from './ui';
import { changedHourDays } from '../profileModel';
import { formatMinutes, dayWorkingMinutes, DB_DOW_LABELS } from '../../../utils/staffDay';
import { SHADE_STYLES } from '../../../services/availabilityShading';
import { useOrg } from '../../../contexts/OrgContext';
import { useIndustry } from '../../../hooks/useIndustry';
import { formatClockNow, formatClockRange } from '../../../utils/clockTime';
import { readUse24h } from '../../../utils/clockPref';

const short = (t) => formatClockNow(String(t || '').slice(0, 5));

const dayParts = (dateStr) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  return { day: d.getUTCDate(), month: d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }).toUpperCase(), weekday: d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }) };
};

// "Mon 10:00 – 19:00 · lunch 13:00–14:00 · 8 h", one row per day, then the week's total.
const HoursView = ({ rows }) => {
  const total = rows.reduce((n, r) => n + dayWorkingMinutes(r), 0);
  const days = rows.filter((r) => !r.isDayOff).length;
  return (
    <div className="mt-3">
      {rows.map((r) => {
        const working = !r.isDayOff && r.startTime && r.endTime;
        const breaks = r.breaks || [];
        return (
          <div key={r.dayOfWeek} className={`grid grid-cols-[56px_1fr_auto] gap-3 py-2.5 border-b border-border/60 text-sm items-baseline ${working ? '' : 'text-text-secondary'}`}>
            <span className="font-medium">{DB_DOW_LABELS[r.dayOfWeek].slice(0, 3)}</span>
            <span className="tabular-nums">
              {working ? <>{formatClockRange(String(r.startTime || '').slice(0, 5), String(r.endTime || '').slice(0, 5), readUse24h())}{breaks.length > 0 && <span style={{ color: SHADE_STYLES.break.color }}> · {breaks.map((b) => `${(b.name || 'break').toLowerCase()} ${short(b.startTime)}–${short(b.endTime)}`).join(', ')}</span>}</> : 'Day off'}
            </span>
            <span className="text-right text-text-secondary tabular-nums">{working ? formatMinutes(dayWorkingMinutes(r)) : ''}</span>
          </div>
        );
      })}
      <div className="flex justify-between pt-3 text-sm"><span className="text-text-secondary">{days} working day{days === 1 ? '' : 's'} · breaks taken off</span><b className="font-semibold tabular-nums">{formatMinutes(total)}</b></div>
    </div>
  );
};

const HoursSection = ({
  editing, rows, savedRows, onChange, readOnly, overrides, overridesLoading, overridesError, canOpenRoster, openRoster, isCreate, hidden = false, locked = false,
}) => {
  const { enforceStaffAvailability } = useOrg();
  const { staffLabel } = useIndustry();
  if (hidden) return <div className="mt-4"><Note icon="Lock">Working hours aren't shown to view-only accounts.</Note></div>;
  if (locked) return <div className="mt-4"><Note icon="Lock">Pick a branch first. Working hours are set against that branch's opening hours.</Note></div>;
  return (
    <div>
      {editing ? (
        <div className="mt-4">
          <WorkingHoursSection rows={rows} onChange={onChange} readOnly={readOnly} changedDays={isCreate ? [] : changedHourDays(savedRows, rows)} />
          <div className="mt-4"><Note icon="AlertTriangle">
            {enforceStaffAvailability
              ? `The availability rule is on: a booking can only be made inside these hours and outside breaks. Staff and online booking can't book outside them; managers and admins can book anyway with a reason.`
              : `Hours and breaks are for planning and attendance. The availability rule is off, so bookings can still be made outside them. A ${staffLabel.toLowerCase()} with no hours set can be booked within branch hours.`}
          </Note></div>
        </div>
      ) : <HoursView rows={rows} />}

      {!isCreate && (
        <div className="mt-6">
          <div className="flex items-baseline gap-2 text-sm font-medium text-text-primary">
            <span>Date changes · from the roster</span>
            {canOpenRoster && <Button variant="ghost" size="xs" className="ml-auto" onClick={openRoster}>Open roster</Button>}
          </div>
          {overridesLoading ? <Loading /> : overridesError ? <Problem message={overridesError} /> : overrides.length === 0 ? (
            <p className="mt-2 text-sm text-text-secondary">No date changes coming up.</p>
          ) : overrides.map((o) => {
            const p = dayParts(o.date);
            return (
              <div key={o.date} className="flex items-center gap-3 py-2.5 border-b border-border/60">
                <div className="w-11 text-center"><b className="block text-base font-semibold leading-tight">{p.day}</b><span className="text-xs font-semibold tracking-wide text-text-secondary">{p.month}</span></div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-text-primary">{p.weekday} · {o.isDayOff ? 'Day off' : `${formatClockRange(String(o.startTime || '').slice(0, 5), String(o.endTime || '').slice(0, 5), readUse24h())}`}</p>
                  <p className="text-xs text-text-secondary">{o.isDayOff ? 'Instead of the usual hours' : `${formatMinutes(dayWorkingMinutes(o))} that day, instead of the usual hours`}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default HoursSection;
