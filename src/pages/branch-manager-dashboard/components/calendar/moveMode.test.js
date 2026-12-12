import { describe, it, expect } from 'vitest';
import { showEndGrip, movedCardKey } from './moveMode';

const base = { extendEnabled: true, isPicked: false, hasDraft: false, phone: false, coarse: false };
describe('end grip rule (ZNLY-666)', () => {
  it('a mouse / laptop keeps it as before', () => { expect(showEndGrip(base)).toBe(true); });
  it('a touch screen shows it only on the picked card', () => {
    expect(showEndGrip({ ...base, coarse: true })).toBe(false);
    expect(showEndGrip({ ...base, phone: true })).toBe(false);
    expect(showEndGrip({ ...base, coarse: true, isPicked: true })).toBe(true);
  });
  it('the picked card loses it once it has a draft move', () => { expect(showEndGrip({ ...base, coarse: true, isPicked: true, hasDraft: true })).toBe(false); });
  it('off when the org setting is off', () => { expect(showEndGrip({ ...base, extendEnabled: false, isPicked: true })).toBe(false); });
});

describe('movedCardKey (ZNLY-666 R6: the picked card follows its new column)', () => {
  it('swaps the column, keeps a combo suffix', () => {
    expect(movedCardKey('b1__t1', 'b1', 't2')).toBe('b1__t2');
    expect(movedCardKey('b1__t1__c2', 'b1', 't2')).toBe('b1__t2__c2');
  });
  it('nothing picked or no target = no key', () => {
    expect(movedCardKey(null, 'b1', 't2')).toBeNull();
    expect(movedCardKey('b1__t1', 'b1', undefined)).toBeNull();
  });
});
