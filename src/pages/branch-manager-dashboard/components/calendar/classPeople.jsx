import React, { useEffect, useRef, useState } from 'react';
import CustomerPick, { EMPTY_CUSTOMER, customerIdentity, customerProblem, useCustomerList } from 'components/ui/CustomerPick';
import Icon from 'components/AppIcon';
import CollectCheckout from 'components/ui/CollectCheckout';
import BillActions from 'components/ui/Bill/BillActions';
import { Field, FormBody, InlineError, PanelShell, Segmented, TextInput, formatShortDate } from 'components/ui/PanelFormKit';
import { fetchClassPayments, fetchPackDue, getCustomerOutstandingBalance } from '../../../../services/api';
import { humanizePaymentMethod } from '../../../../services/paymentMethods';
import { viewerAccess } from '../../../../services/dataMasking';
import { isViewOnlyCalendar } from '../../../../services/staffAccessRules';
import { useAuth } from '../../../../contexts/AuthContext';
import { useOrg } from '../../../../contexts/OrgContext';
import { useUse24h } from '../../../../hooks/useUse24h';
import { formatClockTime } from '../../../../utils/clockTime';
import { formatPhoneGrouped } from '../../../../utils/phone';
import { Avatar, npr } from '../Area/listKit';
import { PaymentLines } from '../Area/PaymentLines';
import { hm } from './classes';

// The people of a class: picking one, their checkout, their payments and the list to call after a change.

// What this login may do in a class. An own-only login runs the classes it teaches but takes no money for them. Only managers and admins sell packs.
export function useClassAccess() {
  const { profile } = useAuth();
  const access = viewerAccess(profile);
  const act = ['staff', 'manager', 'admin'].includes(profile?.role) && !isViewOnlyCalendar(profile?.calendar_visibility);
  const seeMoney = access.canViewPrices && !access.ownOnly;
  return { act, seeMoney, takeMoney: act && seeMoney, sell: act && ['manager', 'admin'].includes(profile?.role), seeDetails: access.canViewCustomerDetails };
}

const EMPTY_WHO = { ...EMPTY_CUSTOMER, walkIn: false, label: '', gender: '' };

// One person being added. A retry of the same person keeps its request id, so it can never book twice.
export function useClassPerson(branchId, initial = null) {
  const { requireCustomerPhone } = useOrg();
  const customers = useCustomerList(branchId);
  const [value, setValue] = useState({ ...EMPTY_WHO, ...initial });
  const requestId = useRef(crypto.randomUUID());
  const change = (next) => { requestId.current = crypto.randomUUID(); setValue(next); };
  const { name, phone, email } = customerIdentity(value);
  const isNew = value.kind === 'new';
  const askGender = isNew || (value.kind === 'existing' && !value.customer.gender);
  return {
    value, change, customers, askGender, requirePhone: requireCustomerPhone,
    clear: () => change(EMPTY_WHO),
    touched: value.walkIn || !!value.kind,
    problem: value.walkIn ? '' : isNew && customers === null ? 'Loading customers' : customerProblem(value, customers, requireCustomerPhone),
    name: value.walkIn ? value.label.trim() || 'Walk-in' : name,
    requestId: () => requestId.current,
    renew: () => { requestId.current = crypto.randomUUID(); }, // the same person, paying another way
    who: value.walkIn ? { walkIn: true, name: value.label.trim() }
      : { customerId: isNew ? null : value.customer?.id, name: isNew ? name : null, phone: isNew ? phone : null, email: isNew ? email : null, gender: askGender ? value.gender : null },
  };
}

// The booking goes on with whoever bought the pack: a new customer is a real one now, and the sell form can also change the customer.
export const soldTo = (value, issued) => (value.customer?.id === issued.customer_id ? value : {
  ...EMPTY_WHO, kind: 'existing', name: issued.guest_name || '',
  customer: { id: issued.customer_id, full_name: issued.guest_name, phone: /@/.test(issued.guest_info || '') ? null : issued.guest_info, gender: '' },
});
// What the sell form starts with.
export const buyerOf = (value) => {
  if (value.kind === 'existing') return value.customer;
  const { name, phone } = customerIdentity(value);
  return name || phone ? { full_name: name, phone } : null;
};

