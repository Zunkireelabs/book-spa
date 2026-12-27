import React, { useEffect, useMemo, useState } from 'react';
import Button from './Button';
import Tooltip from './Tooltip';
import SideMenu from './SideMenu';
import { DropdownItem } from '../base/dropdown/dropdown';
import Icon from '../AppIcon';
import { StaffIcon } from '../GenderAvatars';
import StaffPickRow from './StaffPickRow';
import StaffPicker from './StaffPicker';
import InlineServicePicker from '../../pages/branch-manager-dashboard/components/calendar/InlineServicePicker';
import { submitQuickCreate } from '../../pages/branch-manager-dashboard/components/calendar/quickCreateSubmit';
import { useAvailabilityGuard } from '../../contexts/AvailabilityOverrideContext';
import { useOrg } from '../../contexts/OrgContext';
import { formatClockRange } from '../../utils/clockTime';
import { pickedRowStatusMulti, staffDayRanges, clockToMin } from '../../utils/staffFit';
import { nepalNow } from '../../utils/customerDirectory';
import { displayPrice } from '../../utils/serviceCatalog';
import { formatNPR } from '../../services/bookingTransformers';
import { friendlyError } from '../../utils/friendlyError';
import useServicePickerData from '../../hooks/useServicePickerData';
import { usePickerList } from '../../lib/pickerData';

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

