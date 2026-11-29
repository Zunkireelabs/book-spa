// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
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

beforeEach(() => { window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }); vi.clearAllMocks(); });
afterEach(cleanup);
const primary = () => screen.getAllByRole('button').find((b) => b.textContent.startsWith('Issue'));

describe('NewPackagePanel split payment', () => {
  it('submit stays disabled until the tenders add up to Paid, then sends both tenders', async () => {
    render(<NewPackagePanel userRole="manager" onClose={() => {}} onIssued={() => {}} />);
    await screen.findByText('Package type');
    fireEvent.change(document.getElementById('pkg-guest'), { target: { value: 'Sita Rai' } });
    await waitFor(() => expect(document.getElementById('pkg-paid').value).toBe('15000'));
    await waitFor(() => expect(primary().disabled).toBe(false)); // one method follows Paid
    fireEvent.click(screen.getByText('+ Add method'));
    fireEvent.change(screen.getByLabelText('Amount 1'), { target: { value: '5000' } });
    await waitFor(() => expect(primary().disabled).toBe(true));
    fireEvent.change(screen.getByLabelText('Amount 2'), { target: { value: '12000' } });
    await waitFor(() => expect(primary().disabled).toBe(true)); // over
    fireEvent.change(screen.getByLabelText('Amount 2'), { target: { value: '10000' } });
    await waitFor(() => expect(primary().disabled).toBe(false));
    fireEvent.click(primary());
    await waitFor(() => expect(api.issuePackage).toHaveBeenCalled());
    const arg = api.issuePackage.mock.calls[0][0];
    expect(arg.paidAmount).toBe(15000);
    expect(arg.tenders.map((t) => [t.amount, t.paymentMode])).toEqual([[5000, 'Cash'], [10000, 'Cash']]);
  }, 20000);
});
