// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  getPaymentMethodQrs: vi.fn(async () => ({ data: {} })),
  fetchPackageTypes: vi.fn(), createPackageType: vi.fn(), updatePackageType: vi.fn(), saveClassPackType: vi.fn(), fetchClassTypes: vi.fn(),
  fetchServicesForManagement: vi.fn(async () => ({ data: [] })), issuePackage: vi.fn(),
  fetchCustomersLightweight: vi.fn(async () => ({ data: [] })), fetchRecentCustomerIds: vi.fn(async () => ({ data: [] })),
  collectPackPayment: vi.fn(), fetchPackPayments: vi.fn(),
}));
vi.mock('../../../../services/api', () => api);
vi.mock('../../../../contexts/BranchContext', () => ({ useBranch: () => ({ branchId: 'b1', branchName: 'Main', isOverall: false }) }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'admin' } }), useOptionalAuth: () => ({ profile: { id: 'u1', role: 'admin' } }) }));
const org = vi.hoisted(() => ({ orgId: 'o1', orgName: 'ZZ Studio', industryType: 'fitness', paymentMethods: [{ name: 'Cash' }, { name: 'Esewa' }] }));
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => org }));
vi.mock('../../../../components/ui/Bill/BillActions', () => ({ BillDocBody: ({ state }) => <div>{state.bill.number} {state.bill.dateWord}</div>, PrintMenu: () => null }));

import NewPackagePanel from './NewPackagePanel';
import PackageTypePanel from './PackageTypePanel';
import { PackPayments, TakePackPayment, packBill } from './packPayments';

beforeEach(() => { window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }); vi.clearAllMocks(); });
afterEach(cleanup);
const btn = (name) => screen.getByRole('button', { name });

const pkg = { id: 'ab12cd34-0000-0000-0000-000000000000', guestName: 'Sita Rai', packageTypeName: 'Ten classes', sessionsTotal: 10, issuedDate: '2026-12-01', baseAmount: 7000, finalAmount: 7000, discountAmount: 0,
  paidAmount: 3500, dueAmount: 3500, dueHolderName: 'Hari', branchName: 'Main', serviceIds: ['s1'] };

describe('a pack type', () => {
  it('works for several classes and needs classes and a price', async () => {
    api.fetchClassTypes.mockResolvedValue({ data: [{ id: 's2', name: 'Yoga', is_active: true }, { id: 's1', name: 'Spin', is_active: true }, { id: 's3', name: 'Old', is_active: false }] });
    api.saveClassPackType.mockResolvedValue({ data: 'new-id', error: null });
    const onSaved = vi.fn();
    render(<PackageTypePanel onClose={() => {}} onSaved={onSaved} />);
    fireEvent.click(await screen.findByLabelText('Yoga'));
    fireEvent.click(screen.getByLabelText('Spin'));
    expect(screen.queryByLabelText('Old')).toBeNull();
    fireEvent.change(document.getElementById('pt-name'), { target: { value: 'Ten classes' } });
    expect(btn('Create pack').disabled).toBe(true);
    fireEvent.change(document.getElementById('pt-sessions'), { target: { value: '10' } });
    fireEvent.change(document.getElementById('pt-price'), { target: { value: '7000' } });
    fireEvent.click(btn('Create pack'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ id: 'new-id', name: 'Ten classes' }, true));
    expect(api.saveClassPackType).toHaveBeenCalledWith(expect.objectContaining({ serviceIds: ['s1', 's2'], sessions: 10, price: 7000, days: 365, active: true }));
    expect(api.createPackageType).not.toHaveBeenCalled();
  });
  it('a package for one private service keeps its own form', async () => {
    render(<PackageTypePanel type={{ id: 't', name: 'Private', service_id: 'p1', validity_days: 90 }} onClose={() => {}} onSaved={() => {}} />);
    expect(await screen.findByText('Service')).toBeTruthy();
    expect(screen.queryByText('Works for')).toBeNull();
  });
});

