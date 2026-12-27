import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Button from 'components/ui/Button';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button as DragHandle, useDragAndDrop } from 'react-aria-components';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import Icon from '../../../../components/AppIcon';
import ConfirmDialog from '../../../../components/ui/ConfirmDialog';
import { FilterChip, Menu, MenuItem } from '../../../../components/ui/ListToolbarKit';
import { useIndustry } from '../../../../hooks/useIndustry';
import { friendlyError } from '../../../../utils/friendlyError';
import {
  toggleTherapistActive, deleteTherapist, updateTherapistOrder, fetchTherapistBookingCounts,
} from '../../../../services/api';
import {
  STRIP_SEGMENTS, SORTS, inSegment, stripStats, needsYouNow, sortTherapists, matchesSearch, subLine,
} from '../../../../services/therapistsOverview';
import NeedsYouNow from '../Bookings/NeedsYouNow';
import {
  useMinWidth, useSlashFocus, useStickyBlock, stickyThClass, LifecycleStrip, ListTotal, SearchBox, SortMenu, ClearableChip, Avatar, RowSwitch, csvDownload,
  EmptyBlock, ErrorBlock, CARD_TOP, CARD_BODY, CARD_FOOT, CardBottom,
} from '../Area/listKit';
import TransferFromCalendarModal from '../calendar/TransferFromCalendarModal';
import TransferManagementModal from '../../../../components/ui/TransferManagementModal';
import { useAuth } from '../../../../contexts/AuthContext';
import { useBranch } from '../../../../contexts/BranchContext';
import TherapistPeekPanel from './TherapistPeekPanel';
import { toKathmanduParts } from '../calendar/calendarDates';
import { formatClockTime } from '../calendar/timeFormat';
import { TodayCell, BookingsCell, todayLabels } from './therapistBits';
import { wordBranch, wordBranchCap } from '../../../../utils/industryTerms';
import Tooltip from 'components/ui/Tooltip';
import ModalShell from '../../../../components/ui/ModalShell';

const positionParts = (p) => (p ? p.split('/').map((x) => x.trim()).filter(Boolean) : []);
const NAME_MIN = 230;

// A stop so a click / key inside a cell's own control (switch, ⋮ menu, grip) does not also open the row.
const stop = { onPointerDown: (e) => e.stopPropagation(), onKeyDown: (e) => e.stopPropagation(), onClick: (e) => e.stopPropagation() };

