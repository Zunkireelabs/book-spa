import React, { useEffect, useMemo, useRef, useState } from 'react';
import SearchBox from 'components/ui/SearchBox';
import { DropdownItem } from 'components/base/dropdown/dropdown';
import Button from '../../../../components/ui/Button';
import { CONTROL } from '../../../../components/ui/PanelFormKit';
import ScrollRow from '../../../../components/ui/ScrollRow';
import useServicePickerData from '../../../../hooks/useServicePickerData';
import { categoryGroups, searchServices, displayPrice } from '../../../../utils/serviceCatalog';
import { CatTile } from '../../../../components/ui/ServicePickRow';
import { formatNPR } from '../../../../services/bookingTransformers';

// New booking, step 2 (mockup 2/3/9): the service list inline. Search + category chips stay put, only the list scrolls, one tap picks.
// It only calls onPick(serviceId): the panel's own state (serviceId / extraRows) does the rest, so pricing, staff and eligibility are untouched.
// More than MANY_CATEGORIES categories (mockup 9, option B): a black "All categories · N" button + the first 4 chips; the button opens every category with its count.
const MANY_CATEGORIES = 6;
const TOP_CHIPS = 4;
const chipVariant = (on) => (on ? 'ghost' : 'secondary');

const priceOf = (s, tiers, canViewPrices) => { const p = canViewPrices && displayPrice(s, tiers); return p ? `${p.from ? 'from ' : ''}${formatNPR(p.amount)}` : ''; };

