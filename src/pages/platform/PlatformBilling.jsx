import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RiAddLine, RiSearchLine, RiCloseLine, RiCheckLine, RiSubtractLine, RiBankCardLine, RiReceiptLine, RiMoneyDollarCircleLine, RiAlarmWarningLine, RiShoppingBag3Line, RiPercentLine } from '@remixicon/react';
import { Button } from 'components/base/buttons/button';
import { Input } from 'components/base/input/input';
import { Chip } from 'components/base/badges/chip';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';
import { Select, SelectItem } from 'components/base/select/select';
import { Switch } from 'components/base/switch/switch';
import { Divider } from 'components/base/divider/divider';
import { RadioGroup } from 'components/base/radio/radio';
import { RadioCard } from 'components/base/radio/radio-card';
import ListCard from 'components/ui/ListCard';
import { SettingGroup, SettingRow } from 'components/ui/SettingRows';
import PeriodPicker, { usePeriod } from 'components/ui/PeriodPicker';
import { RevenueChartCard } from 'components/application/dashboard/revenue-chart-card';
import { OrdersChartCard } from 'components/application/dashboard/orders-chart-card';
import { toISO } from 'utils/periodPresets';
import { billingData, billingRpc } from 'services/platformApi';
import PlatformShell from './components/PlatformShell';
import { Stats, stat, Grid, Section, Two, Bold } from './components/kit';

// ---------- money rules ----------
const VAT = 1.13;
const TODAY = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' })); // Nepal date
const CUR = toISO(TODAY).slice(0, 7); // the month still running
const MONTH_KEYS = Array.from({ length: 12 }, (_, i) => toISO(new Date(TODAY.getFullYear(), TODAY.getMonth() - 11 + i, 1)).slice(0, 7));
const MONTHS = Object.fromEntries(MONTH_KEYS.map((m) => [m, new Date(`${m}-01`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })]));
const LAST = MONTH_KEYS[10]; // last finished month: the one to bill
const PRICES = {}; // filled from the database on every load
const TYPES = ['Services', 'Products', 'Memberships', 'Vouchers'];
const charge = (what, amount) => ({ kind: 'charge', what, amount: Math.round(amount * 100) / 100 });
const pay = (amount, method) => ({ kind: 'payment', amount, what: method });
const n = (v) => `NPR ${Math.round(v).toLocaleString('en-IN')}`;
const planFee = (plan, staff, branches, yearly, prices = PRICES) => {
  if (!plan || plan === 'No plan') return 0;
  const month = plan === 'Solo' ? prices.Solo * Math.min(staff, 5) : prices[plan] * branches * (plan === 'Business' && branches > 1 ? 0.9 : 1);
  return month * (yearly ? 10 : 1);
};
const feeOf = (b) => (b.plan === 'Enterprise' ? b.custom * (b.yearly ? 10 : 1) : planFee(b.plan, b.staff, b.branches, b.yearly, b.prices));
const planLabel = (b) => (b.plan ? `${b.plan}, ${b.yearly ? 'yearly' : 'monthly'}` : 'No plan');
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

