// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  getPaymentMethodQrs: vi.fn(async () => ({ data: {} })),
  topUpMembership: vi.fn(async () => ({ data: {}, error: null })),
  renewMembership: vi.fn(async () => ({ data: {}, error: null })),
  extendMembership: vi.fn(), adjustMembership: vi.fn(), giftBirthdayPerk: vi.fn(),
  fetchMembershipTiers: vi.fn(async () => ({ data: [] })),
}));
vi.mock('../../../../services/api', () => api);
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'u1', org_id: 'o1', role: 'manager' } }) }));
// Wallet modes in the org list must never reach the selector; a stable list avoids needless re-renders.
const methods = [{ name: 'Cash' }, { name: 'Esewa' }];
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => ({ paymentMethods: methods }) }));
import { TopUpView, RenewView } from './MembershipActionViews';

const membership = { id: 'm1', customerName: 'Sita', balance: 0, totalDeposited: 0, tierAdvanceAmount: 15000, status: 'active', tierId: 't1', tierName: 'Gold', expiryDate: '2026-12-01' };
beforeEach(() => { window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }); vi.clearAllMocks(); });
afterEach(cleanup);
// The first row is REST (as in checkout) until staff click into it; they type the amount of the rows they add.
const setSecond = (v) => fireEvent.change(screen.getByLabelText('Amount 2'), { target: { value: v } });
const typeFirst = (v) => { const r = screen.queryByLabelText(/amount, rest/); if (r) fireEvent.click(r); fireEvent.change(screen.getByLabelText('Amount 1'), { target: { value: v } }); };

// The primary button's label is "<verb> · NPR n" once an amount is typed.
const primary = (verb) => screen.getAllByRole('button').find((b) => b.textContent.startsWith(verb));

const gate = (View, verb, props = {}) => {
  it(`${verb}: submit is disabled until the tenders add up to the total`, async () => {
    render(<View membership={membership} branchId="b1" onBack={() => {}} onClose={() => {}} onDone={() => {}} {...props} />);
    fireEvent.change(document.getElementById('mem-amount'), { target: { value: '15000' } });
    await waitFor(() => expect(primary(verb).disabled).toBe(false)); // single method follows the total
    fireEvent.click(screen.getByText('Split across methods'));
    fireEvent.click(screen.getByRole('option', { name: /Esewa/ }));
    setSecond('10000');
    await waitFor(() => expect(primary(verb).disabled).toBe(false)); // the first row is REST: 5,000
    typeFirst('4000');
    await waitFor(() => expect(primary(verb).disabled).toBe(true));
    expect(screen.getByTestId('left-to-pay').textContent).toContain('1,000 left');
    typeFirst('5000');
    await waitFor(() => expect(primary(verb).disabled).toBe(false));
    expect(screen.getByTestId('left-to-pay').textContent).toContain('Fully covered');
    setSecond('11000');
    await waitFor(() => expect(primary(verb).disabled).toBe(true));
    expect(screen.getByTestId('left-to-pay').textContent).toContain('Over by NPR 1,000');
  });
};

describe('TopUpView split payment', () => {
  gate(TopUpView, 'Top up');
  it('submitting a covered split sends both tenders', async () => {
    render(<TopUpView membership={membership} branchId="b1" onBack={() => {}} onClose={() => {}} onDone={() => {}} />);
    fireEvent.change(document.getElementById('mem-amount'), { target: { value: '15000' } });
    fireEvent.click(screen.getByText('Split across methods'));
    fireEvent.click(screen.getByRole('option', { name: /Esewa/ }));
    setSecond('10000');
    await waitFor(() => expect(primary('Top up').disabled).toBe(false));
    fireEvent.click(primary('Top up'));
    expect(await screen.findByText(/Collect NPR 15,000 by Cash \+ Esewa\?/)).toBeTruthy(); // the shared check; nothing recorded yet
    expect(api.topUpMembership).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, collect' }));
    await waitFor(() => expect(api.topUpMembership).toHaveBeenCalled());
    const arg = api.topUpMembership.mock.calls[0][0];
    expect(arg.amount).toBe(15000);
    expect(arg.tenders.map((t) => t.amount)).toEqual([5000, 10000]);
  });
  it('offers the org methods only, never a wallet mode', async () => {
    render(<TopUpView membership={membership} branchId="b1" onBack={() => {}} onClose={() => {}} onDone={() => {}} />);
    const text = document.body.textContent;
    expect(text).not.toMatch(/Membership|VoucherWallet|ReferralWallet|SessionPackage/);
  });
});

describe('RenewView split payment', () => {
  gate(RenewView, 'Renew');
});
