import React, { useRef, useState } from 'react';
import { RiInstagramLine, RiPlayLine, RiSearchLine, RiStopCircleLine } from '@remixicon/react';
import { Button } from 'components/base/buttons/button';
import { Chip } from 'components/base/badges/chip';
import { Input } from 'components/base/input/input';
import { NumberField } from 'components/base/number-field/number-field';
import { Checkbox } from 'components/base/checkbox/checkbox';
import { Switch } from 'components/base/switch/switch';
import { ProgressBar } from 'components/base/progress/progress';
import { SettingGroup, SettingRow } from 'components/ui/SettingRows';
import { Grid, Section } from 'pages/platform/components/kit';
import { Dot, LastSearch, PlaceRow, Toggle, areaLine } from './parts';

const SERVE = [['Salon & beauty parlour', ['Salon', 'Beauty parlour', 'Nail studio']], ['Spa & wellness', ['Spa']], ['Barbershop', ['Barbershop']], ['Gym & fitness', ['Gym', 'Yoga studio']], ['Pilates', ['Pilates studio']], ['Bridal & makeup', ['Makeup studio', 'Makeup artist']], ['Beauty clinic', ['Beauty clinic']], ['Tattoo studio', ['Tattoo studio']], ['Physiotherapy', ['Physiotherapy clinic']], ['Cleaning services', ['Cleaning service']]];
const QUICK = { Beauty: ['Salon', 'Beauty parlour', 'Nail studio', 'Spa', 'Makeup studio'], Fitness: ['Gym', 'Yoga studio', 'Pilates studio'], Everything: SERVE.flatMap((s) => s[1]), Clear: [] };
const COLOR = { Waiting: 'yellow', Searching: 'yellow', Finished: 'lime', Stopped: 'neutral' };
const MAX_WORDS = 15; // the search tool's own limit

export function RunProgress({ run, online, stop }) {
  if (run.state === 'Waiting') return <div className="flex items-center justify-between gap-3"><p className="text-body-regular text-text-secondary">{online ? 'Starting…' : 'Waiting for the search computer. It starts by itself once that is on.'}</p><Button size="small" variant="secondary" onClick={stop}>Cancel</Button></div>;
  const what = run.kind === 'Research' ? `${run.step} businesses read` : run.kind === 'Software' ? `${run.seen} use it so far` : `${run.seen} seen · ${run.added} new saved`;
  return (
    <>
      <ProgressBar label={run.total ? `${run.kind === 'Software' ? 'Website' : 'Search'} ${Math.min(run.step, run.total)} of ${run.total}` : 'Getting ready'} value={run.total ? (run.step / run.total) * 100 : 0} />
      <div className="flex items-center justify-between gap-3"><p className="text-body-regular text-text-secondary">{what}</p>{run.state === 'Searching' && <Button size="small" variant="secondary" leadingIcon={RiStopCircleLine} disabled={run.stop} onClick={stop}>{run.stop ? 'Stopping…' : 'Stop'}</Button>}</div>
      {run.message && <p className="text-body-regular text-text-secondary">{run.message}</p>}
    </>
  );
}

