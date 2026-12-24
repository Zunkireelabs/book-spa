// MOCKUP: the rest of the platform admin pages, same sections as PlatformApp.jsx, on the BoardUI data table.
import React, { useState } from 'react';
import {
  RiAddLine, RiAlarmWarningLine, RiBankCardLine, RiCheckLine, RiDownloadLine, RiEditLine, RiEyeLine, RiFileTextLine, RiMailSendLine, RiMoneyDollarCircleLine, RiPauseLine, RiPercentLine, RiPriceTag3Line, RiReceiptLine,
  RiRepeatLine, RiSettings3Line, RiShieldUserLine, RiShoppingBag3Line, RiSparklingLine, RiStopCircleLine, RiStore2Line, RiSubtractLine,
} from '@remixicon/react';
import { RevenueChartCard } from 'components/application/dashboard/revenue-chart-card';
import { OrdersChartCard } from 'components/application/dashboard/orders-chart-card';
import { Avatar } from 'components/base/avatar/avatar';
import { Chip } from 'components/base/badges/chip';
import { Button } from 'components/base/buttons/button';
import { CloseButton } from 'components/base/buttons/close-button';
import { Divider } from 'components/base/divider/divider';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';
import { Input } from 'components/base/input/input';
import { Meter } from 'components/base/meter/meter';
import { Modal } from 'components/base/modal/modal';
import { Select, SelectItem } from 'components/base/select/select';
import { Switch } from 'components/base/switch/switch';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import PeriodPicker, { usePeriod } from 'components/ui/PeriodPicker';
import { SettingGroup, SettingRow } from 'components/ui/SettingRows';
import { Stats, stat, Section, Two } from 'pages/platform/components/kit';
import DataTable, { Filter } from 'pages/platform/components/DataTable';
import PlanCards, { CUSTOM, NONE, OPTIONS } from './planOptions';
import { BIZ, CHARGES, KEYS, PAYMENTS, PLANS, UNIT, planFee, TYPES, day, feeOf, inDays, monthName, monthSum, n, owedBy, payState, readyToBill, sum } from './data';

const COLOR = { Active: 'lime', Paid: 'lime', Billed: 'lime', Live: 'lime', Overdue: 'rose', 'Past due': 'rose', Due: 'yellow', Pending: 'yellow', 'Ready to bill': 'yellow', Trial: 'blue', Scheduled: 'blue', 'Month running': 'blue', Paused: 'orange', Ended: 'neutral' };
export const Status = ({ s }) => <Chip color={COLOR[s] || 'neutral'}>{s}</Chip>;
export const Money = ({ v }) => <Chip variant="subtle" color="gray">{n(v)}</Chip>;
export const Who = ({ b, sub }) => <span className="flex min-w-0 items-center gap-2"><Avatar size="sm" color="neutral" initials={b.name.split(' ').slice(0, 2).map((w) => w[0]).join('')} /><Two a={b.name} b={sub ?? b.type} /></span>;
const bizCol = (get = (r) => r.b, sub) => ({ label: 'Business', w: 'w-[240px]', sort: (r) => get(r).name, cell: (r) => <Who b={get(r)} sub={sub?.(r)} /> });
export const Line = ({ k, v, strong }) => <div className={`flex justify-between gap-4 ${strong ? 'text-headline-medium text-text-primary' : 'text-body-regular text-text-secondary'}`}><span>{k}</span><span>{v}</span></div>;
const Box = ({ children }) => <div className="space-y-1 rounded-2xl border border-separator-border p-4">{children}</div>;
const TabRow = ({ label, tabs, value, onChange }) => <div className="overflow-x-auto overflow-y-hidden"><Tabs selectedKey={value} onSelectionChange={(k) => onChange(String(k))}><TabList aria-label={label}>{tabs.map(([id, text = id]) => <Tab key={id} id={id}>{text}</Tab>)}</TabList></Tabs></div>;

