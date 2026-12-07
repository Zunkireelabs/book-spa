// ZNLY-558 owner rule (7 Dec): for this org Fresha is the only truth. Three steps the importer runs only with --fresha-wins, inside its one transaction:
// catalog (customers, services, products take Fresha's fields; staff listed), removal of what Fresha does not have, and the per-day check.
import { prepareCustomers, prepareProducts } from './delta.js';
import { normName, parseDuration, toPaisa, mapStatus } from './parse.js';

// Pure: what changes on one existing row. want/have: { field: value }. Returns [{ field, from, to }] for the fields that differ.
export function fieldDiff(have, want) {
  return Object.entries(want).filter(([k, v]) => String(have[k] ?? '') !== String(v ?? '')).map(([k, v]) => ({ field: k, from: have[k] ?? null, to: v ?? null }));
}

// Customers, services, products take Fresha's fields; nothing is deleted or deactivated. A customer with a login (customer_accounts) is listed, never written.
export async function catalogFreshaWins(c, t, x) {
  const r = { customers: [], customersLogin: [], customersRefused: [], zennlyOnlyCustomers: [], services: [], servicesNew: [], zennlyOnlyServices: [], products: [], zennlyOnlyProducts: [], staffDiffs: [], zennlyOnlyStaff: [], freshaOnlyStaff: [] };
  // customers: the 22 Nov rule decides who keeps a shared mobile (first added keeps it, the others hold it as additional phone)
  const all = prepareCustomers(x.clients.rows, { ns: t.orgId }).items; const want = new Map(all.map((p) => [p.id, p]));
  const ex = (await c.query(`select c.id::text id, c.full_name, c.phone, c.additional_phone, c.email, exists (select 1 from customer_accounts a where a.customer_id=c.id) login from customers c where c.org_id=$1`, [t.orgId])).rows;
  for (const e of ex) {
    const p = want.get(e.id);
    if (!p) { r.zennlyOnlyCustomers.push({ id: e.id, name: e.full_name, phone: e.phone, login: e.login }); continue; }
    const w = { full_name: p.name, email: p.row.Email || null, ...(p.ph ? (p.shared ? { additional_phone: p.ph.phone } : { phone: p.ph.phone }) : {}) };
    const d = fieldDiff(e, w); if (!d.length) continue;
    const item = { name: e.full_name, changes: d.map((x2) => `${x2.field}: ${x2.from ?? '-'} → ${x2.to ?? '-'}`).join('; ') };
    if (e.login) { r.customersLogin.push(item); continue; }
    await c.query('savepoint cu');
    try {
      await c.query(`update customers set ${d.map((x2, i) => `${x2.field}=$${i + 2}`).join(', ')} where id=$1`, [e.id, ...d.map((x2) => x2.to)]);
      await c.query('release savepoint cu'); r.customers.push(item);
    } catch (err) { await c.query('rollback to savepoint cu'); r.customersRefused.push({ ...item, why: err.message.split('\n')[0].slice(0, 120) }); }
  }
  // services by name: price, duration, category (a new category row is added); a Fresha service missing in Zennly is added like phase B did
  const svc = (await c.query('select id, name, price_npr::numeric price_npr, duration_minutes, category from services where org_id=$1', [t.orgId])).rows;
  const byName = new Map(svc.map((s) => [normName(s.name), s])); const seen = new Set();
  const staffIds = (await c.query('select id from therapists where org_id=$1 and is_active', [t.orgId])).rows.map((s) => s.id);
  for (const m of x.menu.rows) {
    const k = normName(m['Service Name']); seen.add(k);
    const cat = m['Category Name'] || 'Other'; const price = toPaisa(m['Retail Price']); const dur = parseDuration(m.Duration);
    await c.query('insert into service_categories (org_id, name, display_order) values ($1,$2,999) on conflict (org_id, name) do nothing', [t.orgId, cat]);
    const s = byName.get(k);
    if (!s) {
      const id = (await c.query(`insert into services (name, duration_minutes, price_npr, description, org_id, category, bookable_online, price_type, requires_therapist) values ($1,$2,$3,$4,$5,$6,$7,'fixed',true) returning id`,
        [m['Service Name'], dur, price / 100, m.Description || null, t.orgId, cat, /^enabled$/i.test(m['Online Booking'])])).rows[0].id;
      for (const th of staffIds) await c.query('insert into service_therapists (service_id, therapist_id) values ($1,$2) on conflict do nothing', [id, th]);
      r.servicesNew.push({ name: m['Service Name'], price: price / 100, minutes: dur, category: cat }); continue;
    }
    const d = fieldDiff({ ...s, price_npr: Number(s.price_npr).toFixed(2) }, { price_npr: (price / 100).toFixed(2), duration_minutes: dur, category: cat });
    if (!d.length) continue;
    await c.query(`update services set ${d.map((x2, i) => `${x2.field}=$${i + 2}`).join(', ')} where id=$1`, [s.id, ...d.map((x2) => x2.to)]);
    r.services.push({ name: s.name, changes: d.map((x2) => `${x2.field}: ${x2.from} → ${x2.to}`).join('; ') });
  }
  for (const s of svc) if (!seen.has(normName(s.name))) r.zennlyOnlyServices.push({ name: s.name, price: Number(s.price_npr) });
  // products by name: price (product + its default variant) and category; stock is the products delta's job
  const prods = (await c.query(`select id, name, price_npr::numeric price_npr, category from products where org_id=$1 and is_active`, [t.orgId])).rows;
  const pBy = new Map(prods.map((p) => [normName(p.name), p])); const pSeen = new Set();
  for (const it of prepareProducts(x.products.rows).items) {
    const p = pBy.get(normName(it.name)); pSeen.add(normName(it.name)); if (!p) continue; // new products: productsDelta inserts them
    const d = fieldDiff({ price_npr: Number(p.price_npr).toFixed(2), category: p.category }, { price_npr: (it.price / 100).toFixed(2), category: it.row.Category || null });
    if (!d.length) continue;
    await c.query(`update products set ${d.map((x2, i) => `${x2.field}=$${i + 2}`).join(', ')} where id=$1`, [p.id, ...d.map((x2) => x2.to)]);
    if (d.some((x2) => x2.field === 'price_npr')) await c.query(`update product_variants set retail_price=$2 where product_id=$1`, [p.id, it.price / 100]);
    r.products.push({ name: p.name, changes: d.map((x2) => `${x2.field}: ${x2.from ?? '-'} → ${x2.to ?? '-'}`).join('; ') });
  }
  for (const p of prods) if (!pSeen.has(normName(p.name))) r.zennlyOnlyProducts.push({ name: p.name, price: Number(p.price_npr) });
  // staff: the name is the match key and rows carry logins, so differences are listed only
  const th = (await c.query('select name, phone, email, position, is_active from therapists where org_id=$1', [t.orgId])).rows; const tBy = new Map(th.map((s) => [normName(s.name), s]));
  const fresh = new Set();
  for (const m of x.team.rows) {
    const full = `${m['First Name']} ${m['Last Name']}`.trim(); fresh.add(normName(full)); const s = tBy.get(normName(full));
    if (!s) { if (/^active$/i.test(m.Status)) r.freshaOnlyStaff.push({ name: full, status: m.Status }); continue; }
    const d = fieldDiff({ email: s.email, position: s.position, active: s.is_active ? 'Active' : 'Inactive' }, { email: m.Email || null, position: m['Job Title'] || null, active: /^active$/i.test(m.Status) ? 'Active' : 'Inactive' });
    if (d.length) r.staffDiffs.push({ name: full, changes: d.map((x2) => `${x2.field}: ${x2.from ?? '-'} → ${x2.to ?? '-'}`).join('; ') });
  }
  for (const s of th) if (!fresh.has(normName(s.name))) r.zennlyOnlyStaff.push({ name: s.name, active: s.is_active });
  return r;
}

