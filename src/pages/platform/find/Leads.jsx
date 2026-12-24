import React, { useEffect, useState } from 'react';
import { DndContext, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { RiSearchLine, RiWhatsappLine } from '@remixicon/react';
import { Button } from 'components/base/buttons/button';
import { Checkbox } from 'components/base/checkbox/checkbox';
import { Input } from 'components/base/input/input';
import DataTable, { Filter } from 'pages/platform/components/DataTable';
import { listProspects } from 'services/platformFindApi';
import { COLS, NEXT, Problem, STATUS, Status, Toggle, openLink, rowActions, useRead, useSettled } from './parts';
import { typeName, whatsappUrl } from './logic';

const PAGE = 10;
const STEPS = [['All leads', 'Found by searches', STATUS], ['To contact', 'Nobody has messaged', ['To contact']], ['In progress', 'Contacted, replied, demo', ['Contacted', 'Replied', 'Demo']], ['Ours', 'Zennly customers', ['Customer']], ['Said no', 'Do not contact again', ['Said no']]];

function Card({ r, open, mark }) {
  const { setNodeRef, listeners, transform, isDragging } = useDraggable({ id: r.id, data: { status: r.status } }); const next = NEXT[r.status]; const wa = whatsappUrl(r.phone);
  return (
    <article ref={setNodeRef} {...listeners} style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined} className={`flex flex-col gap-2 rounded-2xl border border-separator-border bg-background-primary-default p-3 shadow-xs ${isDragging ? 'relative z-dropdown shadow-spa-elevated' : ''}`}>
      <button type="button" onClick={() => open(r.id)} className="text-start"><span className="line-clamp-2 text-body-medium text-text-primary hover:underline">{r.name}</span><span className="block text-caption-1-regular text-text-tertiary">{[typeName(r.type), r.rating && `${r.rating}${r.reviews ? ` (${r.reviews})` : ''}`].filter(Boolean).join(' · ')}</span></button>
      <p className="text-body-regular text-text-secondary">{r.phone || 'No phone'}</p>
      <div className="flex flex-wrap gap-2">{wa && <Button size="small" variant="secondary" iconOnly leadingIcon={RiWhatsappLine} aria-label={`WhatsApp ${r.name}`} onClick={() => openLink(wa)} />}{next && <Button size="small" variant="secondary" onClick={() => mark(r.id, next[0])}>{next[1]}</Button>}</div>
    </article>
  );
}
function Column({ stage, rows, total, more, open, mark }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage });
  return (
    <section ref={setNodeRef} aria-label={stage} className={`flex min-w-[210px] flex-1 flex-col gap-2 rounded-2xl p-2 ${isOver ? 'bg-background-secondary-hover' : 'bg-background-secondary-default'}`}>
      <p className="flex items-center justify-between px-1 pt-1"><Status s={stage} /><span className="text-caption-1-medium text-text-tertiary">{total}</span></p>
      {rows.map((r) => <Card key={r.id} r={r} open={open} mark={mark} />)}
      {total > rows.length && rows.length < 200 && <Button size="small" variant="ghost" onClick={more}>{`Show more (${total - rows.length} left)`}</Button>}
      {!total && <p className="py-6 text-center text-caption-1-regular text-text-tertiary">Nobody here</p>}
    </section>
  );
}

