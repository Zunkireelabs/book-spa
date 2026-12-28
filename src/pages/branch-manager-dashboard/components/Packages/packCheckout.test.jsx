// @vitest-environment jsdom
import React from 'react';
import { it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ fetchPackage: vi.fn(), collectPackPayment: vi.fn(), fetchPackPayments: vi.fn() }));
const modal = vi.hoisted(() => ({ props: null }));
vi.mock('../../../../services/api', () => api);
vi.mock('../../../../components/ui/PaymentModal', () => ({ default: (props) => { modal.props = props; return null; } }));
import { PackCheckout } from './packPayments';

const pkg = { id: 'k1', guestName: 'Sita Rai', packageTypeName: 'Ten classes', sessionsTotal: 10, serviceIds: ['s1'], finalAmount: 7000, paidAmount: 3000, dueCleared: 500, dueAmount: 3500, dueHolderName: null };
const pay = (amount, dueHolderName = '') => modal.props.onConfirm({ tenders: [{ amount, paymentMode: 'Cash' }], dueHolderName });
beforeEach(() => { modal.props = null; vi.clearAllMocks(); api.fetchPackage.mockResolvedValue({ data: pkg, error: null }); });
afterEach(cleanup);

it('charges only what is left, and tells the caller whether money was taken', async () => {
  const onClose = vi.fn();
  render(<PackCheckout packageId="k1" onClose={onClose} />);
  await waitFor(() => expect(modal.props).toBeTruthy());
  const { booking } = modal.props;
  expect(booking.finalAmount - booking.amountPaid).toBe(3500);
  modal.props.onClose();
  expect(onClose).toHaveBeenLastCalledWith(false);
  api.collectPackPayment.mockResolvedValue({ data: {}, error: null });
  await pay(1000, 'Hari');
  expect(api.collectPackPayment).toHaveBeenCalledWith({ packageId: 'k1', tenders: [{ amount: 1000, payment_mode: 'Cash' }], dueHolder: 'Hari', requestId: expect.any(String) });
  modal.props.onClose();
  expect(onClose).toHaveBeenLastCalledWith(true);
});

it('a retry keeps its request id, so the money is never taken twice; another amount is a new payment', async () => {
  api.collectPackPayment.mockResolvedValue({ data: null, error: { message: 'No connection' } });
  render(<PackCheckout packageId="k1" onClose={() => {}} />);
  await waitFor(() => expect(modal.props).toBeTruthy());
  expect((await pay(3500)).error.message).toBe('No connection');
  await pay(3500); await pay(3000, 'Hari');
  const ids = api.collectPackPayment.mock.calls.map((c) => c[0].requestId);
  expect(ids[1]).toBe(ids[0]);
  expect(ids[2]).not.toBe(ids[0]);
});
