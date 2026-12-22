// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

vi.mock('../../../../services/api', () => ({
  findOrCreateCustomer: vi.fn(async () => ({ data: { customerId: 'c-new', isNew: true }, error: null })),
  getPaymentMethodQrs: vi.fn(async () => ({ data: {} })),
  fetchVoucherTypes: vi.fn(async () => ({ data: [{ id: 't1', name: 'Massage 90', category: 'massage', standard_price: 2000, default_issue_kind: 'sold' }] })),
  issueVoucher: vi.fn(async () => ({ data: {}, error: null })),
  fetchMembershipForCustomer: vi.fn(async () => ({ data: null })),
  fetchCustomersLightweight: vi.fn(async () => ({ data: [] })),
  fetchRecentCustomerIds: vi.fn(async () => ({ data: [] })),
}));
vi.mock('../../../../contexts/BranchContext', () => ({ useBranch: () => ({ branchId: 'b1', branchName: 'Main', isOverall: false }) }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'u1' } }), useOptionalAuth: () => ({ profile: { id: 'u1' } }) }));
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => ({ paymentMethods: [] }) }));
import NewVoucherPanel from './NewVoucherPanel';
import { issueVoucher } from '../../../../services/api';
import { pickNewCustomer } from '../../../../components/ui/customerPickTestkit';

beforeEach(() => { window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }); });
afterEach(cleanup);

const fillBasics = async (phone = '') => {
  await screen.findByText('Voucher type');
  fireEvent.change(document.getElementById('vch-code'), { target: { value: 'B-001' } });
  await pickNewCustomer('vch-for', { name: 'Sita Rai', phone });
};

describe('NewVoucherPanel phone (PhoneField)', () => {
  it('renders a PhoneField; an invalid typed number shows the reason under it and is the footer reason', async () => {
    render(<NewVoucherPanel userRole="manager" onClose={() => {}} onIssued={() => {}} />);
    await fillBasics('98000');
    await waitFor(() => expect(screen.getAllByText(/isn't valid for Nepal/).length).toBeGreaterThanOrEqual(2)); // under the field + footer
  });
  it('a valid number is not blocked on the phone', async () => {
    render(<NewVoucherPanel userRole="manager" onClose={() => {}} onIssued={() => {}} />);
    await fillBasics('9841234567');
    expect(screen.queryByText(/isn't valid for Nepal/)).toBeNull();
  });
});

describe('NewVoucherPanel "Collect NPR x by <method>?" (shared with Checkout)', () => {
  it('a sold voucher asks first; Cancel records nothing; Yes issues it', async () => {
    render(<NewVoucherPanel userRole="manager" onClose={() => {}} onIssued={() => {}} />);
    await fillBasics('9841234567');
    const sell = () => screen.getAllByRole('button').find((b) => /^Sell/.test(b.textContent.trim()));
    await waitFor(() => expect(sell().disabled).toBe(false));
    fireEvent.click(sell());
    const dlg = await screen.findByRole('alertdialog', { name: 'Confirm payment' });
    expect(within(dlg).getByText(/^Collect NPR 2,000 by /)).toBeTruthy();
    expect(issueVoucher).not.toHaveBeenCalled();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(issueVoucher).not.toHaveBeenCalled();
    fireEvent.click(sell());
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, collect' }));
    await waitFor(() => expect(issueVoucher).toHaveBeenCalledTimes(1));
  }, 20000);
});
