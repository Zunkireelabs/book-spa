// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  findOrCreateCustomer: vi.fn(async () => ({ data: { customerId: 'c-new', isNew: true }, error: null })),
  getPaymentMethodQrs: vi.fn(async () => ({ data: {} })),
  fetchPackageTypes: vi.fn(async () => ({ data: [{ id: 'p1', name: '5 sessions', default_sessions: 5, standard_price: 15000, validity_days: 90 }] })),
  createPackageType: vi.fn(async () => ({ data: null, error: null })),
  fetchServicesForManagement: vi.fn(async () => ({ data: [] })),
  issuePackage: vi.fn(async () => ({ data: {}, error: null })),
  fetchCustomersLightweight: vi.fn(async () => ({ data: [] })),
  fetchRecentCustomerIds: vi.fn(async () => ({ data: [] })),
}));
vi.mock('../../../../services/api', () => api);
vi.mock('../../../../contexts/BranchContext', () => ({ useBranch: () => ({ branchId: 'b1', branchName: 'Main', isOverall: false }) }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'u1' } }), useOptionalAuth: () => ({ profile: { id: 'u1' } }) }));
const methods = [{ name: 'Cash' }, { name: 'Esewa' }];
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => ({ orgId: 'o1', paymentMethods: methods }) }));
import NewPackagePanel from './NewPackagePanel';
import { clearPickerData } from '../../../../lib/pickerData';
import { pickNewCustomer } from '../../../../components/ui/customerPickTestkit';

beforeEach(() => { clearPickerData(); window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }); vi.clearAllMocks(); });
afterEach(cleanup);
// The first row is REST (as in checkout) until staff click into it; they type the amount of the rows they add.
const setSecond = (v) => fireEvent.change(screen.getByLabelText('Amount 2'), { target: { value: v } });
const typeFirst = (v) => { const r = screen.queryByLabelText(/amount, rest/); if (r) fireEvent.click(r); fireEvent.change(screen.getByLabelText('Amount 1'), { target: { value: v } }); };
const primary = () => screen.getAllByRole('button').find((b) => b.textContent.startsWith('Issue'));

describe('NewPackagePanel split payment', () => {
  it('submit stays disabled until the tenders add up to Paid, then sends both tenders', async () => {
    render(<NewPackagePanel userRole="manager" onClose={() => {}} onIssued={() => {}} />);
    await screen.findByText('Package type');
    await pickNewCustomer('pkg-cust', { name: 'Sita Rai', phone: '9841234567' });
    await waitFor(() => expect(document.getElementById('pkg-paid').value).toBe('15000'));
    await waitFor(() => expect(primary().disabled).toBe(false)); // one method follows Paid
    fireEvent.click(screen.getByText('Split across methods'));
    fireEvent.click(screen.getByRole('option', { name: /Esewa/ }));
    setSecond('10000');
    await waitFor(() => expect(primary().disabled).toBe(false)); // the first row is REST: 5,000
    typeFirst('4000');
    await waitFor(() => expect(primary().disabled).toBe(true)); // short
    setSecond('12000');
    await waitFor(() => expect(primary().disabled).toBe(true)); // over
    typeFirst('5000'); setSecond('10000');
    await waitFor(() => expect(primary().disabled).toBe(false));
    fireEvent.click(primary());
    expect(await screen.findByText(/Collect NPR 15,000 by Cash \+ Esewa\?/)).toBeTruthy(); // the shared check; nothing recorded yet
    expect(api.issuePackage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, collect' }));
    await waitFor(() => expect(api.issuePackage).toHaveBeenCalled());
    const arg = api.issuePackage.mock.calls[0][0];
    expect(arg.paidAmount).toBe(15000);
    expect(arg.customerId).toBe('c-new'); // a new customer is found-or-created, then the package carries its id
    expect(api.findOrCreateCustomer).toHaveBeenCalledWith(expect.objectContaining({ fullName: 'Sita Rai', phone: '+9779841234567' }));
    expect([arg.guestName, arg.guestInfo]).toEqual(['Sita Rai', '+9779841234567']);
    expect(arg.tenders.map((t) => [t.amount, t.paymentMode])).toEqual([[5000, 'Cash'], [10000, 'Esewa']]);
  }, 20000);
});

describe('NewPackagePanel customer (ZNLY-463)', () => {
  it('a picked customer sends its own id and is never re-resolved; guest info keeps their phone', async () => {
    api.fetchCustomersLightweight.mockResolvedValueOnce({ data: [{ id: 'a1', full_name: 'Anita Sharma', phone: '+9779841234523', email: null }] });
    render(<NewPackagePanel userRole="manager" onClose={() => {}} onIssued={() => {}} />);
    await screen.findByText('Package type');
    fireEvent.click(await screen.findByText('＋ Pick a customer'));
    fireEvent.change(screen.getByLabelText('Search customers'), { target: { value: 'Anita' } });
    fireEvent.click(await waitFor(() => { const el = document.querySelector('[data-pick-id="a1"]'); if (!el) throw new Error('no row'); return el; }));
    await waitFor(() => expect(primary().disabled).toBe(false));
    fireEvent.click(primary());
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, collect' }));
    await waitFor(() => expect(api.issuePackage).toHaveBeenCalled());
    const arg = api.issuePackage.mock.calls[0][0];
    expect([arg.customerId, arg.guestName, arg.guestInfo]).toEqual(['a1', 'Anita Sharma', '+9779841234523']);
    expect(api.findOrCreateCustomer).not.toHaveBeenCalled();
  }, 20000);
  it('Renew / Sell prefill with an id starts as that customer (Existing)', async () => {
    render(<NewPackagePanel userRole="manager" onClose={() => {}} onIssued={() => {}} initialCustomer={{ id: 'a1', full_name: 'Anita Sharma', phone: '+9779841234523' }} />);
    expect(await screen.findByText('Anita Sharma')).toBeTruthy();
    await waitFor(() => expect(primary().disabled).toBe(false));
  }, 20000);
});
