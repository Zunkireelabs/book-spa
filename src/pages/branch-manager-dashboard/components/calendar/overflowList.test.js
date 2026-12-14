import { describe, it, expect } from 'vitest';
import { overflowListBox, OVERFLOW_HEADER_PX as H, OVERFLOW_ROW_PX as R, OVERFLOW_BORDER_PX as B } from './overflowList';

describe('overflowListBox (ZNLY-712)', () => {
  it('fits all rows when there is room below', () => {
    expect(overflowListBox({ rows: 2, clusterTop: 100, clusterHeight: 80, gridHeight: 1000 })).toEqual({ top: 0, maxHeight: H + B + 2 * R });
  });
  it('caps at five rows, the rest scrolls', () => {
    expect(overflowListBox({ rows: 7, clusterTop: 100, clusterHeight: 80, gridHeight: 1000 }).maxHeight).toBe(H + B + 5 * R);
  });
  it('opens upward from the cluster bottom near the end of the day', () => {
    expect(overflowListBox({ rows: 5, clusterTop: 900, clusterHeight: 80, gridHeight: 980 })).toEqual({ bottom: 0, maxHeight: H + B + 5 * R });
  });
  it('never runs past either end of the grid', () => {
    const down = overflowListBox({ rows: 7, clusterTop: 50, clusterHeight: 80, gridHeight: 200 });
    expect(down).toEqual({ top: 0, maxHeight: 150 });
    const up = overflowListBox({ rows: 7, clusterTop: 100, clusterHeight: 60, gridHeight: 200 });
    expect(up).toEqual({ bottom: 0, maxHeight: 160 });
  });
  it('near midnight the cluster\'s 64 px minimum height pokes past the grid: the list ends at the grid end, not 28 px below it', () => {
    // ZNLY-724 (CodeRabbit): four 23:30-24:00 bookings, full day at 100%
    const box = overflowListBox({ rows: 4, clusterTop: 1704, clusterHeight: 64, gridHeight: 1740 });
    expect(box).toEqual({ bottom: 28, maxHeight: H + B + 4 * R });
    const listBottom = 1704 + 64 - box.bottom;
    expect(listBottom).toBeLessThanOrEqual(1740);
  });
  it('a list too tall for the space above the grid end is capped by the grid, not the overhanging cluster', () => {
    const box = overflowListBox({ rows: 7, clusterTop: 150, clusterHeight: 100, gridHeight: 200 });
    expect(box).toEqual({ bottom: 50, maxHeight: 200 });
  });
});