// One side form for everything: fields are [label, value] or [label, options].
export const FormDrawer = ({ title, note, fields, save = 'Save', onClose, children, plan }) => {
  const [picked, setPicked] = useState(plan); const [custom, setCustom] = useState(0);
  return (
  <Drawer isOpen onOpenChange={(o) => !o && onClose()} aria-label={title}>
    <DrawerHeader title={title} description={note} />
    <DrawerBody className="space-y-3">
      {plan && <PlanCards options={OPTIONS} customKey={CUSTOM} value={picked} onChange={setPicked} custom={custom} onCustom={setCustom} />}
      {fields.map(([label, v = '', type]) => (Array.isArray(v)
        ? <Select key={label} label={label} className="w-full" defaultSelectedKey={v[0]}>{v.map((o) => <SelectItem key={o} id={o} textValue={o}>{o}</SelectItem>)}</Select>
        : <Input key={label} label={label} defaultValue={v} type={type} />))}
      {children}
    </DrawerBody>
    <DrawerFooter><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={onClose}>{save}</Button></DrawerFooter>
  </Drawer>
  );
};
const payForm = (b, left) => ({ title: 'Record payment', note: b.name, save: 'Save payment', fields: [['Amount received', left ? String(Math.round(left)) : ''], ['Method', ['Bank transfer', 'eSewa', 'Khalti', 'Cash', 'Cheque']], ['Date', inDays(0), 'date'], ['Discount you give (optional)', '']] });
const planForm = (b) => ({ title: b.plan ? 'Change plan' : 'Add plan', note: `${b.name}, now ${b.plan || 'no plan'}`, save: b.plan ? 'Change plan' : 'Add plan', plan: b.plan || NONE, fields: [['Paid', ['Monthly', 'Yearly, 2 months free']], ['Starts', ['Now', 'Next billing date']]] });
export const businessForm = (lead) => ({ addBusiness: true, lead });
const billActions = (c, { form, go }) => [...(c.left ? [{ icon: RiBankCardLine, label: 'Record payment', onClick: () => form(payForm(c.b, c.left)) }] : [{ icon: RiEyeLine, label: 'Open invoice', onClick: () => form({ invoice: c }) }]), { icon: RiDownloadLine, label: 'Download' }, { icon: RiStore2Line, label: 'Open business', onClick: () => go('business', c.b.id) }, { icon: RiMailSendLine, label: 'Send reminder' }];
const inside = (period) => (c) => period.includes(c.date);

function Overview({ form, go }) {
  const period = usePeriod('annually'); const bills = CHARGES.filter(inside(period)); const late = CHARGES.filter((c) => c.state === 'Overdue');
  const chart = (of) => KEYS.map((m) => ({ label: monthName(m, 'short'), current: sum(BIZ, (b) => of(b, m)), previous: Math.round(sum(BIZ, (b) => of(b, m)) * 0.8) }));
  const months = KEYS.filter((m) => m >= period.from.slice(0, 7) && m <= period.to.slice(0, 7)).reverse().map((m) => ({ id: m }));
  return (
    <>
      <PeriodPicker period={period} />
      <Stats stats={[stat(RiMoneyDollarCircleLine, 'Billed', n(sum(bills, (c) => c.amount)), 'Period'), stat(RiBankCardLine, 'Received', n(sum(PAYMENTS.filter(inside(period)), (p) => p.amount)), 'Period', 'lime'), stat(RiReceiptLine, 'Still owed', n(sum(CHARGES, (c) => c.left)), 'Today'), stat(RiAlarmWarningLine, 'Overdue', n(sum(late, (c) => c.left)), 'Today', 'rose')]} />
      <div className="flex flex-col gap-3 xl:flex-row"><RevenueChartCard className="flex-none xl:flex-1" title="Our commission" data={chart(feeOf)} /><OrdersChartCard className="flex-none xl:flex-1" title="Sales by all businesses (NPR)" data={chart(monthSum)} /></div>
      <DataTable title="Needs attention" noun="late bill" rows={late} onOpen={(c) => go('business', c.b.id)} actions={(c) => billActions(c, { form, go })}
        cols={[bizCol(), { label: 'What for', cell: (c) => c.what }, { label: 'Billed', sort: (c) => c.amount, cell: (c) => <Money v={c.amount} /> }, { label: 'Still owed', sort: (c) => c.left, cell: (c) => <Money v={c.left} /> }, { label: 'Late', sort: (c) => c.late, cell: (c) => <Chip color="rose">{c.late} days</Chip> }]} />
      <DataTable title="Sales and commission by month" noun="month" pageSize={6} min="min-w-[760px]" rows={months}
        cols={[{ label: 'Month', w: 'w-[220px]', sort: (r) => r.id, cell: (r) => <span className="text-body-medium text-text-primary">{monthName(r.id)}</span> }, { label: 'Sales', sort: (r) => sum(BIZ, (b) => monthSum(b, r.id)), cell: (r) => n(sum(BIZ, (b) => monthSum(b, r.id))) }, { label: 'Our commission', sort: (r) => sum(BIZ, (b) => feeOf(b, r.id)), cell: (r) => <Money v={sum(BIZ, (b) => feeOf(b, r.id))} /> }, { label: 'Status', cell: (r) => <Status s={r.id === KEYS[11] ? 'Month running' : r.id === KEYS[10] ? 'Ready to bill' : 'Billed'} /> }]} />
    </>
  );
}

