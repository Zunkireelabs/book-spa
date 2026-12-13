import React from 'react';
import { todayLabels } from '../../../../utils/staffDay';
import { STATUS_DOT_COLOR } from '../../../../utils/todayStatusLine';
import TransferFitText from '../../../../components/ui/TransferFitText';
import TransferPill from '../../../../components/ui/TransferPill';
import { describeTransfer } from '../../../../utils/transferText';
import { useClock } from '../../../../hooks/useUse24h';
import Tooltip from 'components/ui/Tooltip';

// Small shared bits of the Therapists list + peek (V28).

const TONE = {
  'checked-in': { dot: '#2D5A27', text: 'text-text-primary', pill: 'bg-[#E7F1E4] text-primary' },
  'not-checked-in': { dot: '#F59E0B', text: 'text-[#B45309]', pill: 'bg-[#FEF3C7] text-[#92400E]' },
  upcoming: { dot: '#C9CBC7', text: 'text-text-primary', pill: 'bg-[#F1F1EF] text-[#515152]' },
  leave: { dot: '#C9CBC7', text: 'text-text-primary', pill: 'bg-[#F1F1EF] text-[#515152]' },
  off: { dot: '#C9CBC7', text: 'text-text-primary', pill: 'bg-[#F1F1EF] text-[#515152]' },
  'no-roster': { dot: '#C9CBC7', text: 'text-text-tertiary', pill: 'bg-[#F1F1EF] text-text-tertiary' },
  'no-hours-open': { dot: '#C9CBC7', text: 'text-text-tertiary', pill: 'bg-[#F1F1EF] text-text-tertiary' },
};

export { todayLabels };

export const TodayCell = ({ t, pill = false, rosterReadable = true }) => {
  // Away on a transfer: the same pill + short sentence as Attendance and the calendar.
  if (t.transfer) {
    const d = describeTransfer(t.transfer.input, { viewpoint: t.transfer.viewpoint, short: true, day: t.transfer.day });
    // ZNLY-120: a transfer starting later today is one neutral pill with the start and return time (turns into "At X until ..." when it starts).
    if (d.state === 'upcoming' && d.upcomingLine) {
      return (
        <Tooltip label={d.sentence} className="contents"><div className="min-w-0" data-today-key="transfer"><TransferPill state="upcoming">{d.upcomingLine}</TransferPill></div></Tooltip>
      );
    }
    return (
      <Tooltip label={d.sentence} className="contents"><div className="min-w-0 flex items-center gap-2" data-today-key="transfer">
        <TransferPill state={d.state}>{d.pill}</TransferPill>
        {!pill && <TransferFitText candidates={d.afterPills} className="text-caption-1-regular text-text-tertiary flex-1 min-w-0 overflow-hidden" />}
      </div></Tooltip>
    );
  }
  // Support staff are not rostered for bookings, so "no shift set" is noise for them; a role that cannot read rosters sees "—", not a false "no shift".
  if (!pill && (t.status.key === 'no-roster' || t.status.key === 'no-hours-open') && (!t.isServiceStaff || (t.status.key === 'no-roster' && !rosterReadable))) return <span className="text-body-2-regular text-text-tertiary">—</span>;
  const base = TONE[t.status.key] || TONE['no-roster'];
  const tone = t.statusLine ? { ...base, dot: STATUS_DOT_COLOR[t.statusLine.dot] } : base;
  const { title, sub } = todayLabels(t);
  if (pill) {
    return (
      <span className={`h-[22px] rounded-full pl-[7px] pr-2 text-caption-2-medium inline-flex items-center gap-1.5 whitespace-nowrap ${tone.pill}`} data-today-key={t.status.key}>
        <i className="w-1.5 h-1.5 rounded-full" style={{ background: tone.dot }} />{title}
      </span>
    );
  }
  return (
    <div className="min-w-0" data-today-key={t.status.key}>
      <div className={`text-body-2-medium flex items-center gap-1.5 truncate ${tone.text}`}><i className="w-[7px] h-[7px] rounded-full shrink-0" style={{ background: tone.dot }} />{title}</div>
      {sub && <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">{sub}</div>}
    </div>
  );
};

const DOT = { done: '#2D5A27', now: '#2D5A27', todo: '#CFDCCC' };
const MAX_DOTS = 8;

/** "5 booked · next 12:30" over a row of dots (dark = done / happening now, light = still to come). */
export const BookingsCell = ({ t }) => {
  const clock = useClock();
  const b = t.bookings;
  if (b.count === 0) return <span className="text-body-2-regular text-text-tertiary">—</span>;
  const dots = b.dots.slice(0, MAX_DOTS);
  return (
    <div className="min-w-0" data-bookings-count={b.count}>
      <div className="text-body-2-regular truncate"><b className="font-semibold">{b.count} booked</b>{b.firstOrNext && <span className="text-text-tertiary"> · {b.firstOrNext.kind} {clock(b.firstOrNext.time)}</span>}</div>
      <div className="flex gap-[3px] mt-1.5" aria-hidden="true">
        {dots.map((d, i) => <i key={i} className="h-1 w-[14px] rounded-full" style={{ background: DOT[d] }} />)}
        {b.dots.length > MAX_DOTS && <span className="text-[10px] text-text-tertiary leading-none -mt-0.5">+{b.dots.length - MAX_DOTS}</span>}
      </div>
    </div>
  );
};
