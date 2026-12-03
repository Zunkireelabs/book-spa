import { describe, it, expect } from 'vitest';
import { amt, money, soldTable, methodTable, bridgeTerms, closedInfo, dailyStats, salesSelected, salesStats, paymentCards, payTag, payMethod, rowTarget, dailyCsv } from './salesView';

const DAY = {
  sales: 4070, prepaid_sold: 2000, money_in: 15520, refunds_paid: 350, taken: 15170, cash_expected: 9000,
  lines: [
    { key: 'service', qty: 2, refund_qty: 1, gross: 2200, refund: 0, amount: 2200 },
    { key: 'addon', qty: 0, refund_qty: 0, gross: 0, refund: 0, amount: 0 },
    { key: 'noshow', qty: 1, refund_qty: 0, gross: 250, refund: 0, amount: 250 },
    { key: 'latecancel', qty: 1, refund_qty: 0, gross: 400, refund: 0, amount: 400 },
  ],
  prepaid: [{ key: 'voucher', qty: 2, free_qty: 1, amount: 2000 }],
  by_method: [{ mode: 'Cash', collected: 9350, refunds: 350, net: 9000 }, { mode: 'MobileBanking', collected: 6170, refunds: 0, net: 6170 }],
  paid_from_prepaid: { total: 1600, by: { membership: 1000, voucher: 600, package: 0, other: 0 } },
  tips: { amount: 700, count: 2 },
  bridge: { not_paid: 100, overpaid: 0, paid_before: 0, earlier: 0, advance: 3100, other: 0, refunds: 0, refunded_delivered: 0, refunded_products: 0, use: 1600 },
};

describe('money format', () => {
  it('always shows paise, with Indian grouping', () => {
    expect(amt(49500.1)).toBe('49,500.10');
    expect(money(7000)).toBe('NPR 7,000.00');
    expect(amt('x')).toBe('0.00');
  });
});

describe('soldTable', () => {
  it('hides empty lines but counts them, and shows them on request', () => {
    const t = soldTable(DAY);
    expect(t.rows.map((r) => r.key)).toEqual(['service', 'noshow', 'latecancel']);
    expect(t.hidden).toBe(1);
    expect(soldTable(DAY, true).rows).toHaveLength(4);
    expect(t.qty).toBe(4);
    expect(t.total).toBe(4070);
    expect(t.prepaidRows[0]).toMatchObject({ label: 'Vouchers', free_qty: 1 });
  });
  it('knows an empty day', () => {
    expect(soldTable({ lines: [{ key: 'service', qty: 0, gross: 0, refund: 0 }], prepaid: [], money_in: 0 }).nothing).toBe(true);
    expect(soldTable(DAY).nothing).toBe(false);
  });
});

describe('methodTable', () => {
  it('labels methods and scales the share to the biggest', () => {
    const m = methodTable(DAY);
    expect(m.rows.map((r) => r.label)).toEqual(['Cash', 'Mobile banking']);
    expect(m.rows[0].share).toBe(100);
    expect(m.taken).toBe(15170);
  });
});

describe('bridgeTerms', () => {
  it('lists only terms with money, signed, starting with sales', () => {
    const t = bridgeTerms(DAY);
    expect(t[0]).toMatchObject({ label: 'sales', sign: '' });
    expect(t.map((x) => x.label)).toEqual(['sales', 'prepaid sold', "prepaid used on today's visits", 'not paid yet', 'advances for upcoming bookings']);
  });
  it('turns negative net refunds into "paid above the booking price"', () => {
    const t = bridgeTerms({ sales: 100, bridge: { overpaid: 20, refunds: 0, refunded_delivered: 0 } });
    expect(t.at(-1)).toMatchObject({ label: 'paid above the booking price', sign: '+', value: '20.00' });
  });
});

describe('closedInfo (ZNLY-234)', () => {
  it('is null on an open day', () => { expect(closedInfo(DAY)).toBeNull(); });
  it('shows taken at close and the change after it on a closed day', () => {
    const c = closedInfo({ ...DAY, closed_by: 'Sami', at_close: { by_method: { Cash: 9000 }, refunds: 0, closed_at: '2026-12-03T15:20:00Z' }, after_close: { amount: 100, cash: 100 } });
    expect(c).toMatchObject({ by: 'Sami', takenAtClose: 9000 });
    expect(c.changed).toBeCloseTo(c.takenNow - 9000);
    expect(dailyStats(DAY, c).in.hint).toContain('Taken at close');
  });
});

describe('cards', () => {
  it('daily stats say what each number is', () => {
    const s = dailyStats(DAY, null);
    expect(s.sales.count).toBe('NPR 4,070.00');
    expect(s.in.hint).toContain('after 350.00 refunded');
    expect(s.prepaid.hint).toContain('2 sold');
  });
  it('the Total sales card is lit for a bill-status filter, Prepaid for Prepaid only', () => {
    expect(salesSelected([])).toBeNull();
    expect(salesSelected(['Prepaid'])).toBe('prepaid');
    expect(salesSelected(['Completed', 'No-show fee', 'Late-cancel fee', 'Part refunded', 'Refunded'])).toBe('sales');
    expect(salesSelected(['Completed'])).toBeNull();
    expect(salesSelected(['Completed', 'Refunded'])).toBeNull();
    expect(salesSelected(['Completed', 'Prepaid'])).toBeNull();
    expect(salesStats({ sales: 1, count: 3, bills: 2, prepaid_count: 1 }).count.hint).toBe('2 bills + 1 prepaid');
  });
  it('payment cards: money in, a card per method biggest first, prepaid, tips', () => {
    const c = paymentCards({ money_in: 100, collected: 120, refunds: 20, by_method: { Cash: 30, Card: 70 }, paid_from_prepaid: 5, tips: 7 });
    expect(c.segments.map((s) => s.label)).toEqual(['Money in', 'Card', 'Cash', 'Paid from prepaid', 'Tips']);
    expect(c.byId['m:Card']).toBe('Card');
  });
});

describe('rows', () => {
  it('tags what is not plain money in', () => {
    expect(payTag({ kind: 'tip' })).toBe('not in totals');
    expect(payTag({ kind: 'payment', prepaid: true })).toBe('prepaid · not money in');
    expect(payTag({ kind: 'payment', advance: true })).toContain('advance');
    expect(payTag({ kind: 'payment' })).toBe('');
    expect(payMethod({ kind: 'refund' })).toBe('Refund');
  });
  it('a click opens the booking panel or the owning page; a stand-alone product opens nothing', () => {
    expect(rowTarget('service', 'b1')).toEqual({ type: 'booking', id: 'b1' });
    expect(rowTarget('voucher', 'v1')).toEqual({ type: 'page', view: 'vouchers', id: 'v1' });
    expect(rowTarget('product', 'p1')).toBeNull();
    expect(rowTarget('service', null)).toBeNull();
  });
  it('the daily CSV ends with the cash to have in the till', () => {
    const c = dailyCsv(DAY, '2026-12-03');
    expect(c.rows.at(-1)).toEqual(['Cash to have in the till', '2026-12-03', '', '', 9000]);
  });
});

import { stripCols } from './salesView';
describe('stripCols', () => {
  it('is as wide as the number of cards, never an empty boxed gap (max 6)', () => {
    expect(stripCols(3)).toBe('lg:grid-cols-3');
    expect(stripCols(6)).toBe('lg:grid-cols-6');
    expect(stripCols(9)).toBe('lg:grid-cols-6');
    expect(stripCols(0)).toBe('lg:grid-cols-1');
  });
});
