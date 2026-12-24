// Parts shared by the "Find customers" tabs.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Focusable } from 'react-aria-components';
import { RiMapPinLine, RiPhoneLine, RiWhatsappLine, RiEyeLine } from '@remixicon/react';
import { Chip } from 'components/base/badges/chip';
import { Avatar } from 'components/base/avatar/avatar';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
import { Tooltip, TooltipTrigger } from 'components/base/tooltip/tooltip';
import { Two } from 'pages/platform/components/kit';
import { placeOf, typeName, whatsappUrl } from './logic';

export const STAGES = ['To contact', 'Contacted', 'Replied', 'Demo', 'Customer'];
export const STATUS = [...STAGES, 'Said no'];
const COLOR = { 'To contact': 'rose', Contacted: 'yellow', Replied: 'blue', Demo: 'purple', Customer: 'lime', 'Said no': 'neutral' };
export const NEXT = { 'To contact': ['Contacted', 'Mark contacted'], Contacted: ['Replied', 'Mark replied'], Replied: ['Demo', 'Mark demo'], Demo: ['Customer', 'Mark customer'] };
// Same colours as the original map.
export const AREA = { reached: ['We are here', '#12805C'], partial: ['Talking to some', '#E0A030'], untouched: ['Found, nobody contacted', '#E04B35'], empty: ['Searched, nothing found', '#B9BFBC'], unsearched: ['Not searched yet', '#8E9692'] };
export const areaLine = (a) => (a.found ? `${a.reached} of ${a.found} contacted` : AREA[a.state][0]);
export const dayOf = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kathmandu' });
export const timeOf = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kathmandu' });
export const initials = (s) => s.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
export const openLink = (url) => window.open(url, '_blank', 'noopener,noreferrer');
export const call = (phone) => { window.location.href = `tel:${phone}`; };

export const Dot = ({ s }) => <span title={AREA[s][0]} className="size-2.5 shrink-0 rounded-full" style={{ background: AREA[s][1] }} />;
export const Status = ({ s }) => <Chip color={COLOR[s]}>{s}</Chip>;
export const None = () => <span className="text-text-tertiary">—</span>;
export const Tip = ({ text, children }) => <TooltipTrigger delay={150}><Focusable>{children}</Focusable><Tooltip size="md">{text}</Tooltip></TooltipTrigger>;
export const Phone = ({ v }) => <span className="shrink-0 text-body-regular whitespace-nowrap tabular-nums text-text-secondary">{v || 'No phone'}</span>;
export const Box = ({ title, children }) => <section className="rounded-2xl border border-separator-border px-4 py-3"><h3 className="pb-1 text-body-medium text-text-primary">{title}</h3>{children}</section>;
export const Problem = ({ children }) => <p role="alert" className="rounded-2xl bg-status-rose-background px-4 py-3 text-body-medium text-status-rose-text">{children}</p>;
export const Toggle = ({ label, value, options, onChange }) => (
  <SegmentedControl aria-label={label} selectedKeys={[value]} onSelectionChange={(k) => { const v = [...k][0]; if (v) onChange(String(v)); }}>
    {options.map((o) => <SegmentedControlItem key={o} id={o}>{o}</SegmentedControlItem>)}
  </SegmentedControl>
);
export const PlaceRow = ({ a, on, onClick }) => (
  <button type="button" aria-pressed={!!on} onClick={onClick} className={`flex w-full items-center gap-3 rounded-xl p-2 text-start hover:bg-background-secondary-hover ${on ? 'bg-background-secondary-default' : ''}`}>
    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-background-tertiary-default text-text-secondary"><RiMapPinLine className="size-4" aria-hidden /></span>
    <span className="min-w-0 flex-1"><span className="block truncate text-body-medium text-text-primary">{a.name}</span>
      <span className="block truncate text-caption-1-regular text-text-tertiary">{a.state === 'untouched' ? `Found ${a.found}, nobody contacted` : a.found ? `${AREA[a.state][0]} · ${areaLine(a)}` : areaLine(a)}</span></span>
    <Dot s={a.state} />
  </button>
);
export const Branch = ({ title, note, children }) => (
  <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2 text-body-medium text-text-primary">{title}{children}</span><span className="block text-caption-1-regular text-text-tertiary">{note}</span></span>
);
export const LastSearch = ({ run }) => run && (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl bg-status-lime-background px-4 py-3 text-body-regular text-status-lime-text">
    <span className="flex items-center gap-2 text-body-medium"><span className="size-2 rounded-full bg-current" />Last search</span>
    <span>{run.place || run.kind}</span><span>{timeOf(run.created_at)}</span><span>{`${run.step} searches`}</span><span>{`${run.seen} places seen`}</span>
  </div>
);

