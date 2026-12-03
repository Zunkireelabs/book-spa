// Pure planner: Fresha tables -> what to insert. No I/O, no DB. Money in integer paisa.
import { parseDuration, toPaisa, parseDateTime, parseStamp, normRef, normName, mapStatus, uuid5 } from './parse.js';

const staffKey = (s) => normName(String(s).replace(/\./g, ''));
const WALKIN = 'walk-in';

// Allocate `total` paisa across weights pro-rata; the LAST item takes the rounding rest. Sums exactly.
export function allocate(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  const out = []; let used = 0;
  weights.forEach((w, i) => {
    const v = i === weights.length - 1 ? total - used : Math.round((total * w) / sum);
    out.push(v); used += v;
  });
  return out;
}

// Discount: invoice gross below the day's appointment sum by a clean 10/20/25 % (or any whole %) -> discount.
export function deriveDiscount(sumPaisa, grossPaisa) {
  if (grossPaisa >= sumPaisa || sumPaisa <= 0) return null;
  const diff = sumPaisa - grossPaisa;
  const pct = (diff / sumPaisa) * 100;
  return { discountPaisa: diff, pct: Math.round(pct * 100) / 100, clean: Math.abs(pct - Math.round(pct)) < 0.05 };
}

// Every way to give each pool item to one bill so that bill i receives exactly need[i]. Returns the assignments (item -> bill index); stops at 2
// (the caller only needs "exactly one"). Pools are a handful of appointments, so plain search is enough.
export function exactSplits(items, need) {
  const out = []; const left = [...need]; const pick = [];
  const go = (i) => {
    if (out.length > 1) return;
    if (i === items.length) { if (left.every((x) => x === 0)) out.push([...pick]); return; }
    for (let b = 0; b < left.length; b++) if (left[b] >= items[i]) { left[b] -= items[i]; pick.push(b); go(i + 1); pick.pop(); left[b] += items[i]; }
  };
  if (items.length <= 12) go(0);
  return out;
}

