// PREVIEW ONLY (dev builds): the whole staff profile, laid out like the customer profile preview (identity card + figures, then tabs).
// Every section of the real page (staff-detail: Overview, Profile, Services, Working hours, Pay, History) has its tab here, with sample data.
// No Supabase, not linked from the app. Nothing here ships until the layout is approved and wired to real data. The real staff page is untouched.
import React, { useState } from 'react';
import { Bar, BarChart, ResponsiveContainer, XAxis } from 'recharts';
import Button from 'components/ui/Button';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import { Checkbox } from 'components/base/checkbox/checkbox';
import { Switch } from 'components/base/switch/switch';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
import { CONTROL } from 'components/ui/control';

const TABS = [['overview', 'Overview'], ['profile', 'Profile'], ['services', 'Services'], ['hours', 'Working hours'], ['pay', 'Pay'], ['history', 'History']];
const DAYS = [['Mon', '9:00am – 7:00pm', '9h'], ['Tue', '9:00am – 7:00pm', '9h'], ['Wed', '9:00am – 7:00pm', '9h'], ['Thu', '9:00am – 7:00pm', '9h'], ['Fri', '9:00am – 7:00pm', '9h'], ['Sat', '10:00am – 5:00pm', '6h 30m'], ['Sun', 'Day off', '']];
const WEEK = [['Mon', 4], ['Tue', 6], ['Wed', 3], ['Thu', 7], ['Fri', 8], ['Sat', 9], ['Sun', 0]];
const TOP = [['Gel Manicure', 14], ['Brow Threading', 11], ['Lash Extensions', 8], ['Hair Spa', 4]];
const SHIFT = { start: 9, end: 19 };
const DAY_BLOCKS = [{ s: 'Gel Manicure', from: 10, to: 11, kind: 'done' }, { s: 'Brow Threading', from: 12.5, to: 13.25, kind: 'next' }, { s: 'Lash Extensions', from: 15, to: 17, kind: 'up' }];
const BREAKS = [{ n: 'Lunch', from: 13.5, to: 14.5 }];
const SERVICES = [
  { cat: 'Nails', items: [['Gel Manicure', '60 min', 'NPR 900', 14, true], ['Pedicure', '75 min', 'NPR 1,200', 3, true], ['Nail Art', '45 min', 'NPR 700', 0, false]] },
  { cat: 'Brows & Lashes', items: [['Brow Threading', '20 min', 'NPR 600', 11, true], ['Lash Extensions', '120 min', 'NPR 1,800', 8, true]] },
  { cat: 'Hair', items: [['Hair Spa', '60 min', 'NPR 2,000', 4, true], ['Haircut', '45 min', 'NPR 800', 0, false]] },
];
const CHANGES = [
  { t: 'Transferred to Thamel Studio', sub: '20 – 22 Dec · 3 days · “Cover for Sita”', by: 'Sami Admin', d: '15 Dec 2026', pill: 'Upcoming' },
  { t: 'Commission changed 10% → 12% on services', by: 'Sami Admin', d: '1 Dec 2026' },
  { t: 'Added to Lazimpat Studio', by: 'Sami Admin', d: '10 Oct 2026' },
];
const ATT_DAYS = Array.from({ length: 31 }, (_, i) => (i % 7 === 6 ? 'off' : i === 4 ? 'late' : i === 11 ? 'absent' : i > 16 ? 'none' : 'ok'));
const ATT_CLASS = { ok: 'bg-accent-500', late: 'bg-accent-300', absent: 'bg-error/70', off: 'bg-background-tertiary-default', none: 'border border-dashed border-border-button-default' };
const BOOKINGS = [
  { id: 'BK-20261217-0007', s: 'Gel Manicure', c: 'Walk-in', d: '17 Dec 2026', st: 'Confirmed', a: 'NPR 900' },
  { id: 'BK-20261213-0004', s: 'Brow Threading', c: 'Arjun Kumar', d: '13 Dec 2026', st: 'Completed', a: 'NPR 600' },
  { id: 'BK-20261211-0002', s: 'Lash Extensions', c: 'Aarya Pandit', d: '11 Dec 2026', st: 'Completed', a: 'NPR 1,800' },
  { id: 'BK-20261210-0001', s: 'Gel Manicure', c: 'Anju Rai', d: '10 Dec 2026', st: 'No show', a: 'NPR 0' },
];