function Businesses({ form, go }) {
  const [type, setType] = useState('All types'); const [pay, setPay] = useState('All payments'); const [plan, setPlan] = useState('All plans');
  const rows = BIZ.filter((b) => (type === 'All types' || b.type === type) && (pay === 'All payments' || payState(b) === pay) && (plan === 'All plans' || (b.plan || 'No plan') === plan));
  return (
    <>
      <Stats stats={[stat(RiStore2Line, 'Businesses', String(BIZ.length), 'Total'), stat(RiRepeatLine, 'Active', String(BIZ.filter((b) => b.sub === 'Active').length), 'Now', 'lime'), stat(RiReceiptLine, 'Still owed', n(sum(CHARGES, (c) => c.left)), 'Open'), stat(RiAlarmWarningLine, 'Overdue', n(sum(CHARGES.filter((c) => c.state === 'Overdue'), (c) => c.left)), String(BIZ.filter((b) => payState(b) === 'Overdue').length), 'rose')]} />
      <DataTable noun="business" plural="businesses" rows={rows} search={(b) => `${b.name} ${b.owner}`} onOpen={(b) => go('business', b.id)} button={<Button className="shrink-0" leadingIcon={RiAddLine} onClick={() => form(businessForm())}>Add business</Button>}
        filters={<><Filter label="Type" options={['All types', 'Spa', 'Salon', 'Beauty', 'Cleaning']} value={type} onChange={setType} /><Filter label="Plan" options={['All plans', ...Object.keys(PLANS), 'No plan']} value={plan} onChange={setPlan} /><Filter label="Payment" options={['All payments', 'Paid', 'Due', 'Overdue']} value={pay} onChange={setPay} /></>}
        cols={[bizCol((b) => b, (b) => `${b.type} · ${b.branches} ${b.branches > 1 ? 'branches' : 'branch'}`), { label: 'Plan', cell: (b) => b.plan || 'No plan' }, { label: 'Sales this month', sort: (b) => monthSum(b, KEYS[11]), cell: (b) => n(monthSum(b, KEYS[11])) }, { label: 'Commission', sort: (b) => feeOf(b, KEYS[11]), cell: (b) => <Money v={feeOf(b, KEYS[11])} /> }, { label: 'Still owed', sort: owedBy, cell: (b) => n(owedBy(b)) }, { label: 'Payment', cell: (b) => <Status s={payState(b)} /> }]}
        actions={(b) => [{ icon: RiBankCardLine, label: 'Record payment', onClick: () => form(payForm(b, owedBy(b))) }, { icon: RiEditLine, label: 'Change plan', onClick: () => form(planForm(b)) }, { icon: RiEyeLine, label: 'Open business', onClick: () => go('business', b.id) }, { icon: RiReceiptLine, label: 'Add a charge', onClick: () => form(chargeForm(b)) }]} />
    </>
  );
}
const chargeForm = (b) => ({ title: 'Add a charge', note: b.name, save: 'Add charge', fields: [['What is it for', ''], ['Amount before VAT', '']] });