// ---------- small pieces ----------
const COLOR = { Active: 'lime', Suspended: 'orange', Closed: 'neutral', Paid: 'lime', Overdue: 'rose', Due: 'yellow', Billed: 'lime', 'No bills': 'neutral', 'Ready to bill': 'yellow', 'Month running': 'blue', 'Nothing to bill': 'neutral' };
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
  <div className="flex justify-between gap-4 text-body-medium"><span className={strong ? 'text-text-primary' : 'text-text-secondary'}>{k}</span><span className="whitespace-nowrap tabular-nums text-text-primary">{v}</span></div>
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
      <Button disabled={bad} onClick={() => onSave([...(d ? [{ kind: 'discount', amount: d, what: 'Discount given' }] : []), ...(p ? [pay(p, method)] : [])])}>Save</Button>
    </>}>
      {list ? <Pick label="Business" className="w-full" options={list.map((x) => x.name)} value={b.name} onChange={(name) => onPick(list.find((x) => x.name === name).id)} />
        : <p className="text-body-medium text-text-primary">{b.name}</p>}
      <div className="rounded-2xl border border-separator-border p-1">
        <Grid label="Unpaid charges" num={[1]} cols={['Charge', 'Still owed']} empty="Nothing owed."
          rows={s.rows.filter((r) => r.left > 0.5).map((r) => [<Two a={r.what} b={r.late ? `${r.late} days late` : `Due ${day(r.due)}`} />, n(r.left)])} />
      </div>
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
  // shortcut: no renewal date is stored, so days left are counted to the end of the calendar month or year.
  const end = new Date(Date.UTC(TODAY.getUTCFullYear() + (b.yearly ? 1 : 0), b.yearly ? 0 : TODAY.getUTCMonth() + 1, 1));
  const extra = now ? (after - before) * Math.min(1, (end - TODAY) / 864e5 / (b.yearly ? 365 : 31)) * VAT : 0;
  return (
    <Panel title="Change plan" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button disabled={same} onClick={() => onSave(
        now ? { plan, yearly, next: null, price: PRICES[plan] } : { next: `${plan}, ${yearly ? 'yearly' : 'monthly'}` },
        now && extra > 0 ? [charge(`Upgrade to ${plan}, days left`, extra)] : [])}>Change plan</Button>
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
      <Button disabled={bad} onClick={() => onSave(next)}>{clash ? 'Replace' : 'Add'}</Button>
    </>}>
      <p className="text-body-medium text-text-primary">{b.name}</p>
      <Pick label="Applies to" className="w-full" options={[...TYPES, 'All sales', 'Fixed monthly fee']} value={of} onChange={setOf} />
      <Input label={fixed ? 'Fee name' : 'Name (optional)'} placeholder={fixed ? 'Marketplace listing' : of} value={name} onChange={setName} />
      <Input label={fixed ? 'NPR a month' : 'Rate %'} inputMode="decimal" value={value} onChange={setValue} />
      <Select label="Starts from" className="w-full" selectedKey={from} onSelectionChange={setFrom}>
        {[CUR, toISO(new Date(TODAY.getFullYear(), TODAY.getMonth() + 1, 1)).slice(0, 7)].map((m) => <SelectItem key={m} id={m} textValue={monthName(m)}>{monthName(m)}</SelectItem>)}
      </Select>
      <Box><Line k="This month, before" v={n(commission(b))} /><Line strong k="This month, after" v={bad ? '—' : n(commission({ ...b, rules }))} /></Box>
      {clash && <p className="text-caption-1-medium text-text-tertiary">A rate with this name exists. Saving replaces it from the start date.</p>}
    </Panel>
  );
}

// ---------- charts ----------
// Sales are loaded per month, so any date range counts whole months.
const inRange = (from, to, of) => MONTH_KEYS.filter((m) => m >= from.slice(0, 7) && m <= to.slice(0, 7)).reduce((s, m) => s + of(m), 0);
const chartData = (list, of) => MONTH_KEYS.map((m) => ({ label: monthName(m).split(' ')[0], current: list.reduce((t, b) => t + of(b, m), 0), previous: 0 }));
const Charts = ({ list }) => (
  <div className="flex flex-col gap-3 xl:flex-row [&_section]:border [&_section]:border-separator-border [&_section]:bg-transparent">
    <RevenueChartCard className="flex-none xl:flex-1" title="Our commission" data={chartData(list, commission)} />
    <OrdersChartCard className="flex-none xl:flex-1" title="Sales by all businesses (NPR)" data={chartData(list, totalSales)} />
  </div>
);

