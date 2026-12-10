import { describe, it, expect } from 'vitest';
import { bookedPriceOf, priceVerdict, needsReason, scaleShares } from './lineEdit';

describe('bookedPriceOf', () => {
  it('uses the last edit only while nothing repriced the booking since', () => {
    expect(bookedPriceOf(2500, { new_base: 2500, booked_price: 1500 })).toBe(1500);
    expect(bookedPriceOf(1800, { new_base: 2500, booked_price: 1500 })).toBe(1800);
    expect(bookedPriceOf(1500, null)).toBe(1500);
  });
});

describe('priceVerdict', () => {
  const v = (price, role = 'staff', paid = 0) => priceVerdict({ booked: 1500, price, role, paid });
  it('same / up / down', () => {
    expect(v(1500).kind).toBe('same');
    expect(v(2500)).toEqual({ kind: 'up', diff: 1000 });
    expect(v(1000)).toMatchObject({ kind: 'down', diff: 500 });
  });
  it('staff may lower by 50% at most, a manager to 0', () => {
    expect(v(750).kind).toBe('down');
    expect(v(749)).toMatchObject({ kind: 'blocked', maxLower: 750, pct: 50 });
    expect(v(0, 'manager').kind).toBe('down');
    expect(v(0, 'admin').kind).toBe('down');
  });
  it('never below what is already paid', () => {
    expect(v(1000, 'manager', 1200)).toEqual({ kind: 'below_paid', paid: 1200 });
    expect(v(1300, 'manager', 1200).kind).toBe('down');
  });
  it('rejects junk', () => {
    expect(v('').kind).toBe('invalid');
    expect(v(-1).kind).toBe('invalid');
    expect(v(NaN).kind).toBe('invalid');
  });
});

describe('needsReason', () => {
  it('price change or override', () => {
    expect(needsReason({ kind: 'same' })).toBe(false);
    expect(needsReason({ kind: 'up' })).toBe(true);
    expect(needsReason({ kind: 'same', override: 'x' })).toBe(true);
  });
});

describe('scaleShares', () => {
  it('moves every share by the same % and adds up exactly', () => {
    expect(scaleShares([3500, 2500], 6000, 7200)).toEqual([4200, 3000]);
    const s = scaleShares([3500, 2500], 6000, 7001);
    expect(s).toEqual([4083.92, 2917.08]);
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(7001, 2);
  });
});
