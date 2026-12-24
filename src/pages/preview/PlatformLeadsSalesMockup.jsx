// MOCKUP, sample data only: nothing is read from or written to any database. Same shell and components as PlatformApp.jsx.
// Open http://localhost:4028/platform-mockup.html (dev server only; nothing in the app links to it).
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, useNavigate, useSearchParams } from 'react-router-dom';
import { ResponsiveContainer, Sankey, RadialBarChart, RadialBar, PolarAngleAxis } from 'recharts';
import {
  RiDashboardLine, RiStore2Line, RiUserAddLine, RiCalculatorLine, RiReceiptLine, RiRepeatLine, RiFileTextLine, RiMailSendLine, RiSettings3Line, RiHome5Line, RiSparklingLine, RiMenuLine,
  RiNotification3Line, RiAddLine, RiSearchLine, RiUserLine, RiPhoneLine, RiMailLine, RiShoppingBag3Line, RiPercentLine, RiBankCardLine, RiTrophyLine, RiCompass3Line, RiChat3Line, RiInbox2Line, RiArrowUpSLine, RiLogoutBoxRLine, RiSunLine, RiMoonLine, RiShieldUserLine, RiEyeLine,
} from '@remixicon/react';
import '../../styles/tailwind.css';
import '../../styles/index.css';
import { AppSidebar } from 'components/application/dashboard/dashboard-sidebar';
import { NotificationCenter } from 'components/application/notification-center/notification-center';
import { Breadcrumb, BreadcrumbItem } from 'components/base/breadcrumb/breadcrumb';
import { Button } from 'components/base/buttons/button';
import { Input } from 'components/base/input/input';
import { Chip } from 'components/base/badges/chip';
import { Avatar } from 'components/base/avatar/avatar';
import { Select, SelectItem } from 'components/base/select/select';
import { Dropdown, DropdownTrigger, DropdownPopover, DropdownGroup, DropdownItem, DropdownDivider } from 'components/base/dropdown/dropdown';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
import PeriodPicker, { usePeriod } from 'components/ui/PeriodPicker';
import BrandMark from 'components/ui/BrandMark';
import { Stats, stat, Two } from 'pages/platform/components/kit';
import AssistantView from 'components/ui/AIAssistant/AssistantView';
import PlatformInbox from 'pages/platform/PlatformInbox';
import BillModal from './platform-mock/BillModal';
import AddBusiness from './platform-mock/AddBusiness';
import DataTable, { Filter } from 'pages/platform/components/DataTable';
import { ACCOUNT, Business, FormDrawer, InvoicePanel, Money, PAGES, SettingsModal, Status, SubPanel, Who, businessForm } from './platform-mock/pages';
import { BIZ, CHARGES, KEYS, PAYMENTS, TYPES, feeOf, monthName, monthSum, n, readyToBill, sum as add } from './platform-mock/data';

const NAV = [
  ['overview', 'Overview', RiDashboardLine], ['businesses', 'Businesses', RiStore2Line], ['leads', 'New leads', RiUserAddLine], ['commission', 'Sales and commission', RiCalculatorLine], ['charges', 'Charges', RiReceiptLine], ['subscriptions', 'Subscriptions', RiRepeatLine], ['invoices', 'Invoices', RiFileTextLine], ['automation', 'Automatic billing', RiMailSendLine], ['reports', 'Reports', RiCalculatorLine],
].map(([key, label, icon]) => ({ key, label, icon, href: `/platform-mockup.html?screen=${key}` }));

