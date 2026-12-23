import React, { useMemo, useRef, useEffect, useState } from 'react';
import SearchBox from './SearchBox';
import { CONTROL } from './PanelFormKit';
import PickShell from './PickShell';
import Icon from '../AppIcon';
import Button from './Button';
import { useMediaQuery } from './BottomSheet';
import useServicePickerData from '../../hooks/useServicePickerData';
import { mostBooked, categoryGroups, showCategoryHeaders, priceLine, searchServices } from '../../utils/serviceCatalog';

// ONE service control everywhere (ZNLY-320): closed row "name / 60 min · NPR 3,499", opens a searchable list on the shared PickShell
// (popover on desktop, bottom sheet on phone). List: search · MOST BOOKED (hidden while searching) · category headers (2+ categories and
// more than 8 services) · radio on every row. `services` is whatever set the caller already filtered (branch scope, exclusions, active).
// `anyLabel` (Waitlist): "no service" is a real answer, so the empty state and the first list row read that label.
// A category tile (name + count), shared with the New booking inline picker so both grids look the same.
export const CatTile = ({ name, count, on, onClick, className = '' }) => (
  <Button variant={on ? 'ghost' : 'secondary'} size="sm" onClick={onClick} aria-pressed={on} className={`justify-between gap-2 ${className}`}>
    <span className="truncate">{name}</span><span className="shrink-0 text-caption-1-medium text-text-secondary">{count}</span>
  </Button>
);

const Chip = ({ children }) => <span className="ml-1.5 px-1.5 py-px rounded-[5px] bg-indigo-50 text-indigo-700 text-[10px] font-bold align-middle">{children}</span>;

const ServicePickRow = ({ services, value, onChange, branchId = null, canViewPrices = true, title = 'Pick a service', sub = '', emptyLabel = 'Pick a service', anyLabel = '', disabled = false, loading = false, ariaLabel, required = false, invalid = false, openSignal = 0, onSignalConsumed = null, inline = false }) => {
  const { counts, categoryOrder, tiers, combos } = useServicePickerData(branchId);
  const list = services || [];
  const selected = list.find((s) => s.id === value) || null;
  const line = (s) => priceLine(s, tiers[s.id], canViewPrices, combos);
  const top = useMemo(() => {
    const ids = mostBooked(counts, list);
    return ids.map((id) => list.find((s) => s.id === id)).filter(Boolean);
  }, [counts, list]);

  const empty = !selected;
  const anyPicked = empty && !!anyLabel;
  // ZNLY-322: an empty REQUIRED row is solid with primary text; an empty OPTIONAL row stays dashed with secondary text. `invalid` = red ring + reason line.
  const tone = invalid && empty ? 'border-error ring-2 ring-error/20 bg-surface' : empty && !anyPicked && !required ? 'border-dashed border-border bg-surface' : 'border-border bg-surface';

  const renderPicker = (close) => (
    <ServiceList hideTitle={inline} list={list} value={value} anyLabel={anyLabel} title={title} sub={sub} top={top} categoryOrder={categoryOrder} line={line}
      onPick={(id) => { onChange(id); close(); }} />
  );

  return (
    <PickShell inline={inline} tone={tone} title={title} renderPicker={renderPicker} disabled={disabled || loading} openSignal={openSignal} onSignalConsumed={onSignalConsumed}
      belowRow={invalid && empty ? <p className="mt-1.5 px-0.5 text-xs text-error" role="alert">Pick a service</p> : null}>
      {loading ? <span className="flex-1 text-sm text-text-secondary">Loading services…</span>
        : selected ? (
          <span className="flex-1 min-w-0" aria-label={ariaLabel}>
            <span className="block truncate text-sm font-body-medium text-text-primary">{selected.name}</span>
            <span className="block truncate text-xs text-text-secondary">{line(selected)}{selected.is_combo && <Chip>Combo</Chip>}</span>
          </span>
        ) : anyPicked ? <span className="flex-1 text-sm text-text-primary">{anyLabel}</span>
          : <span className={`flex-1 text-sm ${required ? 'text-text-primary' : 'text-text-secondary'}`}>＋ {emptyLabel}</span>}
    </PickShell>
  );
};