export default function FindPlaces({ home, at, setAt, search }) {
  const { areas, runs } = home; const { run, online, busy, start, stop } = search;
  const [show, setShow] = useState('All'); const [q, setQ] = useState(''); const [words, setWords] = useState(['Salon', 'Beauty parlour', 'Spa']); const [other, setOther] = useState('');
  const [limit, setLimit] = useState(20); const [watch, setWatch] = useState(true);
  const [picking, setPicking] = useState(false); const [more, setMore] = useState(false); // phone only: place list and extra options open on tap
  const status = useRef(null);
  const a = areas.find((x) => x.name === at) || areas.find((x) => x.state === 'unsearched') || areas[0];
  if (!a) return <Section title="Find places"><p className="text-body-regular text-text-secondary">No places yet. Run the import on the search computer first.</p></Section>;
  const all = [...new Set([...words, ...other.split(',').map((w) => w.trim().slice(0, 60)).filter(Boolean)])]; const total = a.spots * all.length; const tooMany = all.length > MAX_WORDS;
  const go = async (kind, params) => { if (await start(kind, a.name, params)) setTimeout(() => status.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })); }; // after render: the card is hidden on phone until a search runs
  const list = areas.filter((x) => x.name.toLowerCase().includes(q.trim().toLowerCase()) && (show === 'All' || (show === 'Not searched' ? x.state === 'unsearched' : show === 'Gaps' ? x.found && x.reached < x.found : x.state !== 'unsearched')));
  const groups = [['Not searched yet', list.filter((x) => x.state === 'unsearched')], ['Searched', list.filter((x) => x.state !== 'unsearched')]].filter((g) => g[1].length);
  return (
    <>
      <LastSearch run={runs[0]} />
      <div className="grid items-start gap-3 xl:grid-cols-[2fr_3fr] [&>*]:min-w-0">
        <div className={picking ? '' : 'max-sm:hidden'}><Section title="Places" note="Pick where to look. The dot shows how much we have reached there.">
          <div className="overflow-x-auto"><Toggle label="Show places" value={show} options={['All', 'Not searched', 'Gaps', 'Searched']} onChange={setShow} /></div>
          <Input aria-label="Search a place" placeholder="Search a place" leadingIcon={RiSearchLine} value={q} onChange={setQ} />
          <div className="-mx-2 max-h-[300px] space-y-3 overflow-y-auto xl:max-h-[760px]">
            {groups.map(([title, items]) => <div key={title}><p className="px-2 pb-1 text-caption-1-medium text-text-tertiary">{title}</p>{items.map((x) => <PlaceRow key={x.id} a={x} on={x.name === a.name} onClick={() => { setAt(x.name); setPicking(false); }} />)}</div>)}
            {!groups.length && <p className="px-2 py-6 text-center text-body-regular text-text-tertiary">No place matches.</p>}
          </div>
        </Section></div>
        <div className="flex min-w-0 flex-col gap-3">
          <div ref={status} className={run ? '' : 'max-sm:hidden'}><Section title="Search status" note={run ? [run.kind, run.place].filter(Boolean).join(' · ') : 'Choose a place and press Start search.'} action={<Chip color={run ? COLOR[run.state] || 'rose' : 'neutral'}>{run ? run.state : online ? 'Ready' : 'Search computer is off'}</Chip>}>
            {run ? <RunProgress run={run} online={online} stop={stop} /> : <p className="text-body-regular text-text-tertiary">{online ? 'Progress shows here while a search runs.' : 'You can still start a search. It runs once the search computer is on.'}</p>}
          </Section></div>
          {run?.kind === 'Research' && run.result?.length > 0 && <Section title="Research results" note="Best fit for Zennly first."><div className="max-h-[420px] overflow-auto"><Grid label="Research results" cols={['Business', 'Where', 'How they take bookings', 'Phone', 'Score']} num={[4]} rows={run.result.map((r) => [r.name, r.location, r.booking_process, r.public_phone, r.score])} /></div></Section>}
          <Section title="Find businesses" note="Choose what to look for. New businesses are saved to To contact.">
            <div className="flex items-center gap-x-3 rounded-2xl bg-background-secondary-default p-3"><Dot s={a.state} /><span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3"><span className="text-headline-medium text-text-primary">{a.name}</span><span className="text-body-regular text-text-secondary">{a.found ? `${areaLine(a)} · ${a.customers} ${a.customers === 1 ? 'customer' : 'customers'}` : areaLine(a)}</span></span>
              <Button className="shrink-0 sm:hidden" size="small" variant="secondary" aria-expanded={picking} onClick={() => setPicking(!picking)}>{picking ? 'Close list' : 'Change place'}</Button></div>
            <div className="flex flex-wrap items-center gap-2"><span className="text-body-regular text-text-tertiary max-sm:hidden">Quick pick</span>{Object.keys(QUICK).map((k) => <Button key={k} size="small" variant="secondary" onClick={() => setWords(QUICK[k])}>{k}</Button>)}</div>
            <div className="rounded-2xl border border-separator-border max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-2 max-sm:gap-y-3 max-sm:p-3 sm:divide-y sm:divide-separator-border">{SERVE.map(([title, items]) => (
              <div key={title} className="gap-x-3 gap-y-2 px-4 py-3 max-sm:contents sm:grid sm:grid-cols-[2fr_3fr]"><span className="text-body-medium text-text-primary max-sm:hidden">{title}</span>
                <span className="flex-wrap gap-x-5 gap-y-2 max-sm:contents sm:flex">{items.map((w) => <Checkbox key={w} isSelected={words.includes(w)} onChange={(on) => setWords((x) => (on ? [...x, w] : x.filter((y) => y !== w)))}>{w}</Checkbox>)}</span></div>))}</div>
            <Button className="sm:hidden" size="small" variant="ghost" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Fewer options' : 'More options'}</Button>
            <div className={`grid grid-cols-2 gap-3 ${more ? '' : 'max-sm:hidden'}`}><Input label="Other words" placeholder="threading, facial" hint="Separate with commas" value={other} onChange={setOther} /><NumberField label="Save at most" hint="New businesses, up to 200" minValue={1} maxValue={200} value={limit} onChange={(v) => setLimit(v || 1)} /></div>
            <div className={more ? '' : 'max-sm:hidden'}><SettingGroup label="Options"><SettingRow title="Show the browser window" hint="Watch the search on the search computer"><Switch aria-label="Show the browser window" isSelected={watch} onChange={setWatch} /></SettingRow></SettingGroup></div>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-background-secondary-default p-3">
              <p className="min-w-0 flex-1 basis-56 text-body-regular text-text-secondary">{!all.length ? 'Tick at least one thing to look for.' : tooMany ? `Choose up to ${MAX_WORDS} things to look for. You have ${all.length}.` : `${a.spots} spots × ${all.length} ${all.length === 1 ? 'word' : 'words'} = up to ${total} searches. Stops after ${limit} new businesses.`}</p>
              <Button className="max-sm:w-full" leadingIcon={RiPlayLine} disabled={!all.length || tooMany || busy} onClick={() => { setAt(a.name); go('Google Maps', { words: all, limit, watch }); }}>Start search</Button>
            </div>
          </Section>
          <SettingGroup label="More ways to find and check">
            <SettingRow title="Search Instagram and Facebook" hint="Uses the first 4 ticked words and the chosen place. Finds profiles, not phone numbers."><Button size="small" variant="secondary" leadingIcon={RiInstagramLine} disabled={busy || !all.length} onClick={() => go('Instagram and Facebook', { words: all.slice(0, 4) })}>Search</Button></SettingRow>
            <SettingRow title="Research businesses" hint="Reads 30 public websites and scores how well Zennly fits."><Button size="small" variant="secondary" leadingIcon={RiSearchLine} disabled={busy} onClick={() => go('Research', { limit: 30 })}>Research 30</Button></SettingRow>
          </SettingGroup>
        </div>
      </div>
    </>
  );
}