export const ClassPersonField = ({ person, branchId, id, title = 'Customer', allowWalkIn = true }) => {
  const { value: v, change } = person;
  const { seeMoney } = useClassAccess();
  const [owes, setOwes] = useState(null); // { id, due } of the picked customer
  const customerId = !v.walkIn && v.kind === 'existing' ? v.customer.id : null;
  useEffect(() => {
    if (!customerId || !seeMoney) return undefined;
    let live = true;
    Promise.all([getCustomerOutstandingBalance({ customerId, branchId }), fetchPackDue(customerId)])
      .then(([visits, packs]) => { if (live) setOwes({ id: customerId, due: (visits.data?.totalDue || 0) + (packs.data || 0) }); });
    return () => { live = false; };
  }, [customerId, branchId, seeMoney]);
  const swap = allowWalkIn && (
    <button type="button" onClick={() => change({ ...EMPTY_WHO, walkIn: !v.walkIn })} className="text-xs font-body-medium text-primary hover:underline max-md:min-h-11">
      {v.walkIn ? 'Pick a customer' : 'Walk-in'}
    </button>
  );
  if (v.walkIn) {
    return (
      <Field label="Walk-in" id={`${id}-walkin`} labelExtra={swap} hint="A name helps you find them in the list. No profile is saved.">
        <TextInput id={`${id}-walkin`} value={v.label} maxLength={40} placeholder="Name (optional)" autoComplete="off" onChange={(e) => change({ ...v, label: e.target.value })} />
      </Field>
    );
  }
  return (
    <div className="space-y-3">
      <CustomerPick value={v} onChange={(next) => change({ ...EMPTY_WHO, ...next })} customers={person.customers} branchId={branchId}
        requirePhone={person.requirePhone} title={title} idPrefix={id} labelExtra={swap || null} />
      {owes?.id === customerId && owes?.due > 0 && (
        <p className="flex items-center gap-2 px-3 py-2.5 bg-warning/5 border border-warning/20 rounded-spa text-[13px] text-[#92400e]">
          <Icon name="AlertTriangle" size={14} className="shrink-0" /><span><b className="font-medium">{v.name}</b> still owes {npr(owes.due)} from before.</span>
        </p>
      )}
      {person.askGender && (
        <Field label="Gender" labelExtra={<span className="text-xs text-text-secondary">optional</span>}>
          <Segmented options={[['male', 'Male'], ['female', 'Female']]} value={v.gender} onChange={(g) => change({ ...v, gender: v.gender === g ? '' : g })} />
        </Field>
      )}
    </div>
  );
};

// The save button under a person being added, with what is still missing.
export const AddButton = ({ label, person, problem = '', busy, onClick }) => (
  <>
    {person.touched && (person.problem || problem) && <p className="text-xs text-text-secondary">{person.problem || problem}</p>}
    <button type="button" disabled={!person.touched || !!person.problem || !!problem || busy} onClick={onClick}
      className="w-full h-10 max-md:h-11 px-4 rounded-spa bg-primary text-white text-[13px] font-body font-body-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed">
      {label}
    </button>
  </>
);

