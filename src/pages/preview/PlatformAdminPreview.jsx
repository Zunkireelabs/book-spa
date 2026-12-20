// PREVIEW ONLY (dev builds): platform admin redesign with made-up data held in memory. No Supabase. Not for merging.
import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  RiDashboardLine, RiStore2Line, RiReceiptLine, RiBankCardLine, RiPriceTag3Line, RiMegaphoneLine,
  RiAddLine, RiSearchLine, RiMenuLine, RiCloseLine, RiCheckLine, RiSubtractLine,
  RiMoneyDollarCircleLine, RiAlarmWarningLine, RiShoppingBag3Line, RiPercentLine, RiCalculatorLine, RiSettings3Line, RiLogoutBoxRLine, RiArrowUpSLine, RiHome5Line, RiSparklingLine, RiShieldUserLine, RiNotification3Line, RiRepeatLine, RiFileTextLine, RiMailSendLine, RiDownloadLine,
} from '@remixicon/react';
import { AppSidebar } from 'components/application/dashboard/dashboard-sidebar';
import { Breadcrumb, BreadcrumbItem } from 'components/base/breadcrumb/breadcrumb';
import { Button } from 'components/base/buttons/button';
import { Input } from 'components/base/input/input';
import { Chip } from 'components/base/badges/chip';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import { AssistantHeader } from 'components/ui/AIAssistant/AssistantParts';
import AssistantView from 'components/ui/AIAssistant/AssistantView';
import ListCard from 'components/ui/ListCard';
import { SettingGroup, SettingRow } from 'components/ui/SettingRows';
import PeriodPicker, { usePeriod } from 'components/ui/PeriodPicker';
import { toISO } from 'utils/periodPresets';
import { Modal } from 'components/base/modal/modal';
import { CloseButton } from 'components/base/buttons/close-button';
import { Dropdown, DropdownTrigger, DropdownPopover, DropdownItem, DropdownGroup, DropdownDivider } from 'components/base/dropdown/dropdown';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';
import { Select, SelectItem } from 'components/base/select/select';
import { Switch } from 'components/base/switch/switch';
import { Divider } from 'components/base/divider/divider';
import { RadioGroup } from 'components/base/radio/radio';
import { RadioCard } from 'components/base/radio/radio-card';
import { Textarea } from 'components/base/textarea/textarea';
import { Checkbox } from 'components/base/checkbox/checkbox';
import { Stats, stat, Grid, Section, Two, Bold } from 'pages/platform/components/kit';
import { AuthCard } from 'components/application/auth/auth-card';
import { Avatar } from 'components/base/avatar/avatar';
import { RevenueChartCard } from 'components/application/dashboard/revenue-chart-card';
import { OrdersChartCard } from 'components/application/dashboard/orders-chart-card';
import BrandMark from 'components/ui/BrandMark';
import { Bill, BILL_CSS, printBill } from 'components/ui/Bill/Bill';
import { NotificationCenter } from 'components/application/notification-center/notification-center';
import { Meter } from 'components/base/meter/meter';

// ---------- money rules ----------
const BASE = '/preview/platform-admin';
const TODAY = new Date('2026-12-20');
const VAT = 1.13;
const SETTINGS = { name: 'Platform admin', email: 'admin@example.com', vat: false, dueDays: 15 };
const dueDate = () => new Date(TODAY.getTime() + SETTINGS.dueDays * 864e5).toISOString().slice(0, 10);
const PRICES = { Solo: 999, Team: 5999, Business: 14999 };
const TYPES = ['Services', 'Products', 'Memberships', 'Vouchers'];
const n = (v) => `NPR ${Math.round(v).toLocaleString('en-IN')}`;
const planFee = (plan, staff, branches, yearly, prices = PRICES) => {
  if (!plan || plan === 'No plan') return 0;
  const month = plan === 'Solo' ? prices.Solo * Math.min(staff, 5) : prices[plan] * branches * (plan === 'Business' && branches > 1 ? 0.9 : 1);
  return month * (yearly ? 10 : 1);
};
const feeOf = (b) => (b.plan === 'Enterprise' ? b.custom * (b.yearly ? 10 : 1) : planFee(b.plan, b.staff, b.branches, b.yearly, b.prices));
const planLabel = (b) => (b.plan ? `${b.plan}, ${b.yearly ? 'yearly' : 'monthly'}` : 'No plan');
const CUR = '2026-12'; // the month still running
const MONTHS = { '2026-11': 'November 2026', '2026-12': 'December 2026' };
const monthName = (m) => new Date(`${m}-01`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
const ruleText = (r) => (r.kind === '%' ? `${r.value}%` : `${n(r.value)} a month`);
const salesOf = (b, m = CUR) => b.months[m] || {};
const totalSales = (b, m = CUR) => TYPES.reduce((s, t) => s + (salesOf(b, m)[t] || 0), 0);
// The rate that applied in month m: started by then, not ended, latest one per name.
const rulesAt = (b, m = CUR) => Object.values(Object.fromEntries(
  [...b.rules].sort((x, y) => x.from.localeCompare(y.from)).filter((r) => r.from <= m && (!r.to || m < r.to)).map((r) => [r.name, r])));
const rateLabel = (b, m = CUR) => rulesAt(b, m).map((r) => `${r.name} ${ruleText(r)}`).join(', ') || 'No commission';
const ruleBase = (b, r, m) => (r.of === 'All sales' ? totalSales(b, m) : salesOf(b, m)[r.of] || 0);
const ruleAmount = (b, r, m = CUR) => (r.kind !== '%' ? r.value : (ruleBase(b, r, m) * r.value) / 100);
const commission = (b, m = CUR) => Math.round(rulesAt(b, m).reduce((s, r) => s + ruleAmount(b, r, m), 0));
const rule = (of, value, from = '2026-09', name = of, kind = '%') => ({ name, of, value, kind, from });
const billed = (b, m) => b.ledger.find((l) => l.kind === 'charge' && l.month === m);
const billState = (b, m) => (billed(b, m) ? 'Billed' : commission(b, m) <= 0 ? 'Nothing to bill' : m >= CUR ? 'Month running' : 'Ready to bill');
const billAmount = (b, m) => Math.round(commission(b, m) * (b.commissionVat ? VAT : 1));
const commissionCharge = (b, m) => ({ ...charge('20 Dec 2026', `Commission, ${MONTHS[m].split(' ')[0]}${b.commissionVat ? ' (with 13% VAT)' : ''}`, billAmount(b, m), dueDate()), month: m });
// Payments and discounts settle the oldest charges first.
const statement = (b) => {
  let paid = b.ledger.filter((l) => l.kind === 'payment').reduce((s, l) => s + l.amount, 0);
  let off = b.ledger.filter((l) => l.kind === 'discount').reduce((s, l) => s + l.amount, 0);
  const rows = b.ledger.filter((l) => l.kind === 'charge').map((c) => {
    const d = Math.min(off, c.amount); off -= d;
    const p = Math.min(paid, c.amount - d); paid -= p;
    const left = c.amount - d - p;
    const late = left > 0.5 ? Math.max(0, Math.round((TODAY - new Date(c.due)) / 864e5)) : 0;
    return { ...c, paid: p, discount: d, left, late, state: left <= 0.5 ? 'Paid' : late ? 'Overdue' : 'Due' };
  });
  const sum = (k, f = () => true) => rows.filter(f).reduce((s, r) => s + r[k], 0);
  const owed = sum('left'); const overdue = sum('left', (r) => r.late > 0);
  return { rows, charged: sum('amount'), paid: sum('paid'), discount: sum('discount'), owed, overdue, state: overdue > 0 ? 'Overdue' : owed > 0.5 ? 'Due' : rows.length ? 'Paid' : 'No bills' };
};

// ---------- sample data ----------
const charge = (date, what, amount, due) => ({ kind: 'charge', date, what, amount, due });
const sold = (Services, Products = 0, Memberships = 0, Vouchers = 0) => ({ Services, Products, Memberships, Vouchers });
const pay = (date, amount, method) => ({ kind: 'payment', date, amount, what: method });
const SEED = [
  { id: 'lotus', name: 'Lotus Spa (sample)', type: 'Spa', owner: 'owner@example.com', branches: 2, staff: 14, status: 'Active', plan: 'Business', yearly: true,
    rules: [rule('Services', 2), rule('Products', 5, '2026-11'), rule('Memberships', 3), rule('Vouchers', 3)], months: { '2026-11': sold(2120000, 300000, 200000, 100000), '2026-12': sold(2200000, 300000, 250000, 86226) },
    ledger: [charge('1 Oct 2026', 'Business plan, 1 year, 2 branches', planFee('Business', 14, 2, true) * VAT, '2026-10-15'), pay('10 Oct 2026', planFee('Business', 14, 2, true) * VAT, 'Bank transfer'),
      { ...charge('1 Dec 2026', 'Commission, November', 66400, '2026-12-15'), month: '2026-11' }, pay('16 Dec 2026', 39600, 'Bank transfer')] },
  { id: 'brow', name: 'Brow Studio (sample)', type: 'Beauty', owner: 'owner2@example.com', branches: 1, staff: 7, status: 'Active', plan: 'Team', yearly: false,
    rules: [rule('Services', 3), rule('Products', 3)], months: { '2026-11': sold(540000, 60000), '2026-12': sold(560000, 67573) },
    ledger: [{ ...charge('1 Dec 2026', 'Commission, November', 18000, '2026-12-15'), month: '2026-11' }, pay('12 Dec 2026', 18000, 'eSewa'), charge('15 Dec 2026', 'Team plan, December', 5999 * VAT, '2026-12-30')] },
  { id: 'fade', name: 'Fade Barbers (sample)', type: 'Salon', owner: 'owner3@example.com', branches: 1, staff: 3, status: 'Suspended', plan: 'Solo', yearly: false,
    rules: [], months: { '2026-11': sold(88000), '2026-12': sold(94000) }, ledger: [charge('1 Nov 2026', 'Solo plan, November, 3 people', 2997 * VAT, '2026-11-15'), charge('1 Dec 2026', 'Solo plan, December, 3 people', 2997 * VAT, '2026-12-15')] },
  { id: 'clean', name: 'Clean Co (sample)', type: 'Cleaning', owner: 'owner4@example.com', branches: 1, staff: 9, status: 'Active', plan: null, yearly: false,
    rules: [rule('Services', 4)], months: { '2026-11': sold(210500), '2026-12': sold(152000) }, ledger: [{ ...charge('1 Dec 2026', 'Commission, November', 8420, '2026-12-15'), month: '2026-11' }, pay('14 Dec 2026', 8420, 'Cash')] },
  { id: 'glow', name: 'Glow Salon (sample)', type: 'Salon', owner: 'owner5@example.com', branches: 1, staff: 6, status: 'Active', plan: null, yearly: false,
    rules: [rule('Services', 5), rule('Products', 4)], months: { '2026-11': sold(380000, 45000), '2026-12': sold(265000, 31000) }, ledger: [] },
];

SEED.forEach((b) => { b.prices = { ...PRICES }; });
// Self-check: every seeded commission bill equals what the rates give for that month.
SEED.forEach((b) => Object.keys(MONTHS).forEach((m) => console.assert(!billed(b, m) || billed(b, m).amount === commission(b, m), 'commission mismatch', b.id, m)));

// ---------- small pieces ----------
const COLOR = { Active: 'lime', Suspended: 'orange', Closed: 'neutral', Paid: 'lime', Overdue: 'rose', Due: 'yellow', Billed: 'lime', 'No bills': 'neutral', 'Ready to bill': 'yellow', 'Month running': 'blue', 'Nothing to bill': 'neutral', Trial: 'blue', Pending: 'yellow', 'Past due': 'rose', Paused: 'orange', Cancelled: 'neutral', Expired: 'neutral', Scheduled: 'purple', Sent: 'blue', Draft: 'neutral' };
const Status = ({ s }) => <Chip color={COLOR[s]}>{s}</Chip>;
const day = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const MonthPick = ({ value, onChange }) => (
  <Select aria-label="Month" className="w-48" selectedKey={value} onSelectionChange={onChange}>
    {Object.entries(MONTHS).map(([m, l]) => <SelectItem key={m} id={m} textValue={l}>{l}</SelectItem>)}
  </Select>
);
const Pick = ({ label, options, value, onChange, className = 'w-44', ...p }) => (
  <Select aria-label={p['aria-label'] || label} label={label} className={className}
    {...(onChange ? { selectedKey: value, onSelectionChange: onChange } : { defaultSelectedKey: options[0] })}>
    {options.map((o) => <SelectItem key={o} id={o} textValue={o}>{o}</SelectItem>)}
  </Select>
);
const Line = ({ k, v, strong }) => (
  <div className={`flex justify-between gap-4 ${strong ? 'text-headline-medium text-text-primary' : 'text-body-regular text-text-secondary'}`}><span>{k}</span><span>{v}</span></div>
);
const Box = ({ children }) => <div className="space-y-1 rounded-2xl border border-separator-border p-4">{children}</div>;

const Panel = ({ title, onClose, footer, children }) => (
  <Drawer isOpen onOpenChange={(o) => !o && onClose()} aria-label={title}>
    <DrawerHeader title={title} />
    <DrawerBody className="space-y-3">{children}</DrawerBody>
    {footer && <DrawerFooter>{footer}</DrawerFooter>}
  </Drawer>
);

const Confirm = ({ title, text, label, onYes, onClose }) => (
  <Panel title={title} onClose={onClose} footer={<>
    <Button variant="secondary" onClick={onClose}>Cancel</Button>
    <Button variant="danger" onClick={() => { onYes(); onClose(); }}>{label}</Button>
  </>}><p className="text-body-regular text-text-secondary">{text}</p></Panel>
);

// ---------- money actions ----------
function RecordPayment({ b, list, onPick, onClose, onSave }) {
  const s = statement(b);
  const [amount, setAmount] = useState(String(Math.round(s.owed)));
  const [off, setOff] = useState('');
  const [method, setMethod] = useState('Bank transfer');
  const p = Number(amount) || 0; const d = Number(off) || 0;
  const after = s.owed - p - d;
  const bad = p < 0 || d < 0 || p + d <= 0 || d > s.owed + 1;
  return (
    <Panel title="Record payment" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button disabled={bad} onClick={() => onSave([...(d ? [{ kind: 'discount', date: '20 Dec 2026', amount: d, what: 'Discount given' }] : []), ...(p ? [pay('20 Dec 2026', p, method)] : [])])}>Save</Button>
    </>}>
      {list ? <Pick label="Business" className="w-full" options={list.map((x) => x.name)} value={b.name} onChange={(name) => onPick(list.find((x) => x.name === name).id)} />
        : <p className="text-body-medium text-text-primary">{b.name}</p>}
      <Box>{s.rows.filter((r) => r.left > 0.5).map((r) => <Line key={r.what} k={`${r.what}${r.late ? `, ${r.late} days late` : ''}`} v={n(r.left)} />)}</Box>
      <Input label="Discount you give (optional)" inputMode="numeric" value={off} placeholder="0"
        onChange={(v) => { setOff(v); setAmount(String(Math.max(0, Math.round(s.owed - (Number(v) || 0))))); }} />
      <Input label="Amount received" inputMode="numeric" value={amount} onChange={setAmount} />
      <Pick label="Paid by" className="w-full" options={['Bank transfer', 'eSewa', 'Khalti', 'Cash', 'Cheque']} value={method} onChange={setMethod} />
      <Box><Line k="Owed now" v={n(s.owed)} /><Line k="Discount" v={`− ${n(d)}`} /><Line k="Payment" v={`− ${n(p)}`} /><Divider />
        <Line strong k={after >= -1 ? 'Owed after' : 'Advance after'} v={n(Math.abs(after) < 1 ? 0 : Math.abs(after))} /></Box>
    </Panel>
  );
}

