// @vitest-environment jsdom
import React, { useState } from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../services/api', () => ({ getPaymentMethodQrs: vi.fn(async () => ({ data: { eSewa: { url: 'http://qr.test/esewa.png' } } })) }));
import SplitPayment, { usePaymentQrs, splitPendingQr, splitPrimaryLabel } from './SplitPayment';
import { resolveTenders, splitReason, addSplitRow, restAmount } from '../../utils/splitTenders';

afterEach(cleanup);
const METHODS = ['Cash', 'eSewa', 'Khalti'];
let latest;
let latestQrs;
const Harness = ({ total, start = [{ paymentMode: 'Cash', amount: '' }] }) => {
  const [rows, setRows] = useState(start);
  latest = rows;
  const qrs = usePaymentQrs();
  latestQrs = qrs;
  return <SplitPayment rows={rows} onChange={setRows} total={total} paymentMethods={METHODS} qrs={qrs} idPrefix="t" />;
};
const pick = (name) => fireEvent.click(screen.getByRole('option', { name: new RegExp(name) }));

describe('SplitPayment', () => {
  it('starts as one row with the total and no amount box', () => {
    render(<Harness total={50000} />);
    expect(screen.queryByLabelText('Amount 1')).toBeNull();
    expect(screen.getByTestId('single-total').textContent).toContain('50,000');
    expect(resolveTenders(latest, 50000)).toEqual([{ amount: 50000, paymentMode: 'Cash' }]);
  });
  it('Split across methods adds a method-less row with its list open; the used method is marked', () => {
    render(<Harness total={50000} />);
    fireEvent.click(screen.getByText('Split across methods'));
    expect(screen.getByRole('listbox')).toBeTruthy();
    expect(screen.getByRole('option', { name: /Cash/ }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('in use')).toBeTruthy();
    expect(latest).toHaveLength(2);
    expect(latest[1].paymentMode).toBe('');
  });
  it('the FIRST row is REST (as in checkout): staff type the new row and the first row takes the difference', () => {
    render(<Harness total={50000} />);
    fireEvent.click(screen.getByText('Split across methods'));
    pick('eSewa');
    expect(latest.map((r) => r.amount)).toEqual(['50000', '']);
    fireEvent.change(screen.getByLabelText('Amount 2'), { target: { value: '30000' } });
    expect(latest.map((r) => r.amount)).toEqual(['20000', '30000']);
    expect(screen.getByLabelText(/Cash amount, rest/)).toBeTruthy();
    expect(screen.getByTestId('left-to-pay').textContent).toContain('Fully covered');
    expect(splitReason(latest, 50000)).toBe('');
  });
  it('a new row\'s amount box takes focus once its method is picked', async () => {
    render(<Harness total={50000} />);
    fireEvent.click(screen.getByText('Split across methods'));
    pick('eSewa');
    await new Promise((r) => requestAnimationFrame(r));
    expect(document.activeElement).toBe(screen.getByLabelText('Amount 2'));
  });
  it('typing into the REST row turns REST off; over the total it reports the overage and REST never goes negative', () => {
    render(<Harness total={50000} />);
    fireEvent.click(screen.getByText('Split across methods'));
    pick('eSewa');
    fireEvent.change(screen.getByLabelText('Amount 2'), { target: { value: '70000' } });
    expect(latest[0].amount).toBe('0');
    expect(screen.getByTestId('left-to-pay').textContent).toContain('Over by NPR 20,000');
    expect(splitReason(latest, 50000)).toBe('20,000 over the total');
    fireEvent.click(screen.getByLabelText(/amount, rest/));
    fireEvent.change(screen.getByLabelText('Amount 1'), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText('Amount 2'), { target: { value: '30000' } });
    expect(latest.map((r) => r.amount)).toEqual(['1000', '30000']); // REST is off: nothing re-balances
    expect(screen.getByTestId('left-to-pay').textContent).toContain('19,000 left');
  });
  it('closing the list without a choice drops the new row; removing back to one row follows the total again', () => {
    render(<Harness total={50000} />);
    fireEvent.click(screen.getByText('Split across methods'));
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(latest).toEqual([{ paymentMode: 'Cash', amount: '' }]);
    fireEvent.click(screen.getByText('Split across methods'));
    pick('Khalti');
    fireEvent.click(screen.getByLabelText('Remove Khalti'));
    expect(latest).toEqual([{ paymentMode: 'Cash', amount: '' }]);
  });
});

describe('SplitPayment QR step (checkout wording)', () => {
  it('a lone QR method: the card says "confirm it below", has no confirm button, never gates, and the primary reads Confirm NPR X received', async () => {
    render(<Harness total={50000} start={[{ paymentMode: 'eSewa', amount: '' }]} />);
    await screen.findByTestId('qr-card');
    expect(screen.getByText(/confirm it below/)).toBeTruthy();
    expect(screen.queryByText(/Confirm NPR 50,000 received/)).toBeNull();
    expect(splitPendingQr(latest, latestQrs, 50000)).toEqual([]);
    expect(splitPrimaryLabel(latest, latestQrs, 50000, 'Enroll')).toBe('Confirm NPR 50,000 received');
    expect(splitPrimaryLabel([{ paymentMode: 'Cash', amount: '' }], latestQrs, 50000, 'Enroll')).toBe('Enroll');
  });
  it('in a split the row has its own "Confirm NPR X received", the footer waits until it is pressed', async () => {
    render(<Harness total={50000} />);
    fireEvent.click(screen.getByText('Split across methods'));
    pick('eSewa');
    fireEvent.change(screen.getByLabelText('Amount 2'), { target: { value: '30000' } });
    await waitFor(() => expect(screen.getByLabelText('Show eSewa QR')).toBeTruthy());
    expect(splitReason(latest, 50000, splitPendingQr(latest, latestQrs, 50000))).toBe('Confirm the eSewa payment');
    expect(screen.getByTestId('qr-status').textContent).toContain('Not confirmed yet');
    fireEvent.click(screen.getByLabelText('Show eSewa QR'));
    fireEvent.click(screen.getByText(/Confirm NPR 30,000 received/));
    expect(screen.getByTestId('qr-received')).toBeTruthy();
    expect(splitReason(latest, 50000, splitPendingQr(latest, latestQrs, 50000))).toBe('');
  });
});

describe('split helpers', () => {
  it('rounds to paisa and never over-pays: REST = total - others, floored at 0', () => {
    const rows = [{ paymentMode: 'Cash', amount: '' }, { paymentMode: 'eSewa', amount: '20000.333' }];
    expect(restAmount(rows, 35280.5, 0)).toBe(15280.17);
    expect(restAmount([{ paymentMode: 'Cash', amount: '' }, { paymentMode: 'eSewa', amount: '40000' }], 35280, 0)).toBe(0);
  });
  it('a further method is prefilled with what is left, empty when covered', () => {
    const two = [{ paymentMode: 'Cash', amount: '20000' }, { paymentMode: 'eSewa', amount: '10000' }];
    expect(addSplitRow(two, 50000)[2].amount).toBe('20000');
    expect(addSplitRow(two, 30000)[2].amount).toBe('');
  });
  it('the footer reason waits for a method on every row and for pending QR confirmations', () => {
    expect(splitReason([{ paymentMode: 'Cash', amount: '10' }, { paymentMode: '', amount: '' }], 10)).toBe('Choose a method for the new row');
    expect(splitReason([{ paymentMode: 'eSewa', amount: '10' }], 10, [0])).toBe('Confirm the eSewa payment');
  });
});
