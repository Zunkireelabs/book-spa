#!/usr/bin/env node
// Rebuilds the owner sheet of a COMMITTED run from its saved report JSON + the export folder, with NO database access.
// The plan-derived sections are recomputed from the CSVs (their content does not depend on the org id); the delta/history/products parts come from the JSON.
// Usage: node sheet-from-report.mjs <export-dir> <report.json> <out.md> [--mode-map "QR PAYMENT=MobileBanking"]
import fs from 'node:fs';
import { loadExport } from '../lib/load.js';
import { buildPlan } from '../lib/plan.js';
import { ownerSheet } from '../lib/ownersheet.js';
const [dir, report, out] = process.argv.slice(2, 5);
const mm = process.argv.includes('--mode-map') ? process.argv[process.argv.indexOf('--mode-map') + 1] : '';
const modeMap = Object.fromEntries(mm.split(',').filter(Boolean).map((p) => p.split('=').map((s) => s.trim())));
const rep = JSON.parse(fs.readFileSync(report, 'utf8')); const r = rep.result;
const x = loadExport(dir);
const plan = buildPlan({ clients: x.clients.rows, team: x.team.rows, menu: x.menu.rows, appts: x.appts.rows, sales: x.sales.rows, payments: x.payments.rows, today: r.today, ns: 'sheet-rebuild' });
fs.writeFileSync(out, ownerSheet({ plan, setup: r.setup, history: r.history, customersDelta: r.customersDelta, productsDelta: r.productsDelta, x, appMethods: r.appMethods, modeMap }));
console.log('written', out, '| committed run:', !r.dry, '| phase', r.phase, '| today', r.today);