function AddCharge({ b, onClose, onSave }) {
  const [what, setWhat] = useState('');
  const [amount, setAmount] = useState('');
  const total = (Number(amount) || 0) * VAT; const owed = statement(b).owed;
  return (
    <Panel title="Add a charge" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button disabled={!what || total <= 0} onClick={() => onSave([charge('20 Dec 2026', what, total, dueDate())])}>Add charge</Button>
    </>}>
      <p className="text-body-medium text-text-primary">{b.name}</p>
      <Input label="What is it for" placeholder="Data import, extra WhatsApp messages, new add-on" value={what} onChange={setWhat} />
      <Input label="Amount before VAT" inputMode="numeric" value={amount} onChange={setAmount} />
      <Box><Line k="Owed now" v={n(owed)} /><Line k="This charge with 13% VAT" v={`+ ${n(total)}`} /><Divider /><Line strong k="Owed after" v={n(owed + total)} /></Box>
    </Panel>
  );
}

const PlanCards = ({ value, onChange, staff, branches, yearly }) => (
  <RadioGroup aria-label="Plan" value={value} onChange={onChange} className="flex flex-col gap-2">
    {['No plan', 'Solo', 'Team', 'Business'].map((p) => {
      const tooBig = p === 'Solo' && (staff > 5 || branches > 1);
      return <RadioCard key={p} value={p} title={p} isDisabled={tooBig}
        description={p === 'No plan' ? 'Commission only' : tooBig ? 'Only up to 5 people, 1 branch' : `${n(planFee(p, staff, branches, yearly))} a ${yearly ? 'year' : 'month'} + VAT`} />;
    })}
  </RadioGroup>
);

function ChangePlan({ b, onClose, onSave }) {
  const [plan, setPlan] = useState(b.plan === 'Enterprise' ? 'Business' : b.plan || 'No plan');
  const [yearly, setYearly] = useState(b.yearly);
  const [when, setWhen] = useState('Now');
  const before = feeOf(b); const after = planFee(plan, b.staff, b.branches, yearly);
  const same = plan === (b.plan || 'No plan') && yearly === b.yearly;
  // Only an upgrade on the same cycle can start today; everything else waits for the next billing date.
  const now = when === 'Now' && yearly === b.yearly && after > before;
  const extra = now ? (after - before) * (b.yearly ? 284 / 365 : 11 / 31) * VAT : 0;
  return (
    <Panel title="Change plan" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button disabled={same} onClick={() => onSave(
        now ? { plan, yearly, next: null, prices: { ...PRICES } } : { next: `${plan}, ${yearly ? 'yearly' : 'monthly'}` },
        now ? [charge('20 Dec 2026', `Upgrade to ${plan}, days left`, extra, dueDate())] : [])}>Change plan</Button>
    </>}>
      <p className="text-body-medium text-text-primary">{b.name} · now {planLabel(b)}</p>
      <Switch isSelected={yearly} onChange={setYearly}>Yearly (pay 10 months, get 12)</Switch>
      <PlanCards value={plan} onChange={setPlan} staff={b.staff} branches={b.branches} yearly={yearly} />
      <Pick label="Starts" className="w-full" options={['Now', 'Next billing date']} value={when} onChange={setWhen} />
      <Box>
        <Line k="Current price" v={`${n(before)} a ${b.yearly ? 'year' : 'month'}`} />
        <Line k="New price" v={`${n(after)} a ${yearly ? 'year' : 'month'}`} />
        <Divider />
        <Line strong k="Added to their bill today" v={n(extra)} />
        <p className="text-caption-1-medium text-text-tertiary">{now ? 'Upgrade: the difference for the days left, with VAT.' : same ? 'Pick a different plan or cycle.' : 'Starts on the next billing date.'}</p>
      </Box>
    </Panel>
  );
}

const STEPS = ['Business', 'Admin and branch', 'Plan and commission'];
const Row = ({ children }) => <div className="grid gap-3 sm:grid-cols-2">{children}</div>;
const EMAIL = /^\S+@\S+\.\S+$/;
function AddBusiness({ onClose, onCreate }) {
  const [step, setStep] = useState(0);
  const [f, setF] = useState({ name: '', type: 'Spa', code: '', phone: '', email: '', address: '', city: '', pan: '', admin: '', adminEmail: '', adminPhone: '', password: '',
    branch: 'Main Branch', branchPhone: '', branchAddress: '', branches: '1', staff: '3', plan: 'Team', yearly: false, vat: SETTINGS.vat, start: '2026-12-20', trial: '14', coupon: 'No coupon', Services: '', Products: '', Memberships: '', Vouchers: '' });
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const field = (k, label, extra) => <Input label={label} value={f[k]} onChange={set(k)} {...extra} />;
  const branches = Math.max(1, Number(f.branches) || 1); const staff = Math.max(1, Number(f.staff) || 1);
  const plan = f.plan === 'Solo' && (staff > 5 || branches > 1) ? 'Team' : f.plan;
  const fee = planFee(plan, staff, branches, f.yearly);
  const off = f.coupon === 'WELCOME20' ? fee * 0.2 : 0; // coupons are for a business that is joining
  const rules = TYPES.filter((t) => Number(f[t]) > 0).map((t) => rule(t, Number(f[t]), CUR));
  const ok = [!!(f.name.trim() && f.phone.trim() && f.address.trim()), !!(f.admin.trim() && EMAIL.test(f.adminEmail) && f.password.length >= 8), plan !== 'No plan' || rules.length > 0][step];
  const slug = f.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const create = () => onCreate({ id: `new-${Date.now()}`, name: f.name.trim(), type: f.type, owner: f.adminEmail, admin: f.admin, phone: f.phone, address: [f.address, f.city].filter(Boolean).join(', '), pan: f.pan,
    branches, staff, status: 'Active', plan: plan === 'No plan' ? null : plan, yearly: f.yearly, prices: { ...PRICES }, rules, months: {}, commissionVat: f.vat,
    ledger: fee ? [charge('3 Jan 2027', `${plan} plan, first ${f.yearly ? 'year' : 'month'} after trial${off ? `, coupon ${f.coupon}` : ''}`, (fee - off) * VAT, '2027-01-18')] : [] });
  return (
    <Panel title="Add business" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={() => (step ? setStep(step - 1) : onClose())}>{step ? 'Back' : 'Cancel'}</Button>
      <Button disabled={!ok} onClick={() => (step < 2 ? setStep(step + 1) : create())}>{step < 2 ? 'Next' : 'Create business'}</Button>
    </>}>
      <p className="text-caption-1-medium text-text-tertiary">Step {step + 1} of 3: {STEPS[step]}</p>
      {step === 0 && <>
        {field('name', 'Business name', { placeholder: 'Lotus Spa', isRequired: true })}
        <Row><Pick label="Business type" className="w-full" options={['Spa', 'Salon', 'Beauty', 'Cleaning']} value={f.type} onChange={set('type')} />{field('code', '3-letter code', { placeholder: 'LOT', hint: 'Used in booking numbers.' })}</Row>
        <p className="text-caption-1-medium text-text-tertiary">Web address: {slug || 'made from the name'}</p>
        <Row>{field('phone', 'Business phone', { type: 'tel', isRequired: true })}{field('email', 'Business email', { type: 'email' })}</Row>
        {field('address', 'Street address', { isRequired: true })}
        <Row>{field('city', 'City')}{field('pan', 'PAN / VAT number')}</Row>
      </>}
      {step === 1 && <>
        <h3 className="text-headline-medium text-text-primary">Admin (first login)</h3>
        {field('admin', 'Admin full name', { isRequired: true })}
        <Row>{field('adminEmail', 'Admin email', { type: 'email', isRequired: true })}{field('adminPhone', 'Admin phone', { type: 'tel' })}</Row>
        {field('password', 'Temporary password', { type: 'password', isRequired: true, hint: 'At least 8 characters. They change it at first sign-in.' })}
        <Divider />
        <h3 className="text-headline-medium text-text-primary">First branch</h3>
        <Row>{field('branch', 'Branch name')}{field('branchPhone', 'Branch phone', { type: 'tel' })}</Row>
        {field('branchAddress', 'Branch address', { placeholder: 'Same as business if empty' })}
        <Row>{field('branches', 'Number of branches', { inputMode: 'numeric' })}{field('staff', 'Staff per branch', { inputMode: 'numeric' })}</Row>
      </>}
      {step === 2 && <>
        <Switch isSelected={f.yearly} onChange={set('yearly')}>Yearly (pay 10 months, get 12)</Switch>
        <PlanCards value={plan} onChange={set('plan')} staff={staff} branches={branches} yearly={f.yearly} />
        <Row>{field('start', 'Start date', { type: 'date' })}{field('trial', 'Free trial days', { inputMode: 'numeric' })}</Row>
        <Divider />
        <h3 className="text-headline-medium text-text-primary">Commission (optional)</h3>
        <Row>{TYPES.map((t) => <React.Fragment key={t}>{field(t, `${t} %`, { inputMode: 'decimal', placeholder: '0' })}</React.Fragment>)}</Row>
        <Switch isSelected={f.vat} onChange={set('vat')}>Add 13% VAT to commission bills</Switch>
        <Pick label="Coupon (new businesses only)" className="w-full" options={['No coupon', 'WELCOME20']} value={f.coupon} onChange={set('coupon')} />
        <Box><Line k="Plan" v={n(fee)} />{off > 0 && <Line k="Coupon, 20% off" v={`− ${n(off)}`} />}<Line k="VAT 13%" v={n((fee - off) * (VAT - 1))} /><Divider /><Line strong k="First bill after trial" v={n((fee - off) * VAT)} /></Box>
      </>}
    </Panel>
  );
}