export function buildPlan({ clients, team, menu, appts, sales, payments, today, ns = '' }) {
  const report = { channels: {}, createdUnparsed: 0, ambiguous: [], noPhone: [], unknownStaff: [], money: [], overlaps: [], durationDiffers: 0, durationRows: [], pastBooked: [] };

  // ---- staff by "First L." key
  const teamByKey = new Map();
  for (const t of team) {
    if (t.Status && t.Status.toLowerCase() !== 'active') continue;
    const full = `${t['First Name']} ${t['Last Name']}`.trim();
    const parts = full.split(/\s+/);
    teamByKey.set(staffKey(`${parts[0]} ${parts.slice(1).join(' ')[0] || ''}`), full);
    teamByKey.set(staffKey(full), full);
  }
  const menuByName = new Map(menu.map((m) => [normName(m['Service Name']), m]));

  // ---- clients by name
  const byName = new Map();
  for (const c of clients) {
    const k = normName(c['Full Name'] || `${c['First Name']} ${c['Last Name']}`);
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(c);
  }
  // payments -> client id by (name, day) and by appointment ref
  const payClientByRef = new Map();
  const payClientByNameDay = new Map();
  for (const p of payments) {
    const day = parseStamp(p['Invoice date']).date;
    payClientByRef.set(normRef(p['Appointment ref']), p['Client ID']);
    const k = `${normName(p['Client name'])}|${day}`;
    if (!payClientByNameDay.has(k)) payClientByNameDay.set(k, new Set());
    payClientByNameDay.get(k).add(p['Client ID']);
  }

  // ---- appointment rows -> lines
  const lines = [];
  for (const a of appts) {
    const when = parseDateTime(a['Scheduled Date'], a.Time);
    const dur = parseDuration(a.Duration);
    const svc = menuByName.get(normName(a.Service));
    if (!svc) throw new Error(`Appointment service not on menu: "${a.Service}" (ref ${a['Ref #']})`);
    if (parseDuration(svc.Duration) !== dur) { report.durationDiffers++; report.durationRows.push({ ref: a['Ref #'], date: when.date, client: a.Client, service: a.Service, menu: parseDuration(svc.Duration), fresha: dur }); }
    const staff = teamByKey.get(staffKey(a.Staff));
    if (!staff) { report.unknownStaff.push(a.Staff); continue; }
    const name = a.Client;
    let walkIn = normName(name) === WALKIN;
    let customerFreshaId = null, ambiguous = false;
    if (!walkIn) {
      const cands = byName.get(normName(name)) || [];
      if (cands.length === 1) customerFreshaId = cands[0]['Client ID'];
      else if (cands.length > 1) {
        const viaRef = payClientByRef.get(normRef(a['Ref #']));
        const ids = viaRef ? new Set([viaRef]) : payClientByNameDay.get(`${normName(name)}|${when.date}`);
        const known = ids && [...ids].filter((id) => cands.some((c) => c['Client ID'] === id));
        if (known && known.length === 1) customerFreshaId = known[0];
        else { ambiguous = true; report.ambiguous.push({ name, date: when.date, ref: a['Ref #'] }); }
      } else { ambiguous = true; report.ambiguous.push({ name, date: when.date, ref: a['Ref #'], reason: 'not in clients file' }); }
    }
    const status = mapStatus(a.Status);
    const ch = a.Channel || '(blank)'; report.channels[ch] = (report.channels[ch] || 0) + 1;
    let createdOn = null;
    try { createdOn = parseStamp(a['Created on']); } catch { report.createdUnparsed++; }
    if (a.Status.trim().toLowerCase() === 'booked' && when.date <= today) report.pastBooked.push({ ref: a['Ref #'], date: when.date, name });
    lines.push({
      ref: a['Ref #'], refKey: normRef(a['Ref #']), key: `fresha-appt:${normRef(a['Ref #'])}`,
      requestId: uuid5(`${ns}|appt:${normRef(a['Ref #'])}`),
      name, walkIn, customerFreshaId, ambiguous, staff, service: svc['Service Name'], duration: dur,
      date: when.date, time: when.time, price: toPaisa(a.Price), status, future: when.date > today, createdOn,
      groupKey: `${walkIn || !customerFreshaId ? 'n:' + normName(name) : 'c:' + customerFreshaId}|${when.date}|${when.time}`,
    });
  }

  // ---- invoices -> the appointments each one pays (ZNLY-478). A Fresha payment row names ONE appointment (its "Appointment ref"): the bill's anchor.
  // The bill pays its anchor plus that client's other Completed appointments on the ANCHOR's day that no other bill anchors (a bill paid a day early
  // or late still finds them). Several bills on one client-day share that pool only when exactly one split makes every bill's appointments equal its
  // gross; otherwise each keeps its anchor and the pool is listed (never guessed). A bill with no ref falls back to (client, invoice day).
  const invoices = [];
  const payByInvoice = new Map();
  for (const p of payments) {
    const no = p['Invoice number'];
    if (!payByInvoice.has(no)) payByInvoice.set(no, []);
    payByInvoice.get(no).push({ no: p['Payment number'], invoice: no, mode: p['Payment method'], amount: toPaisa(p.Amount), stamp: parseStamp(p['Payment date']), type: p['Transaction type'], ref: normRef(p['Appointment ref']) });
  }
  const lineByRef = new Map(lines.map((l) => [l.refKey, l]));
  const dayKey = (l) => `${normName(l.name)}|${l.date}`;
  const bills = sales.map((s) => {
    const pays = payByInvoice.get(s['Invoice #']) || [];
    const a = pays.map((p) => lineByRef.get(p.ref)).find((l) => l && l.status === 'Completed') || null;
    return { no: s['Invoice #'], status: s.Status, gross: toPaisa(s['Gross total']), tips: toPaisa(s.Tips), day: parseStamp(s['Invoice Date']).date, name: normName(s.Client), payments: pays, paid: pays.reduce((x, p) => x + p.amount, 0), anchor: a };
  });
  const anchored = new Set(bills.filter((b) => b.anchor).map((b) => b.anchor.refKey));
  const taken = new Set(anchored);
  const pool = (k) => lines.filter((l) => l.status === 'Completed' && !taken.has(l.refKey) && dayKey(l) === k);
  const byAnchorDay = new Map();
  for (const b of bills) if (b.anchor) { const k = dayKey(b.anchor); if (!byAnchorDay.has(k)) byAnchorDay.set(k, []); byAnchorDay.get(k).push(b); }
  for (const [k, bs] of byAnchorDay) {
    const U = pool(k);
    bs.forEach((b) => { b.ls = [b.anchor]; });
    if (bs.length === 1) bs[0].ls.push(...U);
    else {
      if (U.length) {
        const sols = exactSplits(U.map((l) => l.price), bs.map((b) => b.gross - b.anchor.price));
        if (sols.length === 1) sols[0].forEach((bi, ui) => bs[bi].ls.push(U[ui]));
        else report.money.push({ kind: 'pool-not-split', day: k.split('|')[1], invoices: bs.map((b) => `${b.no}:${b.gross / 100}`), refs: U.map((l) => l.ref), splits: sols.length });
      }
      report.money.push({ kind: 'two-invoices-one-day', name: k.split('|')[0], day: k.split('|')[1], invoices: bs.map((b) => `${b.no}:${b.gross / 100}`), apptSum: [...bs.flatMap((b) => b.ls), ...U].reduce((a, l) => a + l.price, 0) / 100 });
    }
    bs.forEach((b) => b.ls.forEach((l) => taken.add(l.refKey)));
  }
  // fallback: no usable ref -> (client, invoice day), lines not already on a bill; with several such bills the one closest to the sum takes them
  const fb = new Map();
  for (const b of bills) if (!b.anchor) { const k = `${b.name}|${b.day}`; if (!fb.has(k)) fb.set(k, []); fb.get(k).push(b); }
  for (const [k, bs] of fb) {
    const ls = pool(k); const sum = ls.reduce((a, l) => a + l.price, 0);
    const main = bs.length === 1 ? bs[0] : [...bs].sort((a, b) => Math.abs(a.gross - sum) - Math.abs(b.gross - sum))[0];
    for (const b of bs) b.ls = b === main ? ls : [];
    ls.forEach((l) => taken.add(l.refKey));
  }
  const order = new Map(lines.map((l, i) => [l.refKey, i])); // export order, as before, so the discount split of an unchanged bill stays to the paisa
  for (const b of bills) {
    const ls = (b.ls || []).sort((x, y) => order.get(x.refKey) - order.get(y.refKey)); const sum = ls.reduce((a, l) => a + l.price, 0);
    const rec = { no: b.no, status: b.status, gross: b.gross, tips: b.tips, day: b.day, name: b.name, lines: ls, sum, payments: b.payments, paid: b.paid, attached: ls.length > 0, byRef: !!b.anchor, anchorRef: b.anchor?.refKey ?? null, extra: 0 };
    if (rec.attached) {
      rec.discount = deriveDiscount(sum, b.gross);
      // the bill sold something besides its appointments (no item names in the files): ONE unspecified line at the exact amount, never a guessed product
      if (b.gross > sum) { rec.extra = b.gross - sum; report.money.push({ kind: 'gross-above-appointments', inv: b.no, status: b.status, gross: b.gross / 100, apptSum: sum / 100, diff: rec.extra / 100 }); }
    } else if (b.status !== 'Voided') report.money.push({ kind: 'no-completed-appointment', inv: b.no, status: b.status, gross: b.gross / 100, paid: b.paid / 100, day: b.day });
    if (b.status !== 'Paid') report.money.push({ kind: 'not-fully-paid', inv: b.no, status: b.status, gross: b.gross / 100, paid: b.paid / 100 });
    invoices.push(rec);
  }

  // ---- booking rows: group + discount allocation
  const discountByRef = new Map();
  for (const inv of invoices) if (inv.attached && inv.discount) {
    const alloc = allocate(inv.discount.discountPaisa, inv.lines.map((l) => l.price));
    inv.lines.forEach((l, i) => discountByRef.set(l.refKey, alloc[i]));
    if (!inv.discount.clean) report.money.push({ kind: 'odd-discount-percent', inv: inv.no, pct: inv.discount.pct });
  }
  const groups = new Map();
  for (const l of lines) {
    l.discount = discountByRef.get(l.refKey) || 0;
    if (!groups.has(l.groupKey)) groups.set(l.groupKey, []);
    groups.get(l.groupKey).push(l);
  }
  const groupList = [...groups.entries()].filter(([, v]) => v.length > 1).map(([k, v]) => ({ key: k, groupId: uuid5(`${ns}|group:${k}`), refs: v.map((l) => l.refKey) }));
  const groupIdByRef = new Map(); for (const g of groupList) for (const r of g.refs) groupIdByRef.set(r, g.groupId);
  for (const l of lines) l.groupId = groupIdByRef.get(l.refKey) || null;

  // ---- overlaps (non-cancelled, same staff, true durations)
  const act = lines.filter((l) => l.status !== 'Cancelled' && l.status !== 'No Show');
  const byStaffDay = new Map();
  for (const l of act) { const k = `${l.staff}|${l.date}`; if (!byStaffDay.has(k)) byStaffDay.set(k, []); byStaffDay.get(k).push(l); }
  const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  for (const v of byStaffDay.values()) {
    v.sort((a, b) => mins(a.time) - mins(b.time));
    for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) {
      if (mins(v[j].time) < mins(v[i].time) + v[i].duration) report.overlaps.push({ a: v[i].refKey, b: v[j].refKey, staff: v[i].staff, date: v[i].date, future: v[i].future });
    }
  }
  return { lines, invoices, groups: groupList, report };
}