const typeCols = (m) => [{ label: 'Name', w: 'w-[220px]', cell: (r) => <span className="text-body-medium text-text-primary">{r.name}</span> }, { label: 'Sales', sort: (r) => r.sales, cell: (r) => n(r.sales) }, { label: 'Rate', cell: (r) => `${r.rate}%` }, { label: `Commission, ${monthName(m)}`, sort: (r) => r.fee, cell: (r) => <Money v={r.fee} /> }];
export function Business({ b, form, go }) {
  const [tab, setTab] = useState('Overview'); const [month, setMonth] = useState(monthName(KEYS[10]));
  const m = KEYS.find((k) => monthName(k) === month); const bills = CHARGES.filter((c) => c.b === b); const pays = PAYMENTS.filter((p) => p.b === b); const owed = owedBy(b); const late = bills.filter((c) => c.late);
  const top = [stat(RiMoneyDollarCircleLine, 'Still owed to us', n(owed), payState(b), owed ? 'neutral' : 'lime'), stat(RiAlarmWarningLine, 'Overdue', n(sum(late, (c) => c.left)), late[0] ? `${late[0].late}d` : 'None', late[0] ? 'rose' : 'lime')];
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-separator-border p-4">
        <Avatar size="lg" color="neutral" initials={b.name.split(' ').slice(0, 2).map((w) => w[0]).join('')} />
        <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h1 className="text-title-2-medium text-text-primary">{b.name}</h1><Status s={b.sub} /></div>
          <p className="text-body-regular text-text-secondary">{b.type} · {b.owner} · {b.owner.split(' ')[0].toLowerCase()}@example.com</p></div>
        <div className="flex flex-wrap gap-2 sm:ml-auto"><Button size="small" onClick={() => form(payForm(b, owed))}>Record payment</Button><Button size="small" variant="secondary" onClick={() => form(planForm(b))}>{b.plan ? 'Change plan' : 'Add plan'}</Button></div>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-2xl bg-background-secondary-default p-4 lg:grid-cols-5">{[['Plan', b.plan ? `${b.plan} · ${n(planFee(b.plan, b))} a month` : 'No plan'], ['Renews', b.plan ? day(b.renews) : '—'], ['Commission', `${b.rate}%`], ['Branches', b.branches], ['Staff', b.staff]].map(([k, v]) => <div key={k}><p className="text-caption-1-medium text-text-tertiary">{k}</p><p className="text-body-medium text-text-primary">{v}</p></div>)}</div>
      <TabRow label="Business sections" tabs={[['Overview'], ['Sales and commission'], ['Plan and rates'], ['Charges and payments'], ['Settings']]} value={tab} onChange={setTab} />
      {tab === 'Overview' && <><Stats stats={[stat(RiShoppingBag3Line, 'Their sales', n(monthSum(b, KEYS[11])), 'Month'), stat(RiPercentLine, 'Commission so far', n(feeOf(b, KEYS[11])), 'Month'), ...top]} />
        <RevenueChartCard title="Their sales" data={KEYS.map((k) => ({ label: monthName(k, 'short'), current: monthSum(b, k), previous: Math.round(monthSum(b, k) * 0.85) }))} /></>}
      {tab === 'Sales and commission' && <DataTable title="Commission by type" noun="type" min="min-w-[700px]" cols={typeCols(m)} rows={TYPES.map((name, t) => ({ id: name, name, sales: b.months[m][t], rate: b.rate, fee: b.months[m][t] * b.rate / 100 }))} filters={<Filter label="Month" options={KEYS.map((k) => monthName(k)).reverse()} value={month} onChange={setMonth} />} />}
      {tab === 'Plan and rates' && <><Section title="Plan" note="Applies to the whole business." action={<Button size="small" variant="secondary" onClick={() => form(planForm(b))}>Change plan</Button>}><p className="text-title-2-medium text-text-primary">{b.plan || 'No plan'}</p><Line k="Price before VAT" v={b.plan ? `${n(planFee(b.plan, b))} a month` : '—'} /></Section>
        <DataTable title="Commission and fees" noun="rate" min="min-w-[700px]" rows={TYPES.map((t) => ({ id: t }))} button={<Button size="small" leadingIcon={RiAddLine} onClick={() => form({ title: 'Add rate', note: b.name, fields: [['Name', ''], ['Applies to', [...TYPES, 'Fixed monthly fee']], ['Rate (%)', ''], ['Starts', KEYS.slice(-2).map((k) => monthName(k))]] })}>Add rate</Button>} actions={() => [{ icon: RiEditLine, label: 'Change rate' }, { icon: RiStopCircleLine, label: 'End rate' }]}
          cols={[{ label: 'Name', w: 'w-[220px]', cell: (r) => <span className="text-body-medium text-text-primary">{r.id} commission</span> }, { label: 'Applies to', cell: (r) => r.id }, { label: 'Rate', cell: () => <Chip variant="subtle" color="gray">{b.rate}%</Chip> }, { label: 'From', cell: () => monthName(KEYS[0]) }]} /></>}
      {tab === 'Charges and payments' && <><Stats stats={[stat(RiReceiptLine, 'All charges', n(sum(bills, (c) => c.amount)), `${bills.length}`), stat(RiBankCardLine, 'Paid', n(sum(pays, (p) => p.amount)), `${pays.length}`, 'lime'), ...top]} />
        <DataTable title="Charges" noun="charge" pageSize={5} rows={bills} actions={(c) => billActions(c, { form, go })} cols={billCols.slice(1)} button={<Button size="small" variant="secondary" leadingIcon={RiAddLine} onClick={() => form(chargeForm(b))}>Add a charge</Button>} />
        <DataTable title="Payments" noun="payment" pageSize={5} min="min-w-[600px]" rows={pays} cols={[{ label: 'Date', w: 'w-[220px]', sort: (p) => p.date, cell: (p) => <span className="text-body-medium text-text-primary">{day(p.date)}</span> }, { label: 'Method', cell: (p) => p.how }, { label: 'Amount', sort: (p) => p.amount, cell: (p) => <Money v={p.amount} /> }]} /></>}
      {tab === 'Settings' && <Section title="Suspend or close" note="Not available yet, as on the real page."><p className="text-body-regular text-text-secondary">{n(owed)} is still owed.</p></Section>}
    </>
  );
}
const billCols = [bizCol(), { label: 'What for', w: 'w-[240px]', cell: (c) => <Two a={c.what} b={`Billed ${day(c.date)}`} /> }, { label: 'Due', sort: (c) => c.due, cell: (c) => <Two a={day(c.due)} b={c.late ? `${c.late} days late` : ''} /> }, { label: 'Charged', sort: (c) => c.amount, cell: (c) => <Money v={c.amount} /> }, { label: 'Still owed', sort: (c) => c.left, cell: (c) => n(c.left) }, { label: 'Status', cell: (c) => <Status s={c.state} /> }];

