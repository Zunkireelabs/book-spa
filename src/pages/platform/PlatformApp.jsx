// Platform admin app (the mockup layout on real data). Writes go through platform-admin RPCs; every write reloads.
import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { usePlatformAuth } from 'contexts/PlatformAuthContext';
import { supabasePlatform } from 'lib/supabase';
import { billingData, billingRpc } from 'services/platformApi';
import PlatformNotices from 'pages/platform/PlatformNotices';
import PlatformInbox from 'pages/platform/PlatformInbox';
import PlatformLeads from 'pages/platform/PlatformLeads';
import { RiUserAddLine, RiInbox2Line,
  RiDashboardLine, RiStore2Line, RiReceiptLine, RiBankCardLine, RiPriceTag3Line, RiMegaphoneLine,
  RiAddLine, RiSearchLine, RiMapPin2Line, RiCheckLine, RiSubtractLine,
  RiEyeLine, RiEditLine, RiStopCircleLine, RiPauseLine, RiPlayLine, RiSunLine, RiMoonLine, RiChat3Line, RiMoneyDollarCircleLine, RiAlarmWarningLine, RiShoppingBag3Line, RiPercentLine, RiCalculatorLine, RiSettings3Line, RiLogoutBoxRLine, RiArrowUpSLine, RiHome5Line, RiSparklingLine, RiShieldUserLine, RiNotification3Line, RiRepeatLine, RiFileTextLine, RiMailSendLine, RiDownloadLine,
} from '@remixicon/react';
import { AppSidebar } from 'components/application/dashboard/dashboard-sidebar';
import { Breadcrumb, BreadcrumbItem } from 'components/base/breadcrumb/breadcrumb';
import { Button } from 'components/base/buttons/button';
import { Input } from 'components/base/input/input';
import { Chip } from 'components/base/badges/chip';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import { AssistantHeader } from 'components/ui/AIAssistant/AssistantParts';
import AssistantView from 'components/ui/AIAssistant/AssistantView';
import DataTable, { Filter, NoRow } from 'pages/platform/components/DataTable';
import PlanCards from 'pages/platform/components/PlanCards';
import SalesCharts from 'pages/platform/components/SalesCharts';
import AddBusiness from 'pages/platform/components/AddBusiness';
import { planFee } from 'pages/platform/planFee';
import { listLeads } from 'services/platformLeadsApi';
import PhoneNav from 'pages/platform/components/PhoneNav';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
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
import { Stats, stat, Section, Two } from 'pages/platform/components/kit';
import { Avatar } from 'components/base/avatar/avatar';
import { RevenueChartCard } from 'components/application/dashboard/revenue-chart-card';
import { OrdersChartCard } from 'components/application/dashboard/orders-chart-card';
import BrandMark from 'components/ui/BrandMark';
import { Bill, BILL_CSS, printBill } from 'components/ui/Bill/Bill';
import { NotificationCenter } from 'components/application/notification-center/notification-center';
import { Meter } from 'components/base/meter/meter';

// ---------- money rules ----------
const BASE = '/platform/billing';
const TODAY = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' })); // Nepal date
const VAT = 1.13;
const SETTINGS = { vat: false, dueDays: 15 }; // filled from the database on every load
const dueDate = () => new Date(TODAY.getTime() + SETTINGS.dueDays * 864e5).toISOString().slice(0, 10);
const PRICES = {}; // filled from the database on every load
const TYPES = ['Services', 'Products', 'Memberships', 'Vouchers'];
const n = (v) => `NPR ${Math.round(v).toLocaleString('en-IN')}`;
const feeOf = (b) => (b.plan === 'Enterprise' ? b.custom * (b.yearly ? 10 : 1) : planFee(b.plan, b.staff, b.branches, b.yearly, b.prices || PRICES));
const PLAN_NAME = { Solo: 'Starter', Team: 'Growth', Business: 'Scale', Enterprise: 'Custom' };
const planName = (p) => PLAN_NAME[p] || p || 'No plan';
const planText = (t) => t.replace(/\b(Solo|Team|Business|Enterprise)\b/, planName);
const planLabel = (b) => (b.plan ? `${planName(b.plan)}, ${b.yearly ? 'yearly' : 'monthly'}` : 'No plan');
const CUR = toISO(TODAY).slice(0, 7); // the month still running
const MONTH_KEYS = Array.from({ length: 12 }, (_, i) => toISO(new Date(TODAY.getFullYear(), TODAY.getMonth() - 11 + i, 1)).slice(0, 7));
const MONTHS = Object.fromEntries(MONTH_KEYS.map((m) => [m, new Date(`${m}-01`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })]));
const LAST = MONTH_KEYS[10]; // last finished month: the one to bill
const NEXT = toISO(new Date(TODAY.getFullYear(), TODAY.getMonth() + 1, 1)).slice(0, 7);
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
const billed = (b, m) => b.ledger.find((l) => l.kind === 'charge' && l.month === m);
const billState = (b, m) => (billed(b, m) || b.collected?.includes(m) ? 'Billed' : commission(b, m) <= 0 ? 'Nothing to bill' : m >= CUR ? 'Month running' : 'Ready to bill');
const billAmount = (b, m) => Math.round(commission(b, m) * (b.commissionVat ? VAT : 1));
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

const charge = (what, amount) => ({ kind: 'charge', what, amount: Math.round(amount * 100) / 100 });
const pay = (amount, method) => ({ kind: 'payment', amount, what: method });

// ---------- small pieces ----------
const COLOR = { Active: 'lime', Suspended: 'orange', Closed: 'neutral', Paid: 'lime', Overdue: 'rose', Due: 'yellow', Billed: 'lime', 'No bills': 'neutral', 'Ready to bill': 'yellow', 'Month running': 'blue', 'Nothing to bill': 'neutral', Trial: 'blue', Pending: 'yellow', 'Past due': 'rose', Paused: 'orange', Cancelled: 'neutral', Expired: 'neutral', Scheduled: 'purple', Sent: 'blue', Draft: 'neutral' };
const Status = ({ s }) => <Chip color={COLOR[s]}>{s}</Chip>;
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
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
const initials = (name) => name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const Money = ({ v }) => <Chip variant="subtle" color="gray">{n(v)}</Chip>;
const Who = ({ b, sub: line }) => <span className="flex min-w-0 items-center gap-2"><Avatar size="sm" color="neutral" initials={initials(b.name)} /><Two a={b.name} b={line ?? b.type} /></span>;
const bizCol = (get = (r) => r.b, line) => ({ label: 'Business', w: 'w-[240px]', sort: (r) => get(r).name, cell: (r) => <Who b={get(r)} sub={line?.(r)} /> });
const nameCol = (label, get, sort = get) => ({ label, w: 'w-[220px]', sort, cell: (r) => <span className="text-body-medium text-text-primary">{get(r)}</span> });
const TYPE_OPTIONS = ['All types', 'Spa', 'Salon', 'Beauty', 'Cleaning'];
const TabRow = ({ label, tabs, value, onChange }) => <div className="shrink-0 overflow-x-auto overflow-y-hidden"><Tabs selectedKey={value} onSelectionChange={(k) => onChange(String(k))}><TabList aria-label={label}>{tabs.map(([id, text = id]) => <Tab key={id} id={id}>{text}</Tab>)}</TabList></Tabs></div>;

// A side panel, or a pop-up (`modal`) for things to read and confirm.
const Panel = ({ title, note: line, modal, onClose, footer, children }) => {
  const Shell = modal ? Modal : Drawer;
  return (
    <Shell isOpen onOpenChange={(o) => !o && onClose()} aria-label={title}>
      <DrawerHeader title={title} description={line} />
      <DrawerBody className="space-y-3">{children}</DrawerBody>
      {footer && <DrawerFooter>{footer}</DrawerFooter>}
    </Shell>
  );
};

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
      <Button disabled={bad} onClick={() => onSave([...(d ? [{ kind: 'discount', amount: d, what: 'Discount given' }] : []), ...(p ? [pay(p, method)] : [])])}>Save</Button>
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
      <Button disabled={!what || total <= 0} onClick={() => onSave([charge(what, total)])}>Add charge</Button>
    </>}>
      <p className="text-body-medium text-text-primary">{b.name}</p>
      <Input label="What is it for" placeholder="Data import, extra WhatsApp messages, new add-on" value={what} onChange={setWhat} />
      <Input label="Amount before VAT" inputMode="numeric" value={amount} onChange={setAmount} />
      <Box><Line k="Owed now" v={n(owed)} /><Line k="This charge with 13% VAT" v={`+ ${n(total)}`} /><Divider /><Line strong k="Owed after" v={n(owed + total)} /></Box>
    </Panel>
  );
}

const planOptions = (b, yearly) => ['No plan', 'Solo', 'Team', 'Business', 'Enterprise'].map((key) => {
  const tooBig = key === 'Solo' && (b.staff > 5 || b.branches > 1);
  const note = key === 'No plan' ? 'No monthly fee' : key === 'Enterprise' ? 'Set your own price' : tooBig ? 'Only up to 5 people, 1 branch' : `${n(planFee(key, b.staff, b.branches, yearly, PRICES))} a ${yearly ? 'year' : 'month'} + VAT`;
  return { key, title: key === 'No plan' ? 'Commission only' : planName(key), note, disabled: tooBig };
});