// ---------- sample leads ----------
const STAGES = ['New', 'Contacted', 'Demo', 'Won', 'Lost'];
const STAGE_COLOR = { New: 'blue', Contacted: 'yellow', Demo: 'cyan', Won: 'lime', Lost: 'neutral' };
const FORMS = ['List your business', 'Book a demo', 'Free trial', 'Contact us', 'Added by hand'];
const CHANNEL = { 'List your business': 'AI assistant', 'Book a demo': 'Website form', 'Free trial': 'Website form', 'Contact us': 'Website form' };
const PAGE = { 'List your business': '/assistant', 'Book a demo': '/businesses/demo', 'Free trial': '/businesses/pricing', 'Contact us': '/businesses/contact' };
const lead = (id, business, type, name, phone, form, heard, stage, when, more = {}) => ({ id, business, type, name, phone, email: `${name.split(' ')[0].toLowerCase()}@example.com`, form, heard, stage, when, channel: CHANNEL[form], page: PAGE[form], notes: [], answers: [], unread: stage === 'New', ...more });
const LEADS = [
  lead('1', 'Lotus Spa', 'Spa & Wellness', 'Sita Sharma', '980-0000001', 'List your business', 'Instagram', 'New', 'Today, 10:42', { answers: [['Where is it?', 'Jhamsikhel, Lalitpur'], ['Branches', '2–5'], ['Anything we should know?', 'We want online booking before New Year.']] }),
  lead('2', 'Glow Beauty Clinic', 'Beauty Clinic', 'Anita Rai', '980-0000002', 'Book a demo', 'Google', 'New', 'Today, 09:15', { answers: [['Number of branches', '1'], ['Biggest operational challenge', 'Too many no-shows']] }),
  lead('3', 'Himal Fitness', 'Gym / Fitness Studio', 'Bikash Thapa', '980-0000003', 'Contact us', 'Not known', 'New', 'Yesterday', { answers: [['Topic', 'Pricing'], ['Message', 'Do you have a yearly plan for three branches?']] }),
  lead('4', 'Urban Cuts', 'Barbershop', 'Ramesh KC', '980-0000004', 'Free trial', 'Facebook', 'Contacted', '22 Dec', { also: 'Contact us', answers: [['What do you want to see first?', 'Bookings & front desk'], ['How do you take bookings today?', 'Phone / messages']], notes: ['Called. Wants a demo on Sunday.'] }),
  lead('5', 'Nail Story', 'Hair & Nail Salon', 'Priya Gurung', '980-0000005', 'List your business', 'Referral', 'Contacted', '21 Dec', { answers: [['Where is it?', 'Lakeside, Pokhara'], ['Branches', '1']] }),
  lead('6', 'Calm Physio', 'Physiotherapy Clinic', 'Dr. Nima Lama', '980-0000006', 'Book a demo', 'Google', 'Demo', '20 Dec', { answers: [['Number of branches', '2–5']] }),
  lead('7', 'Serene Yoga', 'Yoga & Pilates', 'Maya Shrestha', '980-0000007', 'Added by hand', 'Referral', 'Demo', '18 Dec', { channel: 'Phone call', page: null }),
  lead('8', 'Bliss Bridal', 'Bridal & Makeup', 'Kriti Joshi', '980-0000008', 'List your business', 'Instagram', 'Won', '15 Dec', { answers: [['Where is it?', 'New Road, Kathmandu'], ['Branches', '1']] }),
  lead('9', 'Ink House', 'Tattoo Studio', 'Suman Magar', '980-0000009', 'Free trial', 'Instagram', 'Lost', '12 Dec', { notes: ['Chose another system.'] }),
];
const initialsOf = (s) => s.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const Stage = ({ s }) => <Chip variant="caption" color={STAGE_COLOR[s]}>{s}</Chip>;
const Source = ({ l }) => <span className="flex flex-wrap items-center gap-1"><Chip variant="caption" color="soft">{l.form}</Chip>{l.also && <Chip variant="caption" color="soft">{l.also}</Chip>}</span>;
const Fact = ({ icon: I, children }) => <span className="flex min-w-0 items-center gap-1.5 text-caption-1-regular text-text-secondary"><I className="size-3.5 shrink-0 text-text-tertiary" aria-hidden /><span className="truncate">{children}</span></span>;
const Pick = ({ label, options, value, onChange, className = 'w-44', ...p }) => (
  <Select aria-label={p['aria-label'] || label} label={label} className={className} {...(onChange ? { selectedKey: value, onSelectionChange: onChange } : { defaultSelectedKey: options[0] })}>
    {options.map((o) => <SelectItem key={o} id={o} textValue={o}>{o}</SelectItem>)}
  </Select>
);
const Toggle = ({ label, value, options, onChange }) => (
  <SegmentedControl aria-label={label} selectedKeys={[value]} onSelectionChange={(k) => { const v = [...k][0]; if (v) onChange(String(v)); }}>
    {options.map((o) => <SegmentedControlItem key={o} id={o}>{o}</SegmentedControlItem>)}
  </SegmentedControl>
);
// The grey BoardUI chart card frame (same as RevenueChartCard).
const ChartCard = ({ title, value, chip, className = '', children }) => (
  <section className={`flex min-w-0 flex-col gap-4 rounded-2xl bg-background-secondary-default p-4 ${className}`}>
    <div><h2 className="text-body-medium text-text-secondary">{title}</h2><p className="flex items-center gap-2 text-title-1-medium text-text-primary">{value}{chip && <Chip color="lime">{chip}</Chip>}</p></div>
    {children}
  </section>
);
const Bars = ({ rows, max = Math.max(...rows.map((r) => r.value), 1) }) => (
  <ul className="flex flex-col gap-3">{rows.map((r) => (
    <li key={r.label}>
      <div className="flex justify-between gap-3 pb-1 text-body-regular"><span className="text-text-primary">{r.label}</span><span className="tabular-nums text-text-secondary">{r.note}</span></div>
      <div className="h-2 rounded-full bg-background-tertiary-default"><div className="h-2 rounded-full bg-accent-500" style={{ width: `${(r.value / max) * 100}%` }} /></div>
    </li>))}
  </ul>
);

