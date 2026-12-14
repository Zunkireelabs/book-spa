import React, { useState } from 'react';
import Button from './Button';
import ServicePickRow from './ServicePickRow';
import StaffPickRow from './StaffPickRow';
import StaffPicker from './StaffPicker';
import { visitUpdate } from '../../services/visitApi';
import { setBookingPrice } from '../../services/api';
import NumberField from './NumberField';
import { useAvailabilityGuard } from '../../contexts/AvailabilityOverrideContext';
import { usePickerList } from '../../lib/pickerData';
import { pickedRowStatusMulti, staffDayRanges, clockToMin } from '../../utils/staffFit';
import { nepalNow } from '../../utils/customerDirectory';
import { friendlyError } from '../../utils/friendlyError';

// The ⋮ → Edit of ONE service, opened under that service's row in the booking panel: change its service and/or staff, Save.
// Only this row goes to visit_update (key omitted = unchanged), so the other services of the booking are not touched and the panel stays open.
const InlineEditService = ({ booking, row, therapists, dayBookings, offStaff, branchId, canViewPrices, staffLabel = 'Team member', onSaved, onCancel }) => {
  const { guard } = useAvailabilityGuard();
  const svcStore = usePickerList('services', branchId, true);
  const [serviceId, setServiceId] = useState(row.serviceId || '');
  const [staffIds, setStaffIds] = useState(row.staffIds || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [price, setPrice] = useState(String(row.base ?? ''));
  const canEditPrice = !!canViewPrices && row.paymentStatus !== 'paid' && !row.dead && row.base != null;
  const priceChanged = canEditPrice && price !== '' && Number(price) !== Number(row.base);
  const detailsChanged = serviceId !== (row.serviceId || '') || [...staffIds].sort().join(',') !== [...(row.staffIds || [])].sort().join(',');
  const changed = detailsChanged || priceChanged;
  const people = staffIds.map((id) => (therapists || []).find((t) => t.id === id) || (row.staffPeople || []).find((t) => t.id === id)).filter(Boolean);
  const s0 = clockToMin(row.start); const e0 = clockToMin(row.end);
  const info = pickedRowStatusMulti(people, {
    slot: dayBookings && s0 != null ? { start: s0, end: e0 > s0 ? e0 : s0 + 60 } : null,
    rangesById: dayBookings && row.date ? staffDayRanges(dayBookings, { date: row.date, excludeBookingId: row.id }) : {},
    offById: offStaff || {}, date: row.date, today: nepalNow().today, busyOk: false,
  });

  const save = async () => {
    setBusy(true); setError('');
    if (!detailsChanged) {   // price only: no visit update needed
      const p = await setBookingPrice({ bookingId: row.id, price });
      setBusy(false);
      if (p.error) { setError(p.error.message); return; }
      await onSaved?.();
      return;
    }
    const svc = { booking_id: row.id, remove: false };
    if (serviceId !== (row.serviceId || '')) svc.service_id = serviceId;
    svc.therapist_ids = staffIds;
    const res = await guard(async (overrideReason) => {
      const x = await visitUpdate({ visitKey: booking.visitId || booking.bookingId, changes: { services: [svc] }, overrideReason });
      const rs = x.error?.rows || [];
      if (x.error && rs.some((r) => r.verdict === 'warn') && !rs.some((r) => r.verdict === 'block')) x.error.overridable = true;
      return x;
    });
    if (!res?.error && priceChanged) {   // service / staff saved: now the typed price
      const p = await setBookingPrice({ bookingId: row.id, price });
      if (p.error) { setBusy(false); setError(`Saved, but the price was not changed: ${p.error.message}`); await onSaved?.(); return; }
    }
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
      {canEditPrice && (
        <div className="flex items-center gap-2" data-edit-price>
          <span className="text-body-medium font-body-medium text-text-primary">Price (NPR)</span>
          <span className="w-28"><NumberField hideSteppers min="0" value={price} onChange={(e) => setPrice(e.target.value)} aria-label={`Price of ${row.name} in NPR`} /></span>
          {priceChanged && <Button variant="ghost" size="sm" onClick={() => setPrice(String(row.base))}>Reset</Button>}
        </div>
      )}
      {error && <p role="alert" className="text-caption-1-medium text-error">{error}</p>}
      <div className="flex items-center justify-end gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="primary" onClick={save} loading={busy} disabled={busy || !changed || !serviceId}>Save</Button>
      </div>
    </div>
  );
};

export default InlineEditService;
