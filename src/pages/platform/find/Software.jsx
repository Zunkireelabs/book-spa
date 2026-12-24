import React, { useEffect, useState } from 'react';
import { RiAddLine, RiSearchLine } from '@remixicon/react';
import { Button } from 'components/base/buttons/button';
import { Chip } from 'components/base/badges/chip';
import { Checkbox } from 'components/base/checkbox/checkbox';
import { Input } from 'components/base/input/input';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';
import { Section } from 'pages/platform/components/kit';
import DataTable from 'pages/platform/components/DataTable';
import { listProspects, saveSoftware, softwareLists } from 'services/platformFindApi';
import { RunProgress } from './FindPlaces';
import { COLS, Problem, rowActions, useRead, useSettled } from './parts';
import { COUNTRIES } from './logic';

const PAGE = 10; const NONE = 'No software found';

// What a software search found. Nothing is saved until a person says these are right.
function Found({ run, done }) {
  const [off, setOff] = useState([]); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const picked = run.result.filter((c) => !off.includes(c.key));
  const save = async () => {
    setBusy(true); setError('');
    try { done(run.params.name, await saveSoftware(run.params.name, run.params.country, picked.filter((c) => c.id).map((c) => c.id), picked.filter((c) => !c.id).map((c) => c.name))); } catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <Section title={`${run.result.length} may use ${run.params.name}`} note="Untick any that look wrong, then save." action={<Button disabled={!picked.length || busy} onClick={save}>{`Save ${picked.length}`}</Button>}>
      {error && <Problem>{error}</Problem>}
      <ul className="max-h-[420px] divide-y divide-separator-border overflow-y-auto">{run.result.map((c) => <li key={c.key} className="flex items-start gap-3 py-2.5">
        <Checkbox aria-label={c.name} isSelected={!off.includes(c.key)} onChange={(on) => setOff((x) => (on ? x.filter((k) => k !== c.key) : [...x, c.key]))} />
        <span className="min-w-0"><span className="flex flex-wrap items-center gap-2 text-body-medium text-text-primary">{c.name}{!c.id && <Chip color="yellow">New to our list</Chip>}</span><span className="block text-caption-1-regular break-words text-text-tertiary">{[c.where, c.why].filter(Boolean).join(' · ')}</span></span></li>)}</ul>
    </Section>
  );
}

export default function Software({ country, open, search, say, version, bump }) {
  const { run, online, busy, start, stop, clear } = search;
  const [on, setOn] = useState(null); const [adding, setAdding] = useState(false); const [f, setF] = useState({ name: '', site: '' });
  const [q, setQ] = useState(''); const text = useSettled(q.trim()); const [page, setPage] = useState(1); const [sort, setSort] = useState({ by: 'reviews', desc: true });
  const lists = useRead(`software:${country}`, () => softwareLists(country), version);
  const names = lists.data || []; const picked = on ?? names.find((s) => s.name && s.n)?.name ?? '';
  const ask = { country, software: picked, q: text, limit: PAGE, offset: (page - 1) * PAGE, sort: sort?.by, desc: sort?.desc };
  const rows = useRead(lists.data ? `list:${JSON.stringify(ask)}` : 'software:wait', () => (lists.data ? listProspects(ask) : Promise.resolve(undefined)), version);
  useEffect(() => { setPage(1); }, [picked, text, country, sort]);
  if (!lists.data) return lists.error ? <Problem>{`Could not load the lists: ${lists.error}`}</Problem> : <p className="p-4 text-body-regular text-text-secondary">Loading…</p>;
  const total = names.reduce((t, s) => t + s.n, 0); const none = names.find((s) => !s.name)?.n || 0; const mine = run?.kind === 'Software' ? run : null;
  return (
    <>
      {mine && (mine.state === 'Finished' || mine.state === 'Stopped') && mine.result?.length ? <Found run={mine} done={(name, n) => { clear(); setOn(name); bump(); say(`${n} saved to ${name}.`); }} />
        : mine && <Section title={`Looking for ${mine.params.name}`} note={`Websites in ${COUNTRIES[mine.params.country]}`} action={<Chip color={mine.state === 'Finished' ? 'lime' : 'yellow'}>{mine.state}</Chip>}><RunProgress run={mine} online={online} stop={stop} />{mine.state === 'Finished' && <p className="text-body-regular text-text-secondary">No business we know uses it.</p>}</Section>}
      <div className="grid items-start gap-3 xl:grid-cols-[1fr_3fr] [&>*]:min-w-0">
        <Section title="Lists" note={`${total - none} of ${total} places in ${COUNTRIES[country]} use software we know.`}>
          <div className="-mx-2 max-h-[300px] overflow-y-auto xl:max-h-none">{[...names.filter((s) => s.name), { name: '', n: none }].map((s) => <button key={s.name} type="button" aria-pressed={picked === s.name} onClick={() => setOn(s.name)} className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-start text-body-medium text-text-primary hover:bg-background-secondary-hover ${picked === s.name ? 'bg-background-secondary-default' : ''}`}><span>{s.name || NONE}</span><Chip color={picked === s.name ? 'lime' : 'neutral'}>{s.n}</Chip></button>)}</div>
          <Button variant="secondary" leadingIcon={RiAddLine} disabled={busy} onClick={() => setAdding(true)}>Add software</Button>
        </Section>
        {rows.error ? <Problem>{`Could not load this list: ${rows.error}`}</Problem> : rows.data && <DataTable title={`${picked || NONE} · ${COUNTRIES[country]}`} noun="business" plural="businesses" rows={rows.data.rows} pageSize={PAGE} server={{ total: rows.data.total, page, setPage, sort, setSort }}
          filters={<Input aria-label="Search this list" placeholder="Search" leadingIcon={RiSearchLine} className="w-full sm:w-56" value={q} onChange={setQ} />} onOpen={(r) => open(r.id)} actions={rowActions(open)} min="min-w-[860px]" cols={COLS.Software} />}
      </div>
      {adding && <Drawer isOpen onOpenChange={(o) => !o && setAdding(false)} aria-label="Add software"><DrawerHeader title="Add software" description={`We check the websites of our businesses in ${COUNTRIES[country]} and list who uses it.`} /><DrawerBody className="space-y-3"><Input label="Software name" value={f.name} onChange={(name) => setF({ ...f, name })} /><Input label="Its website address" placeholder="booksy.com" value={f.site} onChange={(site) => setF({ ...f, site })} /></DrawerBody>
        <DrawerFooter><Button variant="secondary" onClick={() => setAdding(false)}>Cancel</Button><Button disabled={!f.name.trim() || !f.site.trim() || busy} onClick={async () => { setAdding(false); if (await start('Software', COUNTRIES[country], { name: f.name.trim().slice(0, 40), site: f.site.trim().slice(0, 200), country })) setF({ name: '', site: '' }); }}>Find businesses</Button></DrawerFooter></Drawer>}
    </>
  );
}