function LeadCard({ l, onOpen }) {
  return (
    <button type="button" onClick={() => onOpen(l.id)} className="flex w-full flex-col gap-3 rounded-2xl border border-separator-border bg-background-primary-default p-3 text-start shadow-xs hover:border-border-button-default">
      <span className="flex items-start gap-2.5">
        <Avatar size="sm" color={l.stage === 'Won' ? 'lime' : 'neutral'} initials={initialsOf(l.business)} />
        <span className="min-w-0 flex-1"><span className="line-clamp-2 text-body-medium text-text-primary">{l.business}</span><span className="block truncate text-caption-1-regular text-text-tertiary">{l.type}</span></span>
      </span>
      <span className="flex flex-col gap-1.5"><Fact icon={RiUserLine}>{l.name}</Fact><Fact icon={RiPhoneLine}>{l.phone}</Fact><Source l={l} /></span>
      <span className="flex items-center justify-between gap-2 border-t border-separator-border pt-2.5"><Fact icon={RiCompass3Line}>{l.heard}</Fact><span className="shrink-0 text-caption-1-regular text-text-tertiary">{l.when}</span></span>
    </button>
  );
}

function Leads({ leads, open, add }) {
  const [view, setView] = useState('Board');
  const [q, setQ] = useState(''); const [src, setSrc] = useState('All sources'); const [heard, setHeard] = useState('Heard from: all');
  const heardList = [...new Set(leads.map((l) => l.heard))];
  const shown = leads.filter((l) => `${l.business} ${l.name} ${l.phone} ${l.email}`.toLowerCase().includes(q.trim().toLowerCase()) && (src === 'All sources' || l.form === src || l.also === src) && (heard === 'Heard from: all' || l.heard === heard));
  const count = (f) => leads.filter(f).length;
  const group = (key, names) => names.map((label) => { const all = leads.filter((l) => l[key] === label); const won = all.filter((l) => l.stage === 'Won').length; return { label, value: all.length, note: `${all.length}${won ? ` · ${won} won` : ''}` }; }).filter((r) => r.value).sort((a, b) => b.value - a.value);
  const forms = group('form', FORMS); const heards = group('heard', heardList);
  return (
    <>
      <Stats stats={[stat(RiUserAddLine, 'New', String(count((l) => l.stage === 'New')), 'To call', 'lime'), stat(RiPhoneLine, 'Contacted', String(count((l) => l.stage === 'Contacted' || l.stage === 'Demo')), 'In progress'),
        stat(RiTrophyLine, 'Won', String(count((l) => l.stage === 'Won')), 'This month', 'lime'), stat(RiCompass3Line, 'Top source', forms[0]?.label || '—', String(forms[0]?.value || 0))]} />
      <div className="grid gap-3 lg:grid-cols-2">
        <ChartCard title="Leads by form" value={`${leads.length} leads`}><Bars rows={forms} /></ChartCard>
        <ChartCard title="Heard about us from" value={heards[0]?.label}><Bars rows={heards} /></ChartCard>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Toggle label="View" value={view} options={['Board', 'List']} onChange={setView} />
        <div className="flex flex-wrap items-center gap-2">
          <Pick aria-label="Source" options={['All sources', ...FORMS]} value={src} onChange={setSrc} className="w-48" />
          <Pick aria-label="Heard from" options={['Heard from: all', ...heardList]} value={heard} onChange={setHeard} className="w-44" />
          <Input aria-label="Search leads" placeholder="Search" leadingIcon={RiSearchLine} className="w-56" value={q} onChange={setQ} />
          <Button leadingIcon={RiAddLine} onClick={add}>Add lead</Button>
        </div>
      </div>
      {view === 'Board' ? (
        <div className="flex gap-3 overflow-x-auto pb-2">{STAGES.map((s) => { const col = shown.filter((l) => l.stage === s); return (
          <section key={s} aria-label={s} className="flex min-w-[200px] flex-1 flex-col gap-2 rounded-2xl bg-background-secondary-default p-2">
            <p className="flex items-center justify-between px-1 pt-1"><Stage s={s} /><span className="text-caption-1-medium text-text-tertiary">{col.length}</span></p>
            {col.map((l) => <LeadCard key={l.id} l={l} onOpen={open} />)}
            {!col.length && <p className="rounded-2xl border border-dashed border-separator-border py-6 text-center text-caption-1-regular text-text-tertiary">No lead here</p>}
          </section>); })}
        </div>
      ) : (
        <DataTable noun="lead" rows={shown} onOpen={(l) => open(l.id)} actions={(l) => [{ icon: RiEyeLine, label: 'Open lead', onClick: () => open(l.id) }, { icon: RiPhoneLine, label: 'Call' }, { icon: RiMailLine, label: 'Email' }]}
          cols={[{ label: 'Business', w: 'w-[230px]', sort: (l) => l.business, cell: (l) => <Who b={{ name: l.business }} sub={l.type} /> }, { label: 'Contact', cell: (l) => <Two a={l.name} b={l.phone} /> }, { label: 'Source', sort: (l) => l.form, cell: (l) => <Two a={l.also ? `${l.form} +1` : l.form} b={l.channel} /> }, { label: 'Heard from', sort: (l) => l.heard, cell: (l) => l.heard }, { label: 'Stage', cell: (l) => <Chip color={STAGE_COLOR[l.stage]}>{l.stage}</Chip> }, { label: 'Received', cell: (l) => l.when }]} />
      )}
    </>
  );
}

