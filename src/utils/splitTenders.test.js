import { describe, it, expect } from 'vitest';
import { resolveTenders, tenderRemaining, tenderReason, toRpcTenders, assertTendersCover, firstLeafValue, round2 } from './splitTenders';

const row = (amount, paymentMode) => ({ amount, paymentMode });

describe('splitTenders', () => {
  it('a single row follows the total', () => {
    expect(resolveTenders([row('', 'Cash')], 15000)).toEqual([{ amount: 15000, paymentMode: 'Cash' }]);
    expect(tenderRemaining([row('', 'Cash')], 15000)).toBe(0);
    expect(tenderReason([row('', 'Cash')], 15000)).toBe('');
  });
  it('a single row with no total resolves to nothing and asks for nothing', () => {
    expect(resolveTenders([row('', 'Cash')], 0)).toEqual([]);
    expect(tenderReason([row('', 'Cash')], 0)).toBe('');
  });
  it('multiple rows must sum to the total', () => {
    const rows = [row('5000', 'Cash'), row('10000', 'Esewa')];
    expect(tenderRemaining(rows, 15000)).toBe(0);
    expect(tenderReason(rows, 15000)).toBe('');
    expect(tenderReason([row('5000', 'Cash'), row('', 'Esewa')], 15000)).toBe('Collect 10,000 more');
    expect(tenderReason([row('9000', 'Cash'), row('7000', 'Esewa')], 15000)).toBe('1,000 over the total');
  });
  it('ignores blank/zero rows and rounds to 2dp without float drift', () => {
    expect(resolveTenders([row('0.1', 'Cash'), row('0.2', 'Esewa'), row('', 'Card')], 0.3)).toHaveLength(2);
    expect(tenderRemaining([row('0.1', 'Cash'), row('0.2', 'Esewa')], 0.3)).toBe(0);
    expect(round2('10.005')).toBe(10.01);
  });
  it('toRpcTenders: one tender is legacy-only, two or more send p_tenders', () => {
    expect(toRpcTenders([{ amount: 100, paymentMode: 'Cash' }])).toEqual({ mode: 'Cash', rpc: null });
    expect(toRpcTenders(undefined)).toEqual({ mode: null, rpc: null });
    expect(toRpcTenders([{ amount: 5000, paymentMode: 'Cash' }, { amount: 10000, paymentMode: 'Esewa' }]))
      .toEqual({ mode: 'Cash', rpc: [{ amount: 5000, payment_mode: 'Cash' }, { amount: 10000, payment_mode: 'Esewa' }] });
  });
  it('assertTendersCover throws on a mismatch only', () => {
    expect(() => assertTendersCover([{ amount: 5000, paymentMode: 'Cash' }, { amount: 10000, paymentMode: 'Esewa' }], 15000)).not.toThrow();
    expect(() => assertTendersCover([{ amount: 5000, paymentMode: 'Cash' }], 15000)).toThrow(/add up/);
    expect(() => assertTendersCover(undefined, 15000)).not.toThrow();
  });
  it('firstLeafValue skips groups for their first sub-method', () => {
    expect(firstLeafValue([{ value: 'Card', subMethods: [{ value: 'Visa' }] }])).toBe('Visa');
    expect(firstLeafValue([{ value: 'Cash' }])).toBe('Cash');
    expect(firstLeafValue([])).toBeUndefined();
  });
});
