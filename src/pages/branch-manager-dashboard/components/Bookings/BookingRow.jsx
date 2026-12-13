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
import { TableRow, TableCell } from 'components/base/table/table';
import { selectCell, actionCell, RowMenu } from 'components/ui/TableKit';

export const COLUMN_DEFS = [
  { id: 'service', label: 'Service' },
  { id: 'details', label: 'Details' },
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
    <span className="h-[22px] rounded-md px-2 text-[12px] font-medium inline-flex items-center whitespace-nowrap" style={{ background: c.fill, color: c.text }}>
      {noShow ? 'No show' : STATUS_LABEL[b.status] || b.status}
    </span>
  );
};

const AmountCell = ({ a }) => {
  if (a.tone === 'paid') return <span className="text-[12.5px] font-medium text-[#15803D]">Paid</span>;
  if (a.tone === 'due') return <span className="inline-flex items-center rounded-md bg-background-secondary-default text-text-primary px-2 py-0.5 text-[12.5px] font-medium tabular-nums">{npr(a.amount)}</span>;
  if (a.tone === 'deposit') return <span className="text-[12.5px] tabular-nums text-[#515152]">{npr(a.amount)} deposit</span>;
  if (a.tone === 'price') return <span className="inline-flex items-center rounded-md bg-background-secondary-default px-2 py-0.5 text-[12.5px] font-medium tabular-nums text-text-secondary">{npr(a.amount)}</span>;
  return <span className="text-[#B4B4BA]">—</span>;
};

