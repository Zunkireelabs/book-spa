#!/usr/bin/env node
// ZNLY-531: after Start on the open booking, with every read 3 s slow, the service row must show what the header shows within 300 ms,
// and no Start / Done / Confirm may be clickable while the row disagrees with the header. LOCAL only (local DB, `vite preview` on 4511, auth profile bookx-pe-4511).
//   node scripts/perf/row-lag/check.mjs [bookingId]   (default QC487-L1, a Confirmed booking on 4 Dec in Smoke Branch; it is put back to Confirmed after)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ID = process.argv[2] || 'dfa9ee09-6c5d-402f-98f3-9d1efeddd6eb';
const URL = 'http://127.0.0.1:4511/nuad-thai-spa/dashboard?view=calendar&date=2026-12-04';
const S = 'row-lag-check';
const ab = (...a) => { try { return execFileSync('agent-browser', ['--session', S, ...a], { encoding: 'utf8', timeout: 60000 }).trim(); } catch (e) { return `ERR ${String(e.stdout || e.message).slice(0, 200)}`; } };
const psql = (sql) => execFileSync('docker', ['exec', '-i', 'supabase_db_zenly-local', 'psql', '-U', 'postgres', '-d', 'postgres', '-tA', '-c', sql], { encoding: 'utf8' });
const reset = () => psql(`begin; set local session_replication_role = replica; update bookings set status = 'Confirmed' where id = '${ID}'; commit;`); // triggers off: a status may not go back by the app's rules
// header pill text vs row chip text: the same status in the two words the UI uses
const SAME = { confirmed: ['booked'], 'in progress': ['started'], completed: ['done'], pending: ['pending', 'waiting'] };
const agree = (s) => (SAME[s.header] || [s.header]).includes(s.chip);

reset();
try {
  ab('--init-script', join(here, 'delay-reads.js'), 'auth', 'login', 'bookx-pe-4511');
  ab('set', 'viewport', '1440', '900');
  ab('open', URL); ab('wait', '3000');
  ab('eval', "Object.keys(localStorage).filter(k=>k.startsWith('bookspa_admin_branch_id_')).forEach(k=>localStorage.setItem(k,'b0000000-0000-0000-0000-000000000001'))");
  ab('open', URL); ab('wait', '4000');
  ab('eval', "(() => { const c = [...document.querySelectorAll('[data-booking-card]')].find(c => c.getAttribute('aria-label')?.includes('Bishwambhar')); c.scrollIntoView({ block: 'center' }); c.click(); return 1; })()");
  ab('wait', '3000');
  ab('eval', 'window.__delayReads = true; 1');
  ab('eval', readFileSync(join(here, 'record.js'), 'utf8').replace('__ID__', ID));
  ab('eval', `[...document.querySelectorAll('[data-block-row="${ID}"] button')].find(b => b.textContent.trim() === 'Start').click(); 1`);
  ab('wait', '10000');
  const raw = ab('eval', 'clearInterval(window.__lagTimer); JSON.stringify(window.__lag)').split('\n').pop();
  let log = JSON.parse(raw); if (typeof log === 'string') log = JSON.parse(log);
  console.log(log.map((s) => `${String(s.t).padStart(6)} ms  header=${s.header}  row=${s.chip}  ${s.btns.join(' ')}`).join('\n'));
  const bad = [];
  if (!log.some((s) => s.header === 'in progress')) bad.push('the header never showed In progress (did Start run?)');
  log.forEach((s, i) => {
    const until = log[i + 1]?.t ?? Infinity;
    if (!agree(s) && until - s.t > 300) bad.push(`at ${s.t} ms the row (${s.chip}) disagreed with the header (${s.header}) for ${until === Infinity ? 'the rest of the run' : `${until - s.t} ms`}`);
    if (!agree(s) && s.btns.some((b) => b.endsWith('(ON)'))) bad.push(`at ${s.t} ms a stale action was clickable: ${s.btns.join(' ')}`);
  });
  console.log(bad.length ? `FAIL\n- ${bad.join('\n- ')}` : 'PASS: the row matched the header within 300 ms; no stale action was clickable');
  process.exitCode = bad.length ? 1 : 0;
} finally {
  ab('close');
  reset();
}