export default function Leads({ country, open, mark, start, version }) {
  const [mode, setMode] = useState('Board'); const [step, setStep] = useState(start.step || 'All leads'); const [view, setView] = useState('Work view');
  const [q, setQ] = useState(''); const [area, setArea] = useState(start.area || 'All areas'); const [type, setType] = useState('All types'); const [phone, setPhone] = useState(false);
  const [page, setPage] = useState(1); const [sort, setSort] = useState({ by: 'reviews', desc: true }); const [each, setEach] = useState(6); const [moved, setMoved] = useState({});
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }));
  const statuses = STEPS.find((s) => s[0] === step)[2]; const text = useSettled(q.trim());
  const filters = { country, statuses, place: area === 'All areas' ? null : area, type: type === 'All types' ? null : type, q: text, phone };
  const ask = mode === 'Board' ? { ...filters, perStatus: each } : { ...filters, limit: PAGE, offset: (page - 1) * PAGE, sort: sort?.by, desc: sort?.desc };
  const { data, error } = useRead(`list:${JSON.stringify(ask)}`, () => listProspects(ask), version);
  useEffect(() => { setPage(1); }, [step, text, area, type, phone, sort]);
  useEffect(() => { setMoved({}); }, [data]);
  if (!data) return error ? <Problem>{`Could not load the leads: ${error}`}</Problem> : <p className="p-4 text-body-regular text-text-secondary">Loading…</p>;
  // A dropped card sits in its new column at once; the reload that follows confirms it, a failure puts it back.
  const rows = data.rows.map((r) => (moved[r.id] ? { ...r, status: moved[r.id] } : r));
  const move = async (id, status) => { setMoved((m) => ({ ...m, [id]: status })); if (!(await mark(id, status))) setMoved((m) => { const { [id]: _, ...rest } = m; return rest; }); };
  const shift = (s) => Object.entries(moved).reduce((t, [id, to]) => { const from = data.rows.find((r) => String(r.id) === id)?.status; return t + (to === s ? 1 : 0) - (from === s ? 1 : 0); }, 0);
  return (
    <>
      {error && <Problem>{`Could not refresh the leads: ${error}`}</Problem>}
      <div role="group" aria-label="Steps" className="grid grid-cols-2 gap-2 md:grid-cols-5">{STEPS.map(([name, hint, s]) => { const on = step === name; return (
        <button key={name} type="button" aria-pressed={on} onClick={() => setStep(name)} className={`rounded-2xl border p-3 text-start ${on ? 'border-accent-500 bg-status-lime-background' : 'border-separator-border hover:bg-background-secondary-hover'}`}>
          <span className="block text-body-medium text-text-secondary">{name}</span><span className="block text-title-1-medium tabular-nums text-text-primary">{s.reduce((t, x) => t + (data.counts[x] || 0), 0)}</span><span className="block text-caption-1-regular text-text-tertiary">{hint}</span></button>); })}</div>
      <div className="flex flex-wrap items-center gap-2">
        <Toggle label="How to show the leads" value={mode} options={['Board', 'Table']} onChange={setMode} />
        {mode === 'Table' && <Filter label="Columns" options={['Work view', 'Contact info', 'All fields']} value={view} onChange={setView} />}
        <Input aria-label="Search leads" placeholder="Search name or phone" leadingIcon={RiSearchLine} className="w-full sm:ms-auto sm:w-60" value={q} onChange={setQ} />
        <Filter label="Area" options={['All areas', ...new Set([...(area === 'All areas' ? [] : [area]), ...data.places])]} value={area} onChange={setArea} />
        <Filter label="Type" options={['All types', ...data.types]} text={(t) => typeName(t)} value={type} onChange={setType} />
        <Checkbox isSelected={phone} onChange={setPhone}>Has phone</Checkbox>
      </div>
      {mode === 'Board' ? (
        <DndContext sensors={sensors} onDragEnd={({ active, over }) => over && over.id !== active.data.current.status && move(active.id, over.id)}><div className="flex min-h-[320px] gap-3 overflow-x-auto pb-1">
          {STATUS.filter((s) => statuses.includes(s) && (s !== 'Said no' || step === 'Said no')).map((s) => <Column key={s} stage={s} rows={rows.filter((r) => r.status === s)} total={(data.shown[s] || 0) + shift(s)} more={() => setEach(each + 12)} open={open} mark={move} />)}
        </div></DndContext>
      ) : <DataTable title={step} noun="business" plural="businesses" rows={rows} pageSize={PAGE} server={{ total: data.total, page, setPage, sort, setSort }} onOpen={(r) => open(r.id)} actions={rowActions(open)} cols={COLS[view]} min={view === 'All fields' ? 'min-w-[1500px]' : 'min-w-[1000px]'} />}
    </>
  );
}
