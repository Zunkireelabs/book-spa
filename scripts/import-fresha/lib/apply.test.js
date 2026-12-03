import { describe, it, expect } from 'vitest';
import { kindsOf, skipReason, fieldPatch, addMin } from './apply.js';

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
});
