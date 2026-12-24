// Platform admin "New leads": businesses that filled a website form. A board (drag a card to move it) or a list;
// a lead opens in a side panel.
import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DndContext, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { RiSearchLine, RiUserLine, RiPhoneLine, RiMailLine, RiStore2Line, RiUserAddLine, RiTrophyLine, RiCompass3Line, RiEyeLine, RiAddLine } from '@remixicon/react';
import { Button } from 'components/base/buttons/button';
import { Chip } from 'components/base/badges/chip';
import { Avatar } from 'components/base/avatar/avatar';
import { Input } from 'components/base/input/input';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';
import { Stats, stat, Two } from 'pages/platform/components/kit';
import DataTable, { Filter } from 'pages/platform/components/DataTable';
import { ChartCard, Bars } from 'pages/platform/components/SalesCharts';
import { Select, SelectItem } from 'components/base/select/select';
import { listLeads, updateLead, createLead } from 'services/platformLeadsApi';

const STAGES = ['New', 'Contacted', 'Demo', 'Won', 'Lost'];
const STAGE_COLOR = { New: 'blue', Contacted: 'yellow', Demo: 'cyan', Won: 'lime', Lost: 'neutral' };
// Only what the two website forms ask (zennly-marketplace marketing: _trial-modal.njk and demo.njk). The website stores
// codes (spa_wellness, 2_5); these are the forms' own words. An unknown code shows as it is.
const FORMS = { trial: 'Free trial', demo: 'Book a demo', manual: 'Added by hand' };
const WORDS = {
  spa_wellness: 'Spa & Wellness', hair_nail_salon: 'Hair & Nail Salon', barbershop: 'Barbershop', beauty_clinic: 'Beauty Clinic', bridal_makeup: 'Bridal & Makeup',
  tattoo_studio: 'Tattoo Studio', gym_fitness: 'Gym / Fitness Studio', physiotherapy: 'Physiotherapy Clinic', cleaning: 'Cleaning Service', cleaning_service: 'Cleaning Service', other: 'Other',
  '2_5': '2–5', '6_plus': '6+', '5_plus': '5+', '1_5': '1–5', '6_15': '6–15', '16_40': '16–40', '40_plus': '40+',
  bookings_front_desk: 'Bookings & front desk', money: 'Money', team: 'Team', grow_retain: 'Grow & retain',
  paper_diary: 'Paper diary', spreadsheets: 'Spreadsheets', whatsapp_phone: 'Phone / messages', other_software: 'Other software',
  yes: 'Yes', no: 'No', email: 'Email', sms: 'SMS', google_search: 'Google Search', referral: 'Referral from someone', social_media: 'Social Media', business_directory: 'Business Directory',
};
const words = (v) => (v ? String(v).split(', ').map((x) => WORDS[x] || x).join(', ') : '');
const dayOf = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kathmandu' });
const toLead = (r) => {
  const a = r.answers || {};
  return { id: r.id, form: r.form, business: r.business_name, name: r.full_name, email: r.email, phone: r.phone, stage: r.stage, notes: r.notes || [], when: dayOf(r.created_at),
    type: words(a.business_type), branches: words(a.branches || a.number_of_branches), seeFirst: words(a.see_first), team: words(a.team_size),
    tools: words(a.current_tools), retail: words(a.sells_retail), codeVia: words(a.code_via), channel: a.channel, country: a.country, referral: words(a.referral_source), challenge: a.challenge };
};
const sizeOf = (l) => (l.branches ? `${l.branches} ${l.branches === '1' ? 'branch' : 'branches'}` : 'Branches not given');
const initialsOf = (name) => name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const Stage = ({ s }) => <Chip variant="caption" color={STAGE_COLOR[s]}>{s}</Chip>;
const Toggle = ({ label, value, options, onChange }) => (
  <SegmentedControl aria-label={label} selectedKeys={[value]} onSelectionChange={(k) => { const v = [...k][0]; if (v) onChange(String(v)); }}>
    {options.map((o) => <SegmentedControlItem key={o} id={o}>{o}</SegmentedControlItem>)}
  </SegmentedControl>
);
const Fact = ({ icon: I, children }) => (
  <span className="flex min-w-0 items-center gap-1.5 text-caption-1-regular text-text-secondary"><I className="size-3.5 shrink-0 text-text-tertiary" aria-hidden /><span className="truncate">{children}</span></span>
);

