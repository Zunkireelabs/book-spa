import React, { useState, useRef, useMemo } from 'react';
import Icon from '../../../../components/AppIcon';
import { useDismiss, MENU_CARD } from '../../../../components/ui/ListToolbarKit';
import Button from '../../../../components/ui/Button';
import BottomSheet, { useMediaQuery } from '../../../../components/ui/BottomSheet';
import { makeRange, stepRange, rangeLabel, addMonths } from '../../../../utils/bookingsList';

const MON_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PRESETS = [
  { mode: 'day', label: 'Day' },
  { mode: 'week', label: 'Next 7 days' },
  { mode: 'month', label: 'This month' },
  { mode: 'custom', label: 'Custom range' },
];

// Cells of a month grid (Mon-first), as ISO strings or null for the leading blanks.
function monthCells(firstISO) {
  const [y, m] = firstISO.split('-').map(Number);
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [...Array(lead).fill(null), ...Array.from({ length: n }, (_, i) => `${y}-${String(m).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`)];
}

// ‹ [📅 Today · Thu 15 Oct ▾] › — the arrows step by the active range unit; the popover has a mini month and the presets.
// Report pages look BACK, not forward: Day / Last 7 days / This month / Last month / Custom range (the default list keeps Bookings' forward presets).
const PAST_PRESETS = [
  { id: 'day', mode: 'day', label: 'Day' },
  { id: 'last7', mode: 'last7', label: 'Last 7 days' },
  { id: 'month', mode: 'month', label: 'This month' },
  { id: 'lastmonth', mode: 'month', label: 'Last month' },
  { id: 'custom', mode: 'custom', label: 'Custom range' },
];

