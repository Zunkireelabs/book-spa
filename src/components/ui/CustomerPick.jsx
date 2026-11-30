import React, { useEffect, useState } from 'react';
import CustomerPickRow from './CustomerPickRow';
import PhoneField, { phoneFieldProblem, phoneFieldValue } from './PhoneField';
import { Field, TextInput } from './PanelFormKit';
import { parsePhone } from './CountryCodeSelect';
import { seedFromSearch, PICK_REASON_PROFILE } from '../../utils/customerPick';
import { customerClash, EMAIL_RE } from '../../utils/customerClash';
import { findOrCreateCustomer, fetchCustomersLightweight } from '../../services/api';
import { wordBranch } from '../../utils/industryTerms';
import { formatPhoneGrouped } from '../../utils/phone';

// ZNLY-463: the ONE customer control for the panels that sell on a profile (New package, New voucher, New membership).
// The booking picker row (no Walk-in, no "No profile": every sale sits on a customer) + a New customer form under it.
// Controlled: `value` = { kind: null | 'existing' | 'new', customer, name, dial, phone, email } (see EMPTY_CUSTOMER).
export const EMPTY_CUSTOMER = { kind: null, customer: null, name: '', dial: '+977', phone: '', email: '' };

/** Renew / Sell prefill: a customer with an id starts as Existing, one without as New customer seeded with what we know. */
export function customerFromInitial(c) {
  if (!c) return EMPTY_CUSTOMER;
  const p = parsePhone(c.phone || '');
  if (c.id) return { kind: 'existing', customer: { id: c.id, full_name: c.full_name, phone: c.phone || null, email: c.email || null }, name: c.full_name || '', dial: p.dial, phone: p.national, email: c.email || '' };
  return { ...EMPTY_CUSTOMER, kind: 'new', name: c.full_name || '', dial: p.dial, phone: p.national };
}

/** The branch's customers for the picker list and the clash check (null while loading). */
export function useCustomerList(branchId) {
  const [list, setList] = useState(null);
  useEffect(() => {
    if (!branchId) { setList([]); return undefined; }
    let cancelled = false;
    fetchCustomersLightweight(branchId).then(({ data, error }) => { if (!cancelled) setList(error ? [] : (data || [])); }).catch(() => { if (!cancelled) setList([]); });
    return () => { cancelled = true; };
  }, [branchId]);
  return list;
}

const e164 = (v) => phoneFieldValue({ dial: v.dial, national: v.phone, original: '' });

/** Why this customer cannot be saved yet ('' = ready). `customers` is the list used for the phone / email clash check. */
export function customerProblem(v, customers, requirePhone = false) {
  if (!v?.kind) return PICK_REASON_PROFILE;
  if (v.kind === 'existing') return '';
  if (!v.name.trim()) return 'Enter the customer name';
  const hasPhone = !!v.phone.replace(/\D/g, '');
  if (!hasPhone && requirePhone) return 'Enter the customer phone';
  if (!hasPhone && !v.email.trim()) return 'Enter a phone or an email';
  if (hasPhone) { const p = phoneFieldProblem({ dial: v.dial, national: v.phone, original: '' }); if (p) return p; }
  if (v.email.trim() && !EMAIL_RE.test(v.email.trim())) return 'Enter a valid email';
  const clash = customerClash(customers, { phone: hasPhone ? e164(v) : null, email: v.email });
  return clash ? clash.message : '';
}

/** The customer's id for the sale: the picked one, or find-or-create for a new one. Never throws: { id } or { error }. */
export async function resolveCustomer(v, { orgId, branchId }, extra = {}) {
  if (v.kind === 'existing') return { id: v.customer.id };
  const hasPhone = !!v.phone.replace(/\D/g, '');
  const { data, error } = await findOrCreateCustomer({ orgId, branchId, fullName: v.name.trim(), phone: hasPhone ? e164(v) : null, email: v.email.trim() || null, ...extra });
  return error || !data?.customerId ? { error: error || { message: 'Could not save the customer.' } } : { id: data.customerId };
}

/** What guest_name / guest_info keep on the sale, so checkout search and the lists work as before. */
export function customerIdentity(v) {
  const hasPhone = !!v.phone.replace(/\D/g, '');
  const phone = v.kind === 'existing' ? (v.customer?.phone || null) : (hasPhone ? e164(v) : null);
  const email = (v.kind === 'existing' ? v.customer?.email : v.email.trim()) || null;
  return { name: v.name.trim(), phone, email, info: phone || email || '' };
}

