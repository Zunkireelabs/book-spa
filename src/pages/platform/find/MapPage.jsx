// The coverage map, a full page of its own. Loaded only when opened, because of the map library.
import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { RiArrowLeftLine, RiSearchLine } from '@remixicon/react';
import { Button } from 'components/base/buttons/button';
import { Chip } from 'components/base/badges/chip';
import { Input } from 'components/base/input/input';
import { mapProspects } from 'services/platformFindApi';
import { AREA, Branch, Dot, Phone, PlaceRow, Problem, Toggle, areaLine, useRead } from './parts';
import { branches, brandOf, groupByBrand, placeOf } from './logic';

const float = 'rounded-2xl border border-separator-border bg-background-primary-default shadow-spa-elevated';
const words = (s) => { const el = document.createElement('span'); el.textContent = s; return el; }; // names come from the web: text, never HTML
const pin = (s) => (s === 'To contact' ? AREA.untouched[1] : s === 'Customer' ? AREA.reached[1] : s === 'Said no' ? AREA.unsearched[1] : AREA.partial[1]);

export default function MapPage({ home, open, back, say, version }) {
  const { areas } = home; const read = useRead('map', mapProspects, version); const rows = read.data;
  const el = useRef(null); const map = useRef(null); const layers = useRef({}); const openRef = useRef(open); openRef.current = open;
  const [q, setQ] = useState(''); const [show, setShow] = useState('All'); const [tiles, setTiles] = useState('Map'); const [near, setNear] = useState(false);
  useEffect(() => {
    const m = L.map(el.current, { zoomControl: false, preferCanvas: true, zoomSnap: 0.5 }).setView([27.703, window.innerWidth > 800 ? 85.315 : 85.33], 13); L.control.zoom({ position: 'bottomright' }).addTo(m);
    const esri = (p, a) => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${p}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19, attribution: a });
    layers.current = { Map: esri('World_Street_Map', 'Tiles © Esri'), Satellite: esri('World_Imagery', 'Imagery © Esri, Maxar'), data: L.layerGroup().addTo(m) };
    m.on('zoomend', () => setNear(m.getZoom() >= 14)); map.current = m; return () => m.remove();
  }, []);
  useEffect(() => { const { Map: a, Satellite: b } = layers.current; map.current.removeLayer(tiles === 'Map' ? b : a); (tiles === 'Map' ? a : b).addTo(map.current); }, [tiles]);
  useEffect(() => {
    const g = layers.current.data; g.clearLayers();
    areas.filter((a) => show === 'All' || (show === 'Where we are') === ['reached', 'partial'].includes(a.state)).forEach((a) => {
      const c = AREA[a.state][1];
      // Names stay on for places with businesses once there is room; the rest show on hover, so labels never pile up.
      L.circle([a.lat, a.lng], { radius: a.radius, color: c, weight: 2, dashArray: a.found ? null : '6 6', fillColor: c, fillOpacity: near ? 0.08 : 0.25 }).bindTooltip(words(`${a.name}: ${areaLine(a)}`), { permanent: near && a.found > 0, direction: near ? 'top' : 'auto' }).on('click', () => map.current.flyTo([a.lat, a.lng], 15.5, { duration: 0.8 })).addTo(g);
    });
    // Our own branches show at every zoom in "Where we are"; other businesses only once you are close.
    (rows || []).filter((r) => r.lat && (near || (show === 'Where we are' && r.status === 'Customer')) && (show === 'All' || (show === 'Where we are') === (r.status !== 'To contact'))).forEach((r) => {
      L.circleMarker([r.lat, r.lng], { radius: r.status === 'Customer' ? 9 : 7, weight: 2, color: '#fff', fillOpacity: 1, fillColor: pin(r.status) }).bindTooltip(words(`${r.name} · ${r.status}`)).on('click', () => openRef.current(r.id)).addTo(g);
    });
  }, [rows, areas, show, near]);
  const t = q.trim().toLowerCase(); const all = rows || [];
  const mine = groupByBrand(all.filter((r) => r.status === 'Customer' && `${brandOf(r)} ${placeOf(r)}`.toLowerCase().includes(t)));
  const goTo = (r) => (r.lat ? map.current.flyTo([r.lat, r.lng], 16, { duration: 0.8 }) : say('No map position for this branch yet.'));
  const order = [...areas].sort((a, b) => b.found - b.reached - (a.found - a.reached)).filter((a) => a.name.toLowerCase().includes(t));
  return (
    <div className="relative h-[calc(100dvh-var(--app-banner-h,0px))] w-full overflow-hidden bg-background-secondary-default">
      <div ref={el} role="region" aria-label="Coverage map" className="absolute inset-0 z-0" />
      <div className={`absolute inset-x-3 top-3 z-sticky-filter flex max-h-[42%] flex-col gap-3 p-3 sm:right-auto sm:bottom-3 sm:max-h-none sm:w-[340px] ${float}`}>
        <div className="flex items-center gap-2"><Button size="small" variant="secondary" iconOnly leadingIcon={RiArrowLeftLine} aria-label="Back to Find customers" onClick={back} /><h1 className="text-headline-medium text-text-primary">Coverage map</h1></div>
        <Input aria-label="Search an area or customer" placeholder={show === 'Where we are' ? 'Search a customer or area' : 'Search an area'} leadingIcon={RiSearchLine} value={q} onChange={setQ} />
        {read.error ? <Problem>{`Could not load the businesses: ${read.error}`}</Problem> : <p className="text-caption-1-regular text-text-secondary">{rows ? `${all.filter((r) => r.lat).length} businesses mapped · ${all.filter((r) => r.status !== 'To contact').length} reached · ${areas.filter((a) => a.state !== 'unsearched').length} of ${areas.length} places searched` : 'Loading the businesses…'}</p>}
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto">{show === 'Where we are' ? <>
          <p className="px-2 pb-1 text-caption-1-medium text-text-tertiary">{`Our customers: ${branches(mine.reduce((n, g) => n + g[1].length, 0))} from ${mine.length} ${mine.length === 1 ? 'business' : 'businesses'}`}</p>
          {mine.map(([name, list]) => <div key={name} className="pb-2"><p className="flex items-center gap-2 px-2 py-1.5 text-body-medium text-text-primary">{name}<Chip color="lime">{branches(list.length)}</Chip></p>{list.map((r) => <button key={r.id} type="button" onClick={() => goTo(r)} className="flex w-full items-center gap-3 rounded-xl p-2 text-start hover:bg-background-secondary-hover"><Dot s="reached" /><Branch title={placeOf(r)} note={r.lat ? r.name : 'No map position yet'} /><Phone v={r.phone} /></button>)}</div>)}
          {rows && !mine.length && <p className="px-2 py-6 text-center text-body-regular text-text-tertiary">No branch matches.</p>}
        </> : <><p className="px-2 pb-1 text-caption-1-medium text-text-tertiary">Go here next</p>{order.map((a) => <PlaceRow key={a.id} a={a} onClick={() => map.current.flyTo([a.lat, a.lng], 15.5, { duration: 0.8 })} />)}</>}</div>
      </div>
      <div className={`absolute bottom-20 left-3 z-sticky-filter p-1 sm:top-3 sm:bottom-auto sm:left-[calc(50%+176px)] sm:-translate-x-1/2 ${float}`}><Toggle label="Show" value={show} options={['All', 'Where we are', 'Where we are not']} onChange={setShow} /></div>
      <div className={`absolute bottom-6 left-3 z-sticky-filter p-1 sm:top-3 sm:right-3 sm:bottom-auto sm:left-auto ${float}`}><Toggle label="Map type" value={tiles} options={['Map', 'Satellite']} onChange={setTiles} /></div>
      {!near && <p className={`pointer-events-none absolute bottom-6 left-[calc(50%+176px)] z-sticky-filter hidden -translate-x-1/2 px-4 py-2 text-body-regular text-text-secondary sm:block ${float}`}>Click an area to see each business</p>}
      <ul className={`absolute right-14 bottom-6 z-sticky-filter hidden space-y-1.5 p-3 lg:block ${float}`}>{['reached', 'partial', 'untouched', 'unsearched'].map((s) => <li key={s} className="flex items-center gap-2 text-caption-1-medium text-text-primary"><Dot s={s} />{AREA[s][0]}</li>)}</ul>
    </div>
  );
}
