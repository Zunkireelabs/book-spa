// Owner review sheet (names allowed: written only under temp_ss/client-data, never committed).
import { toPaisa } from './parse.js';

const md = (rows, cols) => rows.length ? [`| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${cols.map((c) => String(r[c] ?? '')).join(' | ')} |`)].join('\n') : '_none_';
const days = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 864e5);
const money = (p) => (p / 100).toFixed(2);

const DEFAULT_METHODS = ['Cash', 'Mastercard', 'Visa', 'Khalti', 'eSewa', 'IME Pay', 'MobileBanking', 'Cheque'];
export function ownerSheet({ plan, catalog, setup, history, x, appMethods, modeMap = {}, customersDelta, productsDelta }) {
  const R = plan.report, o = [];
  const h = (t) => o.push(`\n## ${t}\n`);
  o.push('# Sami\'s Fresha import: owner review sheet (suggestions only, nothing below is applied)');
  if (setup && history) {
    const unattached = plan.invoices.filter((i) => !i.attached), above = R.money.filter((m) => m.kind === 'gross-above-appointments');
    const rec = history.reconciliation;
    o.push('\n## In plain words (read this first)\n');
    o.push(`- Imported from Fresha: ${setup.customers.created} clients, ${setup.staff.created} staff, ${setup.services.created} services, ${setup.products.created} products with their stock, and ${history.inserted + history.existing} bookings (1-22 Nov history plus the bookings up to 22 Dec), with the payments, discounts and tips.`);
    o.push(`- Every booking keeps its Fresha price, its Fresha length and its Fresha staff member. Discounts are recorded as discounts, so November sales match Fresha apart from the money listed below.`);
    o.push(`- Please decide: ${R.pastBooked.length} past appointments are still "Booked" in Fresha (shown as Confirmed until you rule on each: done, cancelled or no-show). Section 1.`);
    o.push(`- Please decide: ${R.ambiguous.length} appointments are for a client name that exists twice. They are kept under the typed name; open each one in the app and pick the right client. Section 3.`);
    o.push(`- Please check: ${history.failedFuture.length} future booking clashes with the same staff member (section 2), and every staff member got 09:00-20:00 every day as a starting schedule: set the real ones.`);
    o.push(`- Not imported, because Zennly has no booking to put them on: ${unattached.length} invoices with money Sami's took (${money(unattached.reduce((a, i) => a + i.paid, 0))}) and ${money(rec.orphanAboveAppointments * 100)} paid above the appointments of ${above.length} other invoices. These are listed in section 5 with a suggestion each; nothing was guessed. Until you rule, Zennly's November payments will be lower than Fresha's by exactly ${money(unattached.reduce((a, i) => a + i.paid, 0) + rec.orphanAboveAppointments * 100)}.`);
    o.push(`- Not in the Fresha export at all, so not imported: product sales lines, vouchers, memberships, packages.`);
    o.push(`- ${setup.lists.noPhone.length} clients have no phone number and ${setup.lists.sharedMobile.length} phone numbers are shared by two people: both kept, nobody merged (section 4).`);
    o.push(`- Invoices not fully paid (part paid, unpaid or voided) are listed in section 6; ${plan.invoices.filter((i) => i.discount && !i.discount.clean).length} discounts are not round percentages and are listed in section 7.`);
  }
  if (history && (history.existing > 0 || customersDelta || productsDelta)) {
    h('Changes since the previous import (delta)');
    o.push(`New appointments added: ${history.inserted}. Already in Zennly: ${history.existing}. Appointments that CHANGED in Fresha since: ${history.changed.length} (${history.applied.length || history.skipped.length ? `applied ${history.applied.length}, NOT applied ${history.skipped.length}: reasons below` : 'listed below, NOT applied'}).`);
    o.push(md(history.changed.map((c) => ({ ref: c.ref, client: c.client, date: c.date, changed: c.kinds.join('+'), was: `${c.was.status} ${c.was.price} ${c.was.date} ${c.was.time}`, now: `${c.now.status} ${c.now.price} ${c.now.date} ${c.now.time}` })), ['ref', 'client', 'date', 'changed', 'was', 'now']));
    const st = history.changed.filter((c) => c.kinds.includes('status'));
    o.push(`\nStatus-only changes (e.g. Booked to Cancelled/Completed): ${st.filter((c) => c.kinds.length === 1).length} of ${st.length}.`);
    if (history.skipped.length) {
      o.push(`\nNOT applied (left exactly as Zennly has them; Fresha's version is in the list above): ${history.skipped.length}\n` + md(history.skipped.map((c) => ({ ref: c.ref, client: c.client, date: c.date, changed: c.kinds.join('+'), reason: c.reason })), ['ref', 'client', 'date', 'changed', 'reason']));
      if (history.heldInvoices.length) o.push(`\nPayments of those bookings were NOT added (${money(history.heldInvoices.reduce((a, i) => a + i.paid, 0) * 100)} on invoices ${history.heldInvoices.map((i) => i.inv).join(', ')}): add them by hand once the booking is settled.`);
    }
    if (history.gone.length) o.push(`\nGone from Fresha (deleted there, still in Zennly): ${history.gone.length}; cancelled by this run: ${history.gone.filter((g) => g.action === 'cancelled').length}. Nothing is deleted: a cancelled booking keeps its record and the reason.\n` + md(history.gone.map((g) => ({ ref: g.ref, booking: g.booking, day: g.date, was: g.was, action: g.action, reason: g.reason })), ['ref', 'booking', 'day', 'was', 'action', 'reason']));
    if (history.doubleEntry?.length) o.push(`\nNOT added, Zennly already has this visit (same client, day and time; booked in Zennly or online): ${history.doubleEntry.length}. Its Fresha payments were not added either.\n` + md(history.doubleEntry, ['ref', 'client', 'date', 'time', 'service', 'booking', 'zennlyService', 'source']));
    if (history.sameDayCheck?.length) o.push(`\nAdded, but please check: the same client also has a Zennly booking that day at another time (possible double entry): ${history.sameDayCheck.length}\n` + md(history.sameDayCheck, ['ref', 'client', 'date', 'time', 'service', 'booking', 'zennlyTime', 'zennlyService', 'source']));
    if (history.heldInvoices.length && !history.skipped.length) o.push(`\nFresha payments NOT added (${money(history.heldInvoices.reduce((a, i) => a + i.paid, 0) * 100)}): add them by hand once you have checked each bill.\n` + md(history.heldInvoices, ['inv', 'paid', 'alreadyIn', 'why']));
    if (history.kept.length) o.push(`\nKept by owner (apply-changes never touches these): ${history.kept.length}\n` + md(history.kept.map((k) => ({ booking: k.booking_number, status: k.status, day: k.date, time: k.time, from_fresha_import: k.imported })), ['booking', 'status', 'day', 'time', 'from_fresha_import']));
    if (history.applied.length) o.push(`\nApplied from Fresha (fields first, status last): ${history.applied.length}. Kinds: ${Object.entries(history.applied.flatMap((c) => c.kinds).reduce((m, k) => ({ ...m, [k]: (m[k] || 0) + 1 }), {})).map(([k, n]) => `${k} ${n}`).join(', ')}.`);
    if (customersDelta) o.push(`\nNew clients added: ${customersDelta.created} (already there: ${customersDelta.existing}, never changed).`);
    if (productsDelta) o.push(`\nProducts: ${productsDelta.created} new, ${productsDelta.stockChanged.length} stock figures moved to the Fresha figure (new stock movement each), ${productsDelta.priceDiffers.length} prices differ (reported only):\n` + md(productsDelta.stockChanged, ['name', 'from', 'to']));
  }
  h('1. Past appointments still "Booked" in Fresha (imported as Confirmed; decide each: Completed / Cancelled / No Show)');
  o.push(md(R.pastBooked.map((p) => ({ ref: p.ref, date: p.date, client: p.name })), ['ref', 'date', 'client']));
  h('2. Future bookings that clash with the same staff member (guard refused or overlap)');
  o.push(md(R.overlaps.filter((p) => p.future).map((p) => ({ staff: p.staff, date: p.date, refs: `${p.a} / ${p.b}` })), ['staff', 'date', 'refs']));
  if (history) o.push('\nNot inserted by a guard:\n' + md(history.failedFuture, ['ref', 'date', 'staff', 'why']));
  if (history?.overGuard?.length) o.push('\nInserted over the guard (Fresha wins; audit log AVAILABILITY_OVERRIDE on each):\n' + md(history.overGuard, ['ref', 'date', 'time', 'staff', 'client', 'service', 'why']));
  h('3. Same name for different clients (booking kept under the typed name, NOT linked; link them in the app)');
  o.push(md(R.ambiguous.map((p) => ({ client: p.name, date: p.date, ref: p.ref })), ['client', 'date', 'ref']));
  h('4. Clients with no (usable) phone');
  if (setup) o.push(`${setup.lists.noPhone.length} clients have no phone. Unparsable numbers (kept without phone):\n` + md(setup.lists.badPhone, ['name', 'raw']) + '\n\nShared mobile numbers (first-added keeps it, others store it as additional phone + tag shared-mobile):\n' + md(setup.lists.sharedMobile.map((s) => ({ phone: s.phone, people: s.names.join(' / ') })), ['phone', 'people']));
  h('5. Money not attached to a booking (real money Sami\'s took; applied to nothing)');
  const prodPrices = x.products.rows.map((p) => toPaisa(p['Full price'])).filter(Boolean);
  const svcPrices = x.menu.rows.map((m) => toPaisa(m['Retail Price']));
  const apptsByClient = new Map();
  for (const l of plan.lines) { const k = l.name.toLowerCase(); (apptsByClient.get(k) || apptsByClient.set(k, []).get(k)).push(l); }
  const cases = [];
  for (const inv of plan.invoices.filter((i) => !i.attached)) {
    const near = (apptsByClient.get(inv.name) || []).map((l) => ({ l, d: days(l.date, inv.day) })).filter((e) => e.d <= 3).sort((a, b) => a.d - b.d)[0];
    const looksProduct = prodPrices.some((p) => [1, 2, 3, 4, 5].some((n) => p * n === inv.gross));
    const looksService = svcPrices.includes(inv.gross);
    cases.push({ invoice: inv.no, client: inv.name, date: inv.day, status: inv.status, gross: money(inv.gross), paid: money(inv.paid),
      suggestion: near ? `same-client appointment ${near.l.date} (${near.l.status}, ${money(near.l.price)}) ${near.d} day(s) away` : looksProduct ? 'no appointment: amount equals product price(s), likely a product sale' : looksService ? 'no appointment: equals a service price' : 'no appointment: product / voucher / gift sale? amount matches no product or service price' });
  }
  o.push(md(cases, ['invoice', 'client', 'date', 'status', 'gross', 'paid', 'suggestion']));
  o.push('\nPaid above the day\'s appointment total (extra beyond the appointments, not stored):\n' + md(R.money.filter((m) => m.kind === 'gross-above-appointments').map((m) => ({ invoice: m.inv, status: m.status, gross: m.gross, appointments: m.apptSum, extra: m.diff })), ['invoice', 'status', 'gross', 'appointments', 'extra']));
  o.push('\nClient-days with two invoices:\n' + md(R.money.filter((m) => m.kind === 'two-invoices-one-day').map((m) => ({ client: m.name, day: m.day, invoices: m.invoices.join(' '), appointmentsTotal: m.apptSum })), ['client', 'day', 'invoices', 'appointmentsTotal']));
  h('6. Part Paid / Unpaid / Voided invoices');
  o.push(md(plan.invoices.filter((i) => i.status !== 'Paid').map((i) => ({ invoice: i.no, client: i.name, day: i.day, status: i.status, gross: money(i.gross), paid: money(i.paid), attached: i.attached })), ['invoice', 'client', 'day', 'status', 'gross', 'paid', 'attached']));
  h('7. Discounts written as exact money (not a clean %)');
  o.push(md(plan.invoices.filter((i) => i.discount && !i.discount.clean).map((i) => ({ invoice: i.no, client: i.name, day: i.day, appointments: money(i.sum), invoice_gross: money(i.gross), percent: i.discount.pct })), ['invoice', 'client', 'day', 'appointments', 'invoice_gross', 'percent']));
  o.push(`\nClean-% discounts: ${plan.invoices.filter((i) => i.discount && i.discount.clean).length} invoices.`);
  h('8. Appointments whose Fresha duration differs from the menu (stored with the Fresha minutes)');
  o.push(md(R.durationRows, ['ref', 'date', 'client', 'service', 'menu', 'fresha']));
  o.push('\nA later reschedule inside the app re-derives the end time from the service duration (normal app behaviour).');
  h('9. Defaults the owner confirms');
  o.push('- Every active staff member got the branch hours (09:00-20:00, 7 days) as a DEFAULT weekly schedule: confirm each person\'s real schedule.');
  o.push('- Fresha "Booked" = Confirmed (the app has no "Booked" status).');
  if (setup) o.push('- Roles to set in each team member\'s Access section:\n' + md(setup.lists.roles.map((r) => ({ name: r.name, fresha: r.fresha, zennly: r.zennly })), ['name', 'fresha', 'zennly']));
  h('9b. How the booking came in, and payment method names');
  o.push('Booking channel (NOT stored: Zennly has no field for it that fits):\n' + md(Object.entries(R.channels).map(([channel, count]) => ({ channel, count })), ['channel', 'count']));
  const leaf = (appMethods || DEFAULT_METHODS).flatMap((m) => (typeof m === 'string' ? [m] : m.subMethods?.length ? m.subMethods : [m.name]));
  const used = {}; for (const i of plan.invoices) for (const p of i.payments) used[p.mode] = (used[p.mode] || 0) + 1;
  o.push('\nPayment methods in the Fresha export, how they were stored, and the names this spa\'s checkout offers (pick the right one for QR PAYMENT / Other; a different name later is a quick change):\n' + md(Object.entries(used).map(([m, n]) => ({ fresha: m, payments: n, stored_as: modeMap[m] ?? m })), ['fresha', 'payments', 'stored_as']) + `\n\nCheckout offers: ${leaf.join(', ')}`);
  if (history) {
    const rec = history.reconciliation;
    h('10. Reconciliation (to the rupee)');
    o.push(`CSV payments ${rec.csvPayments} = DB payments ${rec.dbPayments} + tips ${rec.dbTips} + not attached (section 5) ${rec.notImportedPaid} + above appointment totals ${rec.orphanAboveAppointments}: ${rec.moneyIdentity ? 'BALANCES' : 'DOES NOT BALANCE'}`);
  }
  if (catalog && history?.removal) { // ZNLY-558 --fresha-wins: Fresha is the only truth for this org
    const v = history.removal; const sum = (xs) => xs.reduce((a2, y) => a2 + Number(y.amount), 0).toFixed(2);
    h('Fresha wins: guards overridden (Fresha\'s value replaced Zennly\'s; old → new is in the change list above)');
    o.push(md(history.overridden.map((y) => ({ ref: y.ref, client: y.client, date: y.date, changed: y.kinds.join('+'), guard: y.guard })), ['ref', 'client', 'date', 'changed', 'guard']));
    if (history.cancelledWithMoney?.length) o.push(`\nCancelled by Fresha while paid (no refund row made; Fresha shows none): ${history.cancelledWithMoney.map((y) => y.booking_number).join(', ')}`);
    h(`Fresha wins: bookings ${v.mode === 'delete' ? 'DELETED' : 'to remove (listed only)'}: not in any Fresha export (${v.bookings.length})`);
    o.push(md(v.bookings.map((y) => ({ ...y, amount: Number(y.amount).toFixed(2) })), ['booking_number', 'date', 'time', 'status', 'customer_name', 'service', 'amount', 'source', 'created_at']));
    if (v.kept.length) o.push(`\nNot in Fresha but on the owner's keep-list, so NOT removed: ${v.kept.length}\n` + md(v.kept, ['booking_number', 'date', 'time', 'status', 'customer_name', 'service', 'source']));
    h(`Fresha wins: money ${v.mode === 'delete' ? 'removed' : 'to remove (listed only)'}: recorded in Zennly, not in Fresha`);
    o.push(`Payments: ${v.payments.length} (Rs ${sum(v.payments)}). Tips: ${v.tips.length} (Rs ${sum(v.tips)}). Product sales: ${v.productSales.length} (Rs ${sum(v.productSales)}).\n`);
    o.push(md(v.payments, ['booking_number', 'amount', 'method', 'recorded_by', 'at', 'notes']));
    if (v.tips.length) o.push('\n' + md(v.tips, ['booking_number', 'amount', 'recorded_by', 'at']));
    if (v.productSales.length) o.push('\n' + md(v.productSales, ['product_name', 'amount', 'method', 'recorded_by', 'at']));
    if (v.mode === 'delete') o.push(`\nRows deleted, children first: ${Object.entries(v.deleted).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}. New orphan rows after: ${Object.keys(v.orphansNew).length ? JSON.stringify(v.orphansNew) : '0'}.`);
    h('Fresha wins: clients, services, products, staff');
    o.push(`Clients updated to Fresha's name/phone/email: ${catalog.customers.length}\n` + md(catalog.customers, ['name', 'changes']));
    o.push(`\nClients with a login, NOT changed (decide by hand): ${catalog.customersLogin.length}\n` + md(catalog.customersLogin, ['name', 'changes']));
    if (catalog.customersRefused.length) o.push(`\nClient changes the database refused (e.g. phone already used): ${catalog.customersRefused.length}\n` + md(catalog.customersRefused, ['name', 'changes', 'why']));
    if (v.mode === 'delete') {
      h(`Fresha wins: clients only in Zennly, deleted (in no Fresha export, nothing left on them after the removal): ${v.customersDeleted.length}`);
      o.push(md(v.customersDeleted, ['name', 'phone']));
      if (v.customersBlocked.length) o.push(`\nClients only in Zennly, NOT deleted (something still points at them): ${v.customersBlocked.length}\n` + md(v.customersBlocked, ['name', 'phone', 'blockedBy']));
    } else o.push(`\nClients only in Zennly (kept, not deleted): ${catalog.zennlyOnlyCustomers.length}\n` + md(catalog.zennlyOnlyCustomers, ['name', 'phone', 'login']));
    o.push(`\nServices updated (price/duration/category): ${catalog.services.length}\n` + md(catalog.services, ['name', 'changes']) + `\n\nServices added from Fresha: ${catalog.servicesNew.length}\n` + md(catalog.servicesNew, ['name', 'price', 'minutes', 'category']) + `\n\nServices only in Zennly (kept): ${catalog.zennlyOnlyServices.length}\n` + md(catalog.zennlyOnlyServices, ['name', 'price']));
    o.push(`\nProducts updated (price/category): ${catalog.products.length}\n` + md(catalog.products, ['name', 'changes']) + `\n\nProducts only in Zennly (kept): ${catalog.zennlyOnlyProducts.length}\n` + md(catalog.zennlyOnlyProducts, ['name', 'price']));
    o.push(`\nStaff (listed only: the name is the match key and staff rows carry logins). Differences: ${catalog.staffDiffs.length}\n` + md(catalog.staffDiffs, ['name', 'changes']) + `\n\nOnly in Zennly: ${catalog.zennlyOnlyStaff.length}\n` + md(catalog.zennlyOnlyStaff, ['name', 'active']) + `\n\nActive in Fresha, missing in Zennly: ${catalog.freshaOnlyStaff.length}\n` + md(catalog.freshaOnlyStaff, ['name', 'status']));
    h(`Per-day check: bookings by day and status, Zennly vs Fresha (${history.perDay.from} to ${history.perDay.to}, ${history.perDay.days} days)`);
    o.push(history.perDay.diffs.length ? md(history.perDay.diffs, ['date', 'status', 'fresha', 'zennly']) : 'Every day matches: 0 differences.');
  }
  return o.join('\n') + '\n';
}
