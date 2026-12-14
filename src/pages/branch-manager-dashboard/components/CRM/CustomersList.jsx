import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate, useParams, useSearchParams, useLocation, useNavigationType } from 'react-router-dom';
import { useAppScroller } from '../../../../components/ui/AppShell';
import Icon from '../../../../components/AppIcon';
import { getCustomerDirectoryPage, getCustomerDirectoryScreen, fetchDuplicateCandidates } from '../../../../services/api';
import { useAuth } from '../../../../contexts/AuthContext';
import { TABS, SORTS, LIFECYCLE, relativeDayLabel, monthsSince, initials } from '../../../../utils/customerDirectory';
import { formatPhoneGrouped } from '../../../../utils/phone';
import { friendlyError } from '../../../../utils/friendlyError';
import { FilterChip, Menu } from '../../../../components/ui/ListToolbarKit';
import { ErrorBlock } from '../Area/listKit';
import CustomerPanel from './CustomerPanel';
import CustomersSpotlight from './CustomersSpotlight';
import { useBranch } from '../../../../contexts/BranchContext';
import { StarIcon, InSpaTag } from './customerBits';
import { teamMemberWord } from '../../../../utils/industryTerms';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { formatClockNow } from '../../../../utils/clockTime';
import useScreenReady from 'hooks/useScreenReady';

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

