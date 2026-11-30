// @vitest-environment jsdom
import React, { useState } from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  fetchCustomersLightweight: vi.fn(async () => ({ data: [] })),
  fetchRecentCustomerIds: vi.fn(async () => ({ data: [] })),
  findOrCreateCustomer: vi.fn(async () => ({ data: { customerId: 'c-new', isNew: true }, error: null })),
}));
vi.mock('../../services/api', () => api);
import CustomerPick, { EMPTY_CUSTOMER, customerProblem, customerFromInitial, resolveCustomer, customerIdentity } from './CustomerPick';
import { pickNewCustomer } from './customerPickTestkit';

const anita = { id: 'a1', full_name: 'Anita Sharma', phone: '+9779841234523', email: 'anita@x.com' };
const ram = { id: 'r1', full_name: 'Ram Thapa', phone: '+9779805550101', email: 'dup@x.com' };
const sita = { id: 's1', full_name: 'Sita Gurung', phone: '+9779812223344', email: 'dup@x.com' };
const LIST = [anita, ram, sita];
let latest;
const Harness = ({ requirePhone = false, start = EMPTY_CUSTOMER }) => {
  const [v, setV] = useState(start);
  latest = v;
  return <CustomerPick value={v} onChange={setV} customers={LIST} branchId="b1" requirePhone={requirePhone} idPrefix="t" />;
};
beforeEach(() => { window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }); vi.clearAllMocks(); });
afterEach(cleanup);

describe('CustomerPick', () => {
  it('has no Walk-in and no "No profile": every sale sits on a customer', async () => {
    render(<Harness />);
    fireEvent.click(await screen.findByText('＋ Pick a customer'));
    expect(document.querySelector('[data-pick-id="new"]')).toBeTruthy();
    expect(document.querySelector('[data-pick-id="walkin"]')).toBeNull();
    expect(screen.queryByText(/No profile/)).toBeNull();
  });
  it('picking an existing customer fixes name and phone and needs nothing else', async () => {
    render(<Harness />);
    fireEvent.click(await screen.findByText('＋ Pick a customer'));
    fireEvent.change(screen.getByLabelText('Search customers'), { target: { value: 'Anita' } });
    fireEvent.click(document.querySelector('[data-pick-id="a1"]'));
    expect(latest.kind).toBe('existing');
    expect(latest.customer.id).toBe('a1');
    expect(customerProblem(latest, LIST, true)).toBe('');
    expect((await resolveCustomer(latest, { orgId: 'o1', branchId: 'b1' })).id).toBe('a1');
    expect(api.findOrCreateCustomer).not.toHaveBeenCalled(); // a picked customer is never re-resolved or overwritten
  });
  it('a typed phone that belongs to someone blocks and "Use Anita" switches to them', async () => {
    render(<Harness />);
    await pickNewCustomer('t', { name: 'Maya Lama', phone: '9841234523' });
    expect(screen.getByText('This phone belongs to Anita Sharma.')).toBeTruthy();
    expect(customerProblem(latest, LIST)).toBe('This phone belongs to Anita Sharma.');
    fireEvent.click(screen.getByText('Use Anita'));
    expect(latest.kind).toBe('existing');
    expect(latest.customer.id).toBe('a1');
  });
  it('an email on MORE than one customer lists them and never picks the first', async () => {
    render(<Harness />);
    await pickNewCustomer('t', { name: 'Maya Lama', email: 'dup@x.com' });
    expect(screen.getByText('This email is on 2 customers. Pick one.')).toBeTruthy();
    expect(screen.getByText(/Ram Thapa/)).toBeTruthy();
    expect(screen.getByText(/Sita Gurung/)).toBeTruthy();
    expect(customerProblem(latest, LIST)).toBe('This email is on 2 customers. Pick one.');
    fireEvent.click(screen.getByText(/Sita Gurung/));
    expect(latest.customer.id).toBe('s1');
  });
  it('a new customer needs a name and a phone OR an email; the org setting makes the phone required', () => {
    const base = { ...EMPTY_CUSTOMER, kind: 'new', name: 'Maya Lama' };
    expect(customerProblem(EMPTY_CUSTOMER, LIST)).toBe('Pick a customer');
    expect(customerProblem({ ...base, name: '' }, LIST)).toBe('Enter the customer name');
    expect(customerProblem(base, LIST)).toBe('Enter a phone or an email');
    expect(customerProblem({ ...base, email: 'maya@x.com' }, LIST)).toBe('');
    expect(customerProblem({ ...base, email: 'maya@x.com' }, LIST, true)).toBe('Enter the customer phone');
    expect(customerProblem({ ...base, email: 'nope' }, LIST)).toBe('Enter a valid email');
    expect(customerProblem({ ...base, phone: '9841111111' }, LIST, true)).toBe('');
    expect(customerProblem({ ...base, phone: '98000' }, LIST)).toMatch(/isn't valid for Nepal/);
  });
  it('a new customer is found-or-created with an E.164 phone, and the sale keeps name + phone (or email) as guest info', async () => {
    const v = { ...EMPTY_CUSTOMER, kind: 'new', name: ' Maya Lama ', phone: '9841111111', email: 'maya@x.com' };
    expect((await resolveCustomer(v, { orgId: 'o1', branchId: 'b1' })).id).toBe('c-new');
    expect(api.findOrCreateCustomer).toHaveBeenCalledWith({ orgId: 'o1', branchId: 'b1', fullName: 'Maya Lama', phone: '+9779841111111', email: 'maya@x.com' });
    expect(customerIdentity(v)).toEqual({ name: 'Maya Lama', phone: '+9779841111111', email: 'maya@x.com', info: '+9779841111111' });
    expect(customerIdentity({ ...v, phone: '' }).info).toBe('maya@x.com');
  });
  it('a find-or-create error comes back as { error }, never thrown', async () => {
    api.findOrCreateCustomer.mockResolvedValueOnce({ data: null, error: { code: 'AMBIGUOUS_EMAIL', message: 'x' } });
    const r = await resolveCustomer({ ...EMPTY_CUSTOMER, kind: 'new', name: 'A', email: 'dup@x.com' }, { orgId: 'o', branchId: 'b' });
    expect(r.error.code).toBe('AMBIGUOUS_EMAIL');
  });
  it('Renew / Sell prefill: with an id starts Existing, without an id starts New with its name and phone', () => {
    expect(customerFromInitial({ id: 'a1', full_name: 'Anita Sharma', phone: '+9779841234523' }).kind).toBe('existing');
    const n = customerFromInitial({ full_name: 'Walk Guest', phone: '+9779841234523' });
    expect([n.kind, n.name, n.phone]).toEqual(['new', 'Walk Guest', '9841234523']);
    expect(customerFromInitial(null)).toEqual(EMPTY_CUSTOMER);
  });
});
