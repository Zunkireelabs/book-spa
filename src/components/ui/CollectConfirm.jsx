import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Button from './Button';
import { buildPaymentMethodTree } from '../../services/paymentMethods';

// The ONE "Collect NPR x by <method>?" check before money is recorded. Checkout (PaymentModal) and every form that takes a payment
// (membership enrol / top up / renew, package, voucher, product sale) use this part, so the words and the buttons are the same everywhere.
// Nothing is recorded until "Yes, collect". Not asked when nothing is taken, or for a lone QR method (its button already reads "Confirm NPR x received").

const fmt = (n) => Number(n || 0).toLocaleString('en-IN');

/** "Cash", "Membership wallet", "Voucher V-12", ... for one tender row { paymentMode, voucherLabel?, packageLabel? }. */
export const tenderWords = (t, paymentMethods) => {
  const tree = buildPaymentMethodTree(paymentMethods);
  const leaf = (value) => {
    for (const item of tree) {
      if (String(item.value) === String(value)) return item.label;
      const sub = (item.subMethods || []).find((s) => String(s.value) === String(value));
      if (sub) return sub.label;
    }
    return String(value);
  };
  switch (t.paymentMode) {
    case 'Membership': return 'Membership wallet';
    case 'ReferralWallet': return 'Referral wallet';
    case 'VoucherWallet': return t.voucherLabel ? `Voucher ${t.voucherLabel}` : 'Vouchers';
    case 'ReferralVoucher': return t.voucherLabel || 'Referral voucher';
    case 'SessionPackage': return t.packageLabel || 'Package';
    default: return leaf(t.paymentMode);
  }
};

/** "Cash + Esewa" for the rows that actually take money. */
export const methodsWords = (tenders, paymentMethods) => (tenders || []).filter((t) => Number(t.amount) > 0).map((t) => tenderWords(t, paymentMethods)).join(' + ');

/** The card. `fixed`: a full-screen overlay (forms in a side panel); otherwise it covers its positioned parent (the checkout dialog). */
export const CollectConfirm = ({ amount, methods, onCancel, onYes, fixed = false }) => {
  const card = (
    <div className={`${fixed ? 'fixed' : 'absolute'} inset-0 ${fixed ? 'z-modal-overlay' : 'z-10 rounded-[14px]'} bg-white/70 backdrop-blur-[2px] grid place-items-center`}>
      <div role="alertdialog" aria-label="Confirm payment" className="bg-white rounded-xl border border-border-button-default shadow-[0_12px_32px_-8px_rgba(14,13,12,.25)] p-5 w-[340px] max-w-[calc(100vw-24px)]">
        <div className="font-semibold text-body-medium">Collect NPR {fmt(amount)} by {methods}?</div>
        <p className="text-text-secondary mt-1">Check the method is right. Nothing is recorded until you confirm.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button autoFocus onClick={onYes}>Yes, collect</Button>
        </div>
      </div>
    </div>
  );
  return fixed ? createPortal(card, document.body) : card;
};

/**
 * For a form with its own primary button: `ask()` replaces the direct submit. amount = what is taken now, methods = "Cash + Esewa",
 * skip = nothing to confirm (a lone QR method, nothing taken); blocked = the form still has a reason it cannot submit (its own check speaks). `node` goes anywhere in the form's JSX. Esc closes the check.
 */
export function useCollectConfirm({ amount, methods, skip = false, blocked = false, run }) {
  const [open, setOpen] = useState(false);
  // blocked: the form's own check answers (reason / errors), nothing to confirm yet.
  const ask = () => { if (!(Number(amount) > 0) || skip || blocked) { run(); return; } setOpen(true); };
  const node = useMemo(() => (open
    ? <CollectConfirm fixed amount={amount} methods={methods} onCancel={() => setOpen(false)} onYes={() => { setOpen(false); run(); }} />
    : null), [open, amount, methods, run]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ask, node, open };
}

export default CollectConfirm;
