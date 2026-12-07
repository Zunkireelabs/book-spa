#!/usr/bin/env node
// Interaction harness (ZNLY-495). One command per re-check:
//   node run.mjs <interactions.json> [--runs 3] [--only name,name] [--roles admin,staff] [--widths 1440,390] [--out results.jsonl] [--tag ia]
// Needs: a production build served by `vite preview` on each role's port, and agent-browser auth profiles (saved by a human; passwords never pass through here).
// Per interaction and run: open the page (full load), wait for the background preload, do the setup steps, arm, act, settle.
// Prints per interaction: median click -> data landed (ms), click -> ready selector seen (ms), Supabase requests fired, INP proxy (longest event, ms).
import { execFileSync } from 'node:child_process';
import { readFileSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const cfg = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const runs = +arg('runs', 3), only = arg('only', '').split(',').filter(Boolean);
const roles = arg('roles', Object.keys(cfg.roles).join(',')).split(','), widths = arg('widths', '1440,390').split(',').map(Number);
const out = arg('out', join(here, 'results.jsonl')), tag = arg('tag', 'ia'); // --tag: browser-session prefix, so two people can run at once
const ARM = readFileSync(join(here, 'arm.js'), 'utf8'), SETTLE = readFileSync(join(here, 'settle.js'), 'utf8');

const ab = (s, ...a) => { try { return execFileSync('agent-browser', ['--session', s, ...a], { encoding: 'utf8', timeout: 60000 }).trim(); } catch (e) { return `ERR ${String(e.stdout || e.message).slice(0, 200)}`; } };
const evalJs = (s, js) => { const r = ab(s, 'eval', js).split('\n').pop(); try { let v = JSON.parse(r); return typeof v === 'string' ? JSON.parse(v) : v; } catch { return { err: r }; } };
const step = (s, st) => {
  if (st.click) return ab(s, 'click', st.click);
  if (st.find) return ab(s, 'find', 'role', st.find[0], 'click', '--name', st.find[1]); // [role, accessible-name substring]
  if (st.open) return ab(s, 'open', st.open.replace('__BASE__', curBase).replaceAll('{org}', cfg.roles[Object.keys(cfg.roles).find((k) => cfg.roles[k].base === curBase)].org));
  if (st.findText) return ab(s, 'find', 'text', st.findText, 'click');
  if (st.fill) return ab(s, 'fill', st.fill[0], st.fill[1]);
  if (st.type) return ab(s, 'type', st.type[0], st.type[1]);
  if (st.press) return ab(s, 'press', st.press);
  if (st.wait) return ab(s, 'wait', String(st.wait));
  if (st.eval) return ab(s, 'eval', st.eval);
  if (st.sh) { try { execFileSync('sh', ['-c', st.sh], { encoding: 'utf8', timeout: 60000 }); return 'ok'; } catch (e) { return `ERR ${String(e.stderr || e.message).slice(0, 200)}`; } } // e.g. a DB change made outside the page
  throw new Error(`unknown step ${JSON.stringify(st)}`);
};
const med = (a) => { const v = a.filter((x) => typeof x === 'number').sort((x, y) => x - y); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };

const rows = [];
let curBase = '';
let failed = false;
for (const role of roles) {
  const R = cfg.roles[role]; curBase = R.base;
  for (const w of widths) {
    for (const it of cfg.interactions) {
      if (only.length && !only.includes(it.name)) continue;
      if (it.roles ? !it.roles.includes(role) : R.optIn) continue; // an optIn role runs only the interactions that name it
      if (it.widths && !it.widths.includes(w)) continue;
      const res = [];
      for (let r = 1; r <= runs; r++) {
        const s = `${tag}-${role}-${w}-${r}`;
        ab(s, 'auth', 'login', R.profile);
        ab(s, 'set', 'viewport', String(w), w < 600 ? '844' : '900');
        ab(s, 'open', R.base + it.url.replaceAll('{org}', R.org));
        ab(s, 'wait', String(it.settleMs ?? cfg.settleMs ?? 3000)); // the screen and the picker preload finish first
        let ok = true;
        for (const st of it.setup || []) if (step(s, st).startsWith('ERR')) { ok = false; break; }
        let m = { err: 'setup failed' };
        if (ok) {
          evalJs(s, ARM.replace('const ready = __READY__', 'const ready = ' + JSON.stringify(it.ready || null)));
          if (it.act.sh) ab(s, 'eval', 'window.__ia.clickAt = performance.now(); 1');
          const a = step(s, it.act.eval ? { eval: 'window.__ia.clickAt = performance.now(); ' + it.act.eval } : it.act); // a scripted act fires no pointer event: stamp time zero ourselves
          for (let left = it.windowMs || 0; left > 0; left -= 30000) ab(s, 'wait', String(Math.min(left, 30000))); // fixed window, in chunks under the CLI timeout
          m = a.startsWith('ERR') ? { err: a } : evalJs(s, SETTLE.replace('!__HASREADY__', '!' + (it.ready ? 'true' : 'false')).replace('WIN = __WINDOW__', `WIN = ${it.windowMs || 0}`));
        }
        for (const p of it.ignore || []) if (m.paths?.[p]) m.reqs -= m.paths[p]; // named paths stay listed but are not counted against the budget
        ab(s, 'close');
        const row = { at: new Date().toISOString(), build: cfg.build, role, width: w, name: it.name, run: r, ...m };
        appendFileSync(out, JSON.stringify(row) + '\n'); res.push(row);
      }
      const ok = res.filter((x) => !x.err && x.clicked !== false);
      const line = { role, width: w, name: it.name, n: ok.length, dataMs: med(ok.map((x) => x.dataMs)), readyMs: med(ok.map((x) => x.readyMs)), reqs: med(ok.map((x) => x.reqs)), inpMs: med(ok.map((x) => x.inpMs)), paths: ok[0]?.paths, ...(ok[0]?.ticks ? { ticks: ok.map((x) => x.ticks) } : {}), err: res.find((x) => x.err)?.err };
      // budgets: an interaction may carry { budget: { reqs, readyMs, dataMs, inpMs } }; any median over it fails the run (exit 1)
      const over = Object.entries(it.budget || {}).filter(([k, v]) => line[k] != null && line[k] > v).map(([k, v]) => `${k} ${line[k]} > ${v}`);
      if (over.length) { line.over = over; failed = true; }
      if (it.budget && !ok.length) { line.over = ['no valid run, budget unchecked']; failed = true; } // a scenario that cannot run must not pass its budget
      rows.push(line); console.log(JSON.stringify(line));
    }
  }
}
if (failed) { console.error('BUDGET EXCEEDED'); process.exit(1); }