const Box = ({ title, rows, children }) => (
  <section className="flex flex-col rounded-2xl border border-separator-border px-4 py-3">
    <h3 className="pb-1 text-body-medium text-text-primary">{title}</h3>
    {rows && <dl className="flex flex-col divide-y divide-separator-border">{rows.map(([k, v]) => <div key={k} className="grid grid-cols-[2fr_3fr] gap-3 py-2"><dt className="text-body-regular text-text-tertiary">{k}</dt><dd className="break-words text-body-regular text-text-primary">{v}</dd></div>)}</dl>}
    {children}
  </section>
);
function LeadPanel({ l, change, onClose, create }) {
  const [note, setNote] = useState('');
  return (
    <Drawer isOpen onOpenChange={(o) => !o && onClose()} size="lg" placement="end" aria-label={l.business}>
      <DrawerHeader title={l.business} description={`${l.form} · received ${l.when}`} />
      <DrawerBody className="flex flex-col gap-3">
        <div className="flex items-center gap-3 rounded-2xl bg-background-secondary-default p-3">
          <Avatar size="lg" color="lime" initials={initialsOf(l.business)} />
          <div className="min-w-0 flex-1"><p className="truncate text-body-medium text-text-primary">{l.name}</p><p className="truncate text-caption-1-regular text-text-secondary">{l.phone}</p></div>
          <Button variant="secondary" size="small" iconOnly leadingIcon={RiPhoneLine} aria-label="Call" /><Button variant="secondary" size="small" iconOnly leadingIcon={RiMailLine} aria-label="Email" />
        </div>
        <div className="shrink-0 overflow-x-auto"><Toggle label="Stage" value={l.stage} options={STAGES} onChange={(stage) => change(l.id, { stage })} /></div>
        <Box title="Where they came from" rows={[['Form', l.also ? `${l.form}, then ${l.also}` : l.form], ['Channel', l.channel], ['Page', l.page || 'None, added by us'], ['Heard from', l.heard]]} />
        <Box title="Their answers" rows={[['Business type', l.type], ['Email', l.email], ...l.answers]} />
        <Box title="Notes">
          <form className="flex gap-2 py-1" onSubmit={(e) => { e.preventDefault(); if (note.trim()) { change(l.id, { notes: [note.trim(), ...l.notes] }); setNote(''); } }}>
            <Input aria-label="Add a note" placeholder="Add a note" className="min-w-0 flex-1" value={note} onChange={setNote} /><Button type="submit" variant="secondary">Add</Button>
          </form>
          {l.notes.map((t, i) => <p key={i} className="mt-2 rounded-xl bg-background-secondary-default px-3 py-2 text-body-regular text-text-primary">{t}</p>)}
        </Box>
      </DrawerBody>
      {l.stage === 'Won' && <DrawerFooter><Button leadingIcon={RiStore2Line} onClick={create}>Create business</Button></DrawerFooter>}
    </Drawer>
  );
}
function AddLead({ onClose, onSave }) {
  const [f, setF] = useState({ business: '', name: '', phone: '', channel: 'Phone call', heard: 'Referral' });
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Drawer isOpen onOpenChange={(o) => !o && onClose()} aria-label="Add lead">
      <DrawerHeader title="Add lead" description="For a call, a walk-in or a referral." />
      <DrawerBody className="space-y-3">
        <Input label="Business name" isRequired value={f.business} onChange={set('business')} /><Input label="Contact name" isRequired value={f.name} onChange={set('name')} /><Input label="Phone" isRequired value={f.phone} onChange={set('phone')} />
        <Pick label="How they reached us" className="w-full" options={['Phone call', 'Walk-in', 'Email', 'Event']} value={f.channel} onChange={set('channel')} />
        <Pick label="Heard about us from" className="w-full" options={['Referral', 'Google', 'Instagram', 'Facebook', 'Not known']} value={f.heard} onChange={set('heard')} />
      </DrawerBody>
      <DrawerFooter><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!f.business.trim() || !f.name.trim() || !f.phone.trim()} onClick={() => onSave(f)}>Save lead</Button></DrawerFooter>
    </Drawer>
  );
}
// ---------- sample sales ----------
const COLORS = ['var(--color-chart-1)', 'var(--color-chart-2)', 'var(--color-chart-3)', 'var(--color-accent-500)'];
const Node = ({ x, y, width, height, index, payload }) => { const left = index < TYPES.length; return (
  <g><rect x={x} y={y} width={width} height={Math.max(height, 2)} rx={4} fill={left ? COLORS[index] : 'var(--color-text-tertiary)'} />
    <text x={left ? x - 8 : x + width + 8} y={y + height / 2 - 2} textAnchor={left ? 'end' : 'start'} className="fill-text-primary text-caption-1-medium">{payload.name}</text>
    <text x={left ? x - 8 : x + width + 8} y={y + height / 2 + 12} textAnchor={left ? 'end' : 'start'} className="fill-text-tertiary text-caption-1-regular">{n(payload.value)}</text></g>); };