const CustomerPick = ({ value, onChange, customers, branchId, requirePhone = false, title = 'Customer', sub = '', invalid = false, idPrefix = 'cust', disabled = false, labelExtra = null }) => {
  const set = (patch) => onChange({ ...value, ...patch });
  const clash = value.kind === 'new'
    ? customerClash(customers, { phone: value.phone.replace(/\D/g, '') ? e164(value) : null, email: value.email })
    : null;
  const pickCustomer = (c) => onChange({ kind: 'existing', customer: c, name: c.full_name, dial: '+977', phone: '', email: c.email || '' });
  const onPick = (c) => {
    if (c.kind === 'existing') return pickCustomer(c.customer);
    const seed = seedFromSearch(c.seed);
    return onChange({ ...EMPTY_CUSTOMER, kind: 'new', name: seed.name, phone: seed.phone });
  };
  return (
    <div className="space-y-3">
      <Field label={title} required id={`${idPrefix}-pick`} labelExtra={labelExtra}>
        <CustomerPickRow kind={value.kind} name={value.name} phone={value.kind === 'existing' ? (value.customer?.phone || '') : ''} branchId={branchId} customers={customers || []}
          onPick={onPick} invalid={invalid} showWalkIn={false} title={title} sub={sub} disabled={disabled} />
        {value.kind === 'existing' && <p className="mt-1.5 text-xs text-text-secondary">Name and phone are fixed here. To change, pick again.</p>}
      </Field>
      {value.kind === 'new' && (
        <>
          <Field label="Name" required id={`${idPrefix}-name`}>
            <TextInput id={`${idPrefix}-name`} value={value.name} onChange={(e) => set({ name: e.target.value })} placeholder="Full name" autoComplete="off" />
          </Field>
          <Field label="Phone" required={requirePhone} id={`${idPrefix}-phone`} labelExtra={requirePhone ? null : <span className="text-xs text-text-secondary">or email</span>}>
            <PhoneField id={`${idPrefix}-phone`} placeholder="9841234567" original="" dial={value.dial} national={value.phone}
              onChange={({ dial, national }) => set({ dial, phone: national.slice(0, 15) })} />
          </Field>
          <Field label="Email" id={`${idPrefix}-email`} labelExtra={<span className="text-xs text-text-secondary">optional</span>}>
            <TextInput id={`${idPrefix}-email`} type="email" value={value.email} onChange={(e) => set({ email: e.target.value })} placeholder="name@email.com" autoComplete="off" />
          </Field>
          {clash && clash.customers.length === 1 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 rounded-spa border border-border text-[13px]" role="alert" data-customer-clash>
              <span className="flex-1 min-w-0 text-text-primary">{clash.message}</span>
              <button type="button" onClick={() => pickCustomer(clash.customers[0])} className="font-body-medium text-primary hover:underline whitespace-nowrap max-md:min-h-11">
                Use {String(clash.customers[0].full_name).split(' ')[0]}
              </button>
            </div>
          )}
          {clash && clash.customers.length > 1 && (
            <div className="rounded-spa border border-border overflow-hidden text-[13px]" role="alert" data-customer-clash>
              <p className="px-3 py-2 text-text-primary">{clash.message}</p>
              {clash.customers.map((c) => (
                <button key={c.id} type="button" onClick={() => pickCustomer(c)}
                  className="w-full flex items-center gap-2.5 px-3 py-2 min-h-[54px] border-t border-[#EEF0F1] text-left hover:bg-background">
                  <span aria-hidden="true" className="w-8 h-8 rounded-full flex-shrink-0 flex items-center justify-center text-sm font-semibold bg-primary/10 text-primary">{(String(c.full_name || '?').trim()[0] || '?').toUpperCase()}</span>
                  <span className="flex-1 min-w-0 truncate text-sm text-text-primary">{c.full_name}{c.phone ? ` · ${formatPhoneGrouped(c.phone)}` : ''}</span>
                </button>
              ))}
            </div>
          )}
          <p className="text-xs text-text-secondary">A customer profile is saved at this {wordBranch()} when you finish.</p>
        </>
      )}
    </div>
  );
};

export default CustomerPick;
