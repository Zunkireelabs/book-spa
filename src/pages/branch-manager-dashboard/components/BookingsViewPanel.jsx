import Toast from 'components/ui/Toast';
import { tabItemClass, tabLabelClass, tabCountClass, tabUnderlineClass } from 'components/base/tabs/tabs';
import { ChevronSortDown } from 'components/foundations/icons/chevrons';
import { LinkButton } from 'components/base/buttons/link-button';
import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from 'react';
import { CreateBookingHost } from '../../dashboard-home/DashboardPanels';
import { newBookingSlot } from './calendar/newBookingSlot';
import UnlinkedLoginNotice from '../../../components/ui/UnlinkedLoginNotice';
import { createPortal } from 'react-dom';
import { useSearchParams, useNavigate, useLocation, useNavigationType } from 'react-router-dom';
import Icon from '../../../components/AppIcon';
import BookingActionModal from '../../../components/ui/DeferredBookingActionModal';
import { Menu, FilterChip, MENU_CHECK, MENU_BOX, MENU_ROW as MENU_ITEM } from '../../../components/ui/ListToolbarKit';
import { CONTROL } from '../../../components/ui/control';
import Button from '../../../components/ui/Button';
import { useAuth } from '../../../contexts/AuthContext';
import { useOrg } from '../../../contexts/OrgContext';
import { usePickerList } from '../../../lib/pickerData';
import { viewerAccess } from '../../../services/dataMasking';
import { useBranch } from '../../../contexts/BranchContext';
import { supabase } from '../../../lib/supabase';
import {
  getBookingsScreen, fetchBookingById, fetchBookingForOpen, fetchTherapists,
  fetchAttendance, fetchBlocksForRange, fetchTransferOccurrences, fetchShiftsForRange, fetchRenderedVisitTherapists,
  updateBookingStatus, updateBookingDetails, assignTherapist, recordPayment, applyDiscount,
} from '../../../services/api';
import { transformBooking, toDbStatus } from '../../../services/bookingTransformers';
import { nepalNow } from '../../../utils/customerDirectory';
import { friendlyError } from '../../../utils/friendlyError';
import { useAvailabilityGuard } from '../../../contexts/AvailabilityOverrideContext';
import {
  makeRange, VIEWS, SORTS, inView, viewCounts, matchesBookingSearch, matchesFilters, sortBookings, groupByDay, dayHeading, nowLineIndex,
  isDimmed, lateMinutes, formatLate, clockLabel, amountCell, nextAction, moneyOf, UNASSIGNED_FILTER,
} from '../../../utils/bookingsList';
import {
  toMin, fromMin, clock, shiftSource, availabilityNow, nextSlot10, suggestTherapist, usualTherapistId, needsYouNow, matchesNeed, isUnseen, needsTherapist,
} from '../../../utils/freeNow';
import { hoursFromShiftRow } from '../../../utils/staffDay';
import DateNavigator from './Bookings/DateNavigator';
import NeedsYouNow from './Bookings/NeedsYouNow';
import { isClosedByBlocks } from '../../../utils/todayStatusLine';
import FreeNowChip from './Bookings/FreeNowChip';
import BookingRow, { COLUMN_DEFS } from './Bookings/BookingRow';
import { useIndustry } from '../../../hooks/useIndustry';
import { teamMemberCap, teamMemberLower, teamMemberWord } from '../../../utils/industryTerms';
import ScrollRow from '../../../components/ui/ScrollRow';
import { ErrorBlock, SearchBox, CARD_TOP, ListFooter } from './Area/listKit';
import { useAreaHeaderActions } from './Area/AreaLayout';
import Tooltip from 'components/ui/Tooltip';
import { useRowSelection, selectColumn, actionColumn, BulkBar } from 'components/ui/TableKit';
import { Select, SelectItem } from 'components/base/select/select';
import { Pagination } from 'components/base/pagination/pagination';
import { Skeleton } from 'components/base/skeleton/skeleton';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { recordTips } from '../../../services/recordTips';

const COLS_KEY = 'zennly.bookings.columns';
const readCols = () => { try { return { service: true, details: true, therapist: true, amount: true, ...JSON.parse(localStorage.getItem(COLS_KEY) || '{}') }; } catch { return { service: true, details: true, therapist: true, amount: true }; } };
const isTyping = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
const csvEscape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

const rangeFromParams = (sp, today) => {
  const mode = sp.get('r') || 'day';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(sp.get('d') || '') ? sp.get('d') : today;
  if (mode === 'custom') {
    const f = sp.get('from'); const t = sp.get('to');
    if (/^\d{4}-\d{2}-\d{2}$/.test(f || '') && /^\d{4}-\d{2}-\d{2}$/.test(t || '')) return makeRange('custom', d, { from: f, to: t });
  }
  return makeRange(['week', 'month'].includes(mode) ? mode : 'day', d);
};