const Flow = ({ sourceX, targetX, sourceY, targetY, sourceControlX, targetControlX, linkWidth, payload }) => (
  <path d={`M${sourceX},${sourceY}C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`} fill="none" stroke={COLORS[TYPES.indexOf(payload.source.name)]} strokeWidth={Math.max(linkWidth, 1)} strokeOpacity={0.28} />
);
const RANKED = [...BIZ].sort((x, y) => add(KEYS, (m) => monthSum(y, m)) - add(KEYS, (m) => monthSum(x, m)));
function Sales({ form, go }) {
  const period = usePeriod('annually');
  const [type, setType] = useState('All types'); const [state, setState] = useState('All statuses');
  const months = KEYS.filter((m) => m >= period.from.slice(0, 7) && m <= period.to.slice(0, 7));
  const by = (b, t) => add(months, (m) => b.months[m][t]);
  const total = (b) => add(months, (m) => monthSum(b, m)); const fee = (b) => add(months, (m) => feeOf(b, m));
  const all = add(BIZ, total); const earned = add(BIZ, fee); const got = add(PAYMENTS.filter((p) => period.includes(p.date)), (p) => p.amount); const owed = add(CHARGES, (c) => c.left); const late = add(CHARGES.filter((c) => c.late), (c) => c.left);
  const statusOf = (b) => (readyToBill.includes(b) ? 'Ready to bill' : 'Billed');
  const rows = BIZ.filter((b) => (type === 'All types' || b.type === type) && (state === 'All statuses' || statusOf(b) === state));
  // The four biggest businesses by name, the rest as one band, so the flow stays readable with many businesses.
  const ends = [...RANKED.slice(0, 4).map((b) => [b.name, [b]]), [`${RANKED.length - 4} others`, RANKED.slice(4)]];
  const flow = { nodes: [...TYPES, ...ends.map(([name]) => name)].map((name) => ({ name })), links: TYPES.flatMap((_, t) => ends.map(([, list], i) => ({ source: t, target: TYPES.length + i, value: add(list, (b) => by(b, t)) }))).filter((l) => l.value > 0) };
  const rings = TYPES.map((name, t) => ({ name, value: all ? (add(BIZ, (b) => by(b, t)) / all) * 100 : 0, fill: COLORS[t] }));
  const heat = RANKED.slice(0, 6); const top = Math.max(...heat.flatMap((b) => KEYS.map((m) => monthSum(b, m))));
  return (
    <>
      <PeriodPicker period={period}><Button onClick={() => form({ bill: readyToBill, month: KEYS[10] })}>{`Bill all ready (${readyToBill.length})`}</Button></PeriodPicker>
      <Stats stats={[stat(RiShoppingBag3Line, 'Total sales', n(all), `${months.length} mo`), stat(RiPercentLine, 'Our commission', n(earned), `${months.length} mo`, 'lime'), stat(RiBankCardLine, 'Collected', n(got), `${months.length} mo`, 'lime'), stat(RiReceiptLine, 'Still owed', n(owed), 'Today', 'rose')]} />
      <ChartCard title="Sales flow" value={n(all)}>
        <div className="overflow-x-auto"><div className="h-[340px] min-w-[640px]">
          {flow.links.length > 0 && <ResponsiveContainer width="100%" height="100%"><Sankey key={months.join()} data={flow} node={<Node />} link={<Flow />} nodeWidth={12} nodePadding={22} iterations={0} margin={{ top: 10, bottom: 10, left: 110, right: 130 }} /></ResponsiveContainer>}
        </div></div>
        <div className="flex justify-between text-caption-1-medium text-text-tertiary"><span>What was sold</span><span>Which business</span></div>
      </ChartCard>
      <div className="grid gap-3 xl:grid-cols-3">
        <ChartCard title="Sales by type" value={`${Math.round(rings[0].value)}% services`}>
          <div className="h-[190px]"><ResponsiveContainer width="100%" height="100%"><RadialBarChart data={[...rings].reverse()} innerRadius="40%" outerRadius="100%" startAngle={90} endAngle={-270} barSize={9}><PolarAngleAxis type="number" domain={[0, 100]} tick={false} axisLine={false} /><RadialBar isAnimationActive={false} dataKey="value" cornerRadius={6} background={{ fill: 'var(--color-chart-track)' }} /></RadialBarChart></ResponsiveContainer></div>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1">{rings.map((r) => <li key={r.name} className="flex items-center gap-2 text-body-regular text-text-secondary"><span className="size-2.5 shrink-0 rounded-sm" style={{ background: r.fill }} />{r.name}<span className="ml-auto tabular-nums text-text-primary">{Math.round(r.value)}%</span></li>)}</ul>
        </ChartCard>
        <ChartCard title="Money status" value={n(earned)}><Bars max={earned || 1} rows={[['Commission', earned], ['Collected', got], ['Still owed', owed], ['Overdue', late]].map(([l, v]) => ({ label: l, value: v, note: n(v) }))} /></ChartCard>
        <ChartCard title="Sales by month, last 12 months" value={n(add(BIZ, (b) => add(KEYS, (m) => monthSum(b, m))))}>
          <div className="flex flex-col gap-1.5">
            {heat.map((b) => <div key={b.name} className="flex items-center gap-1"><span className="w-24 shrink-0 truncate text-caption-1-medium text-text-tertiary">{b.name}</span>
              {KEYS.map((m) => <span key={m} title={`${b.name}, ${monthName(m)}: ${n(monthSum(b, m))}`} className="h-7 min-w-0 flex-1 rounded-md" style={{ background: `color-mix(in srgb, var(--color-accent-500) ${Math.round(12 + (monthSum(b, m) / top) * 88)}%, white)` }} />)}</div>)}
            <div className="flex gap-1"><span className="w-24 shrink-0" />{KEYS.map((m, i) => <span key={m} className="min-w-0 flex-1 text-center text-caption-2-medium text-text-tertiary">{i % 2 ? '' : monthName(m, 'short').slice(0, 3)}</span>)}</div>
          </div>
        </ChartCard>
      </div>
      <DataTable noun="business" plural="businesses" rows={rows} search={(b) => b.name} onOpen={(b) => go('business', b.id)}
        filters={<><Filter label="Type" options={['All types', 'Spa', 'Salon', 'Beauty', 'Cleaning']} value={type} onChange={setType} /><Filter label="Status" options={['All statuses', 'Ready to bill', 'Billed']} value={state} onChange={setState} /></>}
        cols={[{ label: 'Business', w: 'w-[210px]', sort: (b) => b.name, cell: (b) => <Who b={b} sub={`${b.type} · ${b.rate}%`} /> }, ...TYPES.map((t, i) => ({ label: t, sort: (b) => by(b, i), cell: (b) => Math.round(by(b, i)).toLocaleString('en-IN') })), { label: 'Total (NPR)', sort: total, cell: (b) => Math.round(total(b)).toLocaleString('en-IN') }, { label: 'Commission', sort: fee, cell: (b) => <Money v={fee(b)} /> }, { label: 'Status', cell: (b) => (statusOf(b) === 'Billed' ? <Status s="Billed" /> : <Button size="small" variant="secondary" onClick={() => form({ bill: [b], month: KEYS[10] })}>Bill now</Button>) }]} />
    </>
  );
}

