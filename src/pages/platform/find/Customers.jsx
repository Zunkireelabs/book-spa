// Every branch is a customer of its own, grouped under its business.
import React, { useRef, useState } from 'react';
import { RiAddLine, RiSearchLine, RiUploadLine } from '@remixicon/react';
import { Button } from 'components/base/buttons/button';
import { Chip } from 'components/base/badges/chip';
import { Checkbox } from 'components/base/checkbox/checkbox';
import { Input } from 'components/base/input/input';
import { ProgressBar } from 'components/base/progress/progress';
import { Select, SelectItem } from 'components/base/select/select';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';
import { FileUpload } from 'components/base/file-upload/file-upload';
import { SettingGroup, SettingRow } from 'components/ui/SettingRows';
import { Section, Two } from 'pages/platform/components/kit';
import { Filter } from 'pages/platform/components/DataTable';
import { addCustomers, listProspects } from 'services/platformFindApi';
import { AREA, Box, Branch, Phone, Problem, whereOf, useRead, useSettled } from './parts';
import { branches, groupByBrand, placeOf, readCustomersCsv } from './logic';

const REGIONS = { 'Kathmandu valley': 'valley', 'All of Nepal': 'nepal' };
const keyOf = (b) => b.place_id || b.url || b.name;

function FoundBrand({ found, isOurs, save, busy }) {
  const [off, setOff] = useState([]); const [name, setName] = useState(found.brand);
  const picked = found.branches.filter((b) => !isOurs(b) && !off.includes(keyOf(b)));
  return (
    <div className="rounded-2xl border border-separator-border">
      <div className="flex items-end gap-2 px-4 pt-3"><Input label="Business name" className="min-w-0 flex-1" value={name} onChange={setName} /><span className="pb-2"><Chip color="lime">{branches(found.branches.length)}</Chip></span></div>
      <p className="px-4 py-2 text-body-regular text-text-secondary">Untick any place that is not theirs.</p>
      <ul className="divide-y divide-separator-border border-y border-separator-border">{found.branches.map((b) => { const ours = isOurs(b); return <li key={keyOf(b)} className="flex items-center gap-3 px-4 py-2.5">
        <Checkbox aria-label={b.name} isDisabled={ours} isSelected={ours || !off.includes(keyOf(b))} onChange={(on) => setOff((x) => (on ? x.filter((y) => y !== keyOf(b)) : [...x, keyOf(b)]))} />
        <Branch title={b.name} note={b.address || 'No address'}>{ours && <Chip color="lime">Already ours</Chip>}</Branch><Phone v={b.phone} /></li>; })}</ul>
      <div className="flex justify-end p-3"><Button disabled={!picked.length || !name.trim() || busy} onClick={() => save(name.trim(), picked.map(({ place_id, ...b }) => ({ ...b, google_id: place_id })))}>{picked.length ? `Add ${branches(picked.length)} as ${picked.length === 1 ? 'a customer' : 'customers'}` : 'Nothing to add'}</Button></div>
    </div>
  );
}

