#!/usr/bin/env node
// Fresha -> Zennly importer (ZNLY-391). Reads the Fresha CSV export from --export, never writes client data anywhere but the DB
// and the reports in --out (default temp_ss/client-data, gitignored). Refuses a non-local DB unless --allow-remote.
//   node scripts/import-fresha/import.mjs --export <dir> --org samis --admin-email a@b.c --staff-gender Female \
//        --db postgresql://... --phase setup|history|all [--dry-run] [--apply-changes] [--keep '#REF,BK-...'] [--guard-after <timestamp>] [--gone-refs '#REF,#REF'] [--reset-sql supabase/data-fixes/samis-reset-core.sql --reset-t <ts> --reset-del BK-..,BK-.. --reset-edit BK-..,..]   (delta/history: apply Fresha changes to existing bookings, guarded)
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { loadExport } from './lib/load.js';
import { buildPlan } from './lib/plan.js';
import { getTarget, setupImport } from './lib/setup.js';
import { customersDelta, productsDelta } from './lib/delta.js';
import { historyImport } from './lib/history.js';
import { ownerSheet } from './lib/ownersheet.js';
import { catalogFreshaWins } from './lib/freshawins.js';

const a = {}; for (let i = 2; i < process.argv.length; i++) { const k = process.argv[i]; if (k.startsWith('--')) a[k.slice(2)] = process.argv[i + 1]?.startsWith('--') || i + 1 >= process.argv.length ? true : process.argv[++i]; }
for (const k of ['export', 'org', 'admin-email', 'db']) if (!a[k]) { console.error(`Missing --${k}`); process.exit(2); }
const phase = a.phase || 'all', dry = !!a['dry-run'];
// ZNLY-558 owner rule 7 Dec: --fresha-wins = Fresha is the only truth for this org (guards off except --keep; catalog fields follow Fresha; Zennly-only rows listed or deleted)
const freshaWins = !!a['fresha-wins'], remove = a['remove-zennly-only'] === true || !a['remove-zennly-only'] ? 'list' : a['remove-zennly-only'];
if (freshaWins && (phase !== 'delta' || !a['apply-changes'])) { console.error('--fresha-wins needs --phase delta --apply-changes'); process.exit(2); }
if (!['list', 'delete'].includes(remove)) { console.error('--remove-zennly-only takes list or delete'); process.exit(2); }
if (remove === 'delete' && !freshaWins) { console.error('--remove-zennly-only delete needs --fresha-wins'); process.exit(2); }
const host = new URL(a.db).hostname;
if (!['127.0.0.1', 'localhost'].includes(host) && !a['allow-remote']) { console.error(`Refusing non-local DB host "${host}" (needs --allow-remote and the owner's GO)`); process.exit(2); }
const out = a.out || path.resolve('temp_ss/client-data'); fs.mkdirSync(out, { recursive: true });
const today = a.today || new Date(Date.now() + 5.75 * 3600e3).toISOString().slice(0, 10);

const x = loadExport(a.export);

