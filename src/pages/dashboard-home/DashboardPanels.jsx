import React, { useEffect, useState } from 'react';
import InboxBookingPanel from '../inbox/InboxBookingPanel';
import CreateBookingHost from '../branch-manager-dashboard/components/calendar/CreateBookingHost';
import PaymentModal from '../../components/ui/PaymentModal';
import { submitCheckout } from '../../services/checkoutSubmit';
import { recordPayment, fetchPayMoney } from '../../services/api';
import { recordTips } from '../../services/recordTips';

export { CreateBookingHost };

// Hosts for the panels the Calendar already owns, so the dashboard can open them in place (it stays put behind the panel).

/** The V17 centred checkout for one booking. `booking` is a bookings row (id, booking_number, final_amount, amount_paid, service_name_snapshot). */
export const CollectHost = ({ booking, branchId, onClose, onPaid }) => {
  const [submitting, setSubmitting] = useState(false);
  const [liveRaw, setLive] = useState(null); // ZNLY-691: the new amounts after a refused payment (price changed)
  if (!booking) return null;
  const live = liveRaw?.id === booking.id ? liveRaw : null;
  const refreshPaying = async () => { const f = (await fetchPayMoney([booking.id], { strict: true }))[booking.id]; if (f) setLive({ ...f, id: booking.id }); };

  // ZNLY-233: every checkout goes through the one shared submit, so products on the bill are saved (never dropped); no products => the treatment-only path below.
  const confirm = (payload) => submitCheckout({ bookingId: booking.id, payload, treatment: recordTreatmentOnly, onSaved: () => onPaid?.() });
  const recordTreatmentOnly = async ({ tenders, dueHolderName, notes, tipSplits, expectedFinals = {} }) => {
    setSubmitting(true);
    const result = await recordPayment({ bookingId: booking.id, tenders, dueHolderName, notes, expectedFinal: expectedFinals[booking.id] });
    if (result.error) { setSubmitting(false); return { error: result.error }; }
    const tipNote = await recordTips({ bookingId: booking.id, tipSplits });
    setSubmitting(false);
    onPaid?.();
    return { error: null, tipNote };
  };

  return (
    <PaymentModal
          lineEdit={{ onSaved: () => onPaid?.() }}
      booking={{
        bookingId: booking.id, booking_number: booking.booking_number, branchId: booking.branch_id || branchId,
        finalAmount: live ? live.finalAmount : Number(booking.final_amount) || 0, amountPaid: live ? live.amountPaid : Number(booking.amount_paid) || 0, service: booking.service_name_snapshot, dueHolderName: '',
      }}
      additionalBookings={[]}
      onStale={refreshPaying}
      onConfirm={confirm}
          savesProducts
      onClose={(res) => { if (!submitting) onClose(res); }}
      isSubmitting={submitting}
    />
  );
};

/** Renders whichever dashboard panel is open: { type: 'booking', id } | { type: 'create', slot } | { type: 'collect', booking }. */
export const DashPanels = ({ panel, branchId, onClose, onChanged, onNotice, onOpenBooking }) => {
  if (!panel) return null;
  if (panel.type === 'booking') return <InboxBookingPanel bookingId={panel.id} onClose={onClose} onChanged={onChanged} />;
  if (panel.type === 'create') return <CreateBookingHost slot={panel.slot} branchId={branchId} onClose={onClose} onCreated={(t, info) => { if (info?.bookingId) onOpenBooking(info.bookingId); else onClose(); onChanged?.(); if (t?.type === 'error') onNotice?.(t.msg, 'error'); }} />; // a booking made but not confirmed says why (never swallowed)
  if (panel.type === 'collect') return <CollectHost booking={panel.booking} branchId={branchId} onClose={onClose} onPaid={onChanged} />;
  return null;
};
