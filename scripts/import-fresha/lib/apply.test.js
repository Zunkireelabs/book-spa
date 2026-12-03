import { describe, it, expect } from 'vitest';
import { kindsOf, skipReason, fieldPatch, addMin, splitInvoice } from './apply.js';

// stored booking as the 22 Nov import left it, and the Fresha line for the same appointment (made-up rows)
const stored = (o = {}) => ({ status: 'Confirmed', base_amount: '1500.00', discount_amount: '0.00', date: '2026-11-25', start_time: '10:00:00', dur: 60, th: 'Rupa L.', sv: 'Brow Lamination', ...o });
const line = (o = {}) => ({ ref: 'A1', status: 'Confirmed', price: 150000, discount: 0, date: '2026-11-25', time: '10:00:00', duration: 60, staff: 'Rupa L.', service: 'Brow Lamination', ...o });
const sv = { id: 's1', name: 'Brow Lamination', category: 'Brows' };
const ctx = (o = {}) => ({ e: stored(), l: line(), edited: false, foreignPay: false, hasPay: false, invPaid: false, ...o });
// what the DB looks like once the patch + status were applied (so a second run sees no difference)
const after = (l) => { const f = fieldPatch(l, { sv: { ...sv, name: l.service }, thId: 't1', thName: l.staff, adminId: 'a' }); return { status: l.status, base_amount: f.base_amount, discount_amount: f.discount_amount, date: f.date, start_time: f.start_time, dur: f.service_duration_snapshot, th: f.therapist_name_snapshot, sv: f.service_name_snapshot }; };

describe('apply changes', () => {
  it('status-only change: one kind, safe to apply', () => {
    const l = line({ status: 'Completed' });
    expect(kindsOf(stored(), l)).toEqual(['status']);
    expect(skipReason(ctx({ l }))).toBeNull();
  });
  it('status + price change: both listed, patch carries the Fresha price and final amount', () => {
    const l = line({ status: 'Completed', price: 140000, discount: 10000 });
    expect(kindsOf(stored(), l)).toEqual(['status', 'price', 'discount']);
    const f = fieldPatch(l, { sv, thId: 't1', thName: 'Rupa L.', adminId: 'a' });
    expect([f.base_amount, f.discount_amount, f.final_amount, f.discount_status]).toEqual([1400, 100, 1300, 'approved']);
  });
  it('date and time change keeps Fresha\'s duration (end = start + Fresha minutes, not the menu\'s)', () => {
    const l = line({ date: '2026-11-27', time: '14:30:00', duration: 75 });
    expect(kindsOf(stored(), l)).toEqual(['date', 'time', 'duration']);
    const f = fieldPatch(l, { sv, thId: 't1', thName: 'Rupa L.', adminId: 'a' });
    expect([f.date, f.start_time, f.end_time, f.service_duration_snapshot]).toEqual(['2026-11-27', '14:30:00', '15:45:00', 75]);
  });
  it('staff and service changes are detected too', () => {
    expect(kindsOf(stored(), line({ staff: 'Maya G.', service: 'Lash Lift' }))).toEqual(['staff', 'service']);
  });
  it('guard: a row edited in Zennly (audit), with a Zennly payment, or not Confirmed is skipped with a reason', () => {
    const l = line({ status: 'Completed' });
    expect(skipReason(ctx({ l, edited: true }))).toMatch(/edited in Zennly/);
    expect(skipReason(ctx({ l, foreignPay: true }))).toMatch(/payment was recorded in Zennly/);
    expect(skipReason(ctx({ l, e: stored({ status: 'In-Progress' }) }))).toMatch(/In-Progress/);
    expect(skipReason(ctx({ l, e: stored({ status: 'Completed' }) }))).toMatch(/already Completed/);
  });
  it('Cancelled or No Show in Fresha with money attached is skipped, without money it is applied', () => {
    expect(skipReason(ctx({ l: line({ status: 'Cancelled' }), hasPay: true }))).toMatch(/Cancelled in Fresha but money/);
    expect(skipReason(ctx({ l: line({ status: 'No Show' }), invPaid: true }))).toMatch(/No Show in Fresha but money/);
    expect(skipReason(ctx({ l: line({ status: 'Cancelled' }) }))).toBeNull();
  });
  it('kept by owner wins over everything and is listed with its reason', () => {
    expect(skipReason(ctx({ l: line({ status: 'Cancelled' }), kept: true }))).toMatch(/kept by owner/);
  });
  it('second run: after applying, nothing differs (writes 0)', () => {
    const l = line({ status: 'Completed', price: 140000, discount: 10000, date: '2026-11-27', time: '14:30:00', duration: 75, staff: 'Maya G.', service: 'Lash Lift' });
    expect(kindsOf(stored(), l).length).toBe(8);
    expect(kindsOf(after(l), l)).toEqual([]);
  });
  it('ZNLY-478: a Completed booking may get a price/discount correction only; locked or any other change stays refused', () => {
    const e = stored({ status: 'Completed', discount_amount: '174.50' }); const l = line({ status: 'Completed', discount: 0 });
    expect(skipReason(ctx({ e, l, kinds: kindsOf(e, l) }))).toBeNull();
    expect(skipReason(ctx({ e, l, kinds: kindsOf(e, l), locked: true }))).toMatch(/day is closed/);
    expect(skipReason(ctx({ e, l, kinds: kindsOf(e, l), edited: true }))).toMatch(/edited in Zennly/);
    const l2 = line({ status: 'Completed', discount: 0, time: '11:00:00' });
    expect(skipReason(ctx({ e, l: l2, kinds: kindsOf(e, l2) }))).toMatch(/already Completed/);
  });
});

describe('splitInvoice (ZNLY-478, paisa, nothing rounded or lost)', () => {
  const P = (no, amount) => ({ no, amount, type: 'Sale', mode: 'Cash', stamp: { date: '2026-11-13', time: '10:00:00' } });
  const L = (price, discount = 0) => ({ price, discount });
  it('fills appointments, then the extra, exact', () => {
    const s = splitInvoice({ lines: [L(34900), L(50000)], extra: 459000, gross: 543900, tips: 0, payments: [P('p1', 543900)] });
    expect(s.parts.map((x) => [x.slot, x.amount])).toEqual([[0, 34900], [1, 50000], ['extra', 459000]]); expect(s.orphan).toEqual([]);
  });
  it('part paid: appointment first, the rest of the money on the extra, the unpaid part stays unpaid', () => {
    const s = splitInvoice({ lines: [L(34900)], extra: 140000, gross: 174900, tips: 0, payments: [P('p1', 170000)] });
    expect(s.parts.map((x) => [x.slot, x.amount])).toEqual([[0, 34900], ['extra', 135100]]);
  });
  it('discounted lines take exactly their final price; a tip is only what was paid above gross; no paisa lost across payments', () => {
    const s = splitInvoice({ lines: [L(59900, 5990), L(34900, 3490)], extra: 0, gross: 85320, tips: 1000, payments: [P('p1', 50001), P('p2', 36319)] });
    expect(s.parts.reduce((a, x) => a + x.amount, 0) + s.tip).toBe(86320); expect(s.tip).toBe(1000);
    expect(s.parts.filter((x) => x.slot === 0).reduce((a, x) => a + x.amount, 0)).toBe(53910);
  });
  it('money above the bill total is orphan, never pushed onto a booking', () => {
    const s = splitInvoice({ lines: [L(34900)], extra: 0, gross: 34900, tips: 0, payments: [P('p1', 40000)] });
    expect(s.orphan.map((o) => o.amount)).toEqual([5100]);
  });
});