// ---------- sales and commission ----------
function BillCommission({ rows, month, onVat, onClose, onSave }) {
  const sum = (f) => rows.reduce((s, b) => s + f(b), 0);
  const total = sum((b) => billAmount(b, month)); const before = sum((b) => commission(b, month));
  return (
    <Panel title="Bill commission" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button onClick={onSave}>{`Create ${rows.length} ${rows.length > 1 ? 'charges' : 'charge'}`}</Button>
    </>}>
      <p className="text-body-medium text-text-primary">{MONTHS[month]} sales</p>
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
  const month = Object.keys(MONTHS).find((m) => from === `${m}-01` && to.slice(0, 7) === m);
  const ready = month ? list.filter((b) => billState(b, month) === 'Ready to bill') : [];
  const billNow = (ids) => { setMonth(month); bill(ids); };
  const span = `${inRange(from, to, () => 1)} mo`;
  const rows = list.filter((b) => b.name.toLowerCase().includes(q.toLowerCase()));
  const sales = (b, t) => inRange(from, to, (m) => (t ? salesOf(b, m)[t] || 0 : totalSales(b, m)));
  const earned = (b) => inRange(from, to, (m) => commission(b, m));
  const collected = (b) => b.ledger.filter((l) => l.kind === 'payment' && period.includes(l.date)).reduce((s, l) => s + l.amount, 0);
  const sum = (f, l = rows) => l.reduce((s, b) => s + f(b), 0);
  return (
    <>
      <PeriodPicker period={period}>
        {month && <Button disabled={!ready.length} onClick={() => billNow(ready.map((b) => b.id))}>{ready.length ? `Bill all ready (${ready.length})` : month === CUR ? 'Billing opens next month' : 'All billed'}</Button>}
      </PeriodPicker>
      <Stats stats={[stat(RiShoppingBag3Line, 'Total sales', n(sum(sales, list)), span), stat(RiPercentLine, 'Our commission', n(sum(earned, list)), span),
        stat(RiBankCardLine, 'Collected', n(sum(collected, list)), span, 'lime'), stat(RiReceiptLine, 'Still owed', n(sum((b) => statement(b).owed, list)), 'Today')]} />
      <ListCard count={rows.length} noun="business" plural="businesses" filters={<Input aria-label="Search businesses" placeholder="Search" leadingIcon={RiSearchLine} className="w-56" value={q} onChange={setQ} />}>
        <Grid label="Sales and commission" num={[1, 2, 3, 4, 5, 6]} onRow={(i) => rows[Number(i)] && open(rows[Number(i)].id, 'Sales and commission')}
          cols={['Business', ...TYPES, 'Total sales', 'Commission', ...(month ? ['Status'] : [])]} empty="No business matches."
          rows={rows.length ? [...rows.map((b) => [
            <Two a={b.name} b={rateLabel(b, month || to.slice(0, 7)) === 'No commission' ? 'No rates' : `${rulesAt(b, month || to.slice(0, 7)).length} ${rulesAt(b, month || to.slice(0, 7)).length === 1 ? 'rate' : 'rates'}`} />,
            ...TYPES.map((t) => n(sales(b, t))), n(sales(b)), <Bold>{n(earned(b))}</Bold>,
            ...(month ? [billState(b, month) === 'Ready to bill' ? <span onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}><Button size="small" variant="secondary" onClick={() => billNow([b.id])}>Bill now</Button></span> : <Status s={billState(b, month)} />] : [])]),
            [<Bold>Total</Bold>, ...TYPES.map((t) => <Bold>{n(sum((b) => sales(b, t)))}</Bold>), <Bold>{n(sum(sales))}</Bold>, <Bold>{n(sum(earned))}</Bold>, ...(month ? [''] : [])]] : []} />
      </ListCard>
      <Charts list={list} />
    </>
  );
}

