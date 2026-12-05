// Pages every row of a big table with .range() so PostgREST's 1,000-row cap never truncates it.
// ZNLY-454: pages go out in growing waves (1, 4, then 8 at a time) instead of one after another, so an 8k-row table costs 3 round trips
// instead of 8. buildQuery() must be ordered (stable ranges); it stops at the first short page, and a few empty over-fetched pages are harmless.
export const PAGE = 1000;
const WAVES = [1, 4, 8];

// waves: how many pages go out together at each step (default 1, 4, 8); a caller that knows its table is small passes fewer (e.g. [1, 1, 2]).
export async function pageAllRows(buildQuery, waves = WAVES) {
  const rows = [];
  for (let from = 0, w = 0; ; w++) {
    const size = waves[Math.min(w, waves.length - 1)];
    const pages = await Promise.all(Array.from({ length: size }, (_, i) => buildQuery().range(from + i * PAGE, from + (i + 1) * PAGE - 1)));
    for (const { data, error } of pages) {
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < PAGE) return rows;
    }
    from += size * PAGE;
  }
}