const InlineServicePicker = ({ services = [], branchId, canViewPrices = true, loading = false, onPick, onCancel = null }) => {
  const { categoryOrder, tiers, counts } = useServicePickerData(branchId);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [allOpen, setAllOpen] = useState(false);
  const rowRef = useRef(null);
  const groups = useMemo(() => categoryGroups(services, categoryOrder), [services, categoryOrder]);
  const many = groups.length > MANY_CATEGORIES;
  const searching = q.trim().length > 0;
  const shown = searching ? searchServices(services, q) : cat ? (groups.find((g) => g.name === cat)?.items || []) : services;
  const scroll = (d) => rowRef.current?.querySelector('div')?.scrollBy?.({ left: d * 200, behavior: 'smooth' });
  const wrapRef = useRef(null);
  useEffect(() => {
    if (!allOpen) return undefined;
    const out = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setAllOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); setAllOpen(false); } };
    document.addEventListener('mousedown', out); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc); };
  }, [allOpen]);
  const pickCat = (name) => { setCat(name); setAllOpen(false); };
  // Opens on the full service list (All services); the All categories chip opens the category grid.
  // Most used = categories by how often their services were booked (summed booking_count); with no history it is simply the first ones.
  const usage = useMemo(() => {
    const byService = new Map((counts || []).map((c) => [c.service_id, Number(c.booking_count) || 0]));
    return groups.map((g) => ({ ...g, used: g.items.reduce((n, sv) => n + (byService.get(sv.id) || 0), 0) }));
  }, [groups, counts]);
  const mostUsed = useMemo(() => [...usage].filter((g) => g.used > 0).sort((a, b) => b.used - a.used).slice(0, TOP_CHIPS), [usage]);
  const topGroups = mostUsed.length ? mostUsed : groups.slice(0, TOP_CHIPS);
  const chips = many ? topGroups : groups;
  const rest = groups.filter((g) => !(mostUsed.length ? mostUsed : []).some((m) => m.name === g.name));

  return (
    <div ref={wrapRef} className="space-y-3" data-inline-service-picker>
      {groups.length > 1 && (
        <div>
        <div className="flex items-center gap-1.5">
          <Button variant="secondary" size="sm" iconOnly iconName="ChevronLeft" aria-label="Scroll categories left" onClick={() => scroll(-1)} className="hidden md:inline-flex shrink-0" />
          <div ref={rowRef} className="flex-1 min-w-0">
            <ScrollRow desktopWrap={false} gap="gap-1.5" aria-label="Categories" className="py-0.5">
              {many && <Button variant={chipVariant(allOpen)} size="small" iconName="LayoutGrid" iconSize={14} onClick={() => setAllOpen((v) => !v)} aria-expanded={allOpen}>All categories · {groups.length}</Button>}
              {!many && <Button variant={chipVariant(!cat)} size="small" aria-pressed={!cat} onClick={() => pickCat('')}>All</Button>}
              {chips.map((g) => <Button key={g.name} variant={chipVariant(cat === g.name)} size="small" aria-pressed={cat === g.name} onClick={() => pickCat(many && cat === g.name ? '' : g.name)}>{g.name}</Button>)}
              {many && cat && !chips.some((g) => g.name === cat) && <Button variant="ghost" size="small" aria-pressed onClick={() => pickCat('')}>{cat}</Button>}
            </ScrollRow>
          </div>
          <Button variant="secondary" size="sm" iconOnly iconName="ChevronRight" aria-label="Scroll categories right" onClick={() => scroll(1)} className="hidden md:inline-flex shrink-0" />
        </div>
        </div>
      )}

      <div className="flex items-center gap-2">
        <SearchBox value={q} onChange={(v) => { setQ(v); if (v.trim()) setAllOpen(false); }} placeholder={`Search ${services.length} services`} ariaLabel="Search services" className="flex-1 min-w-0" />
        {onCancel && <Button variant="secondary" onClick={onCancel}>Cancel</Button>}
      </div>

          {allOpen && (
            <div role="dialog" aria-label="All categories" className="max-h-[min(60vh,420px)] overflow-y-auto rounded-2xl border border-border-button-default bg-background-primary-default p-2.5">
              <DropdownItem selected={!cat} onSelect={() => pickCat('')} className="mb-3 justify-between">
                <span>All services</span><span className="shrink-0 text-caption-1-medium text-text-secondary">{services.length}</span>
              </DropdownItem>
              {mostUsed.length > 0 && (<>
                <p className="mb-2 text-caption-1-medium text-text-secondary">Most used</p>
                <div className="mb-4 grid grid-cols-2 gap-2">{mostUsed.map((g) => <CatTile key={g.name} name={g.name} count={g.items.length} on={cat === g.name} onClick={() => pickCat(g.name)} />)}</div>
              </>)}
              <p className="mb-2 text-caption-1-medium text-text-secondary">All categories</p>
              <div className="grid grid-cols-2 gap-2">{rest.map((g) => <CatTile key={g.name} name={g.name} count={g.items.length} on={cat === g.name} onClick={() => pickCat(g.name)} />)}</div>
            </div>
          )}

      {!allOpen && <>

        <ul className="rounded-2xl border border-border divide-y divide-border h-[max(140px,calc(100dvh-410px))] overflow-y-auto overscroll-contain" aria-label="Services">
          {loading ? <li className="px-3.5 py-6 text-center text-body-medium text-text-secondary">Loading services…</li>
            : shown.length === 0 ? <li className="px-3.5 py-6 text-center text-body-medium text-text-secondary">{searching ? `No service matches “${q.trim()}”.` : 'No services to add.'}</li>
            : shown.map((s) => (
              <li key={s.id}><button type="button" onClick={() => onPick(s.id)} className="flex w-full items-center gap-3 px-3.5 py-2.5 min-h-[54px] text-left hover:bg-background spa-transition-fast">
                <span className="flex-1 min-w-0">
                  <span className="block truncate text-body-medium font-body-medium text-text-primary">{s.name}{s.is_combo && <span className="ml-1.5 px-1.5 py-px rounded-[5px] bg-indigo-50 text-indigo-700 text-[10px] font-bold align-middle">Combo</span>}</span>
                  {s.duration_minutes ? <span className="block text-caption-1-medium text-text-secondary">{s.duration_minutes} min</span> : null}
                </span>
                <span className="shrink-0 text-body-medium font-body-medium text-text-primary">{priceOf(s, tiers[s.id], canViewPrices)}</span>
              </button></li>
            ))}
        </ul>
      </>}
    </div>
  );
};

export default InlineServicePicker;