function Card({ l, onOpen }) {
  const { setNodeRef, listeners, transform, isDragging } = useDraggable({ id: l.id });
  return (
    <button ref={setNodeRef} {...listeners} type="button" onClick={() => onOpen(l.id)}
      style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined}
      className={`flex w-full flex-col gap-3 rounded-2xl border border-separator-border bg-background-primary-default p-3 text-start shadow-xs hover:border-border-button-default ${isDragging ? 'relative z-dropdown rotate-2 shadow-spa-elevated' : ''}`}>
      <span className="flex items-start gap-2.5">
        <Avatar size="sm" color={STAGE_COLOR[l.stage] === 'lime' ? 'lime' : 'neutral'} initials={initialsOf(l.business)} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-body-medium text-text-primary">{l.business}</span>
          <span className="block truncate text-caption-1-regular text-text-tertiary">{l.type}</span>
        </span>
      </span>
      <span className="flex flex-col gap-1.5">
        <Fact icon={RiUserLine}>{l.name}</Fact>
        <Fact icon={l.phone ? RiPhoneLine : RiMailLine}>{l.phone || l.email}</Fact>
        <span><Chip variant="caption" color="soft">{FORMS[l.form]}</Chip></span>
      </span>
      <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-separator-border pt-2.5">
        <Fact icon={RiStore2Line}>{sizeOf(l)}</Fact>
        <span className="shrink-0 text-caption-1-regular text-text-tertiary">{l.when}</span>
      </span>
    </button>
  );
}

function Column({ stage, leads, onOpen }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage });
  return (
    <section ref={setNodeRef} aria-label={stage} className={`flex min-w-[200px] flex-1 flex-col gap-2 rounded-2xl p-2 ${isOver ? 'bg-background-secondary-hover' : 'bg-background-secondary-default'}`}>
      <p className="flex items-center justify-between px-1 pt-1"><Stage s={stage} /><span className="text-caption-1-medium text-text-tertiary">{leads.length}</span></p>
      {leads.map((l) => <Card key={l.id} l={l} onOpen={onOpen} />)}
      {!leads.length && <p className="rounded-2xl border border-dashed border-separator-border py-6 text-center text-caption-1-regular text-text-tertiary">Drop a lead here</p>}
    </section>
  );
}

function Leads({ leads, onOpen, onMove, onAdd }) {
  const [view, setView] = useState('Board');
  const [q, setQ] = useState('');
  // A short drag distance keeps a plain click opening the lead; touch needs a hold so the board still scrolls.
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }));
  const [form, setForm] = useState('All forms');
  const [heard, setHeard] = useState('Heard from: all');
  const heardOf = (l) => l.referral || 'Not asked';
  const shown = leads.filter((l) => `${l.business} ${l.name} ${l.email} ${l.phone || ''}`.toLowerCase().includes(q.trim().toLowerCase())
    && (form === 'All forms' || FORMS[l.form] === form) && (heard === 'Heard from: all' || heardOf(l) === heard));
  const count = (...stages) => leads.filter((l) => stages.includes(l.stage)).length;
  // Biggest first, with how many of each were won.
  const group = (of) => [...new Set(leads.map(of))].map((label) => {
    const all = leads.filter((l) => of(l) === label); const won = all.filter((l) => l.stage === 'Won').length;
    return { label, value: all.length, note: `${all.length}${won ? ` · ${won} won` : ''}` };
  }).sort((a, b) => b.value - a.value);
  const forms = group((l) => FORMS[l.form]);
  // The free trial form does not ask, so that bar goes last and never becomes the headline.
  const heards = group(heardOf).sort((a, b) => (a.label === 'Not asked') - (b.label === 'Not asked'));
  return (
    <>
      <Stats stats={[stat(RiUserAddLine, 'New', String(count('New')), 'To call', 'lime'), stat(RiPhoneLine, 'Contacted', String(count('Contacted', 'Demo')), 'In progress'),
        stat(RiTrophyLine, 'Won', String(count('Won')), 'All time', 'lime'), stat(RiCompass3Line, 'Top form', forms[0]?.label || '—', String(forms[0]?.value || 0))]} />
      {leads.length > 0 && <div className="grid gap-3 lg:grid-cols-2">
        <ChartCard title="Leads by form" value={`${leads.length} ${leads.length === 1 ? 'lead' : 'leads'}`}><Bars rows={forms} /></ChartCard>
        <ChartCard title="Heard about us from" value={heards[0].label}><Bars rows={heards} /></ChartCard>
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Toggle label="View" value={view} options={['Board', 'List']} onChange={setView} />
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <Filter label="Form" options={['All forms', ...Object.values(FORMS)]} value={form} onChange={setForm} />
          <Filter label="Heard from" options={['Heard from: all', ...heards.map((h) => h.label)]} value={heard} onChange={setHeard} />
          <Input aria-label="Search leads" placeholder="Search business, name, email or phone" leadingIcon={RiSearchLine} className="w-full sm:w-72" value={q} onChange={setQ} />
          <Button leadingIcon={RiAddLine} onClick={onAdd}>Add lead</Button>
        </div>
      </div>
      {view === 'Board' ? (
        <DndContext sensors={sensors} onDragEnd={({ active, over }) => over && onMove(active.id, { stage: over.id })}>
          <div className="flex min-h-[320px] shrink-0 gap-3 overflow-x-auto">
            {STAGES.map((s) => <Column key={s} stage={s} leads={shown.filter((l) => l.stage === s)} onOpen={onOpen} />)}
          </div>
        </DndContext>
      ) : (
        <DataTable noun="lead" rows={shown} onOpen={(l) => onOpen(l.id)} actions={(l) => [{ icon: RiEyeLine, label: 'Open lead', onClick: () => onOpen(l.id) }]}
          cols={[{ label: 'Business', w: 'w-[230px]', sort: (l) => l.business, cell: (l) => <span className="flex items-center gap-2.5"><Avatar size="sm" color="neutral" initials={initialsOf(l.business)} /><Two a={l.business} b={l.type} /></span> },
            { label: 'Contact', cell: (l) => <Two a={l.name} b={l.phone || l.email} /> }, { label: 'Form', sort: (l) => FORMS[l.form], cell: (l) => FORMS[l.form] }, { label: 'Branches', cell: (l) => l.branches || '—' },
            { label: 'Stage', cell: (l) => <Stage s={l.stage} /> }, { label: 'Received', cell: (l) => l.when }]} />
      )}
    </>
  );
}