describe('selling for one class', () => {
  it('offers only packs that work for it', async () => {
    api.fetchPackageTypes.mockResolvedValue({ data: [
      { id: 'p0', name: 'Private', service: { id: 'x', name: 'Private' }, standard_price: 1, validity_days: 30 },
      { id: 'p1', name: 'Spin only', service_ids: ['s1'], service: { id: null, name: 'Spin' }, standard_price: 1, validity_days: 30 },
      { id: 'p2', name: 'Yoga ten', service_ids: ['s2'], service: { id: null, name: 'Yoga' }, default_sessions: 10, standard_price: 9000, validity_days: 30 }] });
    render(<NewPackagePanel userRole="manager" forService="s2" initialCustomer={{ id: 'c1', full_name: 'Sita Rai', phone: '+9779841234567' }} onClose={() => {}} onIssued={() => {}} />);
    await waitFor(() => expect(document.getElementById('pkg-paid').value).toBe('9000'));
    expect(document.body.textContent).toMatch(/Yoga ten/);
    expect(document.body.textContent).not.toMatch(/Spin only/);
  });
});

describe('taking the rest', () => {
  const type = (v) => fireEvent.change(document.getElementById('pack-paid'), { target: { value: v } });
  it('starts at what is left, refuses more, and asks who settles a rest', async () => {
    api.collectPackPayment.mockResolvedValue({ data: {}, error: null });
    const onSaved = vi.fn();
    render(<TakePackPayment pkg={{ ...pkg, dueHolderName: null }} onClose={() => {}} onSaved={onSaved} />);
    expect(document.getElementById('pack-paid').value).toBe('3500');
    type('3600');
    expect(document.body.textContent).toMatch(/Only NPR 3,500 is left to pay/);
    type('1000');
    expect(document.body.textContent).toMatch(/Name who settles the rest/);
    fireEvent.change(document.getElementById('pack-due'), { target: { value: 'Hari' } });
    fireEvent.click(btn(/^Take NPR 1,000/));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.collectPackPayment).toHaveBeenCalledWith(expect.objectContaining({ packageId: pkg.id, dueHolder: 'Hari', tenders: [{ amount: 1000, payment_mode: 'Cash' }] }));
  });
  it('a retry keeps its request id; another amount is a new payment', async () => {
    api.collectPackPayment.mockResolvedValue({ data: null, error: { message: 'No connection' } });
    render(<TakePackPayment pkg={pkg} onClose={() => {}} onSaved={() => {}} />);
    const go = async (n) => { fireEvent.click(btn(/^Take NPR/)); await waitFor(() => expect(api.collectPackPayment).toHaveBeenCalledTimes(n)); await screen.findByText('No connection'); };
    await go(1); await go(2);
    type('3000');
    await go(3);
    const ids = api.collectPackPayment.mock.calls.map((c) => c[0].requestId);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
  });
});

describe('payments of a pack', () => {
  const payments = [{ id: 'a', mode: 'Cash', amount: 3000, at: '2026-12-01T05:00:00Z', by: 'Mina' }, { id: 'b', mode: 'Card', amount: 500, at: '2026-12-05T05:00:00Z', by: 'Ravi' }];
  it('lists who took each one, what is left, and opens the receipt', async () => {
    api.fetchPackPayments.mockResolvedValue({ data: payments, error: null });
    render(<PackPayments pkg={pkg} />);
    const box = await screen.findByRole('region', { name: 'Payments from Sita Rai' });
    expect(box.textContent).toMatch(/taken by Mina.*taken by Ravi.*Left to payNPR 3,500.*Responsible: Hari/);
    fireEvent.click(btn('View receipt'));
    expect(await screen.findByText('PKG-AB12CD34 Sold')).toBeTruthy();
  });
  it('the receipt adds up', () => {
    const bill = packBill(pkg, payments, { name: 'ZZ Studio' });
    expect(bill).toMatchObject({ title: 'Receipt', number: 'PKG-AB12CD34', total: 7000, paidTotal: 3500, stillToPay: 3500, dateLabel: '1 Dec 2026' });
    expect(bill.lines[0]).toMatchObject({ service: 'Ten classes · 10 classes', price: 7000 });
  });
});
