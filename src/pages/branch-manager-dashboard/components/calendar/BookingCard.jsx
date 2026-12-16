import React, { useEffect, useRef, useState } from 'react';
import { Glyph } from './CardIcon';
import { StaffIcon } from 'components/GenderAvatars';
import Icon from '../../../../components/AppIcon';
import Tooltip from 'components/ui/Tooltip';
import Button from 'components/ui/Button';
import { formatNPR } from '../../../../services/bookingTransformers';
import { getCustomerOutstandingBalance } from '../../../../services/api';
import { formatClockTime } from '../../../../utils/clockTime';
import { staffInitials } from './calendarFilter';
import { formatPhoneGrouped } from '../../../../utils/phone';

// The booking card (approved mockup 2B / 2B-2), shown on HOVER by BookingHoverLayer in place of the old hover card; a click still opens
// the side panel. Collect / Collect all and the row buttons open that panel on a tab (`onOpen(tab)`), so no money or edit logic lives here.

const num = (n) => formatNPR(n).replace(/^NPR\s*/, '');
const STATUS_TONE = {
  pending: 'bg-[#fdf0dc] text-[#a35a00]',
  confirmed: 'bg-[#e8eefc] text-[#2f4fd8]',
  'in-progress': 'bg-accent-50 text-accent-700',
  completed: 'bg-[#ebebeb] text-[#515152]',
  cancelled: 'bg-[#fdeeed] text-[#b42318]',
  'no-show': 'bg-[#fdeeed] text-[#b42318]',
};
const statusKey = (s) => String(s || '').toLowerCase().replace(/\s+/g, '-');
const dayLabel = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '');
const shortDay = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const toMin = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
export const durationLabel = (start, end) => {
  const m = Math.max(toMin(end) - toMin(start), 0);
  return [Math.floor(m / 60) && `${Math.floor(m / 60)}h`, m % 60 && `${m % 60}m`].filter(Boolean).join(' ') || '0m';
};

const tile = 'flex min-h-9 items-center gap-2.5 rounded-2lg bg-[#f7f7f7] py-2 pl-2 pr-1.5';
const k = 'text-[#7a7a7a]';
// 24 px icon button: BoardUI Button (xs, secondary, icon-only); the call link is an <a>, so it wears the same look by hand.
const SmallBtn = ({ icon, label, onClick, href }) => href
  ? <a href={href} aria-label={label} className="flex size-6 shrink-0 items-center justify-center rounded-sm border border-border-button-default bg-background-primary-default shadow-xs text-foreground-icon-secondary hover:bg-background-primary-hover hover:text-text-primary transition-colors"><Icon name={icon} size={14} /></a>
  : <Button variant="secondary" size="xs" iconOnly iconName={icon} onClick={onClick} aria-label={label} />;

// The red "Previous due" chip and, on hover / tap, the earlier unpaid visits (2B-2).
const PreviousDue = ({ booking, branchId, onCollectAll }) => {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(null);
  const closeTimer = useRef(null);
  const show = () => {
    clearTimeout(closeTimer.current);
    setOpen(true);
    if (list) return;
    getCustomerOutstandingBalance({ customerPhone: booking.customerPhone, customerId: booking.customerId, branchId, excludeBookingId: booking.bookingId })
      .then(({ data }) => setList(data?.bookings || []));
  };
  const hide = () => { closeTimer.current = setTimeout(() => setOpen(false), 150); };
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  const total = list ? list.reduce((s, b) => s + b.amountDue, 0) : booking.previousDue.amount;
  return (
    <span className="relative" onPointerEnter={(e) => e.pointerType === 'mouse' && show()} onPointerLeave={(e) => e.pointerType === 'mouse' && hide()}>
      <Button variant={open ? 'ghost' : 'secondary'} size="xs" onClick={() => (open ? setOpen(false) : show())} aria-expanded={open}
        icon={<Icon name="CreditCard" size={13} />}>
        Previous due NPR {num(booking.previousDue.amount)}
      </Button>
      {open && (
        <div className="absolute right-[-6px] top-[calc(100%+6px)] z-10 flex w-[286px] flex-col gap-1.5 rounded-2xl border border-[#ebebeb] bg-white p-2 shadow-[0_12px_28px_-8px_rgba(0,0,0,.25)]">
          <h5 className="mx-1 my-0.5 text-xs font-semibold text-[#b42318]">Owed from earlier visits</h5>
          {!list ? <p className="px-2 py-1.5 text-[12.5px] text-[#7a7a7a]">Loading…</p> : list.map((b) => (
            <div key={b.bookingId} className="flex justify-between gap-3 rounded-2lg bg-[#f7f7f7] px-2 py-1.5 text-[12.5px]">
              <span className="truncate text-[#0e0d0c]">{shortDay(b.date)} · {b.serviceName}</span>
              <b className="whitespace-nowrap font-medium text-[#7a7a7a]">NPR {num(b.amountDue)}</b>
            </div>
          ))}
          <div className="flex items-center justify-between px-1 py-0.5 text-[13px]">
            <b className="font-semibold">Total NPR {num(total)}</b>
            <Button variant="primary" size="xs" onClick={onCollectAll}>Collect all</Button>
          </div>
        </div>
      )}
    </span>
  );
};