export const CUSTOMER_LOG_CHILDREN = ['marketplace_contact_sync_log'];
const restrictChildren = async (c, table) => (await c.query(`select cl.relname child, a.attname ccol, ra.attname rcol from pg_constraint k join pg_class cl on cl.oid=k.conrelid join pg_namespace n on n.oid=cl.relnamespace
      join pg_attribute a on a.attrelid=k.conrelid and a.attnum = k.conkey[1] join pg_attribute ra on ra.attrelid=k.confrelid and ra.attnum = k.confkey[1]
    where k.contype='f' and k.confrelid = $1::regclass and k.confdeltype in ('r','a') and n.nspname='public' and array_length(k.conkey,1)=1`, [`public.${table}`])).rows;
// Deletes the rows of `table` whose `col` is in vals, after every row that points at them through a RESTRICT / NO ACTION foreign key
// (recursively, children first, following each key's own columns). CASCADE and SET NULL keys are left to the database. counts: table -> rows deleted.
async function deleteTree(c, table, col, vals, counts, depth = 0) {
  if (!vals.length) return;
  if (depth > 6) throw new Error(`delete tree too deep at ${table}`);
  for (const fk of await restrictChildren(c, table)) {
    const refVals = (await c.query(`select distinct ${fk.rcol}::text v from public.${table} where ${col}::text = any($1::text[]) and ${fk.rcol} is not null`, [vals])).rows.map((x) => x.v);
    await deleteTree(c, fk.child, fk.ccol, refVals, counts, depth + 1);
  }
  const q = await c.query(`delete from public.${table} where ${col}::text = any($1::text[])`, [vals]);
  if (q.rowCount) counts[table] = (counts[table] || 0) + q.rowCount;
}

