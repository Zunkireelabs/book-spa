// ZNLY-552 golden test: public_get_marketplace_studio (migration 475) == the 5 OLD anon PostgREST reads of the marketplace studio page
// (zennly-marketplace src/lib/booking/engine-live-services.ts), assembled into the same shape, for every org on the DB plus an unknown slug.
//   node scripts/znly-552-studio-golden.mjs      (LOCAL only: reads VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY from .env; anon key, no login)
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';

const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8').split('\n')
  .map((l) => l.match(/^(VITE_SUPABASE_\w+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim()]));
const BASE = env.VITE_SUPABASE_URL, KEY = env.VITE_SUPABASE_ANON_KEY;
if (!/127\.0\.0\.1|localhost/.test(BASE)) throw new Error(`LOCAL only, .env points at ${BASE}`);
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const get = async (path) => { const r = await fetch(`${BASE}/rest/v1/${path}`, { headers: H }); if (!r.ok) throw new Error(`${path}: ${r.status}`); return r.json(); };
const rpc = async (fn, body) => { const r = await fetch(`${BASE}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${fn}: ${r.status} ${await r.text()}`); return r.json(); };

// The old reads, exactly as engine-live-services.ts makes them (services first; org -> branches -> hours + rooms; links for the services).
async function oldPayload(slug) {
  const services = await rpc('public_get_bookable_services', { p_org_slug: slug });
  const orgs = await get(`organizations?slug=eq.${encodeURIComponent(slug)}&is_active=eq.true&select=id,industries(enable_rooms)&limit=1`);
  const org = orgs[0];
  if (!org) return null;
  const industry = Array.isArray(org.industries) ? org.industries[0] : org.industries;
  const branches = await get(`branches?org_id=eq.${org.id}&is_active=eq.true&select=id,name,open_time,close_time,excluded_service_categories&order=name`);
  const ids = branches.map((b) => b.id).join(',');
  const [hours, rooms] = ids ? await Promise.all([
    get(`branch_working_hours?branch_id=in.(${ids})&select=branch_id,day_of_week,start_time,end_time,is_day_off`),
    get(`rooms?branch_id=in.(${ids})&is_active=eq.true&select=branch_id`),
  ]) : [[], []];
  const links = services.length ? await get(`branch_service_links?service_id=in.(${services.map((s) => s.id).join(',')})&select=service_id,branch_id`) : [];
  return {
    org: { id: org.id, enable_rooms: industry?.enable_rooms !== false },
    services,
    branches: branches.map((b) => ({
      ...b,
      weekly_hours: hours.filter((h) => h.branch_id === b.id).sort((a, z) => a.day_of_week - z.day_of_week)
        .map(({ branch_id, ...h }) => h), // eslint-disable-line no-unused-vars
      active_room_count: rooms.filter((r) => r.branch_id === b.id).length,
    })),
    service_branch_links: links.sort((a, z) => (a.service_id + a.branch_id).localeCompare(z.service_id + z.branch_id)),
  };
}

const slugs = execFileSync('psql', ['postgresql://postgres:postgres@127.0.0.1:56422/postgres', '-Atc', 'select slug from organizations order by slug'], { encoding: 'utf8' })
  .trim().split('\n').concat('zz-no-such-org-552');
let fails = 0;
for (const slug of slugs) {
  const [before, after] = await Promise.all([oldPayload(slug), rpc('public_get_marketplace_studio', { p_org_slug: slug })]);
  const ok = isDeepStrictEqual(before, after);
  if (!ok) fails++;
  const n = after ? `${after.services.length} services, ${after.branches.length} branches, ${after.service_branch_links.length} links` : 'null';
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${slug} | ${n}`);
  if (!ok) console.log(JSON.stringify({ before, after }).slice(0, 2000));
}
console.log(`${slugs.length - fails}/${slugs.length} PASS`);
process.exit(fails ? 1 : 0);
