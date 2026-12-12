import { describe, it, expect } from 'vitest';
import { showEndGrip } from './moveMode';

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