// The business checkout for one spot (`person` = a row of get_class). The customer's older unpaid visits are offered, not ticked.
// No lineEdit: that pencil could put a team member on a class spot.
export const ClassCheckout = ({ cls, person, onNotice, onChanged, onClose }) => {
  const { seeDetails } = useClassAccess();
  const [older, setOlder] = useState(null);
  useEffect(() => {
    let live = true;
    if (!person.customer_id) { setOlder([]); return undefined; }
    getCustomerOutstandingBalance({ customerId: person.customer_id, branchId: cls.branch_id, excludeBookingId: person.booking_id })
      .then(({ data }) => { if (live) setOlder(data?.bookings || []); });
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- read once, as the checkout opens
  if (!older) return null;
  return (
    <CollectCheckout
      primary={{ bookingId: person.booking_id, bookingNumber: person.booking_number, branchId: cls.branch_id, finalAmount: person.price, amountPaid: person.paid - person.refunded, serviceName: cls.name }}
      others={older} offered customerName={person.name} branchId={cls.branch_id} dueHolderSuggestions={[person.name]} showBill={seeDetails}
      onNotice={onNotice} onChanged={onChanged} onClose={onClose}
    />
  );
};

// Every payment and refund of one spot, what is left, and the bill.
export const PaymentHistory = ({ person }) => {
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  const { seeDetails } = useClassAccess();
  useEffect(() => {
    let live = true;
    fetchClassPayments(person.booking_id).then((r) => { if (!live) return; if (r.error) setError(r.error.message); else { setError(''); setHistory(r.data); } });
    return () => { live = false; };
  }, [person.booking_id, person.paid, person.refunded]);
  if (error) return <div className="w-full"><InlineError message={error} /></div>;
  if (!history) return <p className="w-full text-[12.5px] text-text-tertiary">Loading payments…</p>;
  const kept = person.status === 'No Show' && person.paid > person.refunded;
  const lines = [
    ...history.payments.map((x) => ({ ...x, title: humanizePaymentMethod(x.mode), who: 'taken' })),
    ...history.refunds.map((x) => ({ ...x, title: 'Refund', who: 'given', back: true })),
  ].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return (
    <PaymentLines label={`Payments from ${person.name}`} lines={lines} left={person.due} holder={history.due_holder}
      done={kept ? 'Payment kept' : person.refunded >= person.paid ? 'Refunded in full' : undefined}>
      {seeDetails && <BillActions bookingId={person.booking_id} />}
    </PaymentLines>
  );
};

export const contactOf = (p) => (p.phone ? formatPhoneGrouped(p.phone) : p.email || (p.is_walk_in ? 'Walk-in' : 'No phone or email'));

// The same person booked on several dates of a weekly class is called once.
export function groupPeople(people) {
  const map = new Map();
  for (const p of people || []) {
    const key = [p.name, p.phone, p.email].join('|');
    if (!map.has(key)) map.set(key, { name: p.name, phone: p.phone, email: p.email, dates: [] });
    map.get(key).dates.push({ date: p.date, start_time: p.start_time, waiting: p.waiting });
  }
  return [...map.values()];
}

// After a class was cancelled, moved or stopped: who to call.
export const CallListPanel = ({ message, people, onClose }) => {
  const [use24h] = useUse24h();
  const { seeDetails } = useClassAccess();
  const list = groupPeople(people);
  return (
    <PanelShell title={list.length === 1 ? '1 person to call' : `${list.length} people to call`} onClose={onClose} cancelLabel="Done">
      <FormBody>
        <p className="text-[13px] text-text-secondary">{message}. Zennly does not tell them, so please call or write.</p>
        <ul className="divide-y divide-border">
          {list.map((p) => (
            <li key={[p.name, p.phone, p.email].join('|')} className="flex items-center gap-3 min-h-[52px] py-1.5">
              <Avatar name={p.name} size={30} />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-body-medium text-text-primary truncate">{p.name}</span>
                <span className="block text-[12.5px] text-text-tertiary">
                  {p.dates.map((d) => `${formatShortDate(d.date)}, ${formatClockTime(hm(d.start_time), use24h)}${d.waiting ? ' (waitlist)' : ''}`).join(' · ')}
                </span>
              </span>
              {p.phone && seeDetails
                ? <a href={`tel:${p.phone}`} className="text-[13px] font-body-medium text-primary hover:underline whitespace-nowrap max-md:min-h-11 max-md:inline-flex max-md:items-center">{formatPhoneGrouped(p.phone)}</a>
                : <span className="text-[13px] text-text-secondary break-all text-right">{p.phone || p.email || 'No phone or email'}</span>}
            </li>
          ))}
        </ul>
      </FormBody>
    </PanelShell>
  );
};
