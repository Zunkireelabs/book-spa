import React, { useEffect, useRef, useState } from 'react';
import Icon from '../../../../components/AppIcon';
import SidePanel from '../../../../components/ui/SidePanel';
import PaymentModal from '../../../../components/ui/PaymentModal';
import { InlineError } from '../../../../components/ui/PanelFormKit';
import { BillDocBody, PrintMenu } from '../../../../components/ui/Bill/BillActions';
import { printBill } from '../../../../components/ui/Bill/Bill';
import { useBillOrg } from '../../../../components/ui/Bill/useBillOrg';
import { collectPackPayment, fetchPackPayments, fetchPackage } from '../../../../services/api';
import { humanizePaymentMethod } from '../../../../services/paymentMethods';
import { buildBill, billSource } from '../../../../utils/buildBill';
import { round2 } from '../../../../utils/splitTenders';
import { PaymentLines } from '../Area/PaymentLines';
import { packWords } from '../../../../services/packagesView';
import { npr } from './packageBits';
import { packKind } from './packText';

// The business checkout for what is left on a pack or a full course, as for any booking. onClose(changed) runs when it is closed.
export const PackCheckout = ({ packageId, onNotice, onClose }) => {
  const [pkg, setPkg] = useState(null);
  const paid = useRef(false);
  const request = useRef({}); // { of, id }: a retry of the same payment keeps its id, so the money is never taken twice; another amount is a new payment
  const load = async () => {
    const { data, error } = await fetchPackage(packageId);
    if (error) throw error;
    setPkg(data);
  };
  useEffect(() => {
    load().catch(() => { onNotice?.("Couldn't open the checkout. Take the payment from Packs.", 'error'); onClose(false); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- read once, as the checkout opens
  if (!pkg) return null;

  const confirm = async ({ tenders, dueHolderName }) => {
    const list = tenders.map((t) => ({ amount: t.amount, payment_mode: t.paymentMode }));
    const of = JSON.stringify([list, dueHolderName]);
    if (request.current.of !== of) request.current = { of, id: crypto.randomUUID() };
    const r = await collectPackPayment({ packageId, tenders: list, dueHolder: dueHolderName || null, requestId: request.current.id });
    if (r.error) return { error: r.error };
    paid.current = true;
    return { error: null };
  };
  return (
    <PaymentModal packSale showBill={false} onStale={load} onConfirm={confirm} onClose={() => onClose(paid.current)} dueHolderSuggestions={[pkg.guestName]}
      booking={{
        booking_number: packKind(pkg), service: pkg.packageTypeName, customerName: pkg.guestName, customerPhone: pkg.customerPhone, customerId: pkg.customerId,
        finalAmount: round2(pkg.paidAmount + pkg.dueAmount), amountPaid: pkg.paidAmount, dueHolderName: pkg.dueHolderName || pkg.guestName,
      }} />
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
