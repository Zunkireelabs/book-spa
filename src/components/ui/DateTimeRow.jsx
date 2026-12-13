import Button from 'components/ui/Button';
import React, { useEffect, useRef, useState } from 'react';
import TimeBoxInput from './TimeBoxInput';
import Icon from '../AppIcon';
import BottomSheet, { useMediaQuery } from './BottomSheet';
import usePopoverIntoView from '../../hooks/usePopoverIntoView';
import MiniMonthCalendar from '../../pages/branch-manager-dashboard/components/calendar/MiniMonthCalendar';
import { todayStr } from '../../pages/branch-manager-dashboard/components/calendar/calendarDates';
import { formatDateChip } from '../../utils/timeInput';
import Tooltip from 'components/ui/Tooltip';

// The time field on its own: the BoardUI TimeField (via TimeBoxInput) — the New booking panel's time AND each extra service's start use this one control.
// `branchHours` is still accepted by callers but no longer drives a suggestion list.
export const TimeField = ({ time, onTimeChange, ringClass = '', fieldAttr, ariaLabel = 'Time', disabled = false }) => (
  <div className={`relative ${ringClass}`} {...(fieldAttr ? { 'data-qc-field': fieldAttr } : {})}>
    <TimeBoxInput className="w-full" value={time} onChange={onTimeChange} ariaLabel={ariaLabel} disabled={disabled} />
  </div>
);

// ONE date chip + time field row (ZNLY-324), used by New booking (QuickCreatePanel) and Edit details (BookingActionModal).
// Date: a chip that opens the month calendar. Time: a typable field with a 15-minute list.
// `time` is "HH:MM" ('' while the typed text is incomplete); the typed text lives here and re-syncs when `time` changes from outside.
const DateTimeRow = ({ date, time, onDateChange, onTimeChange, branchHours, timeRingClass = '', timeFieldAttr, timeDisabled = false, dateDisabled = false, dateTitle }) => {
  const [dateOpen, setDateOpen] = useState(false);
  const phone = useMediaQuery('(max-width: 767.98px)'); // a phone gets a bottom sheet, like every other picker
  const dateIntoView = usePopoverIntoView(dateOpen);
  const dateRef = useRef(null);
  useEffect(() => {
    if (!dateOpen || phone) return undefined;
    const onDown = (e) => { if (dateRef.current && !dateRef.current.contains(e.target)) setDateOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); setDateOpen(false); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [dateOpen, phone]);


  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="relative" ref={dateRef}>
        <Tooltip label={dateTitle} className="contents"><Button
          variant="secondary"
          onClick={() => setDateOpen((v) => !v)}
          disabled={dateDisabled}
          aria-haspopup="dialog"
          aria-expanded={dateOpen}
          aria-label="Date"
          className="w-full justify-start"
        >
          <Icon name="Calendar" size={14} className="shrink-0 text-text-tertiary" />
          <span className="truncate">{formatDateChip(date)}</span>
        </Button></Tooltip>
        {dateOpen && phone && (
          <BottomSheet isOpen title="Date" onClose={() => setDateOpen(false)}>
            <div className="flex justify-center pb-2"><MiniMonthCalendar selectedDate={date || todayStr()} onDateSelect={(d) => { onDateChange(d); setDateOpen(false); }} /></div>
          </BottomSheet>
        )}
        {dateOpen && !phone && (
          <div ref={dateIntoView} className="absolute left-0 top-full mt-1 bg-background-primary-default border border-border-button-default rounded-[14px] shadow-dropdown z-dropdown p-3">
            <MiniMonthCalendar
              selectedDate={date || todayStr()}
              onDateSelect={(d) => { onDateChange(d); setDateOpen(false); }}
            />
          </div>
        )}
      </div>
      <TimeField time={time} onTimeChange={onTimeChange} branchHours={branchHours} ringClass={timeRingClass} fieldAttr={timeFieldAttr} disabled={timeDisabled} />
    </div>
  );
};

export default DateTimeRow;
