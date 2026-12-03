import fs from 'node:fs';
import path from 'node:path';
import { readTable } from './csv.js';

// Several exports, oldest first ("old,new" in --export, ZNLY-478): one row per Fresha key, the NEWER export wins (an appointment changed since, a client
// edited since). Products come from the newest export only (it holds today's stock; names repeat there on purpose).
const KEYS = { clients: (r) => r['Client ID'], team: (r) => `${r['First Name']} ${r['Last Name']}`, menu: (r) => r['Service Name'],
  appts: (r) => String(r['Ref #']).replace(/^#/, '').trim().toLowerCase(), sales: (r) => r['Invoice #'], payments: (r) => r['Payment number'] };
export function loadExports(dirs) {
  const xs = dirs.map(loadOne); if (xs.length === 1) return xs[0];
  const out = { ...xs.at(-1) };
  for (const [k, key] of Object.entries(KEYS)) {
    const m = new Map(); for (const x of xs) for (const r of x[k].rows) m.set(key(r), r);
    out[k] = { ...xs.at(-1)[k], rows: [...m.values()], files: xs.flatMap((x) => x[k].files), empty: xs.reduce((a, x) => a + x[k].empty, 0) };
  }
  return out;
}
export const loadExport = (dir) => loadExports(String(dir).split(',').map((d) => d.trim()).filter(Boolean));

// Reads every .csv under <dir>/<sub>/ (several files per sub are concatenated, e.g. past + future appointments).
function loadOne(dir) {
  const rd = (sub) => {
    const d = path.join(dir, sub);
    const files = fs.readdirSync(d).filter((f) => f.endsWith('.csv')).sort();
    if (!files.length) throw new Error(`No CSV in ${d}`);
    let rows = [], empty = 0, overlap = 0; const seen = new Set();
    for (const f of files) {
      const t = readTable(fs.readFileSync(path.join(d, f), 'utf8')); const mine = new Set();
      // a boundary day exported in two files (e.g. ...-23Dec and 23Dec-...) must count once: drop rows identical to a row of an EARLIER file
      for (const r of t.rows) { const k = JSON.stringify(r); if (seen.has(k)) { overlap++; continue; } mine.add(k); rows.push(r); }
      for (const k of mine) seen.add(k); empty += t.empty;
    }
    return { rows, empty, files, overlap };
  };
  return { clients: rd('Clients'), team: rd('Team members'), menu: rd('Service Menu'), products: rd('Products'),
    appts: rd('Appointments'), sales: rd('Sales'), payments: rd('Payments') };
}