// ---------- one business ----------
const TABS = ['Sales and commission', 'Plan and rates', 'Charges and payments'];
function Business({ b, tab, setTab, act, update, month, setMonth, bill }) {
  const s = statement(b); const c = commission(b); const overdueRow = s.rows.find((r) => r.late);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Status s={b.status} />
        <div className="ml-auto flex gap-2"><Button size="small" onClick={() => act('pay', b.id)}>Record payment</Button><Button size="small" variant="secondary" onClick={() => act('plan', b.id)}>Change plan</Button></div>
      </div>
      <div className="shrink-0 overflow-x-auto overflow-y-hidden">
        <Tabs selectedKey={tab} onSelectionChange={setTab}>
          <TabList aria-label="Business sections">{TABS.map((t) => <Tab key={t} id={t}>{t}</Tab>)}</TabList>
        </Tabs>
      </div>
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
            rows={s.rows.map((r) => [<Two a={r.what} b={`Billed ${day(r.date)}`} />, <span className="whitespace-nowrap">{day(r.due)}</span>, n(r.amount), ...(s.discount ? [r.discount ? n(r.discount) : '—'] : []), n(r.paid), n(r.left), <Status s={r.state} />])} />
        </Section>
        <Section flush title="Payments and discounts">
          <Grid label="Payments" num={[2]} cols={['Date', 'How', 'Amount']} empty="No payment yet." rows={b.ledger.filter((l) => l.kind !== 'charge').map((l) => [day(l.date), l.what, n(l.amount)])} />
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
        rows={rows.map((r) => [day(r.date), <Two a={r.b.name} b={planLabel(r.b)} />, <Chip color={r.kind === 'payment' ? 'lime' : 'yellow'}>{r.kind === 'payment' ? 'Payment' : 'Discount'}</Chip>,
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
        rows={rows.length ? [...rows.map((r) => [r.b.name, r.what, <Two a={day(r.due)} b={r.late ? `${r.late} days late` : ''} />, n(r.amount), n(r.left), <Status s={r.state} />,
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

function Defaults({ settings, onSave }) {
  const [days, setDays] = useState(String(settings.dueDays));
  const [vat, setVat] = useState(settings.vat);
  return (
    <SettingGroup label="Billing defaults" note="Used for new bills. Bills already made don't change.">
      <SettingRow title="Payment is due after" hint="Days from the day it is billed."><Input aria-label="Payment is due after (days)" className="w-24" inputMode="numeric" value={days} onChange={setDays} /></SettingRow>
      <SettingRow title="Add 13% VAT to commission" hint="For businesses you have not set up yet."><Switch aria-label="Add 13% VAT to commission" isSelected={vat} onChange={setVat} /></SettingRow>
      <SettingRow title="Save"><Button size="small" disabled={!(Number(days) > 0)} onClick={() => onSave(vat, Math.round(Number(days)))}>Save changes</Button></SettingRow>
    </SettingGroup>
  );
}

const TITLES = { commission: 'Sales and commission', charges: 'Charges', payments: 'Payments', plans: 'Plans', settings: 'Billing settings' };

export default function PlatformBilling() {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState(null);
  const [month, setMonth] = useState(LAST);
  const screen = TITLES[params.get('screen')] ? params.get('screen') : 'commission';

  const load = useCallback(() => billingData().then((d) => {
    Object.assign(PRICES, d.prices);
    setData({ ...d, orgs: d.orgs.map((o) => ({ ...o, prices: { ...d.prices, ...(o.price && { [o.plan]: o.price }) }, custom: o.price })) });
  }), []);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  // Every write reloads, so the screen only ever shows what the database holds.
  const run = async (...calls) => {
    if (busy) return;
    setBusy(true); setError(''); setPanel(null);
    try { for (const [fn, args] of calls) await billingRpc(fn, args); } catch (e) { setError(e.message); }
    await load().catch((e) => setError(e.message));
    setBusy(false);
  };

  const list = data?.orgs || [];
  const current = list.find((b) => b.id === params.get('id'));
  const tab = params.get('tab') || 'Sales and commission';
  const open = (id, t = 'Sales and commission') => setParams({ screen, id, tab: t });
  const act = (kind, id, extra) => (kind === 'end' ? run(['platform_end_rate', { p_id: extra.id }]) : setPanel({ kind, id }));
  const update = (id, patch, lines = []) => run(
    ...(Object.keys(patch).length ? [['platform_set_billing', { p_org: id, p_patch: patch }]] : []),
    ...(lines.length ? [['platform_add_entries', { p_org: id, p_lines: lines }]] : []));
  const bill = (ids) => setPanel({ kind: 'bill', ids });
  const target = list.find((b) => b.id === panel?.id);
  const lines = list.flatMap((b) => statement(b).rows.map((r) => ({ ...r, b })));
  const billing = panel?.kind === 'bill' ? list.filter((b) => panel.ids.includes(b.id)) : [];
  const done = () => setPanel(null);

  return (
    <PlatformShell title={current ? current.name : TITLES[screen]} crumbs={current ? [[TITLES[screen], `/platform/billing?screen=${screen}`], [current.name]] : [[TITLES[screen]]]}
      actions={screen === 'payments' && !current && list.length ? <Button leadingIcon={RiAddLine} onClick={() => setPanel({ kind: 'pay', id: list[0].id, pick: true })}>Record payment</Button> : null}>
      {error && <p role="alert" className="text-body-medium text-text-primary">Could not save or load: {error}</p>}
      {!data ? !error && <p className="text-body-regular text-text-secondary">Loading…</p> : current ? (
        <Business b={current} tab={tab} setTab={(t) => open(current.id, t)} act={act} update={update} month={month} setMonth={setMonth} bill={bill} />
      ) : <>
        {screen === 'commission' && <Commission list={list} setMonth={setMonth} open={open} bill={bill} />}
        {screen === 'charges' && <Charges lines={lines} open={open} act={act} />}
        {screen === 'payments' && <Payments list={list} />}
        {screen === 'plans' && <Plans list={list} onSave={(plan, price) => run(['platform_set_price', { p_plan: plan, p_price: price }])} onDeal={(id, p) => update(id, p)} />}
        {screen === 'settings' && <Defaults settings={data.settings} onSave={(p_vat, p_due_days) => run(['platform_save_settings', { p_vat, p_due_days }])} />}
      </>}
      {target && panel.kind === 'pay' && <RecordPayment key={target.id} b={target} list={panel.pick ? list : null} onPick={(id) => setPanel({ ...panel, id })} onClose={done} onSave={(l) => update(target.id, {}, l)} />}
      {target && panel.kind === 'charge' && <AddCharge b={target} onClose={done} onSave={(l) => update(target.id, {}, l)} />}
      {target && panel.kind === 'plan' && <ChangePlan b={target} onClose={done} onSave={(patch, l) => update(target.id, patch, l)} />}
      {target && panel.kind === 'rule' && <AddRule b={target} onClose={done} onSave={(r) => run(['platform_set_rate', { p_org: target.id, p_name: r.name, p_of: r.of, p_value: r.value, p_from: `${r.from}-01` }])} />}
      {billing.length > 0 && <BillCommission rows={billing} month={month} onClose={done} onVat={(id, on) => billingRpc('platform_set_billing', { p_org: id, p_patch: { commissionVat: on } }).then(load).catch((e) => setError(e.message))}
        onSave={() => run(...billing.map((b) => ['platform_bill_commission', { p_org: b.id, p_month: `${month}-01` }]))} />}
    </PlatformShell>
  );
}