function CustomDeal({ list, onClose, onSave }) {
  const [name, setName] = useState(list[0].name);
  const [price, setPrice] = useState('');
  const [yearly, setYearly] = useState(false);
  const fee = (Number(price) || 0) * (yearly ? 10 : 1);
  return (
    <Panel title="Set up custom deal" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button disabled={!(fee > 0)} onClick={() => onSave(list.find((b) => b.name === name).id, { plan: 'Enterprise', custom: Number(price), yearly, next: null })}>Save deal</Button>
    </>}>
      <Pick label="Business" className="w-full" options={list.map((b) => b.name)} value={name} onChange={setName} />
      <Input label="NPR a month, before VAT" inputMode="numeric" value={price} onChange={setPrice} />
      <Switch isSelected={yearly} onChange={setYearly}>Yearly (pay 10 months, get 12)</Switch>
      <Box><Line strong k={`Price a ${yearly ? 'year' : 'month'} with VAT`} v={n(fee * VAT)} /><p className="text-caption-1-medium text-text-tertiary">Billed from the next billing date. Nothing is added today.</p></Box>
    </Panel>
  );
}

// ---------- commission and fees on one business ----------
function AddRule({ b, onClose, onSave }) {
  const [of, setOf] = useState('Services');
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [from, setFrom] = useState(CUR); // never a past month, so billed months can't change
  const fixed = of === 'Fixed monthly fee';
  const next = { name: name.trim() || of, of: fixed ? null : of, value: Number(value) || 0, kind: fixed ? 'NPR' : '%', from };
  const clash = rulesAt(b, from).some((r) => r.name === next.name);
  // The rate being replaced ends where the new one starts, so the table never shows two live ones.
  const rules = [...b.rules.filter((r) => r.name !== next.name || r.from !== from).map((r) => (r.name === next.name && r.from < from && !(r.to <= from) ? { ...r, to: from } : r)), next];
  const bad = next.value <= 0 || (!fixed && next.value > 100) || (fixed && !name.trim());
  return (
    <Panel title="Add commission or fee" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button disabled={bad} onClick={() => onSave(rules)}>{clash ? 'Replace' : 'Add'}</Button>
    </>}>
      <p className="text-body-medium text-text-primary">{b.name}</p>
      <Pick label="Applies to" className="w-full" options={[...TYPES, 'All sales', 'Fixed monthly fee']} value={of} onChange={setOf} />
      <Input label={fixed ? 'Fee name' : 'Name (optional)'} placeholder={fixed ? 'Marketplace listing' : of} value={name} onChange={setName} />
      <Input label={fixed ? 'NPR a month' : 'Rate %'} inputMode="decimal" value={value} onChange={setValue} />
      <Select label="Starts from" className="w-full" selectedKey={from} onSelectionChange={setFrom}>
        {[CUR, '2027-01'].map((m) => <SelectItem key={m} id={m} textValue={monthName(m)}>{monthName(m)}</SelectItem>)}
      </Select>
      <Box><Line k="This month, before" v={n(commission(b))} /><Line strong k="This month, after" v={bad ? '—' : n(commission({ ...b, rules }))} /></Box>
      {clash && <p className="text-caption-1-medium text-text-tertiary">A rate with this name exists. Saving replaces it from the start date.</p>}
    </Panel>
  );
}

function QuickSearch({ list, onClose, open }) {
  const [q, setQ] = useState('');
  const hits = list.filter((b) => b.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Panel title="Quick search" onClose={onClose}>
      <Input aria-label="Find a business" placeholder="Business name" leadingIcon={RiSearchLine} autoFocus value={q} onChange={setQ} />
      {hits.map((b) => <Button key={b.id} variant="ghost" className="w-full justify-start" onClick={() => { onClose(); open(b.id); }}>{b.name}</Button>)}
      {!hits.length && <p className="text-body-regular text-text-secondary">No business matches.</p>}
    </Panel>
  );
}

// ---------- charts ----------
// Jan to Oct and all of last year are made-up history; Nov and Dec come from the businesses above.
const HISTORY = {
  sales: [2100, 2250, 2600, 2480, 2900, 3050, 3300, 3180, 3500, 3820], salesBefore: [1500, 1620, 1900, 1850, 2100, 2150, 2400, 2300, 2500, 2700, 2900, 3000],
  commission: [52, 56, 66, 61, 74, 78, 86, 81, 92, 101], commissionBefore: [31, 34, 41, 40, 47, 49, 55, 52, 58, 63, 70, 72],
};
// Sample data: Nov and Dec are per business; earlier months are November scaled to that month's HISTORY total.
const MONTH_KEYS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const monthEnd = (m) => (m === CUR ? toISO(TODAY) : toISO(new Date(+m.slice(0, 4), +m.slice(5), 0)));
const daysBetween = (from, to) => Math.max(0, Math.round((new Date(to) - new Date(from)) / 864e5) + 1);
const NOV = '2026-11';
const inRange = (kind, from, to, of) => {
  const all = SEED.reduce((t, b) => t + (kind === 'sales' ? totalSales(b, NOV) : commission(b, NOV)), 0);
  return MONTH_KEYS.reduce((sum, m) => {
    const share = daysBetween(from > `${m}-01` ? from : `${m}-01`, to < monthEnd(m) ? to : monthEnd(m)) / daysBetween(`${m}-01`, monthEnd(m));
    const past = m < NOV;
    return share ? sum + share * of(past ? NOV : m) * (past ? (HISTORY[kind][+m.slice(5) - 1] * 1000) / all : 1) : sum;
  }, 0);
};
// Days for a range inside a month (at least a week, so there is a line to draw), otherwise months.
const chartData = (list, kind, of, { from, to }) => {
  const sum = (a, b) => list.reduce((t, x) => t + inRange(kind, a, b, (m) => of(x, m)), 0);
  const before = (m) => HISTORY[`${kind}Before`][+m.slice(5) - 1] * 1000;
  const short = daysBetween(from, to) <= 31;
  if (short) {
    const week = toISO(new Date(new Date(to).getTime() - 6 * 864e5));
    const start = from < week ? from : week;
    return Array.from({ length: daysBetween(start, to) }, (_, i) => {
      const d = toISO(new Date(new Date(start).getTime() + i * 864e5));
      return { label: day(d).slice(0, -5), current: sum(d, d), previous: before(d.slice(0, 7)) / 30 };
    });
  }
  return MONTH_KEYS.filter((m) => m >= from.slice(0, 7) && m <= to.slice(0, 7)).map((m) => ({
    label: day(`${m}-01`).split(' ')[1], current: sum(`${m}-01` > from ? `${m}-01` : from, to < monthEnd(m) ? to : monthEnd(m)), previous: before(m),
  }));
};
const Charts = ({ list, period }) => (
  <div className="flex flex-col gap-3 xl:flex-row [&_section]:border [&_section]:border-separator-border [&_section]:bg-transparent">
    <RevenueChartCard className="flex-none xl:flex-1" title="Our commission" data={chartData(list, 'commission', commission, period)} />
    <OrdersChartCard className="flex-none xl:flex-1" title="Sales by all businesses (NPR)" data={chartData(list, 'sales', totalSales, period)} />
  </div>
);

// ---------- settings ----------
const SETTING_PAGES = [['general', 'General', RiSettings3Line], ['account', 'Account', RiShieldUserLine], ['businesses', 'Businesses', RiStore2Line]];
function Settings({ page, setPage, onClose, list, open, onSave, signOut }) {
  const [f, setF] = useState({ ...SETTINGS });
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const changed = Object.keys(f).some((k) => String(f[k]) !== String(SETTINGS[k]));
  const ok = changed && f.name.trim() && /^\S+@\S+\.\S+$/.test(f.email) && Number(f.dueDays) > 0;
  const current = SETTING_PAGES.find(([k]) => k === page) || SETTING_PAGES[0];
  return (
    <Modal isOpen size="xl" aria-label="Settings" onOpenChange={(o) => !o && onClose()} className="h-[600px] gap-0! py-0! sm:flex-row">
      <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-separator-border p-3 sm:w-52 sm:flex-col sm:border-e sm:border-b-0">
        <p className="hidden px-2 py-1 text-body-medium text-text-tertiary sm:block">Settings</p>
        {SETTING_PAGES.map(([k, label, Icon]) => (
          <button key={k} type="button" onClick={() => setPage(k)} aria-current={k === current[0] ? 'page' : undefined}
            className={`flex shrink-0 cursor-pointer items-center gap-2 rounded-2lg px-2 py-2 text-body-medium ${k === current[0] ? 'bg-accent-50 text-accent-700' : 'text-text-secondary hover:text-text-primary'}`}>
            <Icon className="size-5 shrink-0" />{label}
          </button>
        ))}
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-2 px-5 pt-4 pb-2">
          <h2 className="text-title-2-medium text-text-primary">{current[1]}</h2>
          <CloseButton aria-label="Close settings" onClick={onClose} />
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pt-2 pb-5">
          {current[0] === 'general' && <SettingGroup label="Billing defaults" note="Used for new bills. Bills already made don't change.">
            <SettingRow title="Payment is due after" hint="Days from the day it is billed."><Input aria-label="Payment is due after (days)" className="w-24" inputMode="numeric" value={String(f.dueDays)} onChange={set('dueDays')} /></SettingRow>
            <SettingRow title="Add 13% VAT to commission" hint="For new businesses."><Switch aria-label="Add 13% VAT to commission for new businesses" isSelected={f.vat} onChange={set('vat')} /></SettingRow>
          </SettingGroup>}
          {current[0] === 'account' && <>
            <SettingGroup label="Profile" note="Shown in the sidebar.">
              <SettingRow title="Full name"><Input aria-label="Full name" className="w-64" value={f.name} onChange={set('name')} /></SettingRow>
              <SettingRow title="Email" hint="You sign in with this."><Input aria-label="Email" type="email" className="w-64" value={f.email} onChange={set('email')} /></SettingRow>
            </SettingGroup>
            <SettingGroup label="This device">
              <SettingRow title="Sign out" hint="You will need to sign in again."><Button size="small" variant="secondary" onClick={signOut}>Sign out</Button></SettingRow>
            </SettingGroup>
          </>}
          {current[0] === 'businesses' && <SettingGroup label="What each business has" note="Plan, commission and fees, and size.">
            {list.map((b) => (
              <SettingRow key={b.id} title={<span className="flex items-center gap-2">{b.name}<Status s={b.status} /></span>}
                hint={<>{planLabel(b)}{b.plan ? `, ${n(feeOf(b))} + VAT` : ''}<br />{rateLabel(b)}<br />{`${b.branches} ${b.branches > 1 ? 'branches' : 'branch'}, ${b.staff} staff per branch`}</>}>
                <Button size="small" variant="secondary" aria-label={`Open ${b.name}`} onClick={() => open(b.id, 'Plan and rates')}>Open</Button>
              </SettingRow>
            ))}
          </SettingGroup>}
        </div>
        {current[0] !== 'businesses' && <div className="flex justify-end border-t border-separator-border px-5 py-3">
          <Button size="small" disabled={!ok} onClick={() => { onSave({ ...f, dueDays: Number(f.dueDays) }); setF({ ...f }); }}>Save changes</Button>
        </div>}
      </div>
    </Modal>
  );
}

// ---------- sales and commission ----------
function BillCommission({ rows, month, onVat, onClose, onSave }) {
  const sum = (f) => rows.reduce((s, b) => s + f(b), 0);
  const total = sum((b) => billAmount(b, month)); const before = sum((b) => commission(b, month));
  return (
    <Panel title="Bill commission" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button onClick={onSave}>{`Create ${rows.length} ${rows.length > 1 ? 'charges' : 'charge'}`}</Button>
    </>}>
      <p className="text-body-medium text-text-primary">{MONTHS[month]} sales · due {day(dueDate())}</p>
      {rows.map((b) => <Box key={b.id}><Line k={b.name} v={n(billAmount(b, month))} />
        <Switch isSelected={!!b.commissionVat} onChange={(on) => onVat(b.id, on)}>Add 13% VAT</Switch></Box>)}
      <Box><Line k="Commission" v={n(before)} /><Line k="VAT 13%" v={n(total - before)} /><Divider /><Line strong k="Total" v={n(total)} /></Box>
    </Panel>
  );
}

