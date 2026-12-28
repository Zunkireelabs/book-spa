// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({
  getPaymentMethodQrs: vi.fn(async () => ({ data: {} })),
  fetchPackageTypes: vi.fn(), createPackageType: vi.fn(), updatePackageType: vi.fn(), saveClassPackType: vi.fn(), fetchClassTypes: vi.fn(),
  fetchServicesForManagement: vi.fn(async () => ({ data: [] })), issuePackage: vi.fn(),
  fetchCustomersLightweight: vi.fn(async () => ({ data: [] })), fetchRecentCustomerIds: vi.fn(async () => ({ data: [] })),
  collectPackPayment: vi.fn(), fetchPackPayments: vi.fn(), fetchPackages: vi.fn(), fetchPackage: vi.fn(), fetchPackageRedemptions: vi.fn(async () => ({ data: [] })), adminCorrectPackageSessions: vi.fn(),
}));
vi.mock('../../../../services/api', () => api);
vi.mock('../../../../contexts/BranchContext', () => ({ useBranch: () => ({ branchId: 'b1', branchName: 'Main', isOverall: false }) }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'admin' } }), useOptionalAuth: () => ({ profile: { id: 'u1', role: 'admin' } }) }));
const org = vi.hoisted(() => ({ orgId: 'o1', orgName: 'ZZ Studio', industryType: 'fitness', paymentMethods: [{ name: 'Cash' }, { name: 'Esewa' }] }));
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => org }));
vi.mock('../../../../components/ui/Bill/BillActions', () => ({ BillDocBody: ({ state }) => <div>{state.bill.number} {state.bill.dateWord}</div>, PrintMenu: () => null }));

import NewPackagePanel from './NewPackagePanel';
import PackageTypePanel from './PackageTypePanel';
import PackagesPage from './PackagesPage';
import { Bill } from '../../../../components/ui/Bill/Bill';
import { getVisibleTabs, getAreaForView } from '../Area/areaTabsRegistry';
import { PackPayments, TakePackPayment, packBill } from './packPayments';

