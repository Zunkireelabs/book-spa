// MOCKUP: check who is billed and how much before the commission charges are made. Nothing is saved.
import React, { useState } from 'react';
import { Button } from 'components/base/buttons/button';
import { DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';
import { Modal } from 'components/base/modal/modal';
import { Switch } from 'components/base/switch/switch';
import { feeOf, monthName, monthSum, n, sum } from './data';

export default function BillModal({ list, month, onClose }) {
  const [vat, setVat] = useState(false);
  const amount = (b) => feeOf(b, month) * (vat ? 1.13 : 1);
  const count = `${list.length} ${list.length === 1 ? 'charge' : 'charges'}`;
  return (
    <Modal isOpen onOpenChange={(o) => !o && onClose()} aria-label="Bill commission">
      <DrawerHeader title="Bill commission" description={monthName(month)} />
      <DrawerBody>
        {list.map((b) => <div key={b.id} className="flex items-center justify-between gap-4 border-b border-separator-border py-2"><div><p className="text-body-medium text-text-primary">{b.name}</p><p className="text-caption-1-medium text-text-tertiary">{b.rate}% of {n(monthSum(b, month))}</p></div><p className="text-body-medium text-text-primary tabular-nums">{n(amount(b))}</p></div>)}
        <div className="flex justify-between py-3 text-headline-medium text-text-primary"><span>Total</span><span className="tabular-nums">{n(sum(list, amount))}</span></div>
        <Switch isSelected={vat} onChange={setVat}>Add 13% VAT</Switch>
      </DrawerBody>
      <DrawerFooter><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={onClose}>{`Create ${count}`}</Button></DrawerFooter>
    </Modal>
  );
}
