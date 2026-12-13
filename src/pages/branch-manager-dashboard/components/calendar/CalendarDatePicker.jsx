import React, { useEffect, useMemo, useState } from 'react';
import Icon from '../../../../components/AppIcon';
import Tooltip from 'components/ui/Tooltip';
import Button from 'components/ui/Button';
import { getBookingDayCounts } from '../../../../services/api';
import { useBranch } from '../../../../contexts/BranchContext';
import { wordBranchCap } from '../../../../utils/industryTerms';
import { addDays, addMonths, todayStr } from './calendarDates';

// The calendar's date picker (mockup 2C desktop, 3D phone): quick picks, month panels with a bookings-per-day bar, Cancel / Go to date.
// Desktop shows two months side by side, phone one month and the quick picks as a sideways row. Monday-first weeks, like every other picker (MiniMonthCalendar).

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const monthStart = (dateStr) => `${dateStr.slice(0, 7)}-01`;

// 6 x 7 Monday-first cells for the month of `first` (YYYY-MM-01). Rows entirely in the next month are dropped.
export function monthCells(first) {
  const d = new Date(first + 'T00:00:00');
  const start = addDays(first, -((d.getDay() + 6) % 7));
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const rows = [];
  for (let i = 0; i < 42; i += 7) if (cells[i].slice(0, 7) === first.slice(0, 7) || i === 0) rows.push(cells.slice(i, i + 7));
  return rows;
}

export function quickPicks(today) {
  return [
    { label: 'Today', date: today },
    { label: 'Tomorrow', date: addDays(today, 1) },
    { label: 'Next week', date: addDays(today, 7) },
    { label: 'In 2 weeks', date: addDays(today, 14) },
    { label: 'In 4 weeks', date: addDays(today, 28) },
    { label: 'In 6 months', date: addMonths(today, 6) },
    { label: 'Last week', date: addDays(today, -7), sep: true },
    { label: 'Last month', date: addMonths(today, -1) },
  ];
}

