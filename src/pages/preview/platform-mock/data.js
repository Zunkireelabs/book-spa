// MOCKUP sample data: invented businesses and figures.
import { toISO } from 'utils/periodPresets';

export const n = (v) => `NPR ${Math.round(v).toLocaleString('en-IN')}`;
export const day = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const TYPES = ['Services', 'Products', 'Memberships', 'Vouchers'];
const NOW = new Date(); const TODAY = toISO(NOW);
const at = (m, d = 1) => toISO(new Date(NOW.getFullYear(), NOW.getMonth() + m, d));
export const inDays = (d) => toISO(new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + d));
export const KEYS = Array.from({ length: 12 }, (_, i) => at(i - 11).slice(0, 7));
export const monthName = (m, month = 'long') => new Date(`${m}-01`).toLocaleDateString('en-GB', month === 'short' ? { month } : { month, year: 'numeric' });
// The published prices (zennly.io/businesses/pricing), before VAT. Yearly costs 10 months.
export const PLANS = { Starter: 999, Growth: 5999, Scale: 14999 };
export const UNIT = { Starter: 'person', Growth: 'branch', Scale: 'branch' };
// A month's fee: Starter is per person, the others per branch, and Scale takes 10% off branches 2 to 4.
export const planFee = (plan, { staff = 1, branches = 1 }) => {
  if (!PLANS[plan]) return 0;
  if (plan === 'Starter') return PLANS[plan] * staff;
  const off = plan === 'Scale' ? Math.max(0, Math.min(branches, 4) - 1) : 0;
  return Math.round(PLANS[plan] * (branches - off * 0.1));
};
console.assert(planFee('Starter', { staff: 3 }) === 2997 && planFee('Scale', { branches: 3 }) === 41997 && planFee(null, {}) === 0, 'planFee');

export const BIZ = [
  ['Sample Spa', 'Spa', [420, 60, 90, 30], 10, 'Scale', 3, 24, 'Active'], ['Sample Salon', 'Salon', [260, 80, 20, 15], 8, 'Growth', 2, 14, 'Active'], ['Sample Beauty', 'Beauty', [180, 70, 40, 10], 10, 'Growth', 1, 9, 'Past due'],
  ['Sample Cleaning', 'Cleaning', [120, 0, 25, 0], 5, 'Starter', 1, 5, 'Active'], ['Demo Thai Spa', 'Spa', [150, 20, 30, 12], 10, 'Growth', 2, 11, 'Active'], ['Demo Hair Studio', 'Salon', [110, 35, 0, 5], 8, 'Growth', 1, 7, 'Trial'],
  ['Demo Nail Bar', 'Beauty', [80, 15, 5, 3], 10, 'Starter', 1, 4, 'Active'], ['Demo Skin Clinic', 'Beauty', [140, 60, 20, 8], 10, 'Scale', 2, 12, 'Active'], ['Demo Wellness', 'Spa', [95, 10, 40, 6], 10, 'Growth', 1, 8, 'Past due'],
  ['Demo Home Cleaning', 'Cleaning', [70, 0, 10, 0], 5, 'Starter', 1, 5, 'Paused'], ['Demo Barber', 'Salon', [60, 12, 0, 2], 8, 'Starter', 1, 3, 'Active'], ['Demo Brow Bar', 'Beauty', [45, 8, 4, 2], 10, null, 1, 3, 'Pending'],
].map(([name, type, base, rate, plan, branches, staff, sub], k) => ({
  id: `b${k + 1}`, name, type, rate, plan, branches, staff, sub, owner: ['Asha Rai', 'Binod KC', 'Chandra Lama', 'Dipa Shah'][k % 4], renews: inDays([6, 21, -4, 40, 12, 9, 63, 28, -8, 55, 18, 80][k]),
  months: Object.fromEntries(KEYS.map((m, i) => [m, base.map((v) => Math.round(v * 500 * (0.7 + i * 0.035 + ((i * 7 + k * 5) % 6) * 0.03)))])),
}));
export const monthSum = (b, m) => b.months[m].reduce((s, v) => s + v, 0);
export const feeOf = (b, m) => Math.round(monthSum(b, m) * b.rate / 100);
const NOT_BILLED = ['b4', 'b10']; const UNPAID = ['b3', 'b6', 'b9'];
export const readyToBill = BIZ.filter((b) => NOT_BILLED.includes(b.id));

// One commission bill a month (made on the 1st, due on the 16th) and this month's plan fee.
export const CHARGES = BIZ.flatMap((b, k) => [
  ...KEYS.slice(0, 11).map((m, i) => ({ what: `Commission, ${monthName(m)}`, month: m, date: at(i - 10), due: at(i - 10, 16), amount: feeOf(b, m), unpaid: i === 10 && UNPAID.includes(b.id), skip: i === 10 && NOT_BILLED.includes(b.id) })),
  { what: `${b.plan} plan`, month: KEYS[11], date: inDays(-3), due: inDays(12), amount: planFee(b.plan, b) * 1.13, unpaid: k % 3 === 1, skip: !b.plan },
].filter((c) => !c.skip).map((c) => ({ ...c, b, left: c.unpaid ? c.amount : 0, state: !c.unpaid ? 'Paid' : c.due < TODAY ? 'Overdue' : 'Due', late: c.unpaid && c.due < TODAY ? Math.round((new Date(TODAY) - new Date(c.due)) / 864e5) : 0 })))
  .sort((x, y) => x.date.localeCompare(y.date)).map((c, i) => ({ ...c, id: `INV-${c.date.slice(0, 4)}-${String(i + 1).padStart(4, '0')}` })).reverse();
export const PAYMENTS = CHARGES.filter((c) => !c.left).map((c, i) => ({ id: `p${c.id}`, b: c.b, date: c.due < TODAY ? c.due : c.date, amount: c.amount, how: ['Bank transfer', 'eSewa', 'Khalti', 'Cash'][i % 4] }));
export const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);
export const owedBy = (b) => sum(CHARGES.filter((c) => c.b === b), (c) => c.left);
export const payState = (b) => { const own = CHARGES.filter((c) => c.b === b); return own.some((c) => c.state === 'Overdue') ? 'Overdue' : own.some((c) => c.left) ? 'Due' : 'Paid'; };