function Commission({ list, setMonth, open, bill }) {
  const [q, setQ] = useState('');
  const period = usePeriod('lastmonth');
  const { from, to } = period;
  // Bills are made per month, so billing shows only when the dates are exactly one month.
  const month = Object.keys(MONTHS).find((m) => from === `${m}-01` && to === monthEnd(m));
  const ready = month ? list.filter((b) => billState(b, month) === 'Ready to bill') : [];
  const billNow = (ids) => { setMonth(month); bill(ids); };
  const rows = list.filter((b) => b.name.toLowerCase().includes(q.toLowerCase()));
  const sales = (b, t) => inRange('sales', from, to, (m) => (t ? salesOf(b, m)[t] || 0 : totalSales(b, m)));
  const earned = (b) => inRange('commission', from, to, (m) => commission(b, m));
  const collected = (b) => b.ledger.filter((l) => l.kind === 'payment' && period.includes(l.date)).reduce((s, l) => s + l.amount, 0);
  const sum = (f, l = rows) => l.reduce((s, b) => s + f(b), 0);
  return (
    <>
      <PeriodPicker period={period}>
        {month && <Button disabled={!ready.length} onClick={() => billNow(ready.map((b) => b.id))}>{ready.length ? `Bill all ready (${ready.length})` : month === CUR ? 'Billing opens 1 January' : 'All billed'}</Button>}
      </PeriodPicker>
      <Stats stats={[stat(RiShoppingBag3Line, 'Total sales', n(sum(sales, list)), `${daysBetween(from, to)}d`), stat(RiPercentLine, 'Our commission', n(sum(earned, list)), `${daysBetween(from, to)}d`),
        stat(RiBankCardLine, 'Collected', n(sum(collected, list)), `${daysBetween(from, to)}d`, 'lime'), stat(RiReceiptLine, 'Still owed', n(sum((b) => statement(b).owed, list)), 'Today')]} />
      <ListCard count={rows.length} noun="business" plural="businesses" filters={<Input aria-label="Search businesses" placeholder="Search" leadingIcon={RiSearchLine} className="w-56" value={q} onChange={setQ} />}>
        <Grid label="Sales and commission" num={[1, 2, 3, 4, 5, 6]} onRow={(i) => rows[Number(i)] && open(rows[Number(i)].id, 'Sales and commission')}
          cols={['Business', ...TYPES, 'Total sales', 'Commission', ...(month ? ['Status'] : [])]} empty="No business matches."
          rows={rows.length ? [...rows.map((b) => [
            <Two a={b.name} b={rateLabel(b, month || to.slice(0, 7)) === 'No commission' ? 'No rates' : `${rulesAt(b, month || to.slice(0, 7)).length} ${rulesAt(b, month || to.slice(0, 7)).length === 1 ? 'rate' : 'rates'}`} />,
            ...TYPES.map((t) => n(sales(b, t))), n(sales(b)), <Bold>{n(earned(b))}</Bold>,
            ...(month ? [billState(b, month) === 'Ready to bill' ? <Button size="small" variant="secondary" onClick={() => billNow([b.id])}>Bill now</Button> : <Status s={billState(b, month)} />] : [])]),
            [<Bold>Total</Bold>, ...TYPES.map((t) => <Bold>{n(sum((b) => sales(b, t)))}</Bold>), <Bold>{n(sum(sales))}</Bold>, <Bold>{n(sum(earned))}</Bold>, ...(month ? [''] : [])]] : []} />
      </ListCard>
      <Charts list={list} period={period} />
    </>
  );
}

// ---------- one business ----------
const TABS = ['Overview', 'Sales and commission', 'Plan and rates', 'Charges and payments', 'Settings'];
function Business({ b, tab, setTab, act, update, month, setMonth, bill }) {
  const [closing, setClosing] = useState(false);
  const s = statement(b); const c = commission(b); const overdueRow = s.rows.find((r) => r.late);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-title-2-medium text-text-primary">{b.name}</h1><Chip color="neutral">{b.type}</Chip><Status s={b.status} />
        <div className="ml-auto flex gap-2"><Button size="small" onClick={() => act('pay', b.id)}>Record payment</Button><Button size="small" variant="secondary" onClick={() => act('plan', b.id)}>Change plan</Button></div>
      </div>
      <div className="shrink-0 overflow-x-auto overflow-y-hidden">
        <Tabs selectedKey={tab} onSelectionChange={setTab}>
          <TabList aria-label="Business sections">{TABS.map((t) => <Tab key={t} id={t}>{t}</Tab>)}</TabList>
        </Tabs>
      </div>
      {tab === 'Overview' && <>
        <Stats stats={[stat(RiShoppingBag3Line, 'Their sales', n(totalSales(b)), 'Dec'), stat(RiPercentLine, 'Commission so far', n(c), 'Dec'), stat(RiMoneyDollarCircleLine, 'Still owed to us', n(s.owed), s.state, s.state === 'Paid' ? 'lime' : 'neutral'), stat(RiAlarmWarningLine, 'Overdue', n(s.overdue), overdueRow ? `${overdueRow.late}d` : 'None', s.overdue ? 'rose' : 'lime')]} />
        <Section title="Business"><Line k="Admin" v={b.admin ? `${b.admin} · ${b.owner}` : b.owner} /><Line k="Phone" v={b.phone || '—'} /><Line k="Address" v={b.address || '—'} /><Line k="PAN / VAT" v={b.pan || '—'} /><Line k="Branches" v={b.branches} /><Line k="Staff per branch" v={b.staff} /></Section>
      </>}
      {tab === 'Plan and rates' && <>
        <Section title="Plan" note="Applies to the whole business." action={<Button variant="secondary" size="small" onClick={() => act('plan', b.id)}>Change plan</Button>}>
          <div className="flex flex-wrap items-center gap-2"><span className="text-title-2-medium text-text-primary">{planLabel(b)}</span>{b.next && <Chip color="yellow">Changes to {b.next} next billing date</Chip>}</div>
          <Line k="Price before VAT" v={b.plan ? `${n(feeOf(b))} a ${b.yearly ? 'year' : 'month'}` : '—'} />
        </Section>
        <Section title="Commission and fees" note="Charged on the 1st for the month before. A change never alters a month already billed." action={<Button size="small" leadingIcon={RiAddLine} onClick={() => act('rule', b.id)}>Add rate</Button>}>
          <Switch isSelected={!!b.commissionVat} onChange={(on) => update(b.id, { commissionVat: on })}>Add 13% VAT to commission bills (not yet billed months)</Switch>
          <Grid label="Commission and fees" cols={['Name', 'Applies to', 'Rate', 'From', 'Until', '']} num={[2]} empty="No commission or fees."
            rows={[...b.rules].sort((x, y) => Number(!!x.to) - Number(!!y.to)).map((r) => [r.name, r.of || 'Fixed monthly fee', ruleText(r), monthName(r.from), r.to ? monthName(r.to) : '—',
              r.to ? '' : <Button size="small" variant="ghost" onClick={() => act('end', b.id, r)}>End</Button>])} />
        </Section>
      </>}
      {tab === 'Charges and payments' && <>
        <Stats stats={[stat(RiShoppingBag3Line, 'All charges', n(s.charged), `${s.rows.length} bills`), stat(RiMoneyDollarCircleLine, 'Paid', n(s.paid), `${b.ledger.filter((l) => l.kind === 'payment').length} paid`), stat(RiPercentLine, 'Still owed', n(s.owed), s.state, s.state === 'Paid' ? 'lime' : 'neutral'), stat(RiAlarmWarningLine, 'Overdue', n(s.overdue), overdueRow ? `${overdueRow.late}d` : 'None', s.overdue ? 'rose' : 'lime')]} />
        <Section flush title="Charges" note="Payments clear the oldest charge first." action={<Button size="small" variant="secondary" leadingIcon={RiAddLine} onClick={() => act('charge', b.id)}>Add a charge</Button>}>
          <Grid label="Charges" num={s.discount ? [2, 3, 4, 5] : [2, 3, 4]} cols={['What', 'Due', 'Charged', ...(s.discount ? ['Discount'] : []), 'Paid', 'Still owed', 'Status']} empty="Nothing billed yet."
            rows={s.rows.map((r) => [<Two a={r.what} b={`Billed ${r.date}`} />, <span className="whitespace-nowrap">{day(r.due)}</span>, n(r.amount), ...(s.discount ? [r.discount ? n(r.discount) : '—'] : []), n(r.paid), n(r.left), <Status s={r.state} />])} />
        </Section>
        <Section flush title="Payments and discounts">
          <Grid label="Payments" num={[2]} cols={['Date', 'How', 'Amount']} empty="No payment yet." rows={b.ledger.filter((l) => l.kind !== 'charge').map((l) => [l.date, l.what, n(l.amount)])} />
        </Section>
      </>}
      {tab === 'Sales and commission' && <Section title="Commission by type" note="Wallet, voucher and membership spending is not counted twice."
        action={<div className="flex flex-wrap items-center gap-2"><Status s={billState(b, month)} /><MonthPick value={month} onChange={setMonth} />
          {billState(b, month) === 'Ready to bill' && <Button size="small" onClick={() => bill([b.id])}>Bill commission</Button>}</div>}>
        <Grid label="Commission by type" num={[1, 2, 3]} cols={['Name', 'Sales', 'Rate', 'Commission']}
          rows={[...TYPES.map((t) => { const r = rulesAt(b, month).find((x) => x.of === t); return [t, n(salesOf(b, month)[t] || 0), r ? ruleText(r) : '—', r ? n(ruleAmount(b, r, month)) : '—']; }),
            ...rulesAt(b, month).filter((r) => !TYPES.includes(r.of)).map((r) => [r.name, r.of ? n(totalSales(b, month)) : '—', ruleText(r), n(ruleAmount(b, r, month))]),
            [<Bold>Total</Bold>, <Bold>{n(totalSales(b, month))}</Bold>, '', <Bold>{n(commission(b, month))}</Bold>]]} />
      </Section>}
      {tab === 'Settings' && <>
        <Section title={b.status === 'Active' ? 'Suspend' : 'Reactivate'} note="While suspended, staff cannot sign in and online booking stops. Data is kept."
          action={<Button variant="secondary" onClick={() => update(b.id, { status: b.status === 'Active' ? 'Suspended' : 'Active' })}>{b.status === 'Active' ? 'Suspend business' : 'Reactivate business'}</Button>}>
          <Input label="Reason" placeholder="Saved in the activity log" />
        </Section>
        <Section danger title="Danger zone" note="Closes and hides this business. It can be restored." action={<Button variant="danger" disabled={b.status === 'Closed'} onClick={() => setClosing(true)}>Close business</Button>}>
          <p className="text-body-regular text-text-secondary">{n(s.owed)} is still owed. Closing does not cancel it.</p>
        </Section>
      </>}
      {closing && <Confirm title="Close business" label="Close business" text={`${b.name} is hidden and its staff cannot sign in. It can be restored.`} onYes={() => update(b.id, { status: 'Closed' })} onClose={() => setClosing(false)} />}
    </>
  );
}

function Payments({ list }) {
  const [q, setQ] = useState('');
  const [how, setHow] = useState('All methods');
  const all = list.flatMap((b) => b.ledger.filter((l) => l.kind !== 'charge').map((l) => ({ ...l, b }))).sort((x, y) => new Date(y.date) - new Date(x.date));
  const period = usePeriod('annually');
  const inPeriod = all.filter((r) => period.includes(r.date));
  const rows = inPeriod.filter((r) => r.b.name.toLowerCase().includes(q.toLowerCase()) && (how === 'All methods' || r.what === how));
  const total = (f) => all.filter(f).reduce((s, r) => s + r.amount, 0);
  return (
    <>
      <PeriodPicker period={period} />
      <Stats stats={[stat(RiBankCardLine, 'Received', n(inPeriod.filter((r) => r.kind === 'payment').reduce((t, r) => t + r.amount, 0)), 'Period', 'lime'), stat(RiMoneyDollarCircleLine, 'Received all time', n(total((r) => r.kind === 'payment')), 'Total'),
        stat(RiPercentLine, 'Discounts given', n(inPeriod.filter((r) => r.kind === 'discount').reduce((t, r) => t + r.amount, 0)), 'Period'), stat(RiReceiptLine, 'Payments', String(inPeriod.filter((r) => r.kind === 'payment').length), 'Period')]} />
      <ListCard count={rows.length} noun="payment" filters={<>
        <Pick aria-label="Method" options={['All methods', 'Bank transfer', 'eSewa', 'Khalti', 'Cash', 'Cheque']} value={how} onChange={setHow} />
        <Input aria-label="Search payments" placeholder="Search business" leadingIcon={RiSearchLine} className="w-56" value={q} onChange={setQ} />
      </>}>
      <Grid label="Payments" num={[4]} empty="No payment matches." cols={['Date', 'Business', 'Type', 'Method', 'Amount']}
        rows={rows.map((r) => [r.date, <Two a={r.b.name} b={`${r.b.type} · ${planLabel(r.b)}`} />, <Chip color={r.kind === 'payment' ? 'lime' : 'yellow'}>{r.kind === 'payment' ? 'Payment' : 'Discount'}</Chip>,
          r.kind === 'payment' ? r.what : '—', n(r.amount)])} />
      </ListCard>
    </>
  );
}