// What Fresha does not have: bookings of the org whose key is in no export (made in Zennly, marketplace, a ref Fresha deleted), and Zennly-recorded
// money (payments, tips, product sales other than the Fresha extras) anywhere in the org. mode 'list' = only listed; 'delete' = deleted, children first.
export async function removeZennlyOnly(c, t, { keys, mode, extraProductId, keepIds = new Set(), customers = [] }) {
  const r = { mode, bookings: [], kept: [], payments: [], tips: [], productSales: [], deleted: {}, customersDeleted: [], customersBlocked: [] };
  r.bookings = (await c.query(`select b.id::text id, b.booking_number, b.date::text date, left(b.start_time::text,5) time, b.status::text status, b.customer_name, b.service_name_snapshot service,
      b.final_amount::numeric amount, case when b.client_request_id is null then 'made in Zennly' when b.booking_source='marketplace' then 'marketplace' else 'Fresha ref in no export' end source,
      b.booking_source, b.created_at::text created_at
    from bookings b join branches br on br.id=b.branch_id where br.org_id=$1 and (b.client_request_id is null or not (b.client_request_id::text = any($2::text[]))) order by b.date, b.start_time`, [t.orgId, [...keys]])).rows;
  // the owner's keep-list wins over the removal too: a kept booking and the money on it stay, listed
  r.kept = r.bookings.filter((x) => keepIds.has(x.id)); r.bookings = r.bookings.filter((x) => !keepIds.has(x.id));
  r.payments = (await c.query(`select p.id::text id, p.booking_id::text bid, b.booking_number, p.amount::numeric amount, p.payment_mode::text method, coalesce(u.full_name, u.email, p.recorded_by::text) recorded_by, p.created_at::text at, p.notes
    from payments p join bookings b on b.id=p.booking_id join branches br on br.id=b.branch_id left join users u on u.id=p.recorded_by
    where br.org_id=$1 and coalesce(p.notes,'') not like 'Fresha pay %' order by p.created_at`, [t.orgId])).rows;
  r.payments = r.payments.filter((x) => !keepIds.has(x.bid));
  r.tips = (await c.query(`select k.id::text id, k.booking_id::text bid, b.booking_number, k.amount::numeric amount, coalesce(u.full_name, u.email, k.recorded_by::text) recorded_by, k.created_at::text at
    from booking_tips k join bookings b on b.id=k.booking_id join branches br on br.id=b.branch_id left join users u on u.id=k.recorded_by
    where br.org_id=$1 and coalesce(k.notes,'') not like 'Fresha tip %' order by k.created_at`, [t.orgId])).rows;
  r.tips = r.tips.filter((x) => !keepIds.has(x.bid));
  r.productSales = (await c.query(`select s.id::text id, s.product_name, s.total_amount::numeric amount, s.payment_mode::text method, coalesce(u.full_name, u.email, s.sold_by::text) recorded_by, s.created_at::text at
    from product_sales s left join users u on u.id=s.sold_by where s.org_id=$1 and s.product_id is distinct from $2::uuid order by s.created_at`, [t.orgId, extraProductId])).rows;
  if (mode !== 'delete') return r;
  const before = await orphanCounts(c);
  await deleteTree(c, 'payments', 'id', r.payments.map((x) => x.id), r.deleted);
  await deleteTree(c, 'booking_tips', 'id', r.tips.map((x) => x.id), r.deleted);
  await deleteTree(c, 'product_sales', 'id', r.productSales.map((x) => x.id), r.deleted);
  // rows hanging off a removed booking that some databases tie by id without a foreign key (the local copy lost these FKs): deleted explicitly, first
  const bIds = r.bookings.map((x) => x.id);
  if (bIds.length) for (const [sql, k] of [
    ['delete from invoice_prints where invoice_id in (select id from invoices where booking_id::text = any($1::text[]))', 'invoice_prints'],
    ['delete from invoice_print_counters where invoice_id in (select id from invoices where booking_id::text = any($1::text[]))', 'invoice_print_counters'],
    ['delete from notifications where booking_id::text = any($1::text[])', 'notifications'],
    ['delete from payment_requests where booking_id::text = any($1::text[])', 'payment_requests'],
    ['delete from booking_therapists where booking_id::text = any($1::text[])', 'booking_therapists']]) { const q = await c.query(sql, [bIds]); if (q.rowCount) r.deleted[k] = (r.deleted[k] || 0) + q.rowCount; }
  await deleteTree(c, 'bookings', 'id', bIds, r.deleted);
  // owner 7 Dec: a client in no Fresha export is deleted once nothing of theirs is left after the removal. Any RESTRICT row still pointing at them
  // (booking, login, product sale, voucher, membership, package, referral...) blocks it and is listed; only a contact-sync log row is deleted with them.
  if (customers.length) {
    const ids = customers.map((x) => x.id); const why = new Map();
    for (const fk of await restrictChildren(c, 'customers')) {
      if (CUSTOMER_LOG_CHILDREN.includes(fk.child)) continue;
      for (const x of (await c.query(`select distinct ${fk.ccol}::text id from public.${fk.child} where ${fk.ccol}::text = any($1::text[])`, [ids])).rows) why.set(x.id, [...(why.get(x.id) || []), fk.child]);
    }
    r.customersBlocked = customers.filter((x) => why.has(x.id)).map((x) => ({ name: x.name, phone: x.phone, blockedBy: why.get(x.id).join(', ') }));
    r.customersDeleted = customers.filter((x) => !why.has(x.id)).map((x) => ({ name: x.name, phone: x.phone }));
    await deleteTree(c, 'customers', 'id', ids.filter((id) => !why.has(id)), r.deleted);
  }
  // 0 NEW orphans: every FK into bookings/payments/booking_tips/product_sales (and the loose links some databases lack) resolves as well as before the removal
  const after = await orphanCounts(c);
  r.orphansBefore = before;
  r.orphansNew = Object.fromEntries(Object.entries(after).map(([k, n]) => [k, n - (before[k] || 0)]).filter(([, n]) => n > 0));
  return r;
}

