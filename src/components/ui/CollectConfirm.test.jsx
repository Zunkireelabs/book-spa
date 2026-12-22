// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { useCollectConfirm, methodsWords, tenderWords } from './CollectConfirm';

afterEach(cleanup);
const Form = ({ amount = 1500, methods = 'Cash', skip = false, blocked = false, run }) => {
  const c = useCollectConfirm({ amount, methods, skip, blocked, run });
  return <><button onClick={c.ask}>Pay</button>{c.node}</>;
};

describe('the shared "Collect NPR x by <method>?" check', () => {
  it('asks first with the amount and method; nothing runs until "Yes, collect"', () => {
    const run = vi.fn();
    render(<Form run={run} />);
    fireEvent.click(screen.getByText('Pay'));
    expect(screen.getByRole('alertdialog', { name: 'Confirm payment' })).toBeTruthy();
    expect(screen.getByText('Collect NPR 1,500 by Cash?')).toBeTruthy();
    expect(screen.getByText('Check the method is right. Nothing is recorded until you confirm.')).toBeTruthy();
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, collect' }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
  it('Cancel records nothing and closes', () => {
    const run = vi.fn();
    render(<Form run={run} />);
    fireEvent.click(screen.getByText('Pay'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(run).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
  it('nothing taken, a lone QR method, or a form that is still blocked: no question, the form answers itself', () => {
    for (const p of [{ amount: 0 }, { skip: true }, { blocked: true }]) {
      const run = vi.fn();
      render(<Form run={run} {...p} />);
      fireEvent.click(screen.getByText('Pay'));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(run).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });
  it('names the methods the way Checkout does, only rows that take money', () => {
    const pm = [{ name: 'Cash' }, { name: 'Esewa' }];
    expect(methodsWords([{ paymentMode: 'Cash', amount: 5000 }, { paymentMode: 'Esewa', amount: 10000 }, { paymentMode: 'Cash', amount: 0 }], pm)).toBe('Cash + Esewa');
    expect(tenderWords({ paymentMode: 'Membership' }, pm)).toBe('Membership wallet');
    expect(tenderWords({ paymentMode: 'VoucherWallet', voucherLabel: 'V-12' }, pm)).toBe('Voucher V-12');
  });
});
