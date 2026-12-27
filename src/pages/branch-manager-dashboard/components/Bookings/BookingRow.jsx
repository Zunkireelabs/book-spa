import React from 'react';
import { nameForList } from '../../../../services/dataMasking';
import Icon from '../../../../components/AppIcon';
import { getBookingStatusColors } from '../../../../utils/bookingStatusColors';
import { isNoShow, toDbStatus } from '../../../../services/bookingTransformers';
import { formatPhoneGrouped } from '../../../../utils/phone';
import { initials } from '../../../../utils/customerDirectory';
import { formatLate, groupInfo, visitCount } from '../../../../utils/bookingsList';
import { teamMemberWord } from '../../../../utils/industryTerms';
import { useOrg } from '../../../../contexts/OrgContext';
import { useClock } from '../../../../hooks/useUse24h';
import Tooltip from 'components/ui/Tooltip';

export const COLUMN_DEFS = [
  { id: 'service', label: 'Service' },
  { id: 'therapist', get label() { return teamMemberWord(); } },
  { id: 'amount', label: 'Amount' },
];

const STATUS_LABEL = { pending: 'Pending', confirmed: 'Confirmed', 'in-progress': 'In progress', completed: 'Completed', cancelled: 'Cancelled', 'no show': 'No show' };
const npr = (n) => `NPR ${Number(n || 0).toLocaleString('en-IN')}`;
const minutesOf = (b) => {
  const m = String(b.duration || '').match(/(\d+)/);
  return m ? Number(m[1]) : null;
};

export const StatusPill = ({ b }) => {
  const noShow = isNoShow(b);
  const key = noShow ? 'No Show' : toDbStatus(b.status);
  const c = getBookingStatusColors(key);
  return (
    <span className="h-[22px] rounded-full pl-[7px] pr-2 text-[11.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap" style={{ background: c.fill, color: c.text }}>
      <i className="w-1.5 h-1.5 rounded-full" style={{ background: c.bar }} />{noShow ? 'No show' : STATUS_LABEL[b.status] || b.status}
    </span>
  );
};

const AmountCell = ({ a }) => {
  if (a.tone === 'paid') return <span className="text-[12.5px] font-medium text-[#15803D]">Paid</span>;
  if (a.tone === 'due') return <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium tabular-nums"><i className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />{npr(a.amount)}</span>;
  if (a.tone === 'deposit') return <span className="text-[12.5px] tabular-nums text-[#515152]">{npr(a.amount)} deposit</span>;
  if (a.tone === 'price') return <span className="text-[12.5px] tabular-nums text-text-tertiary">{npr(a.amount)}</span>;
  return <span className="text-[#B4B4BA]">—</span>;
};

