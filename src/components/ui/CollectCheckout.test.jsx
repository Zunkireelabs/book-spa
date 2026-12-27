// @vitest-environment jsdom
// The one checkout host of the Collect panel and the fitness class screens. PaymentModal is replaced by its props.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react';

const api = vi.hoisted(() => ({
  recordPayment: vi.fn(), recordBundledAllocationsDetailed: vi.fn(), assertPricesCurrent: vi.fn(), fetchPayMoney: vi.fn(), withFreshMoney: vi.fn((b) => b),
  checkoutWithProducts: vi.fn(), recordTip: vi.fn(),
}));
vi.mock('../../services/api', () => api);
const modal = vi.hoisted(() => ({ props: null }));
vi.mock('./PaymentModal', () => ({ default: (props) => { modal.props = props; return <button type="button" onClick={() => props.onClose({ paid: true })}>Done</button>; } }));

import CollectCheckout from './CollectCheckout';
import CollectPanel from './CollectPanel';

const spot = { bookingId: 'b1', bookingNumber: 'BK-1', branchId: 'br1', finalAmount: 800, amountPaid: 0, serviceName: 'Mat Pilates' };
const older = { bookingId: 'b0', bookingNumber: 'BK-0', branchId: 'br1', finalAmount: 450, amountPaid: 0, amountDue: 450, serviceName: 'Yoga', date: '2026-12-01' };
const cash = (amount) => [{ amount, paymentMode: 'Cash' }];
const pay = (over) => act(() => modal.props.onConfirm({ tenders: cash(800), productTenders: [], products: [], additionalAllocations: [], tipSplits: [], notes: '', dueHolderName: '', ...over }));

beforeEach(() => {
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  Object.values(api).forEach((f) => f.mockClear());
  api.recordPayment.mockResolvedValue({ error: null });
  api.recordBundledAllocationsDetailed.mockResolvedValue([]);
  api.assertPricesCurrent.mockResolvedValue(null);
  api.checkoutWithProducts.mockResolvedValue({ data: { sales: [{ id: 's1' }], productsTotal: 500, productPayments: [] }, error: null });
});
afterEach(cleanup);

describe('CollectCheckout', () => {
  const open = (over = {}) => {
    const on = { onNotice: vi.fn(), onChanged: vi.fn(), onClose: vi.fn() };
    render(<CollectCheckout primary={spot} others={[older]} offered customerName="Asha Rai" branchId="br1" dueHolderSuggestions={['Asha Rai']} {...on} {...over} />);
    return on;
  };
  it('offers older unpaid visits without ticking them, and has no price or team pencil', () => {
    open();
    expect(modal.props.additionalBookings).toEqual([]);
    expect(modal.props.addOnCandidates).toEqual([older]);
    expect(modal.props.lineEdit).toBeNull();
    expect(modal.props.dueHolderSuggestions).toEqual(['Asha Rai']);
    expect(modal.props.savesProducts).toBe(true);
  });
  it('half now, the rest left as due with a responsible person', async () => {
    const on = open();
    await pay({ tenders: cash(400), dueHolderName: 'Asha Rai', expectedFinals: { b1: 800 } });
    expect(api.recordPayment).toHaveBeenCalledWith(expect.objectContaining({ bookingId: 'b1', tenders: cash(400), dueHolderName: 'Asha Rai', expectedFinal: 800 }));
    expect(on.onNotice).toHaveBeenCalledWith('Payment recorded for Asha Rai.');
    expect(on.onChanged).toHaveBeenCalled();
  });
  it('an older class ticked in the checkout is paid with it', async () => {
    open();
    const additionalAllocations = [{ bookingId: 'b0', tenders: cash(450) }];
    await pay({ additionalAllocations });
    expect(api.recordBundledAllocationsDetailed).toHaveBeenCalledWith(expect.objectContaining({ allocations: additionalAllocations, bookings: [older] }));
  });
  it('products on the bill are saved', async () => {
    open();
    await pay({ products: [{ variantId: 'v1', qty: 1 }], productTenders: cash(500) });
    expect(api.checkoutWithProducts).toHaveBeenCalledWith(expect.objectContaining({ bookingId: 'b1', products: [{ variantId: 'v1', qty: 1 }] }));
    expect(api.recordPayment).not.toHaveBeenCalled();
  });
  it('a changed price stops the payment; a failed one is returned', async () => {
    open();
    api.assertPricesCurrent.mockResolvedValue({ error: { code: 'PRICE_CHANGED' } });
    let r; await act(async () => { r = await modal.props.onConfirm({ tenders: cash(800), products: [], tipSplits: [] }); });
    expect(r.error.code).toBe('PRICE_CHANGED');
    expect(api.recordPayment).not.toHaveBeenCalled();
    api.assertPricesCurrent.mockResolvedValue(null);
    api.recordPayment.mockResolvedValue({ error: { message: 'no' } });
    await act(async () => { r = await modal.props.onConfirm({ tenders: cash(800), products: [], tipSplits: [] }); });
    expect(r.error.message).toBe('no');
    expect(api.recordBundledAllocationsDetailed).not.toHaveBeenCalled();
  });
});

describe('CollectPanel after sharing its submit code', () => {
  it('pays every ticked booking, keeps the pencil, and goes back once paid', async () => {
    const onBack = vi.fn();
    const onNotice = vi.fn();
    render(<CollectPanel customer={{ fullName: 'Asha Rai' }} owed={[{ ...spot, amountDue: 800, date: '2026-12-02' }, older]} branchId="br1" onBack={onBack} onClose={() => {}} onNotice={onNotice} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /^Collect/ }));
    expect(modal.props.additionalBookings.map((b) => b.bookingId)).toEqual(['b0']);
    expect(modal.props.addOnCandidates).toBeNull();
    expect(modal.props.lineEdit).toBeTruthy();
    expect(modal.props.booking).toMatchObject({ bookingId: 'b1', booking_number: 'BK-1', finalAmount: 800 });
    api.recordBundledAllocationsDetailed.mockResolvedValue([{ bookingId: 'b0', text: 'BK-0' }]);
    await pay({ additionalAllocations: [{ bookingId: 'b0', tenders: cash(450) }] });
    expect(onNotice.mock.calls[0][0]).toMatch(/^Payment recorded for BK-1.*BK-0/);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onBack).toHaveBeenCalled();
  });
});
