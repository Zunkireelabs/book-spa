import { describe, it, expect } from 'vitest';
import { computeChange, quickCashOptions, buildReceiptText, buildWhatsAppUrl, receiptStatus, withNotRecorded, notRecordedNotice } from './checkoutReceipt';

describe('receiptStatus', () => {
  const r = { total: 3000, leftover: 0, bookingNumber: 'BK-1', extraCount: 0 };
  it('says fully paid only when nothing is left', () => {
    expect(receiptStatus(r)).toEqual({ due: false, text: 'BK-1 is fully paid' });
    expect(receiptStatus({ ...r, extraCount: 1 }).text).toBe('BK-1 + 1 more are fully paid');
  });
  it('part payment: paid amount and the balance still to pay', () => {
    expect(receiptStatus({ ...r, leftover: 349 })).toEqual({ due: true, text: 'Paid NPR 3,000 · NPR 349 still to pay' });
    // a service still waiting for confirmation: never "fully paid"
    expect(receiptStatus({ ...r, waiting: 99 })).toEqual({ due: true, text: 'Paid NPR 3,000 · NPR 99 waiting for confirmation' });
    expect(receiptStatus({ ...r, leftover: 349, waiting: 99 }).text).toBe('Paid NPR 3,000 · NPR 349 still to pay · NPR 99 waiting for confirmation');
  });
});

describe('computeChange', () => {
  it('returns the difference when received exceeds the cash amount', () => {
    expect(computeChange('1500', '1000')).toBe(500);
    expect(computeChange(1000.5, 999.25)).toBe(1.25);
  });
  it('is null when nothing/too little/exactly the amount was received', () => {
    expect(computeChange('', 1000)).toBeNull();
    expect(computeChange('900', 1000)).toBeNull();
    expect(computeChange('1000', 1000)).toBeNull();
    expect(computeChange('abc', 1000)).toBeNull();
  });
});

describe('quickCashOptions', () => {
  it('offers the next convenient notes strictly above the cash amount', () => {
    expect(quickCashOptions(4200)).toEqual([4500, 5000, 10000]);
    expect(quickCashOptions(5000)).toEqual([5500, 6000, 10000]);
    expect(quickCashOptions(1800)).toEqual([2000, 5000, 10000]);
    expect(quickCashOptions(12300)).toEqual([12500, 13000, 15000]);
  });
  it('accepts string and fractional amounts', () => {
    expect(quickCashOptions('4999.5')).toEqual([5000, 10000]);
  });
  it('is empty when there is no cash to collect', () => {
    expect(quickCashOptions(0)).toEqual([]);
    expect(quickCashOptions('')).toEqual([]);
    expect(quickCashOptions(-100)).toEqual([]);
  });
});

const receipt = {
  orgName: 'Nuad', branchName: 'Lazimpat', dateLabel: '16 Oct 2026', guestName: 'Anjali', bookingNumber: 'BK-1',
  lines: [{ label: 'Deep Tissue', amount: 3500 }, { label: 'Gold member 15%', amount: -500, sub: true }],
  tenders: [{ label: 'Cash', amount: 1000, detail: 'received 1,500, change 500' }],
  total: 3000, leftover: 0, tipTotal: 200,
};

describe('buildReceiptText', () => {
  it('summarises the payment, with the tip as a separate line', () => {
    const t = buildReceiptText(receipt);
    expect(t).toContain('Payment received: NPR 3,000');
    expect(t).toContain('Paid by Cash: NPR 1,000');
    expect(t).toContain('Tip (separate): NPR 200');
    expect(t).not.toContain('Still to pay');
  });
  it('shows the balance still due', () => {
    expect(buildReceiptText({ ...receipt, leftover: 800 })).toContain('Still to pay: NPR 800');
  });
});

describe('buildWhatsAppUrl', () => {
  it('builds a wa.me link with the E.164 digits and an encoded message', () => {
    expect(buildWhatsAppUrl('9841234567', 'Hi there')).toBe('https://wa.me/9779841234567?text=Hi%20there');
    expect(buildWhatsAppUrl('+15551234567', 'x')).toBe('https://wa.me/15551234567?text=x');
  });
  it('is null without a phone', () => {
    expect(buildWhatsAppUrl('', 'x')).toBeNull();
    expect(buildWhatsAppUrl(null, 'x')).toBeNull();
  });
});


describe('receipt with products (V26)', () => {
  const base = { orgName: 'Nuad', branchName: 'Lazimpat', total: 3840, leftover: 0, bookingNumber: 'BK-1', lines: [{ label: 'Massage', amount: 1540 }], tenders: [{ label: 'Membership wallet', amount: 1540 }],
    products: { lines: [{ label: 'Lavender Oil · 500 ml', qty: 1, amount: 900 }, { label: 'Herbal Balm', qty: 2, amount: 1400 }], tenders: [{ label: 'Cash', amount: 2300 }] } };
  it('the WhatsApp text lists the products and how they were paid', () => {
    const t = buildReceiptText(base);
    expect(t).toContain('Products:');
    expect(t).toContain('Herbal Balm × 2: NPR 1,400');
    expect(t).toContain('Paid by Cash: NPR 2,300');
  });
  it('no products: unchanged', () => {
    expect(buildReceiptText({ ...base, products: null })).not.toContain('Products:');
  });
});

