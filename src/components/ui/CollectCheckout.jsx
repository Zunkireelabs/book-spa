import React, { useState } from 'react';
import PaymentModal from './PaymentModal';
import { submitCheckout } from '../../services/checkoutSubmit';
import { recordPayment, recordBundledAllocationsDetailed, assertPricesCurrent, fetchPayMoney, withFreshMoney } from '../../services/api';
import { notRecordedNotice } from '../../utils/checkoutReceipt';
import { recordTips } from '../../services/recordTips';

const NONE = [];

// The checkout for one booking and other bookings of the same customer: the ONE submit path of the Collect panel and the fitness class screens.
// `offered`: the other bookings are only offered (not ticked); otherwise they are all being paid.
const CollectCheckout = ({ primary, others = [], offered = false, customerName, branchId, dueHolderSuggestions, lineEdit = null, showBill = true, onNotice, onChanged, onClose }) => {
  const [paying, setPaying] = useState({ primary, others });
  const [paySubmitting, setPaySubmitting] = useState(false);

  // ZNLY-233: every checkout goes through the one shared submit, so products on the bill are saved (never dropped); no products => the treatment-only path below.
  const handleRecordPayment = (payload) => submitCheckout({ bookingId: paying.primary.bookingId, payload, treatment: recordTreatmentOnly, onSaved: () => { onNotice?.(`Payment recorded for ${customerName}.`); onChanged?.(); } });
  // ZNLY-691: a refused payment (price changed): show the new amounts in this checkout and in the owed list.
  const refreshPaying = async () => {
    const fresh = await fetchPayMoney([paying.primary.bookingId, ...paying.others.map((o) => o.bookingId)], { strict: true });
    setPaying((p) => ({ primary: withFreshMoney(p.primary, fresh), others: p.others.map((o) => withFreshMoney(o, fresh)) }));
    onChanged?.();
  };
  const recordTreatmentOnly = async ({ tenders, additionalAllocations, dueHolderName, notes, tipSplits, expectedFinals = {} }) => {
    const stale = await assertPricesCurrent(expectedFinals);
    if (stale) return stale;
    setPaySubmitting(true);
    const result = await recordPayment({ bookingId: paying.primary.bookingId, tenders, dueHolderName, notes, expectedFinal: expectedFinals[paying.primary.bookingId] });
    if (result.error) { setPaySubmitting(false); return { error: result.error }; }
    const tipNote = await recordTips({ bookingId: paying.primary.bookingId, tipSplits });
    // Every bundled booking is its own payment: check each one and name any that was NOT recorded (never swallow a failure).
    const notRecorded = await recordBundledAllocationsDetailed({ allocations: additionalAllocations, notes, bookings: paying.others, expectedFinals });
    const primaryNumber = paying.primary.bookingNumber;
    setPaySubmitting(false);
    // Checkout stays open on its success state; onClose (Done) returns to the caller's main view.
    const tail = notRecordedNotice(notRecorded); // ZNLY-691: unconfirmed ones may already be stored: never worded as "NOT recorded"
    onNotice?.(tail ? `Payment recorded for ${primaryNumber}${tail}` : `Payment recorded for ${customerName}.`);
    onChanged?.();
    return { error: null, tipNote, notRecorded };
  };

  return (
    <PaymentModal
      lineEdit={lineEdit}
      showBill={showBill}
      booking={{
        bookingId: paying.primary.bookingId, booking_number: paying.primary.bookingNumber, branchId: paying.primary.branchId || branchId,
        finalAmount: paying.primary.finalAmount, amountPaid: paying.primary.amountPaid, service: paying.primary.serviceName, dueHolderName: '',
      }}
      additionalBookings={offered ? NONE : paying.others}
      addOnCandidates={offered ? paying.others : null}
      dueHolderSuggestions={dueHolderSuggestions}
      onStale={refreshPaying}
      onConfirm={handleRecordPayment}
      savesProducts
      onClose={(res) => { if (!paySubmitting) onClose(res); }}
      isSubmitting={paySubmitting}
    />
  );
};

export default CollectCheckout;
