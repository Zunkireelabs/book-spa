import { friendlyError } from '../../../utils/friendlyError';
import React, { useState, useEffect, useRef } from 'react';
import Icon from '../../../components/AppIcon';
import Button from '../../../components/ui/Button';
import PhoneField from '../../../components/ui/PhoneField';
import PaymentModal from '../../../components/ui/PaymentModal';
import { submitCheckout } from '../../../services/checkoutSubmit';
import { getCustomerOutstandingBalance, recordPayment, fetchDueHolderNames, recordBundledAllocationsDetailed, assertPricesCurrent, fetchPayMoney, withFreshMoney } from '../../../services/api';
import { useBranch } from '../../../contexts/BranchContext';
import { oneOwner } from '../../../utils/earlierBalance';
import { recordTips } from '../../../services/recordTips';

function formatNPR(amount) {
  return `NPR ${Number(amount || 0).toLocaleString('en-IN')}`;
}

// Lets staff collect a customer's outstanding balance directly by name + phone —
// no booking required. Reuses the same lookup (getCustomerOutstandingBalance) and
// bundled-payment mechanism (PaymentModal + recordPayment) as the Outstanding
// Report's Pay button, just entered from the customer's identity instead of a
// specific report row.
const CollectPaymentPanel = ({ onSuccess }) => {
  const { branchId } = useBranch();
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerCountryCode, setCustomerCountryCode] = useState('+977');
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [result, setResult] = useState(null);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [error, setError] = useState(null);
  const [dueHolderSuggestions, setDueHolderSuggestions] = useState([]);

  const [payingBookings, setPayingBookings] = useState(null); // [primary, ...additional]
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  const pendingFailureRef = useRef(null); // shown once Checkout is dismissed (the lookup reset would otherwise wipe it)

  useEffect(() => {
    fetchDueHolderNames(branchId).then(({ data }) => {
      if (Array.isArray(data)) setDueHolderSuggestions(data);
    });
  }, [branchId]);

  const handleFind = async (e) => {
    e.preventDefault();
    const digits = customerPhone.replace(/\D/g, '');
    if (digits.length < 7) {
      setError("Enter the customer's phone number.");
      return;
    }
    setError(null);
    setSearching(true);
    setSearched(true);
    const { data, error: err } = await getCustomerOutstandingBalance({
      customerPhone: `${customerCountryCode}${digits}`,
      branchId,
      anyOwner: true, // a phone typed on purpose: find every due on it, whoever owns it
    });
    setSearching(false);
    if (err) {
      setError(friendlyError(err, 'Failed to look up customer.'));
      setResult(null);
      return;
    }
    setResult(data);
    // Pre-tick only when one person owns them all; otherwise staff pick (never bundle someone else's debt quietly).
    setSelectedIds(oneOwner(data?.bookings) ? new Set((data?.bookings || []).map((b) => b.bookingId)) : new Set());
  };

  const resetLookup = () => {
    setCustomerName('');
    setCustomerPhone('');
    setCustomerCountryCode('+977');
    setSearching(false);
    setSearched(false);
    setResult(null);
    setSelectedIds(new Set());
    setError(null);
  };

  const toggleSelected = (bookingId) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(bookingId)) next.delete(bookingId);
      else next.add(bookingId);
      return next;
    });
  };

  const openPay = () => {
    const selected = (result?.bookings || []).filter((b) => selectedIds.has(b.bookingId));
    if (selected.length === 0) return;
    setPayingBookings(selected);
  };

  // ZNLY-233: every checkout goes through the one shared submit, so products on the bill are saved (never dropped); no products => the treatment-only path below.
  const handleRecordPayment = (payload) => submitCheckout({ bookingId: payingBookings?.[0]?.bookingId, payload, treatment: recordTreatmentOnly, onSaved: () => onSuccess?.('Payment recorded successfully.') });
  // ZNLY-691: a refused payment (price changed): show the new amounts in this checkout.
  const refreshPaying = async () => {
    const fresh = await fetchPayMoney((payingBookings || []).map((b) => b.bookingId), { strict: true });
    setPayingBookings((list) => (list ? list.map((b) => withFreshMoney(b, fresh)) : list));
  };
  const recordTreatmentOnly = async ({ tenders, additionalAllocations, dueHolderName, notes, tipSplits, expectedFinals = {} }) => {
    if (!payingBookings || payingBookings.length === 0) {
      return { error: { message: 'No booking selected.' } };
    }
    const stale = await assertPricesCurrent(expectedFinals);
    if (stale) return stale;
    setPaymentSubmitting(true);
    const [primary] = payingBookings;
    const result = await recordPayment({ bookingId: primary.bookingId, tenders, dueHolderName, notes, expectedFinal: expectedFinals[primary.bookingId] });
    if (result.error) {
      setPaymentSubmitting(false);
      return { error: result.error };
    }
    // Tip is attributed to the primary booking only, never split across bundled
    // allocations. Best-effort — must never undo a payment that already succeeded.
    const tipNote = await recordTips({ bookingId: primary.bookingId, tipSplits });
    // Honest Collect: check every bundled allocation and name any booking that was NOT recorded.
    const notRecorded = await recordBundledAllocationsDetailed({ allocations: additionalAllocations, notes, bookings: additionalBookings, expectedFinals });
    const failures = notRecorded.map((f) => f.text);
    setPaymentSubmitting(false);
    // Checkout stays open on its success state; it's dismissed via onClose (Done).
    if (!failures.length) onSuccess?.('Payment recorded successfully.');
    pendingFailureRef.current = failures.length ? `Payment recorded for ${primary.bookingNumber}, but NOT recorded for: ${failures.join('; ')}. Those bookings still show as owed.` : null;
    return { error: null, tipNote, notRecorded };
  };

  const [primaryBooking, ...additionalBookings] = payingBookings || [];

  return (
    <div className="space-y-6 max-w-2xl max-md:pb-28">
      {/* Lookup form */}
      <div className="bg-surface rounded-spa-lg spa-shadow-resting border border-border p-6">
        <div className="flex items-center space-x-3 mb-4">
          <div className="w-10 h-10 bg-primary/10 rounded-lg flex items-center justify-center">
            <Icon name="CreditCard" size={20} className="text-primary" />
          </div>
          <div>
            <h2 className="font-heading font-heading-semibold text-lg text-text-primary">
              Collect Payment
            </h2>
            <p className="font-caption text-xs text-text-secondary">
              Look up a customer's outstanding balance by phone number — no booking needed
            </p>
          </div>
        </div>

        <form onSubmit={handleFind} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <PhoneField
              label="Phone" required id="collect-phone" placeholder="9800000000" showProblem={false} autoFocus
              dial={customerCountryCode} national={customerPhone}
              onChange={({ dial, national }) => { setCustomerCountryCode(dial); setCustomerPhone(national.slice(0, 15)); }}
            />
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Customer Name <span className="text-gray-400 font-normal">(optional)</span>
              </label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="For your reference only"
                className="w-full h-10 max-md:h-11 px-3 rounded-md border border-gray-200 bg-white text-sm text-gray-900 placeholder:text-gray-400 focus:outline-hidden focus:ring-1 focus:ring-primary focus:border-primary"
              />
            </div>
          </div>
          <Button variant="primary" type="submit" loading={searching} iconName="Search" iconPosition="left" className="max-md:w-full max-md:h-11">
            Find
          </Button>
        </form>

        {error && (
          <div className="mt-3 flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded-lg">
            <Icon name="AlertTriangle" size={14} className="text-red-600 shrink-0" />
            <span className="text-sm text-red-600">{error}</span>
          </div>
        )}
      </div>

      {/* Results */}
      {searched && !searching && result && (
        result.bookings.length === 0 ? (
          <div className="bg-surface rounded-spa-lg spa-shadow-resting border border-border p-8 text-center">
            <div className="w-12 h-12 bg-success/10 rounded-full flex items-center justify-center mx-auto mb-3">
              <Icon name="CheckCircle" size={20} className="text-success" />
            </div>
            <h3 className="font-heading font-heading-medium text-base text-text-primary mb-1">
              No outstanding balance
            </h3>
            <p className="font-body text-sm text-text-secondary">
              {result.lockedDue > 0
                ? `${formatNPR(result.lockedDue)} is owed on closed days and can’t be collected here.`
                : "This phone number doesn't match any outstanding balance."}
            </p>
          </div>
        ) : (
          <div className="bg-surface rounded-spa-lg spa-shadow-resting border border-border">
            <div className="flex items-center justify-between px-6 py-4 border-b border-border">
              <div>
                <h3 className="font-heading font-heading-medium text-base text-text-primary">
                  {formatNPR(result.collectableDue)} outstanding
                </h3>
                <p className="font-caption text-xs text-text-secondary">
                  Across {result.bookings.length} booking{result.bookings.length !== 1 ? 's' : ''}
                  {result.lockedDue > 0 && ` · ${formatNPR(result.lockedDue)} on closed days can’t be collected here`}
                </p>
              </div>
              <Button
                variant="success"
                iconName="CreditCard"
                iconPosition="left"
                onClick={openPay}
                disabled={selectedIds.size === 0}
              >
                Pay{selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}
              </Button>
            </div>
            {!oneOwner(result.bookings) && <p data-many-owners className="px-6 py-3 text-sm text-warning border-b border-border">This phone is used by more than one client. Tick the ones being paid.</p>}
            <div className="divide-y divide-border">
              {result.bookings.map((b) => {
                const isChecked = selectedIds.has(b.bookingId);
                return (
                  <label
                    key={b.bookingId}
                    className={`flex items-center gap-3 px-6 py-4 cursor-pointer hover:bg-background/50 ${isChecked ? 'bg-primary/5' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleSelected(b.bookingId)}
                      className="text-primary focus:ring-primary w-4 h-4 rounded-sm"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="font-body text-sm text-text-primary">{b.customerName ? `${b.customerName} · ` : ''}{b.serviceName}</div>
                      <div className="font-caption text-xs text-text-secondary">
                        #{b.bookingNumber} · {b.date}
                      </div>
                    </div>
                    <span className="font-data text-sm text-warning shrink-0">{formatNPR(b.amountDue)}</span>
                  </label>
                );
              })}
            </div>
          </div>
        )
      )}

      {payingBookings && payingBookings.length > 0 && (
        <PaymentModal
          lineEdit={{}}
          booking={{
            bookingId: primaryBooking.bookingId,
            booking_number: primaryBooking.bookingNumber,
            branchId,
            finalAmount: primaryBooking.finalAmount,
            amountPaid: primaryBooking.amountPaid,
            service: primaryBooking.serviceName,
          }}
          additionalBookings={additionalBookings}
          onStale={refreshPaying}
          dueHolderSuggestions={dueHolderSuggestions}
          onConfirm={handleRecordPayment}
          savesProducts
          onClose={(res) => {
            setPayingBookings(null);
            if (res?.paid || res?.alreadyPaid) {
              resetLookup();
              if (pendingFailureRef.current) setError(pendingFailureRef.current);
              pendingFailureRef.current = null;
            }
          }}
          isSubmitting={paymentSubmitting}
        />
      )}
    </div>
  );
};

export default CollectPaymentPanel;
