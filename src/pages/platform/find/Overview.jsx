import React, { useState } from 'react';
import { RiWhatsappLine } from '@remixicon/react';
import { Button } from 'components/base/buttons/button';
import { ProgressBar } from 'components/base/progress/progress';
import { Grid, Section } from 'pages/platform/components/kit';
import { AREA, LastSearch, PlaceRow, Tip, dayOf, openLink } from './parts';
import { pct, placeOf, typeName, whatsappUrl } from './logic';

const REACHED = 'var(--color-accent-500)'; const LEFT = 'color-mix(in srgb, var(--color-text-tertiary) 45%, transparent)';
const RAMP = ['color-mix(in srgb, var(--color-accent-500) 60%, white)', 'color-mix(in srgb, var(--color-accent-500) 80%, white)', REACHED, 'color-mix(in srgb, var(--color-accent-500) 80%, black)', 'color-mix(in srgb, var(--color-accent-500) 60%, black)'];
const Kpi = ({ color, label, value, note, share, onClick }) => (
  <button type="button" onClick={onClick} className="flex flex-col rounded-2xl border border-separator-border bg-background-primary-default p-4 text-start hover:border-border-button-hover hover:shadow-spa-resting focus-visible:outline-2 focus-visible:outline-accent-500">
    <span className="flex items-center gap-2 text-body-medium text-text-secondary"><span className="size-2.5 rounded-full" style={{ background: color }} />{label}</span>
    <span className="mt-1 text-[38px] leading-[1.15] font-semibold tracking-tight tabular-nums text-text-primary">{value}</span>
    <span className="text-caption-1-regular text-text-secondary">{note}</span>
    <span className="mt-3 block h-1.5 w-full overflow-hidden rounded-full" style={{ background: 'color-mix(in srgb, var(--color-text-tertiary) 22%, transparent)' }}><span className="block h-full rounded-full" style={{ width: `${Math.min(100, share)}%`, background: color }} /></span>
  </button>
);
// A card that shows its chart or the same numbers as a table.
function Flip({ title, note, chart, cols, rows }) {
  const [table, setTable] = useState(false);
  return <Section title={title} note={note} action={<Button size="small" variant="secondary" onClick={() => setTable(!table)}>{table ? 'Chart' : 'Table'}</Button>}>{table ? <div className="max-h-[360px] overflow-auto"><Grid label={title} cols={cols} rows={rows} num={cols.map((_, i) => i).slice(1)} /></div> : chart}</Section>;
}
// Label, bar, number on one line. parts: [width %, colour].
const BarRow = ({ label, parts, value, note, tip, onClick }) => (
  <Tip text={tip}><button type="button" onClick={onClick} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-1.5 text-start hover:bg-background-secondary-hover">
    <span className="w-24 shrink-0 truncate text-body-regular text-text-primary">{label}</span>
    <span className="flex min-w-0 flex-1 items-center gap-0.5">{parts.map(([w, c], i) => <span key={i} className="h-[18px] min-w-[3px] rounded-[4px]" style={{ width: `${w * 0.7}%`, background: c }} />)}
      <span className="ps-2 text-body-medium whitespace-nowrap tabular-nums text-text-primary">{value}{note && <span className="ps-1.5 text-body-regular text-text-tertiary">{note}</span>}</span></span>
  </button></Tip>
);
function Outreach({ days }) {
  const peak = days.reduce((a, d) => (d.c > a.c ? d : a)); const times = (c) => `${c} ${c === 1 ? 'contact' : 'contacts'}`;
  const top = Math.max(4, Math.ceil(peak.c / 2) * 2);
  return (
    <Flip title="Outreach, last 14 days" note={`${times(days.reduce((t, d) => t + d.c, 0))} logged`} cols={['Day', 'Contacts']} rows={days.map((d) => [dayOf(d.day), d.c])} chart={<div className="pt-3">
      <div className="relative ms-7 h-[270px]">
        {[0, 0.5, 1].map((f) => <div key={f} className="absolute inset-x-0 border-t border-separator-border" style={{ bottom: `${f * 100}%` }}><span className="absolute end-full -translate-y-1/2 pe-2 text-caption-1-regular tabular-nums text-text-tertiary">{top * f}</span></div>)}
        <div className="absolute inset-0 flex items-end gap-1.5">{days.map((d) => <Tip key={d.day} text={`${dayOf(d.day)}: ${times(d.c)}`}><span role="img" tabIndex={0} aria-label={`${dayOf(d.day)}: ${times(d.c)}`} className="group flex h-full flex-1 flex-col items-center justify-end">
          {d === peak && d.c > 0 && <span className="pb-1 text-caption-1-medium text-text-primary">{d.c}</span>}<span className="w-full rounded-t-md bg-accent-500 group-hover:opacity-80" style={{ height: `${(d.c / top) * 100}%` }} /></span></Tip>)}</div>
      </div>
      <div className="ms-7 flex gap-1.5 pt-2">{days.map((d, i) => <span key={d.day} className="relative h-4 flex-1">{i % 3 === 1 && <span className="absolute left-1/2 -translate-x-1/2 text-caption-1-regular whitespace-nowrap text-text-tertiary">{dayOf(d.day)}</span>}</span>)}</div>
    </div>} />
  );
}

