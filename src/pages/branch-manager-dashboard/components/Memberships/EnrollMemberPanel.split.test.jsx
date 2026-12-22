// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({
  getPaymentMethodQrs: vi.fn(async () => ({ data: {} })),
  fetchMembershipTiers: vi.fn(async () => ({ data: [{ id: 't1', name: 'Gold', advance_amount: 15000, validity_days: 365 }] })),
  fetchCustomersLightweight: vi.fn(async () => ({ data: [] })),
  fetchRecentCustomerIds: vi.fn(async () => ({ data: [] })),
  findOrCreateCustomer: vi.fn(async () => ({ data: { customerId: 'c1' }, error: null })),
  enrollMember: vi.fn(async () => ({ data: { membershipId: 'm1' }, error: null })),
}));
vi.mock('../../../../services/api', () => api);
vi.mock('../../../../contexts/BranchContext', () => ({ useBranch: () => ({ branchId: 'b1' }) }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'u1', org_id: 'o1', role: 'manager' } }), useOptionalAuth: () => ({ profile: { id: 'u1', org_id: 'o1', role: 'manager' } }) }));
const methods = [{ name: 'Cash' }, { name: 'Esewa' }];
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => ({ paymentMethods: methods }) }));
import EnrollMemberPanel from './EnrollMemberPanel';
import { pickNewCustomer } from '../../../../components/ui/customerPickTestkit';

beforeEach(() => { window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }); vi.clearAllMocks(); });
afterEach(cleanup);
// The first row is REST (as in checkout) until staff click into it; they type the amount of the rows they add.
const setSecond = (v) => fireEvent.change(screen.getByLabelText('Amount 2'), { target: { value: v } });
const typeFirst = (v) => { const r = screen.queryByLabelText(/amount, rest/); if (r) fireEvent.click(r); fireEvent.change(screen.getByLabelText('Amount 1'), { target: { value: v } }); };
const primary = () => screen.getAllByRole('button').find((b) => b.textContent.startsWith('Enroll'));

describe('EnrollMemberPanel split payment', () => {
  it('submit stays disabled until the tenders add up to the deposit', async () => {
    render(<EnrollMemberPanel onClose={() => {}} onEnrolled={() => {}} />);
    await pickNewCustomer('enr-cust', { name: 'Sita Rai', phone: '9841234567' });
    await screen.findByText(/Gold/);
    fireEvent.change(document.getElementById('enr-deposit'), { target: { value: '15000' } });
    await waitFor(() => expect(primary().disabled).toBe(false)); // one method follows the deposit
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
  }, 20000);
  it('a covered split enrolls with both tenders', async () => {
    render(<EnrollMemberPanel onClose={() => {}} onEnrolled={() => {}} />);
    await pickNewCustomer('enr-cust', { name: 'Sita Rai', phone: '9841234567' });
    await screen.findByText(/Gold/);
    fireEvent.change(document.getElementById('enr-deposit'), { target: { value: '15000' } });
    fireEvent.click(screen.getByText('Split across methods'));
    fireEvent.click(screen.getByRole('option', { name: /Esewa/ }));
    setSecond('10000');
    await waitFor(() => expect(primary().disabled).toBe(false));
    fireEvent.click(primary());
    // the shared "Collect NPR x by <method>?" check (same part as Checkout): nothing is recorded until Yes
    expect(await screen.findByText(/Collect NPR 15,000 by Cash \+ Esewa\?/)).toBeTruthy();
    expect(api.enrollMember).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
    expect(api.enrollMember).not.toHaveBeenCalled();
    fireEvent.click(primary());
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, collect' }));
    await waitFor(() => expect(api.enrollMember).toHaveBeenCalled());
    const arg = api.enrollMember.mock.calls[0][0];
    expect(arg.initialDeposit).toBe(15000);
    expect(arg.tenders.map((t) => t.amount)).toEqual([5000, 10000]);
  }, 20000);
});
