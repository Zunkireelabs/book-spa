import React, { useMemo, useState } from 'react';
import Button from './Button';
import StaffPickRow from './StaffPickRow';
import StaffPicker from './StaffPicker';
import InlineServicePicker from '../../pages/branch-manager-dashboard/components/calendar/InlineServicePicker';
import { submitQuickCreate } from '../../pages/branch-manager-dashboard/components/calendar/quickCreateSubmit';
import { useAvailabilityGuard } from '../../contexts/AvailabilityOverrideContext';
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
// (right after the last service) and Add. It saves with the same submitQuickCreate (join this booking's visit) the New booking form uses.
const InlineAddService = ({ booking, rows, therapists, dayBookings, offStaff, branchId, canViewPrices, staffLabel = 'Team member', use24h, onAdded, onCancel }) => {
  const { guard } = useAvailabilityGuard();
  const svcStore = usePickerList('services', branchId, true);
  const services = svcStore.data;
  const { tiers } = useServicePickerData(branchId);
  const [svc, setSvc] = useState(null);
  const [staffIds, setStaffIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const live = (rows || []).filter((r) => !r.dead);
  const startMin = useMemo(() => Math.max(0, ...live.map((r) => clockToMin(r.end) || 0)) || clockToMin(booking.endTime) || 0, [live, booking.endTime]);
  const endMin = svc ? startMin + (Number(svc.duration_minutes) || 0) : startMin;
  const people = staffIds.map((id) => (therapists || []).find((t) => t.id === id)).filter(Boolean);
  const info = svc ? pickedRowStatusMulti(people, {
    slot: dayBookings ? { start: startMin, end: endMin > startMin ? endMin : startMin + 60 } : null,
    rangesById: dayBookings ? staffDayRanges(dayBookings, { date: booking.date }) : {},
    offById: offStaff || {}, date: booking.date, today: nepalNow().today, busyOk: false,
  }) : null;

  const add = async () => {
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
      },
    });
    setBusy(false);
    if (r.error) { setError(friendlyError({ message: r.error, code: r.code }, r.error)); return; }
    await onAdded?.();
  };

  if (!svc) {
    return (
      <div className="mt-3" data-inline-add-service>
        <InlineServicePicker services={services} branchId={branchId} canViewPrices={canViewPrices} loading={!svcStore.ready} onPick={(id) => setSvc((services || []).find((s) => s.id === id) || null)} onCancel={onCancel} />
      </div>
    );
  }
  const price = canViewPrices && displayPrice(svc, tiers?.[svc.id]);
  return (
    <div className="mt-3 space-y-3 rounded-xl border border-border p-3" data-inline-add-service>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-body-medium font-medium text-text-primary">{svc.name}</p>
          <p className="text-caption-1-medium text-text-secondary">{[formatClockRange(hhmm(startMin), hhmm(endMin), use24h), svc.duration_minutes ? `${svc.duration_minutes} min` : ''].filter(Boolean).join(' · ')}</p>
        </div>
        {price && <span className="shrink-0 text-body-medium font-medium text-text-primary">{price.from ? 'from ' : ''}{formatNPR(price.amount)}</span>}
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
      {error && <p role="alert" className="text-caption-1-medium text-error">{error}</p>}
      <div className="flex items-center justify-end gap-2">
        <Button variant="secondary" onClick={() => { setSvc(null); setError(''); }} disabled={busy}>Change service</Button>
        <Button variant="primary" onClick={add} loading={busy} disabled={busy}>Add service</Button>
      </div>
    </div>
  );
};

export default InlineAddService;