function Charges({ lines, open, act }) {
  const [q, setQ] = useState('');
  const [state, setState] = useState('All');
  const period = usePeriod('annually');
  const inPeriod = lines.filter((r) => period.includes(r.date));
  const rows = inPeriod.filter((r) => (state === 'All' || r.state === state) && r.b.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.late - a.late || b.left - a.left);
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  return (
    <>
      <PeriodPicker period={period} />
      <Tabs selectedKey={state} onSelectionChange={setState}>
        <TabList aria-label="Charge status" className="overflow-x-auto">{['All', 'Overdue', 'Due', 'Paid'].map((t) => <Tab key={t} id={t}>{`${t} (${inPeriod.filter((r) => t === 'All' || r.state === t).length})`}</Tab>)}</TabList>
      </Tabs>
      <ListCard count={rows.length} noun="charge" filters={<Input aria-label="Search charges" placeholder="Search business" leadingIcon={RiSearchLine} className="w-56" value={q} onChange={setQ} />}>
      <Grid label="Charges" num={[3, 4]} empty="No charge matches." cols={['Business', 'What for', 'Due', 'Charged', 'Still owed', 'Status', '']}
        onRow={(i) => rows[Number(i)] && open(rows[Number(i)].b.id, 'Charges and payments')}
        rows={rows.length ? [...rows.map((r) => [<Two a={r.b.name} b={r.b.type} />, r.what, <Two a={day(r.due)} b={r.late ? `${r.late} days late` : ''} />, n(r.amount), n(r.left), <Status s={r.state} />,
          r.left > 0.5 ? <Button size="small" variant="secondary" onClick={() => act('pay', r.b.id)}>Record payment</Button> : '']),
          [<Bold>Total</Bold>, '', '', <Bold>{n(sum('amount'))}</Bold>, <Bold>{n(sum('left'))}</Bold>, '', '']] : []} />
      </ListCard>
    </>
  );
}

const PLAN_INFO = {
  Solo: { who: 'Just you, or a team of up to 5', staff: 'Up to 5', branches: '1', wa: '100', has: [1, 0, 0, 0, 0] },
  Team: { who: 'A shop with 6 or more people', staff: 'Unlimited', branches: 'Priced per branch', wa: '500', has: [1, 1, 1, 0, 0] },
  Business: { who: 'Memberships, payroll, many branches', staff: 'Unlimited', branches: 'Up to 4', wa: '1,500', has: [1, 1, 1, 1, 1] },
};
const FEATURES = ['Unlimited bookings', 'Roster, rooms and stock', 'Staff commission and tips', 'Memberships and payroll', 'Multi-branch reports'];

function Plans({ list, onSave, onDeal }) {
  const [deal, setDeal] = useState(false);
  const custom = list.filter((b) => b.plan === 'Enterprise');
  const [yearly, setYearly] = useState(false);
  const [edit, setEdit] = useState(null);
  const [price, setPrice] = useState('');
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-headline-medium text-text-primary">Plans you sell</h2><p className="text-body-regular text-text-secondary">NPR, before 13% VAT. A new price applies to new subscriptions only.</p></div>
        <div className="flex items-center gap-2"><Switch isSelected={yearly} onChange={setYearly}>Yearly</Switch><Chip color="lime">2 months free</Chip></div>
      </div>
      <div className="grid gap-4 pt-2 lg:grid-cols-3">
        {Object.entries(PLAN_INFO).map(([name, p]) => {
          const popular = name === 'Team';
          const users = list.filter((b) => b.plan === name);
          return (
            <div key={name} className={`relative flex flex-col gap-3 rounded-2xl border p-5 ${popular ? 'border-2 border-accent-600' : 'border-separator-border'}`}>
              {popular && <Chip color="lime" className="absolute -top-3 left-5">Most popular</Chip>}
              <div><div className="text-headline-medium text-text-primary">{name}</div><div className="text-caption-1-medium text-text-tertiary">{p.who}</div></div>
              <div className="text-title-1-medium text-text-primary">{n(PRICES[name] * (yearly ? 10 : 1))} <span className="text-caption-1-medium text-text-tertiary">{name === 'Solo' ? 'per person ' : ''}/{yearly ? 'year' : 'month'}</span></div>
              <Divider />
              <Line k="Staff" v={p.staff} /><Line k="Branches" v={p.branches} /><Line k="WhatsApp a month" v={p.wa} />
              <Button className="w-full justify-center" variant={popular ? 'primary' : 'secondary'} onClick={() => { setEdit(name); setPrice(String(PRICES[name])); }}>Edit {name}</Button>
              <Divider />
              {FEATURES.map((f, i) => (
                <div key={f} className={`flex items-center gap-2 text-body-regular ${p.has[i] ? 'text-text-primary' : 'text-text-tertiary'}`}>
                  {p.has[i] ? <RiCheckLine className="size-4" aria-label="Included" /> : <RiSubtractLine className="size-4" aria-label="Not included" />}{f}
                </div>
              ))}
              <Divider />
              <p className="text-caption-1-medium text-text-secondary">{users.length ? `${users.length} on this plan: ${users.map((b) => b.name).join(', ')}` : 'No business on this plan.'}</p>
            </div>
          );
        })}
      </div>
      <Section title="Enterprise" note="5 or more branches, or a special deal. You set the price for that business." action={<Button variant="secondary" onClick={() => setDeal(true)}>Set up custom deal</Button>}>
        {custom.length ? custom.map((b) => <Line key={b.id} k={b.name} v={`${n(feeOf(b))} a ${b.yearly ? 'year' : 'month'} + VAT`} />)
          : <p className="text-body-regular text-text-secondary">No business on Enterprise yet.</p>}
      </Section>
      {deal && <CustomDeal list={list} onClose={() => setDeal(false)} onSave={(id, p) => { onDeal(id, p); setDeal(false); }} />}
      {edit && <Panel title={`Edit ${edit}`} onClose={() => setEdit(null)} footer={<>
        <Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button>
        <Button disabled={!(Number(price) > 0)} onClick={() => { onSave(edit, Number(price)); setEdit(null); }}>Save price</Button>
      </>}>
        <Input label={edit === 'Solo' ? 'NPR per person a month' : 'NPR per branch a month'} inputMode="numeric" value={price} onChange={setPrice} />
        <Box><Line k="Yearly price" v={n((Number(price) || 0) * 10)} /><Line k="Businesses keeping the old price" v={list.filter((b) => b.plan === edit).length} /></Box>
      </Panel>}
    </>
  );
}

const NOTICE_SEED = [
  { msg: 'New: record payments by eSewa and Khalti', tone: 'Info', from: '2026-12-18', to: '2026-12-28', link: '', who: [] },
  { msg: 'Merry Christmas from all of us at Zennly', tone: 'Celebration', from: '2026-12-24', to: '2026-12-26', link: '', who: [] },
  { msg: 'Maintenance on Sunday night, 1 to 2 am', tone: 'Warning', from: '2026-12-05', to: '2026-12-07', link: '', who: ['Lotus Spa (sample)'] },
];
const TONE = { Info: 'blue', Celebration: 'purple', Warning: 'orange' };
const noticeState = (x) => (x.to < '2026-12-20' ? 'Ended' : x.from > '2026-12-20' ? 'Scheduled' : 'Live');

function Notices({ list, items, setItems }) {
  const [draft, setDraft] = useState(null);
  const [del, setDel] = useState(null);
  const set = (k) => (v) => setDraft((d) => ({ ...d, [k]: v }));
  const ok = draft && draft.msg.trim() && draft.msg.length <= 90 && draft.to > draft.from && (draft.all || draft.who.length);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-body-regular text-text-secondary">The strip at the top of each business's app.</p>
        <Button leadingIcon={RiAddLine} onClick={() => setDraft({ msg: '', tone: 'Info', from: '2026-12-20', to: '2026-12-27', link: '', linkLabel: '', all: true, who: [] })}>New notice</Button>
      </div>
      <div className="space-y-3">
        {items.map((x, i) => (
          <div key={x.msg + i} className="flex flex-wrap items-center gap-3 rounded-2xl border border-separator-border p-4">
            <Chip color={TONE[x.tone]}>{x.tone}</Chip>
            <div className="min-w-0 flex-1"><div className="text-body-medium text-text-primary">{x.msg}</div>
              <div className="text-caption-1-medium text-text-tertiary">{day(x.from)} to {day(x.to)} · {x.who.length ? x.who.join(', ') : 'All businesses'}</div></div>
            <Chip color={noticeState(x) === 'Live' ? 'lime' : noticeState(x) === 'Scheduled' ? 'yellow' : 'neutral'}>{noticeState(x)}</Chip>
            <Button size="small" variant="ghost" onClick={() => setDel(x)}>Delete</Button>
          </div>
        ))}
      </div>
      {del && <Confirm title="Delete notice" label="Delete" text={`"${del.msg}" is removed for every business.`} onYes={() => setItems(items.filter((y) => y !== del))} onClose={() => setDel(null)} />}
      {draft && <Panel title="New notice" onClose={() => setDraft(null)} footer={<>
        <Button variant="secondary" onClick={() => setDraft(null)}>Cancel</Button>
        <Button disabled={!ok} onClick={() => { setItems([{ ...draft, who: draft.all ? [] : draft.who }, ...items]); setDraft(null); }}>Publish</Button>
      </>}>
        <Textarea label="Message" rows={2} value={draft.msg} onChange={set('msg')} hint={`${draft.msg.length} of 90`} />
        <Pick label="Tone" className="w-full" options={['Info', 'Celebration', 'Warning']} value={draft.tone} onChange={set('tone')} />
        <Row><Input label="Starts" type="date" value={draft.from} onChange={set('from')} /><Input label="Ends" type="date" value={draft.to} onChange={set('to')} /></Row>
        <Row><Input label="Link (optional)" placeholder="https://" value={draft.link} onChange={set('link')} /><Input label="Link text" value={draft.linkLabel} onChange={set('linkLabel')} /></Row>
        <Switch isSelected={draft.all} onChange={set('all')}>Send to all businesses</Switch>
        {!draft.all && list.map((b) => <Checkbox key={b.id} isSelected={draft.who.includes(b.name)} onChange={(on) => set('who')(on ? [...draft.who, b.name] : draft.who.filter((x) => x !== b.name))}>{b.name}</Checkbox>)}
        <Box><div className="text-caption-1-medium text-text-tertiary">Preview</div><div className="flex items-center gap-2"><Chip color={TONE[draft.tone]}>{draft.tone}</Chip><span className="text-body-medium text-text-primary">{draft.msg || 'Your message'}</span></div></Box>
      </Panel>}
    </>
  );
}

// ---------- subscriptions, invoices, automation, notifications ----------
// Sample state per business; the real app would store this.
const SUBS = {
  lotus: { state: 'Past due', start: '2026-10-01', renews: '2027-10-01', wa: 1120 },
  brow: { state: 'Active', start: '2026-07-15', renews: '2027-01-15', wa: 455 },
  fade: { state: 'Paused', start: '2026-11-01', renews: '2027-01-01', wa: 20 },
  clean: { state: 'Trial', start: '2026-12-10', renews: '2026-12-24', wa: 8 },
  glow: { state: 'Scheduled', start: '2027-01-01', renews: '2027-02-01', wa: 0 },
};
const LIMITS = { Solo: { staff: 5, branches: 1, wa: 100 }, Team: { wa: 500 }, Business: { branches: 4, wa: 1500 } };
const sub = (b) => SUBS[b.id] || { state: 'Pending', start: '2026-12-20', renews: '2027-01-20', wa: 0 };
const daysLeft = (d) => Math.round((new Date(d) - TODAY) / 864e5);
const STATES = ['All', 'Trial', 'Active', 'Pending', 'Past due', 'Paused', 'Cancelled', 'Expired', 'Scheduled'];

const Usage = ({ label, used, max }) => (max
  ? <Meter label={label} value={used} maxValue={max} valueLabel={`${used} of ${max}`} tone={used >= max ? 'error' : used >= max * 0.8 ? 'warning' : 'accent'} />
  : <Line k={label} v={`${used} · no limit`} />);