const Card = ({ title, sub, action, children, className = '' }) => (
  <section className={`rounded-xl border border-border-button-default bg-background-primary-default overflow-hidden min-w-0 ${className}`}>
    <div className="min-h-12 px-4 py-2 flex items-center justify-between gap-3 border-b border-separator-border">
      <div className="min-w-0"><h2 className="text-body-medium text-text-primary">{title}</h2>{sub && <p className="text-caption-1-regular text-text-tertiary">{sub}</p>}</div>
      {action}
    </div>
    {children}
  </section>
);
const Row = ({ label, value, children }) => (
  <div className="px-4 py-3 flex items-center justify-between gap-3 border-t border-separator-border first:border-t-0 text-body-regular">
    <span className="text-text-secondary">{label}</span>{children || <span className="text-text-primary text-right truncate">{value}</span>}
  </div>
);
const Pill = ({ tone, children }) => (
  <span className={`h-6 rounded-full px-2 text-caption-1-medium inline-flex items-center whitespace-nowrap ${tone === 'ok' ? 'bg-accent-50 text-accent-700' : tone === 'bad' ? 'bg-error/10 text-text-error-primary' : 'bg-background-tertiary-default text-text-secondary'}`}>{children}</span>
);
const Tile = ({ label, value, hint, tone }) => (
  <div className="rounded-xl border border-border-button-default bg-background-primary-default px-4 py-3 min-w-0">
    <p className="text-body-regular text-text-secondary">{label}</p>
    <p className="text-title-2-medium text-text-primary whitespace-nowrap">{value}</p>
    <p className={`text-body-regular truncate ${tone === 'up' ? 'text-success' : 'text-text-secondary'}`}>{hint}</p>
  </div>
);
const Switcher = ({ label }) => (
  <div className="flex items-center rounded-lg border border-border-button-default bg-background-primary-default">
    <Button variant="ghost" size="sm" iconOnly iconName="ChevronLeft" aria-label="Previous" />
    <span className="px-2 text-body-medium whitespace-nowrap">{label}</span>
    <Button variant="ghost" size="sm" iconOnly iconName="ChevronRight" aria-label="Next" />
  </div>
);
const pct = (h) => `${((h - SHIFT.start) / (SHIFT.end - SHIFT.start)) * 100}%`;
const clock = (h) => { const m = Math.round((h % 1) * 60); const hh = Math.floor(h); return `${((hh + 11) % 12) + 1}:${String(m).padStart(2, '0')}${hh < 12 ? 'am' : 'pm'}`; };

// Today: the shift as a track (done / next / upcoming blocks, break hatched, now-line), like the real Overview.
const TodayTrack = () => (
  <Card title="Today" sub="3 bookings · 1 done · next at 12:30pm · 1h 45m free" action={<Pill tone="ok">Checked in 9:02am</Pill>}>
    <div className="p-4">
      <div className="relative h-16 rounded-xl border border-separator-border bg-background-secondary-default">
        {BREAKS.map((b) => <div key={b.n} className="absolute top-2 bottom-2 rounded-lg border border-dashed border-border-button-default px-2 py-1 text-caption-1-regular text-text-tertiary overflow-hidden" style={{ left: pct(b.from), width: `calc(${pct(b.to)} - ${pct(b.from)})` }}>{b.n}</div>)}
        {DAY_BLOCKS.map((b) => (
          <div key={b.s} className={`absolute top-2 bottom-2 rounded-lg px-2 py-1 text-caption-1-medium overflow-hidden whitespace-nowrap ${b.kind === 'next' ? 'bg-primary text-white' : b.kind === 'done' ? 'bg-accent-100 text-accent-700' : 'bg-background-primary-default border border-border-button-default text-text-primary'}`} style={{ left: pct(b.from), width: `calc(${pct(b.to)} - ${pct(b.from)} - 3px)` }}>
            <b className="block truncate">{b.s}</b><span className="block truncate opacity-80">{clock(b.from)}</span>
          </div>
        ))}
        <div className="absolute top-0 bottom-0 w-0.5 bg-error rounded-sm" style={{ left: pct(11.9) }}><i className="absolute -top-1 -left-[3px] size-2 rounded-full bg-error" /></div>
      </div>
      <div className="mt-1.5 flex justify-between text-caption-1-regular text-text-tertiary tabular-nums"><span>9:00</span><span>12</span><span>3</span><span>7:00</span></div>
    </div>
  </Card>
);

