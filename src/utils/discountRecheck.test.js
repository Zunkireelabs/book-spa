import { describe, it, expect } from 'vitest';
import { needsDiscountReload } from './discountRecheck';

describe('needsDiscountReload', () => {
  const shown = new Set(['b1']);
  it('a row that is pending now reloads', () => {
    expect(needsDiscountReload({ eventType: 'UPDATE', new: { id: 'b9', discount_status: 'pending' }, old: { id: 'b9' } }, shown)).toBe(true);
  });
  it('a shown row that is no longer pending (approved / declined) reloads', () => {
    expect(needsDiscountReload({ eventType: 'UPDATE', new: { id: 'b1', discount_status: 'approved' }, old: { id: 'b1' } }, shown)).toBe(true);
  });
  it('a deleted shown row reloads (DELETE carries only old.id)', () => {
    expect(needsDiscountReload({ eventType: 'DELETE', new: {}, old: { id: 'b1' } }, shown)).toBe(true);
  });
  it('any other booking edit does not', () => {
    expect(needsDiscountReload({ eventType: 'UPDATE', new: { id: 'b2', discount_status: 'none' }, old: { id: 'b2' } }, shown)).toBe(false);
    expect(needsDiscountReload({ eventType: 'INSERT', new: { id: 'b3', discount_status: 'none' }, old: {} }, shown)).toBe(false);
  });
});