// "Add service" inside the booking panel: the list opens under the services, one tap picks, then this service's staff and start
// (right after the last service) and Add. Add only folds it into a "Not saved" card, like a service of the New booking form; its tick saves it. It saves with the same submitQuickCreate (join this booking's visit) the New booking form uses.
const InlineAddService = ({ booking, rows, therapists, dayBookings, offStaff, branchId, canViewPrices, staffLabel = 'Team member', use24h, onAdded, onCancel, onDraftChange }) => {
  const { guard } = useAvailabilityGuard();
  const { useConfirmationStep } = useOrg();
  const svcStore = usePickerList('services', branchId, true);
  const services = svcStore.data;
  const { tiers } = useServicePickerData(branchId);
  const [svc, setSvc] = useState(null);
  const [pickedStaff, setStaffIds] = useState(null); // null = not touched yet: the last service's staff
  const [added, setAdded] = useState(false); // folded into the "Not saved" card; nothing is written until its tick
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const live = (rows || []).filter((r) => !r.dead);
  const startMin = useMemo(() => Math.max(0, ...live.map((r) => clockToMin(r.end) || 0)) || clockToMin(booking.endTime) || 0, [live, booking.endTime]);
  const lastStaffId = [...live].sort((a, b) => (clockToMin(b.end) || 0) - (clockToMin(a.end) || 0))[0]?.staffIds?.[0];
  const staffIds = useMemo(() => pickedStaff ?? ((therapists || []).some((t) => t.id === lastStaffId) ? [lastStaffId] : []), [pickedStaff, lastStaffId, therapists]);
  const endMin = svc ? startMin + (Number(svc.duration_minutes) || 0) : startMin;
  const people = staffIds.map((id) => (therapists || []).find((t) => t.id === id)).filter(Boolean);
  const info = svc ? pickedRowStatusMulti(people, {
    slot: dayBookings ? { start: startMin, end: endMin > startMin ? endMin : startMin + 60 } : null,
    rangesById: dayBookings ? staffDayRanges(dayBookings, { date: booking.date }) : {},
    offById: offStaff || {}, date: booking.date, today: nepalNow().today, busyOk: false,
  }) : null;

  // The calendar's dashed ghost card for the service being added, on the picked staff's column (Unassigned when there is none).
  useEffect(() => {
    onDraftChange?.(svc ? {
      date: booking.date, startTime: hhmm(startMin), durationMinutes: Number(svc.duration_minutes) || 0,
      therapistId: staffIds[0] || null, roomId: null, name: booking.customerName || 'Walk-in', serviceName: svc.name,
    } : null);
  }, [svc, staffIds, startMin, booking.date, booking.customerName, onDraftChange]);
  useEffect(() => () => onDraftChange?.(null), [onDraftChange]);

  const save = async () => {
    setBusy(true); setError('');
    const walkIn = !booking.customerId && booking.isWalkIn;
    const r = await submitQuickCreate({
      branchId, guard, joinVisitOfBookingId: booking.bookingId,
      formData: {
        serviceId: svc.id, bookingDate: booking.date, bookingTime: hhmm(startMin),
        therapistIds: staffIds.length ? staffIds : null,
        customerName: booking.customerName, customerPhone: booking.customerPhone || null, customerEmail: booking.customerEmail || null,
        knownCustomerId: booking.customerId || undefined, isWalkIn: walkIn || undefined, walkInLabel: walkIn ? (booking.walkInLabel || undefined) : undefined,
        specialRequests: null, serviceNumberOffset: live.length,
        confirmAfterCreate: useConfirmationStep === false, // same rule as New booking
      },
    });
    setBusy(false);
    if (r.error) { setError(friendlyError({ message: r.error, code: r.code }, r.error)); return; }
    await onAdded?.(r.toast); // a refused confirm is said by the panel
  };

  if (!svc) {
    return (
      <div className="mt-3" data-inline-add-service>
        <InlineServicePicker services={services} branchId={branchId} canViewPrices={canViewPrices} loading={!svcStore.ready} onPick={(id) => setSvc((services || []).find((s) => s.id === id) || null)} onCancel={onCancel} />
      </div>
    );
  }
  const price = canViewPrices && displayPrice(svc, tiers?.[svc.id]);
  const priceText = price ? `${price.from ? 'from ' : ''}${formatNPR(price.amount)}` : '';
  const timeText = formatClockRange(hhmm(startMin), hhmm(endMin), use24h);
  if (added) {
    const edit = () => { setAdded(false); setError(''); };
    return (
      <div className="mt-3 space-y-1 rounded-xl border border-border px-3 py-2.5" data-inline-add-service data-unsaved-service>
        <div className="flex items-center gap-2">
          <button type="button" onClick={edit} disabled={busy} aria-label={`Edit ${svc.name}`} className="min-w-0 flex-1 text-left">
            <span className="block truncate text-body-medium font-medium text-text-primary">{svc.name}</span>
            <span className="flex flex-wrap items-center gap-x-3 text-caption-1-medium text-text-secondary">
              <span className="whitespace-nowrap tabular-nums">{timeText}</span>
              <span className="flex min-w-0 items-center gap-1 font-semibold"><StaffIcon size={14} className="shrink-0" /><span className="truncate">{people[0]?.name || 'Unassigned'}</span></span>
            </span>
          </button>
          <span className="shrink-0 text-caption-1-medium text-warning">Not saved</span>
          <Tooltip label="Save this service" className="contents"><span className="relative inline-flex">
            <Button variant="ghost" size="sm" iconOnly iconName="CheckCircle" className="text-primary" aria-label="Save service" onClick={save} loading={busy} disabled={busy} />
            {!busy && <span aria-hidden="true" className="pointer-events-none absolute end-1 top-1 size-2.5 rounded-full bg-warning ring-2 ring-white" />}
          </span></Tooltip>
          {priceText && <span className="shrink-0 text-body-medium text-text-primary tabular-nums">{priceText}</span>}
          {!busy && <SideMenu label={`Actions for ${svc.name}`}>{(close) => (<>
            <DropdownItem onSelect={() => { close(); edit(); }}><Icon name="Pencil" size={18} className="text-text-tertiary" />Edit</DropdownItem>
            <DropdownItem onSelect={() => { close(); onCancel?.(); }} className="text-error"><Icon name="Trash2" size={18} />Remove service</DropdownItem>
          </>)}</SideMenu>}
        </div>
        {error && <p role="alert" className="text-caption-1-medium text-error">{error}</p>}
      </div>
    );
  }
  return (
    <div className="mt-3 space-y-3 rounded-xl border border-border p-3" data-inline-add-service>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-body-medium font-medium text-text-primary">{svc.name}</p>
          <p className="text-caption-1-medium text-text-secondary">{[timeText, svc.duration_minutes ? `${svc.duration_minutes} min` : ''].filter(Boolean).join(' · ')}</p>
        </div>
        {priceText && <span className="shrink-0 text-body-medium font-medium text-text-primary">{priceText}</span>}
      </div>
      <StaffPickRow
        inline
        people={people}
        max={1}
        statusLine={info?.statusLine || ''}
        pill={info?.pill || null}
        problem={info?.problem || ''}
        emptyLabel={`Pick ${staffLabel.toLowerCase()}`}
        title={`${staffLabel} for ${svc.name}`}
        renderPicker={(close) => (
          <StaffPicker
            boxed
            people={therapists}
            selectedIds={staffIds}
            onChange={(ids) => { setStaffIds(ids); close(); }}
            max={1}
            header={{ title: `${staffLabel} for ${svc.name}` }}
            onNone={() => { setStaffIds([]); close(); }}
            slot={{ date: booking.date, start: hhmm(startMin), end: hhmm(endMin) }}
            serviceId={svc.id}
            bookings={dayBookings}
            offById={offStaff}
          />
        )}
      />
      <div className="flex items-center justify-end gap-2">
        <Button variant="secondary" onClick={() => setSvc(null)}>Change service</Button>
        <Button variant="primary" onClick={() => setAdded(true)}>Add service</Button>
      </div>
    </div>
  );
};

export default InlineAddService;
