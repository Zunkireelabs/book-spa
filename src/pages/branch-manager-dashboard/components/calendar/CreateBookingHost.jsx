import React, { useEffect, useState } from 'react';
import NewBookingPanel from './NewBookingPanel';
import { NewBookingCheckout } from './BookPrivatePanel';
import { submitQuickCreate } from './quickCreateSubmit';
import { useAvailabilityGuard } from '../../../../contexts/AvailabilityOverrideContext';
import { fetchAttendance, fetchClassSessions, getCalendarBookings, updateBookingStatus } from '../../../../services/api';
import { usePickerList } from '../../../../lib/pickerData';
import { useIndustry } from '../../../../hooks/useIndustry';
import { withClassBusy } from '../../../../utils/classBusy';

/** The Calendar's New-booking panel on a given day, prefilled from `slot` ({ day, hour, minute, colType, colId }). */
export const CreateBookingHost = ({ slot, branchId, onClose, onBack, onCreated }) => {
  const { guard } = useAvailabilityGuard();
  const { isFitness } = useIndustry();
  const [data, setData] = useState(null);
  const svcStore = usePickerList('services', branchId, !!slot); // ZNLY-474: shared picker store, no fetch of its own
  const [absent, setAbsent] = useState({});
  const [collecting, setCollecting] = useState(null); // booked with "Take payment now": { booking, done }
  const day = slot?.day;

  useEffect(() => {
    if (!slot || !branchId) return undefined;
    let alive = true;
    (async () => {
      const [cal, att, classes] = await Promise.all([getCalendarBookings(branchId, day, day), fetchAttendance({ branchId, date: day }), isFitness ? fetchClassSessions(branchId, day, day) : null]);
      if (!alive) return;
      setData(cal.data ? { ...cal.data, bookings: withClassBusy(cal.data.bookings, classes?.data) } : { therapists: [], rooms: [], bookings: [] });
      setAbsent(Object.fromEntries((att.data || []).filter((a) => a.status === 'Absent').map((a) => [a.therapistId, true])));
    })();
    return () => { alive = false; };
  }, [slot, branchId, day, isFitness]);

  if (!slot) return null;
  if (collecting) return <NewBookingCheckout booking={collecting.booking} branchId={branchId} onClose={collecting.done} />;
  const therapists = data?.therapists || [];
  return (
    <NewBookingPanel
      slotInfo={slot}
      services={svcStore.data}
      servicesLoading={!svcStore.ready}
      therapists={therapists.filter((t) => t.is_service_staff !== false && !absent[t.id])}
      allTherapists={therapists}
      rooms={data?.rooms || []}
      bookings={data?.bookings || []}
      branchId={branchId}
      branchHours={data?.branchHours}
      onClose={onClose}
      onBack={onBack}
      onSubmit={async (formData) => {
        const r = await submitQuickCreate({ formData, branchId, guard, joinVisitOfBookingId: slot?.joinVisitOfBookingId || null });
        if (r.error) return { message: r.error, code: r.code, raw: r.raw, partial: r.partial, row: r.row };
        // A walk-in is already at the desk, so it starts Confirmed (never "late"); a failed confirm leaves a normal Pending booking.
        if (slot?.walkIn && r.bookingId) await updateBookingStatus({ bookingId: r.bookingId, newStatus: 'Confirmed' });
        const done = () => onCreated?.(r.toast, { bookingId: r.bookingId, bookingNumber: r.bookingNumber, bookingDate: formData.bookingDate });
        if (formData.collect && r.bookingId) setCollecting({ booking: { ...formData.collect, bookingId: r.bookingId, bookingNumber: r.bookingNumber }, done }); else done();
        return null;
      }}
    />
  );
};

export default CreateBookingHost;
