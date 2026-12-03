import fs from 'node:fs';
import path from 'node:path';
import { readTable } from './csv.js';

// Reads every .csv under <dir>/<sub>/ (several files per sub are concatenated, e.g. past + future appointments).
export function loadExport(dir) {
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