const Overview = () => (
  <div className="space-y-4">
    <TodayTrack />
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="This week" sub="52 h · breaks taken off" action={<Switcher label="14 – 20 Dec" />}>
        <div className="p-4 h-52">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={WEEK.map(([d, n]) => ({ d, n }))}><XAxis dataKey="d" tickLine={false} axisLine={false} /><Bar isAnimationActive={false} dataKey="n" radius={[6, 6, 6, 6]} fill="var(--color-accent-300)" /></BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <Card title="Most booked" sub="December">
        <ul className="p-4 space-y-3">{TOP.map(([n, c]) => (
          <li key={n} className="flex items-center gap-3 text-body-regular"><span className="w-36 truncate text-text-primary">{n}</span><span className="flex-1 h-1.5 rounded-full bg-background-tertiary-default overflow-hidden"><span className="block h-full rounded-full bg-accent-500" style={{ width: `${(c / TOP[0][1]) * 100}%` }} /></span><span className="w-6 text-right tabular-nums text-text-secondary">{c}</span></li>))}
        </ul>
      </Card>
    </div>
    <Card title="Recent bookings" action={<Button variant="ghost" size="sm">See on calendar</Button>}>
      <div className="px-4 h-9 hidden md:grid grid-cols-[1.3fr_1.2fr_1.1fr_1fr_110px_110px] gap-3 items-center bg-background-secondary-default border-b border-separator-border text-caption-1-medium text-text-tertiary"><span>Booking</span><span>Service</span><span>Customer</span><span>Date</span><span>Status</span><span className="text-right">Amount</span></div>
      {BOOKINGS.map((b) => (
        <div key={b.id} className="px-4 py-3 grid md:grid-cols-[1.3fr_1.2fr_1.1fr_1fr_110px_110px] gap-1 md:gap-3 items-center border-t border-separator-border first:border-t-0 text-body-regular">
          <span className="text-text-primary">{b.id}</span><span>{b.s}</span><span className="text-text-secondary">{b.c}</span><span className="text-text-secondary">{b.d}</span>
          <span><Pill tone={b.st === 'Completed' ? 'ok' : b.st === 'No show' ? 'bad' : 'neutral'}>{b.st}</Pill></span><span className="md:text-right tabular-nums">{b.a}</span>
        </div>
      ))}
    </Card>
  </div>
);

const Profile = () => (
  <div className="grid gap-4 lg:grid-cols-2">
    <Card title="Work" action={<Button variant="ghost" size="sm">Edit</Button>}>
      <Row label="Studio" value="Lazimpat Studio" />
      <Row label="Type" value="Service staff · can be booked" />
      <Row label="Position" value="Beautician" />
      <Row label="Specialties" value="Nails, Brows, Lashes" />
      <Row label="Transfer"><Button variant="secondary" size="sm">Transfer to studio…</Button></Row>
    </Card>
    <Card title="Basics & contact" sub="Only staff see this" action={<Button variant="ghost" size="sm">Edit</Button>}>
      <Row label="Gender" value="Female" /><Row label="Pronouns" value="She / her" />
      <Row label="Phone" value="+977 985-110-0001" /><Row label="Email" value="asha@samis.test" />
    </Card>
    <Card title="Online profile" sub="Shown to customers on the booking page" className="lg:col-span-2" action={<Button variant="ghost" size="sm">Edit</Button>}>
      <Row label="Show on online booking"><Switch aria-label="Show on online booking" defaultSelected /></Row>
      <Row label="Bio" value="Ten years in nails and brows. Loves detailed work." />
      <Row label="Rating" value="4.8 · 126 reviews" />
    </Card>
  </div>
);

