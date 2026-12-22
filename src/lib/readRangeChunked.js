// ZNLY-765: PostgREST returns at most 1,000 rows (max_rows) with no error, so a long date range read by one RPC silently loses rows.
// Reads [start, end] (YYYY-MM-DD) in chunks of `chunkDays` in parallel; a chunk that comes back with >= CAP rows is split in half and re-read,
// down to one day. A single day that is still at the cap throws: a cut read is a failed read, never "free".
export const CAP = 1000;
const DAY = 86400000;
const ms = (d) => Date.parse(`${d}T00:00:00Z`);
const iso = (t) => new Date(t).toISOString().slice(0, 10);

// read(from, to) -> Promise<{ data, error }> (a supabase rpc). Returns all rows, chunks in date order.
export async function readRangeChunked(read, start, end, chunkDays = 14) {
  const one = async (a, b) => {
    const { data, error } = await read(iso(a), iso(b));
    if (error) throw error;
    const rows = data || [];
    if (rows.length < CAP) return rows;
    if (a === b) throw new Error(`Availability read for ${iso(a)} hit the ${CAP}-row cap and is incomplete`);
    const mid = a + Math.floor((b - a) / DAY / 2) * DAY;
    return [...(await one(a, mid)), ...(await one(mid + DAY, b))];
  };
  const jobs = [];
  for (let a = ms(start); a <= ms(end); a += chunkDays * DAY) jobs.push(one(a, Math.min(a + (chunkDays - 1) * DAY, ms(end))));
  return (await Promise.all(jobs)).flat();
}
