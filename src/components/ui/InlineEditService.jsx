import React, { useState } from 'react';
import Button from './Button';
import ServicePickRow from './ServicePickRow';
import StaffPickRow from './StaffPickRow';
import StaffPicker from './StaffPicker';
import { visitUpdate } from '../../services/visitApi';
import { useAvailabilityGuard } from '../../contexts/AvailabilityOverrideContext';
import { usePickerList } from '../../lib/pickerData';
import { pickedRowStatusMulti, staffDayRanges, clockToMin } from '../../utils/staffFit';
import { nepalNow } from '../../utils/customerDirectory';
import { friendlyError } from '../../utils/friendlyError';

// The ⋮ → Edit of ONE service, opened under that service's row in the booking panel: change its service and/or staff, Save.
// Only this row goes to visit_update (key omitted = unchanged), so the other services of the booking are not touched and the panel stays open.
const InlineEditService = ({ booking, row, therapists, dayBookings, offStaff, branchId, canViewPrices, onChangePrice = null, staffLabel = 'Team member', onSaved, onCancel }) => {
  const { guard } = useAvailabilityGuard();
  const svcStore = usePickerList('services', branchId, true);
  const [serviceId, setServiceId] = useState(row.serviceId || '');
  const [staffIds, setStaffIds] = useState(row.staffIds || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changed = serviceId !== (row.serviceId || '') || [...staffIds].sort().join(',') !== [...(row.staffIds || [])].sort().join(',');
  const people = staffIds.map((id) => (therapists || []).find((t) => t.id === id) || (row.staffPeople || []).find((t) => t.id === id)).filter(Boolean);
  const s0 = clockToMin(row.start); const e0 = clockToMin(row.end);
  const info = pickedRowStatusMulti(people, {
    slot: dayBookings && s0 != null ? { start: s0, end: e0 > s0 ? e0 : s0 + 60 } : null,
    rangesById: dayBookings && row.date ? staffDayRanges(dayBookings, { date: row.date, excludeBookingId: row.id }) : {},
    offById: offStaff || {}, date: row.date, today: nepalNow().today, busyOk: false,
  });

  const save = async () => {
    setBusy(true); setError('');
    const svc = { booking_id: row.id, remove: false };
    if (serviceId !== (row.serviceId || '')) svc.service_id = serviceId;
    svc.therapist_ids = staffIds;
    const res = await guard(async (overrideReason) => {
      const x = await visitUpdate({ visitKey: booking.visitId || booking.bookingId, changes: { services: [svc] }, overrideReason });
      const rs = x.error?.rows || [];
      if (x.error && rs.some((r) => r.verdict === 'warn') && !rs.some((r) => r.verdict === 'block')) x.error.overridable = true;
      return x;
    });
    setBusy(false);
    if (res?.error) { const bad = (res.error.rows || []).find((r) => r.reason); setError(friendlyError(bad?.reason && res.error.code ? { message: `${res.error.code}: ${bad.reason}` } : res.error, 'Nothing was saved. Try again.')); return; }
    await onSaved?.();
  };

  return (
    <div className="space-y-3 px-3 pb-3" data-edit-service={row.id}>
      <ServicePickRow inline services={svcStore.data} loading={!svcStore.ready} value={serviceId} onChange={setServiceId} branchId={branchId} canViewPrices={canViewPrices} title="Service" required />
      <StaffPickRow
        inline
        people={people}
        max={1}
        statusLine={info.statusLine}
        pill={info.pill}
        problem={info.problem}
        assignedIds={row.staffIds}
        assignedNames={row.staff}
        emptyLabel={`Pick ${staffLabel.toLowerCase()}`}
        title={`${staffLabel} for ${row.name}`}
        renderPicker={(close) => (
          <StaffPicker
            boxed
            people={therapists}
            selectedIds={staffIds}
            onChange={(ids) => { setStaffIds(ids); close(); }}
            max={1}
            header={{ title: `${staffLabel} for ${row.name}` }}
            slot={row.date && row.start ? { date: row.date, start: row.start, end: row.end } : null}
            serviceId={serviceId}
            bookings={dayBookings}
            excludeBookingId={row.id}
            offById={offStaff}
            assignedIds={row.staffIds}
          />
        )}
      />
      {onChangePrice && <Button variant="secondary" size="sm" iconName="Banknote" onClick={onChangePrice} disabled={busy} data-edit-price>Change price</Button>}
      {error && <p role="alert" className="text-caption-1-medium text-error">{error}</p>}
      <div className="flex items-center justify-end gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="primary" onClick={save} loading={busy} disabled={busy || !changed || !serviceId}>Save</Button>
      </div>
    </div>
  );
};

export default InlineEditService;