const BookingRow = ({ b, all, columns, unread, selected, dim, late, amount, action, busy, suggestion, onSuggest, bp, onOpen, onAction, onFocusRow, scrollMargin, onRebook }) => {
  const clock = useClock();
  const color = getBookingStatusColors(isNoShow(b) ? 'No Show' : toDbStatus(b.status)).bar;
  const edge = unread ? '#2D5A27' : null; // only a not-yet-opened online booking gets the edge bar; the status pill already says the rest
  const people = b.therapists || [];
  const grp = groupInfo(b, all);
  const { multiServiceBookings } = useOrg();
  const vis = multiServiceBookings ? visitCount(b, all) : 1;   // ZNLY-402: "N services" only for orgs with the visit model ON
  const detail = [b.roomName, vis > 1 ? `${vis} services` : grp > 1 && `Group of ${grp}`].filter(Boolean).join(' · ');
  const mins = minutesOf(b);
  const isOnline = b.createdBy == null;
  const bg = selected ? 'bg-[#F2F6F0]' : unread ? 'bg-[#F7FAF6] hover:bg-[#F2F6F0]' : 'hover:bg-[#FAFAF9]';
  // Phone (no `sm` column set): the row stacks name, phone, service and status, so it gets real vertical padding and a 64px floor
  // (the status chip used to touch the divider / next row at the fixed 56px). From sm the columns are single-line: unchanged.
  const rowH = bp.sm ? 'h-14' : 'h-16';
  return (
    <TableRow id={b.bookingId} data-booking-id={b.bookingId} data-unread={unread || undefined} data-dim={dim || undefined} aria-selected={selected || undefined}
      onAction={onOpen} onFocus={onFocusRow}
      style={{ scrollMarginTop: scrollMargin }} className={`group cursor-pointer ${rowH} ${bg}`}>
      {selectCell(b.customerName || 'booking')}
      <TableCell className={`pl-4 pr-2 ${dim ? 'opacity-[.55]' : ''}`} style={edge ? { boxShadow: `inset 3px 0 0 0 ${edge}` } : undefined}>
        <div className="text-[13px] font-medium tabular-nums whitespace-nowrap">{b.time ? clock(b.time) : '—'}{mins != null && <span className="ml-1.5 text-[12px] font-normal text-text-tertiary">{mins}m</span>}</div>
      </TableCell>
      <TableCell className={`pr-3 ${dim ? 'opacity-[.55]' : ''}`}>
        <div className={`text-[13.5px] tracking-[-0.1px] flex items-center gap-1.5 text-text-primary ${unread ? 'font-semibold' : 'font-medium'}`}>
          {unread && <Tooltip label="New online booking · not opened yet" className="contents"><i className="w-2 h-2 rounded-full bg-[#22A04B] shrink-0" aria-label="New online booking, not opened yet" /></Tooltip>}
          <span className="truncate">{nameForList(b.customerName, b.customerPhone)}</span>
          {b.specialRequests && <Tooltip label={b.specialRequests} className="contents"><span aria-label={`Note: ${b.specialRequests}`} className="text-text-tertiary shrink-0"><Icon name="MessageSquare" size={13} /></span></Tooltip>}
          {b.isWalkIn && <span className="h-5 rounded-full px-[7px] text-[11.5px] font-medium inline-flex items-center bg-warning/15 text-warning shrink-0">Walk-in</span>}
          {isOnline && <span className="h-5 rounded-full px-[7px] text-[11.5px] font-medium inline-flex items-center bg-[#EEF0FF] text-[#4F46E5] shrink-0">Online</span>}
        </div>
        <div className="text-[12.5px] text-text-tertiary mt-0.5 truncate">{formatPhoneGrouped(b.customerPhone)}</div>
        {!bp.md && <div className="text-[12.5px] truncate">{b.service}</div>}
        {!bp.sm && <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1"><StatusPill b={b} />{late != null && <span className="text-[11.5px] font-medium text-[#B45309] whitespace-nowrap">Late · {formatLate(late)}</span>}</div>}
      </TableCell>
      {bp.md && columns.service && (
        <TableCell className={`pr-3 ${dim ? 'opacity-[.55]' : ''}`}>
          <div className="text-[13px] truncate">{b.service}{!bp.lg && detail && <span className="text-text-tertiary"> · {detail}</span>}</div>
        </TableCell>
      )}
      {bp.lg && columns.details && (
        <TableCell className={`pr-3 ${dim ? 'opacity-[.55]' : ''}`}>
          <div className={`text-[13px] truncate ${detail ? 'text-text-secondary' : 'text-text-tertiary'}`}>{detail}</div>
        </TableCell>
      )}
      {bp.lg && columns.therapist && (
        <TableCell className={`pr-3 ${dim ? 'opacity-[.55]' : ''}`}>
          {people.length === 0 ? (
            <>
              <div className="text-[13px] text-text-tertiary">Unassigned</div>
            </>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-full bg-[#F1F1EF] text-[#4A4A4F] text-[10px] font-semibold grid place-items-center shrink-0">{initials(people[0].name)}</span>
              <Tooltip label={people.map((t) => t.name).join(' + ')} className="contents"><span className="text-[13px] truncate">{people.map((t) => t.name).join(' + ')}</span></Tooltip>
            </div>
          )}
        </TableCell>
      )}
      {bp.sm && <TableCell className={`pr-3 ${dim ? 'opacity-[.55]' : ''}`}>
        <StatusPill b={b} />
      </TableCell>}
      {bp.sm && <TableCell className={`pr-3 whitespace-nowrap ${dim ? 'opacity-[.55]' : ''}`}>
        {late != null ? <span className="text-[13px] font-medium tabular-nums text-warning">{formatLate(late)}</span> : <span className="text-text-tertiary">—</span>}
      </TableCell>}
      {bp.sm && columns.amount && <TableCell className={`pr-4 text-right whitespace-nowrap ${dim ? 'opacity-[.55]' : ''}`}><AmountCell a={amount} /></TableCell>}
      {actionCell(<RowMenu label={b.customerName} items={[
        { label: 'Open', quick: true, icon: 'ExternalLink', onClick: onOpen },
        action && { label: action.blocked ? `${action.label} (${action.blocked})` : action.label, icon: 'Check', onClick: () => { if (busy || action.blocked) return; onAction(action); } },
        onRebook && { label: 'New booking', icon: 'CalendarPlus', onClick: onRebook },
        suggestion && { label: `Assign ${suggestion.therapist.name} (${suggestion.label})`, icon: 'UserPlus', onClick: () => onSuggest(suggestion.therapist.id) },
      ]} />, 2)}
    </TableRow>
  );
};

export default BookingRow;