const Services = () => {
  const [filter, setFilter] = useState('all');
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <input aria-label="Search services" placeholder="Search services" className={`${CONTROL} md:max-w-64`} />
        <SegmentedControl aria-label="Service filter" selectedKeys={[filter]} onSelectionChange={(k) => { const v = [...k][0]; if (v) setFilter(v); }}>
          <SegmentedControlItem id="all">All</SegmentedControlItem><SegmentedControlItem id="offered">Offered</SegmentedControlItem><SegmentedControlItem id="not">Not offered</SegmentedControlItem>
        </SegmentedControl>
        <span className="ml-auto text-caption-1-regular text-text-tertiary">Bookings in the last 90 days</span>
      </div>
      {SERVICES.map((c) => {
        const items = c.items.filter(([, , , , on]) => filter === 'all' || (filter === 'offered') === on);
        if (!items.length) return null;
        return (
          <Card key={c.cat} title={c.cat} sub={`${c.items.filter((i) => i[4]).length} of ${c.items.length} offered`} action={<Checkbox size="sm" aria-label={`Select all in ${c.cat}`} defaultSelected={c.items.every((i) => i[4])} />}>
            {items.map(([n, d, p, b, on]) => (
              <div key={n} className="px-4 py-3 flex items-center gap-3 border-t border-separator-border first:border-t-0 text-body-regular">
                <Checkbox size="sm" aria-label={n} defaultSelected={on} />
                <span className="flex-1 min-w-0 truncate text-text-primary">{n}</span>
                <span className="hidden sm:block w-20 text-text-secondary">{d}</span><span className="hidden sm:block w-24 text-text-secondary">{p}</span>
                <span className="w-8 text-right tabular-nums text-text-secondary">{b || '—'}</span>
              </div>
            ))}
          </Card>
        );
      })}
      <p className="text-caption-1-regular text-text-tertiary">Services open to everyone can only be changed from the Services page.</p>
    </div>
  );
};

const Hours = () => (
  <div className="grid gap-4 lg:grid-cols-2">
    <Card title="Weekly hours" sub="5 working days · breaks taken off" action={<Button variant="ghost" size="sm">Edit</Button>}>
      {DAYS.map(([d, h, t]) => <div key={d} className={`px-4 py-3 grid grid-cols-[56px_1fr_auto] gap-3 items-baseline border-t border-separator-border first:border-t-0 text-body-regular ${h === 'Day off' ? 'text-text-tertiary' : ''}`}><span className="text-text-primary">{d}</span><span>{h}</span><span className="tabular-nums text-text-secondary">{t}</span></div>)}
      <div className="px-4 py-3 flex justify-between border-t border-separator-border bg-background-secondary-default text-body-medium"><span>Total a week</span><span className="tabular-nums">52 h</span></div>
    </Card>
    <Card title="Date changes coming up" sub="Instead of the usual hours" action={<Button variant="ghost" size="sm" iconName="Plus">Add</Button>}>
      {[['20', 'Fri', 'Day off', 'Instead of 9:00am – 7:00pm'], ['25', 'Wed', '11:00am – 4:00pm', '5h that day, instead of the usual hours']].map(([n, w, t, s]) => (
        <div key={n} className="px-4 py-3 flex items-center gap-4 border-t border-separator-border first:border-t-0">
          <div className="w-11 text-center"><b className="block text-title-2-medium leading-tight">{n}</b><span className="text-caption-1-medium text-text-tertiary">DEC</span></div>
          <div className="min-w-0"><p className="text-body-medium text-text-primary">{w} · {t}</p><p className="text-caption-1-regular text-text-secondary">{s}</p></div>
        </div>
      ))}
    </Card>
  </div>
);

const Pay = () => (
  <div className="grid gap-4 lg:grid-cols-2">
    <Card title="Pay rates" sub="Salary is paid monthly in the pay run" action={<Button variant="ghost" size="sm">Edit</Button>}>
      <Row label="Monthly salary" value="NPR 28,000" />
      <Row label="Commission on services" value="12%" />
      <Row label="Commission on products" value="5%" />
    </Card>
    <Card title="Commission so far" sub="December" action={<Switcher label="December" />}>
      <Row label="Services" value="NPR 6,900" /><Row label="Products" value="NPR 1,500" /><Row label="Tips" value="NPR 700" />
      <div className="px-4 py-3 flex justify-between border-t border-separator-border bg-background-secondary-default text-body-medium"><span>Commission so far</span><span className="tabular-nums">NPR 8,400</span></div>
    </Card>
    <p className="lg:col-span-2 text-caption-1-regular text-text-tertiary">Salary and attendance deductions are not part of the commission total; Payroll applies them in the pay run.</p>
  </div>
);