// Table columns. `sort` is the name the database sorts by.
const col = {
  name: { label: 'Business', w: 'w-[260px]', sort: 'name', cell: (r) => <span className="flex items-center gap-2.5"><Avatar size="sm" color="neutral" initials={initials(r.name)} /><Two a={r.name} b={typeName(r.type)} /></span> },
  area: { label: 'Area', sort: 'place', cell: (r) => r.place || <None /> },
  rating: { label: 'Rating', sort: 'rating', cell: (r) => r.rating ?? <None /> },
  reviews: { label: 'Reviews', sort: 'reviews', cell: (r) => r.reviews ?? <None /> },
  phone: { label: 'Phone', cell: (r) => r.phone || <None /> },
  website: { label: 'Website', cell: (r) => (r.website ? <span className="block max-w-[220px] truncate">{r.website.replace(/^https?:\/\/(www\.)?/i, '')}</span> : <None />) },
  email: { label: 'Email', cell: (r) => r.email || <None /> },
  software: { label: 'Uses now', cell: (r) => r.software || <None /> },
  last: { label: 'Last contact', cell: (r) => (r.last ? dayOf(r.last) : <None />) },
  status: { label: 'Status', cell: (r) => <Status s={r.status} /> },
};
export const COLS = {
  'Work view': [col.name, col.area, col.rating, col.reviews, col.phone, col.status],
  'Contact info': [col.name, col.phone, col.email, col.website, col.status],
  'All fields': [col.name, col.area, col.rating, col.reviews, col.phone, col.email, col.website, col.software, col.last, col.status],
  Software: [col.name, col.area, col.phone, col.website, col.status],
};
export const rowActions = (open) => (r) => {
  const wa = whatsappUrl(r.phone);
  return [...(wa ? [{ icon: RiWhatsappLine, label: 'WhatsApp', onClick: () => openLink(wa) }] : r.phone ? [{ icon: RiPhoneLine, label: 'Call', onClick: () => call(r.phone) }] : []),
    { icon: RiEyeLine, label: 'Open', onClick: () => open(r.id) }];
};
export const whereOf = (r) => [placeOf(r), r.city && r.city !== r.area && r.area ? r.city : null].filter(Boolean).join(', ');

const kept = new Map(); // what each read returned last, so going back to a tab shows it at once
// Reads again when `key` or `version` changes. The old answer stays on screen meanwhile, and only the newest answer counts.
export function useRead(key, read, version = 0) {
  const [state, setState] = useState(() => ({ key, data: kept.get(key), error: '' }));
  const latest = useRef(0); const fn = useRef(read); fn.current = read;
  const run = useCallback(() => {
    const mine = ++latest.current;
    return fn.current().then((data) => { kept.set(key, data); if (mine === latest.current) setState({ key, data, error: '' }); }, (e) => { if (mine === latest.current) setState((s) => ({ ...s, error: e.message })); });
  }, [key]);
  useEffect(() => { if (kept.has(key)) setState({ key, data: kept.get(key), error: '' }); run(); return () => { latest.current += 1; }; }, [run, key, version]);
  return { data: state.data, error: state.error, reload: run };
}
// The value once it has been still for a moment, for search boxes.
export function useSettled(value, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
