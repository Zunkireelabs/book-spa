import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate, useParams, useSearchParams, useLocation, useNavigationType } from 'react-router-dom';
import { useAppScroller } from '../../../../components/ui/AppShell';
import Icon from '../../../../components/AppIcon';
import Button from 'components/ui/Button';
import { Select, SelectItem } from 'components/base/select/select';
import { getCustomerDirectoryPage, getCustomerDirectoryScreen, fetchDuplicateCandidates } from '../../../../services/api';
import { useAuth } from '../../../../contexts/AuthContext';
import { useCustomerAvatars } from '../../../../lib/customerPhotos';
import { TABS, SORTS, LIFECYCLE, relativeDayLabel, monthsSince, initials } from '../../../../utils/customerDirectory';
import { formatPhoneGrouped } from '../../../../utils/phone';
import { friendlyError } from '../../../../utils/friendlyError';
import { FilterChip, Menu } from '../../../../components/ui/ListToolbarKit';
import { ErrorBlock, SearchBox, LifecycleStrip, ListTotal, ListFooter, SortMenu } from '../Area/listKit';
import CustomerPanel from './CustomerPanel';
import CustomersSpotlight from './CustomersSpotlight';
import { useBranch } from '../../../../contexts/BranchContext';
import { StarIcon, InSpaTag } from './customerBits';
import { teamMemberWord } from '../../../../utils/industryTerms';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { formatClockNow } from '../../../../utils/clockTime';
import useScreenReady from 'hooks/useScreenReady';
import HeaderSlot from 'components/ui/HeaderSlot';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Skeleton } from 'components/base/skeleton/skeleton';

const PAGE_SIZE = 25;
const EMPTY_ROWS = [];
// The matching rule lives in SQL (customer_directory_page p_last), same buckets as before.
const LAST_VISIT_OPTIONS = [
  { id: '30', label: 'In the last 30 days' },
  { id: '90', label: 'In the last 3 months' },
  { id: '180', label: 'In the last 6 months' },
  { id: 'old', label: 'More than 6 months ago' },
  { id: 'never', label: 'No visits yet' },
];
const TAB_DEFS = [
  { id: 'all', label: 'All' },
  { id: 'in-spa', label: 'In service now', dot: true },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'owes', label: 'Owes money' },
  { id: 'members', label: 'Members' },
  { id: 'vip', label: 'VIP', star: true },
];
const EMPTY_TAB = {
  all: ['No customers yet', 'Customers are added automatically when bookings are made.'],
  'in-spa': ['Nobody is in a service right now', 'Customers with a service in progress appear here.'],
  upcoming: ['No upcoming bookings', 'Customers with a future booking appear here.'],
  owes: ['Nobody owes anything', 'Customers with an unpaid visit appear here.'],
  members: ['No members yet', 'Customers with an active membership appear here.'],
  vip: ['No VIP customers yet', 'Customers with 8+ visits and NPR 25,000 paid appear here.'],
};
const EMPTY_SEGMENT = Object.fromEntries(LIFECYCLE.map((s) => [s.id, [`No ${s.label.toLowerCase()} customers`, s.hint]]));

const npr = (n) => `NPR ${Number(n || 0).toLocaleString('en-IN')}`;
const csvEscape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const isTyping = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

