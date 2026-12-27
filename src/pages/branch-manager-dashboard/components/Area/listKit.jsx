import Toast from 'components/ui/Toast';
import ScrollRow from 'components/ui/ScrollRow';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CONTROL } from '../../../../components/ui/control';
import { useMediaQuery } from 'components/ui/BottomSheet';
import { viewerAccess } from 'services/dataMasking';
import { Link } from 'react-router-dom';
import { tabItemClass, tabLabelClass, tabCountClass, tabUnderlineClass } from 'components/base/tabs/tabs';
import { localizeBranch } from '../../../../utils/industryTerms';
import Icon from '../../../../components/AppIcon';
import { Menu, MENU_CHECK } from '../../../../components/ui/ListToolbarKit';
import { MENU_DIVIDER } from '../../../../components/ui/SideMenu';
import { DateField } from '../../../../components/ui/PanelFormKit';
import Button from '../../../../components/ui/Button';
import { Switch } from 'components/base/switch/switch';
import { Select, SelectItem } from 'components/base/select/select';
import { Pagination } from 'components/base/pagination/pagination';
import { useAuth } from '../../../../contexts/AuthContext';
import { useBranch } from '../../../../contexts/BranchContext';
import { getAreaForView, getVisibleTabs } from './areaTabsRegistry';
import { daysUntil } from '../../../../services/packagesView';
import { RANGES, rangeLabel } from '../../../../services/membershipsView';
import { useIndustry } from '../../../../hooks/useIndustry';

// Shared pieces of the "sales" list pages (Packages V20, Memberships V21): one header with a lead sentence and counted tabs, a
// lifecycle strip, a sticky toolbar + column headings inside the one `.content-scroll` scroller, and the small row bits.

const isTyping = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

export const useMinWidth = (px) => {
  const q = `(min-width: ${px}px)`;
  const [on, setOn] = useState(() => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q).matches : true));
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setOn(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [q]);
  return on;
};

/** "/" focuses the given input anywhere on the page. */
export const useSlashFocus = (ref) => {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === '/' && !isTyping(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); ref.current?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [ref]);
};
export { isTyping };

/** A short-lived toast: `notify(msg, 'error'?)`; render `toastNode` once. */
export const useToast = () => {
  const [toast, setToast] = useState(null);
  const notify = useCallback((msg, type = 'success') => setToast({ msg, type, at: Date.now() }), []);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);
  const toastNode = toast ? (
    <Toast tone={toast.type === 'error' ? 'error' : 'neutral'} title={toast.msg} onClose={() => setToast(null)} />
  ) : null;
  return { notify, toastNode };
};

/** The active tab registers { run, disabled }; only a change in whether Export can run re-renders the header. */
export const useExportSlot = () => {
  const exportRef = useRef(null);
  const [exportReady, setExportReady] = useState(false);
  const registerExport = useCallback((api) => { exportRef.current = api; setExportReady(!!api && !api.disabled); }, []);
  const runExport = useCallback(() => exportRef.current?.run(), []);
  return { registerExport, runExport, exportReady };
};

export const ExportButton = ({ onClick, disabled, icon = 'Download', children = 'Export' }) => (
  <Button variant="secondary" iconName={icon} onClick={onClick} disabled={disabled}>{children}</Button>
);
// Phone: the page's one primary action leads the scrolling button row, so it never hides off the edge.
export const PrimaryButton = ({ icon = 'Plus', children, className = '', ...props }) => (
  <Button variant="primary" iconName={icon} className={`max-md:order-first ${className}`} {...props}>{children}</Button>
);

/** Lead sentence parts ([{ strong } | { text }]) → nodes. */
export const leadNodes = (parts) => parts.map((part, i) => (part.strong ? <b key={i} className="font-medium text-[#515152]">{part.strong}</b> : <React.Fragment key={i}>{part.text}</React.Fragment>));