async function orphanCounts(c) {
  const fks = (await c.query(`select cl.relname child, a.attname col, pc.relname parent from pg_constraint k join pg_class cl on cl.oid=k.conrelid join pg_class pc on pc.oid=k.confrelid
      join pg_attribute a on a.attrelid=k.conrelid and a.attnum = k.conkey[1] where k.contype='f' and pc.relname = any($1) and array_length(k.conkey,1)=1`, [['bookings', 'payments', 'booking_tips', 'product_sales', 'invoices', 'customers']])).rows;
  const loose = [['notifications', 'booking_id', 'bookings'], ['payment_requests', 'booking_id', 'bookings'], ['booking_therapists', 'booking_id', 'bookings'], ['invoice_prints', 'invoice_id', 'invoices'], ['invoice_print_counters', 'invoice_id', 'invoices']];
  const out = {};
  for (const [child, col, parent] of [...fks.map((f) => [f.child, f.col, f.parent]), ...loose]) {
    const n = Number((await c.query(`select count(*) n from public.${child} x where x.${col} is not null and not exists (select 1 from public.${parent} p where p.id = x.${col})`)).rows[0].n);
    if (n) out[`${child}.${col}`] = n;
  }
  return out;
}

// Pure: per day and status, Fresha's appointment count vs Zennly's booking count. Returns only the rows that differ.
export function perDayDiff(freshaRows, zennlyRows) {
  const m = new Map(); const k = (d, s) => `${d}|${s}`;
  for (const x of freshaRows) m.set(k(x.date, x.status), { date: x.date, status: x.status, fresha: (m.get(k(x.date, x.status))?.fresha || 0) + 1, zennly: 0 });
  for (const z of zennlyRows) { const e = m.get(k(z.date, z.status)) || { date: z.date, status: z.status, fresha: 0, zennly: 0 }; e.zennly += z.n; m.set(k(z.date, z.status), e); }
  return [...m.values()].filter((e) => e.fresha !== e.zennly).sort((a, b) => (a.date + a.status).localeCompare(b.date + b.status));
}

// The check the owner asked for: every day of the export range, bookings by status in Zennly = appointments by status in Fresha.
export async function perDayCheck(c, t, appts) {
  const rows = appts.map((a) => ({ date: a['Scheduled Date'], status: mapStatus(a.Status) })).filter((a) => a.date);
  const dates = rows.map((a) => a.date).sort(); const lo = dates[0], hi = dates.at(-1);
  const z = (await c.query(`select b.date::text date, b.status::text status, count(*)::int n from bookings b join branches br on br.id=b.branch_id where br.org_id=$1 and b.date between $2 and $3 group by 1,2`, [t.orgId, lo, hi])).rows;
  return { from: lo, to: hi, days: new Set(dates).size, diffs: perDayDiff(rows, z) };
}
