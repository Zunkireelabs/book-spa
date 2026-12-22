import React from 'react';
import { nameForList } from '../../../../services/dataMasking';
import Icon from '../../../../components/AppIcon';
import { getBookingStatusColors } from '../../../../utils/bookingStatusColors';
import { Chip } from 'components/base/badges/chip';
import { Avatar } from 'components/base/avatar/avatar';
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
import Button from 'components/ui/Button';
import { rowStop } from '../Area/listKit';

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

// Booking status -> the BoardUI Chip colour whose tokens carry our status palette (styles/theme.css).
const STATUS_CHIP = { pending: 'yellow', confirmed: 'blue', 'in-progress': 'purple', completed: 'lime', cancelled: 'rose', 'no show': 'neutral' };

export const StatusPill = ({ b }) => {
  const noShow = isNoShow(b);
  return (
    <Chip variant="caption" color={noShow ? 'neutral' : STATUS_CHIP[b.status] || 'yellow'}>
      {noShow ? 'No show' : STATUS_LABEL[b.status] || b.status}
    </Chip>
  );
};

const AmountCell = ({ a }) => {
  if (a.tone === 'paid') return <Chip variant="caption" color="lime">Paid</Chip>;
  if (a.tone === 'due') return <Chip variant="caption" color="gray" className="tabular-nums">{npr(a.amount)}</Chip>;
  if (a.tone === 'deposit') return <span className="text-caption-1-medium tabular-nums text-text-secondary">{npr(a.amount)} deposit</span>;
  if (a.tone === 'price') return <Chip variant="caption" color="soft" className="tabular-nums">{npr(a.amount)}</Chip>;
  return <span className="text-text-tertiary">—</span>;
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
  const rowH = bp.sm ? 'h-11' : 'h-14';
  return (
    <TableRow id={b.bookingId} data-booking-id={b.bookingId} data-unread={unread || undefined} data-dim={dim || undefined} aria-selected={selected || undefined}
      onAction={onOpen} onFocus={onFocusRow}
      style={{ scrollMarginTop: scrollMargin }} className={`group cursor-pointer ${rowH} ${bg}`}>
      {selectCell(b.customerName || 'booking')}
      <TableCell className={`pl-4 max-sm:pl-2.5 pr-2 ${dim ? 'opacity-[.55]' : ''}`} style={edge ? { boxShadow: `inset 3px 0 0 0 ${edge}` } : undefined}>
        <div className="text-[13px] font-medium tabular-nums whitespace-nowrap">{b.time ? clock(b.time) : '—'}{mins != null && <span className={`${bp.sm ? 'ml-1.5' : 'block'} text-[12px] font-normal text-text-tertiary`}>{mins}m</span>}</div>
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
        <TableCell className={`pr-3 max-w-44 ${dim ? 'opacity-[.55]' : ''}`}>
          <div className="text-[13px] truncate">{b.service}{!bp.lg && detail && <span className="text-text-tertiary"> · {detail}</span>}</div>
        </TableCell>
      )}
      {bp.lg && columns.details && (
        <TableCell className={`pr-3 max-w-28 ${dim ? 'opacity-[.55]' : ''}`}>
          <div className={`text-[13px] truncate ${detail ? 'text-text-secondary' : 'text-text-tertiary'}`}>{detail}</div>
        </TableCell>
      )}
      {bp.lg && columns.therapist && (
        <TableCell className={`pr-3 max-w-40 ${dim ? 'opacity-[.55]' : ''}`}>
          {people.length === 0 ? (
            <>
              <div className="text-[13px] font-medium text-warning">Unassigned</div>
              {suggestion && (
                <Tooltip label={suggestion.label} className="contents"><button type="button" aria-label={`Assign ${suggestion.therapist.name}: ${suggestion.label}`} data-suggest={suggestion.therapist.id}
                  onClick={(e) => { e.stopPropagation(); onSuggest(suggestion.therapist.id); }}
                  className="text-[12px] text-text-tertiary mt-0.5 hover:text-text-primary text-left max-w-full truncate block">
                  <span aria-hidden="true" className="text-primary">✦ </span>Suggest <b className="text-primary font-medium">{suggestion.therapist.name}</b><span className="hidden 2xl:inline"> · free</span>
                </button></Tooltip>
              )}
            </>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <Avatar size="xs" color="neutral" initials={initials(people[0].name)} />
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
      {actionCell(<div className="flex items-center justify-end">{bp.xl && action && (
        <Tooltip label={action.blocked || undefined} className="contents"><Button variant="secondary" size="sm" className="shrink-0 mr-1.5" disabled={busy || !!action.blocked} onClick={(e) => { e.stopPropagation(); onAction(action); }} {...rowStop}>{busy ? '…' : action.label}</Button></Tooltip>
      )}<RowMenu label={b.customerName} items={[
        { label: 'Open', quick: true, icon: 'ExternalLink', onClick: onOpen },
        action && !bp.xl && { label: action.blocked ? `${action.label} (${action.blocked})` : action.label, icon: 'Check', onClick: () => { if (busy || action.blocked) return; onAction(action); } },
        onRebook && { label: 'New booking', icon: 'CalendarPlus', onClick: onRebook },
        suggestion && !bp.lg && { label: `Assign ${suggestion.therapist.name} (${suggestion.label})`, icon: 'UserPlus', onClick: () => onSuggest(suggestion.therapist.id) },
      ]} /></div>, bp.xl ? 4 : 2)}
    </TableRow>
  );
};

export default BookingRow;