const CalendarDatePicker = ({ selectedDate, branchId, onGo, onCancel, phone = false }) => {
  const { branchName } = useBranch();
  const today = todayStr();
  const [pick, setPick] = useState(selectedDate);
  const [first, setFirst] = useState(monthStart(selectedDate));
  const months = phone ? [first] : [first, addMonths(first, 1)];

  // One count read for every visible cell (fail-open: no counts -> no bars).
  const rows = useMemo(() => months.map(monthCells), [first, phone]); // eslint-disable-line react-hooks/exhaustive-deps
  const range = { start: rows[0][0][0], end: rows[rows.length - 1].at(-1)[6] };
  const [counts, setCounts] = useState(null);
  useEffect(() => {
    if (!branchId) return undefined;
    let cancelled = false;
    getBookingDayCounts(branchId, range.start, range.end).then((c) => { if (!cancelled) setCounts(c); });
    return () => { cancelled = true; };
  }, [branchId, range.start, range.end]);

  // Bars scale to the busiest day on show; that day (and any within 10% of it) is red.
  // shortcut: "full" means busiest on show, not real capacity; upgrade when staff-hours capacity per day is available.
  const max = useMemo(() => {
    if (!counts) return 0;
    return rows.flat(2).filter((d, i, a) => a.indexOf(d) === i).reduce((m, d) => Math.max(m, counts[d]?.total || 0), 0);
  }, [counts, rows]);

  const choose = (d) => { setPick(d); if (d.slice(0, 7) !== first.slice(0, 7) && (phone || d.slice(0, 7) !== addMonths(first, 1).slice(0, 7))) setFirst(monthStart(d)); };
  const picks = quickPicks(today);

  const monthPanel = (mFirst, mi) => (
    <div key={mFirst} className={`bg-background-primary-default rounded-xl p-[15px] shadow-xs ${phone ? '' : 'w-[326px]'}`}>
      <div className="flex items-center h-5 mb-3">
        {mi === 0 ? <Button variant="ghost" size="xs" iconOnly iconName="ChevronLeft" onClick={() => setFirst(addMonths(first, -1))} aria-label="Previous month" /> : <span className="w-5" />}
        <span className="flex-1 text-center">{new Date(mFirst + 'T00:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</span>
        {mi === months.length - 1 ? <Button variant="ghost" size="xs" iconOnly iconName="ChevronRight" onClick={() => setFirst(addMonths(first, 1))} aria-label="Next month" /> : <span className="w-5" />}
      </div>
      <div className="grid grid-cols-7 gap-y-1 justify-items-center">
        {WEEKDAYS.map((w) => <span key={w} className="h-6 text-text-tertiary">{w}</span>)}
        {rows[mi].flat().map((d) => {
          const out = d.slice(0, 7) !== mFirst.slice(0, 7);
          const sel = d === pick && !out;
          const n = counts?.[d]?.total || 0;
          const full = max > 0 && n >= max * 0.9;
          const label = new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
          return (
            <Tooltip key={d} label={counts && !out ? `${label} · ${n ? `${n} booking${n === 1 ? '' : 's'}` : 'No bookings'}` : undefined} className="contents">
              <button type="button" onClick={() => choose(d)} onDoubleClick={() => onGo(d)} aria-label={label} aria-pressed={sel}
                className={`w-8 h-9 rounded-xl flex flex-col items-center justify-center gap-[3px] spa-transition-fast ${
                  sel ? 'bg-accent-500 text-white' : d === today && !out ? 'ring-[1.5px] ring-inset ring-accent-500 text-accent-700' : out ? 'text-text-disabled hover:bg-background-primary-hover' : 'hover:bg-background-primary-hover'}`}>
                <span className="leading-none">{Number(d.slice(8))}</span>
                <span className={`w-[18px] h-[3px] rounded-sm overflow-hidden ${counts && !out ? (sel ? 'bg-white/35' : 'bg-background-tertiary-default') : ''}`}>
                  {counts && !out && n > 0 && <i className={`block h-full ${sel ? 'bg-white' : full ? 'bg-error' : 'bg-accent-500'}`} style={{ width: `${Math.max(20, Math.round(100 * n / max))}%` }} />}
                </span>
              </button>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );

  const quick = (p) => (
    <Button key={p.label} variant={phone ? 'secondary' : 'ghost'} size="small" onClick={() => choose(p.date)} className="shrink-0">
      {p.label}
    </Button>
  );

  const legend = counts && (
    <small className="flex items-center justify-center gap-1.5 text-caption-1-regular text-text-secondary">
      <i className="w-2.5 h-[3px] rounded-sm bg-accent-500" /> {phone ? 'Bookings per day' : `Bar shows bookings per day · ${branchName || wordBranchCap()}`} · <i className="w-2.5 h-[3px] rounded-sm bg-error" /> busiest
    </small>
  );
  const buttons = (
    <span className={`flex gap-2 ${phone ? '[&>*]:flex-1' : ''}`}>
      <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      <Button onClick={() => onGo(pick)}>Go to date</Button>
    </span>
  );

  if (phone) {
    return (
      <div className="bg-background-secondary-default px-2 pb-2 text-body-medium text-text-primary select-none">
        <div className="flex gap-1.5 overflow-x-auto px-1 pt-0.5 pb-2.5 scrollbar-hide">{picks.map(quick)}</div>
        {monthPanel(first, 0)}
        <div className="flex flex-col gap-3 pt-3 px-1">{legend}{buttons}</div>
      </div>
    );
  }
  return (
    <div className="flex gap-3 bg-background-secondary-default rounded-[14px] border border-border-button-default text-body-medium text-text-primary select-none shadow-dropdown">
      <div className="w-[118px] pt-4 pl-4 flex flex-col gap-1.5">
        {picks.map((p) => (
          <React.Fragment key={p.label}>{p.sep && <div className="h-px bg-separator-border mx-2 my-0.5" />}{quick(p)}</React.Fragment>
        ))}
      </div>
      <div className="pt-2 pr-2 pb-3 flex flex-col">
        <div className="flex gap-2">{months.map(monthPanel)}</div>
        <div className="flex items-center justify-between pt-3 pr-4 pl-1">{legend || <span />}{buttons}</div>
      </div>
    </div>
  );
};

export default CalendarDatePicker;