function SubscriptionPanel({ b, onClose, onState }) {
  const x = sub(b); const lim = LIMITS[b.plan] || {};
  const [freeze, setFreeze] = useState(''); const [frozen, setFrozen] = useState(0);
  const [owner, setOwner] = useState(b.owner); const [moved, setMoved] = useState('');
  const renews = toISO(new Date(new Date(x.renews).getTime() + frozen * 864e5));
  const credit = Math.max(0, b.ledger.filter((l) => l.kind !== 'charge').reduce((t, l) => t + l.amount, 0) - b.ledger.filter((l) => l.kind === 'charge').reduce((t, l) => t + l.amount, 0));
  const history = [[day(x.start), `Started on ${planLabel(b)}`], ...statement(b).rows.map((r) => [r.date, r.what]), ...(frozen ? [['20 Dec 2026', `Frozen for ${frozen} days`]] : []), ...(moved ? [['20 Dec 2026', `Moved to ${moved}`]] : [])];
  const actions = x.state === 'Paused' ? [['Resume', 'Active']] : x.state === 'Cancelled' || x.state === 'Expired' ? [['Start again', 'Active']] : [['Pause', 'Paused'], ['Cancel subscription', 'Cancelled']];
  return (
    <Panel title={b.name} onClose={onClose} footer={actions.map(([label, to]) => <Button key={to} variant={to === 'Cancelled' ? 'danger' : 'secondary'} onClick={() => onState(to)}>{label}</Button>)}>
      <div className="flex items-center gap-2"><Status s={x.state} /><span className="text-body-medium text-text-primary">{planLabel(b)}</span></div>
      <Box><Line k="Started" v={day(x.start)} /><Line k="Renews" v={day(renews)} /><Line k="Credit balance" v={n(credit)} /><Line strong k="Next invoice" v={b.plan ? n(feeOf(b) * VAT) : 'No plan fee'} /></Box>
      <h3 className="text-headline-medium text-text-primary">Usage this month</h3>
      <Box><Usage label="Staff" used={b.staff} max={lim.staff} /><Usage label="Branches" used={b.branches} max={lim.branches} /><Usage label="WhatsApp messages" used={x.wa} max={lim.wa} /></Box>
      <h3 className="text-headline-medium text-text-primary">Freeze days</h3>
      <div className="flex items-end gap-2"><Input label="Days (renewal moves later)" inputMode="numeric" className="flex-1" value={freeze} onChange={setFreeze} />
        <Button variant="secondary" disabled={!(Number(freeze) > 0)} onClick={() => { setFrozen(frozen + Math.round(Number(freeze))); setFreeze(''); }}>Freeze</Button></div>
      <h3 className="text-headline-medium text-text-primary">Transfer to another owner</h3>
      <div className="flex items-end gap-2"><Input label="Owner email" type="email" className="flex-1" value={owner} onChange={setOwner} />
        <Button variant="secondary" disabled={owner === (moved || b.owner) || !EMAIL.test(owner)} onClick={() => setMoved(owner)}>Transfer</Button></div>
      <h3 className="text-headline-medium text-text-primary">History</h3>
      <Box>{history.map(([d, what], i) => <Line key={i} k={what} v={d} />)}</Box>
    </Panel>
  );
}

function Subscriptions({ list, onOpen }) {
  const [state, setState] = useState('All');
  const rows = list.filter((b) => state === 'All' || sub(b).state === state);
  const soon = list.filter((b) => { const d = daysLeft(sub(b).renews); return d >= 0 && d <= 30 && !['Paused', 'Cancelled', 'Expired'].includes(sub(b).state); });
  const count = (s2) => list.filter((b) => sub(b).state === s2).length;
  return (
    <>
      <Stats stats={[stat(RiRepeatLine, 'Active', String(count('Active')), 'Now', 'lime'), stat(RiSparklingLine, 'On trial', String(count('Trial')), 'Now'),
        stat(RiReceiptLine, 'Renewing soon', String(soon.length), '30d'), stat(RiAlarmWarningLine, 'Past due', String(count('Past due')), 'Now', 'rose')]} />
      <Tabs selectedKey={state} onSelectionChange={setState}><TabList aria-label="Subscription status" className="overflow-x-auto">{STATES.map((t) => <Tab key={t} id={t}>{t}</Tab>)}</TabList></Tabs>
      <ListCard count={rows.length} noun="subscription">
        <Grid label="Subscriptions" empty="Nobody has this status." onRow={(i) => onOpen(rows[Number(i)].id)} cols={['Business', 'Plan', 'Status', 'Renews', 'WhatsApp used']}
          rows={rows.map((b) => { const x = sub(b); const d = daysLeft(x.renews); return [<Two a={b.name} b={b.type} />, planLabel(b), <Status s={x.state} />,
            <Two a={day(x.renews)} b={d >= 0 ? `in ${d} days` : `${-d} days ago`} />, LIMITS[b.plan] ? `${x.wa} of ${LIMITS[b.plan].wa}` : String(x.wa)]; })} />
      </ListCard>
    </>
  );
}

// One invoice per charge; numbered in date order.
const invoicesOf = (list, sent) => list.flatMap((b) => statement(b).rows.map((r) => ({ ...r, b })))
  .sort((x, y) => new Date(x.date) - new Date(y.date))
  .map((r, i) => { const no = `INV-2026-${String(i + 1).padStart(4, '0')}`; return { ...r, no, status: r.state === 'Due' ? (sent.includes(no) ? 'Sent' : 'Draft') : r.state }; }).reverse();

function InvoicePanel({ r, sent, onSend, onClose }) {
  const [refunded, setRefunded] = useState(false);
  const hasVat = !r.what.startsWith('Commission') || r.what.includes('VAT'); const before = hasVat ? r.amount / VAT : r.amount;
  const bill = {
    title: hasVat ? 'Tax invoice' : 'Invoice', number: r.no, dateLabel: r.date, itemLabel: 'For', periodLabel: 'Due', dateRange: day(r.due),
    org: { name: 'Zunkiree Labs', pan: '000000000 (sample)' }, branch: {}, customer: { name: r.b.name, pan: r.b.pan },
    status: r.left > 0.5 ? { kind: 'due', amount: r.left } : { kind: 'paid' },
    lines: [{ service: r.what, price: before }], subtotal: before, tax: hasVat ? { mode: 'addon', rate: 13, taxable: before, vat: r.amount - before } : null,
    total: r.amount, paid: [['received', r.paid], ['discount', r.discount]].filter(([, v]) => v > 0).map(([label, amount]) => ({ label, amount })),
    refunded: refunded ? r.paid : 0, stillToPay: r.left, footer: 'Thank you.',
  };
  return (
    <Panel title={r.no} onClose={onClose} footer={<>
      {r.paid > 0 && <Button variant="secondary" disabled={refunded} onClick={() => setRefunded(true)}>{refunded ? 'Refunded' : 'Refund'}</Button>}
      <Button variant="secondary" leadingIcon={RiDownloadLine} onClick={() => printBill(bill, 'thermal')}>Print slip</Button>
      <Button variant="secondary" onClick={() => printBill(bill, 'a4')}>A4 / PDF</Button>
      <Button leadingIcon={RiMailSendLine} onClick={onSend}>{sent ? 'Send again' : 'Send to business'}</Button>
    </>}>
      <style>{BILL_CSS}</style>
      <div className="flex justify-center rounded-2xl border border-separator-border bg-background-secondary-default p-3"><Bill bill={bill} layout="thermal" /></div>
      {refunded && <p className="text-caption-1-medium text-text-tertiary">{n(r.paid)} marked as refunded (sample).</p>}
      {sent && <p className="text-caption-1-medium text-text-tertiary">Emailed to {r.b.owner} (sample, nothing is really sent).</p>}
    </Panel>
  );
}

function Invoices({ rows, onOpen }) {
  const [state, setState] = useState('All');
  const shown = rows.filter((r) => state === 'All' || r.status === state);
  return (
    <>
      <Tabs selectedKey={state} onSelectionChange={setState}><TabList aria-label="Invoice status">{['All', 'Draft', 'Sent', 'Overdue', 'Paid'].map((t) => <Tab key={t} id={t}>{t}</Tab>)}</TabList></Tabs>
      <ListCard count={shown.length} noun="invoice">
        <Grid label="Invoices" num={[4]} empty="No invoice here." onRow={(i) => onOpen(shown[Number(i)].no)} cols={['Invoice', 'Business', 'What for', 'Due', 'Amount', 'Status']}
          rows={shown.map((r) => [<Two a={r.no} b={`Issued ${r.date}`} />, r.b.name, r.what, day(r.due), n(r.amount), <Status s={r.status} />])} />
      </ListCard>
    </>
  );
}

const STEPS_AUTO = [
  ['1st of the month', 'Invoices are made: plan fees that are due, and last month\'s commission.', 'make', 'Make invoices automatically'],
  ['Same day', 'Each invoice is emailed to the business owner.', 'send', 'Send without asking me'],
  ['7 days before renewal', 'The business gets a renewal reminder.', 'renew', 'Renewal reminder'],
  ['3 days after the due date', 'A payment reminder is sent, then once a week.', 'late', 'Overdue reminder'],
  ['5 days after it ends', 'Grace period: the business keeps working while it pays.', 'grace', 'Grace period'],
  ['30 days overdue', 'The subscription is paused. Data is kept.', 'pause', 'Pause automatically'],
];
function Automation() {
  const [on, setOn] = useState({ make: true, send: false, renew: true, late: true, grace: true, pause: false });
  return (
    <Section title="How invoices are made" note="Each step can be switched off. With sending off, invoices wait as Draft for you to check.">
      {STEPS_AUTO.map(([when, what, key, label]) => (
        <div key={key} className="flex flex-wrap items-center justify-between gap-3 border-b border-separator-border py-3 last:border-b-0">
          <div><div className="text-body-medium text-text-primary">{when}</div><div className="text-body-regular text-text-secondary">{what}</div></div>
          <Switch aria-label={label} isSelected={on[key]} onChange={(v) => setOn((o) => ({ ...o, [key]: v }))} />
        </div>
      ))}
    </Section>
  );
}

const note = (id, category, group, status, title, description, timestamp, unread, label) => ({ id, category, group, status, title, description, timestamp, unread, actions: label ? [{ id: 'open', label }] : undefined });
const NOTES = [
  note('1', 'activity', 'Today', 'error', 'Lotus Spa is past due', 'The November commission invoice is 5 days late.', '2h', true, 'Open invoice'),
  note('2', 'activity', 'Today', 'information', 'Clean Co trial ends in 4 days', 'Choose a plan before 24 Dec.', '5h', true, 'Open subscription'),
  note('3', 'system', 'Today', 'success', 'Invoices for December are ready', 'They are saved as Draft until you send them.', '9h', true, 'See invoices'),
  note('4', 'system', 'Earlier', 'neutral', 'Brow Studio used 455 of 500 WhatsApp messages', 'They reach the limit soon.', '2d', false, 'Open subscription'),
  note('5', 'activity', 'Earlier', 'success', 'Payment received', 'Clean Co paid NPR 8,420 by cash.', '6d', false),
];
const NOTE_GOES = { 1: 'invoices', 2: 'subscriptions', 3: 'invoices', 4: 'subscriptions' };
function Bell({ go }) {
  const [isOpen, setOpen] = useState(false);
  const unread = NOTES.filter((x) => x.unread).length;
  return (
    <Dropdown isOpen={isOpen} onOpenChange={setOpen}>
      <DropdownTrigger aria-label={`Notifications, ${unread} unread`} className="ml-auto flex items-center gap-1 rounded-2lg p-2 hover:bg-background-secondary-hover">
        <RiNotification3Line className="size-5 text-foreground-icon-secondary" /><Chip color="rose">{unread}</Chip>
      </DropdownTrigger>
      <DropdownPopover aria-label="Notifications" placement="bottom end" className="z-popover w-[min(400px,calc(100vw-24px))]! max-w-none! overflow-hidden p-0!">
        <NotificationCenter className="max-w-none rounded-none border-0 shadow-none" notifications={NOTES} onAction={(id) => { setOpen(false); go(NOTE_GOES[id]); }} />
      </DropdownPopover>
    </Dropdown>
  );
}

