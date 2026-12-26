import React from 'react';
import { Switch } from 'components/base/switch/switch';
import Button from 'components/ui/Button';
import Icon from '../../../components/AppIcon';
import TimeBoxInput from '../../../components/ui/TimeBoxInput';
import { dayWorkingMinutes, weekWorkingMinutes, formatMinutes } from '../../../utils/staffDay';
import Tooltip from 'components/ui/Tooltip';
import { Input } from 'components/base/input/input';
import { Panel, Inner } from './ProfileDashboard';

// Display only. These hours and breaks are shown on the staff calendar as
// per-column shading (see calendar/CalendarGrid's roster overlay, resolved via
// services/rosterSchedule), but they are still NOT read by booking-slot
// availability or conflict checks — a booking can be made outside them.
const WorkingHoursSection = ({ rows, onChange, readOnly = false, changedDays = [], compact }) => {
  const updateRow = (dayOfWeek, patch) => {
    onChange(rows.map(r => r.dayOfWeek === dayOfWeek ? { ...r, ...patch } : r));
  };

  const toggleWorking = (row) => {
    const nowWorking = row.isDayOff;
    updateRow(row.dayOfWeek, {
      isDayOff: !nowWorking,
      ...(nowWorking
        ? { startTime: row.startTime || '10:00', endTime: row.endTime || '18:00' }
        : { breaks: [] }),
    });
  };

  const addBreak = (row) => {
    const start = row.startTime || '10:00';
    const end = row.endTime || '18:00';
    const existing = row.breaks || [];
    const lastEnd = existing.length > 0 ? existing[existing.length - 1].endTime : null;

    let breakStart = lastEnd || '13:00';
    let breakEnd = addOneHour(breakStart);
    if (breakStart < start || breakEnd > end) {
      breakStart = start;
      breakEnd = end;
    }

    updateRow(row.dayOfWeek, { breaks: [...existing, { name: '', startTime: breakStart, endTime: breakEnd }] });
  };

  const removeBreak = (row, index) => {
    updateRow(row.dayOfWeek, { breaks: row.breaks.filter((_, i) => i !== index) });
  };

  const updateBreak = (row, index, patch) => {
    updateRow(row.dayOfWeek, {
      breaks: row.breaks.map((b, i) => (i === index ? { ...b, ...patch } : b)),
    });
  };

  const total = formatMinutes(weekWorkingMinutes(rows));
  const n = rows.filter((r) => !r.isDayOff).length;
  const days = `${n} working day${n === 1 ? '' : 's'}`;

  return (
    <fieldset disabled={readOnly} className={readOnly ? 'min-w-0 opacity-80' : 'min-w-0'}>
      {/* compact (the Add drawer): the total sits in the title line, all one size. */}
      <Panel {...(compact ? { label: `Weekly hours · ${total} · ${days}` } : { label: 'Weekly hours', headline: total, sub: `${days} · breaks taken off` })}>
        {rows.map(row => {
          const working = !row.isDayOff;
          const breaks = row.breaks || [];
          return (
            <Inner key={row.dayOfWeek} className="items-start max-sm:flex-wrap">
              <Tooltip label={working ? 'Mark as not working' : 'Mark as working'} className="contents"><Switch
                className="mt-1.5 shrink-0" size="sm"
                aria-label={`${row.dayLabel}: ${working ? 'working' : 'day off'}`}
                isSelected={working}
                onChange={() => toggleWorking(row)}
              /></Tooltip>
              <span className="w-24 shrink-0 pt-1.5 text-body-medium text-text-primary">{row.dayLabel}</span>
              {working ? (
                <div key={`${row.dayOfWeek}-on`} className="min-w-0 flex-1 space-y-2 max-sm:order-last max-sm:basis-full">
                  <div className="flex flex-wrap items-center gap-2">
                    <TimeBoxInput className="w-36 max-sm:w-30" value={row.startTime} onChange={(v) => updateRow(row.dayOfWeek, { startTime: v })} />
                    <span className="text-caption-1-regular text-text-tertiary">to</span>
                    <TimeBoxInput className="w-36 max-sm:w-30" value={row.endTime} onChange={(v) => updateRow(row.dayOfWeek, { endTime: v })} />
                    <Button variant="ghost" size="xs" onClick={() => addBreak(row)}>+ break</Button>
                  </div>
                  {breaks.map((brk, index) => (
                    <div key={index} className="flex flex-wrap items-center gap-2">
                      <Input aria-label="Break name" placeholder="Break name" value={brk.name} onChange={(v) => updateBreak(row, index, { name: v })} className="w-36" />
                      <TimeBoxInput value={brk.startTime} onChange={(v) => updateBreak(row, index, { startTime: v })} />
                      <span className="text-caption-1-regular text-text-tertiary">to</span>
                      <TimeBoxInput value={brk.endTime} onChange={(v) => updateBreak(row, index, { endTime: v })} />
                      <Tooltip label="Remove break" className="contents"><Button variant="ghost" size="xs" className="shrink-0" iconOnly iconName="Trash2" aria-label="Remove break" onClick={() => removeBreak(row, index)} /></Tooltip>
                    </div>
                  ))}
                </div>
              ) : (
                <span key={`${row.dayOfWeek}-off`} className="flex-1 pt-1.5 text-body-regular text-text-tertiary">Day off</span>
              )}
              {working && (
                <Tooltip label="Working time with breaks taken off" className="contents"><span className="ml-auto shrink-0 pt-1.5 text-right text-body-regular tabular-nums text-text-secondary">
                  {formatMinutes(dayWorkingMinutes(row))}
                  {breaks.length > 0 && <span className="block text-caption-1-regular text-text-tertiary">{breaks.length} break{breaks.length === 1 ? '' : 's'}</span>}
                </span></Tooltip>
              )}
            </Inner>
          );
        })}
      </Panel>
    </fieldset>
  );
};

function addOneHour(time) {
  const [h, m] = time.split(':').map(Number);
  const next = (h + 1) % 24;
  return `${String(next).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export default WorkingHoursSection;
