import React, { useState } from 'react';
import { RiArrowRightLine, RiMapPinLine, RiPhoneLine, RiWhatsappLine } from '@remixicon/react';
import { Avatar } from 'components/base/avatar/avatar';
import { Button } from 'components/base/buttons/button';
import { Chip } from 'components/base/badges/chip';
import { Input } from 'components/base/input/input';
import { Select, SelectItem } from 'components/base/select/select';
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from 'components/base/drawer/drawer';
import { getProspect, moveToLeads, updateProspect } from 'services/platformFindApi';
import { Box, Problem, STATUS, Status, Toggle, call, dayOf, initials, openLink, useRead } from './parts';
import { COUNTRIES, mapsUrl, placeOf, siteUrl, typeName, whatsappUrl } from './logic';

const Out = ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer" className="break-all underline">{children}</a>;

export default function BusinessPanel({ id, open, onClose, version, bump }) {
  const { data: r, error } = useRead(`one:${id}`, () => getProspect(id), version);
  const [note, setNote] = useState(''); const [how, setHow] = useState('Call'); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState('');
  const write = async (fn) => { setBusy(true); setFailed(''); try { await fn(); bump(); return true; } catch (e) { setFailed(e.message); return false; } finally { setBusy(false); } };
  if (!r) return <Drawer isOpen onOpenChange={(o) => !o && onClose()} size="lg" placement="end" aria-label="Business"><DrawerHeader title="Business" /><DrawerBody>{error ? <Problem>{`Could not load this business: ${error}`}</Problem> : <p className="text-body-regular text-text-secondary">{r === null ? 'This business is no longer in the list.' : 'Loading…'}</p>}</DrawerBody></Drawer>;
  const wa = whatsappUrl(r.phone); const socials = [['Instagram', r.instagram], ['Facebook', r.facebook]].filter((x) => x[1]);
  const facts = [['Type', typeName(r.type)], ['Area', `${placeOf(r)}, ${COUNTRIES[r.country] || r.country}`], ['Address', r.address || 'Not known'], ['Rating', r.rating ? `${r.rating}${r.reviews ? ` from ${r.reviews} reviews` : ''}` : 'No rating'], ['Uses now', r.software || 'No software found'],
    ['Website', r.website ? <Out href={siteUrl(r.website)}>{r.website.replace(/^https?:\/\//i, '')}</Out> : 'None'], ['Email', r.email ? <a href={`mailto:${r.email}`} className="break-all underline">{r.email}</a> : 'None'], ...socials.map(([k, v]) => [k, <Out key={k} href={siteUrl(v)}>{v.replace(/^https?:\/\/(www\.)?/i, '')}</Out>])];
  return (
    <Drawer isOpen onOpenChange={(o) => !o && onClose()} size="lg" placement="end" aria-label={r.name}>
      <DrawerHeader title={r.name} description={`${typeName(r.type)} in ${placeOf(r)}`} />
      <DrawerBody className="flex flex-col gap-3">
        {(failed || error) && <Problem>{failed || error}</Problem>}
        <div className="flex items-center gap-3 rounded-2xl bg-background-secondary-default p-3"><Avatar size="lg" color="lime" initials={initials(r.name)} /><p className="min-w-0 flex-1 truncate text-body-medium text-text-primary">{r.phone || 'No phone'}</p>
          {r.phone && <Button variant="secondary" size="small" iconOnly leadingIcon={RiPhoneLine} aria-label="Call" onClick={() => call(r.phone)} />}{wa && <Button variant="secondary" size="small" iconOnly leadingIcon={RiWhatsappLine} aria-label="WhatsApp" onClick={() => openLink(wa)} />}<Button variant="secondary" size="small" iconOnly leadingIcon={RiMapPinLine} aria-label="Open in Google Maps" onClick={() => openLink(mapsUrl(r))} /></div>
        <Select label="Status" className="w-full" isDisabled={busy} selectedKey={r.status} onSelectionChange={(k) => k !== r.status && write(() => updateProspect(r.id, { status: String(k) }))}>{STATUS.map((o) => <SelectItem key={o} id={o} textValue={o}>{o}</SelectItem>)}</Select>
        <Box title="Details"><dl className="divide-y divide-separator-border">{facts.map(([k, v]) => <div key={k} className="grid grid-cols-[2fr_3fr] gap-3 py-2"><dt className="text-body-regular text-text-tertiary">{k}</dt><dd className="min-w-0 text-body-regular text-text-primary">{v}</dd></div>)}</dl></Box>
        {r.others.length > 0 && <Box title={`Other branches of ${r.brand}`}>{r.others.map((o) => <button key={o.id} type="button" onClick={() => open(o.id)} className="flex w-full items-center justify-between gap-3 py-2 text-start text-body-regular text-text-primary hover:underline"><span>{o.place || o.name}</span><Status s={o.status} /></button>)}</Box>}
        {r.other_places.length > 0 && <Box title="Other addresses we found">{r.other_places.map((o, i) => <p key={i} className="py-1.5 text-body-regular text-text-primary">{[o.address, o.phone].filter(Boolean).join(' · ')}</p>)}</Box>}
        <Box title="Contact history">
          <form className="flex flex-col gap-2 py-1" onSubmit={async (e) => { e.preventDefault(); if (note.trim() && !busy && await write(() => updateProspect(r.id, { channel: how, note }))) setNote(''); }}>
            <Toggle label="How" value={how} options={['Call', 'WhatsApp', 'Visit']} onChange={setHow} /><div className="flex gap-2"><Input aria-label="What happened" placeholder="What happened?" className="min-w-0 flex-1" value={note} onChange={setNote} /><Button type="submit" variant="secondary" disabled={!note.trim() || busy}>Save</Button></div></form>
          {r.touches.map((t) => <div key={t.id} className="mt-2 rounded-xl bg-background-secondary-default px-3 py-2"><p className="text-caption-1-medium text-text-tertiary">{`${dayOf(t.at)} · ${t.channel}`}</p><p className="text-body-regular text-text-primary">{t.note || `Marked ${t.status}`}</p></div>)}
          {!r.touches.length && <p className="py-2 text-body-regular text-text-tertiary">Nobody has contacted them yet.</p>}
        </Box>
      </DrawerBody>
      <DrawerFooter>{r.lead_id ? <Chip color="lime">In New leads</Chip> : r.status === 'Customer' ? <Button variant="secondary" onClick={onClose}>Close</Button>
        : <>{!r.phone && !r.email && <span className="text-caption-1-regular text-text-tertiary">Needs a phone or email first</span>}<Button leadingIcon={RiArrowRightLine} disabled={busy || (!r.phone && !r.email)} onClick={() => write(() => moveToLeads(r.id))}>Move to New leads</Button></>}</DrawerFooter>
    </Drawer>
  );
}
