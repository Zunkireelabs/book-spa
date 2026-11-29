// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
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

beforeEach(() => { window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }); vi.clearAllMocks(); });
afterEach(cleanup);
const primary = () => screen.getAllByRole('button').find((b) => b.textContent.startsWith('Enroll'));

describe('EnrollMemberPanel split payment', () => {
  it('submit stays disabled until the tenders add up to the deposit', async () => {
    render(<EnrollMemberPanel onClose={() => {}} onEnrolled={() => {}} />);
    fireEvent.change(document.getElementById('enr-name'), { target: { value: 'Sita Rai' } });
    fireEvent.change(document.getElementById('enr-phone'), { target: { value: '9841234567' } });
    await screen.findByText(/Gold/);
    fireEvent.change(document.getElementById('enr-deposit'), { target: { value: '15000' } });
    await waitFor(() => expect(primary().disabled).toBe(false)); // one method follows the deposit
    fireEvent.click(screen.getByText('+ Add method'));
    fireEvent.change(screen.getByLabelText('Amount 1'), { target: { value: '5000' } });
    await waitFor(() => expect(primary().disabled).toBe(true));
    fireEvent.change(screen.getByLabelText('Amount 2'), { target: { value: '10000' } });
    await waitFor(() => expect(primary().disabled).toBe(false));
    fireEvent.change(screen.getByLabelText('Amount 2'), { target: { value: '12000' } });
    await waitFor(() => expect(primary().disabled).toBe(true));
  }, 20000);
  it('a covered split enrolls with both tenders', async () => {
    render(<EnrollMemberPanel onClose={() => {}} onEnrolled={() => {}} />);
    fireEvent.change(document.getElementById('enr-name'), { target: { value: 'Sita Rai' } });
    fireEvent.change(document.getElementById('enr-phone'), { target: { value: '9841234567' } });
    await screen.findByText(/Gold/);
    fireEvent.change(document.getElementById('enr-deposit'), { target: { value: '15000' } });
    fireEvent.click(screen.getByText('+ Add method'));
    fireEvent.change(screen.getByLabelText('Amount 1'), { target: { value: '5000' } });
    fireEvent.change(screen.getByLabelText('Amount 2'), { target: { value: '10000' } });
    await waitFor(() => expect(primary().disabled).toBe(false));
    fireEvent.click(primary());
    await waitFor(() => expect(api.enrollMember).toHaveBeenCalled());
    const arg = api.enrollMember.mock.calls[0][0];
    expect(arg.initialDeposit).toBe(15000);
    expect(arg.tenders.map((t) => t.amount)).toEqual([5000, 10000]);
  }, 20000);
});