const BookingRow = ({ b, all, columns, unread, selected, dim, late, amount, action, busy, suggestion, onSuggest, bp, onOpen, onAction, onNav, scrollMargin }) => {
  const clock = useClock();
  const color = getBookingStatusColors(isNoShow(b) ? 'No Show' : toDbStatus(b.status)).bar;
  const edge = unread ? '#2D5A27' : color;
  const people = b.therapists || [];
  const grp = groupInfo(b, all);
  const { multiServiceBookings } = useOrg();
  const vis = multiServiceBookings ? visitCount(b, all) : 1;   // ZNLY-402: "N services" only for orgs with the visit model ON
  const mins = minutesOf(b);
  const isOnline = b.createdBy == null;
  const bg = selected ? 'bg-[#F2F6F0]' : unread ? 'bg-[#F7FAF6] hover:bg-[#F2F6F0]' : 'hover:bg-[#FAFAF9]';
  // Phone (no `sm` column set): the row stacks name, phone, service and status, so it gets real vertical padding and a 64px floor
  // (the status chip used to touch the divider / next row at the fixed 56px). From sm the columns are single-line: unchanged.
  const cell = bp.sm ? 'h-14 border-b border-[#F1F1EF]' : 'h-16 py-3 border-b border-[#F1F1EF]';
  return (
    <tr data-booking-id={b.bookingId} data-unread={unread || undefined} data-dim={dim || undefined} tabIndex={0} aria-selected={selected || undefined}
      onClick={onOpen} onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter') onOpen();
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); onNav?.(e.key === 'ArrowDown' ? 1 : -1, e.currentTarget); }
      }}
      style={{ scrollMarginTop: scrollMargin }} className={`group cursor-pointer ${bg}`}>
      <td className={`${cell} pl-2 pr-2 ${dim ? 'opacity-[.55]' : ''}`} style={{ boxShadow: `inset 3px 0 0 0 ${edge}` }}>
        <div className="pl-2 text-[13px] font-medium tabular-nums whitespace-nowrap">{b.time ? clock(b.time) : '—'}</div>
        {mins != null && <div className="pl-2 text-[12px] text-text-tertiary tabular-nums">{mins} min</div>}
      </td>
      <td className={`${cell} pr-3 ${dim ? 'opacity-[.55]' : ''}`}>
        <div className={`text-[13.5px] tracking-[-0.1px] flex items-center gap-1.5 text-text-primary ${unread ? 'font-semibold' : 'font-medium'}`}>
          {unread && <Tooltip label="New online booking · not opened yet" className="contents"><i className="w-2 h-2 rounded-full bg-[#22A04B] shrink-0" aria-label="New online booking, not opened yet" /></Tooltip>}
          <span className="truncate">{nameForList(b.customerName, b.customerPhone)}</span>
          {b.specialRequests && <Tooltip label={b.specialRequests} className="contents"><span aria-label={`Note: ${b.specialRequests}`} className="text-text-tertiary shrink-0"><Icon name="MessageSquare" size={13} /></span></Tooltip>}
          {b.isWalkIn && <span className="h-5 rounded-full px-[7px] text-[11.5px] font-medium inline-flex items-center bg-warning/15 text-warning shrink-0">Walk-in</span>}
          {isOnline && <span className="h-5 rounded-full px-[7px] text-[11.5px] font-medium inline-flex items-center bg-[#EEF0FF] text-[#4F46E5] shrink-0">Online</span>}
        </div>
        <div className="text-[12.5px] text-text-tertiary mt-0.5 truncate">{formatPhoneGrouped(b.customerPhone)}</div>
        {!bp.md && <div className="text-[12.5px] text-[#515152] truncate">{b.service}</div>}
        {!bp.sm && <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1"><StatusPill b={b} />{late != null && <span className="text-[11.5px] font-medium text-[#B45309] whitespace-nowrap">Late · {formatLate(late)}</span>}</div>}
      </td>
      {bp.md && columns.service && (
        <td className={`${cell} pr-3 ${dim ? 'opacity-[.55]' : ''}`}>
          <div className="text-[13px] truncate">{b.service}</div>
          <div className="text-[12.5px] text-text-tertiary truncate">{[b.roomName, (vis > 1 ? `${vis} services` : grp > 1 && `Group of ${grp}`)].filter(Boolean).join(' · ') || ' '}</div>
        </td>
      )}
      {bp.lg && columns.therapist && (
        <td className={`${cell} pr-3 ${dim ? 'opacity-[.55]' : ''}`}>
          {people.length === 0 ? (
            <>
              {b.isClassSpot ? <div className="text-[13px] text-text-secondary">Group class</div> : <div className="text-[13px] font-medium text-[#B45309]">Unassigned</div>}
              {suggestion && (
                <Tooltip label={suggestion.label} className="contents"><button type="button" aria-label={`Assign ${suggestion.therapist.name}: ${suggestion.label}`} data-suggest={suggestion.therapist.id}
                  onClick={(e) => { e.stopPropagation(); onSuggest(suggestion.therapist.id); }}
                  className="text-[12px] text-text-tertiary mt-0.5 hover:text-text-primary text-left max-w-full truncate block">
                  <span aria-hidden="true" className="text-primary">✦ </span>Suggest <b className="text-primary font-medium">{suggestion.therapist.name}</b> · free
                </button></Tooltip>
              )}
            </>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-full bg-[#F1F1EF] text-[#4A4A4F] text-[10px] font-semibold grid place-items-center shrink-0">{initials(people[0].name)}</span>
              <Tooltip label={people.map((t) => t.name).join(' + ')} className="contents"><span className="text-[13px] truncate">{people.map((t) => t.name).join(' + ')}</span></Tooltip>
            </div>
          )}
        </td>
      )}
      {bp.sm && <td className={`${cell} pr-3 ${dim ? 'opacity-[.55]' : ''}`}>
        <StatusPill b={b} />
        {late != null && <div className="text-[11.5px] font-medium text-[#B45309] mt-0.5 whitespace-nowrap">Late · {formatLate(late)}</div>}
      </td>}
      {bp.sm && columns.amount && <td className={`${cell} pr-4 text-right whitespace-nowrap ${dim ? 'opacity-[.55]' : ''}`}><AmountCell a={amount} /></td>}
      <td className={`${cell} w-[112px] pl-1 pr-1`}>
        <div className="flex gap-1.5 justify-end items-center text-text-tertiary">
          {action && (
            <Tooltip label={action.blocked || undefined} className="contents"><button type="button" disabled={busy || !!action.blocked} onClick={(e) => { e.stopPropagation(); onAction(action); }}
              className="h-[26px] px-[9px] shrink-0 whitespace-nowrap border border-[#CFDCCC] rounded-md bg-white text-[12px] font-medium text-primary hover:bg-[#F2F6F0] disabled:opacity-50">{busy ? '…' : action.label}</button></Tooltip>
          )}
          <Icon name="ChevronRight" size={15} className="shrink-0" />
        </div>
      </td>
    </tr>
  );
};

export default BookingRow;
