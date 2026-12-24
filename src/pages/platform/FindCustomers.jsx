// Platform admin "Find customers" (ZNLY-468): the zennly-leads tool on the platform's own data (migration 539).
// Searches run on the search computer (scripts/find-customers/worker.py); this page asks for them and shows progress.
import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RiDashboardLine, RiFileTextLine, RiHistoryLine, RiLinksLine, RiListUnordered, RiMapLine, RiSearchLine } from '@remixicon/react';
import { Button } from 'components/base/buttons/button';
import { Chip } from 'components/base/badges/chip';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import DataTable, { Filter } from 'pages/platform/components/DataTable';
import { findHome, searchStatus, startSearch, stopSearch, updateProspect } from 'services/platformFindApi';
import Overview from './find/Overview';
import FindPlaces from './find/FindPlaces';
import Leads from './find/Leads';
import Software from './find/Software';
import Customers from './find/Customers';
import BusinessPanel from './find/BusinessPanel';
import { LastSearch, Problem, timeOf, useRead } from './find/parts';
import { COUNTRIES } from './find/logic';

const MapPage = lazy(() => import('./find/MapPage'));
const TABS = [['overview', 'Overview', RiDashboardLine, 'A summary of every business we have found.'], ['find', 'Find places', RiSearchLine, 'Search for businesses in a place you choose.'], ['leads', 'Leads', RiListUnordered, 'Every business a search has found, and how far each one has got.'],
  ['software', 'Software lists', RiFileTextLine, 'The booking software other businesses already use.'], ['customers', 'Zennly customers', RiLinksLine, 'Which businesses already use Zennly.'], ['runs', 'Runs', RiHistoryLine, 'Every search that has been run.']];
const active = (run) => !!run && ['Waiting', 'Searching'].includes(run.state);

// The one search that may run at a time: started here, done on the search computer, watched until it ends.
function useSearch({ say, onEnd }) {
  const [state, setState] = useState({ run: null, online: false }); const id = useRef(null); const alive = useRef(true); const end = useRef(onEnd); end.current = onEnd;
  const busy = active(state.run);
  const check = useCallback(async () => {
    const asked = id.current;
    try {
      const s = await searchStatus(asked);
      if (!alive.current || asked !== id.current) return;
      if (s.run) id.current = s.run.id;
      setState((old) => { if (active(old.run) && s.run && !active(s.run)) setTimeout(() => end.current(s.run)); return s; });
    } catch { /* the next check tries again; what is on screen stays */ }
  }, []);
  useEffect(() => { alive.current = true; check(); return () => { alive.current = false; }; }, [check]);
  useEffect(() => { const t = setInterval(check, busy ? 2000 : 15000); return () => clearInterval(t); }, [check, busy]);
  return {
    ...state, busy,
    start: async (kind, place, params) => { try { id.current = await startSearch(kind, place, params); await check(); return true; } catch (e) { say(e.message); return false; } },
    stop: async () => { try { await stopSearch(id.current); await check(); } catch (e) { say(e.message); } },
    clear: () => { id.current = null; setState((s) => ({ ...s, run: null })); },
  };
}

const Runs = ({ runs }) => <><LastSearch run={runs[0]} /><DataTable title="Every search that has been run" noun="search" plural="searches" rows={runs} pageSize={10} min="min-w-[900px]" cols={[{ label: 'Place', w: 'w-[200px]', sort: (r) => r.place || '', cell: (r) => r.place || '—' }, { label: 'Kind', cell: (r) => r.kind }, { label: 'When', sort: (r) => r.created_at, cell: (r) => timeOf(r.created_at) }, { label: 'Searches', cell: (r) => r.step }, { label: 'Places seen', sort: (r) => r.seen, cell: (r) => r.seen }, { label: 'New saved', sort: (r) => r.added, cell: (r) => r.added },
  { label: 'Result', cell: (r) => <Chip color={{ Finished: 'lime', Stopped: 'neutral', Waiting: 'yellow', Searching: 'yellow' }[r.state] || 'rose'}>{r.state}</Chip> }]} /></>;