let wide = false;
beforeEach(() => { wide = false; org.industryType = 'fitness'; window.matchMedia = (q) => ({ matches: wide, media: q, addEventListener() {}, removeEventListener() {} }); vi.clearAllMocks(); });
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
  const pickService = async (name) => { fireEvent.click(await screen.findByRole('button', { name: /Pick a private session/ })); fireEvent.click(await screen.findByRole('radio', { name })); };
  const change = (id, value) => fireEvent.change(document.getElementById(id), { target: { value } });
  it('for a private session: one session, saved as an ordinary package', async () => {
    api.fetchClassTypes.mockResolvedValue({ data: [{ id: 's1', name: 'Spin', is_active: true }] });
    api.fetchServicesForManagement.mockResolvedValue({ data: [{ id: 'p1', name: 'Private Pilates', is_active: true, price_npr: 2000, duration_minutes: 60 }] });
    api.createPackageType.mockResolvedValue({ data: { id: 'new', name: 'Five private' }, error: null });
    const onSaved = vi.fn();
    render(<PackageTypePanel onClose={() => {}} onSaved={onSaved} />);
    fireEvent.click(await screen.findByLabelText('Spin'));
    change('pt-name', 'Five private'); change('pt-sessions', '5'); change('pt-price', '9000'); change('pt-days', '60');
    fireEvent.click(btn('Private session'));
    expect(screen.queryByText('Works for')).toBeNull();
    expect(['pt-name', 'pt-sessions', 'pt-price', 'pt-days'].map((id) => document.getElementById(id).value)).toEqual(['Five private', '5', '9000', '60']);
    expect(btn('Create pack').disabled).toBe(true);
    expect(api.fetchServicesForManagement).toHaveBeenCalledWith(); // without includeClasses it never returns a class type (apiClassTypes.test.js)
    await pickService('Private Pilates');
    change('pt-price', '');
    expect(btn('Create pack').disabled).toBe(true);
    change('pt-price', '9000'); change('pt-sessions', '');
    expect(btn('Create pack').disabled).toBe(true);
    change('pt-sessions', '5');
    fireEvent.click(btn('Create pack'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ id: 'new', name: 'Five private' }, true));
    expect(api.createPackageType).toHaveBeenCalledWith({ orgId: 'o1', name: 'Five private', serviceId: 'p1', defaultSessions: '5', standardPrice: '9000', validityDays: '60' });
    expect(api.saveClassPackType).not.toHaveBeenCalled();
    fireEvent.click(btn('Group classes'));
    expect((await screen.findByLabelText('Spin')).checked).toBe(false);
  });
  it('editing keeps the kind and does not ask for it', async () => {
    api.fetchServicesForManagement.mockResolvedValue({ data: [{ id: 'p1', name: 'Private Pilates', is_active: true, price_npr: 2000, duration_minutes: 60 }] });
    api.updatePackageType.mockResolvedValue({ data: { id: 't', name: 'Private' }, error: null });
    render(<PackageTypePanel type={{ id: 't', name: 'Private', service_id: 'p1', default_sessions: 5, standard_price: 9000, validity_days: 90, is_active: true }} onClose={() => {}} onSaved={() => {}} />);
    expect(await screen.findByText('Edit pack')).toBeTruthy();
    expect(screen.queryByText('Pack for')).toBeNull();
    expect(screen.queryByText('Works for')).toBeNull();
    fireEvent.click(btn('Save'));
    await waitFor(() => expect(api.updatePackageType).toHaveBeenCalledWith(expect.objectContaining({ id: 't', serviceId: 'p1' })));
  });
  it('a spa keeps its form and words, with no choice', async () => {
    org.industryType = 'spa';
    render(<PackageTypePanel onClose={() => {}} onSaved={() => {}} />);
    expect(await screen.findByText('New package type')).toBeTruthy();
    expect(btn('Create package type')).toBeTruthy();
    expect(screen.getByText('Leave empty to set it when selling.')).toBeTruthy();
    expect(screen.queryByText('Pack for')).toBeNull();
    expect(api.fetchClassTypes).not.toHaveBeenCalled();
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
  it('its "+ New type" makes class packs only; selling from the page asks which kind', async () => {
    api.fetchPackageTypes.mockResolvedValue({ data: [] });
    api.fetchClassTypes.mockResolvedValue({ data: [{ id: 's2', name: 'Yoga', is_active: true }] });
    const { unmount } = render(<NewPackagePanel userRole="admin" forService="s2" onClose={() => {}} onIssued={() => {}} />);
    fireEvent.click(await screen.findByText('+ New type'));
    expect(await screen.findByLabelText('Yoga')).toBeTruthy();
    expect(screen.queryByText('Pack for')).toBeNull();
    unmount();
    render(<NewPackagePanel userRole="admin" onClose={() => {}} onIssued={() => {}} />);
    fireEvent.click(await screen.findByText('+ New type'));
    expect(await screen.findByText('Pack for')).toBeTruthy();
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
    expect(packBill({ ...pkg, packageTypeName: 'Five private', sessionsTotal: 5, serviceIds: null }, payments, { name: 'ZZ Studio' }).lines[0].service).toBe('Five private · 5 sessions');
  });
});

describe('a pack with what was owed cleared', () => {
  const off = { ...pkg, dueAmount: 0, dueCleared: 3500 };
  const payments = [{ id: 'a', mode: 'Cash', amount: 3500, at: '2026-12-01T05:00:00Z', by: 'Mina' }];
  it('payments and receipt say so and ask for nothing', async () => {
    api.fetchPackPayments.mockResolvedValue({ data: payments, error: null });
    render(<PackPayments pkg={off} />);
    const box = await screen.findByRole('region', { name: 'Payments from Sita Rai' });
    expect(box.textContent).toMatch(/NPR 3,500 cleared, not paid/);
    expect(box.textContent).not.toMatch(/Left to pay|Nothing left/);
    const bill = packBill(off, payments, { name: 'ZZ Studio' });
    expect(bill).toMatchObject({ total: 7000, paidTotal: 3500, stillToPay: 0, status: { kind: 'cleared', amount: 3500 } });
    const { container } = render(<Bill bill={bill} />);
    expect(container.querySelector('.chip').textContent).toBe('NPR 3,500 cleared');
    expect(container.textContent).toMatch(/Cleared, not paid/);
    expect(container.textContent).not.toMatch(/[Ss]till to pay/);
  });
});