// ---------- bell ----------
function Bell({ leads, open }) {
  const [isOpen, setOpen] = useState(false);
  const fresh = leads.filter((l) => l.unread);
  const notes = [...leads.slice(0, 5).map((l) => ({ id: l.id, category: 'activity', group: l.when.startsWith('Today') ? 'Today' : 'Earlier', icon: l.channel === 'AI assistant' ? RiChat3Line : RiUserAddLine, status: 'success', title: `New lead: ${l.business}`, description: `${l.form} · ${l.channel} · ${l.heard}`, timestamp: l.when, unread: l.unread, actions: [{ id: 'open', label: 'Open lead' }] })),
    { id: 'bill', category: 'activity', group: 'Earlier', status: 'error', title: 'Sample Spa is past due', description: 'NPR 18,400 is late.', timestamp: '20 Dec', unread: false }];
  return (
    <Dropdown isOpen={isOpen} onOpenChange={setOpen}>
      <DropdownTrigger aria-label={`Notifications, ${fresh.length} unread`} className="ml-auto flex items-center gap-1 rounded-2lg p-2 hover:bg-background-secondary-hover"><RiNotification3Line className="size-5 text-foreground-icon-secondary" />{fresh.length > 0 && <Chip color="rose">{fresh.length}</Chip>}</DropdownTrigger>
      <DropdownPopover aria-label="Notifications" placement="bottom end" className="z-popover w-[min(400px,calc(100vw-24px))]! max-w-none! overflow-hidden p-0!">
        <NotificationCenter className="max-w-none rounded-none border-0 shadow-none" key={fresh.map((l) => l.id).join()} notifications={notes} onAction={(id) => { setOpen(false); open(id); }} />
      </DropdownPopover>
    </Dropdown>
  );
}