export default function FindCustomers() {
  const [params, setParams] = useSearchParams(); const tab = params.get('tab') || 'overview'; const id = params.get('p');
  const [version, setVersion] = useState(0); const bump = useCallback(() => setVersion((v) => v + 1), []);
  const [country, setCountry] = useState('NP'); const [at, setAt] = useState(null); const [from, setFrom] = useState({});
  const [toast, say] = useState('');
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => say(''), 4000); return () => clearTimeout(t); }, [toast]);
  const { data: home, error } = useRead('home', findHome, version);
  const search = useSearch({ say, onEnd: (r) => { bump(); if (r.kind !== 'Lookup' && r.kind !== 'Software') say(`${r.place || r.kind}: ${r.state.toLowerCase()}. ${r.added} new businesses saved.`); } });
  // Phone: the open tab is always in view.
  useEffect(() => { const t = setTimeout(() => document.querySelector('main [role="tab"][aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' }), 150); return () => clearTimeout(t); }, [tab, !!home]);
  const go = (t) => setParams({ screen: 'find', tab: t }); const open = (p) => setParams({ screen: 'find', tab, p });
  const mark = async (p, status) => { try { await updateProspect(p, { status }); bump(); return true; } catch (e) { say(`Not saved: ${e.message}`); return false; } };
  const extras = <>
    {id && <BusinessPanel key={id} id={Number(id)} open={open} onClose={() => go(tab)} version={version} bump={bump} />}
    {toast && <p role="status" className="toast-bottom fixed left-1/2 z-toast w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-2xl border border-separator-border bg-background-primary-default px-4 py-3 text-body-medium text-text-primary shadow-spa-elevated">{toast}</p>}
  </>;
  if (!home) return error ? <Problem>{`Could not load Find customers: ${error}`}</Problem> : <p className="p-4 text-body-regular text-text-secondary">Loading…</p>;
  if (tab === 'map') return <><Suspense fallback={<p className="p-6 text-body-medium text-text-secondary">Loading the map…</p>}><MapPage home={home} open={open} back={() => go('overview')} say={say} version={version} /></Suspense>{extras}</>;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-title-2-medium text-text-primary">Find customers</h1><p className="text-body-regular text-text-secondary">{TABS.find((t) => t[0] === tab)?.[3]}</p></div>
        <div className="flex items-center gap-2">{['leads', 'software'].includes(tab) && <Filter label="Country" options={Object.keys(COUNTRIES)} text={(c) => COUNTRIES[c]} value={country} onChange={setCountry} />}<Button leadingIcon={RiMapLine} onClick={() => go('map')}>Open map</Button></div>
      </div>
      <div className="overflow-x-auto overflow-y-hidden"><Tabs selectedKey={tab} onSelectionChange={(k) => { if (k === tab) return; setFrom({}); go(String(k)); }}><TabList aria-label="Find customers">{TABS.map(([key, label, icon]) => <Tab key={key} id={key} icon={icon}>{label}</Tab>)}</TabList></Tabs></div>
      {error && <Problem>{`Could not refresh: ${error}`}</Problem>}
      {tab === 'overview' && <Overview home={home} mark={mark} open={open} search={(name) => { setAt(name); go('find'); }} leads={(to) => { setCountry('NP'); setFrom(to); go('leads'); }} />}
      {tab === 'find' && <FindPlaces home={home} at={at} setAt={setAt} search={search} />}
      {tab === 'leads' && <Leads key={country + JSON.stringify(from)} country={country} start={from} open={open} mark={mark} version={version} />}
      {tab === 'software' && <Software country={country} open={open} search={search} say={say} version={version} bump={bump} />}
      {tab === 'customers' && <Customers home={home} open={open} mark={mark} search={search} version={version} bump={bump} />}
      {tab === 'runs' && <Runs runs={home.runs} />}
      {extras}
    </>
  );
}