describe('the page', () => {
  const sold = { ...pkg, id: 'priv', packageTypeId: 't1', packageTypeName: 'Five private', serviceIds: null, serviceId: 'p1', serviceName: 'Private Pilates', sessionsTotal: 5, sessionsRemaining: 5, sessionsUsed: 0, status: 'unused',
    expiryDate: '2099-01-01', branchId: 'b1', customerId: 'c1', issuedByName: 'Mina', paymentMethod: 'Cash' };
  const open = async (view = 'packages', packages = [sold], extra = '') => {
    wide = true;
    api.fetchPackages.mockResolvedValue({ data: packages, error: null });
    api.fetchPackage.mockResolvedValue({ data: packages[0] || sold, error: null });
    api.fetchPackageTypes.mockResolvedValue({ data: [{ id: 't1', name: 'Five private', service_id: 'p1', service: { id: 'p1', name: 'Private Pilates' }, default_sessions: 5, standard_price: 9000, validity_days: 30, is_active: true }], error: null });
    render(<MemoryRouter initialEntries={[`/zz/dashboard?view=${view}${extra}`]}><Routes><Route path="/:orgSlug/dashboard" element={<PackagesPage view={view} branchId="b1" />} /></Routes></MemoryRouter>);
    await screen.findAllByText(packages.length ? 'Five private' : /No pack/);
  };
  const oldWords = /package|guest/i;

  it('a private pack with money left: take payment in the list and in the panel, which still books', async () => {
    await open('packages', [sold], '&open=priv');
    expect(within(document.querySelector('[data-package-id="priv"]')).getByRole('button', { name: 'Take payment' })).toBeTruthy();
    const panel = (await screen.findByText('Book next session')).closest('[role="dialog"], aside') || document.body;
    expect(within(panel).getAllByRole('button', { name: 'Take payment' }).length).toBeGreaterThan(0);
    expect(within(panel).getByRole('button', { name: 'Payments' })).toBeTruthy();
    expect(document.querySelector('[data-sessions-left]').textContent).toBe('5of 5 sessions left');
    fireEvent.click(within(document.querySelector('[data-package-id="priv"]')).getByRole('button', { name: 'Take payment' }));
    expect(document.getElementById('pack-paid').value).toBe('3500');
  });
  it('a course with what was owed cleared: nothing to pay in the list or the panel', async () => {
    await open('packages', [{ ...sold, dueAmount: 0, dueCleared: 1500 }], '&open=priv');
    expect(await screen.findByText('NPR 1,500 cleared')).toBeTruthy();
    expect(screen.getByText('Cleared, not paid')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/to pay|to collect|Left to pay/);
    expect(screen.queryByRole('button', { name: 'Take payment' })).toBeNull();
  });
  it('fitness words on both tabs and when empty', async () => {
    await open();
    expect(screen.getByRole('heading', { name: 'Packs' })).toBeTruthy();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Customer packs1', 'Pack types1']);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Customer', 'Pack', 'Classes', 'Valid until', 'Paid', 'Status', 'Actions']);
    expect(document.body.textContent).toMatch(/5 classes left/);
    expect(document.body.textContent).not.toMatch(oldWords);
    cleanup(); await open('packages', []);
    expect(screen.getByText('No packs sold yet')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(oldWords);
    cleanup(); await open('package-overview');
    expect(btn('New pack')).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Pack', 'Classes', 'Price', 'Per class', 'Valid for', 'Customers', 'On sale', 'Actions']);
    expect(document.body.textContent).not.toMatch(oldWords);
  });
  it('a spa reads as before and cannot take a later payment', async () => {
    org.industryType = 'spa';
    await open('packages', [sold], '&open=priv');
    expect(screen.getByRole('heading', { name: 'Packages' })).toBeTruthy();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Guest packages1', 'Package types1']);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Guest', 'Package', 'Sessions', 'Valid until', 'Paid', 'Status', 'Actions']);
    expect(document.body.textContent).toMatch(/5 sessions left.*NPR 3,500 due on 1 package/);
    expect(await screen.findByText('Book next session')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Take payment' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Payments' })).toBeNull();
    expect(screen.getByText('Due · Hari')).toBeTruthy();
    expect(getVisibleTabs(getAreaForView('packages'), { role: 'admin' }).map((t) => t.label)).toEqual(['Guest packages', 'Package types']);
  });
});
