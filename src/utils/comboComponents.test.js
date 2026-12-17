import { describe, it, expect } from 'vitest';
import { toComboState, newComboComponent } from './comboComponents';

// ZNLY-791: the page no longer shows the Timing / Staff / Room toggles, so what is stored must come back out of a save unchanged.
describe('combo component state (ZNLY-791)', () => {
  it('keeps concurrent / different staff / different room exactly as stored', () => {
    const rows = [{ serviceId: 's1', defaultTiming: 'concurrent', defaultSameStaff: false, defaultSameRoom: false, displayOrder: 3, extra: 'x' }];
    expect(toComboState(rows)).toEqual([{ serviceId: 's1', defaultTiming: 'concurrent', defaultSameStaff: false, defaultSameRoom: false }]);
  });
  it('an empty or missing list is an empty state', () => {
    expect(toComboState(null)).toEqual([]);
    expect(toComboState([])).toEqual([]);
  });
  it('a newly added step gets the column defaults', () => {
    expect(newComboComponent('s2')).toEqual({ serviceId: 's2', defaultTiming: 'sequential', defaultSameStaff: true, defaultSameRoom: true });
  });
});