function ChangePlan({ b, onClose, onSave }) {
  const [plan, setPlan] = useState(b.plan || 'No plan');
  const [custom, setCustom] = useState(b.plan === 'Enterprise' ? b.custom || 0 : 0);
  const [yearly, setYearly] = useState(b.yearly);
  const [when, setWhen] = useState('Now');
  const deal = plan === 'Enterprise';
  const before = feeOf(b); const after = deal ? (custom || 0) * (yearly ? 10 : 1) : planFee(plan, b.staff, b.branches, yearly, PRICES);
  const same = plan === (b.plan || 'No plan') && yearly === b.yearly && (!deal || custom === b.custom);
  // Only an upgrade on the same cycle can start today; a custom deal and everything else wait for the next billing date.
  const now = !deal && when === 'Now' && yearly === b.yearly && after > before;
  // Days left of the running month (monthly) or year (yearly, from the renewal date).
  const monthDays = new Date(TODAY.getFullYear(), TODAY.getMonth() + 1, 0).getDate();
  const renews = SUBS[b.id]?.renews;
  const share = b.yearly ? (renews ? Math.min(1, Math.max(0, (new Date(renews) - TODAY) / 864e5 / 365)) : 1) : (monthDays - TODAY.getDate() + 1) / monthDays;
  const extra = now ? (after - before) * share * VAT : 0;
  const save = () => {
    if (deal) onSave({ plan, price: custom, yearly, next: null }, []);
    else if (now) onSave({ plan, yearly, next: null, price: PRICES[plan] ?? null }, [charge(`Upgrade to ${planName(plan)}, days left`, extra)]);
    else onSave({ next: `${plan}, ${yearly ? 'yearly' : 'monthly'}` }, []);
  };
  const action = b.plan ? 'Change plan' : 'Add plan';
  return (
    <Panel title={action} note={`${b.name}, now ${planLabel(b)}`} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button disabled={same || (deal && !(custom > 0))} onClick={save}>{action}</Button>
    </>}>
      <PlanCards options={planOptions(b, yearly)} value={plan} onChange={setPlan} customKey="Enterprise" custom={custom} onCustom={setCustom} />
      <Switch isSelected={yearly} onChange={setYearly}>Yearly (pay 10 months, get 12)</Switch>
      {!deal && <Pick label="Starts" className="w-full" options={['Now', 'Next billing date']} value={when} onChange={setWhen} />}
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

const Row = ({ children }) => <div className="grid gap-3 sm:grid-cols-2">{children}</div>;

function CustomDeal({ list, onClose, onSave }) {
  const [name, setName] = useState(list[0].name);
  const [price, setPrice] = useState('');
  const [yearly, setYearly] = useState(false);
  const fee = (Number(price) || 0) * (yearly ? 10 : 1);
  return (
    <Panel title="Set up custom deal" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button disabled={!(fee > 0)} onClick={() => onSave(list.find((b) => b.name === name).id, { plan: 'Enterprise', price: Number(price), yearly, next: null })}>Save deal</Button>
    </>}>
      <Pick label="Business" className="w-full" options={list.map((b) => b.name)} value={name} onChange={setName} />
      <Input label="NPR a month, before VAT" inputMode="numeric" value={price} onChange={setPrice} />
      <Switch isSelected={yearly} onChange={setYearly}>Yearly (pay 10 months, get 12)</Switch>
      <Box><Line strong k={`Price a ${yearly ? 'year' : 'month'} with VAT`} v={n(fee * VAT)} /><p className="text-caption-1-medium text-text-tertiary">Billed from the next billing date. Nothing is added today.</p></Box>
    </Panel>
  );
}

