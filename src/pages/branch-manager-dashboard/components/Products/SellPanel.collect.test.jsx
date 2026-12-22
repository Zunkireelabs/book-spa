// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({
  sellProduct: vi.fn(async () => ({ data: {}, error: null })),
  fetchProductSellers: vi.fn(async () => ({ data: [{ id: 's1', name: 'Sita' }] })),
  fetchGuestVisitsToday: vi.fn(async () => ({ data: [] })),
  adjustProductStock: vi.fn(), transferProductStock: vi.fn(),
}));
vi.mock('../../../../services/api', () => api);
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => ({ paymentMethods: [{ name: 'Cash' }, { name: 'Esewa' }] }) }));
vi.mock('../../../../hooks/useIndustry', () => ({ useIndustry: () => ({}) }));
// Stand-ins for the pickers: this test is about the check before the money is recorded, not about the pickers.
vi.mock('../../../../components/ui/CustomSelect', () => ({ default: ({ onChange, placeholder }) => <button onClick={() => onChange('s1')}>{placeholder}</button> }));
vi.mock('../../../../components/ui/PaymentMethodSelector', () => ({ default: ({ onChange, value }) => <button onClick={() => onChange('Cash')}>{value ? `Method: ${value}` : 'Select a payment method'}</button> }));
vi.mock('../../../../components/ui/CustomerAutocomplete', () => ({ default: () => <input aria-label="Customer" /> }));
import { SellPanel } from './ProductActionPanels';

beforeEach(() => { window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }); vi.clearAllMocks(); });
afterEach(cleanup);

const product = { id: 'p1', name: 'Argan oil', trackStock: false, variants: [{ id: 'v1', name: '', price: 800, active: true }] };

describe('SellPanel: "Collect NPR x by <method>?" (shared with Checkout)', () => {
  it('asks first; Cancel records nothing; Yes records the sale', async () => {
    render(<SellPanel product={product} branchId="b1" branchName="Main" onClose={() => {}} onDone={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Choose who sold it' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select a payment method' }));
    const sell = () => screen.getAllByRole('button').find((b) => /^Sell · /.test(b.textContent.trim()));
    await waitFor(() => expect(sell().disabled).toBe(false));
    fireEvent.click(sell());
    const dlg = await screen.findByRole('alertdialog', { name: 'Confirm payment' });
    expect(within(dlg).getByText('Collect NPR 800 by Cash?')).toBeTruthy();
    expect(api.sellProduct).not.toHaveBeenCalled();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(api.sellProduct).not.toHaveBeenCalled();
    fireEvent.click(sell());
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, collect' }));
    await waitFor(() => expect(api.sellProduct).toHaveBeenCalledTimes(1));
    expect(api.sellProduct.mock.calls[0][0]).toMatchObject({ variantId: 'v1', quantity: 1, paymentMode: 'Cash' });
  });
});
