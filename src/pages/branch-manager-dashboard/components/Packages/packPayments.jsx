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

// How a pack or a full course is paid: how much now, with which methods, and who settles the rest. Everything now and the customer are the defaults.
// `total` changes with the pack; `resetKey` starts over. `mustPay`: paying nothing now makes no sense.
export function usePackPay({ total, name = '', mustPay = false, onEdit, resetKey }) {
  const [paid, setPaid] = useState(null);     // null = all of it
  const [rows, setRows] = useState([{ amount: '', paymentMode: 'Cash' }]);
  const [holder, setHolder] = useState(null); // null = `name`
  const qrs = usePaymentQrs();
  const clear = () => { setPaid(null); setRows([{ amount: '', paymentMode: 'Cash' }]); setHolder(null); };
  useEffect(clear, [resetKey]);
  const edit = (set) => (v) => { onEdit?.(); set(v); };

  const paidText = paid ?? String(total);
  const due = holder ?? name;
  const now = round2(paidText);
  const left = round2(total - now);
  const problem = String(paidText).trim() === '' || !(now >= 0) || (mustPay && !now) ? 'Enter how much they pay now'
    : left < 0 ? `Only ${npr(total)} is left to pay`
    : left > 0 && !due.trim() ? 'Name who settles the due'
    : splitReason(rows, now, splitPendingQr(rows, qrs, now));
  return {
    paidText, due, total, now, left, rows, qrs, problem, clear, setPaid: edit(setPaid), setRows: edit(setRows), setHolder: edit(setHolder),
    dueHolder: left > 0 ? due.trim() : null, tenders: now > 0 ? resolveTenders(rows, now) : [],
  };
}

export const PackPayFields = ({ pay, id, busy, onPay }) => {
  const { paymentMethods } = useOrg();
  const over = pay.left < 0;
  return (
    <>
      <Field label="Paid amount" id={`${id}-paid`} error={over ? `Only ${npr(pay.total)} is left to pay.` : undefined}>
        <MoneyInput id={`${id}-paid`} value={pay.paidText} onChange={pay.setPaid} error={over} />
      </Field>
      {pay.now > 0 && !over && <SplitPayment rows={pay.rows} onChange={pay.setRows} total={pay.now} paymentMethods={paymentMethods} qrs={pay.qrs} idPrefix={`${id}-pay`} onSingleConfirm={onPay} submitDisabled={!!pay.problem || busy} submitReason={pay.problem} />}
      {pay.left > 0 && (
        <Field label="Responsible person" required id={`${id}-due`} hint={`Who settles the remaining ${npr(pay.left)}`}>
          <TextInput id={`${id}-due`} value={pay.due} onChange={(e) => pay.setHolder(e.target.value)} placeholder="Full name" />
        </Field>
      )}
    </>
  );
};

// Take (part of) what is left on a pack or a full course.
export const TakePackPayment = ({ pkg, onClose, onSaved }) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(crypto.randomUUID()); // a retry keeps it, so the money is never taken twice; any change is a new payment

  const pay = usePackPay({ total: Number(pkg.dueAmount), name: pkg.dueHolderName || pkg.guestName, mustPay: true, onEdit: () => { requestId.current = crypto.randomUUID(); setError(''); } });
  const reason = pay.problem;

  const submit = async () => {
    if (saving || reason) return;
    setSaving(true); setError('');
    const r = await collectPackPayment({
      packageId: pkg.id, requestId: requestId.current, dueHolder: pay.dueHolder,
      tenders: pay.tenders.map((t) => ({ amount: t.amount, payment_mode: t.paymentMode })),
    });
    setSaving(false);
    if (r.error) { setError(r.error.message); return; }
    onSaved(`${npr(pay.now)} taken from ${pkg.guestName}${pay.left > 0 ? `. ${npr(pay.left)} left to pay.` : ''}`);
  };

  return (
    <PanelShell title={`Take payment from ${pkg.guestName}`} onClose={onClose} busy={saving} reason={reason}
      primary={{ label: saving ? 'Saving…' : splitPrimaryLabel(pay.rows, pay.qrs, pay.now, `Take ${npr(pay.now)}`), onClick: submit, disabled: !!reason, loading: saving }}>
      <FormBody>
        <InlineError message={error} />
        <InfoRows rows={[[pkg.packageTypeName, npr(pkg.finalAmount)], ['Paid', npr(pkg.paidAmount)], ['Left to pay', npr(pkg.dueAmount), 'total']]} />
        <PackPayFields pay={pay} id="pack" busy={saving} onPay={submit} />
        {pkg.paidAmount > 0 && <Field label="Paid so far"><PackPayments pkg={pkg} /></Field>}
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