// Header (title, lead, actions) over the area's tabs with counts. The tabs stick at the top of the one scroller; `children` gets
// the tabs' height so the active tab's toolbar and column headings can stick under them. Changing tab scrolls back to the top.
export const ListPageShell = ({ view, title, lead, actions, counts = {}, children }) => {
  const { profile } = useAuth();
  const { isOverall } = useBranch();
  const { productLabel } = useIndustry();
  const rootRef = useRef(null);
  const tabsRef = useRef(null);
  const [tabsH, setTabsH] = useState(53);
  useEffect(() => {
    const el = tabsRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setTabsH(Math.ceil(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) { firstView.current = false; return; }
    const sc = rootRef.current?.closest('.content-scroll');
    if (sc) sc.scrollTop = 0;
  }, [view]);
  const area = getAreaForView(view);
  const tabs = area ? getVisibleTabs(area, { role: profile?.role, isOverall, productLabel, hidePrices: !viewerAccess(profile).canViewPrices }) : [];
  // Desktop: title, lead and actions sit in the app header bar beside the bell (same as Bookings, Reports, Settings), so no page
  // carries an empty bar above its own title. Phone keeps the stacked header.
  const desktop = useMediaQuery('(min-width: 1024px)');
  const [slot, setSlot] = useState(null);
  useLayoutEffect(() => { setSlot(document.getElementById('app-header-slot')); }, []);
  const inBar = desktop && !!slot;
  return (
    <div ref={rootRef} className="pb-6 lg:-mt-3">
      {inBar ? createPortal(
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="text-title-2-medium text-text-primary shrink-0">{title}</h1>
          <span className="hidden xl:block truncate text-body-regular text-text-tertiary tabular-nums" data-lead>{lead}</span>
        </div>, slot,
      ) : (
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <h1 className="text-title-2-medium text-text-primary max-lg:hidden">{title}</h1>
            <p className="text-body-regular text-text-tertiary mt-[3px] tabular-nums" data-lead>{lead}</p>
          </div>
          <div className="max-md:w-full min-w-0">
            {/* Phone: one scrollable row (the buttons used to wrap onto a second line); desktop is unchanged. */}
            <ScrollRow desktopWrap={false} gap="gap-2">{actions}</ScrollRow>
          </div>
        </div>
      )}
      <div ref={tabsRef} className={`sticky top-0 z-sticky-filter bg-surface pt-1 lg:pt-0`}>
        {/* Desktop: the page's buttons share the tabs' line. */}
        <div className="flex items-end gap-3">
        <div role="tablist" aria-label={title} className="flex flex-1 min-w-0 items-center gap-1 -ml-2.5 overflow-x-auto overflow-y-hidden">
          {tabs.map((t) => {
            const on = t.view === view;
            return (
              <Link key={t.view} role="tab" aria-selected={on} to={{ search: `?view=${t.view}` }}
                className={`${tabItemClass} shrink-0 max-md:min-h-touch`}>
                <span className={tabLabelClass(on)}>{t.label}</span>
                {counts[t.view] != null && <span className={`${tabCountClass(on)} tabular-nums`} data-count={t.view}>{counts[t.view]}</span>}
                {on && <span aria-hidden className={tabUnderlineClass} />}
              </Link>
            );
          })}
        </div>
        {inBar && actions && <div className="flex items-center gap-2 shrink-0 pb-1 [&_button]:h-8">{actions}</div>}
        </div>
      </div>
      {/* One 16px gap under the tab strip on every tab; the first block's own top margin is dropped so no tab adds to it. */}
      <div className="pt-4 [&>:first-child]:mt-0! [&>:first-child>:first-child]:mt-0! [&>:first-child>:first-child>:first-child]:mt-0!">{children(tabsH)}</div>
    </div>
  );
};

// Lifecycle strip (Customers pattern): one button per segment with a count, a sub-line and a hint. `onPick(id, on)`.
// One column per card (up to 5) from lg up, so 3 cards fill the row instead of leaving the right side empty.
const STRIP_COLS = { 1: 'lg:grid-cols-1', 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5' };
export const LifecycleStrip = ({ segments, stats, selected, onPick, loading, ariaLabel, gridClass = `grid-cols-2 sm:grid-cols-3 ${STRIP_COLS[Math.min(Math.max(segments.length, 1), 5)]}` }) => (
  // BoardUI KPI card: soft grey tile, white icon chip (the segment colour), label, big figure + pill. Same look on every list page.
  // Phone: one scrolling row (ScrollRow) so the list stays right under the cards; from sm up it is the grid.
  <ScrollRow gap="gap-3" wrapperClassName="mt-3 mb-3" className={`sm:grid ${gridClass} sm:items-stretch sm:overflow-visible`} role="group" aria-label={ariaLabel}>
    {segments.map((s) => {
      const st = stats[s.id] || {};
      const on = selected === s.id;
      const hint = st.hint !== undefined ? st.hint : s.hint;
      return (
        <button key={s.id} type="button" aria-pressed={on} data-seg={s.id} onClick={() => onPick(s.id, on)}
          className={`text-left p-4 rounded-2xl bg-background-secondary-default whitespace-normal max-sm:w-44 spa-transition-fast ${on ? 'shadow-[inset_0_0_0_1.5px_var(--color-primary)]' : 'hover:bg-background-secondary-hover'} ${s.className || ''}`}>
          <span className="flex size-8 items-center justify-center rounded-lg bg-white"><i className="size-3 rounded-[3px]" style={{ background: s.color }} /></span>
          <span className="block mt-3 text-body-2-medium text-text-secondary">{s.label}</span>
          <span className="flex items-center gap-2 mt-0.5">
            <b className="text-title-1-semibold tabular-nums text-text-primary" data-seg-count>{loading ? '—' : st.count}</b>
            {!loading && st.sub && <span className="text-caption-1-medium rounded-md bg-white px-1.5 py-0.5 text-text-secondary tabular-nums truncate">{st.sub}</span>}
          </span>
          <span className="block text-caption-2-regular text-text-tertiary mt-1 lg:truncate min-h-[16px]">{loading ? '' : hint}</span>
        </button>
      );
    })}
  </ScrollRow>
);

export const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

// Date range button for the activity tabs (Wallet activity V21, Vouchers activity V23): presets plus a custom from/to.
export const RangeMenu = ({ id, from, to, today, onPick }) => {
  const [cf, setCf] = useState(from);
  const [ct, setCt] = useState(to);
  useEffect(() => { setCf(from); setCt(to); }, [from, to]);
  return (
    <Menu title="Date range" trigger={(open, toggle) => (
      <Button variant="secondary" onClick={toggle} aria-haspopup="menu" aria-expanded={open} data-range className={`whitespace-nowrap ${open ? 'bg-background-primary-hover!' : ''}`}
        icon={<Icon name="Calendar" />} trailingIcon={<Icon name="ChevronDown" className={`spa-transition-fast`} />}>
        {rangeLabel(id, from, to)}
      </Button>)}>
      {(close) => (
        // Presets left, custom dates right (stacked on the phone sheet): the From/To pickers sit near the top, so their month popover fits on a short page.
        <div className="flex flex-col sm:flex-row gap-1">
          <div className="min-w-[200px] flex flex-col gap-1">
            {RANGES.map((r) => (
              <Button key={r.id} variant="ghost" size="small" role="menuitemradio" aria-checked={id === r.id} onClick={() => { onPick(r.id); close(); }} className="w-full justify-start">
                {MENU_CHECK(id === r.id)}{r.label}
              </Button>
            ))}
          </div>
          <div className="sm:hidden">{MENU_DIVIDER}</div>
          <div className="hidden sm:block -my-1 w-px bg-border" />
          {/* The phone sheet pads every button/label as a 44px row; the date fields' labels and calendar icon keep their own spacing. */}
          <div className="sm:w-[220px] px-2 pt-1 pb-2 flex flex-col gap-2 [&_[aria-haspopup=dialog]]:ps-9! [&_label]:p-0! [&_label]:min-h-0!">
            <p className="text-caption-1-medium text-text-tertiary uppercase tracking-wide">Custom</p>
            {/* The app's date picker (mini month), not the browser's native date input. */}
            <DateField label="From" value={cf} max={today} onChange={setCf} />
            <DateField label="To" value={ct} min={cf} max={today} onChange={setCt} />
            <Button variant="secondary" fullWidth disabled={!isDate(cf) || !isDate(ct) || cf > ct} onClick={() => { onPick('custom', cf, ct); close(); }}>Apply</Button>
          </div>
        </div>
      )}
    </Menu>
  );
};

export { default as SearchBox } from 'components/ui/SearchBox';

/** "Sort: Label" BoardUI Select over `{ id: { label } }`. */
export const SortMenu = ({ sorts, value, onChange, label = 'Sort' }) => (
  <Select aria-label="Sort by" className="shrink-0" popoverClassName="min-w-40" selectedKey={value} renderValue={`${label}: ${localizeBranch(sorts[value].label)}`} onSelectionChange={(k) => onChange(String(k))}>
    {Object.entries(sorts).map(([id, o]) => <SelectItem key={id} id={id} textValue={localizeBranch(o.label)}>{localizeBranch(o.label)}</SelectItem>)}
  </Select>
);

/** A set filter that can only be removed ("Has due", a member from "See all"). */
export const ClearableChip = ({ label, onClear }) => (
  <span className="h-7 rounded-full inline-flex items-center text-caption-1-medium border border-border bg-[#FAFAF9] text-text-primary">
    <span className="pl-2.5 pr-2">{label}</span>
    <Button variant="ghost" size="xs" iconOnly iconName="X" onClick={onClear} aria-label={`Clear ${label}`} className="-ml-1" />
  </span>
);

// Sticky toolbar block under the tabs: its measured height (the column headings stick under it), and whether it is stuck
// (a sentinel + IntersectionObserver, no scroll listeners).
export const useStickyBlock = (stickyTop) => {
  const blockRef = useRef(null);
  const sentinelRef = useRef(null);
  const [blockH, setBlockH] = useState(58);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = blockRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setBlockH(Math.ceil(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const root = el.closest('.content-scroll');
    const io = new IntersectionObserver(([entry]) => {
      const rootTop = entry.rootBounds ? entry.rootBounds.top : 0;
      setStuck(!entry.isIntersecting && entry.boundingClientRect.top < rootTop + stickyTop + 1);
    }, { root, rootMargin: `${-stickyTop}px 0px 0px 0px`, threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [stickyTop]);
  /** Scroll so the list's natural top sits just under the tabs (only when the toolbar is stuck). */
  const scrollToListTop = useCallback(() => {
    const el = sentinelRef.current;
    const sc = el?.closest('.content-scroll');
    if (!el || !sc) return;
    sc.scrollTo({ top: sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - stickyTop });
  }, [stickyTop]);
  return { blockRef, sentinelRef, blockH, stuck, scrollToListTop };
};
/** The list card (Customers look): toolbar = CARD_TOP (sticky block), table + its empty/error blocks sit in CARD_BODY, the footer is CARD_FOOT (or <CardBottom /> when a page has no footer). Closed card at every width (phone too). */
export const CARD_TOP = 'border border-b-0 border-border rounded-t-2xl px-3';
export const CARD_BODY = 'border-x border-border';
export const CARD_FOOT = 'px-4 border border-border rounded-b-2xl';
export const CardBottom = () => <div aria-hidden="true" className="h-3 border-x border-b border-border rounded-b-2xl" />;
/** Page numbers with gaps: 1 … 4 5 6 … 20 (at most 7 slots). */
export const pageWindow = (page, count) => {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const keep = new Set([1, count, page - 1, page, page + 1]);
  const out = [];
  [...keep].filter((n) => n >= 1 && n <= count).sort((a, b) => a - b).forEach((n, i, a) => { if (i && n - a[i - 1] > 1) out.push('…'); out.push(n); });
  return out;
};
/** A LifecycleStrip's segments as one BoardUI Select ("All" + each segment with its colour dot and count): the status filter of a list toolbar.
 * Same props as LifecycleStrip (`segments`, `stats`, `selected`, `onPick(id, wasOn)`). Picking "All" clears the current segment. */
export const StatusSelect = ({ segments, stats = {}, selected, onPick, loading, label = 'Status', allLabel = 'All' }) => {
  const cur = segments.find((s) => s.id === selected);
  const count = (id) => (loading ? null : stats[id]?.count);
  const dot = (c) => (c ? <i className="size-1.5 shrink-0 rounded-full" style={{ background: c }} /> : <i className="size-1.5 shrink-0" />);
  const note = (s) => { const st = stats[s.id] || {}; return [st.sub, st.hint !== undefined ? st.hint : s.hint].filter(Boolean).join(' · '); };
  return (
    <Select aria-label={label} className="shrink-0" popoverClassName="min-w-60" selectedKey={cur ? cur.id : '__all'}
      onSelectionChange={(k) => { if (k === '__all') { if (cur) onPick(cur.id, true); } else if (!cur || cur.id !== k) onPick(String(k), false); }}
      renderValue={<span className="inline-flex items-center gap-1.5">{cur && dot(cur.color)}{cur ? cur.label : allLabel}{cur && <span className="tabular-nums text-text-tertiary" data-count={cur.id}>{count(cur.id)}</span>}</span>}>
      <SelectItem id="__all" textValue={allLabel}><span className="flex w-full items-center gap-2">{dot(null)}<span className="flex-1">{allLabel}</span></span></SelectItem>
      {segments.map((s) => (
        <SelectItem key={s.id} id={s.id} textValue={s.label}>
          <span className="flex w-full flex-col">
            <span className="flex w-full items-center gap-2">{dot(s.color)}<span className="flex-1">{s.label}</span><span className="tabular-nums text-text-tertiary">{count(s.id)}</span></span>
            {/* What the stage cards showed under the count (a money sub-figure and the hint) stays here, e.g. "NPR 0 to collect · Starts once fully paid". */}
            {!loading && note(s) && <span className="pl-3.5 text-caption-2-regular text-text-tertiary">{note(s)}</span>}
          </span>
        </SelectItem>
      ))}
    </Select>
  );
};
/** "Total Results / N things": the left block of a list's toolbar (the BoardUI Customers data-table header). `count` null = still loading. */
export const ListTotal = ({ count, noun, className = '' }) => (
  <div className={`mr-2 shrink-0 ${className}`}>
    <p className="text-body-medium text-text-tertiary">Total Results</p>
    <p className="text-body-medium tabular-nums text-text-primary">{count == null ? '—' : `${Number(count).toLocaleString('en-US')} ${noun}`}</p>
  </div>
);
/** Client-side paging of an already filtered/sorted list. Resets to page 1 when `resetKey` changes; a shrinking list never strands the page. */
export const usePaged = (rows, resetKey = '', size = 25) => {
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [resetKey]);
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const cur = Math.min(page, pageCount);
  const pageRows = React.useMemo(() => rows.slice((cur - 1) * size, cur * size), [rows, cur, size]);
  return { page: cur, setPage, pageCount, pageRows, size };
};
/** BoardUI Pagination footer; always shown, so the footer looks the same on one page or many. */
export const PageNav = ({ page, pageCount, onPage }) => <Pagination page={page} totalPages={pageCount} onChange={onPage} />;
/** The list card's footer: the BoardUI page control across the full width (as in the data-table mockup), with an optional note line above it. */
export const ListFooter = ({ children, page, pageCount, onPage }) => (
  <div className={`flex flex-col gap-2 py-3 ${CARD_FOOT}`}>
    {children ? <span className="text-caption-1-regular text-text-tertiary tabular-nums">{children}</span> : null}
    <PageNav page={page} pageCount={pageCount} onPage={onPage} />
  </div>
);
export const thClass = (stuck) => `h-[34px] text-caption-1-medium whitespace-nowrap border-b border-border bg-white text-text-tertiary sticky z-5 max-sm:relative max-sm:top-auto! ${stuck ? 'shadow-[0_8px_8px_-8px_rgba(14,13,12,.14)]' : ''}`; // max-sm: the table scrolls sideways there (BoardUI), so its heading is not page-sticky
/** For a TableColumn of the BoardUI Table (it already paints bg, border and type); only the page-sticky part. Pair with style={{ top }} and containerClassName="overflow-visible". */
/** Spread on a wrapper of buttons/switches inside a TableRow with onAction: the row is a react-aria press, so click-stopPropagation alone no longer keeps the row from opening. */
export const rowStop = { onPointerDown: (e) => e.stopPropagation(), onKeyDown: (e) => e.stopPropagation() };
export const stickyThClass = (stuck) => `sticky z-5 max-sm:relative max-sm:top-auto! ${stuck ? 'shadow-[0_8px_8px_-8px_rgba(14,13,12,.14)]' : ''}`; // max-sm: the table scrolls sideways there (BoardUI), so its heading is not page-sticky

// ── Row bits ─────────────────────────────────────────────────────────────────────────────────────
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ymd = (iso) => String(iso).slice(0, 10).split('-').map(Number);
/** "3 Nov 2026" */
export const longDate = (iso) => { if (!iso) return '—'; const [y, m, d] = ymd(iso); return `${d} ${MON[m - 1]} ${y}`; };
/** "2 Oct" this year, "2 Oct 2025" otherwise. */
export const shortDate = (iso, today) => { if (!iso) return '—'; const [y, m, d] = ymd(iso); return `${d} ${MON[m - 1]}${String(y) !== String(today).slice(0, 4) ? ` ${y}` : ''}`; };
export const tileDate = (iso) => { const [, m, d] = ymd(iso); return { day: d, mon: MON[m - 1] }; };
/** "in 15 days" / "in 6 months" / "today" (future), or null when past / no date. */
export function relativeUntil(iso, today) {
  const d = daysUntil(iso, today);
  if (d == null || d < 0) return null;
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d < 90) return `in ${d} days`;
  return `in ${Math.round(d / 30.44)} months`;
}
/** "15 days left" / "6 months left" / "Ends today". */
export function timeLeft(iso, today) {
  const d = daysUntil(iso, today);
  if (d == null || d < 0) return null;
  if (d === 0) return 'Ends today';
  if (d === 1) return '1 day left';
  if (d < 90) return `${d} days left`;
  return `${Math.round(d / 30.44)} months left`;
}

export const npr = (n) => `NPR ${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
export const initialsOf = (name) => {
  const w = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '?';
  return ((w[0][0] || '') + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase();
};

export const Avatar = ({ name, size = 32, src }) => {
  const [failed, setFailed] = React.useState(false);
  return (
    <div className="rounded-full bg-[#F1F1EF] text-[#4A4A4F] font-semibold grid place-items-center shrink-0 overflow-hidden" style={{ width: size, height: size, fontSize: size >= 40 ? 15 : 11.5 }}>
      {src && !failed ? <img src={src} alt="" className="size-full object-cover" onError={() => setFailed(true)} /> : initialsOf(name)}
    </div>
  );
};

/** Status pill from a `{ [status]: { label, dot, pill } }` config. */
/** Active / Inactive (is_active) for StatusPill. */
export const ACTIVE_STATUS = {
  active: { label: 'Active', dot: '#10B981', pill: 'bg-[#ECFDF5] text-[#065F46]' },
  inactive: { label: 'Inactive', dot: '#9CA3AF', pill: 'bg-[#F3F4F6] text-[#4B5563]' },
};
export const StatusPill = ({ status, config }) => {
  const s = config[status] || Object.values(config)[0];
  return (
    <span className={`h-[22px] rounded-full pl-[7px] pr-2 text-caption-2-medium inline-flex items-center gap-1.5 whitespace-nowrap ${s.pill}`}>
      <i className="w-1.5 h-1.5 rounded-full" style={{ background: s.dot }} />{s.label}
    </span>
  );
};

// The small bordered row button ("Remind", "Renew", "Book session", "Sell", "Top up").
export const MiniButton = ({ children, primary = false, icon = null, ...props }) => (
  <Button variant={primary ? 'ghost' : 'secondary'} size="xs" icon={icon} {...props}>{children}</Button>
);
/** Same look as MiniButton, as an external link (wa.me). */
export const MiniLink = ({ href, icon, children, ...props }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} {...props}
    className="h-[26px] px-[9px] rounded-md border border-border bg-white text-caption-1-medium inline-flex items-center gap-[5px] text-text-primary hover:bg-[#FAFAF9] whitespace-nowrap">
    {icon && <Icon name={icon} size={13} />}{children}
  </a>
);

/** Small on/off switch for a table row (the panel kit's SwitchRow is a full-width settings row). */
export const RowSwitch = ({ checked, onChange, label, busy }) => (
  <span onClick={(e) => e.stopPropagation()} className="inline-flex">
    <Switch size="sm" isSelected={!!checked} onChange={onChange} isDisabled={busy} aria-label={label} />
  </span>
);

export const csvDownload = (name, head, rows) => {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const blob = new Blob([[head.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

/** Empty / no-match block under a list. */
export const EmptyBlock = ({ icon = 'Layers', title, hint, action }) => (
  <div className="text-center py-16">
    <Icon name={icon} size={28} className="text-[#B4B4BA] mx-auto mb-3" />
    <p className="text-body-medium text-text-primary">{title}</p>
    {hint && <p className="text-body-2-regular text-text-tertiary mt-1">{hint}</p>}
    {action && <Button variant="secondary" size="sm" className="mt-3" onClick={action.run}>{action.label}</Button>}
  </div>
);
export const ErrorBlock = ({ error, onRetry }) => (
  <div className="border border-error/20 bg-error/5 rounded-lg p-4 mt-2 flex items-center gap-3 text-body-2-regular text-error">
    <Icon name="AlertCircle" size={16} />{error}
    <Button variant="secondary" size="sm" className="ml-auto" onClick={onRetry}>Retry</Button>
  </div>
);