// `dayOnly` (Sales daily summary): one day at a time, no range presets; `max` = last pickable day (no future days); `past`: the report presets above.
const DateNavigator = ({ range, today, onChange, dayOnly = false, max = null, past = false }) => {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(range.from.slice(0, 7) + '-01');
  const [pendingFrom, setPendingFrom] = useState(null); // custom range: first click chosen, waiting for the second
  const ref = useRef(null);
  const phone = useMediaQuery('(max-width: 767.98px)');
  useDismiss(open && !phone, setOpen, ref); // the phone sheet is portalled and closes itself
  const cells = useMemo(() => monthCells(view), [view]);
  const [vy, vm] = view.split('-').map(Number);

  const toggle = () => { setView(range.from.slice(0, 7) + '-01'); setPendingFrom(null); setOpen((o) => !o); };
  const pick = (iso) => {
    if (range.mode === 'custom') {
      if (!pendingFrom) { setPendingFrom(iso); return; }
      onChange(makeRange('custom', iso, { from: pendingFrom, to: iso }));
      setPendingFrom(null); setOpen(false);
      return;
    }
    onChange(makeRange(range.mode, iso));
    setOpen(false);
  };
  const preset = (mode, id) => {
    setPendingFrom(null);
    if (mode === 'custom') { onChange({ mode: 'custom', from: range.from, to: range.to }); return; }
    if (past) {
      const end = max && range.to > max ? max : range.to;
      onChange(id === 'lastmonth' ? makeRange('month', addMonths(today, -1)) : id === 'last7' ? makeRange('last7', max || today) : id === 'month' ? makeRange('month', today) : makeRange('day', end));
      if (id !== 'day') setOpen(false);
      return;
    }
    onChange(makeRange(mode, mode === 'month' ? today : range.from));
    if (mode !== 'day') setOpen(false);
  };
  const presetOn = (p) => (past && p.id === 'lastmonth' ? range.mode === 'month' && range.from === addMonths(today, -1) : past && p.id === 'month' ? range.mode === 'month' && range.from !== addMonths(today, -1) : range.mode === p.mode);

  const inRange = (iso) => (pendingFrom ? iso === pendingFrom : iso >= range.from && iso <= range.to);
  const unit = { day: 'day', week: '7 days', last7: '7 days', month: 'month', custom: 'range' }[range.mode];

  const panel = (
    <>
    <div className={`flex sm:flex-col gap-1 flex-wrap ${dayOnly ? 'sm:w-[64px]' : 'sm:w-[128px]'}`}>
      {(dayOnly ? [] : past ? PAST_PRESETS : PRESETS).map((p) => (
        <Button key={p.id || p.mode} variant={presetOn(p) ? 'ghost' : 'secondary'} size="small" aria-pressed={presetOn(p)} onClick={() => preset(p.mode, p.id)} className="sm:w-full sm:justify-start">{p.label}</Button>
      ))}
      <Button variant="ghost" size="small" onClick={() => { onChange(makeRange(past ? 'day' : 'day', today)); setOpen(false); }} className={`sm:w-full sm:justify-start ${dayOnly ? '' : 'sm:mt-1'}`}>Today</Button>
    </div>
    <div className="w-[238px]">
      <div className="flex items-center justify-between mb-1.5">
        <Button variant="ghost" size="xs" iconOnly icon={<Icon name="ChevronLeft" />} onClick={() => setView(addMonths(view, -1))} aria-label="Previous month" className="text-foreground-icon-secondary!" />
        <span className="text-body-medium text-text-primary">{MON_LONG[vm - 1]} {vy}</span>
        <Button variant="ghost" size="xs" iconOnly icon={<Icon name="ChevronRight" />} onClick={() => setView(addMonths(view, 1))} aria-label="Next month" className="text-foreground-icon-secondary!" />
      </div>
      <div className="grid grid-cols-7 text-center text-caption-1-medium text-text-tertiary mb-1">{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i}>{d}</span>)}</div>
      <div className="grid grid-cols-7 gap-y-0.5">
        {cells.map((iso, i) => iso ? (
          <button key={iso} type="button" disabled={!!max && iso > max} onClick={() => pick(iso)} aria-label={iso} aria-pressed={inRange(iso)}
            className={`disabled:text-text-disabled disabled:hover:bg-transparent h-8 text-body-regular tabular-nums grid place-items-center ${inRange(iso) ? 'bg-accent-50 text-accent-700 font-medium' : 'text-text-primary hover:bg-background-primary-hover'} ${iso === range.from || iso === pendingFrom ? 'rounded-l-lg' : ''} ${iso === range.to || iso === pendingFrom ? 'rounded-r-lg' : ''} ${!inRange(iso) ? 'rounded-lg' : ''} ${iso === today ? 'font-semibold underline decoration-accent-500 underline-offset-4' : ''}`}>
            {Number(iso.slice(8))}
          </button>
        ) : <span key={`b${i}`} />)}
      </div>
      {dayOnly && max && <p className="text-caption-1-medium text-text-tertiary mt-2">Future days can&apos;t be picked.</p>}
      {range.mode === 'custom' && <p className="text-caption-1-medium text-text-tertiary mt-2">{pendingFrom ? 'Now pick the last day.' : 'Pick the first and last day.'}</p>}
    </div>
    </>
  );

  return (
    <div className="relative flex items-center gap-1.5" ref={ref}>
      <Button variant="secondary" iconOnly icon={<Icon name="ChevronLeft" />} onClick={() => onChange(stepRange(range, -1))} aria-label={`Previous ${unit}`} />
      <Button variant="secondary" onClick={toggle} aria-haspopup="dialog" aria-expanded={open} className={`whitespace-nowrap ${open ? 'bg-background-primary-hover!' : ''}`}
        icon={<Icon name="Calendar" />} trailingIcon={<Icon name="ChevronDown" className={`spa-transition-fast`} />}>
        {rangeLabel(range, today)}
      </Button>
      <Button variant="secondary" iconOnly icon={<Icon name="ChevronRight" />} disabled={!!max && range.to >= max} onClick={() => onChange(stepRange(range, 1))} aria-label={`Next ${unit}`} />
      {/* Phone: the chip row scrolls sideways and clips anything hanging under it, so the calendar opens as a sheet. */}
      {open && phone && (
        <BottomSheet isOpen popover onClose={() => setOpen(false)} title="Choose dates">
          <div className="flex flex-col items-center gap-3 px-3 pt-1 pb-2">{panel}</div>
        </BottomSheet>
      )}
      {open && !phone && (
        <div role="dialog" aria-label="Choose dates" className={`absolute left-0 top-full mt-1.5 z-dropdown p-2 flex flex-col sm:flex-row gap-3 ${MENU_CARD}`}>{panel}</div>
      )}
    </div>
  );
};

export default DateNavigator;