const WIDTHS = { name: 'sm:w-[32%]', next: 'w-[24%] hidden sm:table-cell', last: 'w-[20%] hidden md:table-cell', visits: 'w-[72px] hidden md:table-cell', spent: 'w-[116px] hidden lg:table-cell', balance: 'w-[128px] hidden sm:table-cell' };
const SortHeader = ({ id, label, sort, dir, onSort, right, stuck }) => (
  <th scope="col" aria-sort={sort === id ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    className={`h-[34px] text-[12px] ${WIDTHS[id] || ''} ${id === 'visits' || id === 'spent' ? 'pr-4' : 'pr-3'} font-medium whitespace-nowrap border-b border-border bg-white sticky top-[calc(var(--cust-top)+var(--cust-block))] z-5 ${stuck ? 'shadow-[0_8px_8px_-8px_rgba(14,13,12,.14)]' : ''} ${right ? 'text-right' : 'text-left'} ${sort === id ? 'text-text-primary' : 'text-text-tertiary'}`}>
    <button type="button" onClick={() => onSort(id)} className={`inline-flex items-center gap-1 hover:text-text-primary ${right ? 'flex-row-reverse' : ''}`}>
      {label}{sort === id && <Icon name={dir === 'asc' ? 'ArrowUp' : 'ArrowDown'} size={12} />}
    </button>
  </th>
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
  useEffect(() => { searchRef.current?.focus({ preventScroll: true }); }, [loading]);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === '/' && !isTyping(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); searchRef.current?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const rows = pageData?.rows || EMPTY_ROWS;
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
  const colCount = 3 + (columns.visits ? 1 : 0) + (showSpent ? 1 : 0) + (columns.balance ? 1 : 0) + 1;

  const header = (
    <div className="flex items-center justify-between gap-3 flex-wrap">
      <h1 className="text-[22px] font-semibold tracking-[-0.45px] flex items-baseline gap-2.5 text-text-primary">
        Customers{total != null && <span className="text-[15px] text-text-tertiary font-medium tracking-normal tabular-nums">{total}</span>}
      </h1>
      <div className="flex gap-2">
        {canExport && (
          <button type="button" onClick={exportCsv} disabled={!filteredCount || exporting} className="h-8 px-3 rounded-md border border-border bg-white text-[13px] font-medium inline-flex items-center gap-1.5 hover:bg-[#FAFAF9] disabled:opacity-50">
            <Icon name="Download" size={14} />Export
          </button>
        )}
        {!readOnly && (
          <button type="button" onClick={() => navigate('?view=new-booking')} className="h-8 px-3 rounded-md bg-primary text-white text-[13px] font-medium inline-flex items-center gap-1.5 shadow-[0_1px_2px_rgba(45,90,39,.25),inset_0_1px_0_rgba(255,255,255,.15)] hover:bg-primary/95">
            <Icon name="Plus" size={15} />New booking
          </button>
        )}
      </div>
    </div>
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
    <div className="grid grid-cols-2 lg:grid-cols-5 border border-border rounded-[10px] mt-[18px] mb-5 overflow-hidden" role="group" aria-label="Customer lifecycle">
      {LIFECYCLE.map((s, i) => {
        const n = mix ? mix[s.id] : null;
        const pct = mix && total ? Math.round((n / total) * 100) : 0;
        const on = segment === s.id;
        return (
          <button key={s.id} type="button" aria-pressed={on} onClick={() => patchParams({ segment: on ? '' : s.id, page: 1 }, { push: true })}
            className={`text-left px-4 py-3 relative ${i > 0 ? 'lg:border-l border-border' : ''} ${i % 2 === 1 ? 'border-l lg:border-l' : ''} ${i >= 2 ? 'border-t lg:border-t-0' : ''} ${on ? 'bg-[#F2F6F0]' : 'hover:bg-[#FAFAF9]'}`}>
            <span className={`flex items-center gap-1.5 text-[12px] font-medium ${on ? 'text-text-primary' : 'text-text-tertiary'}`}><i className="w-2 h-2 rounded-[2px]" style={{ background: s.color }} />{s.label}</span>
            <span className="flex items-baseline gap-2 mt-1">
              <b className="text-[20px] font-semibold tracking-[-0.4px] tabular-nums">{n ?? '—'}</b>
              <span className="text-[12px] text-text-tertiary tabular-nums">{mix ? `${pct}%` : ''}</span>
            </span>
            <span className="block text-[11.5px] text-text-tertiary mt-0.5">{s.hint}</span>
            <span className="block h-[3px] rounded-xs bg-[#F1F1EF] mt-2.5 overflow-hidden"><span className="block h-full rounded-xs" style={{ width: `${pct}%`, background: s.color }} /></span>
            {on && <span className="absolute left-0 right-0 bottom-0 h-0.5 bg-primary" />}
          </button>
        );
      })}
    </div>
  );

  const views = (
    <div className="flex items-center gap-[22px] border-b border-border overflow-x-auto overflow-y-hidden lg:overflow-visible" role="tablist" aria-label="Customer views">
      {TAB_DEFS.map((v) => {
        const on = tab === v.id;
        return (
          <button key={v.id} type="button" role="tab" aria-selected={on} onClick={() => patchParams({ tab: v.id, page: 1 }, { push: true })}
            className={`h-[38px] flex items-center gap-[7px] text-[13px] font-medium relative whitespace-nowrap ${on ? 'text-text-primary' : 'text-[#515152] hover:text-text-primary'}`}>
            {v.dot && <span className="w-1.5 h-1.5 rounded-full bg-[#4F46E5]" />}
            {v.star && <StarIcon size={12} />}
            {v.label}{counts && <span className="text-text-tertiary tabular-nums">{counts[v.id]}</span>}
            {on && <span className="absolute left-0 right-0 -bottom-px h-0.5 bg-text-primary rounded-sm" />}
          </button>
        );
      })}
      {isMgrUp && onShowDuplicates && dupCount > 0 && (
        <button type="button" onClick={onShowDuplicates} className="ml-auto h-[38px] flex items-center gap-1.5 text-[12.5px] whitespace-nowrap text-text-tertiary hover:text-text-primary">
          <Icon name="GitMerge" size={14} />{dupCount} possible duplicate{dupCount === 1 ? '' : 's'}
        </button>
      )}
    </div>
  );

  const searchBox = (
    <div className="relative w-full sm:w-[320px]">
        <Icon name="Search" size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-tertiary" />
        <input ref={searchRef} value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="Search name, phone or email"
          aria-label="Search customers" className="w-full h-[34px] pl-8 pr-8 border border-border rounded-[7px] text-[13px] bg-white placeholder:text-text-tertiary focus:outline-hidden focus:border-[#cfd2cc] focus:shadow-[0_0_0_3px_rgba(45,90,39,.08)]" />
        <kbd className="absolute right-2 top-1/2 -translate-y-1/2 text-[10.5px] font-medium text-text-tertiary border border-border rounded-sm px-[5px] py-px bg-white">/</kbd>
      </div>
  );
  const chips = (
    <>
      <FilterChip label={teamMemberWord()} value={filters.therapist} options={therapistOptions} onChange={setFilter('therapist')} selectedLabel={therapistOptions.find((o) => o.id === filters.therapist)?.label} />
      <FilterChip label="Service" value={filters.service} options={serviceOptions} onChange={setFilter('service')} selectedLabel={filters.service} />
      {noMember && (
        <span className="h-7 rounded-full inline-flex items-center text-[12.5px] font-medium border border-border bg-[#FAFAF9] text-text-primary">
          <span className="pl-2.5 pr-2">No membership</span>
          <button type="button" onClick={() => patchParams({ member: '', page: 1 })} aria-label="Clear No membership" className="h-full pr-2 -ml-1 text-text-tertiary hover:text-text-primary"><Icon name="X" size={12} /></button>
        </span>
      )}
      <FilterChip label="Last visit" value={filters.last} options={LAST_VISIT_OPTIONS} onChange={setFilter('last')} selectedLabel={LAST_VISIT_OPTIONS.find((o) => o.id === filters.last)?.label} />
      <div className="ml-auto flex items-center gap-2">
        <Menu title="Sort by" trigger={(open, toggle) => (
          <button type="button" onClick={toggle} aria-haspopup="menu" aria-expanded={open} className="h-7 px-2 rounded-md text-[12.5px] text-[#515152] inline-flex items-center gap-1.5 hover:bg-[#FAFAF9]">
            Sort <b className="text-text-primary font-medium">{SORTS[sort].label}</b><Icon name="ChevronDown" size={13} />
          </button>)}>
          {(close) => Object.entries(SORTS).filter(([id]) => id !== 'spent' || isMgrUp).map(([id, s]) => (
            <button key={id} type="button" onClick={() => { patchParams({ sort: id, dir: '' }); close(); }} className={`w-full text-left px-3 py-1.5 text-[13px] hover:bg-[#FAFAF9] flex justify-between ${sort === id ? 'font-medium' : ''}`}>
              {s.label}{sort === id && <Icon name="Check" size={13} />}
            </button>))}
        </Menu>
        <Menu title="Columns" trigger={(open, toggle) => (
          <button type="button" onClick={toggle} aria-label="Columns" aria-haspopup="menu" aria-expanded={open} className="w-[30px] h-[30px] border border-border rounded-md grid place-items-center text-[#515152] hover:bg-[#FAFAF9]"><Icon name="Columns" size={15} /></button>)}>
          {() => ['visits', 'spent', 'balance'].filter((k) => k !== 'spent' || isMgrUp).map((k) => (
            <label key={k} className="flex items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-[#FAFAF9] cursor-pointer capitalize">
              <input type="checkbox" checked={columns[k]} onChange={() => setColumns((c) => ({ ...c, [k]: !c[k] }))} />{k}
            </label>))}
        </Menu>
      </div>
    </>
  );
  const toolbar = isSm ? <div className="flex items-center gap-2 py-3.5 flex-wrap">{searchBox}{chips}</div> : <div className="py-2.5">{searchBox}</div>;
  // Below sm only the tabs + search stick; the chips / sort / columns scroll with the page so the pinned block stays compact.
  const chipsRow = isSm ? null : <ScrollRow className="pb-3">{chips}</ScrollRow>;

  const th = { sort, dir, onSort, stuck };
  let body;
  if (loading) {
    body = Array.from({ length: 8 }).map((_, i) => (
      <tr key={i}><td colSpan={colCount} className="h-14 border-b border-[#F1F1EF]"><div className="h-8 rounded-sm bg-[#F1F1EF] animate-pulse" /></td></tr>
    ));
  } else if (error && !hasLoadedRef.current) {
    body = null;
  } else {
    body = rows.map((c) => {
      const atRisk = c.segment === 'at-risk' || c.segment === 'lapsed';
      const next = c.nextBooking;
      return (
        <tr key={c.id} data-customer-id={c.id} style={{ scrollMarginTop: 'calc(var(--cust-edge) + var(--cust-block) + 42px)' }} onClick={() => patchParams({ open: c.id })} tabIndex={0} aria-selected={c.id === openId || undefined} onKeyDown={(e) => { if (e.key === 'Enter') patchParams({ open: c.id }); }}
          className={`group cursor-pointer ${c.id === openId ? 'bg-[#F2F6F0]' : 'hover:bg-[#FAFAF9]'}`}>
          <td className={`h-14 border-b border-[#F1F1EF] pr-3 ${c.id === openId ? 'shadow-[inset_3px_0_0_0_#2D5A27]' : ''}`}>
            <div className="flex items-center gap-3 pl-2">
              <div className="w-8 h-8 rounded-full bg-[#F1F1EF] text-[#4A4A4F] text-[11.5px] font-semibold grid place-items-center shrink-0">{initials(c.fullName)}</div>
              <div className="min-w-0">
                <div className="font-medium text-[13.5px] tracking-[-0.1px] flex items-center gap-1.5 text-text-primary">
                  <span className="truncate">{c.fullName}</span>
                  {c.inSpa ? <InSpaTag /> : c.segment === 'new' && <span className="h-5 rounded-full px-[7px] text-[11.5px] font-medium inline-flex items-center bg-[#EEF3EC] text-primary">New</span>}
                  {c.vip && <StarIcon />}
                </div>
                <div className="text-[12.5px] text-text-tertiary mt-0.5 truncate">{formatPhoneGrouped(c.phone) || 'No phone'}</div>
                <div className="sm:hidden text-[12.5px] text-[#515152] truncate">{next ? `${relativeDayLabel(next.date, today)} · ${next.time}` : 'No upcoming booking'}</div>
              </div>
            </div>
          </td>
          <td className="h-14 border-b border-[#F1F1EF] pr-3 hidden sm:table-cell">
            {next ? (
              <>
                <div className="text-[13px] font-medium">{relativeDayLabel(next.date, today)}</div>
                <div className="text-[12.5px] text-[#515152] truncate max-w-[240px]">{[next.time && formatTime(next.time), next.service, next.therapist].filter(Boolean).join(' · ')}</div>
              </>
            ) : <span className="text-[13px] text-[#B4B4BA]">No upcoming booking</span>}
          </td>
          <td className="h-14 border-b border-[#F1F1EF] pr-3 hidden md:table-cell">
            {c.lastVisit ? (
              <>
                <div className="text-[13px] font-medium">
                  <span className={atRisk ? 'text-[#B45309]' : ''}>{relativeDayLabel(c.lastVisit.date, today)}</span>
                  {atRisk && <span className="text-[#515152] font-normal"> · {monthsSince(c.lastVisit.date, today)} months</span>}
                </div>
                <div className="text-[12.5px] text-text-tertiary truncate max-w-[220px]">{c.lastVisit.service}</div>
              </>
            ) : <span className="text-[13px] text-[#B4B4BA]">No visits yet</span>}
          </td>
          {columns.visits && <td className="h-14 border-b border-[#F1F1EF] pr-4 text-right text-[13px] tabular-nums hidden md:table-cell">{c.completedVisits}</td>}
          {showSpent && <td className="h-14 border-b border-[#F1F1EF] pr-4 text-right text-[13px] tabular-nums whitespace-nowrap hidden lg:table-cell">{c.spent > 0 ? npr(c.spent) : <span className="text-[#B4B4BA]">—</span>}</td>}
          {columns.balance && (
            <td className="h-14 border-b border-[#F1F1EF] text-right whitespace-nowrap hidden sm:table-cell">
              {c.balance > 0 ? (
                <span className="inline-flex items-center gap-[7px] text-[13px] font-medium text-text-primary tabular-nums"><i className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />{npr(c.balance)}</span>
              ) : <span className="text-[#B4B4BA]">—</span>}
            </td>
          )}
          <td className="h-14 border-b border-[#F1F1EF] w-[88px] pl-3">
            <div className="flex gap-1.5 justify-end items-center text-text-tertiary opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity">
              {!readOnly && <button type="button" onClick={(e) => { e.stopPropagation(); bookFor(c); }} className="h-[26px] px-[9px] border border-border rounded-md bg-white text-[12px] font-medium text-text-primary hover:bg-[#FAFAF9]">Book</button>}
              <Icon name="ChevronRight" size={15} />
            </div>
          </td>
        </tr>
      );
    });
  }

  const [emptyTitle, emptyHint] = anyFilter ? ['No customers match', 'Try a different search or clear a filter.'] : (segment ? EMPTY_SEGMENT[segment] : EMPTY_TAB[tab]);

  return (
    <div className="pt-1 pb-6" style={{ '--cust-top': `${stickyTop}px`, '--cust-edge': `${edge}px`, '--cust-block': `${blockH}px` }}>
      {header}
      {spotlight}
      {strip}
      <div ref={sentinelRef} aria-hidden="true" className="h-px -mb-px" />
      <div ref={blockRef} className="sticky z-sticky-filter bg-white" style={{ top: stickyTop }}>
        {views}
        {toolbar}
      </div>
      {chipsRow}
      <div>
        {error && <ErrorBlock error={error} onRetry={load} />}
        {error && !hasLoadedRef.current ? null : (
          <table className="w-full border-collapse table-fixed">
            <thead>
              <tr>
                <SortHeader id="name" label="Customer" {...th} />
                <SortHeader id="next" label="Next booking" {...th} />
                <SortHeader id="last" label="Last visit" {...th} />
                {columns.visits && <SortHeader id="visits" label="Visits" right {...th} />}
                {showSpent && <SortHeader id="spent" label="Spent" right {...th} />}
                {columns.balance && <SortHeader id="balance" label="Balance" right {...th} />}
                <th className={`h-[34px] w-[88px] border-b border-border bg-white sticky top-[calc(var(--cust-top)+var(--cust-block))] z-5 ${stuck ? 'shadow-[0_8px_8px_-8px_rgba(14,13,12,.14)]' : ''}`} />
              </tr>
            </thead>
            <tbody className={fetching ? 'opacity-60 transition-opacity' : 'transition-opacity'} aria-busy={fetching || undefined}>{body}</tbody>
          </table>
        )}
        {!loading && !error && filteredCount === 0 && (
          <div className="text-center py-16">
            <Icon name="Users" size={28} className="text-[#B4B4BA] mx-auto mb-3" />
            <p className="text-[14px] font-medium text-text-primary">{emptyTitle}</p>
            <p className="text-[13px] text-text-tertiary mt-1">{emptyHint}</p>
            {anyFilter && (
              <button type="button" onClick={() => { setFilters({ therapist: '', service: '', last: '' }); setSearchText(''); patchParams({ q: '', segment: '', member: '', page: 1 }); }} className="mt-3 text-[13px] font-medium text-primary hover:underline">Clear search and filters</button>
            )}
          </div>
        )}
      </div>
      {pageData && ( // ZNLY-545: no "0 customers" before a list has loaded (first load, or it failed)
      <div className="flex items-center justify-between h-[52px] text-[12.5px] text-text-tertiary border-t border-border">
        <span className="tabular-nums">{filteredCount === 0 ? '0 customers' : `${(safePage - 1) * PAGE_SIZE + 1}–${Math.min(safePage * PAGE_SIZE, filteredCount)} of ${filteredCount}`}</span>
        <div className="flex gap-1.5">
          <button type="button" aria-label="Previous page" disabled={safePage <= 1} onClick={() => patchParams({ page: safePage - 1 })} className="w-7 h-7 border border-border rounded-md grid place-items-center disabled:opacity-40 hover:bg-[#FAFAF9]"><Icon name="ChevronLeft" size={14} /></button>
          <button type="button" aria-label="Next page" disabled={safePage >= pageCount} onClick={() => patchParams({ page: safePage + 1 })} className="w-7 h-7 border border-border rounded-md grid place-items-center disabled:opacity-40 hover:bg-[#FAFAF9]"><Icon name="ChevronRight" size={14} /></button>
        </div>
      </div>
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
