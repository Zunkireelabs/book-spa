import React from 'react';
import Button from 'components/ui/Button';
import WorkingHoursSection from '../components/WorkingHoursSection';
import { Note, Loading, Problem } from './ui';
import { Panel, Inner, Circle } from '../components/ProfileDashboard';
import { Chip } from 'components/base/badges/chip';
import { RiHistoryLine } from '@remixicon/react';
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

// One card, a row per day (hours, breaks, hours that day), the week's total on top.
const HoursView = ({ rows }) => {
  const total = rows.reduce((n, r) => n + dayWorkingMinutes(r), 0);
  const days = rows.filter((r) => !r.isDayOff).length;
  return (
    <Panel label="Weekly hours" headline={formatMinutes(total)} sub={`${days} working day${days === 1 ? '' : 's'} · breaks taken off`}>
      {rows.map((r) => {
        const working = !r.isDayOff && r.startTime && r.endTime;
        const breaks = r.breaks || [];
        return (
          <Inner key={r.dayOfWeek} className="flex-wrap">
            <span className="w-10 text-body-medium text-text-primary">{DB_DOW_LABELS[r.dayOfWeek].slice(0, 3)}</span>
            {working ? (
              <>
                <span className="text-body-regular tabular-nums text-text-primary">{formatClockRange(String(r.startTime || '').slice(0, 5), String(r.endTime || '').slice(0, 5), readUse24h())}</span>
                {breaks.map((b, i) => <Chip key={i} variant="caption" color="gray">{(b.name || 'Break')} {short(b.startTime)}–{short(b.endTime)}</Chip>)}
                <span className="ml-auto text-body-regular tabular-nums text-text-secondary">{formatMinutes(dayWorkingMinutes(r))}</span>
              </>
            ) : <span className="flex-1 text-body-regular text-text-tertiary">Day off</span>}
          </Inner>
        );
      })}
    </Panel>
  );
};

const HoursSection = ({
  editing, rows, savedRows, onChange, readOnly, overrides, overridesLoading, overridesError, canOpenRoster, openRoster, isCreate, hidden = false, locked = false, compact,
}) => {
  const { enforceStaffAvailability } = useOrg();
  const { staffLabel } = useIndustry();
  if (hidden) return <div className="mt-4"><Note icon="Lock">Working hours aren't shown to view-only accounts.</Note></div>;
  if (locked) return <div className="mt-4"><Note icon="Lock">Pick a branch first. Working hours are set against that branch's opening hours.</Note></div>;
  return (
    <div>
      {editing ? (
        <div className="mt-4">
          <WorkingHoursSection rows={rows} onChange={onChange} readOnly={readOnly} compact={compact} changedDays={isCreate ? [] : changedHourDays(savedRows, rows)} />
          <div className="mt-4"><Note icon="AlertTriangle">
            {enforceStaffAvailability
              ? `The availability rule is on: a booking can only be made inside these hours and outside breaks. Staff and online booking can't book outside them; managers and admins can book anyway with a reason.`
              : `Hours and breaks are for planning and attendance. The availability rule is off, so bookings can still be made outside them. A ${staffLabel.toLowerCase()} with no hours set can be booked within branch hours.`}
          </Note></div>
        </div>
      ) : <HoursView rows={rows} />}

      {!isCreate && (
        <div className="mt-4">
          <Panel label="Date changes · from the roster" headline={overridesLoading || overridesError ? undefined : String(overrides.length)} sub={overrides.length ? 'coming up' : undefined}
            action={canOpenRoster ? <Button variant="secondary" size="sm" onClick={openRoster}>Open roster</Button> : null}>
            {overridesLoading ? <Loading /> : overridesError ? <Problem message={overridesError} /> : overrides.length === 0 ? (
              <p className="px-[11px] text-body-regular text-text-secondary">No date changes coming up.</p>
            ) : overrides.map((o) => {
              const p = dayParts(o.date);
              return (
                <Inner key={o.date} className="items-start">
                  <Circle icon={RiHistoryLine} bg="bg-amber-400" />
                  <div className="min-w-0 flex-1">
                    <p className="text-body-medium text-text-primary">{p.weekday} {p.day} {p.month.charAt(0) + p.month.slice(1).toLowerCase()} · {o.isDayOff ? 'Day off' : formatClockRange(String(o.startTime || '').slice(0, 5), String(o.endTime || '').slice(0, 5), readUse24h())}</p>
                    <p className="text-body-2-regular text-text-secondary">{o.isDayOff ? 'Instead of the usual hours' : `${formatMinutes(dayWorkingMinutes(o))} that day, instead of the usual hours`}</p>
                  </div>
                </Inner>
              );
            })}
          </Panel>
        </div>
      )}
    </div>
  );
};

export default HoursSection;