// One row (a plain function, not a component: react-aria needs Row / Cell as direct collection children). The grip is react-aria's own
// drag handle: only in "Calendar order" with no filters (`sortable`); on a visitor it is there but disabled, so the whole row never drags.
const renderRow = ({ t, cols, rosterReadable, selected, sortable, handle, canManage, busy, branchName, nowAtName, menuItems, onOpen, onToggle, stickyOffset }) => {
  const visitor = !!t.visiting;
  const dim = !t.isActive ? 'opacity-[.55]' : '';
  return (
    <TableRow key={t.id} id={t.id} data-therapist-id={t.id} onAction={() => onOpen(t.id)} style={{ scrollMarginTop: stickyOffset }}
      className={`group cursor-pointer h-[58px] ${selected ? 'bg-[#F2F6F0]' : ''}`}>
      <TableCell className={`relative w-7 p-0 ${selected ? 'shadow-[inset_3px_0_0_0_#2D5A27]' : ''}`}>
        {(sortable || handle) && (
          <Tooltip label={visitor ? undefined : 'Drag to change the Calendar order'} className="contents">
            <DragHandle slot="drag" isDisabled={visitor || !sortable} aria-label={`Drag ${t.name} to reorder`}
              className={`absolute inset-y-0 left-0 w-7 grid place-items-center cursor-grab active:cursor-grabbing outline-hidden text-text-tertiary opacity-0 group-hover:opacity-100 focus-visible:opacity-100 ${visitor ? 'pointer-events-none invisible' : ''}`}>
              <Icon name="GripVertical" size={14} />
            </DragHandle>
          </Tooltip>
        )}
      </TableCell>
      <TableCell>
        <div className={`flex items-center gap-3 min-w-0 ${dim}`}>
          <Avatar name={t.name} size={34} src={t.photoUrl} />
          <div className="min-w-0">
            <div className="text-body-2-medium tracking-[-0.1px] text-text-primary flex items-center gap-1.5 min-w-0">
              <span className="truncate">{t.name}</span>
              {!t.isServiceStaff && <span className="h-[18px] px-1.5 rounded-sm bg-[#F1F1EF] text-[10px] font-semibold uppercase text-text-tertiary inline-flex items-center shrink-0">Support</span>}
            </div>
            <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">
              {visitor && t.transfer ? `From ${t.transfer.input.fromBranch || `another ${wordBranch()}`}` : (subLine(t) || '—')}{!cols.today && t.isActive ? ` · ${todayLabels(t).title}` : ''}
            </div>
          </div>
        </div>
      </TableCell>
      {cols.branch && <TableCell className="truncate">{branchName || '—'}</TableCell>}
      {cols.nowAt && <TableCell className={`truncate ${t.nowAtBranchId && t.nowAtBranchId === t.branchId ? 'text-text-tertiary' : 'text-text-primary'}`} data-now-at>{nowAtName || '—'}{t.nowAtBranchId && t.nowAtBranchId !== t.branchId && t.transfer?.input?.revertAt ? ` until ${formatClockTime(toKathmanduParts(t.transfer.input.revertAt)?.time, false)}` : ''}</TableCell>}
      {cols.today && <TableCell>{t.isActive ? <TodayCell t={t} rosterReadable={rosterReadable} /> : <span className="text-text-tertiary">Inactive</span>}</TableCell>}
      {cols.bookings && <TableCell>{t.isActive ? <BookingsCell t={t} /> : <span className="text-text-tertiary">—</span>}</TableCell>}
      {cols.services && (
        <TableCell className="tabular-nums whitespace-nowrap">
          {t.isServiceStaff ? <><b className="font-semibold">{t.serviceCount}</b> <span className="text-text-tertiary">of {cols.totalServices}</span></> : <span className="text-text-tertiary">—</span>}
        </TableCell>
      )}
      {cols.commission && (
        <TableCell className="tabular-nums" data-commission>
          {!visitor && t.rates && t.rates.servicePct != null ? (
            <><div className="font-medium">{t.rates.servicePct}%</div><div className="text-caption-1-regular text-text-tertiary">{t.rates.productPct ? `${t.rates.productPct}% products` : '—'}</div></>
          ) : <span className="text-text-tertiary">—</span>}
        </TableCell>
      )}
      {cols.phone && <TableCell className="tabular-nums truncate">{t.phone || <span className="text-text-tertiary">—</span>}</TableCell>}
      <TableCell>
        <span {...stop} className="inline-flex">
          {visitor ? <span className="text-caption-1-regular text-text-tertiary">—</span> : canManage ? <RowSwitch checked={t.isActive} busy={busy} onChange={() => onToggle(t)} label={`${t.isActive ? 'Deactivate' : 'Activate'} ${t.name}`} />
            : <span className={`text-caption-1-regular ${t.isActive ? 'text-primary' : 'text-text-tertiary'}`}>{t.isActive ? 'Active' : 'Inactive'}</span>}
        </span>
      </TableCell>
      <TableCell className="text-end">
        <span {...stop} className="inline-flex">
          <Menu title={`Actions for ${t.name}`} trigger={(open, toggle) => (
            <Button variant="secondary" size="sm" iconOnly iconName="MoreVertical" onClick={toggle} aria-haspopup="menu" aria-expanded={open} aria-label={`Actions for ${t.name}`} data-row-menu />)}>
            {(close) => <div role="menu" className="min-w-[220px] p-1">{menuItems(t).map((it, i) => (it.divider
              ? <div key={`d${i}`} role="separator" className="border-t border-separator-border my-1" />
              : (
                <Tooltip key={it.key} label={it.disabled ? it.reason : undefined} className="contents">
                  <MenuItem icon={it.icon} danger={it.danger} disabled={it.disabled} onClick={() => { close(); it.run(); }} data-menu-item={it.key}>{it.label}</MenuItem>
                </Tooltip>)))}</div>}
          </Menu>
        </span>
      </TableCell>
    </TableRow>
  );
};