const WIDTHS = { name: 'max-sm:col-[2/4]!', next: 'hidden sm:table-cell', last: 'hidden md:table-cell max-sm:table-cell', visits: 'hidden md:table-cell max-sm:table-cell', spent: 'hidden lg:table-cell max-sm:table-cell', balance: 'hidden sm:table-cell max-sm:table-cell' };
// A plain function (not a component): react-aria needs TableColumn as a direct child of TableHeader.
const STICKY_TH = 'sticky top-[calc(var(--cust-top)+var(--cust-block)-6px)] z-5 max-sm:relative max-sm:top-auto max-sm:self-stretch'; // phone: the table scrolls sideways (BoardUI), so its header is not sticky; the grid header cells stretch to one even grey row
const sortHeader = ({ id, label, sort, dir, onSort, right, stuck }) => (
  <TableColumn key={id} id={id} isRowHeader={id === 'name'} aria-sort={sort === id ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    className={`${STICKY_TH} ${WIDTHS[id] || ''} ${stuck ? 'shadow-[0_8px_8px_-8px_rgba(14,13,12,.14)]' : ''} ${right ? 'text-end' : ''} ${sort === id ? 'text-text-primary' : ''}`}>
    <Button variant="ghost" size="xs" className={right ? '-me-2' : '-ms-2'} onClick={() => onSort(id)} {...(sort === id ? { iconName: dir === 'asc' ? 'ArrowUp' : 'ArrowDown', iconPosition: right ? 'left' : 'right' } : {})}>{label}</Button>
  </TableColumn>
);

// `readOnly`: the Overall (all branches) view, or admin_viewer: no booking or export actions.
const CustomersList = ({ branchId, readOnly: overallReadOnly = false, onShowDuplicates }) => {
  const { profile } = useAuth();
  const { branchName } = useBranch();
  const { orgSlug } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const role = profile?.role;
  const readOnly = overallReadOnly || role === 'admin_viewer';
  const isMgrUp = role === 'admin' || role === 'manager' || role === 'admin_viewer';
  const canExport = !overallReadOnly && (role === 'admin' || role === 'manager');

  const tabParam = searchParams.get('tab');
  const tab = TABS[tabParam] ? tabParam : 'all';
  const segParam = searchParams.get('segment');
  const segment = LIFECYCLE.some((s) => s.id === segParam) ? segParam : null;
  const query = searchParams.get('q') || '';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
  const openId = searchParams.get('open') || null;
  const noMember = searchParams.get('member') === 'no';
  const sort = SORTS[searchParams.get('sort')] ? searchParams.get('sort') : 'next';
  const dir = searchParams.get('dir') === 'asc' || searchParams.get('dir') === 'desc' ? searchParams.get('dir') : SORTS[sort].dir;

  // Merge into the URL without adding history entries for typing/paging; changing tab/segment is a real navigation.
  const paramsRef = useRef(searchParams);
  paramsRef.current = searchParams;
  const patchParams = useCallback((patch, { push = false } = {}) => {
    const next = new URLSearchParams(paramsRef.current);
    for (const [k, v] of Object.entries(patch)) {
      if (v == null || v === '' || (k === 'tab' && v === 'all') || (k === 'page' && Number(v) === 1)) next.delete(k); else next.set(k, String(v));
    }
    paramsRef.current = next;
    setSearchParams(next, { replace: !push });
  }, [setSearchParams]);

  const [summary, setSummary] = useState(null); // org-wide: tab counts, lifecycle mix, Spotlight inputs, filter options (SQL)
  const [pageData, setPageData] = useState(null); // the visible page: { rows, total, today } (SQL does filter + search + sort + paging)
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false); // a later page/filter/sort fetch: keep the old rows on screen meanwhile
  const [error, setError] = useState(null);
  useScreenReady('customers', { loading }); // ZNLY-515: the first page of rows (or the error) is on screen
  const [filters, setFilters] = useState({ therapist: '', service: '', last: '' });
  const [columns, setColumns] = useState({ visits: true, spent: true, balance: true });
  const [dupCount, setDupCount] = useState(null);
  const [searchText, setSearchText] = useState(query);
  const searchRef = useRef(null);
  const hasLoadedRef = useRef(false);

  // ── One page scroll (V13): the AppShell frame scrolls on desktop, the window below lg. The tabs + toolbar stick to the top
  //    (offset by the 48px app header below lg), the column headings stick under them, and a sentinel + IntersectionObserver
  //    tells us when they are "stuck" (no scroll listeners for that).
  const appScroller = useAppScroller();
  const navType = useNavigationType();
  const mq = (q) => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q).matches : true);
  const [isLg, setIsLg] = useState(() => mq('(min-width: 1024px)'));
  const [isSm, setIsSm] = useState(() => mq('(min-width: 640px)'));
  useEffect(() => {
    const lg = window.matchMedia('(min-width: 1024px)');
    const sm = window.matchMedia('(min-width: 640px)');
    const on = () => { setIsLg(lg.matches); setIsSm(sm.matches); };
    lg.addEventListener('change', on); sm.addEventListener('change', on);
    return () => { lg.removeEventListener('change', on); sm.removeEventListener('change', on); };
  }, []);
  // `edge` = where the scrollport's top is (the 48px sticky app header covers the window's top below lg). On desktop the frame's own
  // vertical padding (16px) is inside the scrollport, and `position: sticky` offsets are measured inside it, so cancel it (-16).
  const edge = isLg ? 0 : 48;
  const stickyTop = isLg ? -16 : 48;
  const sentinelRef = useRef(null);
  const blockRef = useRef(null);
  const [blockH, setBlockH] = useState(0);
  const [stuck, setStuck] = useState(false);
  const stuckRef = useRef(false);
  stuckRef.current = stuck;
  const getScrollEl = useCallback(() => (isLg ? appScroller?.current || null : null), [isLg, appScroller]);
  useEffect(() => {
    const el = blockRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setBlockH(Math.round(el.getBoundingClientRect().height)));
    ro.observe(el);
    setBlockH(Math.round(el.getBoundingClientRect().height));
    return () => ro.disconnect();
  }, [isSm]);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([entry]) => {
      const rootTop = entry.rootBounds ? entry.rootBounds.top : 0;
      setStuck(!entry.isIntersecting && entry.boundingClientRect.top < rootTop);
    }, { root: getScrollEl(), rootMargin: `-${edge}px 0px 0px 0px`, threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [getScrollEl, edge]);
  // Scroll so the list's natural top (where the sticky block begins to stick) is at the top edge.
  const scrollToListTop = useCallback(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const sc = getScrollEl();
    const containerTop = sc ? sc.getBoundingClientRect().top : 0;
    const delta = sentinel.getBoundingClientRect().top - containerTop - edge;
    if (sc) sc.scrollTo({ top: sc.scrollTop + delta }); else window.scrollTo({ top: window.scrollY + delta });
  }, [getScrollEl, edge]);

  // One page per (tab, segment, filters, search, sort, page). A newer request supersedes an older one that is still in flight.
  const [therapistFilter, serviceFilter, lastFilter] = [filters.therapist, filters.service, filters.last];
  const reqRef = useRef(0);
  // ZNLY-495: the first paint (and a reload after a change) is ONE request, getCustomerDirectoryScreen: page + org-wide summary,
  // the directory scan running once. Later page / filter / sort changes only need the page (the summary is org-wide), so they call the page RPC.
  const loadPage = useCallback(async (all = false) => {
    const id = ++reqRef.current;
    const withSummary = all === true || !hasLoadedRef.current;
    if (!hasLoadedRef.current) setLoading(true); else setFetching(true);
    setError(null);
    const args = {
      search: query, tab, segment, noMember, therapist: therapistFilter, service: serviceFilter, last: lastFilter, sort, dir,
      limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE,
    };
    const result = withSummary ? await getCustomerDirectoryScreen(args) : await getCustomerDirectoryPage(args);
    if (id !== reqRef.current) return;
    if (result.error) setError(friendlyError(result.error, 'Failed to load customers.'));
    else {
      setPageData({ rows: result.data.rows, total: result.data.total, today: result.data.today });
      if (withSummary) setSummary(result.data.summary);
      hasLoadedRef.current = true; // ZNLY-545: only a successful load counts; a failed first load retries with the summary
    }
    setLoading(false);
    setFetching(false);
  }, [query, tab, segment, noMember, therapistFilter, serviceFilter, lastFilter, sort, dir, page]);
  useEffect(() => { loadPage(); }, [loadPage]);
  const load = useCallback(() => { setPinned(null); loadPage(true); }, [loadPage]);

  // Possible-duplicates count: its own small request, in parallel with the screen (migration 461 took it out of the RPC to keep that one fast). Manager / admin only
  // (the RPC refuses anyone else); managers see only pairs touching their branch, same as the duplicates panel.
  useEffect(() => {
    if (!profile?.org_id || (role !== 'admin' && role !== 'manager')) return undefined;
    let off = false;
    fetchDuplicateCandidates(profile.org_id).then(({ data: rows }) => {
      if (off || !rows) return;
      setDupCount(role === 'admin' ? rows.length : rows.filter((c) => c.branch_id_a === profile.branch_id || c.branch_id_b === profile.branch_id).length);
    });
    return () => { off = true; };
  }, [profile?.org_id, profile?.branch_id, role]);

  // Debounced search → URL; "/" focuses the search anywhere on the page.
  useEffect(() => {
    const t = setTimeout(() => { if (searchText !== query) patchParams({ q: searchText, page: 1 }); }, 200);
    return () => clearTimeout(t);
  }, [searchText]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSearchText(query); }, [query]);
  // Desktop only: on a touch screen focusing the box raises the keyboard the moment the list opens.
  useEffect(() => { if (window.matchMedia?.('(pointer: fine)').matches) searchRef.current?.focus({ preventScroll: true }); }, [loading]);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === '/' && !isTyping(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); searchRef.current?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const rows = pageData?.rows || EMPTY_ROWS;
  const avatars = useCustomerAvatars(useMemo(() => rows.map((r) => r.id), [rows]));
  const sel = useRowSelection(useMemo(() => rows.map((r) => r.id), [rows]));
  const tableRef = useRef(null);
  const filteredCount = pageData?.total ?? 0;
  const today = pageData?.today || summary?.today;
  const counts = summary?.tabs || null;
  const mix = summary?.mix || null;
  const therapistOptions = useMemo(() => (summary?.therapists || []).map((t) => ({ id: t.id, label: t.name })), [summary]);
  const serviceOptions = useMemo(() => (summary?.services || []).map((x) => ({ id: x, label: x })), [summary]);

  const pageCount = Math.max(1, Math.ceil(filteredCount / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  // A page past the end (a filter shrank the list, or a stale URL) lands on the last page.
  useEffect(() => { if (pageData && page > pageCount) patchParams({ page: pageCount }); }, [pageData, page, pageCount, patchParams]);

  const setFilter = (k) => (v) => { setFilters((f) => ({ ...f, [k]: v })); patchParams({ page: 1 }); };
  const onSort = (id) => {
    if (id === sort) patchParams({ sort: id, dir: dir === 'asc' ? 'desc' : 'asc' });
    else patchParams({ sort: id, dir: SORTS[id].dir });
  };

  // ↑/↓ moves between customers while the panel is open (Esc is handled by the panel). Within the page it is instant; at the
  // page edge the neighbouring customer is fetched (offset ± 1, same filters/sort) and the list turns to its page.
  const listArgs = { search: query, tab, segment, noMember, therapist: filters.therapist, service: filters.service, last: filters.last, sort, dir };
  const navRef = useRef(null);
  navRef.current = { rows, safePage, pageCount, filteredCount, listArgs };
  useEffect(() => {
    if (!openId) return undefined;
    const onKey = (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      if (isTyping(e.target)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], .z-modal-overlay')) return; // a modal (e.g. payment) is on top
      const { rows: list, safePage: pg, filteredCount: total, listArgs: args } = navRef.current;
      const i = list.findIndex((c) => c.id === openId);
      if (i < 0) return;
      const down = e.key === 'ArrowDown';
      const nxt = list[i + (down ? 1 : -1)];
      e.preventDefault();
      if (nxt) { patchParams({ open: nxt.id }); return; }
      const offset = down ? pg * PAGE_SIZE : (pg - 1) * PAGE_SIZE - 1;
      if (offset < 0 || offset >= total) return;
      getCustomerDirectoryPage({ ...args, limit: 1, offset }).then(({ data: edge }) => {
        const c = edge?.rows?.[0];
        if (c) patchParams({ open: c.id, page: down ? pg + 1 : pg - 1 });
      });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openId, patchParams]);

  // Page / tab / segment / filter / sort / search change → back to the list top, but only if the list is scrolled past it.
  const listKey = `${safePage}|${tab}|${segment}|${noMember}|${sort}|${dir}|${query}|${filters.therapist}|${filters.service}|${filters.last}`;
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) { firstKey.current = false; return; }
    if (stuckRef.current) scrollToListTop();
  }, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ↑/↓ (or a click) selecting a row: keep it visible below the sticky block (the rows carry scroll-margin-top).
  useEffect(() => {
    if (!openId) return;
    document.querySelector(`tr[data-customer-id="${openId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [openId, rows.length]);

  // Remember the scroll position per list URL (sessionStorage) and restore it on back / reload, not on a fresh visit.
  const scrollKey = `zennly.customers.scroll:${location.pathname}${location.search}`;
  const readSaved = () => { try { return sessionStorage.getItem(scrollKey); } catch { return null; } };
  const savedOnMount = useRef(undefined);
  if (savedOnMount.current === undefined) savedOnMount.current = readSaved(); // read before anything overwrites it
  const scrollNow = useCallback(() => { const sc = getScrollEl(); return sc ? sc.scrollTop : window.scrollY; }, [getScrollEl]);
  const persist = useCallback(() => { try { sessionStorage.setItem(scrollKey, String(scrollNow())); } catch { /* storage unavailable */ } }, [scrollKey, scrollNow]);
  useEffect(() => {
    const target = getScrollEl() || window;
    let t;
    const save = () => { clearTimeout(t); t = setTimeout(persist, 120); };
    target.addEventListener('scroll', save, { passive: true });
    return () => { clearTimeout(t); target.removeEventListener('scroll', save); };
  }, [getScrollEl, persist]);
  const keyMounted = useRef(false);
  useEffect(() => { if (keyMounted.current) persist(); else keyMounted.current = true; }, [scrollKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || loading || !pageData) return;
    restored.current = true;
    if (navType !== 'POP' || savedOnMount.current == null) return;
    const y = Number(savedOnMount.current);
    requestAnimationFrame(() => { const sc = getScrollEl(); if (sc) sc.scrollTop = y; else window.scrollTo(0, y); });
  }, [loading, pageData]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Navigation ────────────────────────────────────────────────────────────────
  const listUrl = `${location.pathname}${location.search}`;
  const openProfile = (c) => navigate(`/${orgSlug}/customers/${c.id}`, { state: { from: listUrl } });
  // The open customer is on the current page in the normal case; a deep link (?open=) or a customer the filters hide is fetched by id.
  const [pinned, setPinned] = useState(null);
  const onPage = openId ? rows.find((c) => c.id === openId) || null : null;
  useEffect(() => {
    if (!openId || onPage || pinned?.id === openId) return undefined;
    let off = false;
    getCustomerDirectoryPage({ onlyId: openId, limit: 1 }).then(({ data: one }) => { if (!off && one?.rows?.[0]) setPinned(one.rows[0]); });
    return () => { off = true; };
  }, [openId, onPage, pinned?.id]);
  const customerOpen = onPage || (openId && pinned?.id === openId ? pinned : null);
  const bookFor = (c) => navigate('?view=new-booking', { state: { prefill: { fullName: c.fullName, phone: c.phone, email: c.email, gender: c.gender } } });

  // Exports every customer matching the current tab / segment / filters / search / sort (not just the visible page): fetched in
  // pages of 500 at click time, so it costs nothing until used.
  const [exporting, setExporting] = useState(false);
  const exportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    const all = [];
    for (let offset = 0; offset === 0 || offset < filteredCount; offset += 500) {
      const { data: chunk, error: exportErr } = await getCustomerDirectoryPage({ ...listArgs, limit: 500, offset });
      if (exportErr || !chunk) { setError(friendlyError(exportErr, 'Could not export the customers.')); setExporting(false); return; }
      all.push(...chunk.rows);
      if (chunk.rows.length < 500) break;
    }
    setExporting(false);
    const header = ['Name', 'Phone', 'Email', 'Segment', 'Next booking', 'Last visit', 'Visits', 'Spent', 'Balance'];
    const lines = [header.join(',')];
    all.forEach((c) => lines.push([
      c.fullName, c.phone, c.email, c.segment,
      c.nextBooking ? `${c.nextBooking.date} ${c.nextBooking.time}` : '', c.lastVisit?.date || '', c.completedVisits, c.spent, c.balance,
    ].map(csvEscape).join(',')));
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `customers-${segment || tab}-${today}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  // ── Render ─────────────────────────────────────────────────────────────────────
  const total = counts?.all;
  const anyFilter = query || Object.values(filters).some(Boolean) || segment || noMember;
  const showSpent = columns.spent && isMgrUp;
  const colCount = 3 + (columns.visits ? 1 : 0) + (showSpent ? 1 : 0) + (columns.balance ? 1 : 0) + 2;

  const header = (
    <HeaderSlot><div className="flex items-center max-md:items-start justify-between gap-3 flex-wrap">
      <h1 className="text-title-2-medium flex items-baseline gap-2.5 text-text-primary">
        Customers{total != null && <span className="text-body-medium text-text-tertiary tabular-nums">{total}</span>}
      </h1>
      {/* Subtitle like every other page; the buttons share its line. */}
      <p className="hidden xl:block truncate text-body-regular text-text-secondary">Everyone on your customer list.</p>
      <div className="ml-auto flex gap-2 lg:-my-1.5">
        {canExport && (
          <Button variant="secondary" size="sm" iconName="Download" onClick={exportCsv} disabled={!filteredCount || exporting}>Export</Button>
        )}
        {!readOnly && (
          <Button variant="primary" size="sm" iconName="Plus" onClick={() => navigate('?view=new-booking')}>New booking</Button>
        )}
      </div>
    </div></HeaderSlot>
  );

  const spotlight = summary && today ? (
    <CustomersSpotlight
      stats={summary.spotlight} today={today} role={role} orgId={profile?.org_id} branchName={branchName}
      onSeeOwes={() => patchParams({ tab: 'owes', segment: '', member: '', page: 1 }, { push: true })}
      onReviewAtRisk={() => patchParams({ segment: 'at-risk', tab: '', member: '', page: 1 }, { push: true })}
      onSeeRegularsNoMember={() => patchParams({ segment: 'regular', member: 'no', tab: '', page: 1 }, { push: true })}
    />
  ) : null;

  const strip = (
    <LifecycleStrip ariaLabel="Customer lifecycle" segments={LIFECYCLE} loading={!mix} selected={segment}
      stats={Object.fromEntries(LIFECYCLE.map((s) => [s.id, { count: mix?.[s.id], sub: mix && total ? `${Math.round((mix[s.id] / total) * 100)}%` : '' }]))}
      onPick={(id, on) => patchParams({ segment: on ? '' : id, page: 1 }, { push: true })} />
  );

  const views = (
    <div className="flex items-center gap-[22px] overflow-x-auto overflow-y-hidden lg:overflow-visible mb-3">
      {isMgrUp && onShowDuplicates && dupCount > 0 && (
        <Button variant="ghost" size="sm" iconName="GitMerge" onClick={onShowDuplicates} className="ml-auto whitespace-nowrap">{dupCount} possible duplicate{dupCount === 1 ? '' : 's'}</Button>
      )}
    </div>
  );

  const searchBox = <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Search name, phone or email" ariaLabel="Search customers" className="w-full sm:min-w-[200px] sm:max-w-[300px] sm:flex-1" />;
  const sortMenu = <SortMenu sorts={Object.fromEntries(Object.entries(SORTS).filter(([id]) => id !== 'spent' || isMgrUp))} value={sort} onChange={(id) => patchParams({ sort: id, dir: '' })} />;
  const columnsMenu = (
    <Menu title="Columns" trigger={(open, toggle) => (
      <Button variant="secondary" size="sm" iconOnly iconName="Filter" onClick={toggle} aria-label="Columns" aria-haspopup="menu" aria-expanded={open} />)}>
      {() => ['visits', 'spent', 'balance'].filter((k) => k !== 'spent' || isMgrUp).map((k) => (
        <label key={k} className="flex items-center gap-2 px-3 py-1.5 text-body-2-regular hover:bg-[#FAFAF9] cursor-pointer capitalize">
          <input type="checkbox" checked={columns[k]} onChange={() => setColumns((c) => ({ ...c, [k]: !c[k] }))} />{k}
        </label>))}
    </Menu>
  );
  const tabDef = TAB_DEFS.find((v) => v.id === tab) || TAB_DEFS[0];
  const statusSelect = (
    <Select aria-label="Customer status" className="shrink-0" popoverClassName="min-w-52" selectedKey={tab} onSelectionChange={(k) => patchParams({ tab: String(k), page: 1 }, { push: true })}
      renderValue={<span className="inline-flex items-center gap-1.5">{tabDef.dot && <span className="size-1.5 rounded-full bg-[#4F46E5]" />}{tabDef.star && <StarIcon size={12} />}{tabDef.id === 'all' ? 'All customers' : tabDef.label}<span className="tabular-nums text-text-tertiary" data-count={tabDef.id}>{counts ? counts[tabDef.id] : null}</span></span>}>
      {TAB_DEFS.map((v) => (
        <SelectItem key={v.id} id={v.id} textValue={v.label}>
          <span className="flex w-full items-center gap-2">
            {v.dot ? <span className="size-1.5 rounded-full bg-[#4F46E5]" /> : v.star ? <StarIcon size={12} /> : <i className="size-1.5" />}
            <span className="flex-1">{v.label}</span>
            <span className="tabular-nums text-text-tertiary">{counts ? counts[v.id] : null}</span>
          </span>
        </SelectItem>
      ))}
    </Select>
  );
  const chips = (
    <>
      {statusSelect}
      <FilterChip label={teamMemberWord()} value={filters.therapist} options={therapistOptions} onChange={setFilter('therapist')} selectedLabel={therapistOptions.find((o) => o.id === filters.therapist)?.label} />
      <FilterChip label="Service" value={filters.service} options={serviceOptions} onChange={setFilter('service')} selectedLabel={filters.service} />
      {noMember && (
        <span className="h-7 rounded-full inline-flex items-center text-caption-1-medium border border-border bg-[#FAFAF9] text-text-primary">
          <span className="pl-2.5 pr-2">No membership</span>
          <Button variant="ghost" size="xs" iconOnly iconName="X" onClick={() => patchParams({ member: '', page: 1 })} aria-label="Clear No membership" className="-ml-1" />
        </span>
      )}
      <FilterChip label="Last visit" value={filters.last} options={LAST_VISIT_OPTIONS} onChange={setFilter('last')} selectedLabel={LAST_VISIT_OPTIONS.find((o) => o.id === filters.last)?.label} />
    </>
  );
  const toolbar = isSm ? <div className="flex items-center gap-2 p-3 flex-wrap border border-border border-b-0 rounded-t-2xl bg-white"><ListTotal count={pageData ? filteredCount : null} noun="customers" /><div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end">{chips}{sortMenu}{searchBox}{columnsMenu}</div></div> : <div className="px-3 pt-3 pb-1 border border-border border-b-0 rounded-t-2xl bg-white"><ListTotal count={pageData ? filteredCount : null} noun="customers" /></div>;
  // Below sm only the tabs + search stick; the chips / sort / columns scroll with the page so the pinned block stays compact.
  const chipsRow = isSm ? null : <ScrollRow className="pb-2 px-3" wrapperClassName="border-x border-border" search={searchBox}>{chips}{sortMenu}{columnsMenu}</ScrollRow>;

  const th = { sort, dir, onSort, stuck };
  let body;
  if (loading) {
    body = Array.from({ length: 8 }).map((_, i) => (
      <TableRow key={i} id={`sk${i}`}><TableCell colSpan={colCount}><Skeleton className="h-8 w-full" /></TableCell></TableRow>
    ));
  } else if (error && !hasLoadedRef.current) {
    body = null;
  } else {
    body = rows.map((c) => {
      const atRisk = c.segment === 'at-risk' || c.segment === 'lapsed';
      const next = c.nextBooking;
      return (
        <TableRow key={c.id} id={c.id} data-customer-id={c.id} style={{ scrollMarginTop: 'calc(var(--cust-edge) + var(--cust-block) + 42px)' }} onAction={() => patchParams({ open: c.id })}
          className={`group h-11 cursor-pointer ${c.id === openId ? 'bg-primary/10' : 'hover:bg-background-secondary-hover'}`}>
          {selectCell(c.fullName, c.id === openId ? 'shadow-[inset_3px_0_0_0_var(--color-primary)]' : '')}
          <TableCell className="max-sm:col-[2/4]!"> {/* phone: the name takes the hidden Next booking column's room; the line under the phone says when */}
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-[#F1F1EF] text-[#4A4A4F] text-caption-2-semibold grid place-items-center shrink-0 overflow-hidden">{avatars[c.id] ? <img src={avatars[c.id]} alt="" className="size-full object-cover" /> : initials(c.fullName)}</div>
              <div className="min-w-0">
                <div className=" tracking-[-0.1px] flex items-center gap-1.5 text-text-primary">
                  <span className="truncate">{c.fullName}</span>
                  {c.inSpa ? <InSpaTag /> : c.segment === 'new' && <span className="h-5 rounded-full px-[7px] text-caption-2-medium inline-flex items-center bg-[#EEF3EC] text-primary">New</span>}
                  {c.vip && <StarIcon />}
                </div>
                <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">{formatPhoneGrouped(c.phone) || 'No phone'}</div>
                <div className="sm:hidden text-caption-1-regular truncate">{next ? `${relativeDayLabel(next.date, today)} · ${next.time}` : 'No upcoming booking'}</div>
              </div>
            </div>
          </TableCell>
          <TableCell className="hidden sm:table-cell">
            {next ? (
              <>
                <div className="">{relativeDayLabel(next.date, today)}</div>
                <div className="text-caption-1-regular truncate max-w-[240px]">{[next.time && formatTime(next.time), next.service, next.therapist].filter(Boolean).join(' · ')}</div>
              </>
            ) : <span className=" text-text-tertiary">No upcoming booking</span>}
          </TableCell>
          <TableCell className="hidden md:table-cell max-sm:table-cell">
            {c.lastVisit ? (
              <>
                <div className="">
                  <span className={atRisk ? 'text-[#B45309]' : ''}>{relativeDayLabel(c.lastVisit.date, today)}</span>
                  {atRisk && <span className=" font-normal"> · {monthsSince(c.lastVisit.date, today)} months</span>}
                </div>{' '}
                <div className="text-caption-1-regular text-text-tertiary truncate max-w-[220px]">{c.lastVisit.service}</div>
              </>
            ) : <span className=" text-text-tertiary">No visits yet</span>}
          </TableCell>
          {columns.visits && <TableCell className="text-end tabular-nums hidden md:table-cell max-sm:table-cell">{c.completedVisits}</TableCell>}
          {showSpent && <TableCell className="text-end tabular-nums whitespace-nowrap hidden lg:table-cell max-sm:table-cell">{c.spent > 0 ? npr(c.spent) : <span className="text-text-tertiary">—</span>}</TableCell>}
          {columns.balance && (
            <TableCell className="text-end tabular-nums whitespace-nowrap hidden sm:table-cell max-sm:table-cell">
              {c.balance > 0 ? (
                <span className="inline-flex items-center gap-[7px] text-text-primary tabular-nums"><i className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />{npr(c.balance)}</span>
              ) : <span className="text-text-tertiary">—</span>}
            </TableCell>
          )}
          {actionCell(<RowMenu label={c.fullName} items={[
            { label: 'Open', quick: true, icon: 'ExternalLink', onClick: () => patchParams({ open: c.id }) },
            { label: 'New booking', icon: 'CalendarPlus', hidden: readOnly, onClick: () => bookFor(c) },
          ]} />, 2)}
        </TableRow>
      );
    });
  }

  const [emptyTitle, emptyHint] = anyFilter ? ['No customers match', 'Try a different search or clear a filter.'] : (segment ? EMPTY_SEGMENT[segment] : EMPTY_TAB[tab]);

  return (
    <div className="pb-6 lg:[&>[role=group]]:mt-0 lg:[&>[role=region]+[role=group]]:mt-3" style={{ '--cust-top': `${stickyTop}px`, '--cust-edge': `${edge}px`, '--cust-block': `${blockH}px` }}>
      {header}
      {spotlight}
      {strip}
      <div ref={sentinelRef} aria-hidden="true" className="h-px -mb-px" />
      <div ref={blockRef} className="sticky z-sticky-filter bg-white -mt-3 pt-3" style={{ top: stickyTop }}>
        {isMgrUp && dupCount > 0 && views}
        {toolbar}
      </div>
      {chipsRow}
      <div className="border-x border-border">
        {error && <ErrorBlock error={error} onRetry={load} />}
        {error && !hasLoadedRef.current ? null : (
          <><BulkBar sel={sel} tableRef={tableRef} name="customers" />
          <Table ref={tableRef} {...sel.props} aria-label="Customers" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[820px]">
            <TableHeader>
              {selectColumn(STICKY_TH)}
              {sortHeader({ id: 'name', label: 'Customer', ...th })}
              {sortHeader({ id: 'next', label: 'Next booking', ...th })}
              {sortHeader({ id: 'last', label: 'Last visit', ...th })}
              {columns.visits && sortHeader({ id: 'visits', label: 'Visits', right: true, ...th })}
              {showSpent && sortHeader({ id: 'spent', label: 'Spent', right: true, ...th })}
              {columns.balance && sortHeader({ id: 'balance', label: 'Balance', right: true, ...th })}
              {actionColumn(STICKY_TH, 2)}
            </TableHeader>
            <TableBody className={fetching ? 'opacity-60 transition-opacity' : 'transition-opacity'} aria-busy={fetching || undefined}>{body}</TableBody>
          </Table></>
        )}
        {!loading && !error && filteredCount === 0 && (
          <div className="text-center py-16">
            <Icon name="Users" size={28} className="text-[#B4B4BA] mx-auto mb-3" />
            <p className="text-body-medium text-text-primary">{emptyTitle}</p>
            <p className="text-body-2-regular text-text-tertiary mt-1">{emptyHint}</p>
            {anyFilter && (
              <Button variant="ghost" size="sm" className="mt-3" onClick={() => { setFilters({ therapist: '', service: '', last: '' }); setSearchText(''); patchParams({ q: '', segment: '', member: '', page: 1 }); }}>Clear search and filters</Button>
            )}
          </div>
        )}
      </div>
      {pageData && ( // ZNLY-545: no "0 customers" before a list has loaded (first load, or it failed)
      <ListFooter page={safePage} pageCount={pageCount} onPage={(p) => patchParams({ page: p })}>
        {filteredCount === 0 ? '0 customers' : `${(safePage - 1) * PAGE_SIZE + 1}–${Math.min(safePage * PAGE_SIZE, filteredCount)} of ${filteredCount}`}
      </ListFooter>
      )}
      <CustomerPanel
        customer={customerOpen}
        today={today}
        readOnly={readOnly}
        branchId={branchId}
        isAdmin={role === 'admin'}
        onClose={() => patchParams({ open: '' })}
        onNewBooking={() => customerOpen && bookFor(customerOpen)}
        onOpenProfile={() => customerOpen && openProfile(customerOpen)}
        onChanged={load}
      />
    </div>
  );
};

// "16:00" → "4:00pm"
function formatTime(t) {
  return Number.isNaN(Number(String(t).split(':')[0])) ? '' : formatClockNow(String(t));
}

export default CustomersList;