export default function Overview({ home, mark, open, search, leads }) {
  const { areas, have, call, days, runs } = home; const count = (...x) => x.reduce((t, s) => t + (home.counts[s] || 0), 0);
  const n = Object.values(home.counts).reduce((t, c) => t + c, 0);
  const todo = count('To contact'); const prog = count('Contacted', 'Replied', 'Demo'); const ours = count('Customer'); const searched = areas.filter((a) => a.state !== 'unsearched').length;
  // Contacted includes everyone we reached, also those who said no, like the original.
  const steps = [['Found', n, 'All leads'], ['Contacted', n - todo, 'In progress'], ['Replied', count('Replied', 'Demo', 'Customer'), 'In progress'], ['Demo', count('Demo', 'Customer'), 'In progress'], ['Customer', ours, 'Ours']];
  const order = { untouched: 0, unsearched: 1, partial: 2, reached: 3, empty: 4 };
  const next = [...areas].sort((a, b) => order[a.state] - order[b.state] || b.found - a.found).slice(0, 5);
  const byArea = areas.filter((a) => a.found).sort((a, b) => b.found - a.found); const most = byArea[0]?.found || 1;
  const fields = [['Phone', have.phone], ['Website', have.website], ['Email', have.email], ['Map position', have.map]];
  return (
    <>
      <LastSearch run={runs[0]} />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi color={RAMP[0]} label="Found" value={n} note={`${searched} of ${areas.length} places searched`} share={pct(searched, areas.length)} onClick={() => leads({ step: 'All leads' })} />
        <Kpi color={AREA.untouched[1]} label="To contact" value={todo} note={`${have.todoPhone} have a phone number`} share={pct(todo, n)} onClick={() => leads({ step: 'To contact' })} />
        <Kpi color={AREA.partial[1]} label="In progress" value={prog} note={`${count('Replied')} replied · ${count('Demo')} at demo`} share={pct(prog, n)} onClick={() => leads({ step: 'In progress' })} />
        <Kpi color={AREA.reached[1]} label="Zennly customers" value={ours} note={`${ours === 1 ? 'branch' : 'branches'}, from ${have.brands} of our businesses`} share={pct(ours, n)} onClick={() => leads({ step: 'Ours' })} />
      </div>
      <div className="grid gap-3 xl:grid-cols-[7fr_5fr] [&>*]:min-w-0">
        <Flip title="Pipeline" note="How far the businesses we found have got" cols={['Stage', 'Businesses', '% of found', '% of previous']} rows={steps.map(([l, v], i) => [l, v, `${pct(v, n)}%`, i ? `${pct(v, steps[i - 1][1])}%` : '—'])}
          chart={<div className="space-y-5 py-2">{steps.map(([l, v, step], i) => <BarRow key={l} label={l} parts={[[pct(v, n), RAMP[i]]]} value={v} note={`${pct(v, n)}%`} tip={`${v} of ${n} found${i ? `, ${pct(v, steps[i - 1][1])}% of ${steps[i - 1][0].toLowerCase()}` : ''}`} onClick={() => leads({ step })} />)}</div>} />
        <Section title="Go here next" note="Places nobody has contacted come first. Click one to search it."><div className="-mx-2">{next.map((a) => <PlaceRow key={a.id} a={a} onClick={() => search(a.name)} />)}</div></Section>
        <Section title="Call these first" note="Most reviews first, only those with a phone">
          {call.length ? <div className="-mx-2 overflow-x-auto"><table className="w-full"><thead><tr className="border-b border-separator-border text-caption-1-medium text-text-tertiary">{['Business', 'Area', 'Reviews', 'Actions'].map((h, i) => <th key={h} scope="col" className={`px-2 pb-2 font-medium ${i > 1 ? 'text-end' : 'text-start'} ${i === 1 || i === 2 ? 'max-sm:hidden' : ''}`}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-separator-border">{call.map((r) => { const wa = whatsappUrl(r.phone); return <tr key={r.id} className="hover:bg-background-secondary-hover">
              <td className="px-2 py-2.5"><button type="button" onClick={() => open(r.id)} className="text-start"><span className="block text-body-medium text-text-primary hover:underline">{r.name}</span><span className="block text-caption-1-regular text-text-tertiary">{`${typeName(r.type)} · ${r.phone}`}</span><span className="block text-caption-1-regular text-text-tertiary sm:hidden">{`${placeOf(r)} · ${r.reviews || 0} reviews`}</span></button></td>
              <td className="px-2 text-body-regular text-text-primary max-sm:hidden">{placeOf(r)}</td><td className="px-2 text-end text-body-regular tabular-nums text-text-primary max-sm:hidden">{r.reviews || 0}</td>
              <td className="px-2"><span className="flex justify-end gap-2 max-sm:flex-col max-sm:items-end max-sm:py-2">{wa && <Button size="small" leadingIcon={RiWhatsappLine} onClick={() => openLink(wa)}>Message</Button>}<Button size="small" variant="secondary" onClick={() => mark(r.id, 'Contacted')}>Mark contacted</Button></span></td></tr>; })}</tbody></table></div>
            : <p className="py-10 text-center text-body-regular text-text-tertiary">No businesses with a phone are waiting. Run a search to find more.</p>}
        </Section>
        <Outreach days={days} />
        <Flip title="Coverage by area" note="Contacted against found, most businesses first" cols={['Area', 'Found', 'Contacted', '% contacted']} rows={byArea.map((a) => [a.name, a.found, a.reached, `${pct(a.reached, a.found)}%`])}
          chart={<><div className="flex gap-4 text-caption-1-medium text-text-secondary">{[['Contacted', REACHED], ['Not contacted yet', LEFT]].map(([l, c]) => <span key={l} className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: c }} />{l}</span>)}</div>
            <div>{byArea.slice(0, 10).map((a) => <BarRow key={a.id} label={a.name} parts={[...(a.reached ? [[(a.reached / most) * 100, REACHED]] : []), ...(a.found > a.reached ? [[((a.found - a.reached) / most) * 100, LEFT]] : [])]} value={`${a.reached}/${a.found}`} tip={`${a.found} found, ${a.reached} contacted (${pct(a.reached, a.found)}%). Click to open the list.`} onClick={() => leads({ area: a.name })} />)}</div>
            {byArea.length > 10 && <p className="text-caption-1-regular text-text-tertiary">{`+ ${byArea.length - 10} more areas in the table view`}</p>}</>} />
        <Flip title="How complete the list is" note="Share of businesses that have each detail" cols={['Detail', 'Have it', 'Of']} rows={fields.map(([l, v]) => [l, v, n])}
          chart={<div className="space-y-5 py-2">{fields.map(([l, v]) => <div key={l} className="flex items-center gap-3"><span className="w-24 shrink-0 text-body-regular text-text-primary">{l}</span><ProgressBar aria-label={l} showValueLabel={false} value={pct(v, n)} className="flex-1" /><span className="w-10 text-end text-body-medium tabular-nums text-text-primary">{pct(v, n)}%</span></div>)}</div>} />
      </div>
    </>
  );
}