// A centred "can't be deleted" dialog: a therapist with any booking history is kept; the counts are shown BEFORE anything is attempted.
const CannotDeleteDialog = ({ t, counts, staffLabel, onCancel, onSeeBookings, onDeactivate, busy }) => (
  <ModalShell closeOnEscape={false} onClose={onCancel} aria-labelledby="cannot-delete-title" className="max-w-[420px] p-6">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-full bg-[#FEF3C7] grid place-items-center shrink-0"><Icon name="AlertTriangle" size={20} className="text-[#B45309]" /></div>
        <div className="min-w-0">
          <h2 id="cannot-delete-title" className="text-[16px] font-semibold text-text-primary">{t.name} can't be deleted</h2>
          <p className="text-body-2-regular text-[#515152] mt-2 leading-relaxed">
            {t.name.split(' ')[0]} has booking history, and deleting would break those records. {t.isActive ? <>Deactivate instead: {t.name.split(' ')[0]} can't be picked for new bookings, and all history{t.rates ? ' and pay' : ''} stay.</> : <>They are already inactive, so they can't be picked for new bookings.</>}
            {counts.upcoming > 0 && <> Move the {counts.upcoming} upcoming booking{counts.upcoming === 1 ? '' : 's'} to someone else first, or keep {counts.upcoming === 1 ? 'it' : 'them'}.</>}
          </p>
        </div>
      </div>
      <dl className="mt-4 border border-border rounded-lg text-body-2-regular">
        <div className="flex justify-between px-3.5 h-[38px] items-center border-b border-[#F1F1EF]"><dt>Upcoming bookings</dt><dd className="tabular-nums font-medium">{counts.upcoming}{counts.upcoming > 0 && <span className="text-text-tertiary font-normal"> · stay on the calendar</span>}</dd></div>
        <div className="flex justify-between px-3.5 h-[38px] items-center border-b border-[#F1F1EF]"><dt>Past bookings</dt><dd className="tabular-nums font-medium">{counts.past}</dd></div>
        <div className="px-3.5 py-2.5 text-caption-1-regular text-text-tertiary">Their commission history stays in Payroll either way.</div>
      </dl>
      <div className="flex items-center justify-end gap-2 mt-5 flex-wrap">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
        {counts.upcoming > 0 && <Button variant="secondary" onClick={onSeeBookings} disabled={busy}>See {counts.upcoming} booking{counts.upcoming === 1 ? '' : 's'}</Button>}
        {t.isActive && <Button onClick={onDeactivate} disabled={busy}>Deactivate</Button>}
      </div>
      <p className="sr-only">{staffLabel}</p>
  </ModalShell>
);

// Therapists list (V28): Today strip → Needs you now → sticky toolbar + headings → one row per person. `tab` is 'active' or 'inactive'.
const TherapistManagementPanel = ({
  tab, ov, error, onRetry, canManage, canSeeRates, isOverall, branchName, branchNameById, today, nowTime, stickyTop, registerExport, onChanged, notify,
  openId, onOpen, onCloseOpen, customPositions = [],
}) => {
  const navigate = useNavigate();
  const { orgSlug } = useParams();
  const { staffLabel, staffLabelPlural } = useIndustry();
  const { profile } = useAuth();
  const { branchId: scopeBranchId } = useBranch();
  const isAdmin = profile?.role === 'admin';
  const [sp, setSp] = useSearchParams();
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  const isLg = useMinWidth(1024);
  const isXl = useMinWidth(1280);
  const [tableW, setTableW] = useState(0);
  const [wrapEl, wrapRef] = useState(null);
  useEffect(() => {
    if (!wrapEl || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setTableW(Math.round(wrapEl.getBoundingClientRect().width)));
    ro.observe(wrapEl);
    setTableW(Math.round(wrapEl.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, [wrapEl]);
  const active = tab === 'active';

  const seg = active && STRIP_SEGMENTS.some((s) => s.id === sp.get('seg')) ? sp.get('seg') : null;
  const query = sp.get('q') || '';
  const sortParam = sp.get('sort');
  const sort = sortParam && SORTS[sortParam] && ((sortParam !== 'branch' && sortParam !== 'nowat') || isOverall) ? sortParam : (isOverall ? 'branch' : 'calendar'); // Overall defaults to branch, then name
  const sorts = useMemo(() => (isOverall ? SORTS : Object.fromEntries(Object.entries(SORTS).filter(([id]) => id !== 'branch' && id !== 'nowat'))), [isOverall]);
  const filters = { position: sp.get('position') || '', type: sp.get('type') || '', gender: sp.get('gender') || '', branch: isOverall ? sp.get('branch') || '' : '' };
  const spRef = useRef(sp);
  spRef.current = sp;
  const patch = useCallback((obj, { push = false } = {}) => {
    const next = new URLSearchParams(spRef.current);
    Object.entries(obj).forEach(([k, v]) => { if (v == null || v === '') next.delete(k); else next.set(k, String(v)); });
    spRef.current = next;
    setSp(next, { replace: !push });
  }, [setSp]);
  const [searchText, setSearchText] = useState(query);
  const searchRef = useRef(null);
  useEffect(() => {
    const id = setTimeout(() => { if (searchText !== query) patch({ q: searchText }); }, 200);
    return () => clearTimeout(id);
  }, [searchText]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSearchText(query); }, [query]);
  useSlashFocus(searchRef);

  const loading = !ov && !error;
  const all = useMemo(() => (ov ? ov.therapists : []), [ov]);
  const tabList = useMemo(() => all.filter((t) => t.isActive === active), [all, active]);
  // Staff away on a transfer stay listed but are not part of today's availability counts.
  const presentList = useMemo(() => tabList.filter((t) => !t.transfer?.away), [tabList]);
  const stats = useMemo(() => (active && ov ? stripStats(presentList, { nowTime }) : {}), [active, ov, presentList, nowTime]);
  const segments = useMemo(() => STRIP_SEGMENTS.filter((s) => (s.id !== 'noroster' && s.id !== 'support') || (stats[s.id]?.count || 0) > 0).filter((s) => s.id !== 'noroster' || ov?.rosterReadable !== false), [stats, ov]);
  const needs = useMemo(() => (active && ov && !isOverall ? needsYouNow(presentList, { nowTime }) : null), [active, ov, isOverall, presentList, nowTime]);

  const positionOptions = useMemo(() => [...new Set(tabList.flatMap((t) => positionParts(t.position)).concat(customPositions))].sort().map((p) => ({ id: p, label: p })), [tabList, customPositions]);
  const genderOptions = useMemo(() => [...new Set(tabList.map((t) => t.gender).filter(Boolean))].sort().map((g) => ({ id: g, label: g })), [tabList]);
  const branchOptions = useMemo(() => Object.entries(branchNameById || {}).map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)), [branchNameById]);
  const typeOptions = [{ id: 'service', label: 'Service staff' }, { id: 'support', label: 'Support staff' }];

  const filtered = useMemo(() => sortTherapists(tabList.filter((t) => {
    if (seg && !inSegment(t, seg)) return false;
    if (filters.position && !positionParts(t.position).includes(filters.position)) return false;
    if (filters.type && (filters.type === 'service') !== t.isServiceStaff) return false;
    if (filters.gender && t.gender !== filters.gender) return false;
    if (filters.branch && t.branchId !== filters.branch) return false;
    return matchesSearch(t, query);
  }), sort, branchNameById), [tabList, seg, filters.position, filters.type, filters.gender, filters.branch, query, sort, branchNameById]);
  // Visiting today (ZNLY-113): listed apart under the home rows, not counted, read-only. Search narrows them; the other filters are home-list filters.
  const visitors = useMemo(() => (active && !isOverall && !seg && !filters.position && !filters.type && !filters.gender ? (ov?.visitors || []).filter((t) => matchesSearch(t, query)) : []),
    [active, isOverall, seg, filters.position, filters.type, filters.gender, ov, query]);
  const anyFilter = !!(seg || query || filters.position || filters.type || filters.gender || filters.branch);
  const sortable = active && canManage && !isOverall && sort === 'calendar' && !anyFilter;
  const clearAll = () => { setSearchText(''); patch({ q: '', position: '', type: '', gender: '', branch: '', seg: '' }, { push: true }); };

  // ── actions ──────────────────────────────────────────────────────────────────────────────────────────────────
  const [confirmToggle, setConfirmToggle] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [cannotDelete, setCannotDelete] = useState(null); // { t, counts }
  const [busy, setBusy] = useState(false);
  const [transferFor, setTransferFor] = useState(null);
  const [returnFor, setReturnFor] = useState(null); // admin: end a visitor's stay early (the same panel the profile uses)
  const [rowError, setRowError] = useState(null);

  const doToggle = async (t, isActive) => {
    setBusy(true);
    setRowError(null);
    const res = await toggleTherapistActive({ therapistId: t.id, isActive });
    setBusy(false);
    setConfirmToggle(null);
    setCannotDelete(null);
    if (res.error) { setRowError(friendlyError(res.error, 'Could not update this person.')); return; }
    notify(`${t.name} is ${isActive ? 'active again' : 'inactive now'}`);
    onChanged();
  };
  const onToggle = (t) => { if (t.isActive) setConfirmToggle(t); else doToggle(t, true); };

  const askDelete = async (t) => {
    setRowError(null);
    const { data, error: err } = await fetchTherapistBookingCounts({ therapistId: t.id, today });
    if (err) { setRowError(friendlyError(err, 'Could not check this person\'s bookings.')); return; }
    if (data.total > 0) setCannotDelete({ t, counts: data }); else setConfirmDelete(t);
  };
  const doDelete = async () => {
    const t = confirmDelete;
    setBusy(true);
    const res = await deleteTherapist({ therapistId: t.id });
    setBusy(false);
    setConfirmDelete(null);
    if (res.error) {
      // The server guard is the real rule: bookings may have appeared since the pre-check.
      if (res.error.code === 'HAS_BOOKINGS') { const c = await fetchTherapistBookingCounts({ therapistId: t.id, today }); if (c.data) { setCannotDelete({ t, counts: c.data }); return; } }
      setRowError(friendlyError(res.error, 'Delete failed.'));
      return;
    }
    notify(`${t.name} deleted`);
    if (openId === t.id) onCloseOpen();
    onChanged();
  };

  const goCalendar = (t) => navigate({ search: `?view=calendar${t?.id ? `&therapist=${t.id}` : ''}` });
  const menuItems = (t) => {
    if (t.visiting) {
      // A visitor belongs to their home branch: never transfer / deactivate / delete here. Only the stay itself can be ended (admin).
      return [
        { key: 'profile', label: 'View profile', icon: 'User', run: () => navigate(`/${orgSlug}/staff/${t.id}`) },
        { key: 'calendar', label: 'See on calendar', icon: 'Calendar', run: () => goCalendar(t) },
        ...(canManage ? [{ key: 'attendance', label: 'Mark attendance', icon: 'Clock', run: () => navigate({ search: `?view=attendance&therapist=${t.id}` }) }] : []),
        ...(isAdmin && t.transfer ? [{ key: 'return', label: 'Return now', icon: 'ArrowRightLeft', run: () => { onCloseOpen(); setReturnFor(t); } }] : []),
      ];
    }
    const manage = canManage && !isOverall;
    return [
      { key: 'profile', label: 'Open full profile', icon: 'User', run: () => navigate(`/${orgSlug}/staff/${t.id}`) },
      { key: 'calendar', label: 'See on calendar', icon: 'Calendar', run: () => goCalendar(t), disabled: isOverall, reason: `Pick a ${wordBranch()} first.` },
      { key: 'attendance', label: 'Mark attendance', icon: 'Clock', run: () => navigate({ search: `?view=attendance&therapist=${t.id}` }), disabled: !manage || !t.isActive, reason: isOverall ? `Pick a ${wordBranch()} first.` : 'Only for active staff.' },
      ...(manage ? [
        { key: 'transfer', label: `Transfer to ${wordBranch()}…`, icon: 'ArrowRightLeft', run: () => { onCloseOpen(); setTransferFor(t); } },
        { divider: true },
        { key: 'toggle', label: t.isActive ? 'Deactivate' : 'Activate', icon: t.isActive ? 'X' : 'Check', run: () => onToggle(t) },
        { key: 'delete', label: 'Delete…', icon: 'Trash2', danger: true, run: () => askDelete(t) },
      ] : []),
    ];
  };

  // react-aria drag and drop: `keys` = the dragged row ids, `target` = a row id + before / after. Visitors and anything else not in the
  // list are ignored. The reordered active people go back into the slots the active people held; inactive people keep their places.
  const handleReorder = async ({ keys, target }) => {
    const ids = filtered.map((t) => t.id);
    const moved = ids.filter((id) => keys.has(id));
    if (!moved.length || !ids.includes(target.key)) return;
    const rest = ids.filter((id) => !keys.has(id));
    const at = rest.indexOf(target.key) + (target.dropPosition === 'after' ? 1 : 0);
    const reordered = [...rest.slice(0, at), ...moved, ...rest.slice(at)];
    if (reordered.every((id, i) => id === ids[i])) return;
    const everyone = all.slice().sort((x, y) => x.index - y.index);
    let k = 0;
    const orderedIds = everyone.map((t) => (t.isActive ? reordered[k++] : t.id));
    const res = await updateTherapistOrder({ branchId: isOverall ? null : ov.therapists[0]?.branchId, orderedIds });
    if (res.error) setRowError(friendlyError(res.error, 'Could not save the new order.'));
    else notify('Calendar order saved');
    onChanged();
  };
  const { dragAndDropHooks } = useDragAndDrop({
    getItems: (keys) => [...keys].map((k) => ({ 'text/plain': String(k) })),
    onReorder: handleReorder,
  });

  // ── export ───────────────────────────────────────────────────────────────────────────────────────────────────
  const exportCsv = useCallback(() => {
    const head = ['Name', 'Position', 'Gender', 'Type', ...(isOverall ? [`${wordBranchCap()}`, 'Now at'] : []), 'Today', 'Bookings today', 'Services', ...(canSeeRates ? ['Service commission %', 'Product commission %'] : []), 'Phone', 'Active'];
    const rows = filtered.map((t) => [t.name, t.position, t.gender, t.isServiceStaff ? 'Service' : 'Support', ...(isOverall ? [branchNameById?.[t.branchId] || '', branchNameById?.[t.nowAtBranchId] || ''] : []),
      t.isActive ? todayLabels(t).title : 'Inactive', t.bookings.count, t.isServiceStaff ? `${t.serviceCount} of ${ov.totalServices}` : '',
      ...(canSeeRates ? [t.rates?.servicePct ?? '', t.rates?.productPct ?? ''] : []), t.phone, t.isActive ? 'Yes' : 'No']);
    csvDownload(`${staffLabelPlural}-${isOverall ? 'all-branches' : branchName || 'branch'}-${active ? 'active' : 'inactive'}.csv`.toLowerCase().replace(/\s+/g, '-'), head, rows);
  }, [filtered, ov, canSeeRates, isOverall, branchName, branchNameById, staffLabelPlural, active]);
  useEffect(() => { registerExport({ run: exportCsv, disabled: !ov || filtered.length === 0 }); }, [exportCsv, ov, filtered.length, registerExport]);
  useEffect(() => () => registerExport(null), [registerExport]);

  // ── layout ───────────────────────────────────────────────────────────────────────────────────────────────────
  const { blockRef, sentinelRef, blockH, stuck, scrollToListTop } = useStickyBlock(stickyTop);
  const listKey = `${tab}|${seg}|${query}|${sort}|${filters.position}|${filters.type}|${filters.gender}|${filters.branch}`;
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) { firstKey.current = false; return; }
    if (stuck) scrollToListTop();
  }, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Table is table-fixed with Name as the only flexible column, so optional columns are added by the width actually available (Name keeps >= NAME_MIN):
  // a viewport breakpoint can't know the sidebar and page padding, which is how Name collapsed to zero on a wide Overall window.
  const OPT = [ // in the order they are given up room, first = kept longest
    ['today', active && isSm, 120], ['bookings', active && isMd, 120], ['nowAt', isOverall && isMd, 120],
    ['services', isLg, 120], ['commission', isLg && canSeeRates, 120], ['phone', isXl, 120],
  ];
  const fit = {};
  let room = (tableW || (typeof window !== 'undefined' ? window.innerWidth : 1280)) - 120 - 28 - 60 - 120 - (isOverall ? 120 : 0);
  OPT.forEach(([id, want, w]) => { fit[id] = !!want && room >= w; if (fit[id]) room -= w; });
  const cols = { branch: isOverall, ...fit, totalServices: ov?.totalServices ?? 0 };
  const colCount = 3 + (cols.branch ? 1 : 0) + (cols.nowAt ? 1 : 0) + (cols.today ? 1 : 0) + (cols.bookings ? 1 : 0) + (cols.services ? 1 : 0) + (cols.commission ? 1 : 0) + (cols.phone ? 1 : 0) + 1;
  // Every column but Name and the two edge ones shares one width, so the gaps between them are equal; Name takes the rest (one and a half shares, so a name is not cut).
  const dataCols = colCount - 3; // everything but grip, Name and actions (Active included)
  const dataColStyle = tableW ? { width: Math.floor((tableW - 28 - 60) / (1.5 + dataCols)) } : undefined;
  const th = `h-[34px] ${stickyThClass(stuck)}`;
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling
  const chipLabel = (opts, v) => opts.find((o) => o.id === v)?.label;

  const searchBox = <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Search name or phone" ariaLabel={`Search ${staffLabelPlural.toLowerCase()}`} className="w-full sm:min-w-[200px] sm:max-w-[300px] sm:flex-1" />;
  const chips = (
    <>
      {isOverall && <FilterChip label={`${wordBranchCap()}`} value={filters.branch} options={branchOptions} onChange={(v) => patch({ branch: v })} selectedLabel={chipLabel(branchOptions, filters.branch)} />}
      <FilterChip label="Position" value={filters.position} options={positionOptions} onChange={(v) => patch({ position: v })} selectedLabel={chipLabel(positionOptions, filters.position)} />
      <FilterChip label="Type" value={filters.type} options={typeOptions} onChange={(v) => patch({ type: v })} selectedLabel={chipLabel(typeOptions, filters.type)} />
      <FilterChip label="Gender" value={filters.gender} options={genderOptions} onChange={(v) => patch({ gender: v })} selectedLabel={chipLabel(genderOptions, filters.gender)} />
      {seg && <ClearableChip label={STRIP_SEGMENTS.find((s) => s.id === seg).label} onClear={() => patch({ seg: '' })} />}
    </>
  );
  const sortMenu = <SortMenu sorts={sorts} value={sort} onChange={(id) => patch({ sort: id === (isOverall ? 'branch' : 'calendar') ? '' : id })} />;
  const toolbar = isSm
    ? <div className="flex items-center gap-2 pt-3.5 pb-2 flex-wrap"><ListTotal count={loading || error ? null : filtered.length} noun={(filtered.length === 1 ? staffLabel : staffLabelPlural).toLowerCase()} />{chips}<div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end">{sortMenu}{searchBox}</div></div>
    : <div className="pt-3 pb-1"><ListTotal count={loading || error ? null : filtered.length} noun={(filtered.length === 1 ? staffLabel : staffLabelPlural).toLowerCase()} /></div>;

  const peekT = openId ? (all.find((t) => t.id === openId) || (ov?.visitors || []).find((t) => t.id === openId)) : null;

  const rowProps = { cols, rosterReadable: ov?.rosterReadable !== false, canManage: canManage && !isOverall, menuItems, stickyOffset: stickyTop + blockH + 40, onOpen };
  let body = null;
  if (loading) {
    body = Array.from({ length: 7 }).map((_, i) => <TableRow key={`sk${i}`} id={`sk${i}`} className="h-[58px]"><TableCell colSpan={colCount}><div className="h-8 rounded-sm bg-[#F1F1EF] animate-pulse" /></TableCell></TableRow>);
  } else if (!error) {
    body = [
      ...filtered.map((t) => renderRow({ ...rowProps, t, selected: t.id === openId, sortable, busy, branchName: branchNameById?.[t.branchId], nowAtName: branchNameById?.[t.nowAtBranchId], onToggle })),
      ...(visitors.length > 0 ? [
        <TableRow key="visiting-head" id="visiting-head" data-visiting-group className="h-9"><TableCell colSpan={colCount} className="pt-3 text-caption-2-medium uppercase tracking-wider text-text-tertiary">Visiting today · {visitors.length}</TableCell></TableRow>,
        ...visitors.map((t) => renderRow({ ...rowProps, t, selected: t.id === openId, sortable: false, handle: sortable, canManage: false, busy: false, branchName: branchNameById?.[t.branchId], onToggle: () => {} })),
      ] : []),
    ];
  }

  return (
    <div>
      {active && (
        <LifecycleStrip segments={segments} stats={stats} selected={seg} loading={loading} ariaLabel="Today"
          onPick={(id, on) => patch({ seg: on ? '' : id }, { push: true })} />
      )}
      {needs && (
        <div className="mt-3">
          <NeedsYouNow items={[{ id: 'attendance', text: isMd ? needs.text : needs.short, action: isMd ? 'Open attendance' : 'Open', dot: '#F59E0B' }]} active="" onPick={() => navigate({ search: '?view=attendance' })} tailText="Everyone else is on time" />
        </div>
      )}
      <div ref={sentinelRef} aria-hidden="true" className="h-px mt-0.5" />
      <div ref={blockRef} className={`sticky z-sticky-filter bg-white ${CARD_TOP}`} style={{ top: stickyTop }}>{toolbar}</div>
      {!isSm && <ScrollRow className="pb-2 px-3" wrapperClassName="py-0 border-x border-border" search={searchBox}>{chips}{sortMenu}</ScrollRow>}

      {rowError && (
        <div className="flex items-center gap-2 p-3 mb-2 bg-error/10 border border-error/20 rounded-spa text-error text-sm" role="alert">
          <Icon name="AlertCircle" size={16} /><span>{rowError}</span>
          <Button variant="ghost" size="xs" iconOnly iconName="X" onClick={() => setRowError(null)} className="ml-auto" aria-label="Dismiss" />
        </div>
      )}

      <div className={CARD_BODY}>
      {error ? <ErrorBlock error={error} onRetry={onRetry} /> : (
        <div ref={wrapRef}>
          <Table aria-label={staffLabelPlural} size="sm" className="table-fixed max-sm:min-w-[720px]" containerClassName="overflow-visible max-sm:overflow-x-auto" dragAndDropHooks={sortable ? dragAndDropHooks : undefined}>
            <TableHeader>
              <TableColumn id="grip" className={th} style={{ ...thTop, width: 28 }}><span className="sr-only">Reorder</span></TableColumn>
              <TableColumn id="name" isRowHeader className={th} style={thTop}>Name</TableColumn>
              {cols.branch && <TableColumn id="branch" className={th} style={{ ...thTop, ...dataColStyle }}>{wordBranchCap()}</TableColumn>}
              {cols.nowAt && <TableColumn id="nowAt" className={th} style={{ ...thTop, ...dataColStyle }}>Now at</TableColumn>}
              {cols.today && <TableColumn id="today" className={th} style={{ ...thTop, ...dataColStyle }}>Today</TableColumn>}
              {cols.bookings && <TableColumn id="bookings" className={th} style={{ ...thTop, ...dataColStyle }}>Bookings today</TableColumn>}
              {cols.services && <TableColumn id="services" className={th} style={{ ...thTop, ...dataColStyle }}>Services</TableColumn>}
              {cols.commission && <TableColumn id="commission" className={th} style={{ ...thTop, ...dataColStyle }}>Commission</TableColumn>}
              {cols.phone && <TableColumn id="phone" className={th} style={{ ...thTop, ...dataColStyle }}>Phone</TableColumn>}
              <TableColumn id="active" className={th} style={{ ...thTop, ...dataColStyle }}>Active</TableColumn>
              <TableColumn id="actions" className={th} style={{ ...thTop, width: 60 }}><span className="sr-only">Actions</span></TableColumn>
            </TableHeader>
            <TableBody>{body}</TableBody>
          </Table>
        </div>
      )}

      {!loading && !error && filtered.length === 0 && (tabList.length === 0
        ? <EmptyBlock icon="Users" title={active ? `No ${staffLabelPlural.toLowerCase()} yet` : `No inactive ${staffLabelPlural.toLowerCase()}`}
          hint={active ? (canManage && !isOverall ? `Add the first ${staffLabel.toLowerCase()} with the button above.` : `${staffLabelPlural} appear here once a manager adds them.`) : 'Anyone you deactivate is kept here with their history.'} />
        : <EmptyBlock icon="Users" title={`No ${staffLabelPlural.toLowerCase()} match`} hint="Try a different search or clear a filter." action={{ label: 'Clear filters', run: clearAll }} />)}
      </div>
      {!loading && !error && filtered.length > 0 ? (
        <div className="border-x border-b border-border rounded-b-2xl px-3">
          <div className="flex min-h-[52px] flex-wrap items-center gap-x-1 gap-y-0.5 border-t border-separator-border py-2 text-caption-1-regular text-text-tertiary tabular-nums">
            <span className="whitespace-nowrap">{anyFilter ? `${filtered.length} of ${tabList.length}` : filtered.length} {(filtered.length === 1 ? staffLabel : staffLabelPlural).toLowerCase()}</span>
            {sortable && <span>· Drag a row's grip to change the order they appear on the Calendar.</span>}
            {active && !sortable && canManage && !isOverall && (anyFilter || sort !== 'calendar') && <span>· Reordering is available in Calendar order with no filters.</span>}
          </div>
        </div>
      ) : <CardBottom />}

      {peekT && !transferFor && !returnFor && (
        <TherapistPeekPanel key={peekT.id} t={peekT} branchNameById={branchNameById} branchName={peekT.visiting ? branchName : (branchNameById?.[peekT.branchId] || branchName)} totalServices={ov.totalServices} canSeeRates={canSeeRates}
          ratesReadable={ov.ratesReadable} rosterReadable={ov.rosterReadable !== false} nowTime={nowTime} today={today} menuItems={menuItems(peekT)} onOpenCalendar={() => goCalendar(peekT)} onClose={onCloseOpen} />
      )}

      {transferFor && (
        <TransferFromCalendarModal variant="panel" therapistId={transferFor.id} therapistName={transferFor.name} currentBranchId={transferFor.branchId} defaultDate={today} defaultTime=""
          onClose={() => setTransferFor(null)} onSuccess={({ message } = {}) => { setTransferFor(null); notify(message || `${transferFor.name} transferred`); onChanged(); }} />
      )}

      {returnFor && (
        <TransferManagementModal variant="panel" therapistId={returnFor.id} therapistName={returnFor.name} currentBranchId={scopeBranchId}
          onClose={() => setReturnFor(null)} onSuccess={(msg) => { setReturnFor(null); notify(msg || `${returnFor.name} returned`); onChanged(); }} />
      )}

      {confirmToggle && (
        <ConfirmDialog title={`Deactivate ${staffLabel.toLowerCase()}?`} message={`"${confirmToggle.name}" will be hidden from new bookings but stay in every past record.`}
          confirmLabel="Deactivate" requireReason={false} isSubmitting={busy} onConfirm={() => doToggle(confirmToggle, false)} onClose={() => !busy && setConfirmToggle(null)} />
      )}
      {confirmDelete && (
        <ConfirmDialog title={`Delete ${staffLabel.toLowerCase()}?`} message={`"${confirmDelete.name}" has no bookings, so they can be deleted. This can't be undone.`}
          confirmLabel="Delete" requireReason={false} isSubmitting={busy} onConfirm={doDelete} onClose={() => !busy && setConfirmDelete(null)} />
      )}
      {cannotDelete && (
        <CannotDeleteDialog t={cannotDelete.t} counts={cannotDelete.counts} staffLabel={staffLabel} busy={busy}
          onCancel={() => setCannotDelete(null)} onDeactivate={() => doToggle(cannotDelete.t, false)}
          onSeeBookings={() => { setCannotDelete(null); navigate({ search: '?view=bookings' }); }} />
      )}
    </div>
  );
};

export default TherapistManagementPanel;