export const CardBody = ({ booking, branchId, use24h, hideSensitive, canViewCustomerDetails, onOpen }) => {
  const [copied, setCopied] = useState(false);
  const status = statusKey(booking.status);
  const showMoney = !hideSensitive && !booking.pricesWithheld;
  const visit = booking._visit; // { pos, size, members, total, paid } when this booking shares its visit (CalendarGrid); money then covers the whole visit
  const final = visit ? visit.total : Number(booking.finalAmount) || 0;
  const paid = visit ? visit.paid : Number(booking.amountPaid) || 0;
  const due = Math.max(final - paid, 0);
  const note = booking.specialRequests || booking.customerNotes;
  const phone = canViewCustomerDetails && !hideSensitive ? booking.customerPhone : null;
  const staff = booking.therapistName;
  const copyPhone = () => navigator.clipboard?.writeText(phone).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); });
  return (
    <div className="flex flex-col gap-2.5 text-[13px] font-medium text-[#0e0d0c]">
      {/* Name, status, date, previous due */}
      <div className="relative flex flex-col gap-px rounded-2lg bg-[#f7f7f7] px-2.5 py-2">
        <div className="flex items-center gap-1.5">
          <p className="min-w-0 truncate text-base font-medium">{hideSensitive ? 'Booking' : booking.customerName}</p>
          {(booking.isOnline || /^qc/i.test(booking.customerName || '')) /* TEMP preview: QC customers shown as online */ && <Tooltip label="Booked online" className="contents"><span aria-label="Booked online" className="inline-flex shrink-0 text-[rgba(45,90,39,0.85)]"><Glyph icon={{ key: 'online' }} uid={`bc-${booking.bookingId || booking.id}-online`} size={14} /></span></Tooltip>}
          <span className={`ml-auto shrink-0 rounded-md px-1.5 text-xs leading-5 ${STATUS_TONE[status] || STATUS_TONE.completed}`}>{booking.status}</span>
        </div>
        <div className="flex items-center justify-between gap-1.5">
          <span className="whitespace-nowrap text-sm text-[#7a7a7a]">{dayLabel(booking.date)}</span>
          {showMoney && booking.previousDue?.amount > 0 && <PreviousDue booking={booking} branchId={branchId} onCollectAll={() => onOpen('payment')} />}
        </div>
      </div>

      {/* Phone */}
      {phone && (
        <div className={tile}>
          <Icon name="Phone" size={16} className="shrink-0 text-[#7a7a7a]" />
          <span className="flex-1 truncate tabular-nums">{formatPhoneGrouped(phone)}</span>
          <SmallBtn icon={copied ? 'Check' : 'Copy'} label="Copy number" onClick={copyPhone} />
          <SmallBtn icon="Phone" label="Call" href={`tel:${phone.replace(/[^\d+]/g, '')}`} />
        </div>
      )}

      {/* Time */}
      <div className={tile}>
        <Icon name="Clock" size={16} className="shrink-0 text-[#0e0d0c]" />
        <span className="flex flex-1 items-center gap-2 whitespace-nowrap">
          {formatClockTime(booking.startTime, use24h)} <Icon name="ArrowRight" size={16} /> {formatClockTime(booking.endTime, use24h)}
        </span>
        <span className="rounded bg-[#ebebeb] p-1 text-xs leading-4 text-[#7a7a7a]">{durationLabel(booking.startTime, booking.endTime)}</span>
      </div>

      {/* Service and room; a visit of several services lists them all (time, service, staff, price) */}
      {visit ? (
        <div className="flex flex-col gap-1 rounded-2lg bg-[#f7f7f7] py-2 pl-2 pr-1.5" aria-label={`Visit, ${visit.size} services`}>
          <div className="flex items-center gap-2.5">
            <Icon name="Link" size={16} className="shrink-0 text-[#7a7a7a]" />
            <span className={`flex-1 ${k}`}>Visit · {visit.size} services</span>
            <SmallBtn icon="CornerDownLeft" label="Edit services" onClick={() => onOpen('details')} />
          </div>
          {visit.members.map((m) => (
            <div key={m.bookingId} className={`flex items-center gap-2 pl-[26px] text-xs ${m.bookingId === booking.bookingId ? 'font-semibold' : `font-normal ${k}`} ${/cancel|no.?show/i.test(m.status || '') ? 'line-through' : ''}`}>
              <span className="whitespace-nowrap tabular-nums">{formatClockTime(m.startTime, use24h)}</span>
              <span className="min-w-0 flex-1 truncate">{m.serviceName}{m.staffName && !hideSensitive ? ` · ${m.staffName}` : ''}</span>
              {showMoney && <span className="whitespace-nowrap tabular-nums">{num(m.finalAmount)}</span>}
            </div>
          ))}
        </div>
      ) : (
      <div className={tile}>
        <Icon name="Tag" size={16} className="shrink-0 text-[#7a7a7a]" />
        <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate">
          <span className={k}>{booking.serviceName}</span>{booking.roomName && <span>{booking.roomName}</span>}
        </span>
        <SmallBtn icon="CornerDownLeft" label="Edit service" onClick={() => onOpen('details')} />
      </div>
      )}

      {/* Money */}
      {showMoney && (
        <div className={tile}>
          <Icon name="CreditCard" size={16} className="shrink-0 text-[#7a7a7a]" />
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span>{visit && <span className={`font-normal ${k}`}>Visit total </span>}NPR {num(final)}</span>
            {paid > 0 && <span className="text-xs font-normal text-[#7a7a7a]">Paid {num(paid)}</span>}
          </span>
          {due === 0 && paid > 0 && (
            <Tooltip label="Paid in full">
              <span role="img" aria-label="Paid in full" tabIndex={0} className="flex size-6 shrink-0 items-center justify-center rounded bg-accent-50 text-accent-600 shadow-[0_0_0_1px_rgba(48,157,75,.2)]"><Icon name="CheckCircle" size={14} /></span>
            </Tooltip>
          )}
          {due > 0 && <span className="whitespace-nowrap rounded-2lg bg-[#fdf0dc] px-2 py-[3px] text-xs font-semibold text-[#a35a00] shadow-[inset_0_0_0_1px_rgba(163,90,0,.15)]">Due {num(due)}</span>}
          {due > 0 && <Button variant="primary" size="xs" onClick={() => onOpen('payment')}>Collect</Button>}
        </div>
      )}

      {/* Note */}
      <div className={tile}>
        <Icon name="FileText" size={16} className="shrink-0 text-[#7a7a7a]" />
        <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate"><span className={k}>Note</span>{note ? <span className="truncate">{note}</span> : <span className={k}>—</span>}</span>
        <SmallBtn icon="CornerDownLeft" label="Edit note" onClick={() => onOpen('note')} />
      </div>

      {/* Staff */}
      <div className="flex flex-col gap-0.5 rounded-2lg bg-[#f7f7f7] py-2 pl-2 pr-1.5">
        <div className="flex items-center gap-2.5">
          <StaffIcon size={16} />
          <span className={`flex-1 ${k}`}>Staff</span>
          <SmallBtn icon="ArrowLeftRight" label="Change staff" onClick={() => onOpen('assign')} />
        </div>
        <div className="flex items-center gap-2 py-1.5">
          {staff ? (
            <>
              <span className="flex size-5 items-center justify-center rounded-full bg-[#fde3ee] text-[10px] font-semibold text-[#c4146a]">{staffInitials(staff).slice(0, 1)}</span>
              <span>{staff}</span>
            </>
          ) : <span className={k}>Unassigned</span>}
        </div>
      </div>
    </div>
  );
};