const Box = ({ title, children }) => (
  <section className="flex flex-col rounded-2xl border border-separator-border px-4 py-3">
    <h3 className="pb-1 text-body-medium text-text-primary">{title}</h3>
    {children}
  </section>
);
// One form question and the answer, in the form's own words.
const Answers = ({ rows }) => (
  <dl className="flex flex-col divide-y divide-separator-border">
    {rows.map(([question, answer]) => (
      <div key={question} className="grid grid-cols-[2fr_3fr] gap-3 py-2">
        <dt className="text-body-regular text-text-tertiary">{question}</dt>
        <dd className={`break-words text-body-regular ${answer ? 'text-text-primary' : 'text-text-tertiary'}`}>{answer || 'Not answered'}</dd>
      </div>
    ))}
  </dl>
);
const sectionsOf = (l) => (l.form === 'manual' ? [
  ['Their details', [['Name', l.name], ['Business name', l.business], ['Phone', l.phone], ['Email', l.email]]],
  ['How they reached us', [['Channel', l.channel], ['Heard about us from', l.referral]]],
] : l.form === 'trial' ? [
  ['Your details', [['Full name', l.name], ['Business name', l.business], ['Work email', l.email], ['Mobile', l.phone], ['Send my code by', l.codeVia]]],
  ['Your business', [['Business type', l.type], ['Branches', l.branches], ['What do you want to see first?', l.seeFirst]]],
  ['Follow-up questions', [['How big is your team?', l.team], ['How do you take bookings today?', l.tools], ['Do you sell retail products too?', l.retail]]],
] : [
  ['Your details', [['Full name', l.name], ['Business name', l.business], ['Email address', l.email], ['Phone', l.phone]]],
  ['Your business', [['Number of branches', l.branches], ['Business type', l.type], ['Country', l.country], ['How did you hear about us?', l.referral], ['Biggest operational challenge', l.challenge]]],
]);

