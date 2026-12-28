import React, { useEffect, useRef, useState } from 'react';
import Icon from '../../../../components/AppIcon';
import SidePanel from '../../../../components/ui/SidePanel';
import SplitPayment, { usePaymentQrs, splitPendingQr, splitPrimaryLabel } from '../../../../components/ui/SplitPayment';
import { PanelShell, FormBody, Field, TextInput, MoneyInput, InfoRows, InlineError } from '../../../../components/ui/PanelFormKit';
import { BillDocBody, PrintMenu } from '../../../../components/ui/Bill/BillActions';
import { printBill } from '../../../../components/ui/Bill/Bill';
import { useBillOrg } from '../../../../components/ui/Bill/useBillOrg';
import { useOrg } from '../../../../contexts/OrgContext';
import { collectPackPayment, fetchPackPayments } from '../../../../services/api';
import { humanizePaymentMethod } from '../../../../services/paymentMethods';
import { buildBill, billSource } from '../../../../utils/buildBill';
import { resolveTenders, round2, splitReason } from '../../../../utils/splitTenders';
import { PaymentLines } from '../Area/PaymentLines';
import { packWords } from '../../../../services/packagesView';
import { npr } from './packageBits';

// Take (part of) what is left on a pack of a fitness studio, with the same three controls as selling one: amount, methods, responsible person.
export const TakePackPayment = ({ pkg, onClose, onSaved }) => {
  const { paymentMethods } = useOrg();
  const qrs = usePaymentQrs();
  const [amount, setAmount] = useState(String(pkg.dueAmount));
  const [rows, setRows] = useState([{ amount: '', paymentMode: 'Cash' }]);
  const [holder, setHolder] = useState(pkg.dueHolderName || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(crypto.randomUUID()); // a retry keeps it, so the money is never taken twice; any change is a new payment
  const edit = (set) => (v) => { requestId.current = crypto.randomUUID(); setError(''); set(v); };

  const paid = round2(amount);
  const left = round2(pkg.dueAmount - paid);
  const reason = !(paid > 0) ? 'Enter the amount'
    : left < 0 ? `Only ${npr(pkg.dueAmount)} is left to pay`
    : left > 0 && !holder.trim() ? 'Name who settles the rest'
    : splitReason(rows, paid, splitPendingQr(rows, qrs, paid));

  const submit = async () => {
    if (saving || reason) return;
    setSaving(true); setError('');
    const r = await collectPackPayment({
      packageId: pkg.id, requestId: requestId.current, dueHolder: left > 0 ? holder.trim() : null,
      tenders: resolveTenders(rows, paid).map((t) => ({ amount: t.amount, payment_mode: t.paymentMode })),
    });
    setSaving(false);
    if (r.error) { setError(r.error.message); return; }
    onSaved(`${npr(paid)} taken from ${pkg.guestName}`);
  };

  return (
    <PanelShell title="Take payment" onClose={onClose} busy={saving} reason={reason}
      primary={{ label: saving ? 'Saving…' : splitPrimaryLabel(rows, qrs, paid, `Take ${npr(paid)}`), onClick: submit, disabled: !!reason, loading: saving }}>
      <FormBody>
        <InlineError message={error} />
        <InfoRows rows={[['Customer', pkg.guestName], [pkg.courseId ? 'Full course' : 'Pack', pkg.packageTypeName], ['Price', npr(pkg.finalAmount)], ['Paid so far', npr(pkg.paidAmount)], ['Left to pay', npr(pkg.dueAmount), 'total']]} />
        <Field label="Paid amount" id="pack-paid" required>
          <MoneyInput id="pack-paid" value={amount} onChange={edit(setAmount)} />
        </Field>
        {paid > 0 && <SplitPayment rows={rows} onChange={edit(setRows)} total={paid} paymentMethods={paymentMethods} qrs={qrs} idPrefix="pack-pay" onSingleConfirm={submit} submitDisabled={!!reason} submitReason={reason} />}
        {left > 0 && (
          <Field label="Responsible person" required id="pack-due" hint={`Who settles the remaining ${npr(left)}`}>
            <TextInput id="pack-due" value={holder} onChange={(e) => edit(setHolder)(e.target.value)} placeholder="Full name" />
          </Field>
        )}
      </FormBody>
    </PanelShell>
  );
};

// A pack is not a booking, so its receipt is built from the sale. The number is worked out when shown, like product sales (migration 452).
export const packBill = (pkg, payments, orgInfo) => {
  const bill = buildBill(billSource({
    billNumber: `PKG-${pkg.id.slice(0, 8).toUpperCase()}`,
    branch: { name: pkg.branchName, address: pkg.branchAddress, phone: pkg.branchPhone },
    rows: [{
      id: pkg.id, date: pkg.issuedDate, status: 'Completed', service: `${pkg.packageTypeName} · ${packWords(true)(`${pkg.sessionsTotal} ${pkg.sessionsTotal === 1 ? 'session' : 'sessions'}`, pkg)}`,
      base: pkg.baseAmount ?? pkg.finalAmount, discount: pkg.discountAmount, final: pkg.finalAmount, payments, refunds: [], customerName: pkg.guestName, customerPhone: pkg.customerPhone,
    }],
  }, orgInfo));
  // what was cleared is not owed, and was not paid either
  const cleared = pkg.dueCleared > 0 ? { cleared: pkg.dueCleared, stillToPay: 0, status: { kind: 'cleared', amount: pkg.dueCleared } } : null;
  return { ...bill, dateWord: 'Sold', ...cleared };
};

// "Payments" of a pack: each payment with who took it, what is left, and the receipt.
export const PackPayments = ({ pkg }) => {
  const { orgInfo } = useBillOrg();
  const [payments, setPayments] = useState(null);
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState(false);
  useEffect(() => {
    let live = true;
    fetchPackPayments(pkg).then((r) => { if (!live) return; setError(r.error?.message || ''); if (r.data) setPayments(r.data); });
    return () => { live = false; };
  }, [pkg]);
  if (error) return <InlineError message={error} />;
  if (!payments) return <p className="text-[12.5px] text-text-tertiary">Loading payments…</p>;
  const bill = packBill(pkg, payments, orgInfo);
  const print = async (layout) => { if (!(await printBill(bill, layout))) setError('The print window was blocked. Allow pop-ups for this site and try again.'); };
  return (
    <PaymentLines label={`Payments from ${pkg.guestName}`} left={pkg.dueAmount} done={pkg.dueCleared > 0 ? `${npr(pkg.dueCleared)} cleared, not paid` : undefined} holder={pkg.dueHolderName}
      lines={payments.map((x) => ({ ...x, title: humanizePaymentMethod(x.mode), who: 'taken' }))}>
      <span className="inline-flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setViewing(true)} className="inline-flex items-center gap-1 h-8 max-md:h-11 px-2.5 rounded-spa border border-border text-xs font-medium text-text-primary hover:bg-background"><Icon name="Eye" size={13} />View receipt</button>
        <PrintMenu onPick={print} />
      </span>
      {viewing && (
        <SidePanel isOpen title={`Receipt ${bill.number}`} onClose={() => setViewing(false)} width="min(560px, 100vw)" footer={<div className="flex justify-end w-full"><PrintMenu onPick={print} up /></div>}>
          <BillDocBody state={{ bill }} />
        </SidePanel>
      )}
    </PaymentLines>
  );
};