function Charges(p) {
  const period = usePeriod('annually'); const [state, setState] = useState('All'); const [type, setType] = useState('All types'); const all = CHARGES.filter(inside(period));
  return (
    <>
      <PeriodPicker period={period} />
      <Stats stats={[stat(RiReceiptLine, 'Charged', n(sum(all, (c) => c.amount)), 'Period'), stat(RiBankCardLine, 'Paid', n(sum(all, (c) => c.amount - c.left)), 'Period', 'lime'), stat(RiMoneyDollarCircleLine, 'Still owed', n(sum(all, (c) => c.left)), 'Today'), stat(RiAlarmWarningLine, 'Overdue', n(sum(all.filter((c) => c.late), (c) => c.left)), String(all.filter((c) => c.late).length), 'rose')]} />
      <TabRow label="Charge status" tabs={['All', 'Overdue', 'Due', 'Paid'].map((t) => [t, `${t} (${all.filter((c) => t === 'All' || c.state === t).length})`])} value={state} onChange={setState} />
      <DataTable key={state} noun="charge" rows={all.filter((c) => (state === 'All' || c.state === state) && (type === 'All types' || c.b.type === type))} search={(c) => `${c.b.name} ${c.what}`} filters={<Filter label="Type" options={['All types', 'Spa', 'Salon', 'Beauty', 'Cleaning']} value={type} onChange={setType} />} cols={billCols} onOpen={(c) => p.go('business', c.b.id)} actions={(c) => billActions(c, p)} />
    </>
  );
}
function Payments({ form }) {
  const period = usePeriod('annually'); const [how, setHow] = useState('All methods'); const all = PAYMENTS.filter(inside(period));
  return (
    <>
      <PeriodPicker period={period}><Button leadingIcon={RiAddLine} onClick={() => form(payForm({ name: 'Pick a business' }))}>Record payment</Button></PeriodPicker>
      <Stats stats={[stat(RiBankCardLine, 'Received', n(sum(all, (p) => p.amount)), 'Period', 'lime'), stat(RiMoneyDollarCircleLine, 'Received all time', n(sum(PAYMENTS, (p) => p.amount)), 'Total'), stat(RiPercentLine, 'Discounts given', n(0), 'Period'), stat(RiReceiptLine, 'Payments', String(all.length), 'Period')]} />
      <DataTable noun="payment" rows={all.filter((p) => how === 'All methods' || p.how === how)} search={(p) => p.b.name} filters={<Filter label="Method" options={['All methods', 'Bank transfer', 'eSewa', 'Khalti', 'Cash']} value={how} onChange={setHow} />}
        cols={[bizCol(), { label: 'Date', sort: (p) => p.date, cell: (p) => day(p.date) }, { label: 'Type', cell: () => <Chip color="lime">Payment</Chip> }, { label: 'Method', cell: (p) => p.how }, { label: 'Amount', sort: (p) => p.amount, cell: (p) => <Money v={p.amount} /> }]} actions={() => [{ icon: RiEyeLine, label: 'Open' }, { icon: RiDownloadLine, label: 'Download receipt' }]} />
    </>
  );
}
const left = (b) => Math.round((new Date(b.renews) - new Date(inDays(0))) / 864e5);
function Subscriptions({ form }) {
  const [state, setState] = useState('All'); const [plan, setPlan] = useState('All plans'); const count = (s) => BIZ.filter((b) => b.sub === s).length;
  return (
    <>
      <Stats stats={[stat(RiRepeatLine, 'Active', String(count('Active')), 'Now', 'lime'), stat(RiSparklingLine, 'On trial', String(count('Trial')), 'Now'), stat(RiReceiptLine, 'Renewing soon', String(BIZ.filter((b) => left(b) >= 0 && left(b) <= 30).length), '30d'), stat(RiAlarmWarningLine, 'Past due', String(count('Past due')), 'Now', 'rose')]} />
      <TabRow label="Subscription status" tabs={['All', 'Trial', 'Active', 'Pending', 'Past due', 'Paused', 'Cancelled', 'Expired', 'Scheduled'].map((t) => [t])} value={state} onChange={setState} />
      <DataTable key={state} noun="subscription" rows={BIZ.filter((b) => (state === 'All' || b.sub === state) && (plan === 'All plans' || b.plan === plan))} search={(b) => b.name} filters={<Filter label="Plan" options={['All plans', ...Object.keys(PLANS)]} value={plan} onChange={setPlan} />} onOpen={(b) => form({ sub: b })}
        cols={[bizCol((b) => b), { label: 'Plan', cell: (b) => b.plan || 'No plan' }, { label: 'Status', cell: (b) => <Status s={b.sub} /> }, { label: 'Renews', sort: (b) => b.renews, cell: (b) => <Two a={day(b.renews)} b={left(b) >= 0 ? `in ${left(b)} days` : `${-left(b)} days ago`} /> }, { label: 'Price', sort: (b) => planFee(b.plan, b), cell: (b) => <Money v={planFee(b.plan, b)} /> }]}
        actions={(b) => [{ icon: RiEyeLine, label: 'Open', onClick: () => form({ sub: b }) }, { icon: RiEditLine, label: 'Change plan', onClick: () => form(planForm(b)) }, { icon: RiPauseLine, label: 'Pause' }]} />
    </>
  );
}
export const SubPanel = ({ b, onClose }) => (
  <Drawer isOpen onOpenChange={(o) => !o && onClose()} aria-label={b.name}>
    <DrawerHeader title={b.name} description="A record only: pausing does not stop the business using the app." />
    <DrawerBody className="space-y-3"><div className="flex items-center gap-2"><Status s={b.sub} /><span className="text-body-medium text-text-primary">{b.plan || 'No plan'}</span></div>
      <Box><Line k="Credit balance" v={n(0)} /><Line strong k="Next invoice" v={n(planFee(b.plan, b) * 1.13)} /></Box>
      <div className="grid gap-3 sm:grid-cols-2"><Input label="Started" type="date" defaultValue={`${KEYS[0]}-01`} /><Input label="Renews" type="date" defaultValue={b.renews} /></div>
      <h3 className="text-headline-medium text-text-primary">Usage</h3><Box>{b.plan === 'Starter' ? <Meter label="Staff" value={b.staff} maxValue={5} valueLabel={`${b.staff} of 5`} tone={b.staff >= 5 ? 'error' : 'accent'} /> : <Line k="Staff" v={`${b.staff} · no limit`} />}<Line k="Branches" v={b.branches} /></Box></DrawerBody>
    <DrawerFooter><Button variant="secondary" onClick={onClose}>Pause</Button><Button variant="danger" onClick={onClose}>Cancel subscription</Button></DrawerFooter>
  </Drawer>
);
function Invoices({ form, go }) {
  const [state, setState] = useState('All');
  return (
    <>
      <Stats stats={[stat(RiFileTextLine, 'Invoices', String(CHARGES.length), 'Total'), ...['Paid', 'Due', 'Overdue'].map((s) => stat(s === 'Overdue' ? RiAlarmWarningLine : s === 'Paid' ? RiBankCardLine : RiReceiptLine, s, n(sum(CHARGES.filter((c) => c.state === s), (c) => c.amount)), String(CHARGES.filter((c) => c.state === s).length), { Paid: 'lime', Overdue: 'rose' }[s]))]} />
      <TabRow label="Invoice status" tabs={['All', 'Due', 'Overdue', 'Paid'].map((t) => [t])} value={state} onChange={setState} />
      <DataTable key={state} noun="invoice" rows={CHARGES.filter((c) => state === 'All' || c.state === state)} search={(c) => `${c.id} ${c.b.name}`} onOpen={(c) => form({ invoice: c })}
        cols={[{ label: 'Invoice', w: 'w-[220px]', sort: (c) => c.id, cell: (c) => <Two a={c.id} b={`Issued ${day(c.date)}`} /> }, { label: 'Business', sort: (c) => c.b.name, cell: (c) => c.b.name }, { label: 'What for', cell: (c) => c.what }, { label: 'Due', sort: (c) => c.due, cell: (c) => day(c.due) }, { label: 'Amount', sort: (c) => c.amount, cell: (c) => <Money v={c.amount} /> }, { label: 'Status', cell: (c) => <Status s={c.state} /> }]}
        actions={(c) => [{ icon: RiEyeLine, label: 'Open invoice', onClick: () => form({ invoice: c }) }, { icon: RiDownloadLine, label: 'Download' }, { icon: RiStore2Line, label: 'Open business', onClick: () => go('business', c.b.id) }]} />
    </>
  );
}
export const InvoicePanel = ({ c, onClose }) => (
  <Modal isOpen onOpenChange={(o) => !o && onClose()} aria-label={c.id}>
    <DrawerHeader title={c.id} description={`${c.b.name} · issued ${day(c.date)}`} />
    <DrawerBody className="space-y-3"><Status s={c.state} /><Box><Line k={c.what} v={n(c.amount)} /><Line k="Due" v={day(c.due)} /><Divider /><Line k="Paid" v={n(c.amount - c.left)} /><Line strong k="Still to pay" v={n(c.left)} /></Box></DrawerBody>
    <DrawerFooter><Button variant="secondary" leadingIcon={RiDownloadLine}>Print slip</Button><Button>A4 / PDF</Button></DrawerFooter>
  </Modal>
);
const STEPS = [['1st of the month', "Invoices are made: plan fees that are due, and last month's commission."], ['Same day', 'Each invoice is emailed to the business owner.'], ['7 days before renewal', 'The business gets a renewal reminder.'], ['3 days after the due date', 'A payment reminder is sent, then once a week.'], ['5 days after it ends', 'Grace period: the business keeps working while it pays.'], ['30 days overdue', 'The subscription is paused. Data is kept.']];
const Automation = () => (
  <Section title="How invoices are made" note="Your choices are saved. Nothing runs by itself yet: bill and remind by hand for now.">
    {STEPS.map(([when, what], i) => <div key={when} className="flex items-center justify-between gap-3 border-b border-separator-border py-3 last:border-b-0"><div><p className="text-body-medium text-text-primary">{when}</p><p className="text-body-regular text-text-secondary">{what}</p></div><Switch aria-label={when} defaultSelected={i < 3} /></div>)}
  </Section>
);
function Reports({ go }) {
  const soon = BIZ.filter((b) => left(b) >= 0 && b.plan && b.sub !== 'Paused').sort((x, y) => x.renews.localeCompare(y.renews));
  return (
    <>
      <Stats stats={[stat(RiMoneyDollarCircleLine, 'Revenue received', n(sum(PAYMENTS, (p) => p.amount)), 'All time', 'lime'), stat(RiReceiptLine, 'Still owed', n(sum(CHARGES, (c) => c.left)), 'Today'), stat(RiRepeatLine, 'Renewals coming', String(soon.length), 'Next'), stat(RiAlarmWarningLine, 'Cancelled or expired', '0', 'All time', 'rose')]} />
      <RevenueChartCard title="Commission received" data={KEYS.map((m) => ({ label: monthName(m, 'short'), current: sum(BIZ, (b) => feeOf(b, m)), previous: Math.round(sum(BIZ, (b) => feeOf(b, m)) * 0.8) }))} />
      <DataTable title="Upcoming renewals" noun="renewal" rows={soon} search={(b) => b.name} onOpen={(b) => go('business', b.id)} cols={[bizCol((b) => b), { label: 'Plan', cell: (b) => b.plan }, { label: 'Renews', sort: (b) => b.renews, cell: (b) => <Two a={day(b.renews)} b={`in ${left(b)} days`} /> }, { label: 'Amount with VAT', sort: (b) => planFee(b.plan, b), cell: (b) => <Money v={planFee(b.plan, b) * 1.13} /> }]} />
      <DataTable title="Cancellations" noun="cancellation" rows={[]} cols={[bizCol((b) => b), { label: 'Plan', cell: () => '' }, { label: 'Status', cell: () => '' }]} />
    </>
  );
}
const FEATURES = ['Unlimited bookings', 'Roster, rooms and stock', 'Staff commission and tips', 'Memberships and payroll', 'Multi-branch reports'];
function Plans({ form }) {
  const [yearly, setYearly] = useState(false); const extra = (name, a, b) => form({ title: name, fields: [[a, ''], [b, '']] });
  const small = (title, noun, a, b, rows, button) => <DataTable title={title} noun={noun} min="min-w-[440px]" rows={rows.map(([id, v]) => ({ id, v }))} cols={[{ label: a, w: 'w-[220px]', sort: (r) => r.id, cell: (r) => <span className="text-body-medium text-text-primary">{r.id}</span> }, { label: b, cell: (r) => r.v }]} button={<Button size="small" leadingIcon={RiAddLine} onClick={() => extra(button, a, b)}>{button}</Button>} />;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-body-regular text-text-secondary">NPR, before 13% VAT. A new price applies to new subscriptions only.</p><div className="flex items-center gap-2"><Switch isSelected={yearly} onChange={setYearly}>Yearly</Switch><Chip color="lime">2 months free</Chip></div></div>
      <div className="grid gap-4 pt-2 lg:grid-cols-3">{Object.entries(PLANS).map(([name, price], k) => (
        <div key={name} className={`relative flex flex-col gap-3 rounded-2xl p-5 ${k === 1 ? 'border-2 border-accent-600' : 'border border-separator-border'}`}>{k === 1 && <Chip color="lime" className="absolute -top-3 left-5">Most popular</Chip>}
          <p className="text-headline-medium text-text-primary">{name}</p><p className="text-title-1-medium text-text-primary">{n(price * (yearly ? 10 : 1))} <span className="text-caption-1-medium text-text-tertiary">per {UNIT[name].toLowerCase()} a {yearly ? 'year' : 'month'}</span></p>
          <Button className="w-full justify-center" variant={k === 1 ? 'primary' : 'secondary'} onClick={() => form({ title: `Edit ${name}`, save: 'Save price', fields: [['NPR a month', String(price)]] })}>Edit {name}</Button><Divider />
          {FEATURES.map((f, i) => { const has = i < [1, 3, 5][k]; const Icon = has ? RiCheckLine : RiSubtractLine; return <p key={f} className={`flex items-center gap-2 text-body-regular ${has ? 'text-text-primary' : 'text-text-tertiary'}`}><Icon className="size-4" aria-label={has ? 'Included' : 'Not included'} />{f}</p>; })}
          <Divider /><p className="text-caption-1-medium text-text-secondary">{BIZ.filter((b) => b.plan === name).length} businesses on this plan</p></div>))}</div>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">{small('Coupons', 'coupon', 'Code', 'Gives', [['WELCOME20', '20% off the first 3 months'], ['YEARLY', '2 months free']], 'New coupon')}{small('Add-ons', 'add-on', 'Add-on', 'Price before VAT', [['Extra WhatsApp', 'NPR 750 a month'], ['Setup and data import', 'NPR 4,999 once']], 'New add-on')}</div>
    </>
  );
}
function Notices({ form }) {
  const [s, setS] = useState('All statuses'); const edit = (r) => form({ title: r ? 'Edit notice' : 'New notice', note: 'Shown in the top strip of the staff app.', save: r ? 'Save' : 'Publish notice', fields: [['Message', r?.id], ['Tone', ['Info', 'Celebration', 'Warning']], ['Link (optional)', ''], ['Starts (Nepal time)', '', 'datetime-local'], ['Ends (Nepal time)', '', 'datetime-local'], ['Who sees it', ['All tenants', 'Chosen tenants']]] });
  const rows = [['Happy New Year from Zennly', 'Celebration', 'Scheduled', 7, 9], ['Short maintenance tonight at 11 PM', 'Warning', 'Live', 0, 1], ['Online reschedule is here', 'Info', 'Ended', -12, -5]].map(([id, tone, state, a, b]) => ({ id, tone, state, a, b })).filter((r) => s === 'All statuses' || r.state === s);
  return <DataTable noun="notice" rows={rows} search={(r) => r.id} filters={<Filter label="Status" options={['All statuses', 'Live', 'Scheduled', 'Ended']} value={s} onChange={setS} />} button={<Button className="shrink-0" leadingIcon={RiAddLine} onClick={() => edit()}>New notice</Button>}
    cols={[{ label: 'Notice', w: 'w-[340px]', sort: (r) => r.id, cell: (r) => <Two a={r.id} b={`${r.tone} · All tenants`} /> }, { label: 'Starts', sort: (r) => r.a, cell: (r) => day(inDays(r.a)) }, { label: 'Ends', sort: (r) => r.b, cell: (r) => day(inDays(r.b)) }, { label: 'Status', cell: (r) => <Status s={r.state} /> }]} actions={(r) => [{ icon: RiEditLine, label: 'Edit', onClick: () => edit(r) }, { icon: RiStopCircleLine, label: 'End now' }]} />;
}
export function SettingsModal({ onClose }) {
  const [page, setPage] = useState('General');
  return (
    <Modal isOpen size="lg" aria-label="Settings" onOpenChange={(o) => !o && onClose()} className="max-h-[85dvh] sm:min-h-[320px] gap-0! py-0! sm:flex-row">
      <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-separator-border p-3 sm:w-52 sm:flex-col sm:border-e sm:border-b-0">{[['General', RiSettings3Line], ['Account', RiShieldUserLine], ['Businesses', RiStore2Line]].map(([k, Icon]) => <button key={k} type="button" onClick={() => setPage(k)} className={`flex shrink-0 cursor-pointer items-center gap-2 rounded-2lg px-2 py-2 text-body-medium ${k === page ? 'bg-accent-600/15 text-accent-600' : 'text-text-secondary hover:text-text-primary'}`}><Icon className="size-5" />{k}</button>)}</nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col"><div className="flex items-center justify-between px-5 pt-4 pb-2"><h2 className="text-title-2-medium text-text-primary">{page}</h2><CloseButton aria-label="Close settings" onClick={onClose} /></div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pt-2 pb-5">
          {page === 'General' && <SettingGroup label="Billing defaults" note="Used for new bills."><SettingRow title="Payment is due after" hint="Days from the day it is billed."><Input aria-label="Days" className="w-24" defaultValue="15" /></SettingRow><SettingRow title="Add 13% VAT to commission" hint="For new businesses."><Switch aria-label="VAT" /></SettingRow></SettingGroup>}
          {page === 'Account' && <SettingGroup label="Profile" note="Shown in the sidebar."><SettingRow title="Full name"><Input aria-label="Full name" className="w-48" defaultValue="Platform admin" /></SettingRow></SettingGroup>}
          {page === 'Businesses' && <SettingGroup label="What each business has">{BIZ.map((b) => <SettingRow key={b.id} title={b.name} hint={`${b.plan || 'No plan'} · ${b.rate}% commission`}><Status s={b.sub} /></SettingRow>)}</SettingGroup>}
        </div></div>
    </Modal>
  );
}
export const PAGES = { overview: Overview, businesses: Businesses, charges: Charges, payments: Payments, subscriptions: Subscriptions, invoices: Invoices, automation: Automation, reports: Reports, plans: Plans, notices: Notices };
export const ACCOUNT = [['payments', 'Payments', RiBankCardLine], ['plans', 'Plans', RiPriceTag3Line], ['notices', 'Notices', RiMailSendLine]];
export { readyToBill };