// ---------- commission and fees on one business ----------
function AddRule({ b, rule, onClose, onSave }) {
  const [of, setOf] = useState(rule ? rule.of || 'Fixed monthly fee' : 'Services');
  const [name, setName] = useState(rule?.name || '');
  const [value, setValue] = useState(rule ? String(rule.value) : '');
  const [from, setFrom] = useState(CUR); // never a past month, so billed months can't change
  const fixed = of === 'Fixed monthly fee';
  const next = { name: name.trim() || of, of: fixed ? null : of, value: Number(value) || 0, kind: fixed ? 'NPR' : '%', from };
  const clash = rulesAt(b, from).some((r) => r.name === next.name);
  // The rate being replaced ends where the new one starts, so the table never shows two live ones.
  const rules = [...b.rules.filter((r) => r.name !== next.name || r.from !== from).map((r) => (r.name === next.name && r.from < from && !(r.to && r.to <= from) ? { ...r, to: from } : r)), next];
  const bad = next.value <= 0 || (!fixed && next.value > 100) || (fixed && !name.trim());
  return (
    <Panel title={rule ? 'Change rate' : 'Add commission or fee'} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button disabled={bad} onClick={() => onSave(next, rules)}>{rule ? 'Save rate' : clash ? 'Replace' : 'Add'}</Button>
    </>}>
      <p className="text-body-medium text-text-primary">{b.name}</p>
      <Pick label="Applies to" className="w-full" options={[...TYPES, 'All sales', 'Fixed monthly fee']} value={of} onChange={setOf} />
      <Input label={fixed ? 'Fee name' : 'Name (optional)'} placeholder={fixed ? 'Marketplace listing' : of} value={name} onChange={setName} />
      <Input label={fixed ? 'NPR a month' : 'Rate %'} inputMode="decimal" value={value} onChange={setValue} />
      <Select label="Starts from" className="w-full" selectedKey={from} onSelectionChange={setFrom}>
        {[CUR, NEXT].map((m) => <SelectItem key={m} id={m} textValue={monthName(m)}>{monthName(m)}</SelectItem>)}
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
const inRange = (from, to, of) => MONTH_KEYS.filter((m) => m >= from.slice(0, 7) && m <= to.slice(0, 7)).reduce((s, m) => s + of(m), 0);
const chartData = (list, of) => MONTH_KEYS.map((m) => ({ label: monthName(m).split(' ')[0], current: list.reduce((t, b) => t + of(b, m), 0), previous: 0 }));
const Charts = ({ list }) => (
  <div className="flex flex-col gap-3 xl:flex-row">
    <RevenueChartCard className="flex-none xl:flex-1" title="Our commission" data={chartData(list, commission)} />
    <OrdersChartCard className="flex-none xl:flex-1" title="Sales by all businesses (NPR)" data={chartData(list, totalSales)} />
  </div>
);

// ---------- settings ----------
const SETTING_PAGES = [['general', 'General', RiSettings3Line], ['account', 'Account', RiShieldUserLine], ['businesses', 'Businesses', RiStore2Line]];
function Settings({ page, setPage, onClose, list, open, onSave, signOut, me }) {
  const saved = { ...SETTINGS, name: me.name, email: me.email };
  const [f, setF] = useState(saved);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const changed = Object.keys(f).some((k) => String(f[k]) !== String(saved[k]));
  const ok = changed && Number(f.dueDays) > 0;
  const current = SETTING_PAGES.find(([k]) => k === page) || SETTING_PAGES[0];
  return (
    <Modal isOpen size="lg" aria-label="Settings" onOpenChange={(o) => !o && onClose()} className="max-h-[85dvh] gap-0! py-0! sm:min-h-[320px] sm:flex-row">
      <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-separator-border p-3 sm:w-52 sm:flex-col sm:border-e sm:border-b-0">
        <p className="hidden px-2 py-1 text-body-medium text-text-tertiary sm:block">Settings</p>
        {SETTING_PAGES.map(([k, label, Icon]) => (
          <button key={k} type="button" onClick={() => setPage(k)} aria-current={k === current[0] ? 'page' : undefined}
            className={`flex shrink-0 cursor-pointer items-center gap-2 rounded-2lg px-2 py-2 text-body-medium ${k === current[0] ? 'bg-accent-600/15 text-accent-600' : 'text-text-secondary hover:text-text-primary'}`}>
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
              <SettingRow title="Email" hint="You sign in with this."><span className="text-body-medium text-text-secondary">{f.email}</span></SettingRow>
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
          <Button size="small" disabled={!ok} onClick={() => { onSave({ ...f, dueDays: Math.round(Number(f.dueDays)) }); }}>Save changes</Button>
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
    <Panel modal title="Bill commission" onClose={onClose} footer={<>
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
  const [type, setType] = useState('All types');
  const [state, setState] = useState('All statuses');
  const period = usePeriod('lastmonth');
  const { from, to } = period;
  // Bills are made per month, so billing shows only when the dates are exactly one month.
  const month = Object.keys(MONTHS).find((m) => from === `${m}-01` && to.slice(0, 7) === m);
  const ready = month ? list.filter((b) => billState(b, month) === 'Ready to bill') : [];
  const billNow = (ids) => { setMonth(month); bill(ids); };
  const sales = (b, t) => inRange(from, to, (m) => (t ? salesOf(b, m)[t] || 0 : totalSales(b, m)));
  const earned = (b) => inRange(from, to, (m) => commission(b, m));
  const collected = (b) => b.ledger.filter((l) => l.kind === 'payment' && period.includes(l.date)).reduce((s, l) => s + l.amount, 0);
  const sum = (f) => list.reduce((s, b) => s + f(b), 0);
  const rows = list.filter((b) => (type === 'All types' || b.type === type) && (state === 'All statuses' || (month && billState(b, month) === state)));
  const span = `${inRange(from, to, () => 1)} mo`;
  return (
    <>
      <PeriodPicker period={period}>
        {month && <Button disabled={!ready.length} onClick={() => billNow(ready.map((b) => b.id))}>{ready.length ? `Bill all ready (${ready.length})` : month === CUR ? 'Billing opens next month' : 'All billed'}</Button>}
      </PeriodPicker>
      <Stats stats={[stat(RiShoppingBag3Line, 'Total sales', n(sum(sales)), span), stat(RiPercentLine, 'Our commission', n(sum(earned)), span, 'lime'),
        stat(RiBankCardLine, 'Collected', n(sum(collected)), span, 'lime'), stat(RiReceiptLine, 'Still owed', n(sum((b) => statement(b).owed)), 'Today', 'rose')]} />
      <SalesCharts list={list} types={TYPES} by={sales} months={MONTH_KEYS.filter((m) => m >= from.slice(0, 7) && m <= to.slice(0, 7))} keys={MONTH_KEYS} heat={totalSales} monthName={monthName}
        money={[{ label: 'Commission', value: sum(earned) }, { label: 'Collected', value: sum(collected) }, { label: 'Still owed', value: sum((b) => statement(b).owed) }, { label: 'Overdue', value: sum((b) => statement(b).overdue) }]} />
      <DataTable noun="business" plural="businesses" rows={rows} search={(b) => b.name} onOpen={(b) => open(b.id, 'Sales and commission')}
        filters={<><Filter label="Type" options={TYPE_OPTIONS} value={type} onChange={setType} />{month && <Filter label="Status" options={['All statuses', 'Ready to bill', 'Billed', 'Month running', 'Nothing to bill']} value={state} onChange={setState} />}</>}
        cols={[bizCol((b) => b, (b) => `${b.type} · ${rulesAt(b, month || to.slice(0, 7)).length || 'no'} rates`),
          ...TYPES.map((t) => ({ label: t, sort: (b) => sales(b, t), cell: (b) => Math.round(sales(b, t)).toLocaleString('en-IN') })),
          { label: 'Total (NPR)', sort: sales, cell: (b) => Math.round(sales(b)).toLocaleString('en-IN') }, { label: 'Commission', sort: earned, cell: (b) => <Money v={earned(b)} /> },
          ...(month ? [{ label: 'Status', cell: (b) => (billState(b, month) === 'Ready to bill' ? <NoRow><Button size="small" variant="secondary" onClick={() => billNow([b.id])}>Bill now</Button></NoRow> : <Status s={billState(b, month)} />) }] : [])]} />
    </>
  );
}

// ---------- one business ----------
const TABS = ['Overview', 'Sales and commission', 'Plan and rates', 'Charges and payments', 'Settings'];
function Business({ b, tab, setTab, act, update, month, setMonth, bill, onHistory }) {
  const s = statement(b); const c = commission(b); const overdueRow = s.rows.find((r) => r.late);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-separator-border p-4">
        <Avatar size="lg" color="neutral" initials={initials(b.name)} />
        <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h1 className="text-title-2-medium text-text-primary">{b.name}</h1><Status s={b.status} /></div>
          <p className="text-body-regular break-words text-text-secondary">{[b.type, b.owner].filter(Boolean).join(' · ')}</p></div>
        <div className="flex flex-wrap gap-2 sm:ml-auto"><Button size="small" onClick={() => act('pay', b.id)}>Record payment</Button><Button size="small" variant="secondary" onClick={() => act('plan', b.id)}>{b.plan ? 'Change plan' : 'Add plan'}</Button></div>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-2xl bg-background-secondary-default p-4 lg:grid-cols-5">
        {[['Plan', b.plan ? `${planName(b.plan)} · ${n(feeOf(b))} a ${b.yearly ? 'year' : 'month'}` : 'No plan'], ['Renews', day(SUBS[b.id]?.renews)], ['Commission', rulesAt(b).map(ruleText).join(', ') || 'None'], ['Branches', b.branches], ['Staff', b.staff]]
          .map(([k, v]) => <div key={k}><p className="text-caption-1-medium text-text-tertiary">{k}</p><p className="text-body-medium text-text-primary">{v}</p></div>)}
      </div>
      <TabRow label="Business sections" tabs={TABS.map((t) => [t])} value={tab} onChange={setTab} />
      {tab === 'Overview' && <>
        <Stats stats={[stat(RiShoppingBag3Line, 'Their sales', n(totalSales(b)), 'Month'), stat(RiPercentLine, 'Commission so far', n(c), 'Month'), stat(RiMoneyDollarCircleLine, 'Still owed to us', n(s.owed), s.state, s.state === 'Paid' ? 'lime' : 'neutral'), stat(RiAlarmWarningLine, 'Overdue', n(s.overdue), overdueRow ? `${overdueRow.late}d` : 'None', s.overdue ? 'rose' : 'lime')]} />
        <RevenueChartCard title="Their sales" data={chartData([b], totalSales)} />
      </>}
      {tab === 'Plan and rates' && <>
        <Section title="Plan" note="Applies to the whole business." action={<Button variant="secondary" size="small" onClick={() => act('plan', b.id)}>Change plan</Button>}>
          <div className="flex flex-wrap items-center gap-2"><span className="text-title-2-medium text-text-primary">{planLabel(b)}</span>{b.next && <Chip color="yellow">Changes to {planText(b.next)} next billing date</Chip>}</div>
          <Line k="Price before VAT" v={b.plan ? `${n(feeOf(b))} a ${b.yearly ? 'year' : 'month'}` : '—'} />
        </Section>
        <Switch isSelected={!!b.commissionVat} onChange={(on) => update(b.id, { commissionVat: on })}>Add 13% VAT to commission bills (not yet billed months)</Switch>
        <DataTable title="Commission and fees" noun="rate" min="min-w-[700px]" rows={[...b.rules].sort((x, y) => Number(!!x.to) - Number(!!y.to))}
          button={<Button size="small" leadingIcon={RiAddLine} onClick={() => act('rule', b.id)}>Add rate</Button>}
          actions={(r) => (r.to ? [] : [{ icon: RiEditLine, label: 'Change rate', onClick: () => act('rule', b.id, r) }, { icon: RiStopCircleLine, label: 'End rate', onClick: () => act('end', b.id, r) }])}
          cols={[nameCol('Name', (r) => r.name), { label: 'Applies to', cell: (r) => r.of || 'Fixed monthly fee' }, { label: 'Rate', cell: (r) => <Chip variant="subtle" color="gray">{ruleText(r)}</Chip> },
            { label: 'From', cell: (r) => monthName(r.from) }, { label: 'Until', cell: (r) => (r.to ? monthName(r.to) : '—') }]} />
      </>}
      {tab === 'Charges and payments' && <>
        <Stats stats={[stat(RiShoppingBag3Line, 'All charges', n(s.charged), `${s.rows.length} bills`), stat(RiMoneyDollarCircleLine, 'Paid', n(s.paid), `${b.ledger.filter((l) => l.kind === 'payment').length} paid`), stat(RiPercentLine, 'Still owed', n(s.owed), s.state, s.state === 'Paid' ? 'lime' : 'neutral'), stat(RiAlarmWarningLine, 'Overdue', n(s.overdue), overdueRow ? `${overdueRow.late}d` : 'None', s.overdue ? 'rose' : 'lime')]} />
        <DataTable title="Charges" noun="charge" pageSize={5} rows={s.rows.map((r, i) => ({ ...r, id: String(i) }))}
          button={<Button size="small" variant="secondary" leadingIcon={RiAddLine} onClick={() => act('charge', b.id)}>Add a charge</Button>}
          cols={[{ label: 'What for', w: 'w-[240px]', cell: (r) => <Two a={r.what} b={`Billed ${day(r.date)}`} /> }, { label: 'Due', sort: (r) => r.due, cell: (r) => day(r.due) },
            { label: 'Charged', sort: (r) => r.amount, cell: (r) => <Money v={r.amount} /> }, { label: 'Discount', cell: (r) => (r.discount ? n(r.discount) : '—') }, { label: 'Paid', cell: (r) => n(r.paid) },
            { label: 'Still owed', sort: (r) => r.left, cell: (r) => n(r.left) }, { label: 'Status', cell: (r) => <Status s={r.state} /> }]} />
        <DataTable title="Payments and discounts" noun="entry" plural="entries" pageSize={5} min="min-w-[600px]" rows={b.ledger.filter((l) => l.kind !== 'charge').map((l, i) => ({ ...l, id: String(i) }))}
          cols={[nameCol('Date', (l) => day(l.date), (l) => l.date), { label: 'How', cell: (l) => l.what }, { label: 'Amount', sort: (l) => l.amount, cell: (l) => <Money v={l.amount} /> }]} />
      </>}
      {tab === 'Sales and commission' && <DataTable title="Commission by type" noun="line" min="min-w-[700px]"
        rows={[...TYPES.map((t) => { const r = rulesAt(b, month).find((x) => x.of === t); return { id: t, name: t, sales: salesOf(b, month)[t] || 0, rate: r ? ruleText(r) : '—', fee: r ? ruleAmount(b, r, month) : 0 }; }),
          ...rulesAt(b, month).filter((r) => !TYPES.includes(r.of)).map((r) => ({ id: r.name, name: r.name, sales: r.of ? totalSales(b, month) : 0, rate: ruleText(r), fee: ruleAmount(b, r, month) }))]}
        filters={<><MonthPick value={month} onChange={setMonth} /><Status s={billState(b, month)} /></>}
        button={billState(b, month) === 'Ready to bill' ? <Button size="small" onClick={() => bill([b.id])}>Bill commission</Button> : null}
        cols={[nameCol('Name', (r) => r.name), { label: 'Sales', sort: (r) => r.sales, cell: (r) => n(r.sales) }, { label: 'Rate', cell: (r) => r.rate }, { label: 'Commission', sort: (r) => r.fee, cell: (r) => <Money v={r.fee} /> }]} />}
      {tab === 'Settings' && <Section title="Suspend or close" note="Not available here yet. It must block staff sign-in and online booking, which is not built.">
        <p className="text-body-regular text-text-secondary">{n(s.owed)} is still owed.</p>
        <Button variant="secondary" onClick={onHistory}>Old collection history</Button>
      </Section>}
    </>
  );
}

const receipt = (r) => ({
  title: 'Receipt', number: `R-${r.date.replace(/-/g, '')}-${r.id}`, dateLabel: day(r.date), itemLabel: 'For', org: { name: 'Zunkiree Labs' }, branch: {}, customer: { name: r.b.name },
  status: { kind: 'paid' }, lines: [{ service: `Payment received, ${r.what}`, price: r.amount }], subtotal: r.amount, tax: null, total: r.amount,
  paid: [{ label: r.what, amount: r.amount }], refunded: 0, stillToPay: 0, footer: 'Thank you.',
});

function Payments({ list }) {
  const [how, setHow] = useState('All methods');
  const all = list.flatMap((b) => b.ledger.filter((l) => l.kind !== 'charge').map((l) => ({ ...l, b }))).sort((x, y) => new Date(y.date) - new Date(x.date)).map((l, i) => ({ ...l, id: String(i) }));
  const period = usePeriod('annually');
  const inPeriod = all.filter((r) => period.includes(r.date));
  const total = (l, kind) => l.filter((r) => r.kind === kind).reduce((s, r) => s + r.amount, 0);
  return (
    <>
      <PeriodPicker period={period} />
      <Stats stats={[stat(RiBankCardLine, 'Received', n(total(inPeriod, 'payment')), 'Period', 'lime'), stat(RiMoneyDollarCircleLine, 'Received all time', n(total(all, 'payment')), 'Total'),
        stat(RiPercentLine, 'Discounts given', n(total(inPeriod, 'discount')), 'Period'), stat(RiReceiptLine, 'Payments', String(inPeriod.filter((r) => r.kind === 'payment').length), 'Period')]} />
      <DataTable noun="payment" rows={inPeriod.filter((r) => how === 'All methods' || r.what === how)} search={(r) => r.b.name}
        filters={<Filter label="Method" options={['All methods', 'Bank transfer', 'eSewa', 'Khalti', 'Cash', 'Cheque']} value={how} onChange={setHow} />}
        cols={[bizCol(), { label: 'Date', sort: (r) => r.date, cell: (r) => day(r.date) }, { label: 'Type', cell: (r) => <Chip color={r.kind === 'payment' ? 'lime' : 'yellow'}>{r.kind === 'payment' ? 'Payment' : 'Discount'}</Chip> },
          { label: 'Method', cell: (r) => (r.kind === 'payment' ? r.what : '—') }, { label: 'Amount', sort: (r) => r.amount, cell: (r) => <Money v={r.amount} /> }]}
        actions={(r) => (r.kind === 'payment' ? [{ icon: RiDownloadLine, label: 'Download receipt', onClick: () => printBill(receipt(r), 'a4') }] : [])} />
    </>
  );
}

function Charges({ rows: invoices, open, act, show }) {
  const [state, setState] = useState('All');
  const [type, setType] = useState('All types');
  const period = usePeriod('annually');
  const all = invoices.filter((r) => period.includes(r.date));
  const sum = (l, f) => l.reduce((s, r) => s + f(r), 0);
  const late = all.filter((r) => r.late);
  return (
    <>
      <PeriodPicker period={period} />
      <Stats stats={[stat(RiReceiptLine, 'Charged', n(sum(all, (r) => r.amount)), 'Period'), stat(RiBankCardLine, 'Paid', n(sum(all, (r) => r.paid)), 'Period', 'lime'),
        stat(RiMoneyDollarCircleLine, 'Still owed', n(sum(all, (r) => r.left)), 'Period'), stat(RiAlarmWarningLine, 'Overdue', n(sum(late, (r) => r.left)), String(late.length), 'rose')]} />
      <TabRow label="Charge status" tabs={['All', 'Overdue', 'Due', 'Paid'].map((t) => [t, `${t} (${all.filter((r) => t === 'All' || r.state === t).length})`])} value={state} onChange={setState} />
      <DataTable key={state} noun="charge" rows={all.filter((r) => (state === 'All' || r.state === state) && (type === 'All types' || r.b.type === type))} search={(r) => `${r.b.name} ${r.what}`}
        filters={<Filter label="Type" options={TYPE_OPTIONS} value={type} onChange={setType} />} onOpen={(r) => open(r.b.id, 'Charges and payments')}
        actions={(r) => [r.left > 0.5 ? { icon: RiBankCardLine, label: 'Record payment', onClick: () => act('pay', r.b.id) } : { icon: RiEyeLine, label: 'Open invoice', onClick: () => show(r.no) },
          { icon: RiStore2Line, label: 'Open business', onClick: () => open(r.b.id) }, ...invoiceActions(r)]}
        cols={[bizCol(), { label: 'What for', w: 'w-[240px]', cell: (r) => <Two a={r.what} b={`Billed ${day(r.date)}`} /> }, { label: 'Due', sort: (r) => r.due, cell: (r) => <Two a={day(r.due)} b={r.late ? `${r.late} days late` : ''} /> },
          { label: 'Charged', sort: (r) => r.amount, cell: (r) => <Money v={r.amount} /> }, { label: 'Still owed', sort: (r) => r.left, cell: (r) => n(r.left) }, { label: 'Status', cell: (r) => <Status s={r.state} /> }]} />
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
          if (!PRICES[name]) return null;
          return (
            <div key={name} className={`relative flex flex-col gap-3 rounded-2xl border p-5 ${popular ? 'border-2 border-accent-600' : 'border-separator-border'}`}>
              {popular && <Chip color="lime" className="absolute -top-3 left-5">Most popular</Chip>}
              <div><div className="text-headline-medium text-text-primary">{planName(name)}</div><div className="text-caption-1-medium text-text-tertiary">{p.who}</div></div>
              <div className="text-title-1-medium text-text-primary">{n(PRICES[name] * (yearly ? 10 : 1))} <span className="text-caption-1-medium text-text-tertiary">{name === 'Solo' ? 'per person ' : ''}/{yearly ? 'year' : 'month'}</span></div>
              <Divider />
              <Line k="Staff" v={p.staff} /><Line k="Branches" v={p.branches} /><Line k="WhatsApp a month" v={p.wa} />
              <Button className="w-full justify-center" variant={popular ? 'primary' : 'secondary'} onClick={() => { setEdit(name); setPrice(String(PRICES[name])); }}>Edit {planName(name)}</Button>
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
      <Section title="Custom" note="5 or more branches, or a special deal. You set the price for that business." action={<Button variant="secondary" onClick={() => setDeal(true)}>Set up custom deal</Button>}>
        {custom.length ? custom.map((b) => <Line key={b.id} k={b.name} v={`${n(feeOf(b))} a ${b.yearly ? 'year' : 'month'} + VAT`} />)
          : <p className="text-body-regular text-text-secondary">No business on a custom deal yet.</p>}
      </Section>
      {deal && <CustomDeal list={list} onClose={() => setDeal(false)} onSave={(id, p) => { onDeal(id, p); setDeal(false); }} />}
      {edit && <Panel title={`Edit ${planName(edit)}`} onClose={() => setEdit(null)} footer={<>
        <Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button>
        <Button disabled={!(Number(price) > 0)} onClick={() => { onSave(edit, Number(price)); setEdit(null); }}>Save price</Button>
      </>}>
        <Input label={edit === 'Solo' ? 'NPR per person a month' : 'NPR per branch a month'} inputMode="numeric" value={price} onChange={setPrice} />
        <Box><Line k="Yearly price" v={n((Number(price) || 0) * 10)} /><Line k="Businesses keeping the old price" v={list.filter((b) => b.plan === edit).length} /></Box>
      </Panel>}
    </>
  );
}

// ---------- subscriptions, invoices, automation, notifications ----------
const SUBS = {}; // org id -> { type, state, start, renews }, from platform_extras
const LIMITS = { Solo: { staff: 5, branches: 1 }, Team: {}, Business: { branches: 4 } };
const sub = (b) => ({ ...SUBS[b.id], state: SUBS[b.id]?.state || (b.plan ? 'Active' : 'Pending') });
const daysLeft = (d) => (d ? Math.round((new Date(d) - TODAY) / 864e5) : NaN);
const STATES = ['All', 'Trial', 'Active', 'Pending', 'Past due', 'Paused', 'Cancelled', 'Expired', 'Scheduled'];

const Usage = ({ label, used, max }) => (max
  ? <Meter label={label} value={used} maxValue={max} valueLabel={`${used} of ${max}`} tone={used >= max ? 'error' : used >= max * 0.8 ? 'warning' : 'accent'} />
  : <Line k={label} v={`${used} · no limit`} />);

function SubscriptionPanel({ b, onClose, onSave }) {
  const x = sub(b); const lim = LIMITS[b.plan] || {};
  const [start, setStart] = useState(x.start || ''); const [renews, setRenews] = useState(x.renews || '');
  const [freeze, setFreeze] = useState('');
  const s = statement(b);
  const credit = Math.max(0, b.ledger.filter((l) => l.kind !== 'charge').reduce((t, l) => t + l.amount, 0) - b.ledger.filter((l) => l.kind === 'charge').reduce((t, l) => t + l.amount, 0));
  const actions = x.state === 'Paused' ? [['Resume', 'Active']] : x.state === 'Cancelled' || x.state === 'Expired' ? [['Start again', 'Active']] : [['Pause', 'Paused'], ['Cancel subscription', 'Cancelled']];
  const later = () => toISO(new Date(new Date(x.renews).getTime() + Math.round(Number(freeze)) * 864e5));
  return (
    <Panel title={b.name} onClose={onClose} footer={actions.map(([label, to]) => <Button key={to} variant={to === 'Cancelled' ? 'danger' : 'secondary'} onClick={() => onSave({ state: to })}>{label}</Button>)}>
      <div className="flex items-center gap-2"><Status s={x.state} /><span className="text-body-medium text-text-primary">{planLabel(b)}</span></div>
      <p className="text-caption-1-medium text-text-tertiary">A record only: pausing or cancelling does not stop the business using the app.</p>
      <Box><Line k="Credit balance" v={n(credit)} /><Line strong k="Next invoice" v={b.plan ? n(feeOf(b) * VAT) : 'No plan fee'} /></Box>
      <Row><Input label="Started" type="date" value={start} onChange={setStart} /><Input label="Renews" type="date" value={renews} onChange={setRenews} /></Row>
      <Button variant="secondary" disabled={!start && !renews} onClick={() => onSave({ ...(start && { start }), ...(renews && { renews }) })}>Save dates</Button>
      <h3 className="text-headline-medium text-text-primary">Usage</h3>
      <Box><Usage label="Staff" used={b.staff} max={lim.staff} /><Usage label="Branches" used={b.branches} max={lim.branches} /></Box>
      <h3 className="text-headline-medium text-text-primary">Freeze days</h3>
      <div className="flex items-end gap-2"><Input label="Days (renewal moves later)" inputMode="numeric" className="flex-1" value={freeze} onChange={setFreeze} />
        <Button variant="secondary" disabled={!x.renews || !(Number(freeze) > 0)} onClick={() => onSave({ renews: later() })}>Freeze</Button></div>
      <h3 className="text-headline-medium text-text-primary">History</h3>
      <Box>{s.rows.length ? s.rows.map((r, i) => <Line key={i} k={r.what} v={day(r.date)} />) : <p className="text-body-regular text-text-secondary">Nothing billed yet.</p>}</Box>
    </Panel>
  );
}

function Subscriptions({ list, onOpen, act, setState: setSub }) {
  const [state, setState] = useState('All');
  const [plan, setPlan] = useState('All plans');
  const soon = list.filter((b) => { const d = daysLeft(sub(b).renews); return d >= 0 && d <= 30 && !['Paused', 'Cancelled', 'Expired'].includes(sub(b).state); });
  const count = (s2) => list.filter((b) => sub(b).state === s2).length;
  return (
    <>
      <Stats stats={[stat(RiRepeatLine, 'Active', String(count('Active')), 'Now', 'lime'), stat(RiSparklingLine, 'On trial', String(count('Trial')), 'Now'),
        stat(RiReceiptLine, 'Renewing soon', String(soon.length), '30d'), stat(RiAlarmWarningLine, 'Past due', String(count('Past due')), 'Now', 'rose')]} />
      <TabRow label="Subscription status" tabs={STATES.map((t) => [t])} value={state} onChange={setState} />
      <DataTable key={state} noun="subscription" rows={list.filter((b) => (state === 'All' || sub(b).state === state) && (plan === 'All plans' || planName(b.plan) === plan))} search={(b) => b.name}
        filters={<Filter label="Plan" options={['All plans', ...Object.values(PLAN_NAME), 'No plan']} value={plan} onChange={setPlan} />} onOpen={(b) => onOpen(b.id)}
        actions={(b) => [{ icon: RiEyeLine, label: 'Open', onClick: () => onOpen(b.id) }, { icon: RiEditLine, label: 'Change plan', onClick: () => act('plan', b.id) },
          sub(b).state === 'Paused' ? { icon: RiPlayLine, label: 'Resume', onClick: () => setSub(b.id, 'Active') } : { icon: RiPauseLine, label: 'Pause', onClick: () => setSub(b.id, 'Paused') }]}
        cols={[bizCol((b) => b), { label: 'Plan', cell: planLabel }, { label: 'Status', cell: (b) => <Status s={sub(b).state} /> },
          { label: 'Renews', sort: (b) => sub(b).renews || '', cell: (b) => { const d = daysLeft(sub(b).renews); return <Two a={day(sub(b).renews)} b={!sub(b).renews ? '' : d >= 0 ? `in ${d} days` : `${-d} days ago`} />; } },
          { label: 'Price', sort: feeOf, cell: (b) => <Money v={feeOf(b)} /> }]} />
    </>
  );
}

// One invoice per charge; numbered in date order.
const invoicesOf = (list) => list.flatMap((b) => statement(b).rows.map((r) => ({ ...r, b })))
  .sort((x, y) => new Date(x.date) - new Date(y.date))
  .map((r, i) => { const no = `INV-${r.date.slice(0, 4)}-${String(i + 1).padStart(4, '0')}`; return { ...r, no, id: no, status: r.state }; }).reverse();

const billOf = (r) => {
  const hasVat = !r.what.startsWith('Commission') || r.what.includes('VAT'); const before = hasVat ? r.amount / VAT : r.amount;
  const bill = {
    title: 'Statement', number: r.no, dateLabel: day(r.date), itemLabel: 'For', periodLabel: 'Due', dateRange: day(r.due),
    org: { name: 'Zunkiree Labs' }, branch: {}, customer: { name: r.b.name },
    status: r.left > 0.5 ? { kind: 'due', amount: r.left } : { kind: 'paid' },
    lines: [{ service: r.what, price: before }], subtotal: before, tax: hasVat ? { mode: 'addon', rate: 13, taxable: before, vat: r.amount - before } : null,
    total: r.amount, paid: [['received', r.paid], ['discount', r.discount]].filter(([, v]) => v > 0).map(([label, amount]) => ({ label, amount })),
    refunded: 0, stillToPay: r.left, footer: 'Thank you.',
  };
  return bill;
};
// shortcut: opens the admin's own mail app with the text filled in; send from the server when reminders are automated.
const remind = (r) => { window.location.href = `mailto:${r.b.owner || ''}?subject=${encodeURIComponent(`Payment reminder ${r.no}`)}&body=${encodeURIComponent(`Hello,\n\n${n(r.left)} for ${r.what} (${r.no}) was due on ${day(r.due)}. Please pay when you can.\n\nThank you,\nZennly`)}`; };
const invoiceActions = (r) => [{ icon: RiDownloadLine, label: 'Download', onClick: () => printBill(billOf(r), 'a4') }, ...(r.left > 0.5 ? [{ icon: RiMailSendLine, label: 'Send reminder', onClick: () => remind(r) }] : [])];
function InvoicePanel({ r, onClose }) {
  const bill = billOf(r);
  return (
    <Panel modal title={r.no} onClose={onClose} footer={<>
      <Button variant="secondary" leadingIcon={RiDownloadLine} onClick={() => printBill(bill, 'thermal')}>Print slip</Button>
      <Button onClick={() => printBill(bill, 'a4')}>A4 / PDF</Button>
    </>}>
      <style>{BILL_CSS}</style>
      <div className="flex justify-center rounded-2xl border border-separator-border bg-background-secondary-default p-3"><Bill bill={bill} layout="thermal" /></div>
    </Panel>
  );
}

function Invoices({ rows, onOpen, open }) {
  const [state, setState] = useState('All');
  const of = (s2) => rows.filter((r) => r.status === s2);
  const total = (l) => l.reduce((s, r) => s + r.amount, 0);
  return (
    <>
      <Stats stats={[stat(RiFileTextLine, 'Invoices', String(rows.length), 'Total'), stat(RiBankCardLine, 'Paid', n(total(of('Paid'))), String(of('Paid').length), 'lime'),
        stat(RiReceiptLine, 'Due', n(total(of('Due'))), String(of('Due').length)), stat(RiAlarmWarningLine, 'Overdue', n(total(of('Overdue'))), String(of('Overdue').length), 'rose')]} />
      <TabRow label="Invoice status" tabs={['All', 'Due', 'Overdue', 'Paid'].map((t) => [t])} value={state} onChange={setState} />
      <DataTable key={state} noun="invoice" rows={rows.filter((r) => state === 'All' || r.status === state)} search={(r) => `${r.no} ${r.b.name}`} onOpen={(r) => onOpen(r.no)}
        actions={(r) => [{ icon: RiEyeLine, label: 'Open invoice', onClick: () => onOpen(r.no) }, { icon: RiStore2Line, label: 'Open business', onClick: () => open(r.b.id) }, ...invoiceActions(r)]}
        cols={[{ label: 'Invoice', w: 'w-[220px]', sort: (r) => r.no, cell: (r) => <Two a={r.no} b={`Issued ${day(r.date)}`} /> }, { label: 'Business', sort: (r) => r.b.name, cell: (r) => r.b.name }, { label: 'What for', cell: (r) => r.what },
          { label: 'Due', sort: (r) => r.due, cell: (r) => day(r.due) }, { label: 'Amount', sort: (r) => r.amount, cell: (r) => <Money v={r.amount} /> }, { label: 'Status', cell: (r) => <Status s={r.status} /> }]} />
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
function Automation({ on, onSave }) {
  return (
    <Section title="How invoices are made" note="Your choices are saved. Nothing runs by itself yet: bill and remind by hand for now.">
      {STEPS_AUTO.map(([when, what, key, label]) => (
        <div key={key} className="flex flex-wrap items-center justify-between gap-3 border-b border-separator-border py-3 last:border-b-0">
          <div><div className="text-body-medium text-text-primary">{when}</div><div className="text-body-regular text-text-secondary">{what}</div></div>
          <Switch aria-label={label} isSelected={!!on[key]} onChange={(v) => onSave({ ...on, [key]: v })} />
        </div>
      ))}
    </Section>
  );
}

const note = (id, status, title, description) => ({ id, category: 'activity', group: 'Today', status, title, description, unread: true, actions: [{ id: 'open', label: 'Open' }] });
const notesOf = (list) => list.flatMap((b) => {
  const s = statement(b); const x = sub(b); const d = daysLeft(x.renews);
  return [
    ...(s.overdue > 0 ? [note(`invoices:${b.id}`, 'error', `${b.name} is past due`, `${n(s.overdue)} is late.`)] : []),
    ...(d >= 0 && d <= 7 && !['Paused', 'Cancelled', 'Expired'].includes(x.state) ? [note(`subscriptions:${b.id}`, 'information', `${b.name} renews in ${d} days`, day(x.renews))] : []),
  ];
});
function Bell({ go, notes }) {
  const [isOpen, setOpen] = useState(false);
  const unread = notes.length;
  return (
    <Dropdown isOpen={isOpen} onOpenChange={setOpen}>
      <DropdownTrigger aria-label={`Notifications, ${unread} unread`} className="ml-auto flex items-center gap-1 rounded-2lg p-2 hover:bg-background-secondary-hover">
        <RiNotification3Line className="size-5 text-foreground-icon-secondary" />{unread > 0 && <Chip color="rose">{unread}</Chip>}
      </DropdownTrigger>
      <DropdownPopover aria-label="Notifications" placement="bottom end" className="z-popover w-[min(400px,calc(100vw-24px))]! max-w-none! overflow-hidden p-0!">
        <NotificationCenter className="max-w-none rounded-none border-0 shadow-none" key={notes.map((x) => x.id).join()} notifications={notes} onAction={(id) => { setOpen(false); go(id.split(':')[0]); }} />
      </DropdownPopover>
    </Dropdown>
  );
}

// ---------- coupons, add-ons, reports ----------
function Extras({ coupons, addons, onAdd }) {
  const [form, setForm] = useState(null); // 'coupon' | 'addon'
  const [a, setA] = useState(''); const [b, setB] = useState('');
  const open = (k) => { setA(''); setB(''); setForm(k); };
  const coupon = form === 'coupon';
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        {[['Coupons', 'coupon', 'Code', 'Gives', coupons, 'New coupon', 'coupon'], ['Add-ons', 'add-on', 'Add-on', 'Price before VAT', addons, 'New add-on', 'addon']].map(([title, noun, x, y, rows, label, kind]) => (
          <DataTable key={kind} title={title} noun={noun} min="min-w-[440px]" rows={rows.map(([name, detail], i) => ({ id: String(i), name, detail }))}
            cols={[nameCol(x, (r) => r.name), { label: y, cell: (r) => r.detail }]} button={<Button size="small" leadingIcon={RiAddLine} onClick={() => open(kind)}>{label}</Button>} />
        ))}
      </div>
      <p className="text-caption-1-medium text-text-tertiary">A list for now: a coupon is not applied to bills by itself. Bill an add-on with Add a charge on the business.</p>
      {form && <Panel title={coupon ? 'New coupon' : 'New add-on'} onClose={() => setForm(null)} footer={<>
        <Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button>
        <Button disabled={!a.trim() || !b.trim()} onClick={() => { onAdd(form, coupon ? a.toUpperCase() : a, b); setForm(null); }}>Save</Button>
      </>}>
        <Input label={coupon ? 'Code' : 'Name'} value={a} onChange={setA} />
        <Input label={coupon ? 'What it gives' : 'Price before VAT'} placeholder={coupon ? '20% off the first 3 months' : 'NPR 750 a month'} value={b} onChange={setB} />
      </Panel>}
    </>
  );
}

function Reports({ list, open }) {
  const by = (...st) => list.filter((b) => st.includes(sub(b).state));
  const upcoming = list.filter((b) => daysLeft(sub(b).renews) >= 0 && !by('Cancelled', 'Expired', 'Paused').includes(b)).sort((x, y) => sub(x).renews.localeCompare(sub(y).renews));
  const rows = list.flatMap((b) => statement(b).rows);
  const sum = (k) => rows.reduce((t, r) => t + r[k], 0);
  const received = (b, m) => b.ledger.filter((l) => l.kind === 'payment' && l.date.slice(0, 7) === m).reduce((t, l) => t + l.amount, 0);
  return (
    <>
      <Stats stats={[stat(RiMoneyDollarCircleLine, 'Revenue received', n(sum('paid')), 'All time', 'lime'), stat(RiReceiptLine, 'Still owed', n(sum('left')), 'Today'),
        stat(RiRepeatLine, 'Renewals coming', String(upcoming.length), 'Next'), stat(RiAlarmWarningLine, 'Cancelled or expired', String(by('Cancelled', 'Expired').length), 'All time', 'rose')]} />
      <RevenueChartCard title="Money received" data={chartData(list, received)} />
      <DataTable title="Upcoming renewals" noun="renewal" rows={upcoming} search={(b) => b.name} onOpen={(b) => open(b.id)}
        cols={[bizCol((b) => b), { label: 'Plan', cell: planLabel }, { label: 'Renews', sort: (b) => sub(b).renews, cell: (b) => <Two a={day(sub(b).renews)} b={`in ${daysLeft(sub(b).renews)} days`} /> },
          { label: 'Amount with VAT', sort: feeOf, cell: (b) => (b.plan ? <Money v={feeOf(b) * VAT} /> : '—') }]} />
      <DataTable title="Cancellations" noun="cancellation" rows={by('Cancelled', 'Expired')} onOpen={(b) => open(b.id)}
        cols={[bizCol((b) => b), { label: 'Plan', cell: planLabel }, { label: 'Status', cell: (b) => <Status s={sub(b).state} /> }]} />
    </>
  );
}

const FindCustomers = lazy(() => import('pages/platform/FindCustomers'));
const NAV = [
  ['overview', 'Overview', RiDashboardLine], ['businesses', 'Businesses', RiStore2Line], ['leads', 'New leads', RiUserAddLine], ['find', 'Find customers', RiMapPin2Line], ['commission', 'Sales and commission', RiCalculatorLine], ['charges', 'Charges', RiReceiptLine], ['subscriptions', 'Subscriptions', RiRepeatLine], ['invoices', 'Invoices', RiFileTextLine], ['automation', 'Automatic billing', RiMailSendLine], ['reports', 'Reports', RiCalculatorLine],
].map(([key, label, icon]) => ({ key, label, icon, href: `${BASE}?screen=${key}` }));
const PHONE_MAIN = { overview: 'Overview', businesses: 'Businesses', leads: 'Leads', find: 'Find' };
const ASK = ['Who owes money?', 'Commission last month', 'Closed businesses'];
// shortcut: keyword answers from the loaded billing data, no AI; swap for a backend when platform questions need one.
const answer = (q, list) => {
  const t = q.toLowerCase();
  const lines = (rows, none) => rows.join('\n') || none;
  if (/owe|overdue|unpaid|due/.test(t)) return lines(list.map((b) => ({ b, s: statement(b) })).filter((x) => x.s.owed > 0.5).map(({ b, s }) => `• ${b.name}: ${n(s.owed)} (${s.state})`), 'Nobody owes anything.');
  if (/commission|sales/.test(t)) return `${MONTHS[LAST]}: ${n(list.reduce((s, b) => s + commission(b, LAST), 0))} commission on ${n(list.reduce((s, b) => s + totalSales(b, LAST), 0))} of sales.`;
  if (/suspend|closed/.test(t)) return lines(list.filter((b) => b.status === 'Closed').map((b) => `• ${b.name}`), 'No business is closed.');
  return 'I can answer about money owed, commission and closed businesses.';
};
const PlatformChat = ({ messages, send, docked }) => (
  <AssistantView docked={docked} messages={messages} onSend={send} name="there" questions={ASK} hint="Ask about businesses, commission, charges or payments."
    scopes={[['All businesses', 'Spa', 'Salon', 'Beauty', 'Cleaning'], ['This month', 'Last month', 'This year']]} />
);
const MENU_GROUPS = [
  ['Company', [['payments', 'Payments', RiBankCardLine], ['plans', 'Plans', RiPriceTag3Line], ['notices', 'Notices', RiMegaphoneLine]]],
  ['Personal', [['account', 'Account details', RiShieldUserLine], ['signout', 'Sign out', RiLogoutBoxRLine]]],
];
// The account card and its menu, laid out like BoardUI's team menu.
function AccountMenu({ collapsed, go, me, dark, setDark }) {
  const [isOpen, setOpen] = useState(false);
  const avatar = <Avatar size="sm" initials={me.name.trim().slice(0, 2).toUpperCase()} />;
  const who = <span className="min-w-0 flex-1 text-left"><span className="block truncate text-body-medium text-text-primary">{me.name}</span><span className="block truncate text-caption-1-medium text-text-tertiary">{me.email}</span></span>;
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
        <div className="flex items-center justify-between gap-2 px-2 py-1.5"><span className="text-body-medium text-text-primary">Appearance</span>
          <SegmentedControl aria-label="Appearance" selectedKeys={new Set([dark ? 'dark' : 'light'])} onSelectionChange={(k) => { const v = [...k][0]; if (v) setDark(v === 'dark'); }}>
            <SegmentedControlItem id="light" aria-label="Light"><RiSunLine className="size-4" /></SegmentedControlItem><SegmentedControlItem id="dark" aria-label="Dark"><RiMoonLine className="size-4" /></SegmentedControlItem>
          </SegmentedControl></div>
      </DropdownPopover>
    </Dropdown>
  );
}
export default function PlatformApp() {
  const [params, setParams] = useSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, signOut } = usePlatformAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [panel, setPanel] = useState(null);
  const [adding, setAdding] = useState(null); // null, or { lead? }
  const [leads, setLeads] = useState([]);
  const [collapsed, setCollapsed] = useState(false);
  const [type, setType] = useState('All types');
  const [plan, setPlan] = useState('All plans');
  const [money, setMoney] = useState('All payments');
  const [month, setMonth] = useState(LAST);
  const screen = params.get('screen') || { '/platform/businesses': 'businesses', '/platform/notices': 'notices' }[pathname] || 'overview';
  const go = (p) => navigate({ pathname: BASE, search: `?${new URLSearchParams(p)}` });
  const [chats, setChats] = useState([]);
  const [picked, setPicked] = useState(null);
  const [chatId, setChatId] = useState(null);
  const [dock, setDock] = useState(false);
  const overview = usePeriod('annually');
  const [dark, setDark] = useState(() => localStorage.getItem('platform-theme') === 'dark');
  // Only the platform pages have a dark look, so the class is taken off again on the way out.
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark); localStorage.setItem('platform-theme', dark ? 'dark' : 'light');
    return () => document.documentElement.classList.remove('dark');
  }, [dark]);
  const load = useCallback(async () => {
    // Extras (migration 530) are optional, so billing still works where only 529 is applied.
    const [d, x] = await Promise.all([billingData(), billingRpc('platform_extras').catch((e) => { setError(`Subscriptions and coupons did not load: ${e.message}`); return {}; })]);
    Object.assign(PRICES, d.prices);
    Object.assign(SETTINGS, d.settings);
    Object.assign(SUBS, x.orgs);
    setData({ coupons: x.coupons || [], addons: x.addons || [], automation: x.automation || {},
      list: d.orgs.map((o) => ({ ...o, type: x.orgs?.[o.id]?.type || 'Business', prices: { ...d.prices, ...(o.price && { [o.plan]: o.price }) }, custom: o.price })) });
  }, []);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  // Only for the badge and the bell, so a failure here never blocks the billing screens.
  useEffect(() => { Promise.resolve().then(listLeads).then((r) => setLeads(Array.isArray(r) ? r.filter((l) => l.stage === 'New') : [])).catch(() => {}); }, [screen]);
  // Every write reloads, so the screen only ever shows what the database holds.
  const run = async (...calls) => {
    if (busy) return;
    setBusy(true); setError(''); setPanel(null);
    try { for (const [fn, args] of calls) await billingRpc(fn, args); await load(); } catch (e) { setError(e.message); await load().catch(() => {}); }
    setBusy(false);
  };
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
  // Settings is a popup over whatever screen is open, so it only adds one URL parameter.
  const withSettings = (page) => { const p = new URLSearchParams(params); if (page) p.set('settings', page); else p.delete('settings'); return p; };
  const open = (id, t = 'Overview') => go({ screen: 'business', id, tab: t });
  const act = (kind, id, extra) => setPanel({ kind, id, extra });
  const bill = (ids) => setPanel({ kind: 'bill', ids });
  const update = (id, patch, lines = []) => run(
    ...(Object.keys(patch).length ? [['platform_set_billing', { p_org: id, p_patch: patch }]] : []),
    ...(lines.length ? [['platform_add_entries', { p_org: id, p_lines: lines }]] : []));
  const signOutNow = async () => { await signOut(); navigate('/platform/login', { replace: true }); };
  if (!data) return <p role={error ? 'alert' : undefined} className="p-6 text-body-medium text-text-secondary">{error ? `Could not load: ${error}` : 'Loading…'}</p>;
  const { list } = data;
  const me = { name: name || user?.user_metadata?.name || 'Platform admin', email: user?.email || '' };
  const current = list.find((b) => b.id === params.get('id')) || list[0];
  const target = list.find((b) => b.id === panel?.id);
  const isBusiness = screen === 'business' && !!current;
  const title = isBusiness ? current.name : screen === 'assistant' ? 'Assistant' : screen === 'inbox' ? 'Inbox' : [...NAV, ...MENU_GROUPS[0][1].map(([key, label]) => ({ key, label }))].find((i) => i.key === screen)?.label;
  const all = list.map((b) => ({ b, s: statement(b) }));
  const sum = (k) => all.reduce((t, x) => t + x.s[k], 0);
  const invoices = invoicesOf(list);
  const late = invoices.filter((r) => r.late).sort((a, b) => b.late - a.late);
  const sumLedger = (kind) => list.flatMap((b) => b.ledger).filter((l) => l.kind === kind && overview.includes(l.date)).reduce((t, l) => t + l.amount, 0);
  const cards = [stat(RiMoneyDollarCircleLine, 'Billed', n(sum('charged')), 'All time'), stat(RiBankCardLine, 'Received', n(sum('paid')), 'All time', 'lime'),
    stat(RiReceiptLine, 'Still owed', n(sum('owed')), 'Open'), stat(RiAlarmWarningLine, 'Overdue', n(sum('overdue')), `${new Set(late.map((r) => r.b.id)).size}`, 'rose')];
  const sidebar = {
    tabs: [
      { key: 'home', label: 'Home', icon: RiHome5Line, items: NAV.map((i) => (i.key === 'leads' && leads.length ? { ...i, badge: leads.length } : i)), onOpen: () => { if (screen === 'assistant') go({ screen: 'overview' }); } },
      { key: 'assistant', label: 'Assistant', icon: RiSparklingLine, onOpen: () => { setDock(false); go({ screen: 'assistant' }); },
        items: [{ key: 'assistant', label: 'New chat', icon: RiAddLine, onClick: () => { setChatId(null); go({ screen: 'assistant' }); } },
          { key: 'inbox', label: 'Inbox', icon: RiInbox2Line, onClick: () => { go({ screen: 'inbox' }); } }],
        sections: [{ key: 'try', title: 'Try asking', items: ASK.map((q) => ({ key: q, label: q, icon: RiChat3Line, onClick: () => { send(q, true); go({ screen: 'assistant' }); } })) },
          ...(chats.length ? [{ key: 'recent', title: 'Today', items: chats.map((c) => ({ key: `chat-${c.id}`, label: c.messages[0].content, icon: RiChat3Line, onClick: () => { setChatId(c.id); go({ screen: 'assistant' }); } })) }] : [])] },
    ],
    selected: isBusiness ? 'businesses' : screen,
    brand: ({ collapsed: c }) => (c ? null : <div className="flex items-center gap-2"><BrandMark className="ml-1 h-6 w-auto" /><Chip color="neutral">Platform</Chip></div>),
    footerItems: [{ key: 'settings', label: 'Settings', icon: RiSettings3Line, href: `${BASE}?${withSettings('general')}` }],
    footer: ({ collapsed: c }) => <AccountMenu me={me} dark={dark} setDark={setDark} collapsed={c} go={(to) => { if (to === 'signout') signOutNow(); else if (to === 'account') setParams(withSettings('account')); else go({ screen: to }); }} />,
    onQuickSearch: () => { setPanel({ kind: 'search' }); },
  };
  const done = () => setPanel(null);
  const phoneItem = (i) => ({ ...i, onClick: i.onClick || (() => go({ screen: i.key })) });
  const phoneGroups = [
    ['Billing', NAV.filter((i) => !PHONE_MAIN[i.key]).map(phoneItem)],
    ['Company', MENU_GROUPS[0][1].map(([key, label, icon]) => phoneItem({ key, label, icon }))],
    ['Assistant', sidebar.tabs[1].items],
    ['Account', [{ key: 'search', label: 'Search', icon: RiSearchLine, onClick: sidebar.onQuickSearch }, { key: 'account', label: 'Account details', icon: RiShieldUserLine, onClick: () => setParams(withSettings('account')) },
      { key: 'settings', label: 'Settings', icon: RiSettings3Line, onClick: () => setParams(withSettings('general')) }, { key: 'dark', label: dark ? 'Light look' : 'Dark look', icon: dark ? RiSunLine : RiMoonLine, onClick: () => setDark(!dark) }, { key: 'signout', label: 'Sign out', icon: RiLogoutBoxRLine, onClick: signOutNow }]],
  ];
  // The map fills the whole window, without the menu.
  if (screen === 'find' && params.get('tab') === 'map') return <Suspense fallback={<p className="p-6 text-body-medium text-text-secondary">Loading…</p>}><FindCustomers /></Suspense>;

  return (
    <div className="platform-shell flex min-h-[calc(100dvh-var(--app-banner-h,0px))] gap-3 bg-background-primary-default p-3">
      <div className="sticky top-3 hidden h-[calc(100dvh-24px-var(--app-banner-h,0px))] lg:block">
        <AppSidebar {...sidebar} railTabsLast className="h-full" collapsed={collapsed} onCollapsedChange={setCollapsed} />
      </div>
      <PhoneNav selected={isBusiness ? 'businesses' : screen} main={NAV.filter((i) => PHONE_MAIN[i.key]).map((i) => phoneItem({ ...i, label: PHONE_MAIN[i.key], badge: i.key === 'leads' ? leads.length : 0 }))} groups={phoneGroups} />
      <main className={`min-w-0 flex-1 max-lg:pb-20! ${screen === 'assistant' ? 'flex h-[calc(100dvh-24px-var(--app-banner-h,0px))] flex-col' : screen === 'inbox' ? 'flex h-[calc(100dvh-24px-var(--app-banner-h,0px))] flex-col gap-4 overflow-y-auto p-4 lg:px-5 lg:pt-1' : 'space-y-4 p-1 lg:px-5 lg:pt-1'}`}>
        <div className={`flex items-center gap-2 ${screen === 'assistant' ? 'px-4 pt-3 lg:hidden' : ''}`}>
          <Breadcrumb>
            {isBusiness ? [
              <BreadcrumbItem key="a" onClick={() => go({ screen: 'businesses' })}>Businesses</BreadcrumbItem>,
              <BreadcrumbItem key="b" onClick={() => open(current.id)} current={tab === 'Overview'}>{title}</BreadcrumbItem>,
              ...(tab === 'Overview' ? [] : [<BreadcrumbItem key="c" current>{tab}</BreadcrumbItem>]),
            ] : <BreadcrumbItem current>{title}</BreadcrumbItem>}
          </Breadcrumb>
          {screen !== 'assistant' && <Bell notes={[...leads.slice(0, 5).map((l) => note(`leads:${l.id}`, 'success', `New lead: ${l.business_name}`, day(l.created_at))), ...notesOf(list)]} go={(screen) => go({ screen })} />}
        </div>
        {!isBusiness && screen !== 'assistant' && screen !== 'find' && <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-title-2-medium text-text-primary">{title}</h1>
          {screen === 'payments' && list.length > 0 && <Button leadingIcon={RiAddLine} onClick={() => setPanel({ kind: 'pay', id: list[0].id, pick: true })}>Record payment</Button>}</div>}

        {error && <p role="alert" className="text-body-medium text-text-primary">{error}</p>}
        {screen === 'subscriptions' && <Subscriptions list={list} act={act} setState={(id, state) => run(['platform_set_subscription', { p_org: id, p_patch: { state } }])} onOpen={(id) => setPicked({ sub: id })} />}
        {screen === 'invoices' && <Invoices rows={invoices} open={open} onOpen={(no) => setPicked({ no })} />}
        {screen === 'automation' && <Automation on={data.automation} onSave={(a) => run(['platform_save_automation', { p_automation: a }])} />}
        {screen === 'reports' && <Reports list={list} open={open} />}
        {screen === 'leads' && <PlatformLeads onCreate={(lead) => setAdding({ lead })} />}
        {screen === 'find' && <Suspense fallback={<p className="text-body-regular text-text-secondary">Loading…</p>}><FindCustomers /></Suspense>}
        {screen === 'inbox' && <PlatformInbox />}
        {picked?.sub && <SubscriptionPanel b={list.find((b) => b.id === picked.sub)} onClose={() => setPicked(null)} onSave={(p) => { setPicked(null); run(['platform_set_subscription', { p_org: picked.sub, p_patch: p }]); }} />}
        {picked?.no && <InvoicePanel r={invoices.find((r) => r.no === picked.no)} onClose={() => setPicked(null)} />}

        {screen === 'overview' && <>
          <PeriodPicker period={overview} />
          <Stats stats={[stat(RiMoneyDollarCircleLine, 'Billed', n(sumLedger('charge')), 'Period'), stat(RiBankCardLine, 'Received', n(sumLedger('payment')), 'Period', 'lime'),
            stat(RiReceiptLine, 'Still owed', n(sum('owed')), 'Today'), stat(RiAlarmWarningLine, 'Overdue', n(sum('overdue')), 'Today', 'rose')]} />
          <Charts list={list} />
          <DataTable title="Needs attention" noun="late bill" rows={late} onOpen={(r) => open(r.b.id, 'Charges and payments')}
            actions={(r) => [{ icon: RiBankCardLine, label: 'Record payment', onClick: () => act('pay', r.b.id) }, { icon: RiStore2Line, label: 'Open business', onClick: () => open(r.b.id) }]}
            cols={[bizCol(), { label: 'What for', cell: (r) => r.what }, { label: 'Billed', sort: (r) => r.amount, cell: (r) => <Money v={r.amount} /> }, { label: 'Still owed', sort: (r) => r.left, cell: (r) => <Money v={r.left} /> },
              { label: 'Late', sort: (r) => r.late, cell: (r) => <Chip color="rose">{r.late} days</Chip> }]} />
          <DataTable title="Sales and commission by month" noun="month" pageSize={6} min="min-w-[760px]" rows={MONTH_KEYS.filter((m) => m >= overview.from.slice(0, 7) && m <= overview.to.slice(0, 7)).reverse().map((id) => ({ id }))}
            cols={[nameCol('Month', (r) => MONTHS[r.id], (r) => r.id),
              { label: 'Sales by businesses', cell: (r) => n(list.reduce((t, b) => t + totalSales(b, r.id), 0)) },
              { label: 'Our commission', cell: (r) => <Money v={list.reduce((t, b) => t + commission(b, r.id), 0)} /> },
              { label: 'Billed', cell: (r) => n(list.reduce((t, b) => t + (billed(b, r.id)?.amount || 0), 0)) },
              { label: 'To bill', cell: (r) => { const ready = list.filter((b) => billState(b, r.id) === 'Ready to bill').length; return r.id === CUR ? <Status s="Month running" /> : ready ? <Chip color="yellow">{ready} to bill</Chip> : <Status s="Billed" />; } }]} />
        </>}

        {screen === 'businesses' && <>
          <Stats stats={cards} />
          <DataTable noun="business" plural="businesses" button={<Button className="shrink-0" leadingIcon={RiAddLine} onClick={() => setAdding({})}>Add business</Button>} rows={list.filter((b) => (type === 'All types' || b.type === type) && (plan === 'All plans' || planName(b.plan) === plan) && (money === 'All payments' || statement(b).state === money))}
            search={(b) => `${b.name} ${b.owner || ''}`} onOpen={(b) => open(b.id)}
            filters={<><Filter label="Type" options={TYPE_OPTIONS} value={type} onChange={setType} /><Filter label="Plan" options={['All plans', ...Object.values(PLAN_NAME), 'No plan']} value={plan} onChange={setPlan} /><Filter label="Payment" options={['All payments', 'Paid', 'Due', 'Overdue']} value={money} onChange={setMoney} /></>}
            cols={[bizCol((b) => b, (b) => `${b.type} · ${b.branches} ${b.branches > 1 ? 'branches' : 'branch'}`), { label: 'Plan', cell: (b) => planName(b.plan) }, { label: 'Sales this month', sort: totalSales, cell: (b) => n(totalSales(b)) },
              { label: 'Commission', sort: (b) => commission(b), cell: (b) => <Money v={commission(b)} /> }, { label: 'Still owed', sort: (b) => statement(b).owed, cell: (b) => n(statement(b).owed) }, { label: 'Payment', cell: (b) => <Status s={statement(b).state} /> }]}
            actions={(b) => [{ icon: RiBankCardLine, label: 'Record payment', onClick: () => act('pay', b.id) }, { icon: RiEditLine, label: 'Change plan', onClick: () => act('plan', b.id) }, { icon: RiEyeLine, label: 'Open business', onClick: () => open(b.id) }, { icon: RiReceiptLine, label: 'Add a charge', onClick: () => act('charge', b.id) }]} />
        </>}

        {isBusiness && <Business key={current.id} b={current} tab={tab} setTab={(t) => open(current.id, t)} act={act} update={update} month={month} setMonth={setMonth} bill={bill} onHistory={() => navigate(`/platform/dashboard/${current.id}`)} />}

        {screen === 'commission' && <Commission list={list} setMonth={setMonth} open={open} bill={bill} />}
        {screen === 'charges' && <Charges rows={invoices} open={open} act={act} show={(no) => setPicked({ no })} />}
        {screen === 'payments' && <Payments list={list} />}
        {screen === 'plans' && <Plans list={list} onSave={(plan, price) => run(['platform_set_price', { p_plan: plan, p_price: price }])} onDeal={update} />}
        {screen === 'plans' && <Extras coupons={data.coupons} addons={data.addons} onAdd={(p_kind, p_name, p_detail) => run(['platform_add_extra', { p_kind, p_name, p_detail }])} />}
        {screen === 'assistant' && <div className="min-h-0 flex-1"><PlatformChat messages={messages} send={send} /></div>}
        {screen === 'notices' && <PlatformNotices bare />}
      </main>
      {screen !== 'assistant' && screen !== 'inbox' && !dock && <Button iconOnly leadingIcon={RiSparklingLine} aria-label="Open Assistant" onClick={() => setDock(true)} className="fixed right-6 bottom-6 z-dropdown rounded-full max-lg:hidden" />}
      {screen !== 'assistant' && dock && (
        <aside aria-label="Assistant" className="fixed inset-3 z-modal flex flex-col overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default lg:sticky lg:inset-auto lg:top-3 lg:z-auto lg:h-[calc(100dvh-24px-var(--app-banner-h,0px))] lg:w-[400px] lg:shrink-0 lg:rounded-[20px] lg:border-border-button-default">
          <AssistantHeader title={messages[0]?.content || 'New chat'} expanded={false} onNew={() => setChatId(null)} onExpand={() => { setDock(false); go({ screen: 'assistant' }); }} onClose={() => setDock(false)} />
          <PlatformChat docked messages={messages} send={send} />
        </aside>
      )}

      {params.has('settings') && <Settings me={me} page={params.get('settings')} setPage={(k) => setParams(withSettings(k), { replace: true })} onClose={() => setParams(withSettings(null))}
        list={list} open={open} signOut={signOutNow} onSave={async (v) => {
          if (v.name.trim() && v.name !== me.name) { const { error: e } = await supabasePlatform.auth.updateUser({ data: { name: v.name.trim() } }); if (e) setError(e.message); else setName(v.name.trim()); }
          if (v.vat !== SETTINGS.vat || v.dueDays !== SETTINGS.dueDays) await run(['platform_save_settings', { p_vat: v.vat, p_due_days: v.dueDays }]);
        }} />}
      {adding && <AddBusiness lead={adding.lead} planOptions={planOptions} planName={planName} fee={(plan, people, branches) => planFee(plan, people, branches, false, PRICES)} onClose={() => setAdding(null)} onCreated={load} />}
      {panel?.kind === 'search' && <QuickSearch list={list} onClose={done} open={open} />}
      {panel?.kind === 'pay' && target && <RecordPayment key={target.id} b={target} list={panel.pick ? list : null} onPick={(id) => setPanel({ ...panel, id })} onClose={done} onSave={(l) => update(target.id, {}, l)} />}
      {panel?.kind === 'charge' && target && <AddCharge b={target} onClose={done} onSave={(l) => update(target.id, {}, l)} />}
      {panel?.kind === 'rule' && target && <AddRule key={`${target.id}-${panel.extra?.id || 'new'}`} b={target} rule={panel.extra} onClose={done} onSave={(r) => run(['platform_set_rate', { p_org: target.id, p_name: r.name, p_of: r.of, p_value: r.value, p_from: `${r.from}-01` }])} />}
      {panel?.kind === 'bill' && <BillCommission rows={list.filter((b) => panel.ids.includes(b.id))} month={month} onClose={done}
        onVat={(id, on) => billingRpc('platform_set_billing', { p_org: id, p_patch: { commissionVat: on } }).then(load).catch((e) => setError(e.message))}
        onSave={() => run(...list.filter((b) => panel.ids.includes(b.id) && billState(b, month) === 'Ready to bill').map((b) => ['platform_bill_commission', { p_org: b.id, p_month: `${month}-01` }]))} />}
      {panel?.kind === 'end' && target && <Panel title="End this rate" onClose={done} footer={<>
        <Button variant="secondary" onClick={done}>Cancel</Button>
        <Button variant="danger" onClick={() => run(['platform_end_rate', { p_id: panel.extra.id }])}>End rate</Button>
      </>}>
        <p className="text-body-regular text-text-secondary">{`${panel.extra.name} ${ruleText(panel.extra)} stops from ${monthName(CUR)}. Earlier months keep it.`}</p>
      </Panel>}
      {panel?.kind === 'plan' && target && <ChangePlan b={target} onClose={done} onSave={(p, l) => update(target.id, p, l)} />}
    </div>
  );
}