const modeMap = {};
if (a['mode-map'] && a['mode-map'] !== true) for (const pair of a['mode-map'].split(',')) {
  const [from, to] = pair.split('=').map((s) => s.trim());
  if (!from || !to) { console.error(`Bad --mode-map entry "${pair}" (use From=To,From2=To2)`); process.exit(2); }
  if (from === 'Cash' && to !== 'Cash') { console.error('Cash must stay exactly "Cash" (cash-drawer logic)'); process.exit(2); }
  modeMap[from] = to;
}
const c = new pg.Client({ connectionString: a.db }); await c.connect();
const orgRow = (await c.query('select id from organizations where slug=$1', [a.org])).rows[0];
if (!orgRow) { console.error(`Org "${a.org}" not found`); process.exit(1); }
// ids are scoped to the org (uuid5 of org id + Fresha key) so the same export can be rehearsed into several orgs of one database
const plan = buildPlan({ clients: x.clients.rows, team: x.team.rows, menu: x.menu.rows, appts: x.appts.rows, sales: x.sales.rows, payments: x.payments.rows, today, ns: orgRow.id });
if (plan.report.unknownStaff.length) { console.error(`Unknown staff in appointments: ${[...new Set(plan.report.unknownStaff)].join(', ')} (abort, not skip)`); process.exit(1); }
const result = { phase, dry, today };
try {
  await c.query('begin');
  const t = await getTarget(c, a.org, a['admin-email']);
  // optional cleanup of test work BEFORE the delta, in THIS transaction (so --dry-run rolls both back and the delta sees the cleaned state)
  if (a['reset-sql']) {
    c.on('notice', (m) => console.log('NOTICE:', m.message));
    const need = (k) => { if (!a[k] || a[k] === true) { console.error(`--reset-sql needs --${k}`); process.exit(2); } return a[k]; };
    const keepNos = (a.keep && a.keep !== true ? a.keep.split(',') : []).map((x) => x.trim()).filter((x) => x && !x.startsWith('#'));
    const sets = { 'fix.org': a.org, 'fix.t': need('reset-t'), 'fix.del': need('reset-del'), 'fix.edit': need('reset-edit'), 'fix.keep': keepNos.join(','), 'fix.ack': a['ack-triggers'] && a['ack-triggers'] !== true ? a['ack-triggers'] : '' };
    for (const [k, v] of Object.entries(sets)) await c.query('select set_config($1,$2,true)', [k, v]);
    await c.query(fs.readFileSync(a['reset-sql'], 'utf8'));
    result.reset = 'done in this transaction';
    if (!a['guard-after']) a['guard-after'] = (await c.query('select now()::text n')).rows[0].n; // test audit rows predate this transaction; the cleanup's own restore rows equal it (the guard is strictly after)
  }
  t.ackTriggers = a['ack-triggers'] && a['ack-triggers'] !== true ? a['ack-triggers'].split(',') : [];
  t.modeMap = modeMap;
  if (phase === 'setup' || phase === 'all') result.setup = await setupImport(c, t, x, { staffGender: a['staff-gender'] });
  if (phase === 'customers-delta' || phase === 'delta') result.customersDelta = await customersDelta(c, t, x);
  if (phase === 'products-delta' || phase === 'delta') result.productsDelta = await productsDelta(c, t, x);
  if (freshaWins) result.catalog = await catalogFreshaWins(c, t, x);
  if (phase === 'history' || phase === 'all' || phase === 'delta') result.history = await historyImport(c, t, plan, { freshaWins, remove, zennlyOnlyCustomers: result.catalog?.zennlyOnlyCustomers, appts: x.appts.rows, apply: !!a['apply-changes'], goneRefs: a['gone-refs'] && a['gone-refs'] !== true ? a['gone-refs'].split(',').map((x) => x.trim()).filter(Boolean) : [], guardAfter: a['guard-after'] && a['guard-after'] !== true ? a['guard-after'] : null, keep: a.keep && a.keep !== true ? a.keep.split(',').map((x) => x.trim()).filter(Boolean) : [] });
  result.appMethods = (await c.query("select settings->'paymentMethods' as m from organizations where id=$1", [t.orgId])).rows[0].m;
  await c.query(dry ? 'rollback' : 'commit');
} catch (e) { await c.query('rollback').catch(() => {}); console.error('FAILED, nothing written:', e.message); process.exit(1); }
await c.end();
const file = path.join(out, `import-${a.org}-${phase}${dry ? '-dry' : ''}-${Date.now()}.json`);
const slim = JSON.parse(JSON.stringify({ result, plan: { lines: plan.lines.length, groups: plan.groups.length, report: plan.report } }));
fs.writeFileSync(file, JSON.stringify({ ...slim, invoices: plan.invoices.map((i) => ({ no: i.no, status: i.status, gross: i.gross, tips: i.tips, paid: i.paid, attached: i.attached, discount: i.discount })) }, null, 1));
if (result.customersDelta) console.log('customers-delta:', JSON.stringify({ read: result.customersDelta.read, existing: result.customersDelta.existing, created: result.customersDelta.created, shared: result.customersDelta.sharedMobile.length, noPhone: result.customersDelta.noPhone.length }));
if (result.productsDelta) { const d = result.productsDelta; console.log('products-delta:', JSON.stringify({ read: d.read, created: d.created, stockChanged: d.stockChanged.length, unchanged: d.unchanged, priceDiffers: d.priceDiffers.length })); }
if (result.history) { const sheet = path.join(out, `owner-review-${a.org}${dry ? '-dry' : ''}.md`); fs.writeFileSync(sheet, ownerSheet({ plan, catalog: result.catalog, setup: result.setup, history: result.history, customersDelta: result.customersDelta, productsDelta: result.productsDelta, x, appMethods: result.appMethods, modeMap })); console.log('owner sheet:', sheet); }
console.log(`${dry ? 'DRY-RUN (rolled back)' : 'COMMITTED'} phase=${phase}; report: ${file}`);
if (result.setup) { const s = result.setup; console.log('B:', JSON.stringify({ customers: [s.customers.read, s.customers.created, s.customers.skipped], staff: [s.staff.read, s.staff.created, s.staff.skipped], services: [s.services.read, s.services.created], products: [s.products.read, s.products.created] })); }
if (result.history) { const h = result.history; console.log('C:', JSON.stringify({ inserted: h.inserted, existing: h.existing, changed: h.changed.length, applied: h.applied.length, skipped: h.skipped.length, heldInvoices: h.heldInvoices.length, gone: h.gone.length, goneCancelled: h.gone.filter((g) => g.action === 'cancelled').length, failedFuture: h.failedFuture, overGuard: h.overGuard, payments: h.payments, tips: h.tips, notImported: h.notImported.length, absentTriggers: h.absentTriggers, unknownTriggers: h.unknownTriggers, orphan: h.orphanPayments.length, verified: h.verified, lockMs: h.lockMs })); console.log('RECON:', JSON.stringify(h.reconciliation));
  if (freshaWins) { const v = h.removal; const k = result.catalog;
    console.log('FRESHA-WINS:', JSON.stringify({ overridden: h.overridden.length, doubleEntry: h.doubleEntry.length, cancelledWithMoney: h.cancelledWithMoney?.length ?? 0, customers: k.customers.length, customersLogin: k.customersLogin.length, customersRefused: k.customersRefused.length, zennlyOnlyCustomers: k.zennlyOnlyCustomers.length, customersDeleted: v.customersDeleted?.length ?? 0, customersBlocked: v.customersBlocked ?? [], services: k.services.length, servicesNew: k.servicesNew.length, products: k.products.length, staffDiffs: k.staffDiffs.length }));
    console.log('REMOVAL:', JSON.stringify({ mode: v.mode, bookings: v.bookings.length, kept: v.kept.length, payments: v.payments.length, tips: v.tips.length, productSales: v.productSales.length, deleted: v.deleted, orphansNew: v.orphansNew, orphansAlreadyThere: v.orphansBefore }));
    console.log('PER-DAY:', JSON.stringify({ from: h.perDay.from, to: h.perDay.to, days: h.perDay.days, diffs: h.perDay.diffs.length }), h.perDay.diffs.slice(0, 10).map((d) => `${d.date} ${d.status} fresha ${d.fresha} zennly ${d.zennly}`).join(' | ')); } }
