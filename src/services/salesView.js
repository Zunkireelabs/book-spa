// Pure view-model for Sales & Finance (ZNLY-476): labels, grouping and the "why sales and money in differ" line for the Daily summary,
// the row/card helpers for All sales and Payments. Numbers come from get_sales_day / get_sales_rows / get_payments_rows (migration 452);
// nothing here recomputes money. Unit-tested in salesView.test.js.
import { dayMoneyView, methodLabel } from '../lib/dayMoney';

const num = (v) => Number(v) || 0;
/** Money with paise, always 2 decimals (the sales tables must add up to the paisa). `amt` has no currency, `money` has. */
export const amt = (n) => num(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (n) => `NPR ${amt(n)}`;
export const signedAmt = (n) => `${num(n) < 0 ? '−' : '+'} ${amt(Math.abs(num(n)))}`;

/** The server said no (role or no price access, 42501): a plain denial, never a Retry. */
export const isDenied = (error) => error?.code === '42501';

// ---------- All sales ----------
export const SALE_TYPES = [
  { id: 'service', label: 'Services' }, { id: 'product', label: 'Products' }, { id: 'voucher', label: 'Vouchers' },
  { id: 'package', label: 'Packages' }, { id: 'membership', label: 'Memberships' },
];
export const SALE_STATUS = {
  Completed: { label: 'Completed', dot: '#15803D', pill: 'bg-[#ECFDF5] text-[#047857]' },
  'No-show fee': { label: 'No-show fee', dot: '#6B7280', pill: 'bg-[#F3F4F6] text-[#4B5563]' },
  'Late-cancel fee': { label: 'Late-cancel fee', dot: '#6B7280', pill: 'bg-[#F3F4F6] text-[#4B5563]' },
  'Part refunded': { label: 'Part refunded', dot: '#D97706', pill: 'bg-[#FFFBEB] text-[#B45309]' },
  Refunded: { label: 'Refunded', dot: '#DC2626', pill: 'bg-[#FEF2F2] text-[#B91C1C]' },
  Prepaid: { label: 'Prepaid', dot: '#1D4ED8', pill: 'bg-[#EFF6FF] text-[#1D4ED8]' },
};
export const SALE_STATUS_OPTIONS = Object.keys(SALE_STATUS).map((id) => ({ id, label: id }));
/** Statuses that are sales (the Total sales card filters to these; Prepaid is the other card). */
export const BILL_STATUSES = ['Completed', 'No-show fee', 'Late-cancel fee', 'Part refunded', 'Refunded'];
export const SALE_SORTS = {
  date_desc: { label: 'Newest' }, date_asc: { label: 'Oldest' }, amount_desc: { label: 'Biggest amount' }, amount_asc: { label: 'Smallest amount' }, customer: { label: 'Customer A–Z' },
};
export const PAY_SORTS = SALE_SORTS;
export const SALE_TYPE_LABEL = { service: 'Services', product: 'Product', voucher: 'Voucher', package: 'Package', membership: 'Membership' };

/** "Services + product" style text for the What column: the server's item names, with the type for prepaid / product sales. */
export const saleWhat = (r) => (r.kind === 'service' ? r.items : (r.kind === 'product' ? `Product · ${r.items}` : r.items));

/** Where a click on a sale / payment row goes: the booking panel, or the owning page with ?open=. Null = nothing to open (a stand-alone product sale). */
export const rowTarget = (kind, refId) => {
  if (!refId) return null;
  if (kind === 'service' || kind === 'booking') return { type: 'booking', id: refId };
  if (kind === 'voucher') return { type: 'page', view: 'vouchers', id: refId };
  if (kind === 'package') return { type: 'page', view: 'packages', id: refId };
  if (kind === 'membership') return { type: 'page', view: 'memberships', id: refId };
  return null;
};

/** Cards over the whole range of All sales (they are also the filters): sales + prepaid pick a status group, the others are numbers. */
export const SALES_SEGMENTS = [
  { id: 'sales', label: 'Total sales (earned)', color: '#2D5A27' },
  { id: 'prepaid', label: 'Prepaid sold', color: '#1D4ED8' },
  { id: 'due', label: 'Still due on these sales', color: '#D97706' },
  { id: 'tips', label: 'Tips', color: '#8A8A90' },
  { id: 'count', label: 'Sales listed', color: '#515152' },
];
export const salesStats = (t) => ({
  sales: { count: amt(t?.sales), hint: 'Services, products and fees kept' },
  prepaid: { count: amt(t?.prepaid_sold), hint: 'Counts as sales when used' },
  due: { count: amt(t?.due), hint: 'Not paid yet on completed bills' },
  tips: { count: amt(t?.tips), hint: "Staff's money, not in sales" },
  count: { count: String(num(t?.count)), hint: `${num(t?.bills)} bills + ${num(t?.prepaid_count)} prepaid` },
});
/** Which card is lit for the current status filter. */
export const salesSelected = (statuses) => {
  if (!statuses.length) return null;
  if (statuses.length === 1 && statuses[0] === 'Prepaid') return 'prepaid';
  return statuses.length === BILL_STATUSES.length && statuses.every((s) => BILL_STATUSES.includes(s)) ? 'sales' : null; // exactly the card's set: a single status lights no card, so card and chip never disagree
};

// ---------- Payments ----------
export const PAY_KINDS = [
  { id: 'payment', label: 'Payments' }, { id: 'refund', label: 'Refunds' }, { id: 'tip', label: 'Tips' },
  { id: 'booking', label: 'Booking payments' }, { id: 'product', label: 'Product sales' }, { id: 'voucher', label: 'Voucher sales' },
  { id: 'package', label: 'Package sales' }, { id: 'membership', label: 'Membership top-ups' },
];
/** "Cash", "Refund", "Tip", "Membership" for a payment row. Refunds have no method of their own (the drawer pays them back). */
export const payMethod = (r) => (r.kind === 'refund' ? 'Refund' : r.kind === 'tip' ? 'Tip' : methodLabel(r.mode));
/** The small grey tag after the method: why this row is not plain money in. */
export const payTag = (r) => {
  if (r.kind === 'tip') return 'not in totals';
  if (r.prepaid) return 'prepaid · not money in';
  if (r.advance) return 'advance for a later booking';
  return '';
};
/** Cards on Payments: Money in, one per real method (biggest first), Paid from prepaid, Tips. Method / prepaid / tips cards are filters. */
export const paymentCards = (t) => {
  const by = Object.entries(t?.by_method || {}).map(([m, v]) => ({ id: `m:${m}`, label: methodLabel(m), mode: m, value: num(v) })).sort((a, b) => b.value - a.value);
  const segments = [
    { id: 'in', label: 'Money in', color: '#2D5A27' },
    ...by.map((b) => ({ id: b.id, label: b.label, color: '#DAA520' })),
    { id: 'prepaid', label: 'Paid from prepaid', color: '#8A8A90' },
    { id: 'tips', label: 'Tips', color: '#8A8A90' },
  ];
  const stats = { in: { count: amt(t?.money_in), hint: `${amt(t?.collected)} taken − ${amt(t?.refunds)} refunds` }, prepaid: { count: amt(t?.paid_from_prepaid), hint: 'Not money in' }, tips: { count: amt(t?.tips), hint: 'Not in totals' } };
  by.forEach((b) => { stats[b.id] = { count: amt(b.value), hint: '' }; });
  return { segments, stats, byId: Object.fromEntries(by.map((b) => [b.id, b.mode])) };
};

/** Tailwind needs whole class names: the desktop strip is as wide as it has cards (never an empty boxed gap). */
export const stripCols = (n) => ({ 1: 'lg:grid-cols-1', 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5', 6: 'lg:grid-cols-6' }[Math.min(Math.max(n, 1), 6)]);

// ---------- Daily summary ----------
export const LINE_LABEL = { service: 'Services', addon: 'Add-ons', product: 'Products', noshow: 'No-show fees', latecancel: 'Late-cancel fees' };
export const PREPAID_LABEL = { voucher: 'Vouchers', package: 'Packages', membership: 'Memberships' };
const isEmptyLine = (l) => !num(l.qty) && !num(l.gross) && !num(l.refund);

/** The "What you sold" table: item lines (gross), the refunds on them, the total. Empty lines hide unless `showEmpty`. */
export function soldTable(d, showEmpty = false) {
  const lines = (d?.lines || []).map((l) => ({ ...l, label: LINE_LABEL[l.key] || l.key, empty: isEmptyLine(l) }));
  const refund = lines.reduce((s, l) => s + num(l.refund), 0);
  const refundQty = lines.reduce((s, l) => s + num(l.refund_qty), 0);
  const prepaid = (d?.prepaid || []).map((l) => ({ ...l, label: PREPAID_LABEL[l.key] || l.key, empty: !num(l.qty) && !num(l.amount) }));
  return {
    rows: lines.filter((l) => showEmpty || !l.empty),
    refund, refundQty,
    qty: lines.reduce((s, l) => s + num(l.qty), 0),
    total: num(d?.sales),
    prepaidRows: prepaid.filter((l) => showEmpty || !l.empty),
    prepaidQty: prepaid.reduce((s, l) => s + num(l.qty), 0),
    prepaidTotal: num(d?.prepaid_sold),
    hidden: lines.filter((l) => l.empty).length,
    nothing: lines.every((l) => l.empty) && prepaid.every((l) => l.empty) && !num(d?.money_in) && !num(d?.refunds_paid) && !num(d?.tips?.amount),
  };
}

/** "How it was paid": a row per real method with its share of the money taken. */
export function methodTable(d) {
  const rows = (d?.by_method || []).map((m) => ({ mode: m.mode, label: methodLabel(m.mode), collected: num(m.collected), refunds: num(m.refunds), net: num(m.net) }));
  const top = Math.max(1, ...rows.map((r) => r.collected));
  return { rows: rows.map((r) => ({ ...r, share: Math.round((r.collected / top) * 100) })), moneyIn: num(d?.money_in), refunds: num(d?.refunds_paid), taken: num(d?.taken) };
}

/** Paid-from-prepaid split ("membership 1,000 · voucher 600"), biggest kinds that have money only. */
export function prepaidSplit(d) {
  const by = d?.paid_from_prepaid?.by || {};
  return [['membership', 'membership'], ['package', 'package'], ['voucher', 'voucher'], ['other', 'other credit']]
    .filter(([k]) => num(by[k]) > 0).map(([k, label]) => `${label} ${amt(by[k])}`).join(' · ');
}

/**
 * The line under the cards: why Total sales and Money in differ, term by term (Business health's rule). Terms with no money are left out.
 * Each term is { label, value } with a sign already in the label; the sums are server numbers, nothing is recomputed except the net refunds.
 */
export function bridgeTerms(d) {
  const b = d?.bridge || {};
  const refundNet = num(b.refunds) - num(b.refunded_delivered) - num(b.overpaid);
  const terms = [
    { label: 'sales', value: amt(d?.sales), sign: '' },
    { label: 'prepaid sold', value: amt(d?.prepaid_sold), sign: '+', skip: !num(d?.prepaid_sold) },
    { label: "prepaid used on today's visits", value: amt(b.use), sign: '−', skip: !num(b.use) },
    { label: 'not paid yet', value: amt(b.not_paid), sign: '−', skip: !num(b.not_paid) },
    { label: 'advances for upcoming bookings', value: amt(b.advance), sign: '+', skip: !num(b.advance) },
    { label: 'old balances collected', value: amt(b.earlier), sign: '+', skip: !num(b.earlier) },
    { label: 'paid before today', value: amt(b.paid_before), sign: '−', skip: !num(b.paid_before) },
    { label: 'products sold and refunded since', value: amt(b.refunded_products), sign: '+', skip: !num(b.refunded_products) },
    refundNet >= 0 ? { label: 'refunds', value: amt(refundNet), sign: '−', skip: refundNet === 0 } : { label: 'paid above the booking price', value: amt(-refundNet), sign: '+' },
    { label: 'paid on cancelled bookings', value: amt(b.other), sign: '+', skip: !num(b.other) },
  ];
  return terms.filter((t) => !t.skip);
}

/** Closed-day facts for the header and the Money in card (ZNLY-234): null on an open day. Reuses dayMoneyView, nothing recomputed. */
export function closedInfo(d) {
  const by = {};
  (d?.by_method || []).forEach((m) => { by[m.mode] = num(m.collected); });
  const v = dayMoneyView({
    isClosed: !!d?.at_close, byMode: by, refunds: num(d?.refunds_paid),
    afterClose: d?.after_close || { amount: 0, cash: 0 },
    atClose: d?.at_close ? { byMode: d.at_close.by_method, refunds: d.at_close.refunds, closedAt: d.at_close.closed_at } : null,
  });
  if (!v.closed) return null;
  return { closedAt: v.closedAt, by: d.closed_by || null, takenAtClose: v.at.taken, takenNow: v.now.taken, changed: v.now.taken - v.at.taken };
}

export const DAILY_SEGMENTS = [
  { id: 'sales', label: 'Total sales (earned)', color: '#2D5A27', className: 'max-sm:col-span-2' }, // phone: one full-width card, then the other two side by side
  { id: 'in', label: 'Money in', color: '#DAA520' },
  { id: 'prepaid', label: 'Prepaid sold', color: '#1D4ED8' },
];
export function dailyStats(d, closed) {
  const t = soldTable(d, true);
  const inHint = closed
    ? `Taken at close ${amt(closed.takenAtClose)}${closed.changed ? ` · changed after close ${signedAmt(closed.changed)}` : ''}`
    : `${num(d?.refunds_paid) > 0 ? `after ${amt(d.refunds_paid)} refunded · ` : ''}same as the Close card`;
  return {
    sales: { count: money(d?.sales), hint: `${t.qty} item${t.qty === 1 ? '' : 's'} · same as Business health` },
    in: { count: money(d?.taken), hint: inHint },
    prepaid: { count: money(d?.prepaid_sold), hint: `${t.prepaidQty} sold · counts as sales when used` },
  };
}

// ---------- CSV ----------
export const salesCsv = (rows) => ({
  head: ['Date', 'Time', 'Sale #', 'Customer', 'Type', 'What', 'Status', 'Gross', 'Refunded', 'Counts as', 'Paid', 'Due', 'Tips', 'Sold by', 'Branch'],
  rows: rows.map((r) => [r.sold_on, (r.sold_at || '').slice(11, 16), r.sale_no, r.customer_name || '', SALE_TYPE_LABEL[r.kind] || r.kind, r.items, r.status, r.gross, r.refunded, r.amount, r.paid, r.due, r.tips, r.sold_by_name || '', r.branch_name || '']),
});
export const paymentsCsv = (rows) => ({
  head: ['Date', 'Time', 'Ref #', 'Customer', 'Taken by', 'Method', 'Amount', 'Note', 'Branch'],
  rows: rows.map((r) => [r.day, (r.at || '').slice(11, 16), r.ref, r.customer_name || '', r.by_name || '', payMethod(r), r.amount, payTag(r), r.branch_name || '']),
});
export function dailyCsv(d, day) {
  const t = soldTable(d, true);
  const m = methodTable(d);
  return {
    head: ['Section', 'Line', 'Items', 'Refunded', 'Amount'],
    rows: [
      ...t.rows.map((l) => ['What you sold', l.label, l.qty, l.refund_qty, l.gross]),
      ['What you sold', 'Refunds on these sales', t.refundQty, '', -t.refund],
      ['What you sold', 'Total sales', t.qty, t.refundQty, t.total],
      ...t.prepaidRows.map((l) => ['Prepaid sold', l.label, l.qty, 0, l.amount]),
      ['Prepaid sold', 'Prepaid sold', t.prepaidQty, 0, t.prepaidTotal],
      ...m.rows.map((r) => ['How it was paid', r.label, '', r.refunds, r.net]),
      ['How it was paid', 'Money in', '', m.refunds, m.taken],
      ['Not money in', 'Paid from prepaid', '', '', num(d?.paid_from_prepaid?.total)],
      ['Not money in', 'Tips recorded', '', '', num(d?.tips?.amount)],
      ['Cash to have in the till', day, '', '', num(d?.cash_expected)],
    ],
  };
}