const ServiceList = ({ hideTitle, list, value, anyLabel, title, sub, top, categoryOrder, line, onPick }) => {
  const [q, setQ] = useState('');
  const isPhone = useMediaQuery('(max-width: 767.98px)');
  const inputRef = useRef(null);
  const selRef = useRef(null);
  useEffect(() => { if (!isPhone) inputRef.current?.focus({ preventScroll: true }); }, [isPhone]);
  useEffect(() => { selRef.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const searching = q.trim().length > 0;
  const hits = searching ? searchServices(list, q) : list;
  // Opens on the full list (grouped by category when there are many); "‹ All categories" opens the category grid, a tile shows that category's services.
  const grouped = showCategoryHeaders(list);
  const groups = useMemo(() => (grouped ? categoryGroups(list, categoryOrder) : []), [grouped, list, categoryOrder]);
  const [cat, setCat] = useState('all'); // null = the grid
  const currentCat = groups.find((g) => g.items.some((s) => s.id === value))?.name;
  const renderRow = (s) => {
    const on = s.id === value;
    return (
      <label key={s.id} ref={on ? selRef : null} className={`flex items-center gap-2.5 px-4 py-2 min-h-[54px] border-t border-border cursor-pointer ${on ? 'bg-primary/5' : 'hover:bg-background'}`}>
        <span className="flex-1 min-w-0">
          <span className="block text-body-medium font-body-medium text-text-primary">{s.name}</span>
          <span className="block text-caption-1-medium text-text-secondary">{line(s)}{s.is_combo && <Chip>Combo</Chip>}</span>
        </span>
        <input type="radio" name="service-pick" checked={on} onChange={() => onPick(s.id)} className="accent-primary w-4 h-4 shrink-0" aria-label={s.name} />
      </label>
    );
  };
  const Head = ({ children, tint }) => <div className={`px-4 pt-3 pb-1 text-caption-1-medium uppercase tracking-wide ${tint ? 'text-primary' : 'text-text-secondary'}`}>{children}</div>;
  return (
    <div>
      {!hideTitle && <div className="px-4 pt-4 pb-1 pr-14 md:pr-4">
        <h3 className="text-headline-medium text-text-primary">{title}</h3>
        {sub && <p className="text-caption-1-medium text-text-secondary">{sub}</p>}
      </div>}
      <div className="px-4 pt-2 pb-2 sticky top-0 bg-surface z-10">
        <SearchBox ref={inputRef} value={q} onChange={setQ} placeholder={`Search ${list.length} services`} ariaLabel="Search services" className="w-full" />
      </div>
      {anyLabel && !searching && (
        <label className={`flex items-center gap-2.5 px-4 py-2 min-h-[54px] border-t border-border cursor-pointer ${!value ? 'bg-primary/5' : 'hover:bg-background'}`}>
          <span className="flex-1 min-w-0"><span className="block text-body-medium font-body-medium text-text-primary">{anyLabel}</span><span className="block text-caption-1-medium text-text-secondary">No preference</span></span>
          <input type="radio" name="service-pick" checked={!value} onChange={() => onPick('')} className="accent-primary w-4 h-4 shrink-0" aria-label={anyLabel} />
        </label>
      )}
      {searching ? (
        hits.length ? hits.map((s) => renderRow(s)) : <p className="px-4 py-6 text-sm text-text-secondary text-center">No service matches “{q.trim()}”.</p>
      ) : cat === null ? (
        <div className="px-4 pb-4 pt-1" role="group" aria-label="Categories">
          <CatTile name="All services" count={list.length} on={false} onClick={() => setCat('all')} className="mb-3 w-full" />
          <p className="mb-2 text-caption-1-medium uppercase tracking-wide text-text-secondary">Categories</p>
          <div className="grid grid-cols-2 gap-2">{groups.map((g) => <CatTile key={g.name} name={g.name} count={g.items.length} on={g.name === currentCat} onClick={() => setCat(g.name)} />)}</div>
        </div>
      ) : cat !== 'all' ? (
        <>
          <Button variant="ghost" size="sm" onClick={() => setCat(null)} className="ms-4 mt-2 mb-1">‹ All categories</Button>
          <Head>{cat}</Head>
          {(groups.find((g) => g.name === cat)?.items || []).map((s) => renderRow(s))}
        </>
      ) : (
        <>
          {grouped && <Button variant="ghost" size="sm" onClick={() => setCat(null)} className="ms-4 mt-2 mb-1">‹ All categories</Button>}
          {top.length > 0 && (<><Head tint>Most booked</Head>{top.map((s) => renderRow(s))}</>)}
          {showCategoryHeaders(list)
            ? categoryGroups(list, categoryOrder).map((g) => (<React.Fragment key={g.name}><Head>{g.name}</Head>{g.items.map((s) => renderRow(s))}</React.Fragment>))
            : list.map((s) => renderRow(s))}
        </>
      )}
    </div>
  );
};

export default ServicePickRow;
