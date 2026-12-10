import React, { useEffect, useState } from 'react';
import InboxBookingPanel from '../inbox/InboxBookingPanel';
import CreateBookingHost from '../branch-manager-dashboard/components/calendar/CreateBookingHost';
import PaymentModal from '../../components/ui/PaymentModal';
import { submitCheckout } from '../../services/checkoutSubmit';
import { recordPayment } from '../../services/api';
import { recordTips } from '../../services/recordTips';

export { CreateBookingHost };

// Hosts for the panels the Calendar already owns, so the dashboard can open them in place (it stays put behind the panel).

/** The V17 centred checkout for one booking. `booking` is a bookings row (id, booking_number, final_amount, amount_paid, service_name_snapshot). */
export const CollectHost = ({ booking, branchId, onClose, onPaid }) => {
  const [submitting, setSubmitting] = useState(false);
  if (!booking) return null;

  // ZNLY-233: every checkout goes through the one shared submit, so products on the bill are saved (never dropped); no products => the treatment-only path below.
  const confirm = (payload) => submitCheckout({ bookingId: booking.id, payload, treatment: recordTreatmentOnly, onSaved: () => onPaid?.() });
  const recordTreatmentOnly = async ({ tenders, dueHolderName, notes, tipSplits }) => {
    setSubmitting(true);
    const result = await recordPayment({ bookingId: booking.id, tenders, dueHolderName, notes });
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
        finalAmount: Number(booking.final_amount) || 0, amountPaid: Number(booking.amount_paid) || 0, service: booking.service_name_snapshot, dueHolderName: '',
      }}
      additionalBookings={[]}
      onConfirm={confirm}
          savesProducts
      onClose={(res) => { if (!submitting) onClose(res); }}
      isSubmitting={submitting}
    />
  );
};

/** Renders whichever dashboard panel is open: { type: 'booking', id } | { type: 'create', slot } | { type: 'collect', booking }. */
export const DashPanels = ({ panel, branchId, onClose, onChanged }) => {
  if (!panel) return null;
  if (panel.type === 'booking') return <InboxBookingPanel bookingId={panel.id} onClose={onClose} onChanged={onChanged} />;
  if (panel.type === 'create') return <CreateBookingHost slot={panel.slot} branchId={branchId} onClose={onClose} onCreated={() => { onClose(); onChanged?.(); }} />;
  if (panel.type === 'collect') return <CollectHost booking={panel.booking} branchId={branchId} onClose={onClose} onPaid={onChanged} />;
  return null;
};
