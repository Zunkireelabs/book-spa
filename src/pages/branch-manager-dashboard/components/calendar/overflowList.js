// Size and side of the open "+N more" list (ZNLY-712). The list used to take the cluster's own box, whose height is the
// bookings' time span (an hour ≈ one row), so later rows were cut off. It now grows to fit its rows, up to
// OVERFLOW_MAX_ROWS, then scrolls; it opens downward unless the grid's end is too close, then upward from the cluster's bottom.
export const OVERFLOW_HEADER_PX = 20; // the "+N more" bar
export const OVERFLOW_ROW_PX = 50;    // one row: py-1.5 + three text lines + 1px divider (measured 49-50 px at 1440)
export const OVERFLOW_BORDER_PX = 4;  // border-2, top and bottom
export const OVERFLOW_MAX_ROWS = 5;

export function overflowListBox({ rows, clusterTop, clusterHeight, gridHeight }) {
  const want = OVERFLOW_HEADER_PX + OVERFLOW_BORDER_PX + Math.min(Math.max(rows, 1), OVERFLOW_MAX_ROWS) * OVERFLOW_ROW_PX;
  const below = gridHeight - clusterTop;
  const above = clusterTop + clusterHeight;
  if (below >= want || below >= above) return { top: 0, maxHeight: Math.min(want, below) };
  // CalendarGrid gives a cluster a minimum height, so near midnight its bottom can lie past the grid: anchor to the grid end (ZNLY-724).
  const excess = Math.max(0, above - gridHeight);
  return { bottom: excess, maxHeight: Math.min(want, above - excess) };
}
