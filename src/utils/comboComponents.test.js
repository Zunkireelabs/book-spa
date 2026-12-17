import { describe, it, expect } from 'vitest';
import { toComboState, newComboComponent } from './comboComponents';

// ZNLY-791 (migration 526): a combo component is just its service, in step order.
describe('combo component state', () => {
  it('keeps only the service, in step order, whatever else the row carries', () => {
    const rows = [{ serviceId: 's2', displayOrder: 1, legacy: true }, { serviceId: 's1', displayOrder: 0, extra: 'x' }];
    expect(toComboState(rows)).toEqual([{ serviceId: 's1' }, { serviceId: 's2' }]);
  });
  it('an empty or missing list is an empty state', () => {
    expect(toComboState(null)).toEqual([]);
    expect(toComboState([])).toEqual([]);
  });
  it('a newly added step is just its service', () => {
    expect(newComboComponent('s3')).toEqual({ serviceId: 's3' });
  });
});
