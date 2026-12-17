// PREVIEW ONLY (dev builds): the whole customer profile (identity card, stats, activity, tabs and every tab's cards) with sample data.
// No Supabase, not linked from the app. Nothing here ships until the layout is approved and wired to real data.
import React, { useMemo, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, ResponsiveContainer, XAxis } from 'recharts';
import Button from 'components/ui/Button';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import { FileUpload } from 'components/base/file-upload/file-upload';
import { CONTROL } from 'components/ui/control';

const MONTHS = ['Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SPEND = [0, 1800, 4200, 3000, 3300];
const VISITS = [0, 1, 3, 2, 2];
const heat = Array.from({ length: 7 * 52 }, (_, i) => ((i * 37 + (i % 7) * 11) % 13 === 0 ? 3 : (i * 17) % 9 === 0 ? 2 : (i * 29) % 7 === 0 ? 1 : 0));
const HEAT_CLASS = ['bg-background-tertiary-default', 'bg-accent-100', 'bg-accent-300', 'bg-accent-500'];

const VISIT_ROWS = [
  { d: '13 Dec 2026', s: 'Brow Threading', who: 'Anju Rai', st: 'Completed', amt: 'NPR 600' },
  { d: '11 Dec 2026', s: 'Gel Manicure', who: 'Bimal Thapa', st: 'Completed', amt: 'NPR 900' },
  { d: '10 Dec 2026', s: 'Lash Extensions', who: 'Anju Rai', st: 'Confirmed', amt: 'NPR 1,800' },
];
const PAY_ROWS = [
  { d: '13 Dec 2026', m: 'Cash', bill: 'BK-20261213-0004', amt: 'NPR 600' },
  { d: '11 Dec 2026', m: 'Digital Wallet', bill: 'BK-20261211-0002', amt: 'NPR 900' },
];
const HISTORY = [
  { d: '13 Dec, 16:20', t: 'Booking BK-20261213-0004 completed' },
  { d: '11 Dec, 12:05', t: 'Paid NPR 900 by Digital Wallet' },
  { d: '10 Dec, 10:40', t: 'Customer created by Sami Admin' },
];

const Card = ({ title, action, children }) => (
  <section className="rounded-xl border border-border-button-default bg-background-primary-default overflow-hidden">
    <div className="h-12 px-4 flex items-center justify-between gap-3 border-b border-separator-border">
      <h2 className="text-body-medium text-text-primary">{title}</h2>
      {action}
    </div>
    {children}
  </section>
);
const Empty = ({ children }) => <p className="px-4 py-4 text-body-regular text-text-secondary">{children}</p>;
const Row = ({ children }) => <div className="px-4 py-3 flex items-center justify-between gap-3 border-t border-separator-border first:border-t-0 text-body-regular">{children}</div>;
const Pill = ({ children, tone = 'neutral' }) => (
  <span className={`h-6 rounded-full px-2 text-caption-1-medium inline-flex items-center ${tone === 'ok' ? 'bg-accent-50 text-accent-700' : 'bg-background-tertiary-default text-text-secondary'}`}>{children}</span>
);
const Tile = ({ label, value, hint }) => (
  <div className="rounded-xl border border-border-button-default bg-background-primary-default px-4 py-3 min-w-0">
    <p className="text-body-regular text-text-secondary">{label}</p>
    <p className="text-title-2-medium text-text-primary whitespace-nowrap">{value}</p>
    <p className="text-body-regular text-text-secondary truncate">{hint}</p>
  </div>
);
const ChartCard = ({ title, headline, children, action }) => (
  <section className="rounded-2xl border border-border-button-default bg-background-primary-default p-5">
    <div className="flex items-start justify-between gap-3">
      <div><p className="text-body-regular text-text-secondary">{title}</p><p className="text-headline-medium text-text-primary">{headline}</p></div>
      {action}
    </div>
    <div className="mt-4 h-40">{children}</div>
  </section>
);

const TABS = [['overview', 'Overview'], ['visits', 'Visits'], ['payments', 'Payments'], ['plans', 'Plans'], ['files', 'Files'], ['notes', 'Notes & history']];

const Overview = ({ bars, area }) => (
  <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
    <div className="space-y-4 min-w-0">
      <Card title="Next visit" action={<Button variant="ghost" size="sm">All visits →</Button>}><Empty>No upcoming booking</Empty></Card>
      <Card title="Recent visits" action={<Button variant="ghost" size="sm">All visits →</Button>}>
        {VISIT_ROWS.map((v) => <Row key={v.d}><span className="min-w-0 truncate"><span className="text-text-primary">{v.s}</span> <span className="text-text-secondary">· {v.who}</span></span><span className="shrink-0 text-text-secondary">{v.d}</span></Row>)}
      </Card>
      <ChartCard title="Visits" headline="8 visits"
        action={<div className="flex items-center rounded-lg border border-border-button-default bg-background-primary-default">
          <Button variant="ghost" size="sm" iconOnly iconName="ChevronLeft" aria-label="Previous period" />
          <span className="px-2 text-body-medium">December</span>
          <Button variant="ghost" size="sm" iconOnly iconName="ChevronRight" aria-label="Next period" />
        </div>}>
        <ResponsiveContainer width="100%" height="100%"><BarChart data={bars}><XAxis dataKey="m" tickLine={false} axisLine={false} /><Bar isAnimationActive={false} dataKey="visits" fill="var(--color-accent-300)" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer>
      </ChartCard>
      <ChartCard title="Spend" headline="NPR 12,300">
        <ResponsiveContainer width="100%" height="100%"><AreaChart data={area}><XAxis dataKey="m" tickLine={false} axisLine={false} /><Area isAnimationActive={false} dataKey="spend" type="monotone" stroke="var(--color-accent-500)" fill="var(--color-accent-100)" strokeWidth={2} /></AreaChart></ResponsiveContainer>
      </ChartCard>
    </div>
    <div className="space-y-4 min-w-0">
      <Card title="About" action={<Button variant="ghost" size="sm">Edit</Button>}>
        {[['Phone', '+977 985-110-8159'], ['Email', 'aarya@gmail.com'], ['Gender', 'female'], ['Birthday', '—']].map(([k, v]) => <Row key={k}><span className="text-text-secondary">{k}</span><span className="text-text-primary text-right break-all">{v}</span></Row>)}
      </Card>
      <Card title="Plans" action={<Button variant="ghost" size="sm">Open plans →</Button>}><Empty>No memberships, packages or vouchers.</Empty></Card>
      <Card title="Files"><Row><span className="text-text-secondary">Photos</span><span className="text-text-primary">0</span></Row><Row><span className="text-text-secondary">Documents</span><span className="text-text-primary">0</span></Row></Card>
    </div>
  </div>
);

const Visits = () => (
  <Card title="Visits" action={<Pill>{VISIT_ROWS.length} total</Pill>}>
    <div className="px-4 h-9 hidden md:grid grid-cols-[1fr_1fr_1fr_110px_110px] items-center bg-background-secondary-default border-b border-separator-border text-caption-1-medium text-text-tertiary"><span>Date</span><span>Service</span><span>Staff</span><span>Status</span><span className="text-right">Amount</span></div>
    {VISIT_ROWS.map((v) => (
      <div key={v.d} className="px-4 py-3 grid md:grid-cols-[1fr_1fr_1fr_110px_110px] gap-1 md:gap-3 items-center border-t border-separator-border first:border-t-0 text-body-regular">
        <span className="text-text-primary">{v.d}</span><span>{v.s}</span><span className="text-text-secondary">{v.who}</span><span><Pill tone={v.st === 'Completed' ? 'ok' : 'neutral'}>{v.st}</Pill></span><span className="md:text-right tabular-nums">{v.amt}</span>
      </div>
    ))}
  </Card>
);

const Payments = () => (
  <div className="space-y-4">
    <div className="grid grid-cols-2 md:grid-cols-3 gap-3"><Tile label="Paid to date" value="NPR 12,300" hint="After refunds" /><Tile label="Owed now" value="NPR 0" hint="Nothing owed" /><Tile label="Credit" value="NPR 0" hint="No wallet balance" /></div>
    <Card title="Payments" action={<Pill>{PAY_ROWS.length} total</Pill>}>
      <div className="px-4 h-9 hidden md:grid grid-cols-[1.2fr_1.4fr_1fr_110px] gap-3 items-center bg-background-secondary-default border-b border-separator-border text-caption-1-medium text-text-tertiary"><span>Method</span><span>Bill</span><span>Date</span><span className="text-right">Amount</span></div>
      {PAY_ROWS.map((p) => (
        <div key={p.bill} className="px-4 py-3 grid md:grid-cols-[1.2fr_1.4fr_1fr_110px] gap-1 md:gap-3 items-center border-t border-separator-border first:border-t-0 text-body-regular">
          <span className="text-text-primary">{p.m}</span><span className="text-text-secondary">{p.bill}</span><span className="text-text-secondary">{p.d}</span><span className="md:text-right tabular-nums text-text-primary">{p.amt}</span>
        </div>
      ))}
    </Card>
  </div>
);

const Plans = () => (
  <div className="grid gap-4 md:grid-cols-3">
    {[['Membership', 'No active membership', 'Sell membership'], ['Packages', 'No packages', 'Sell package'], ['Vouchers', 'No vouchers', 'Sell voucher']].map(([t, e, a]) => (
      <Card key={t} title={t}><Empty>{e}</Empty><div className="px-4 pb-4"><Button variant="secondary" iconName="Plus">{a}</Button></div></Card>
    ))}
  </div>
);

const Files = () => (
  <div className="grid gap-4 lg:grid-cols-2">
    <Card title="Photos"><div className="p-4"><FileUpload allowedExtensions={['jpg', 'jpeg', 'png', 'webp']} /></div></Card>
    <Card title="Documents"><div className="p-4"><FileUpload allowedExtensions={['pdf', 'jpg', 'png', 'xlsx']} /></div></Card>
  </div>
);

const Notes = () => (
  <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
    <Card title="Notes">
      <div className="p-4 space-y-3">
        <textarea aria-label="Add a note" rows={5} placeholder="Add a note about this customer…" className={`${CONTROL} h-auto py-2.5 resize-y`} />
        <Button disabled>Save</Button>
      </div>
    </Card>
    <Card title="History">
      {HISTORY.map((h) => <Row key={h.d}><span className="text-text-primary">{h.t}</span><span className="shrink-0 text-text-secondary">{h.d}</span></Row>)}
    </Card>
  </div>
);

const CustomerProfilePreview = () => {
  const [range, setRange] = useState('Weekly');
  const [tab, setTab] = useState('overview');
  const bars = useMemo(() => MONTHS.map((m, i) => ({ m, visits: VISITS[i] })), []);
  const area = useMemo(() => MONTHS.map((m, i) => ({ m, spend: SPEND[i] })), []);
  return (
    <div className="min-h-screen bg-background p-4 md:p-8">
      <div className="mx-auto max-w-6xl space-y-4">
        <p className="text-caption-1-regular text-text-tertiary">Preview only · sample data · nothing here is saved</p>
        <Button variant="ghost" size="sm" iconName="ArrowLeft" className="-ml-2">Customers</Button>

        <section className="@container rounded-2xl border border-border-button-default bg-background-primary-default p-4 @3xl:p-5">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-4 min-w-0">
              <div className="size-14 shrink-0 rounded-full bg-accent-100 text-accent-700 text-headline-medium grid place-items-center">AP</div>
              <div className="min-w-0">
                <h1 className="text-title-2-medium text-text-primary flex items-center gap-2 flex-wrap">Aarya Pandit <Pill tone="ok">New</Pill></h1>
                <p className="text-body-regular text-text-secondary">+977 985-110-8159 · aarya@gmail.com · Customer since 10 Dec 2026</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button variant="primary" iconName="Plus">New booking</Button>
              <Button variant="secondary">Edit</Button>
              <Button variant="secondary" iconOnly iconName="MoreVertical" aria-label="More actions" />
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 @3xl:grid-cols-4 gap-3">
            <Tile label="Owed now" value="NPR 0" hint="Nothing owed" />
            <Tile label="Upcoming" value="—" hint="Nothing booked" />
            <Tile label="Spent" value="NPR 12,300" hint="Paid to date, after refunds" />
            <Tile label="Visits" value="0" hint="No visits yet" />
          </div>
          <div className="mt-6 flex items-center justify-between">
            <p className="text-body-regular text-text-secondary">Visit activity</p>
            <div className="flex items-center gap-4 text-body-regular">
              {['Weekly', 'Monthly', 'Yearly'].map((r) => <button key={r} type="button" onClick={() => setRange(r)} className={r === range ? 'text-body-medium text-text-primary' : 'text-text-secondary hover:text-text-primary'}>{r}</button>)}
            </div>
          </div>
          <div className="mt-3 overflow-x-auto">
            <div className="min-w-[560px] grid grid-flow-col grid-rows-7 auto-cols-fr gap-[3px]" aria-label="Visits over the last 52 weeks">
              {heat.map((v, i) => <span key={i} className={`aspect-square rounded-[3px] ${HEAT_CLASS[v]}`} />)}
            </div>
          </div>
        </section>

        <Tabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k))} className="-ml-2.5 overflow-x-auto scrollbar-hide">
          <TabList aria-label="Customer sections">{TABS.map(([id, label]) => <Tab key={id} id={id}>{label}</Tab>)}</TabList>
        </Tabs>

        {tab === 'overview' && <Overview bars={bars} area={area} />}
        {tab === 'visits' && <Visits />}
        {tab === 'payments' && <Payments />}
        {tab === 'plans' && <Plans />}
        {tab === 'files' && <Files />}
        {tab === 'notes' && <Notes />}
      </div>
    </div>
  );
};

export default CustomerProfilePreview;
