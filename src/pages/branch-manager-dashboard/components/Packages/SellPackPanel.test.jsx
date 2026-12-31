// @vitest-environment jsdom
import React from 'react';
import { it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  fetchPackageTypes: vi.fn(async () => ({ data: [{ id: 't1', name: 'Morning', standard_price: 1000, default_sessions: 30, validity_days: 30, service_ids: ['s1'], service: { name: 'Morning Pilates' } }], error: null })),
  findOrCreateCustomer: vi.fn(async () => ({ data: { customerId: 'c9' }, error: null })), issuePackage: vi.fn(async () => ({ data: { id: 'k1', customer_id: 'c9' }, error: null })),
}));
vi.mock('../../../../services/api', async (orig) => ({ ...(await orig()), ...api }));
vi.mock('../../../../contexts/BranchContext', () => ({ useBranch: () => ({ branchId: 'b1', isOverall: false }) }));
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => ({ orgId: 'o1', requireCustomerPhone: false }) }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'admin' } }) }));
vi.mock('../../../../lib/pickerData', async (orig) => ({ ...(await orig()), usePickerList: () => ({ data: [], ready: true }) }));
import SellPackPanel from './SellPackPanel';
import { buyerOf, soldTo } from '../calendar/classPeople';

window.matchMedia ||= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
afterEach(cleanup);

it('a new customer keeps email and gender from the booking to the sale and back', async () => {
  const booking = { kind: 'new', customer: null, name: 'Sunil Lamsal', dial: '+977', phone: '9853435521', email: 'sunil@example.test', walkIn: false, label: '', gender: 'male' };
  const onIssued = vi.fn();
  render(<SellPackPanel forService="s1" initialCustomer={buyerOf(booking)} onClose={() => {}} onIssued={onIssued} />);
  expect(screen.getByPlaceholderText('name@email.com').value).toBe('sunil@example.test');
  fireEvent.click(await screen.findByLabelText('Take payment now'));
  fireEvent.click(screen.getByRole('button', { name: /^Sell · / }));
  await waitFor(() => expect(onIssued).toHaveBeenCalled());
  expect(api.findOrCreateCustomer.mock.calls[0][0]).toMatchObject({ email: 'sunil@example.test', gender: 'male' });
  const [issued, , buyer] = onIssued.mock.calls[0];
  expect(soldTo(issued, buyer)).toMatchObject({ kind: 'existing', name: 'Sunil Lamsal', customer: { id: 'c9', phone: '+9779853435521', email: 'sunil@example.test', gender: 'male' } });
});

it('a walk-in starts the sale empty', () => expect(buyerOf({ kind: null, walkIn: true, label: 'Ram' })).toBe(null));