describe('withNotRecorded (ZNLY-691)', () => {
  const base = { total: 150, leftover: 0, bookingNumber: 'BK-1', extraCount: 1 };
  const missed = [{ bookingId: 'b2', bookingNumber: 'BK-2', amount: 50, reason: 'wallet short' }];
  it('quotes the CURRENT balance of the unsaved booking, not the refused amount', () => {
    const r = withNotRecorded(base, [{ ...missed[0], amount: 500 }], { b2: 700 });
    expect(r.leftover).toBe(700);
    expect(receiptStatus(r).text).toMatch(/NPR 700 still to pay/);
  });
  it('a failed balance read says so and adds nothing to what is still to pay', () => {
    const r = withNotRecorded(base, missed, null);
    expect(r.leftover).toBe(0);
    const t = receiptStatus(r).text;
    expect(t).toMatch(/NPR 50 not recorded, current balance could not be checked/);
    expect(t).not.toMatch(/still to pay/);
    expect(buildReceiptText(r)).toMatch(/Not recorded: BK-2 NPR 50/);
    expect(buildReceiptText(r)).toMatch(/Current balance not checked/);
  });
  it('the shared text names the refused booking even when the balance WAS read (no balance warning then)', () => {
    const t = buildReceiptText(withNotRecorded(base, missed, { b2: 50 }));
    expect(t).toMatch(/Not recorded: BK-2 NPR 50/);
    expect(t).not.toMatch(/balance not checked/);
    expect(buildReceiptText(base)).not.toMatch(/Not recorded/);
  });
  it('an unsaved booking\'s pre-submit shortfall is replaced by its current balance, not added to it (owes 100: Cash 40 saved, Membership 10 refused, 50 left)', () => {
    const r = withNotRecorded({ ...base, leftover: 50 }, [{ bookingId: 'b1', bookingNumber: 'BK-1', amount: 10 }], { b1: 60 }, { b1: 50 });
    expect(r.leftover).toBe(60);
    expect(receiptStatus(r).text).toMatch(/NPR 60 still to pay/);
    expect(withNotRecorded({ ...base, leftover: 50 }, [{ bookingId: 'b1', bookingNumber: 'BK-1', amount: 10 }], { b1: 60 }).leftover).toBe(110); // no shortfalls given: the old sum
  });
  it('money entered but never allocated is not paid and is still to pay (2 x 100: Cash 60 + Membership 90, Cash saves, Membership 40 refused)', () => {
    // entered 150 of 200 -> base leftover 50; the main booking got Cash 60 + Membership 40 (asked 100, saved 60), the extra booking got nothing; Membership 50 was never sent
    const r = withNotRecorded({ ...base, total: 150, leftover: 50 }, [{ bookingId: 'b1', bookingNumber: 'BK-1', amount: 40 }], { b1: 40 }, { b1: 0 }, 50);
    expect(r.total).toBe(60);
    expect(r.leftover).toBe(140);
    expect(receiptStatus(r).text).toMatch(/Paid NPR 60\./);
    expect(receiptStatus(r).text).toMatch(/NPR 140 still to pay/);
  });
  it('a booking missing from the balance read counts as unknown', () => {
    expect(withNotRecorded(base, missed, { other: 10 }).balanceUnknown).toBe(true);
  });
});

describe('unconfirmed membership payment (ZNLY-691)', () => {
  const base = { total: 3000, leftover: 500, bookingNumber: 'BK-1' };
  const fail = { bookingNumber: 'BK-2', amount: 700, text: 'BK-2 (NPR 700)' };
  const unc = { bookingNumber: 'BK-3', amount: 900, unconfirmed: true, text: 'Membership NPR 900' };
  it('receipt: definite failure only is unchanged', () => {
    const t = buildReceiptText({ ...base, notRecorded: [fail] });
    expect(t).toContain('Still to pay: NPR 500');
    expect(t).toContain('Not recorded: BK-2 NPR 700');
  });
  it('receipt: unconfirmed only never says unpaid', () => {
    const t = buildReceiptText({ ...base, notRecorded: [unc] });
    expect(t).not.toContain('Not recorded');
    expect(t).not.toContain('Still to pay');
    expect(t).toContain("Membership payment NPR 900: not yet confirmed. We'll confirm it with you.");
  });
  it('receipt: both', () => {
    const t = buildReceiptText({ ...base, notRecorded: [fail, unc] });
    expect(t).toContain('Not recorded: BK-2 NPR 700');
    expect(t).toContain('not yet confirmed');
    expect(t).not.toContain('Still to pay');
  });
  it('notice: none, failure, unconfirmed, both', () => {
    expect(notRecordedNotice([])).toBeNull();
    expect(notRecordedNotice([fail])).toBe(', but NOT recorded for: BK-2 (NPR 700). Those bookings still show as owed.');
    expect(notRecordedNotice([fail], 'Those')).toBe(', but NOT recorded for: BK-2 (NPR 700). Those still show as owed.');
    expect(notRecordedNotice([unc])).toBe('. Not confirmed: Membership NPR 900');
    expect(notRecordedNotice([fail, unc])).toBe(', but NOT recorded for: BK-2 (NPR 700). Those bookings still show as owed. Not confirmed: Membership NPR 900');
  });
});
