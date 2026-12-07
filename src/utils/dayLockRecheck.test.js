import { describe, it, expect } from 'vitest';
import { needsDayLockRecheck } from './dayLockRecheck';

const T = '2026-12-07';
describe('needsDayLockRecheck (ZNLY-526)', () => {
  it('a change on today re-checks (new or old date)', () => {
    expect(needsDayLockRecheck({ eventType: 'UPDATE', new: { date: T }, old: { id: 'x' } }, T)).toBe(true);
    expect(needsDayLockRecheck({ eventType: 'UPDATE', new: { date: '2026-12-08' }, old: { date: T } }, T)).toBe(true);
    expect(needsDayLockRecheck({ eventType: 'INSERT', new: { date: T }, old: {} }, T)).toBe(true);
  });
  it('a change on another day does not', () => {
    expect(needsDayLockRecheck({ eventType: 'UPDATE', new: { date: '2026-12-04', is_locked: false }, old: { id: 'x' } }, T)).toBe(false);
    expect(needsDayLockRecheck({ eventType: 'INSERT', new: { date: '2026-12-08' }, old: {} }, T)).toBe(false);
  });
  it('a lock flag that changed re-checks, whatever the day', () => {
    expect(needsDayLockRecheck({ eventType: 'UPDATE', new: { date: '2026-12-04', is_locked: true }, old: { date: '2026-12-04', is_locked: false } }, T)).toBe(true);
    expect(needsDayLockRecheck({ eventType: 'UPDATE', new: { date: '2026-12-04', is_locked: true }, old: { date: '2026-12-04', is_locked: true } }, T)).toBe(false);
  });
  it('no date at all (a DELETE with only the id) re-checks: fail safe', () => {
    expect(needsDayLockRecheck({ eventType: 'DELETE', new: {}, old: { id: 'x' } }, T)).toBe(true);
    expect(needsDayLockRecheck({}, T)).toBe(true);
    expect(needsDayLockRecheck(null, T)).toBe(true);
  });
});