const ASK = ['Who owes money?', 'Commission last month', 'Closed businesses'];
function Account({ collapsed, go, settings }) {
  const [isOpen, setOpen] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem('mock-theme') === 'dark');
  useEffect(() => { document.documentElement.classList.toggle('dark', dark); localStorage.setItem('mock-theme', dark ? 'dark' : 'light'); }, [dark]);
  const item = (Icon, text, run) => <DropdownItem key={text} onSelect={() => { setOpen(false); run?.(); }}><Icon className="size-5 shrink-0 text-foreground-icon-secondary" />{text}</DropdownItem>;
  return (
    <Dropdown isOpen={isOpen} onOpenChange={setOpen}>
      <DropdownTrigger aria-label="Account menu" className="flex w-full items-center gap-2 rounded-2lg p-2 hover:bg-background-secondary-hover"><Avatar size="sm" initials="PL" />{!collapsed && <><span className="min-w-0 flex-1 text-left"><Two a="Platform admin" b="admin@example.com" /></span><RiArrowUpSLine className="size-5 shrink-0 text-foreground-icon-secondary" /></>}</DropdownTrigger>
      <DropdownPopover aria-label="Account" placement={window.innerWidth < 1024 ? 'top start' : 'right bottom'} offset={window.innerWidth < 1024 ? 4 : 16} className="z-popover w-[260px]">
        <div className="flex items-center gap-2 px-2 py-2"><Avatar size="sm" initials="PL" /><Two a="Platform admin" b="admin@example.com" /></div>
        <DropdownDivider />
        <DropdownGroup label="Company">{ACCOUNT.map(([key, text, Icon]) => item(Icon, text, () => go(key)))}</DropdownGroup>
        <DropdownDivider />
        <DropdownGroup label="Personal">{item(RiShieldUserLine, 'Account details', settings)}{item(RiLogoutBoxRLine, 'Sign out')}</DropdownGroup>
        <div className="flex items-center justify-between gap-2 px-2 py-1.5"><span className="text-body-medium text-text-primary">Appearance</span>
          <SegmentedControl aria-label="Appearance" selectedKeys={new Set([dark ? 'dark' : 'light'])} onSelectionChange={(k) => { const v = [...k][0]; if (v) setDark(v === 'dark'); }}><SegmentedControlItem id="light" aria-label="Light"><RiSunLine className="size-4" /></SegmentedControlItem><SegmentedControlItem id="dark" aria-label="Dark"><RiMoonLine className="size-4" /></SegmentedControlItem></SegmentedControl></div>
      </DropdownPopover>
    </Dropdown>
  );
}
function Mockup() {
  const [params] = useSearchParams(); const navigate = useNavigate();
  const [leads, setLeads] = useState(LEADS); const [panel, setPanel] = useState(null); const [side, setSide] = useState(null); const [chat, setChat] = useState([]);
  const [menu, setMenu] = useState(false); const [collapsed, setCollapsed] = useState(false);
  const screen = params.get('screen') || 'overview'; const biz = BIZ.find((b) => b.id === params.get('id')) || BIZ[0];
  const go = (key, id) => { setMenu(false); navigate(`?screen=${key}${id ? `&id=${id}` : ''}`); window.scrollTo(0, 0); };
  const title = [...NAV, ...ACCOUNT.map(([key, label]) => ({ key, label })), { key: 'assistant', label: 'Assistant' }, { key: 'inbox', label: 'Inbox' }].find((i) => i.key === screen)?.label || 'Overview';
  const change = (id, patch) => setLeads((all) => all.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const open = (id) => { if (id === 'bill') { go('charges'); return; } change(id, { unread: false }); if (screen !== 'leads') go('leads'); setPanel({ kind: 'lead', id }); };
  const current = leads.find((l) => l.id === panel?.id); const unread = leads.filter((l) => l.unread).length;
  const Page = PAGES[screen]; const tall = screen === 'assistant' || screen === 'inbox';
  const sidebar = {
    tabs: [{ key: 'home', label: 'Home', icon: RiHome5Line, items: NAV.map((i) => (i.key === 'leads' && unread ? { ...i, badge: unread } : i)), onOpen: () => tall && go('overview') },
      { key: 'assistant', label: 'Assistant', icon: RiSparklingLine, onOpen: () => go('assistant'), items: [
        { key: 'assistant', label: 'New chat', icon: RiAddLine, onClick: () => { setChat([]); go('assistant'); } },
        { key: 'inbox', label: 'Inbox', icon: RiInbox2Line, onClick: () => go('inbox') }], sections: [['try', 'Try asking', ['Who owes money?', 'Commission last month', 'Closed businesses']], ['recent', 'Recent', ['Renewals this week', 'Late bills in November']]].map(([key, title, list]) => ({ key, title, items: list.map((q) => ({ key: q, label: q, icon: RiChat3Line, onClick: () => { setChat([]); send(q); go('assistant'); } })) })) }],
    selected: screen === 'business' ? 'businesses' : screen,
    brand: ({ collapsed: c }) => (c ? null : <div className="flex items-center gap-2"><BrandMark className="ml-1 h-6 w-auto" /><Chip color="neutral">Platform</Chip></div>),
    footerItems: [{ key: 'settings', label: 'Settings', icon: RiSettings3Line, href: `/platform-mockup.html?screen=${screen}&settings=1` }],
    footer: ({ collapsed: c }) => <Account collapsed={c} go={go} settings={() => navigate(`?screen=${screen}&settings=1`)} />,
    onQuickSearch: () => {},
  };
  const send = (text) => setChat((m) => [...m, { role: 'user', content: text }, { role: 'assistant', content: 'Sample answer: 3 businesses owe money this month.', timestamp: new Date() }]);
  return (
    <div className="flex min-h-dvh gap-3 bg-background-primary-default p-3">
      <div className="sticky top-3 hidden h-[calc(100dvh-24px)] lg:block"><AppSidebar {...sidebar} className="h-full" collapsed={collapsed} onCollapsedChange={setCollapsed} /></div>
      {menu && <div className="fixed inset-0 z-modal lg:hidden"><div className="absolute inset-0 bg-black/40" onClick={() => setMenu(false)} /><div className="absolute inset-y-3 left-3" onClick={(e) => e.target.closest('a') && setMenu(false)}><AppSidebar {...sidebar} className="h-full" mobile onClose={() => setMenu(false)} /></div></div>}
      <main className={`min-w-0 flex-1 ${tall ? 'flex h-[calc(100dvh-24px)] flex-col gap-4 p-1 lg:px-5 lg:pt-1' : 'space-y-4 p-1 lg:px-5 lg:pt-1'}`}>
        <div className="flex items-center gap-2">
          <Button className="lg:hidden" variant="ghost" size="small" iconOnly leadingIcon={RiMenuLine} aria-label="Menu" onClick={() => setMenu(true)} />
          <Breadcrumb>{screen === 'business' ? [<BreadcrumbItem key="a" onClick={() => go('businesses')}>Businesses</BreadcrumbItem>, <BreadcrumbItem key="b" current>{biz.name}</BreadcrumbItem>] : <BreadcrumbItem current>{title}</BreadcrumbItem>}</Breadcrumb><Bell leads={leads} open={open} />
        </div>
        {screen !== 'assistant' && <div className="flex flex-wrap items-center gap-2">{screen !== 'business' && <h1 className="text-title-2-medium text-text-primary">{title}</h1>}<Chip color="yellow">Mockup, sample data</Chip></div>}
        {screen === 'leads' && <Leads leads={leads} open={open} add={() => setPanel({ kind: 'add' })} />}
        {screen === 'commission' && <Sales form={setSide} go={go} />}
        {screen === 'business' && <Business key={biz.id} b={biz} form={setSide} go={go} />}
        {screen === 'assistant' && <div className="min-h-0 flex-1"><AssistantView messages={chat} onSend={send} name="there" questions={ASK} hint="Ask about businesses, commission, charges or payments." scopes={[['All businesses', 'Spa', 'Salon', 'Beauty', 'Cleaning'], ['This month', 'Last month', 'This year']]} /></div>}
        {screen === 'inbox' && <PlatformInbox />}
        {Page && <Page form={setSide} go={go} />}
      </main>
      {panel?.kind === 'lead' && current && <LeadPanel key={current.id} l={current} change={change} onClose={() => setPanel(null)} create={() => { setPanel(null); setSide(businessForm(current)); }} />}
      {panel?.kind === 'add' && <AddLead onClose={() => setPanel(null)} onSave={(f) => { setLeads((all) => [lead(String(Date.now()), f.business, 'Not given', f.name, f.phone, 'Added by hand', f.heard, 'New', 'Today', { channel: f.channel, unread: false }), ...all]); setPanel(null); }} />}
      {side?.addBusiness && <AddBusiness lead={side.lead} onClose={() => setSide(null)} />}
      {side?.fields && <FormDrawer key={side.title} {...side} onClose={() => setSide(null)} />}
      {side?.bill && <BillModal list={side.bill} month={side.month} onClose={() => setSide(null)} />}
      {side?.invoice && <InvoicePanel c={side.invoice} onClose={() => setSide(null)} />}
      {side?.sub && <SubPanel b={side.sub} onClose={() => setSide(null)} />}
      {params.has('settings') && <SettingsModal onClose={() => go(screen)} />}
    </div>
  );
}
createRoot(document.getElementById('root')).render(<BrowserRouter><Mockup /></BrowserRouter>);