// ---------- coupons, add-ons, reports ----------
const COUPONS = [['WELCOME20', '20% off the first 3 months', '3 used', 'Active'], ['DASHAIN', 'NPR 1,000 off one invoice', '12 used', 'Expired']];
const ADDONS = [['WhatsApp 500 extra', 'NPR 750 a month', '1 business'], ['Data import', 'NPR 5,000 once', '2 businesses'], ['Extra branch', 'NPR 4,999 a month', 'None yet']];
function Extras() {
  const [coupons, setCoupons] = useState(COUPONS);
  const [addons, setAddons] = useState(ADDONS);
  const [form, setForm] = useState(null); // 'coupon' | 'addon'
  const [a, setA] = useState(''); const [b, setB] = useState('');
  const open = (k) => { setA(''); setB(''); setForm(k); };
  const coupon = form === 'coupon';
  const save = () => { if (coupon) setCoupons((x) => [[a.toUpperCase(), b, '0 used', 'Active'], ...x]); else setAddons((x) => [[a, b, 'None yet'], ...x]); setForm(null); };
  return (
    <>
      <Section title="Coupons" note="For a new business when it joins. You pick it while adding the business." action={<Button size="small" leadingIcon={RiAddLine} onClick={() => open('coupon')}>New coupon</Button>}>
        <Grid label="Coupons" cols={['Code', 'Gives', 'Used', 'Status']} rows={coupons.map(([c, g, u, st]) => [c, g, u, <Status s={st} />])} />
      </Section>
      <Section title="Add-ons" note="Extras added to a business's invoice." action={<Button size="small" leadingIcon={RiAddLine} onClick={() => open('addon')}>New add-on</Button>}>
        <Grid label="Add-ons" cols={['Add-on', 'Price before VAT', 'Used by']} rows={addons} />
      </Section>
      {form && <Panel title={coupon ? 'New coupon' : 'New add-on'} onClose={() => setForm(null)} footer={<>
        <Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button>
        <Button disabled={!a.trim() || !b.trim()} onClick={save}>Save</Button>
      </>}>
        <Input label={coupon ? 'Code' : 'Name'} value={a} onChange={setA} />
        <Input label={coupon ? 'What it gives' : 'Price before VAT'} placeholder={coupon ? '20% off the first 3 months' : 'NPR 750 a month'} value={b} onChange={setB} />
      </Panel>}
    </>
  );
}

function Reports({ list }) {
  const by = (...st) => list.filter((b) => st.includes(sub(b).state));
  const upcoming = list.filter((b) => daysLeft(sub(b).renews) >= 0 && !by('Cancelled', 'Expired', 'Paused').includes(b)).sort((x, y) => sub(x).renews.localeCompare(sub(y).renews));
  const rows = list.flatMap((b) => statement(b).rows);
  const sum = (k) => rows.reduce((t, r) => t + r[k], 0);
  return (
    <>
      <Stats stats={[stat(RiMoneyDollarCircleLine, 'Revenue received', n(sum('paid')), 'All time', 'lime'), stat(RiReceiptLine, 'Still owed', n(sum('left')), 'Today'),
        stat(RiRepeatLine, 'Renewals coming', String(upcoming.length), 'Next'), stat(RiAlarmWarningLine, 'Cancelled or expired', String(by('Cancelled', 'Expired').length), 'All time', 'rose')]} />
      <Section flush title="Upcoming renewals"><Grid label="Renewals" num={[3]} empty="None." cols={['Business', 'Plan', 'Renews', 'Amount with VAT']}
        rows={upcoming.map((b) => [b.name, planLabel(b), `${day(sub(b).renews)}, in ${daysLeft(sub(b).renews)} days`, b.plan ? n(feeOf(b) * VAT) : '—'])} /></Section>
      <Section flush title="Cancellations" note="Cancel a subscription and it shows here."><Grid label="Cancellations" empty="No cancellation yet." cols={['Business', 'Plan', 'Status']}
        rows={by('Cancelled', 'Expired').map((b) => [b.name, planLabel(b), <Status s={sub(b).state} />])} /></Section>
    </>
  );
}