const Pick = ({ label, options, value, onChange }) => <Select label={label} className="w-full" selectedKey={value} onSelectionChange={(k) => onChange(String(k))}>{options.map((o) => <SelectItem key={o} id={o} textValue={o}>{o}</SelectItem>)}</Select>;
function AddLead({ onClose, onSave }) {
  const [f, setF] = useState({ business: '', name: '', phone: '', email: '', channel: 'Phone call', heard: 'Referral' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const ok = f.business.trim() && f.name.trim() && (f.phone.trim() || f.email.trim());
  return (
    <Drawer isOpen onOpenChange={(o) => !o && onClose()} aria-label="Add lead">
      <DrawerHeader title="Add lead" description="For a call, a walk-in or a referral." />
      <DrawerBody className="space-y-3">
        <Input label="Business name" isRequired maxLength={160} value={f.business} onChange={set('business')} />
        <Input label="Contact name" isRequired maxLength={120} value={f.name} onChange={set('name')} />
        <Input label="Phone" type="tel" maxLength={40} value={f.phone} onChange={set('phone')} />
        <Input label="Email" type="email" maxLength={254} hint="Give a phone or an email." value={f.email} onChange={set('email')} />
        <Pick label="How they reached us" options={['Phone call', 'Walk-in', 'Email', 'Event']} value={f.channel} onChange={set('channel')} />
        <Pick label="Heard about us from" options={['Referral', 'Google', 'Instagram', 'Facebook', 'Not known']} value={f.heard} onChange={set('heard')} />
      </DrawerBody>
      <DrawerFooter><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!ok || busy} onClick={async () => { setBusy(true); await onSave(f); setBusy(false); }}>Save lead</Button></DrawerFooter>
    </Drawer>
  );
}

function LeadPanel({ l, onChange, onClose, onCreate }) {
  const [note, setNote] = useState('');
  const add = (e) => { e.preventDefault(); if (note.trim()) { onChange({ note: note.trim() }); setNote(''); } };
  return (
    <Drawer isOpen onOpenChange={(open) => !open && onClose()} size="lg" placement="end" aria-label={l.business}>
      <DrawerHeader title={l.business} description={`${FORMS[l.form]} form · received ${l.when}`} />
      <DrawerBody className="flex flex-col gap-3">
        <div className="flex items-center gap-3 rounded-2xl bg-background-secondary-default p-3">
          <Avatar size="lg" color="lime" initials={initialsOf(l.business)} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-body-medium text-text-primary">{l.name}</p>
            <p className="truncate text-caption-1-regular text-text-secondary">{l.phone || l.email}</p>
          </div>
          {l.phone && <Button variant="secondary" size="small" iconOnly leadingIcon={RiPhoneLine} aria-label="Call" onClick={() => { window.location.href = `tel:${l.phone.replace(/\s/g, '')}`; }} />}
          {l.email && <Button variant="secondary" size="small" iconOnly leadingIcon={RiMailLine} aria-label="Email" onClick={() => { window.location.href = `mailto:${l.email}`; }} />}
        </div>
        <div className="shrink-0 overflow-x-auto"><Toggle label="Stage" value={l.stage} options={STAGES} onChange={(stage) => onChange({ stage })} /></div>
        {sectionsOf(l).map(([title, rows]) => <Box key={title} title={title}><Answers rows={rows} /></Box>)}
        <Box title="Notes">
          <form onSubmit={add} className="flex gap-2 py-1">
            <Input aria-label="Add a note" placeholder="Add a note" className="min-w-0 flex-1" value={note} onChange={setNote} />
            <Button type="submit" variant="secondary">Add</Button>
          </form>
          {l.notes.map((t, i) => <p key={i} className="mt-2 rounded-xl bg-background-secondary-default px-3 py-2 text-body-regular text-text-primary">{t}</p>)}
        </Box>
      </DrawerBody>
      {l.stage === 'Won' && onCreate && <DrawerFooter><Button leadingIcon={RiStore2Line} onClick={() => onCreate(l)}>Create business</Button></DrawerFooter>}
    </Drawer>
  );
}

export default function PlatformLeads({ onCreate }) {
  const [params, setParams] = useSearchParams();
  const [leads, setLeads] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => listLeads().then((r) => setLeads(r.map(toLead))), []);
  useEffect(() => { load().catch((e) => setError(e.message || 'Could not load the leads.')); }, [load]);
  // The card moves at once; the reload then shows what the database holds, so a refused change snaps back.
  const change = async (id, patch) => {
    setError('');
    if (patch.stage) setLeads((all) => all.map((l) => (l.id === id ? { ...l, stage: patch.stage } : l)));
    try { await updateLead(id, patch); } catch (e) { setError(e.message || 'Could not save the change.'); }
    await load().catch(() => {});
  };
  const open = (id) => setParams(id ? { screen: 'leads', id } : { screen: 'leads' });
  const current = leads?.find((l) => l.id === params.get('id'));
  const [adding, setAdding] = useState(false);
  const add = async (lead) => {
    setError('');
    try { await createLead(lead); setAdding(false); await load(); } catch (e) { setAdding(false); setError(e.message || 'Could not save the lead.'); }
  };
  return (
    <>
      {error && <p role="alert" className="text-body-regular text-text-error-primary">{error}</p>}
      {leads ? <Leads leads={leads} onMove={change} onOpen={open} onAdd={() => setAdding(true)} /> : !error && <p className="text-body-regular text-text-secondary">Loading…</p>}
      {current && <LeadPanel key={current.id} l={current} onChange={(patch) => change(current.id, patch)} onClose={() => open()} onCreate={onCreate} />}
      {adding && <AddLead onClose={() => setAdding(false)} onSave={add} />}
    </>
  );
}