export default function Customers({ home, open, mark, search, version, bump }) {
  const { run, online, busy: searching, start, stop, clear } = search;
  const [q, setQ] = useState(''); const [region, setRegion] = useState('Kathmandu valley'); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [done, setDone] = useState(''); const [form, setForm] = useState(null); const [upload, setUpload] = useState(null); const input = useRef(null);
  const t = q.trim(); const text = useSettled(t); const look = run?.kind === 'Lookup' ? run : null; const looking = look && ['Waiting', 'Searching'].includes(look.state);
  const mine = { country: 'NP', statuses: ['Customer'], limit: 500, sort: 'place' };
  const list = useRead('customers', () => listProspects(mine), version); const ours = list.data?.rows || []; const groups = groupByBrand(ours);
  const ask = { country: 'NP', statuses: ['To contact', 'Contacted', 'Replied', 'Demo', 'Said no'], q: text, limit: 4 };
  const near = useRead(`near:${text}`, () => (text.length > 1 ? listProspects(ask) : Promise.resolve({ rows: [] })), version);
  const hits = !look && text.length > 1 ? near.data?.rows || [] : [];
  const isOurs = (b) => ours.some((c) => (b.place_id && c.google_id === b.place_id) || (b.phone && c.phone === b.phone && c.name.toLowerCase() === b.name.toLowerCase()));
  const lookup = (name) => { setQ(name); setDone(''); setError(''); start('Lookup', name, { query: name, region: REGIONS[region] }); };
  const add = async (brands) => {
    setBusy(true); setError(''); let n = 0;
    try { for (const [brand, rows] of brands) n += await addCustomers(brand, rows); return n; } catch (e) { setError(`${n ? `${branches(n)} added, then it stopped: ` : ''}${e.message}`); return null; } finally { setBusy(false); bump(); }
  };
  const save = async (brand, rows) => { const n = await add([[brand, rows]]); if (n === null) return; setDone(`${brand}: ${branches(n)} added as ${n === 1 ? 'a customer' : 'customers'}.`); clear(); setQ(''); setForm(null); };
  const setBranch = (k, p) => setForm({ ...form, branches: form.branches.map((b, x) => (x === k ? { ...b, ...p } : b)) });
  const areas = home.areas.map((a) => a.name);
  return (
    <div className="grid items-start gap-3 xl:grid-cols-[7fr_5fr] [&>*]:min-w-0">
      <Section title="Add a Zennly customer" note="Type the business name. We show every branch with its phone. One click adds them all.">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (t.length > 1 && !searching) lookup(t); }}>
          <Input ref={input} label="Business name or phone" placeholder="Try: Nuad Thai Spa" leadingIcon={RiSearchLine} value={q} onChange={(v) => { setQ(v); setDone(''); if (look && !looking) clear(); }} />
          <div className="flex flex-wrap gap-2"><Filter label="Where to look" options={Object.keys(REGIONS)} value={region} onChange={setRegion} /><Button type="submit" leadingIcon={RiSearchLine} disabled={t.length < 2 || searching}>Search Google Maps</Button></div>
        </form>
        {done && <p role="status" className="rounded-2xl bg-status-lime-background px-4 py-3 text-body-medium text-status-lime-text">{done}</p>}
        {error && !form && !upload && <Problem>{error}</Problem>}
        {hits.length > 0 && <div><p className="text-caption-1-medium text-text-tertiary">Already in your lists</p><ul className="divide-y divide-separator-border">{hits.map((r) => <li key={r.id} className="flex items-center justify-between gap-3 py-2.5"><span className="min-w-0"><span className="block text-body-medium text-text-primary">{r.name}</span><span className="block text-caption-1-regular text-text-tertiary">{`${placeOf(r)} · ${r.phone || 'No phone'}`}</span></span><Button size="small" variant="secondary" onClick={async () => { if (await mark(r.id, 'Customer')) setDone(`${r.name} is now a customer.`); }}>Add</Button></li>)}</ul></div>}
        {looking && <div className="space-y-2"><ProgressBar label={look.state === 'Waiting' && !online ? 'Waiting for the search computer' : `Looking up "${look.params.query}" on Google Maps`} isIndeterminate /><Button size="small" variant="secondary" onClick={stop}>Cancel</Button></div>}
        {look && !looking && look.state !== 'Finished' && look.state !== 'Stopped' && <Problem>{look.message || 'The search did not finish.'}</Problem>}
        {look?.state === 'Finished' && <>
          {!look.result?.brands?.length ? <p className="text-body-regular text-text-secondary">{`Google Maps has nothing called "${look.params.query}" there. Try all of Nepal, or add it by hand.`}</p>
            : !look.result.exact && <p className="text-body-regular text-text-secondary">Nothing has exactly that name. These are the closest places.</p>}
          {look.result?.brands?.map((b) => <FoundBrand key={`${look.id}:${keyOf(b.branches[0])}`} found={b} isOurs={isOurs} save={save} busy={busy} />)}</>}
        <SettingGroup label="Other ways to add">
          <SettingRow title="Not on Google?" hint="Type the business and its branches yourself."><Button size="small" variant="secondary" leadingIcon={RiAddLine} onClick={() => { setError(''); setForm({ name: '', branches: [{ area: areas[0] || '', phone: '' }] }); }}>Add by hand</Button></SettingRow>
          <SettingRow title="Import many at once" hint="A CSV with one branch per line: business, branch, phone."><Button size="small" variant="secondary" leadingIcon={RiUploadLine} onClick={() => { setError(''); setUpload({ good: [], skipped: [] }); }}>Import</Button></SettingRow>
        </SettingGroup>
      </Section>
      <Section title="Our customers" note={`${ours.length} ${ours.length === 1 ? 'customer' : 'customers'} from ${groups.length} ${groups.length === 1 ? 'business' : 'businesses'}. Each branch counts as one.`}>
        {list.error && <Problem>{`Could not load the customers: ${list.error}`}</Problem>}
        {groups.map(([name, rows]) => <div key={name} className="rounded-2xl border border-separator-border">
          <div className="flex flex-wrap items-center gap-2 px-4 py-3"><span className="text-body-medium text-text-primary">{name}</span><Chip color="lime">{branches(rows.length)}</Chip><Button className="ms-auto" size="small" variant="secondary" leadingIcon={RiAddLine} disabled={searching} onClick={() => { lookup(name); input.current?.scrollIntoView?.({ block: 'center' }); }}>Add branch</Button></div>
          <ul className="divide-y divide-separator-border border-t border-separator-border">{rows.map((r) => <li key={r.id}><button type="button" onClick={() => open(r.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-background-secondary-hover"><span className="size-2.5 shrink-0 rounded-full" style={{ background: AREA.reached[1] }} /><Branch title={placeOf(r)} note={whereOf(r)} /><Phone v={r.phone} /></button></li>)}</ul>
        </div>)}
        {list.data && !groups.length && <p className="text-body-regular text-text-tertiary">No customers here yet.</p>}
      </Section>
      {form && <Drawer isOpen onOpenChange={(o) => !o && setForm(null)} aria-label="Add by hand"><DrawerHeader title="Add by hand" description="Each branch is saved as its own customer." /><DrawerBody className="space-y-3">
        {error && <Problem>{error}</Problem>}
        <Input label="Business name" isRequired value={form.name} onChange={(name) => setForm({ ...form, name })} />
        {form.branches.map((b, k) => <div key={k} className="space-y-3 rounded-2xl border border-separator-border p-3"><p className="flex min-h-8 items-center justify-between text-body-medium text-text-primary">{`Branch ${k + 1}`}{form.branches.length > 1 && <Button size="small" variant="ghost" onClick={() => setForm({ ...form, branches: form.branches.filter((_, x) => x !== k) })}>Remove</Button>}</p>
          <Select label="Area" className="w-full" selectedKey={b.area} onSelectionChange={(v) => setBranch(k, { area: String(v) })}>{areas.map((o) => <SelectItem key={o} id={o} textValue={o}>{o}</SelectItem>)}</Select><Input label="Phone" type="tel" value={b.phone} onChange={(phone) => setBranch(k, { phone })} /></div>)}
        <Button variant="secondary" leadingIcon={RiAddLine} onClick={() => setForm({ ...form, branches: [...form.branches, { area: areas.find((x) => !form.branches.some((b) => b.area === x)) || areas[0], phone: '' }] })}>Add another branch</Button>
      </DrawerBody><DrawerFooter><Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button disabled={!form.name.trim() || busy} onClick={() => save(form.name.trim(), form.branches)}>{`Save ${branches(form.branches.length)}`}</Button></DrawerFooter></Drawer>}
      {upload && <Drawer isOpen onOpenChange={(o) => !o && setUpload(null)} aria-label="Import customers"><DrawerHeader title="Import customers" description="One branch per line: business, branch, phone. Lines with the same business are grouped." /><DrawerBody className="space-y-3">
        {error && <Problem>{error}</Problem>}
        <FileUpload allowedExtensions={['csv']} onUploadComplete={(file) => file.text().then((csv) => setUpload(readCustomersCsv(csv, ours)))} />
        {upload.good.length > 0 && <Box title={`Ready to add: ${branches(upload.good.length)}`}><ul className="divide-y divide-separator-border">{upload.good.map((b, k) => <li key={k} className="flex items-center gap-3 py-2"><Two a={b.brand} b={b.area} /><span className="ms-auto"><Phone v={b.phone} /></span></li>)}</ul></Box>}
        {upload.skipped.length > 0 && <Box title={`Skipped: ${upload.skipped.length}`}>{upload.skipped.map((x) => <p key={x} className="py-1 text-body-regular text-text-secondary">{x}</p>)}</Box>}
      </DrawerBody><DrawerFooter><Button variant="secondary" onClick={() => setUpload(null)}>Cancel</Button><Button disabled={!upload.good.length || busy} onClick={async () => { const n = await add(groupByBrand(upload.good, (b) => b.brand)); if (n === null) return; setDone(`${branches(n)} imported as ${n === 1 ? 'a customer' : 'customers'}.`); setUpload(null); }}>{upload.good.length ? `Add ${branches(upload.good.length)}` : 'Nothing to add yet'}</Button></DrawerFooter></Drawer>}
    </div>
  );
}