const BookingsViewPanel = ({ branchId }) => {
  const { profile } = useAuth();
  const access = viewerAccess(profile);
  const { guard } = useAvailabilityGuard();
  const { isOverall } = useBranch();
  const { multiServiceBookings } = useOrg();
  const role = profile?.role || 'staff';
  const readOnly = !profile?.role || role === 'admin_viewer'; // no write affordances until the role is known
  const canExport = role === 'manager' || role === 'admin';
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();

  // Nepal-local clock; ticks every 30s so the Now line, Late flags and dimming stay current (and the date can roll over).
  const [clock, setClock] = useState(() => nepalNow());
  useEffect(() => { const t = setInterval(() => setClock(nepalNow()), 30000); return () => clearInterval(t); }, []);
  const { today, hm: nowHM } = clock;
  const ctx = useMemo(() => ({ today, nowHM, hidePrices: !access.canViewPrices }), [today, nowHM, access.canViewPrices]);

  // ── URL state (the dashboard's own `view=` param is preserved) ───────────────────────────────────────────────────────
  const range = useMemo(() => rangeFromParams(sp, today), [sp, today]);
  const viewChip = VIEWS.some((v) => v.id === sp.get('bv')) ? sp.get('bv') : 'all';
  const sort = SORTS[sp.get('sort')] ? sp.get('sort') : 'time';
  const need = ['online', 'late', 'unpaid', 'assign'].includes(sp.get('nf')) ? sp.get('nf') : '';
  const isTodayView = range.from === range.to && range.from === today && !isOverall;
  const nowMin = toMin(nowHM);
  const needCtx = useMemo(() => ({ date: today, nowMin }), [today, nowMin]);
  const { enableRooms, locationLabel } = useIndustry();
  const filters = { therapist: sp.get('th') || '', service: sp.get('sv') || '', room: sp.get('rm') || '' };
  const query = sp.get('q') || '';
  const paramsRef = useRef(sp);
  paramsRef.current = sp;
  const patch = useCallback((changes) => {
    const next = new URLSearchParams(paramsRef.current);
    Object.entries(changes).forEach(([k, v]) => { if (v === '' || v == null) next.delete(k); else next.set(k, v); });
    paramsRef.current = next;
    setSp(next, { replace: true });
  }, [setSp]);
  const setRange = (r) => patch({
    r: r.mode === 'day' ? '' : r.mode,
    d: r.mode === 'custom' || (r.mode === 'day' && r.from === today) ? '' : r.from,
    from: r.mode === 'custom' ? r.from : '',
    to: r.mode === 'custom' ? r.to : '',
  });

  const [searchText, setSearchText] = useState(query);
  useEffect(() => { const t = setTimeout(() => { if (searchText !== query) patch({ q: searchText.trim() }); }, 200); return () => clearTimeout(t); }, [searchText]); // eslint-disable-line react-hooks/exhaustive-deps
  const searchRef = useRef(null);
  const tableRef = useRef(null);
  useEffect(() => {
    const onKey = (e) => { if (e.key === '/' && !e.metaKey && !e.ctrlKey && !isTyping(e.target)) { e.preventDefault(); searchRef.current?.focus(); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const mq = (q) => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q).matches : true);
  const [bp, setBp] = useState(() => ({ sm: mq('(min-width: 640px)'), md: mq('(min-width: 768px)'), lg: mq('(min-width: 1024px)') }));
  useEffect(() => {
    const qs = { sm: '(min-width: 640px)', md: '(min-width: 768px)', lg: '(min-width: 1024px)' };
    const lists = Object.entries(qs).map(([k, q]) => [k, window.matchMedia(q)]);
    const on = () => setBp(Object.fromEntries(lists.map(([k, l]) => [k, l.matches])));
    lists.forEach(([, l]) => l.addEventListener('change', on));
    return () => lists.forEach(([, l]) => l.removeEventListener('change', on));
  }, []);
  // Columns follow the width of the LIST (real window/container size only — the booking panel overlays and never changes it).
  const rootRef = useRef(null);
  const [cw, setCw] = useState(0);
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const content = () => Math.round(el.clientWidth - parseFloat(getComputedStyle(el).paddingRight || '0') - parseFloat(getComputedStyle(el).paddingLeft || '0'));
    const ro = new ResizeObserver(() => setCw(content())); // content box: the reserved panel padding doesn't count
    ro.observe(el);
    setCw(content());
    return () => ro.disconnect();
  }, []);
  const isSm = cw ? cw >= 560 : bp.sm;
  const isMd = cw ? cw >= 700 : bp.md;
  const isLg = cw ? cw >= 900 : bp.lg;
  const isXl = cw ? cw >= 1200 : false; // room for the inline Assign / Confirm button beside the edit and ⋮ buttons
  // BoardUI phone table: the same columns as desktop, the table scrolls sideways (fade edge + thin thumb) instead of dropping columns.
  const scrollCols = !bp.sm;
  const colSm = isSm || scrollCols, colMd = isMd || scrollCols, colLg = isLg || scrollCols;
  const [columnPrefs, setColumns] = useState(readCols);
  const columns = useMemo(() => ({ ...columnPrefs, amount: columnPrefs.amount && access.canViewPrices }), [columnPrefs, access.canViewPrices]); // ZNLY-235: no price column for a login that cannot see prices
  useEffect(() => { try { localStorage.setItem(COLS_KEY, JSON.stringify(columnPrefs)); } catch { /* ignore */ } }, [columnPrefs]);

  // ── Data ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const [rows, setRows] = useState([]);
  const services = usePickerList('services', branchId).data || EMPTY_LIST; // ZNLY-495: shared picker store, no fetch of its own
  const [therapists, setTherapists] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null);
  const [live, setLive] = useState('connecting');
  const [busyId, setBusyId] = useState(null);
  const loadedKeyRef = useRef('');
  const reqRef = useRef(0);
  const rangeKey = `${branchId}|${range.from}|${range.to}`;

  // ZNLY-495: ONE request (get_bookings_screen): the first 500 rows of the list AFTER the toolbar's search / team member / service / room / chip / sort (all applied in SQL,
  // migration 462: the browser never pages through a big result), the filtered total, the chip cards, rooms and branch hours (+ the Today roster's eligibility).
  // "Showing 500 of M" appears whenever M is more than what is on screen. Last request wins (reqRef); the old rows stay up while a new filter loads.
  const [total, setTotal] = useState(0);
  const [serverCounts, setServerCounts] = useState(null);
  const [screenElig, setScreenElig] = useState(null);
  const [rooms, setRooms] = useState([]);
  const [branchHours, setBranchHours] = useState(undefined);
  const load = useCallback(async ({ fresh = true } = {}) => {
    if (!branchId) return;
    const req = ++reqRef.current;
    if (loadedKeyRef.current !== rangeKey) setLoading(true); // skeleton only when there is nothing valid to show
    setError(null);
    const scope = isOverall ? null : branchId;
    const res = await getBookingsScreen({ branchId: scope, dateFrom: range.from, dateTo: range.to, withRoster: isTodayView, fresh, q: query, therapist: filters.therapist, service: filters.service, room: filters.room, view: viewChip, sort });
    if (req !== reqRef.current) return; // a newer request superseded this one
    if (res.error) setError(friendlyError(res.error, "Couldn't load bookings."));
    else {
      const d = res.data;
      setRows(d.rows.map(transformBooking)); setTotal(d.total); setServerCounts(d.counts); loadedKeyRef.current = rangeKey;
      if (scope) { setRooms(d.rooms); setBranchHours(d.branch ? { openTime: d.branch.open_time || '09:00:00', closeTime: d.branch.close_time || '21:00:00' } : undefined); } else { setRooms([]); setBranchHours(undefined); }
      if (isTodayView) setScreenElig(d.eligibility || {});
    }
    setLoading(false);
  }, [branchId, isOverall, isTodayView, range.from, range.to, rangeKey, query, filters.therapist, filters.service, filters.room, viewChip, sort]);
  useEffect(() => { load({ fresh: false }); }, [load]);

  // A new calendar day while looking at "today" (no ?d=) re-keys the range, which refetches by itself.

  // The assign dropdown inside the booking dialog: the people on shift on the day being looked at.
  useEffect(() => {
    let alive = true;
    fetchTherapists(branchId, { date: range.from }).then((r) => {
      if (alive && r.data) setTherapists(r.data.map((t) => ({ id: t.id, name: t.name, gender: t.gender, specialties: t.specialties || [], room: null, status: 'available', currentBooking: null })));
    });
    return () => { alive = false; };
  }, [branchId, range.from]);

  // Realtime: any booking change in this branch refreshes the list in place.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    if (!branchId || isOverall) { setLive('idle'); return undefined; }
    let alive = true;
    let timer;
    const bump = () => { clearTimeout(timer); timer = setTimeout(() => loadRef.current(), 400); };
    const channel = supabase
      .channel(`bookings-list-${branchId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings', filter: `branch_id=eq.${branchId}` }, bump)
      .subscribe((status) => {
        if (!alive) return;
        if (status === 'SUBSCRIBED') setLive('connected');
        else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setLive('disconnected');
      });
    return () => { alive = false; clearTimeout(timer); supabase.removeChannel(channel); };
  }, [branchId, isOverall]);

  // ── Today-only signals: who is free, who to suggest, what needs attention ────────────────────────────────────────────
  const [signals, setSignals] = useState(null);   // attendance / blocks / transfers for today (refetched with the bookings)
  const [rosterShifts, setRosterShifts] = useState(null); // today's shift per person from the availability rule (rarely changes); eligibility comes with the screen (ZNLY-495)
  const roster = useMemo(() => (rosterShifts && screenElig ? { shifts: rosterShifts, eligibility: screenElig } : null), [rosterShifts, screenElig]);
  const [usual, setUsual] = useState({});         // customerId -> usual therapist id
  useEffect(() => {
    if (!isTodayView) { setSignals(null); return undefined; }
    if (loading) return undefined; // ZNLY-454: not while the list is still loading: that run read the same four things again one moment later
    let alive = true;
    Promise.all([fetchAttendance({ branchId, date: today }), fetchBlocksForRange(branchId, today, today), fetchTransferOccurrences(branchId, today, today)])
      .then(([att, blocks, transfers]) => { if (alive) setSignals({ attendance: att.data || [], blocks: blocks.data || [], transfers: transfers.data || [] }); });
    return () => { alive = false; };
  }, [branchId, today, isTodayView, rows, loading]);
  const therapistKey = therapists.map((t) => t.id).join(',');
  useEffect(() => {
    if (!isTodayView || !therapistKey) { setRosterShifts(null); return undefined; }
    let alive = true;
    fetchShiftsForRange({ branchId, startDate: today, endDate: today })
      .then((sh) => { if (alive) setRosterShifts(Object.fromEntries((sh.data || []).map((r) => [r.therapist_id, hoursFromShiftRow(r)]))); });
    return () => { alive = false; };
  }, [isTodayView, therapistKey, today, branchId]);
  const fnCtx = useMemo(() => {
    if (!signals || !roster) return null;
    return {
      date: today, nowMin, branchClosed: isClosedByBlocks(signals.blocks, today), source: shiftSource(signals.attendance), bookings: rows, blocks: signals.blocks, transfers: signals.transfers,
      attendanceById: Object.fromEntries(signals.attendance.map((a) => [a.therapistId, a])), shiftById: roster.shifts,
    };
  }, [signals, roster, today, nowMin, rows]);
  const availability = useMemo(() => (fnCtx ? availabilityNow(therapists, fnCtx) : null), [fnCtx, therapists]);
  const eligibility = useMemo(() => new Map(Object.entries(roster?.eligibility || {}).map(([sid, ids]) => [sid, new Set(ids)])), [roster]);
  const unassignedToday = useMemo(() => (isTodayView && !readOnly ? rows.filter((b) => needsTherapist(b, needCtx)) : []), [isTodayView, readOnly, rows, needCtx]);
  const customerKey = [...new Set(unassignedToday.map((b) => b.customerId).filter(Boolean))].sort().join(',');
  useEffect(() => {
    if (!customerKey) { setUsual({}); return undefined; }
    let alive = true;
    fetchRenderedVisitTherapists(customerKey.split(',')).then((r) => { if (alive && r.data) setUsual(Object.fromEntries(Object.entries(r.data).map(([cid, v]) => [cid, usualTherapistId(v)]))); });
    return () => { alive = false; };
  }, [customerKey]);
  const suggestions = useMemo(() => {
    const out = {};
    if (!fnCtx) return out;
    // Each suggestion is treated as taken for the next ones, so two overlapping unassigned bookings are not offered the same person.
    const held = [];
    for (const b of unassignedToday) {
      const s = suggestTherapist(b, therapists, { ...fnCtx, bookings: [...fnCtx.bookings, ...held] }, { eligibility, usualId: usual[b.customerId] || null });
      if (!s) continue;
      out[b.bookingId] = s;
      held.push({ bookingId: `held-${b.bookingId}`, status: 'pending', date: today, time: fromMin(s.start), endTime: fromMin(s.end), therapists: [{ id: s.therapist.id }] });
    }
    return out;
  }, [fnCtx, unassignedToday, therapists, eligibility, usual, today]);
  const needsItems = isTodayView && !readOnly && !loading && !error ? needsYouNow(rows, needCtx) : null;
  const serviceNamesFor = (therapistId) => {
    const names = [];
    eligibility.forEach((set, sid) => { if (set.has(therapistId)) { const n = serviceOptions.find((o) => o.id === sid)?.label; if (n) names.push(n); } });
    return names.slice(0, 2).join(', ');
  };
  const bookTherapist = (therapistId) => navigate(`?view=calendar&newBooking=1&bt=${therapistId}&btime=${fromMin(nextSlot10(nowMin))}`);

  const showToast = (msg, type = 'success', action = null) => { setToast({ msg, type, action }); setTimeout(() => setToast(null), action ? 7000 : 3000); };

  // ── Derived ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  const therapistOptions = useMemo(() => {
    const m = new Map();
    // Everyone who can be booked, plus anyone on a loaded booking (a past booking may name someone no longer listed).
    therapists.forEach((t) => { if (t.is_service_staff !== false) m.set(t.id, t.name); });
    rows.forEach((b) => (b.therapists || []).forEach((t) => m.set(t.id, t.name)));
    return [{ id: UNASSIGNED_FILTER, label: 'Unassigned' }, ...[...m].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label))];
  }, [rows, therapists]);
  const serviceOptions = useMemo(() => {
    const m = new Map(services.map((s) => [s.id, s.name]));
    rows.forEach((b) => { if (b.serviceId && !m.has(b.serviceId)) m.set(b.serviceId, b.service); });
    return [...m].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [services, rows]);
  const roomOptions = useMemo(() => {
    const m = new Map();
    rows.forEach((b) => { if (b.roomId && b.roomName) m.set(b.roomId, b.roomName); });
    return [...m].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [rows]);

  const base = useMemo(() => rows.filter((b) => matchesBookingSearch(b, query) && matchesFilters(b, filters) && (!need || matchesNeed(b, need, needCtx))), [rows, query, need, needCtx, filters.therapist, filters.service, filters.room]); // eslint-disable-line react-hooks/exhaustive-deps
  const anyFilter = !!(query || need || filters.therapist || filters.service || filters.room);
  const truncated = total > rows.length;
  // The cards are server-counted over every booking matching the search / team / service / room filters (the true totals for the range when none is set); the Today
  // "Needs you now" filter (a single day) is the one filter still applied here, so with it on they are counted from the rows on screen.
  const counts = useMemo(() => (!need && serverCounts ? serverCounts : viewCounts(base, ctx)), [need, serverCounts, base, ctx]);
  // ZNLY-545: rows and counts on screen belong to this date range only once it has loaded. Until then (first load, or it failed) the chips show no
  // number, never a 0 that reads as "no bookings"; a failed reload keeps the old rows and counts under the error.
  const hasData = loadedKeyRef.current === rangeKey;
  const showList = !error || hasData;

  const visible = useMemo(() => sortBookings(base.filter((b) => inView(b, viewChip, ctx)), sort, ctx), [base, viewChip, sort, ctx]);
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const curPage = Math.min(page, totalPages); // a refresh that shrinks the list never strands us past the last page
  useEffect(() => { setPage(1); }, [viewChip, sort, range.from, range.to]);
  const pageRows = useMemo(() => visible.slice((curPage - 1) * PAGE_SIZE, curPage * PAGE_SIZE), [visible, curPage]);
  const groups = useMemo(() => groupByDay(pageRows), [pageRows]);
  const sel = useRowSelection(useMemo(() => visible.map((b) => String(b.bookingId)), [visible]));
  const multiDay = range.from !== range.to;
  const showNow = !multiDay && range.from === today && sort === 'time';

  // ── Actions ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  // The open booking lives in the URL (?open=<id>) so it survives reload and the bell can deep-link to it; the full record is fetched by id.
  const openId = sp.get('open') || '';
  const openIdRef = useRef(openId);
  openIdRef.current = openId;
  const [selected, setSelected] = useState(null);
  const guardRef = useRef(null); // the open panel registers its dirty guard here (same pattern as the calendar)
  // Clicking another row (or ↑/↓, or a "view" link inside the panel) switches the panel through its dirty guard.
  const openBooking = (b) => {
    const id = b?.bookingId || b?.id;
    if (!id || id === openIdRef.current) return;
    const go = () => patch({ open: id });
    if (guardRef.current) guardRef.current(go); else go();
  };
  const [justCreated, setJustCreated] = useState(null); // { id, visitId }: // opened straight from the New booking form: the panel's Back returns to that form
  const closePanel = useCallback(() => { patch({ open: '' }); setSelected(null); setJustCreated(null); load(); }, [patch, load]);
  useEffect(() => {
    if (!openId) { setSelected(null); return undefined; }
    let alive = true;
    setSelected((cur) => (cur && cur.bookingId === openId ? cur : null)); // panel opens at once on the row's known data
    // A listed row opens like the calendar: the row comes from the panel's one read (ZNLY-530). A deep link before the list has loaded reads the row itself.
    const row = rows.find((b) => b.bookingId === openId);
    (row ? fetchBookingForOpen({ booking: row, multi: multiServiceBookings, branchId }) : fetchBookingById(openId)).then((r) => {
      if (!alive) return;
      if (r.error) { showToast(friendlyError(r.error, "Couldn't open that booking."), 'error'); patch({ open: '' }); return; }
      setSelected(transformBooking(r.data));
    });
    return () => { alive = false; };
  }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps
  // The panel acknowledges an unopened online booking for the whole team (fire-and-forget); clear the dot here right away.
  useEffect(() => {
    if (!selected || readOnly || !isUnseen(selected)) return;
    setRows((rs) => rs.map((r) => (r.bookingId === selected.bookingId ? { ...r, acknowledgedAt: new Date().toISOString() } : r)));
  }, [selected?.bookingId]); // eslint-disable-line react-hooks/exhaustive-deps
  const handleViewBooking = (bookingId) => openBooking({ bookingId });
  // Re-fetch the open booking in place after an action (never closes the panel or shows a skeleton).
  const refreshSelected = async (bookingId) => {
    if (!bookingId || bookingId !== openIdRef.current) return;
    const r = await fetchBookingById(bookingId);
    if (!r.error && bookingId === openIdRef.current) setSelected(transformBooking(r.data));
  };
  // ↑/↓ with the panel open moves to the previous/next booking in the list (through the guard), like Customers.
  useEffect(() => {
    if (!openId) return undefined;
    const onKey = (e) => {
      if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target) || e.target.closest?.('tr[data-booking-id], [role="listbox"], [role="menu"]')) return; // a focused row handles its own arrows
      const i = visible.findIndex((b) => b.bookingId === openId);
      const nxt = i < 0 ? null : visible[i + (e.key === 'ArrowDown' ? 1 : -1)];
      if (!nxt) return;
      e.preventDefault();
      openBooking(nxt);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openId, visible]); // eslint-disable-line react-hooks/exhaustive-deps
  // Keep the open row visible below the sticky stack when it changes (rows carry scroll-margin-top).
  useEffect(() => {
    if (openId) document.querySelector(`tr[data-booking-id="${openId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [openId, rows.length]);

  const handleStatusUpdate = async (bookingId, newStatus, reason, opts) => {
    const result = await updateBookingStatus({ bookingId, newStatus: toDbStatus(newStatus), reason });
    if (result.error && opts?.inline) return { error: result.error };
    if (result.error) { showToast(friendlyError(result.error, 'Failed to update status.'), 'error'); return; }
    showToast(`Status updated to ${newStatus}`);
    await load();
    await refreshSelected(bookingId); // a row button (or the panel itself) changed the booking the panel may be showing
  };
  const runNext = async (b, action) => {
    if (action.id === 'assign') { openBooking(b); return; }
    setBusyId(b.bookingId);
    await handleStatusUpdate(b.bookingId, action.to);
    setBusyId(null);
  };
  // Same signature the booking dialog calls it with (bookingId, therapistIds[], notes, roomId, overrides, companion…); a single id also works.
  const handleAssignTherapist = async (bookingId, therapistIds, notes, roomId, therapistRoomOverrides, companionName, companionPhone, opts) => {
    const ids = Array.isArray(therapistIds) ? therapistIds : (therapistIds ? [therapistIds] : []);
    const result = await guard((overrideReason) => assignTherapist({
      bookingId, therapistIds: ids, roomId: roomId !== undefined ? (roomId || null) : undefined, therapistRoomOverrides, companionName, companionPhone, overrideReason,
    }));
    if (result.error && opts?.inline) return { error: result.error };
    if (result.error) { showToast(friendlyError(result.error, `Failed to assign ${teamMemberLower()}.`), 'error'); return; }
    showToast(`${teamMemberCap()} assigned successfully`);
    await load();
    await refreshSelected(bookingId);
  };
  const handleRecordPayment = async (bookingId, opts) => {
    const { tipSplits, ...paymentOpts } = opts;
    const result = await recordPayment({ bookingId, ...paymentOpts });
    if (result.error) return { error: result.error };
    const tipNote = await recordTips({ bookingId, tipSplits });
    showToast('Payment recorded successfully');
    await load();
    await refreshSelected(bookingId);
    return { error: null, tipNote };
  };
  // Tail-only counterpart for the atomic recordGroupPayment path (the write already happened in one transaction).
  const handleGroupPaymentRecorded = async () => {
    showToast('Payment recorded successfully');
    load();
    await refreshSelected(openIdRef.current);
  };
  const handleApplyDiscount = async (bookingId, { discountType, discountValue, discountReason, requestedTo }) => {
    const result = await applyDiscount({ bookingId, discountType, discountValue, discountReason, requestedTo });
    if (result.error) return { error: result.error };
    showToast(result.data?.isPending ? 'Discount request sent for approval' : Number(discountValue) === 0 ? 'Discount removed' : 'Discount applied successfully');
    await load();
    await refreshSelected(bookingId);
    return { data: result.data };
  };
  const handleEditBooking = async (bookingId, updates, opts) => {
    const result = await guard((overrideReason) => updateBookingDetails({ bookingId, ...updates, overrideReason }));
    if (result.error) { if (!opts?.inline) showToast(friendlyError(result.error, 'Failed to update booking.'), 'error'); return { error: result.error }; }
    showToast('Booking updated successfully');
    await load();
    await refreshSelected(bookingId);
    return { error: null };
  };

  const exportCsv = () => {
    const head = ['Date', 'Time', 'Booking', 'Customer', 'Phone', 'Service', teamMemberWord(), ...(enableRooms ? [locationLabel] : []), 'Status', 'Price', 'Paid', 'Due'];
    const lines = visible.map((b) => {
      const m = moneyOf(b, ctx);
      return [b.date, b.time, b.id, b.customerName, b.customerPhone, b.service, (b.therapists || []).map((t) => t.name).join(' + '), ...(enableRooms ? [b.roomName] : []), b.status, m.price, m.paid, m.due].map(csvEscape).join(',');
    });
    const blob = new Blob([[head.map(csvEscape).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bookings-${range.from}${range.to !== range.from ? `_to_${range.to}` : ''}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // ── New booking (ZNLY-301): the one New booking panel opens on top of this list ─────────────────────────────────────
  // `?view=new-booking` (⌘K, Customers / Memberships / Packages / customer-detail "Book") opens it too, prefilled from location.state.
  const viewParam = sp.get('view');
  const navLoc = useLocation();
  const navState = navLoc.state;
  const canCreate = !isOverall && !readOnly && ['staff', 'manager', 'admin'].includes(role);
  const [createSlot, setCreateSlot] = useState(null);
  const [hoursWaited, setHoursWaited] = useState(false);
  useEffect(() => { const t = setTimeout(() => setHoursWaited(true), 1200); return () => clearTimeout(t); }, []);
  const openCreate = (prefill) => setCreateSlot(newBookingSlot({ today, nowHM, branchHours, prefill }));
  const handledNewRef = useRef(null);
  useEffect(() => {
    if (viewParam !== 'new-booking' || !canCreate || !branchId || (branchHours === undefined && !hoursWaited)) return;
    const key = navLoc.key || 'x';
    if (handledNewRef.current === key) return;
    handledNewRef.current = key;
    openCreate(navState?.prefill);
  }, [viewParam, canCreate, branchId, branchHours, hoursWaited]); // eslint-disable-line react-hooks/exhaustive-deps
  // "View" on the created-booking toast: open it by id whatever day the list shows (the panel fetches it, so it need not be in
  // the loaded rows) and move the list to the booking's day so it appears in context. One patch, straight to the URL (no dirty guard:
  // nothing is open at this point).
  const viewCreated = (info) => {
    const d = info.bookingDate;
    setJustCreated({ id: info.bookingId, visitId: info.visitId || null });
    patch({ open: info.bookingId, ...(d && (d < range.from || d > range.to) ? { r: '', d: d === today ? '' : d, from: '', to: '' } : {}) });
  };
  const closeCreate = () => {
    setCreateSlot(null);
    if (viewParam === 'new-booking') navigate('?view=bookings', { replace: true }); // no Back trap
  };

  // ── Header actions (portaled into the area header) ──────────────────────────────────────────────────────────────────
  const actionsEl = useAreaHeaderActions();
  const liveBadge = live === 'connected'
    ? <Tooltip label="This list updates by itself" className="contents"><span className="inline-flex items-center gap-1.5 text-caption-1-regular text-text-tertiary"><i className="w-1.5 h-1.5 rounded-full bg-[#22C55E]" />Live</span></Tooltip>
    : live === 'idle' ? <span className="text-caption-1-regular text-text-tertiary">Updated {clockLabel(nowHM)}</span>
      : <span className="inline-flex items-center gap-1.5 text-caption-1-regular text-[#B45309]" role="status"><i className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />{live === 'connecting' ? 'Connecting…' : 'Offline'}</span>;
  const headerActions = actionsEl && createPortal(
    <>
      {liveBadge}
      {canCreate && <Button variant="primary" iconName="Plus" onClick={() => openCreate()}><span className="sm:hidden">New</span><span className="hidden sm:inline">New booking</span></Button>}
      {canExport && <Button variant="secondary" iconName="Download" onClick={exportCsv} disabled={!visible.length}>Export</Button>}
    </>, actionsEl);

  // ── Sticky header (V13 pattern): control bar + view chips + column headings stick inside the area's own scroller ─────
  const sentinelRef = useRef(null);
  const blockRef = useRef(null);
  const [scroller, setScroller] = useState(null);
  const [stickyTop, setStickyTop] = useState(-16);
  const [blockH, setBlockH] = useState(0);
  const headRef = useRef(null);
  const [headH, setHeadH] = useState(35);
  const navType = useNavigationType();
  const location = useLocation();
  const [stuck, setStuck] = useState(false);
  const [tabsH, setTabsH] = useState(0);
  useEffect(() => {
    const sc = sentinelRef.current?.closest('.content-scroll') || null;
    setScroller(sc);
    if (!sc) return undefined;
    const pad = parseFloat(getComputedStyle(sc).paddingTop || '0');
    // The area's tab row stays pinned at the top (AreaPage scrollHeader); the toolbar and column headings stick right under it.
    // The row can be re-mounted (phone ↔ desktop header), so it is looked up again on every change.
    let tabsEl = null;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => apply()) : null;
    function apply() {
      const el = sc.querySelector('[data-area-tabs]');
      if (el !== tabsEl) { ro?.disconnect(); tabsEl = el; if (el) ro?.observe(el); }
      const h = el ? Math.ceil(el.getBoundingClientRect().height) : 0;
      setTabsH(h);
      setStickyTop(h - pad);
    }
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(apply) : null;
    mo?.observe(sc, { childList: true });
    apply();
    return () => { ro?.disconnect(); mo?.disconnect(); };
  }, []);
  useEffect(() => {
    const el = blockRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => { setBlockH(Math.ceil(el.getBoundingClientRect().height)); if (headRef.current) setHeadH(Math.ceil(headRef.current.getBoundingClientRect().height)); };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (headRef.current) ro.observe(headRef.current);
    measure();
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([entry]) => {
      const rootTop = entry.rootBounds ? entry.rootBounds.top : 0;
      setStuck(!entry.isIntersecting && entry.boundingClientRect.top < rootTop);
    }, { root: scroller, rootMargin: `-${tabsH}px 0px 0px 0px`, threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [scroller, tabsH]);
  const stuckRef = useRef(false);
  stuckRef.current = stuck;
  // Scroll so the list's natural top (where the sticky block begins to stick) is at the top edge.
  const scrollToListTop = useCallback(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !scroller) return;
    scroller.scrollTo({ top: scroller.scrollTop + sentinel.getBoundingClientRect().top - scroller.getBoundingClientRect().top - tabsH });
  }, [scroller, tabsH]);
  // Range / view / sort / search / filter change → back to the list top, but only if the list is scrolled past it.
  const listKey = `${range.from}|${range.to}|${viewChip}|${sort}|${query}|${need}|${filters.therapist}|${filters.service}|${filters.room}`;
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) { firstKey.current = false; return; }
    if (stuckRef.current) scrollToListTop();
  }, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Remember the scroll position per list URL (sessionStorage) and restore it on back / reload, not on a fresh visit.
  const scrollKey = `zennly.bookings.scroll:${location.pathname}${location.search}`;
  const savedOnMount = useRef(undefined);
  if (savedOnMount.current === undefined) { try { savedOnMount.current = sessionStorage.getItem(scrollKey); } catch { savedOnMount.current = null; } }
  const persist = useCallback(() => { try { if (scroller) sessionStorage.setItem(scrollKey, String(scroller.scrollTop)); } catch { /* storage unavailable */ } }, [scrollKey, scroller]);
  useEffect(() => {
    if (!scroller) return undefined;
    let t;
    const save = () => { clearTimeout(t); t = setTimeout(persist, 120); };
    scroller.addEventListener('scroll', save, { passive: true });
    return () => { clearTimeout(t); scroller.removeEventListener('scroll', save); };
  }, [scroller, persist]);
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || loading || !scroller) return;
    restored.current = true;
    if (navType !== 'POP' || savedOnMount.current == null) return;
    const y = Number(savedOnMount.current);
    requestAnimationFrame(() => { scroller.scrollTop = y; });
  }, [loading, scroller]); // eslint-disable-line react-hooks/exhaustive-deps
  // ↑/↓ moves between rows (react-aria's Table does it). With the panel open, the row that gets focus opens in it.
  const followFocus = (b) => { if (openIdRef.current && openIdRef.current !== b.bookingId) openBooking(b); };

  // ── Render ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const setFilter = (k) => (v) => patch({ [k]: v });
  const dateNav = <DateNavigator range={range} today={today} onChange={setRange} />;
  const searchBox = <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Search bookings" ariaLabel="Search bookings" className="w-full sm:w-[240px] md:w-auto md:min-w-0 md:max-w-[240px] md:flex-1 md:basis-[130px]" />;
  const statusSelect = (
    <Select aria-label="Status" className="shrink-0" popoverClassName="min-w-52" selectedKey={viewChip} onSelectionChange={(k) => patch({ bv: k === 'all' ? '' : String(k) })}
      renderValue={<span className="inline-flex items-center gap-1.5">{VIEWS.find((v) => v.id === viewChip)?.color && <i className="size-1.5 rounded-full" style={{ background: VIEWS.find((v) => v.id === viewChip).color }} />}{viewChip === 'all' ? 'All statuses' : VIEWS.find((v) => v.id === viewChip).label}<span className="tabular-nums text-text-tertiary" data-count={viewChip}>{hasData ? counts[viewChip] : null}</span></span>}>
      {VIEWS.map((v) => (
        <SelectItem key={v.id} id={v.id} textValue={v.label}>
          <span className="flex w-full items-center gap-2">
            {v.color ? <i className="size-1.5 rounded-full" style={{ background: v.color }} /> : <i className="size-1.5" />}
            <span className="flex-1">{v.label}</span>
            <span className="tabular-nums text-text-tertiary">{hasData ? counts[v.id] : null}</span>
          </span>
        </SelectItem>
      ))}
    </Select>
  );
  const chips = (
    <>
      {statusSelect}
      <FilterChip label={teamMemberWord()} value={filters.therapist} options={therapistOptions} onChange={setFilter('th')} selectedLabel={therapistOptions.find((o) => o.id === filters.therapist)?.label} />
      <FilterChip label="Service" value={filters.service} options={serviceOptions} onChange={setFilter('sv')} selectedLabel={serviceOptions.find((o) => o.id === filters.service)?.label} />
      {enableRooms && <FilterChip label={locationLabel} value={filters.room} options={roomOptions} onChange={setFilter('rm')} selectedLabel={roomOptions.find((o) => o.id === filters.room)?.label} />}
    </>
  );
  const columnsMenu = (
      <Menu title="Columns" trigger={(open, toggle) => (
        <Button variant="secondary" iconOnly icon={<Icon name="Filter" />} onClick={toggle} aria-label="Columns" aria-haspopup="menu" aria-expanded={open} className={open ? 'bg-background-primary-hover!' : ''} />)}>
        {() => COLUMN_DEFS.map((c) => (
          <label key={c.id} className={`${MENU_ITEM} cursor-pointer`}>
            <input type="checkbox" className={MENU_BOX} checked={columns[c.id]} onChange={() => setColumns((s) => ({ ...s, [c.id]: !s[c.id] }))} />{c.label}
          </label>))}
      </Menu>
  );
  const sortCols = (
    <div className="flex items-center gap-2.5">
      <Select aria-label="Sort by" className="shrink-0" popoverClassName="min-w-40" selectedKey={sort} renderValue={`Sort: ${SORTS[sort].label}`} onSelectionChange={(k) => patch({ sort: k === 'time' ? '' : String(k) })}>
        {Object.entries(SORTS).map(([id, o]) => <SelectItem key={id} id={id} textValue={o.label}>{o.label}</SelectItem>)}
      </Select>
    </div>
  );

  // View chips degrade gracefully: what doesn't fit moves into a "More ▾" menu (with counts); the active chip always stays visible.
  const tabsBoxRef = useRef(null);
  const tabsMeasureRef = useRef(null);
  const [tabsAvail, setTabsAvail] = useState(0);
  const [tabWidths, setTabWidths] = useState([]);
  const countsKey = VIEWS.map((v) => (hasData ? counts[v.id] : '')).join(',');
  useLayoutEffect(() => {
    const m = tabsMeasureRef.current;
    if (m) setTabWidths([...m.children].map((c) => Math.ceil(c.getBoundingClientRect().width)));
  }, [countsKey]);
  useEffect(() => {
    const el = tabsBoxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setTabsAvail(Math.floor(el.getBoundingClientRect().width)));
    ro.observe(el);
    setTabsAvail(Math.floor(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  const tabGap = 4; // gap-1 between BoardUI tabs
  const MORE_W = 74;
  const visibleIds = (() => {
    const ids = VIEWS.map((v) => v.id);
    if (!tabsAvail || tabWidths.length !== ids.length) return ids;
    const total = tabWidths.reduce((n, w) => n + w, 0) + tabGap * (ids.length - 1);
    if (total <= tabsAvail) return ids;
    const budget = tabsAvail - MORE_W - tabGap;
    const activeIdx = ids.indexOf(viewChip);
    const keep = new Set([activeIdx]);
    let used = tabWidths[activeIdx];
    for (let i = 0; i < ids.length; i += 1) {
      if (keep.has(i)) continue;
      if (used + tabGap + tabWidths[i] <= budget) { keep.add(i); used += tabGap + tabWidths[i]; } else break; // once one doesn't fit, later ones go to More
    }
    return ids.filter((_, i) => keep.has(i));
  })();
  const hiddenViews = VIEWS.filter((v) => !visibleIds.includes(v.id));
  const tabButton = (v, measure = false) => {
    const active = viewChip === v.id;
    return (
      <button key={v.id} type="button" role={measure ? undefined : 'tab'} aria-selected={measure ? undefined : active} tabIndex={measure ? -1 : undefined}
        onClick={measure ? undefined : () => patch({ bv: v.id === 'all' ? '' : v.id })}
        className={`${tabItemClass} shrink-0`}>
        <span className={tabLabelClass(active)}>
          {v.color && <i className="w-1.5 h-1.5 rounded-full" style={{ background: v.color }} />}
          {v.label}
        </span>
        <span className={`${tabCountClass(active)} tabular-nums`} data-count={measure ? undefined : v.id}>{hasData ? counts[v.id] : null}</span>
        {active && !measure && <span aria-hidden className={tabUnderlineClass} />}
      </button>
    );
  };
  const viewTabs = (
    <div ref={tabsBoxRef} className="relative flex items-center whitespace-nowrap min-w-0 flex-1" style={{ gap: tabGap }} role="tablist" aria-label="Booking views">
      {VIEWS.filter((v) => visibleIds.includes(v.id)).map((v) => tabButton(v))}
      {hiddenViews.length > 0 && (
        <Menu title="Show bookings" trigger={(open, toggle) => (
          <Button variant="ghost" onClick={toggle} aria-haspopup="menu" aria-expanded={open} data-views-more className="shrink-0"
            trailingIcon={<Icon name="ChevronDown" />}>
            More
          </Button>)}>
          {(close) => hiddenViews.map((v) => (
            <Button key={v.id} variant="ghost" size="small" role="menuitem" onClick={() => { patch({ bv: v.id === 'all' ? '' : v.id }); close(); }}
              className="w-full justify-start">
              {v.color && <i className="w-1.5 h-1.5 rounded-full shrink-0 mr-2" style={{ background: v.color }} />}
              <span className="flex-1 text-left">{v.label}</span><span className="text-text-tertiary tabular-nums ml-3">{hasData ? counts[v.id] : null}</span>
            </Button>))}
        </Menu>
      )}
      {/* Off-screen copy used only to measure every chip's natural width. */}
      {/* Clipped (h-0 overflow-hidden) so its natural width (wider than a phone) never adds page scroll width, which iOS Safari counts even for invisible absolutes. */}
      <div aria-hidden="true" className="absolute left-0 top-0 w-full h-0 overflow-hidden invisible pointer-events-none">
        <div ref={tabsMeasureRef} className="flex w-max whitespace-nowrap" style={{ gap: tabGap }}>
          {VIEWS.map((v) => tabButton(v, true))}
        </div>
      </div>
    </div>
  );
  const freeNow = isTodayView && availability && therapists.length > 0 && (
    <FreeNowChip availability={availability} nowLabel={clockLabel(nowHM)} serviceNamesFor={serviceNamesFor} onBook={readOnly ? undefined : bookTherapist} />
  );
  const viewRow = (
    <div className="flex items-center justify-end">
      {!isMd && freeNow}
    </div>
  );
  const needsLine = needsItems && <NeedsYouNow items={needsItems} active={need} onPick={(id) => patch({ nf: id })} />;

  // colSpan must equal the number of columns actually showing (hidden ones are display:none), or the fixed layout grows a phantom column.
  const colCount = 4 + (colSm ? (columns.amount ? 3 : 2) : 0) + (colMd && columns.service ? 1 : 0) + (colLg && columns.details ? 1 : 0) + (colLg && columns.therapist ? 1 : 0);

  // The right column (action button + chevron) is one fixed width sized for the longest label ("Complete"), so no row ever pushes its chevron off the edge.
  const ACTION_COL_W = 112;
  const rowProps = (b) => ({
    b, all: rows, columns, ctx, unread: isUnseen(b), selected: b.bookingId === openId,
    dim: viewChip !== 'done' && viewChip !== 'void' && isDimmed(b, ctx), late: lateMinutes(b, ctx), amount: amountCell(b, ctx),
    suggestion: suggestions[b.bookingId], onSuggest: (tid) => { setBusyId(b.bookingId); handleAssignTherapist(b.bookingId, tid).finally(() => setBusyId(null)); },
    bp: { sm: colSm, md: colMd, lg: colLg, xl: isXl }, action: nextAction(b, { readOnly }), busy: busyId === b.bookingId, onOpen: () => openBooking(b), onAction: (a) => runNext(b, a), onFocusRow: () => followFocus(b),
    scrollMargin: stickyTop + blockH + headH + (multiDay ? 36 : 6),
    onRebook: canCreate ? () => openCreate({ fullName: b.customerName, phone: b.customerPhone }) : null,
  });
  // Column heads that sort: the same four orders as the Sort menu (one direction each), shown with BoardUI's sort chevron.
  const sortHead = (id, label) => (
    <button type="button" onClick={() => patch({ sort: id === 'time' ? '' : id })} className="inline-flex cursor-pointer items-center gap-0.5" aria-label={`Sort by ${label}`}>
      {label}<ChevronSortDown className={`size-6 shrink-0 transition-colors ${sort === id ? 'rotate-180 text-text-secondary' : 'text-text-tertiary'}`} />
    </button>
  );
  const thTop = scrollCols ? undefined : { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling
  const COL_STICKY = scrollCols ? 'relative' : `sticky z-5 ${stuck ? 'shadow-[0_8px_8px_-8px_rgba(14,13,12,.14)]' : ''}`;
  let body;
  if (loading) {
    body = Array.from({ length: 8 }).map((_, i) => (
      <TableRow key={`sk${i}`} id={`sk${i}`} isDisabled><TableCell colSpan={colCount}><Skeleton className="h-8 w-full" /></TableCell></TableRow>
    ));
  } else {
    const lineAt = showNow ? nowLineIndex(groups[0]?.rows || [], nowHM) : -1;
    // One table for every day: a day heading is a full-width sticky row under the column heads.
    body = groups.flatMap((g) => {
      const out = [];
      if (multiDay) {
        out.push(
          <TableRow key={`day-${g.date}`} id={`day-${g.date}`} isDisabled data-day={g.date}>
            <TableCell colSpan={colCount} className="h-[34px] bg-background-secondary-default text-text-secondary" style={{ position: 'sticky', top: stickyTop + blockH + headH, zIndex: 4 }}>
              {dayHeading(g.date, today)} <span className="font-medium text-text-tertiary">· {g.rows.length} booking{g.rows.length === 1 ? '' : 's'}</span>
            </TableCell>
          </TableRow>,
        );
      }
      g.rows.forEach((b, i) => {
        if (showNow && i === lineAt) out.push(<NowLine key="now" label={clockLabel(nowHM)} colSpan={colCount} />);
        out.push(<BookingRow key={b.bookingId} {...rowProps(b)} />);
      });
      if (showNow && lineAt >= g.rows.length) out.push(<NowLine key="now" label={clockLabel(nowHM)} colSpan={colCount} />);
      return out;
    });
  }

  const emptyCopy = anyFilter ? ['No bookings match', 'Try a different search or clear a filter.']
    : { all: ['No bookings in this period', multiDay ? 'Bookings made for these dates appear here.' : 'Bookings made for this day appear here.'],
      done: ['Nothing completed yet', 'Completed visits appear here.'], spa: ['Nobody is in a service right now', 'Visits that have started appear here.'],
      come: ['Nothing still to come', 'Pending and confirmed bookings that haven\'t started appear here.'], unpaid: ['Nothing unpaid', 'Visits with a balance to collect appear here.'],
      void: ['No cancellations or no-shows', 'Cancelled and no-show bookings appear here.'] }[viewChip];
  const clearAll = () => { setSearchText(''); patch({ q: '', th: '', sv: '', rm: '', bv: '', nf: '' }); };

  return (
    <div ref={rootRef} className="pb-6" style={{ '--bk-top': `${stickyTop}px`, '--bk-th': `${stickyTop + blockH}px` }}>
      {headerActions}
      <UnlinkedLoginNotice />
      {toast && (
        <Toast tone={toast.type === 'error' ? 'error' : 'success'} title={toast.msg} action={toast.action && { label: toast.action.label, onClick: () => { toast.action.run(); setToast(null); } }} onClose={() => setToast(null)} />
      )}
      {needsLine && <div className="-mt-0.5">{needsLine}</div>}
      <div ref={sentinelRef} aria-hidden="true" className="h-px -mb-px" />
      <div ref={blockRef} className="sticky z-sticky-filter bg-white -mt-3 pt-3" style={{ top: stickyTop }}>
        {!isMd && freeNow && <div className={needsLine ? 'pb-3' : 'py-3'}>{viewRow}</div>}
        <div className={`flex flex-col gap-3 pt-3 pb-3 ${CARD_TOP}`}>
          <div className="flex flex-wrap items-center gap-2">
            <div className="mr-2 md:max-[1439px]:hidden"><p className="text-body-medium text-text-tertiary">Total Results</p><p className="text-body-medium text-text-primary">{visible.length.toLocaleString('en-US')} booking{visible.length === 1 ? '' : 's'}</p></div>
            {isMd && dateNav}
            <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 max-md:hidden">
              {isMd && <>{freeNow}{chips}{sortCols}</>}
              {searchBox}
              {isMd && columnsMenu}
            </div>
          </div>
        </div>
      </div>
      {!isMd && <ScrollRow className="pb-2 px-3" wrapperClassName="py-0 border-x border-border" search={searchBox}>{dateNav}{chips}{sortCols}{columnsMenu}</ScrollRow>}
      <div data-bookings-root className={`border-x border-border ${!loading && showList && visible.length > 0 ? '' : 'border-b rounded-b-2xl'}`}>
        {error && <ErrorBlock error={error} onRetry={() => load()} />}
        {showList && (
          <>
            <BulkBar sel={sel} tableRef={tableRef} name="bookings" />
            <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Bookings" size="sm" containerClassName={scrollCols ? '' : 'overflow-visible'} className={scrollCols ? 'min-w-[880px]' : undefined}>
              <TableHeader>
                {selectColumn(`${COL_STICKY} ${scrollCols ? '' : 'top-[var(--bk-th)]'}`)}
                <TableColumn id="time" isRowHeader className={`${COL_STICKY} `} style={thTop}>{sortHead('time', 'Time')}</TableColumn>
                <TableColumn id="customer" className={COL_STICKY} style={thTop}>{sortHead('customer', 'Customer')}</TableColumn>
                {colMd && columns.service && <TableColumn id="service" className={`${COL_STICKY}`} style={thTop}>Service</TableColumn>}
                {colLg && columns.details && <TableColumn id="details" className={`${COL_STICKY}`} style={thTop}>Details</TableColumn>}
                {colLg && columns.therapist && <TableColumn id="therapist" className={`${COL_STICKY}`} style={thTop}>{sortHead('therapist', teamMemberWord())}</TableColumn>}
                {colSm && <TableColumn id="status" className={`${COL_STICKY}`} style={thTop}>Status</TableColumn>}
                {colSm && <TableColumn id="late" className={`${COL_STICKY}`} style={thTop}>Late</TableColumn>}
                {colSm && columns.amount && <TableColumn id="amount" className={`${COL_STICKY} text-end`} style={thTop}>{sortHead('amount', 'Amount')}</TableColumn>}
                {actionColumn(`${COL_STICKY} ${scrollCols ? '' : 'top-[var(--bk-th)]'}`, isXl ? 4 : 2)}
              </TableHeader>
              <TableBody>{body}</TableBody>
            </Table>
          </>
        )}
        {!loading && !error && visible.length === 0 && (
          <div className="text-center py-16">
            <Icon name="Calendar" size={28} className="text-foreground-icon-quaternary mx-auto mb-3" />
            <p className="text-body-medium text-text-primary">{emptyCopy[0]}</p>
            <p className="text-body-2-regular text-text-tertiary mt-1">{emptyCopy[1]}</p>
            {(anyFilter || viewChip !== 'all') && <LinkButton type="button" onClick={clearAll} className="mt-3" variant="primary" size="small">Clear search, filters and view</LinkButton>}
          </div>
        )}
      </div>
      {!loading && showList && visible.length > 0 && (
        <ListFooter page={curPage} pageCount={totalPages} onPage={setPage}>{truncated ? `Showing ${rows.length.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} bookings in this range. Search, filter or narrow the dates to see the rest.` : null}</ListFooter>
      )}

      <BookingActionModal
        variant="panel"
        canViewCustomerDetails={access.canViewCustomerDetails}
        isOpen={!!openId}
        previewBooking={rows.find((r) => r.bookingId === openId) || null}
        onRefreshBooking={refreshSelected}
        guardRef={guardRef}
        backToForm={!!selected && !!justCreated && (selected.bookingId === justCreated.id || (!!justCreated.visitId && selected.visitId === justCreated.visitId))}
        onClose={closePanel}
        booking={selected}
        therapists={therapists}
        rooms={rooms}
        services={services}
        branchHours={branchHours}
        onAssignTherapist={handleAssignTherapist}
        onUpdateStatus={handleStatusUpdate}
        onRecordPayment={handleRecordPayment}
        onGroupPaymentRecorded={handleGroupPaymentRecorded}
        onApplyDiscount={handleApplyDiscount}
        onEditBooking={readOnly ? undefined : handleEditBooking}
        userRole={role}
        onViewBooking={handleViewBooking}
      />
      {createSlot && (
        <CreateBookingHost
          slot={createSlot}
          branchId={branchId}
          onClose={closeCreate}
          onCreated={(t, info) => {
            closeCreate();
            load();
            const msg = info?.bookingNumber && t?.type !== 'error' ? `Booking ${info.bookingNumber} created` : (t?.msg || 'Booking created');
            showToast(msg, t?.type || 'success');
            if (info?.bookingId) viewCreated(info); // stay on the booking: Confirm, then Checkout
          }}
        />
      )}
    </div>
  );
};

const NowLine = ({ label, colSpan }) => (
  <TableRow id="now-line" isDisabled data-now-line aria-label={`Now ${label}`}>
    <TableCell colSpan={colSpan} className="p-0 border-0 h-5 relative">
      <div className="absolute left-0 right-0 top-1/2 border-t-[1.5px] border-error" />
      <span className="absolute left-2 top-1/2 -translate-y-1/2 bg-error text-white text-[10.5px] font-semibold rounded-full px-2 py-0.5">Now · {label}</span>
    </TableCell>
  </TableRow>
);

const EMPTY_LIST = [];
const PAGE_SIZE = 25;

export default BookingsViewPanel;