const History = () => {
  const [filter, setFilter] = useState('all');
  return (
    <div className="space-y-4">
      <Card title="Attendance" sub="December · 17 on time · 1 late · 1 absent" action={<Switcher label="December" />}>
        <div className="p-4">
          <div className="grid grid-cols-[repeat(31,minmax(0,1fr))] gap-1 min-w-[520px] overflow-x-auto">{ATT_DAYS.map((t, i) => <span key={i} className={`aspect-square rounded-md ${ATT_CLASS[t]}`} />)}</div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-caption-1-regular text-text-secondary">
            {[['On time', 'ok'], ['Late', 'late'], ['Absent', 'absent'], ['Day off', 'off'], ['Nothing yet', 'none']].map(([n, k]) => <span key={k} className="flex items-center gap-1.5"><i className={`size-3 rounded-[3px] ${ATT_CLASS[k]}`} />{n}</span>)}
          </div>
        </div>
      </Card>
      <Card title="Changes" sub="To Asha's record, transfers and status, newest first" action={
        <SegmentedControl aria-label="History filter" selectedKeys={[filter]} onSelectionChange={(k) => { const v = [...k][0]; if (v) setFilter(v); }}>
          <SegmentedControlItem id="all">All</SegmentedControlItem><SegmentedControlItem id="transfers">Transfers</SegmentedControlItem><SegmentedControlItem id="pay">Pay</SegmentedControlItem>
        </SegmentedControl>}>
        {CHANGES.filter((c) => filter === 'all' || (filter === 'transfers' ? /Transfer/.test(c.t) : /Commission/.test(c.t))).map((c) => (
          <div key={c.t} className="px-4 py-3 flex items-start justify-between gap-3 border-t border-separator-border first:border-t-0">
            <div className="min-w-0">
              <p className="text-body-regular text-text-primary flex items-center gap-2 flex-wrap">{c.t}{c.pill && <Pill>{c.pill}</Pill>}</p>
              {c.sub && <p className="text-caption-1-regular text-text-secondary">{c.sub}</p>}
              <p className="text-caption-1-regular text-text-tertiary">Set by {c.by}</p>
            </div>
            <span className="text-caption-1-regular text-text-tertiary whitespace-nowrap">{c.d}</span>
          </div>
        ))}
        <p className="px-4 py-3 border-t border-separator-border text-caption-1-regular text-text-tertiary">History is recorded from 10 Oct 2026.</p>
      </Card>
    </div>
  );
};

const StaffProfilePreview = () => {
  const [tab, setTab] = useState('overview');
  return (
    <div className="min-h-screen bg-background p-4 md:p-8">
      <div className="mx-auto max-w-6xl space-y-4">
        <p className="text-caption-1-regular text-text-tertiary">Preview only · sample data · nothing here is saved</p>
        <Button variant="ghost" size="sm" iconName="ArrowLeft" className="-ml-2">Staff</Button>

        <section className="@container rounded-2xl border border-border-button-default bg-background-primary-default p-4 @3xl:p-5">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-4 min-w-0">
              <div className="size-14 shrink-0 rounded-full bg-accent-100 text-accent-700 text-headline-medium grid place-items-center">QA</div>
              <div className="min-w-0">
                <h1 className="text-title-2-medium text-text-primary flex items-center gap-2 flex-wrap">QC Demo Asha <Pill tone="ok">Active</Pill><Pill>Service staff</Pill></h1>
                <p className="text-body-regular text-text-secondary">Beautician · Lazimpat Studio · +977 985-110-0001</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button variant="primary" iconName="Calendar">See on calendar</Button>
              <Button variant="secondary">Edit</Button>
              <Button variant="secondary" iconOnly iconName="MoreVertical" aria-label="More actions" />
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 @3xl:grid-cols-4 gap-3">
            <Tile label="Bookings · December" value="39" hint="↑ 6 vs November" tone="up" />
            <Tile label="Service revenue" value="NPR 52,400" hint="avg NPR 1,340 / visit" />
            <Tile label="Commission" value="NPR 8,400" hint="Payroll's figure" />
            <Tile label="On time" value="86%" hint="21 shifts checked" />
          </div>
        </section>

        <Tabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k))} className="-ml-2.5 overflow-x-auto scrollbar-hide">
          <TabList aria-label="Staff sections">{TABS.map(([id, label]) => <Tab key={id} id={id}>{label}</Tab>)}</TabList>
        </Tabs>

        {tab === 'overview' && <Overview />}
        {tab === 'profile' && <Profile />}
        {tab === 'services' && <Services />}
        {tab === 'hours' && <Hours />}
        {tab === 'pay' && <Pay />}
        {tab === 'history' && <History />}
      </div>
    </div>
  );
};

export default StaffProfilePreview;