const NAV = [
  ['overview', 'Overview', RiDashboardLine], ['businesses', 'Businesses', RiStore2Line], ['commission', 'Sales and commission', RiCalculatorLine], ['charges', 'Charges', RiReceiptLine], ['subscriptions', 'Subscriptions', RiRepeatLine], ['invoices', 'Invoices', RiFileTextLine], ['automation', 'Automatic billing', RiMailSendLine], ['reports', 'Reports', RiCalculatorLine],
].map(([key, label, icon]) => ({ key, label, icon, href: `${BASE}?screen=${key}` }));
const ASK = ['Who owes money?', 'Commission last month', 'Suspended businesses'];
// Sample answers from the sample data; a real Assistant would replace this.
const answer = (q, list) => {
  const t = q.toLowerCase();
  const lines = (rows, none) => rows.join('\n') || none;
  if (/owe|overdue|unpaid|due/.test(t)) return lines(list.map((b) => ({ b, s: statement(b) })).filter((x) => x.s.owed > 0.5).map(({ b, s }) => `• ${b.name}: ${n(s.owed)} (${s.state})`), 'Nobody owes anything.');
  if (/commission|sales/.test(t)) return `November 2026: ${n(list.reduce((s, b) => s + commission(b, '2026-11'), 0))} commission on ${n(list.reduce((s, b) => s + totalSales(b, '2026-11'), 0))} of sales.`;
  if (/suspend/.test(t)) return lines(list.filter((b) => b.status === 'Suspended').map((b) => `• ${b.name}`), 'No business is suspended.');
  return `This sample Assistant answers about money owed, commission and suspended businesses.`;
};
const PlatformChat = ({ messages, send, docked }) => (
  <AssistantView docked={docked} messages={messages} onSend={send} name="there" questions={ASK} hint="Ask about businesses, commission, charges or payments."
    scopes={[['All businesses', 'Spa', 'Salon', 'Beauty', 'Cleaning'], ['This month', 'Last month', 'This year']]} />
);
function ChatList({ chats, chatId, newChat, openChat, send }) {
  const row = 'w-full justify-start';
  return (
    <div className="flex w-full flex-col gap-1">
      <Button variant="ghost" size="small" className={row} leadingIcon={RiAddLine} onClick={newChat}>New chat</Button>
      <p className="mt-3 px-2 text-caption-1-medium text-text-tertiary">Try asking</p>
      {ASK.map((q) => <Button key={q} variant="ghost" size="small" className={row} onClick={() => send(q, true)}><span className="truncate">{q}</span></Button>)}
      {chats.length > 0 && <p className="mt-3 px-2 text-caption-1-medium text-text-tertiary">Today</p>}
      {chats.map((c) => <Button key={c.id} variant={c.id === chatId ? 'primary' : 'ghost'} size="small" className={row} onClick={() => openChat(c.id)}><span className="truncate">{c.messages[0].content}</span></Button>)}
    </div>
  );
}
const MENU_GROUPS = [
  ['Company', [['payments', 'Payments', RiBankCardLine], ['plans', 'Plans', RiPriceTag3Line], ['notices', 'Notices', RiMegaphoneLine]]],
  ['Personal', [['login', 'Sign out', RiLogoutBoxRLine]]],
];
// The account card and its menu, laid out like BoardUI's team menu.
function AccountMenu({ collapsed, go }) {
  const [isOpen, setOpen] = useState(false);
  const avatar = <Avatar size="sm" initials={SETTINGS.name.trim().slice(0, 2).toUpperCase()} />;
  const who = <span className="min-w-0 flex-1 text-left"><span className="block truncate text-body-medium text-text-primary">{SETTINGS.name}</span><span className="block truncate text-caption-1-medium text-text-tertiary">{SETTINGS.email}</span></span>;
  return (
    <Dropdown isOpen={isOpen} onOpenChange={setOpen}>
      <DropdownTrigger aria-label="Account menu" className={`flex w-full items-center gap-2 rounded-2lg p-2 hover:bg-background-secondary-hover aria-expanded:bg-background-secondary-hover ${collapsed ? 'justify-center' : ''}`}>
        {avatar}
        {!collapsed && <>{who}<RiArrowUpSLine className="size-5 shrink-0 text-foreground-icon-secondary" /></>}
      </DropdownTrigger>
      <DropdownPopover aria-label="Account" placement={window.innerWidth < 1024 ? 'top start' : 'right bottom'} offset={window.innerWidth < 1024 ? 4 : 16} className="z-popover">
        <div className="flex items-center gap-2 p-1">{avatar}{who}</div>
        {MENU_GROUPS.map(([label, rows]) => (
          <div key={label}>
            <DropdownDivider />
            <DropdownGroup label={label}>
              {rows.map(([key, text, Icon]) => <DropdownItem key={key} onSelect={() => { setOpen(false); go(key); }}><Icon className="size-5 shrink-0 text-foreground-icon-secondary" />{text}</DropdownItem>)}
            </DropdownGroup>
          </div>
        ))}
      </DropdownPopover>
    </Dropdown>
  );
}
export default function PlatformAdminPreview() {
  const [params, setParams] = useSearchParams();
  const [list, setList] = useState(SEED);
  const [notices, setNotices] = useState(NOTICE_SEED);
  const [panel, setPanel] = useState(params.has('add') ? { kind: 'add' } : null);
  const [menu, setMenu] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [q, setQ] = useState('');
  const [type, setType] = useState('All types');
  const [money, setMoney] = useState('All payments');
  const [month, setMonth] = useState('2026-11'); // last finished month: the one to bill
  const screen = params.get('screen') || 'overview';
  const [chats, setChats] = useState([]);
  const [sent, setSent] = useState([]);
  const [, setTick] = useState(0); // redraws after a sample subscription change
  const [picked, setPicked] = useState(null);
  const [chatId, setChatId] = useState(null);
  const [dock, setDock] = useState(false);
  const overview = usePeriod('annually');
  const messages = chats.find((c) => c.id === chatId)?.messages || [];
  const send = (text, fresh) => {
    const id = (!fresh && chatId) || Date.now();
    const pair = [{ role: 'user', content: text }, { role: 'assistant', content: answer(text, list), timestamp: new Date() }];
    setChats((all) => (all.some((c) => c.id === id) ? all.map((c) => (c.id === id ? { ...c, messages: [...c.messages, ...pair] } : c)) : [{ id, messages: pair }, ...all]));
    setChatId(id);
  };
  const tab = params.get('tab') || 'Overview';
  // The sidebar binds ⌘L only when it has its own search, so bind it here.
  useEffect(() => {
    const onKey = (e) => { if (e.key.toLowerCase() === 'l' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setPanel({ kind: 'search' }); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (screen === 'login') {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background-secondary-default p-4">
        <AuthCard providers={[]} switchHref={null} forgotHref={null} logo={<div className="flex items-center gap-2"><BrandMark className="h-6 w-auto" /><Chip color="neutral">Platform</Chip></div>}
          title="Sign in" onSubmit={() => setParams({ screen: 'overview' })} description="For Zunkiree platform admins only." />
      </div>
    );
  }

  // Settings is a popup over whatever screen is open, so it only adds one URL parameter.
  const withSettings = (page) => { const p = new URLSearchParams(params); if (page) p.set('settings', page); else p.delete('settings'); return p; };
  const open = (id, t = 'Overview') => setParams({ screen: 'business', id, tab: t });
  const act = (kind, id, extra) => setPanel({ kind, id, extra });
  const bill = (ids) => setPanel({ kind: 'bill', ids });
  const update = (id, patch, lines = []) => setList((l) => l.map((b) => (b.id === id ? { ...b, ...patch, ledger: [...b.ledger, ...lines] } : b)));
  const current = list.find((b) => b.id === params.get('id')) || list[0];
  const target = list.find((b) => b.id === panel?.id);
  const isBusiness = screen === 'business';
  const title = isBusiness ? current.name : screen === 'assistant' ? 'Assistant' : [...NAV, ...MENU_GROUPS[0][1].map(([key, label]) => ({ key, label }))].find((i) => i.key === screen)?.label;
  const all = list.map((b) => ({ b, s: statement(b) }));
  const sum = (k) => all.reduce((t, x) => t + x.s[k], 0);
  const lines = all.flatMap(({ b, s }) => s.rows.map((r) => ({ ...r, b })));
  const late = lines.filter((r) => r.late).sort((a, b) => b.late - a.late);
  const shown = all.filter(({ b, s }) => b.name.toLowerCase().includes(q.toLowerCase()) && (type === 'All types' || b.type === type) && (money === 'All payments' || s.state === money));
  const sumLedger = (kind) => list.flatMap((b) => b.ledger).filter((l) => l.kind === kind && overview.includes(l.date)).reduce((t, l) => t + l.amount, 0);
  const cards = [stat(RiMoneyDollarCircleLine, 'Billed', n(sum('charged')), 'All time'), stat(RiBankCardLine, 'Received', n(sum('paid')), 'All time', 'lime'),
    stat(RiReceiptLine, 'Still owed', n(sum('owed')), 'Open'), stat(RiAlarmWarningLine, 'Overdue', n(sum('overdue')), `${new Set(late.map((r) => r.b.id)).size}`, 'rose')];
  const sidebar = {
    tabs: [
      { key: 'home', label: 'Home', icon: RiHome5Line, items: NAV, onOpen: () => { if (screen === 'assistant') setParams({ screen: 'overview' }); } },
      { key: 'assistant', label: 'Assistant', icon: RiSparklingLine, items: [], onOpen: () => { setDock(false); setParams({ screen: 'assistant' }); },
        content: <ChatList chats={chats} chatId={screen === 'assistant' ? chatId : null} newChat={() => { setChatId(null); setMenu(false); setParams({ screen: 'assistant' }); }}
          openChat={(id) => { setChatId(id); setMenu(false); setParams({ screen: 'assistant' }); }} send={(q, fresh) => { send(q, fresh); setMenu(false); setParams({ screen: 'assistant' }); }} /> },
    ],
    selected: isBusiness ? 'businesses' : screen,
    brand: ({ collapsed: c }) => (c ? null : <div className="flex items-center gap-2"><BrandMark className="ml-1 h-6 w-auto" /><Chip color="neutral">Platform</Chip></div>),
    footerItems: [{ key: 'settings', label: 'Settings', icon: RiSettings3Line, href: `${BASE}?${withSettings('general')}` }],
    footer: ({ collapsed: c }) => <AccountMenu collapsed={c} go={(screen) => { setMenu(false); setParams({ screen }); }} />,
    onQuickSearch: () => { setMenu(false); setPanel({ kind: 'search' }); },
  };
  const done = () => setPanel(null);

  return (
    <div className="flex min-h-dvh gap-3 bg-background-secondary-default p-3">
      <div className="sticky top-3 hidden h-[calc(100dvh-24px)] lg:block">
        <AppSidebar {...sidebar} className="h-full" collapsed={collapsed} onCollapsedChange={setCollapsed} />
      </div>
      {menu && (
        <div className="fixed inset-0 z-modal lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMenu(false)} />
          <div className="absolute inset-y-3 left-3" onClick={(e) => e.target.closest('a') && setMenu(false)}>
            <AppSidebar {...sidebar} className="h-full" mobile onClose={() => setMenu(false)} />
          </div>
        </div>
      )}
      <main className={`min-w-0 flex-1 rounded-2xl bg-background-primary-default ${screen === 'assistant' ? 'flex h-[calc(100dvh-24px)] flex-col' : 'space-y-4 p-4 lg:p-6'}`}>
        <div className={`flex items-center gap-2 ${screen === 'assistant' ? 'px-4 pt-3 lg:hidden' : ''}`}>
          <Button className="lg:hidden" variant="ghost" size="small" iconOnly leadingIcon={RiMenuLine} aria-label="Menu" onClick={() => setMenu(true)} />
          <Breadcrumb>
            {isBusiness ? [
              <BreadcrumbItem key="a" onClick={() => setParams({ screen: 'businesses' })}>Businesses</BreadcrumbItem>,
              <BreadcrumbItem key="b" onClick={() => open(current.id)} current={tab === 'Overview'}>{title}</BreadcrumbItem>,
              ...(tab === 'Overview' ? [] : [<BreadcrumbItem key="c" current>{tab}</BreadcrumbItem>]),
            ] : <BreadcrumbItem current>{title}</BreadcrumbItem>}
          </Breadcrumb>
          {screen !== 'assistant' && <Bell go={(screen) => setParams({ screen })} />}
        </div>
        {!isBusiness && screen !== 'assistant' && <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-title-2-medium text-text-primary">{title}</h1>
          {screen === 'businesses' && <Button leadingIcon={RiAddLine} onClick={() => setPanel({ kind: 'add' })}>Add business</Button>}
          {screen === 'payments' && <Button leadingIcon={RiAddLine} onClick={() => setPanel({ kind: 'pay', id: list[0].id, pick: true })}>Record payment</Button>}</div>}

        {screen === 'subscriptions' && <Subscriptions list={list} onOpen={(id) => setPicked({ sub: id })} />}
        {screen === 'invoices' && <Invoices rows={invoicesOf(list, sent)} onOpen={(no) => setPicked({ no })} />}
        {screen === 'automation' && <Automation />}
        {screen === 'reports' && <Reports list={list} />}
        {picked?.sub && <SubscriptionPanel b={list.find((b) => b.id === picked.sub)} onClose={() => setPicked(null)} onState={(to) => { SUBS[picked.sub] = { ...sub({ id: picked.sub }), state: to }; setTick((t) => t + 1); }} />}
        {picked?.no && <InvoicePanel r={invoicesOf(list, sent).find((r) => r.no === picked.no)} sent={sent.includes(picked.no)} onClose={() => setPicked(null)} onSend={() => setSent((x) => [...x, picked.no])} />}

        {screen === 'overview' && <>
          <PeriodPicker period={overview} />
          <Stats stats={[stat(RiMoneyDollarCircleLine, 'Billed', n(sumLedger('charge')), 'Period'), stat(RiBankCardLine, 'Received', n(sumLedger('payment')), 'Period', 'lime'),
            stat(RiReceiptLine, 'Still owed', n(sum('owed')), 'Today'), stat(RiAlarmWarningLine, 'Overdue', n(sum('overdue')), 'Today', 'rose')]} />
          <Section title="Needs attention" note={late.length ? `${late.length} bills are past their due date, oldest first.` : 'Nothing is overdue.'}>
            <Grid label="Overdue" num={[2, 3, 4]} cols={['Business', 'What for', 'Billed', 'Paid', 'Still owed', 'Late', '']} empty="Nothing is overdue."
              onRow={(i) => open(late[Number(i)].b.id, 'Charges and payments')}
              rows={late.map((r) => [<Two a={r.b.name} b={`${r.b.type} · ${planLabel(r.b)}`} />, r.what,
                n(r.amount), n(r.paid + r.discount), n(r.left), <Chip color="rose">{r.late} days</Chip>,
                <Button size="small" variant="secondary" onClick={() => act('pay', r.b.id)}>Record payment</Button>])} />
          </Section>
          <Charts list={list} period={overview} />
          <Section title="Sales and commission by month" action={<Button size="small" variant="secondary" onClick={() => setParams({ screen: 'commission' })}>Open</Button>}>
            <Grid label="By month" num={[1, 2, 3]} cols={['Month', 'Sales by businesses', 'Our commission', 'Billed', 'To bill']}
              rows={Object.entries(MONTHS).filter(([m]) => m >= overview.from.slice(0, 7) && m <= overview.to.slice(0, 7)).map(([m, l]) => {
                const ready = list.filter((b) => billState(b, m) === 'Ready to bill').length;
                return [l, n(list.reduce((t, b) => t + totalSales(b, m), 0)), n(list.reduce((t, b) => t + commission(b, m), 0)), n(list.reduce((t, b) => t + (billed(b, m)?.amount || 0), 0)),
                  m === CUR ? <Status s="Month running" /> : ready ? <Chip color="yellow">{ready} to bill</Chip> : <Status s="Billed" />];
              })} />
          </Section>
        </>}

        {screen === 'businesses' && <>
          <Stats stats={cards} />
          <ListCard count={shown.length} noun="business" plural="businesses" filters={<>
            <Pick aria-label="Business type" options={['All types', 'Spa', 'Salon', 'Beauty', 'Cleaning']} value={type} onChange={setType} />
            <Pick aria-label="Payment state" options={['All payments', 'Overdue', 'Due', 'Paid']} value={money} onChange={setMoney} />
            <Input aria-label="Search businesses" placeholder="Search" leadingIcon={RiSearchLine} className="w-56" value={q} onChange={setQ} />
          </>}>
          <Grid label="Businesses" num={[2, 3, 4]} empty="No business matches." onRow={(i) => open(shown[Number(i)].b.id)}
            cols={['Business', 'Plan', 'Sales, Dec', 'Commission, Dec', 'Still owed', 'Payment', 'Account']}
            rows={shown.map(({ b, s }) => [
              <Two a={b.name} b={`${b.type} · ${b.branches} ${b.branches > 1 ? 'branches' : 'branch'}`} />,
              <Two a={planLabel(b)} b={b.plan ? `${n(feeOf(b))} + VAT` : 'Commission only'} />,
              n(totalSales(b)), <Two a={n(commission(b))} b={`${rulesAt(b).length || 'No'} ${rulesAt(b).length === 1 ? 'rate' : 'rates'}`} />,
              n(s.owed), <Status s={s.state} />, <Status s={b.status} />])} />
          </ListCard>
        </>}

        {isBusiness && <Business key={current.id} b={current} tab={tab} setTab={(t) => open(current.id, t)} act={act} update={update} month={month} setMonth={setMonth} bill={bill} />}

        {screen === 'commission' && <Commission list={list} setMonth={setMonth} open={open} bill={bill} />}
        {screen === 'charges' && <Charges lines={lines} open={open} act={act} />}
        {screen === 'payments' && <Payments list={list} />}
        {screen === 'plans' && <Plans list={list} onSave={(name, v) => { PRICES[name] = v; setList((l) => [...l]); }} onDeal={update} />}
        {screen === 'plans' && <Extras />}
        {screen === 'assistant' && <div className="min-h-0 flex-1"><PlatformChat messages={messages} send={send} /></div>}
        {screen === 'notices' && <Notices list={list} items={notices} setItems={setNotices} />}
      </main>
      {screen !== 'assistant' && !dock && <Button iconOnly leadingIcon={RiSparklingLine} aria-label="Open Assistant" onClick={() => setDock(true)} className="fixed right-6 bottom-6 z-dropdown rounded-full" />}
      {screen !== 'assistant' && dock && (
        <aside aria-label="Assistant" className="fixed inset-3 z-modal flex flex-col overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default lg:sticky lg:inset-auto lg:top-3 lg:z-auto lg:h-[calc(100dvh-24px)] lg:w-[400px] lg:shrink-0 lg:rounded-[20px] lg:border-border-button-default">
          <AssistantHeader title={messages[0]?.content || 'New chat'} expanded={false} onNew={() => setChatId(null)} onExpand={() => { setDock(false); setParams({ screen: 'assistant' }); }} onClose={() => setDock(false)} />
          <PlatformChat docked messages={messages} send={send} />
        </aside>
      )}

      {params.has('settings') && <Settings page={params.get('settings')} setPage={(k) => setParams(withSettings(k), { replace: true })} onClose={() => setParams(withSettings(null))}
        list={list} open={open} signOut={() => setParams({ screen: 'login' })} onSave={(v) => { Object.assign(SETTINGS, v); setList((l) => [...l]); }} />}
      {panel?.kind === 'search' && <QuickSearch list={list} onClose={done} open={open} />}
      {panel?.kind === 'add' && <AddBusiness onClose={done} onCreate={(b) => { setList((l) => [...l, b]); done(); open(b.id, 'Plan and rates'); }} />}
      {panel?.kind === 'pay' && target && <RecordPayment key={target.id} b={target} list={panel.pick ? list : null} onPick={(id) => setPanel({ ...panel, id })} onClose={done} onSave={(l) => { update(target.id, {}, l); done(); }} />}
      {panel?.kind === 'charge' && target && <AddCharge b={target} onClose={done} onSave={(l) => { update(target.id, {}, l); done(); }} />}
      {panel?.kind === 'rule' && target && <AddRule b={target} onClose={done} onSave={(rules) => { update(target.id, { rules }); done(); }} />}
      {panel?.kind === 'bill' && <BillCommission rows={list.filter((b) => panel.ids.includes(b.id))} month={month} onVat={(id, on) => update(id, { commissionVat: on })} onClose={done}
        onSave={() => { setList((l) => l.map((b) => (panel.ids.includes(b.id) && billState(b, month) === 'Ready to bill' ? { ...b, ledger: [...b.ledger, commissionCharge(b, month)] } : b))); done(); }} />}
      {panel?.kind === 'end' && target && <Panel title="End this rate" onClose={done} footer={<>
        <Button variant="secondary" onClick={done}>Cancel</Button>
        <Button variant="danger" onClick={() => { update(target.id, { rules: panel.extra.from >= CUR ? target.rules.filter((r) => r !== panel.extra) : target.rules.map((r) => (r === panel.extra ? { ...r, to: CUR } : r)) }); done(); }}>End rate</Button>
      </>}>
        <p className="text-body-regular text-text-secondary">{`${panel.extra.name} ${ruleText(panel.extra)} stops from ${monthName(CUR)}. Earlier months keep it.`}</p>
      </Panel>}
      {panel?.kind === 'plan' && target && <ChangePlan b={target} onClose={done} onSave={(p, l) => { update(target.id, p, l); done(); }} />}
    </div>
  );
}
