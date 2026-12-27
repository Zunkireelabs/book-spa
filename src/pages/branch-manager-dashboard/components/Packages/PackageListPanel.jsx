import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FilterChip } from '../../../../components/ui/ListToolbarKit';
import { useOrg } from '../../../../contexts/OrgContext';
import {
  SEGMENTS, SORTS, DISPLAY_STATUS, segmentById, displayStatus, stripStats, needsItems, sortPackages, matchesPackageSearch, reminderText, daysUntil, ENDS_SOON_DAYS,
} from '../../../../services/packagesView';
import { buildWhatsAppUrl } from '../../../../utils/checkoutReceipt';
import NeedsYouNow from '../Bookings/NeedsYouNow';
import PackageDetailPanel from './PackageDetailPanel';
import { StatusPill, SessionMeter, relativeUntil, phoneOf, phoneLabel } from './packageBits';
import {
  useMinWidth, useSlashFocus, isTyping, useStickyBlock, stickyThClass, StatusSelect, SearchBox, SortMenu, ClearableChip, Avatar, ListTotal, ListFooter, usePaged,
  CARD_TOP, CARD_BODY, CardBottom, longDate, shortDate, npr, csvDownload, EmptyBlock, ErrorBlock,
} from '../Area/listKit';
import { wordBranchCap } from '../../../../utils/industryTerms';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { Skeleton } from 'components/base/skeleton/skeleton';

const uniqueOptions = (list, idOf, labelOf) => {
  const seen = new Map();
  list.forEach((p) => { const id = idOf(p); if (id && !seen.has(id)) seen.set(id, labelOf(p)); });
  return [...seen].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
};

// Guest packages (V20): lifecycle strip → Needs you now → sticky toolbar + column headings → one row per sold package.
// Row click opens the package in the right-hand panel (it overlays; nothing underneath reflows). All list state lives in the URL.
const PackageListPanel = ({ packages, today, error, onRetry, onChanged, readOnly, isOverall, stickyTop, onSell, registerExport }) => {
  const navigate = useNavigate();
  const { orgName } = useOrg();
  const [sp, setSp] = useSearchParams();
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  const isLg = useMinWidth(1024);
  // Phone: every column shows (same as desktop) and the table scrolls sideways (BoardUI).
  const wSm = true;
  const wMd = isMd || !isSm;
  const wLg = isLg || !isSm;

  // ── URL state ────────────────────────────────────────────────────────────────────────────────────
  const segParam = sp.get('seg');
  const seg = segParam === 'all' ? null : (segmentById(segParam) ? segParam : 'active'); // Active is the default selection
  const query = sp.get('q') || '';
  const sort = SORTS[sp.get('sort')] ? sp.get('sort') : 'ends';
  const openId = sp.get('open') || null;
  const filters = { type: sp.get('pt') || '', service: sp.get('sv') || '', seller: sp.get('by') || '', branch: isOverall ? (sp.get('br') || '') : '' };
  const hasDue = sp.get('due') === '1';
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
    const t = setTimeout(() => { if (searchText !== query) patch({ q: searchText }); }, 200);
    return () => clearTimeout(t);
  }, [searchText]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSearchText(query); }, [query]);
  useSlashFocus(searchRef);

  // ── Derived ──────────────────────────────────────────────────────────────────────────────────────
  const all = useMemo(() => packages || [], [packages]);
  const stats = useMemo(() => stripStats(all, today), [all, today]);
  const options = useMemo(() => ({
    type: uniqueOptions(all, (p) => p.packageTypeId, (p) => p.packageTypeName),
    service: uniqueOptions(all, (p) => p.serviceName !== '—' && p.serviceName, (p) => p.serviceName),
    seller: uniqueOptions(all, (p) => p.issuedById, (p) => p.issuedByName),
    branch: uniqueOptions(all, (p) => p.branchId, (p) => p.branchName),
  }), [all]);
  const filtered = useMemo(() => {
    const segment = seg ? segmentById(seg) : null;
    const list = all.filter((p) => {
      if (segment && !segment.test(p, today)) return false;
      if (hasDue && !(p.dueAmount > 0)) return false;
      if (filters.type && p.packageTypeId !== filters.type) return false;
      if (filters.service && p.serviceName !== filters.service) return false;
      if (filters.seller && p.issuedById !== filters.seller) return false;
      if (filters.branch && p.branchId !== filters.branch) return false;
      return matchesPackageSearch(p, query);
    });
    return sortPackages(list, sort, today);
  }, [all, seg, hasDue, filters.type, filters.service, filters.seller, filters.branch, query, sort, today]);

  // ── Actions ──────────────────────────────────────────────────────────────────────────────────────
  const remindUrl = (p) => (readOnly ? null : buildWhatsAppUrl(phoneOf(p), reminderText(p, today, orgName)));
  const renew = (p) => onSell({ customer: { id: p.customerId || undefined, full_name: p.guestName, phone: phoneOf(p) }, typeId: p.packageTypeId });
  const canBook = !readOnly && !isOverall; // New booking is a single-branch page
  const book = useCallback((p) => navigate('?view=new-booking', {
    state: { prefill: { fullName: p.guestName, phone: phoneOf(p), email: p.customerEmail || '', gender: p.customerGender || '', serviceId: p.serviceId } },
  }), [navigate]);
  const rowAction = (p, status) => {
    if (readOnly) return null;
    if (status === 'endsSoon') {
      const url = remindUrl(p);
      return url ? { label: 'Remind', icon: 'MessageSquare', href: url } : null;
    }
    if (status === 'lastSession') return { label: 'Renew', primary: true, run: () => renew(p) };
    if ((status === 'active' || status === 'notStarted') && canBook && p.serviceId) return { label: 'Book session', primary: true, run: () => book(p) };
    return null;
  };

  // Needs you now: each button narrows the list (or, with exactly one package, acts on it directly).
  const needs = useMemo(() => needsItems(all, today).map((it) => {
    if (it.id === 'ending' && it.pkg) { const href = remindUrl(it.pkg); return href ? { ...it, href } : it; }
    return it;
  }), [all, today, readOnly, orgName]); // eslint-disable-line react-hooks/exhaustive-deps
  const needActive = hasDue ? 'due' : seg === 'ending' ? 'ending' : seg === 'last' ? 'last' : '';
  const onNeed = (id) => {
    if (!id) { patch({ seg: '', due: '' }, { push: true }); return; }
    const it = needs.find((n) => n.id === id);
    if (id === 'last' && it?.pkg && !readOnly) { renew(it.pkg); return; }
    if (id === 'due') patch({ due: '1', seg: 'all' }, { push: true });
    else patch({ seg: id, due: '' }, { push: true });
  };

  const exportCsv = useCallback(() => {
    csvDownload(`packages-${seg || 'all'}-${today}.csv`,
      ['Guest', 'Phone', 'Package', 'Service', `${wordBranchCap()}`, 'Sessions', 'Left', 'Status', 'Valid until', 'Sold', 'Sold by', 'Price', 'Paid', 'Method', 'Due'],
      filtered.map((p) => [p.guestName, phoneOf(p), p.packageTypeName, p.serviceName, p.branchName, p.sessionsTotal, p.sessionsRemaining,
        displayStatusLabel(p, today), p.expiryDate, p.issuedDate, p.issuedByName, p.finalAmount ?? p.paidAmount, p.paidAmount, p.paymentMethod || '', p.dueAmount || 0]));
  }, [filtered, seg, today]);
  useEffect(() => { registerExport({ run: exportCsv, disabled: !packages || filtered.length === 0 }); }, [exportCsv, packages, filtered.length, registerExport]);
  useEffect(() => () => registerExport(null), [registerExport]);

  // ── Sticky toolbar + headings ────────────────────────────────────────────────────────────────────
  const { blockRef, sentinelRef, blockH, stuck, scrollToListTop } = useStickyBlock(stickyTop);
  // Changing the segment / a filter / the sort while scrolled down → back to the top of the list.
  const listKey = `${seg}|${hasDue}|${query}|${sort}|${filters.type}|${filters.service}|${filters.seller}|${filters.branch}`;
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) { firstKey.current = false; return; }
    if (stuck) scrollToListTop();
  }, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ↑/↓ moves the open panel between rows (Esc is the panel's).
  useEffect(() => {
    if (!openId) return undefined;
    const onKey = (e) => {
      if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || isTyping(e.target)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], .z-modal-overlay')) return;
      const i = filtered.findIndex((p) => p.id === openId);
      const nxt = i < 0 ? null : filtered[i + (e.key === 'ArrowDown' ? 1 : -1)];
      if (!nxt) return;
      e.preventDefault();
      patch({ open: nxt.id });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openId, filtered, patch]);
  useEffect(() => {
    if (openId) document.querySelector(`tr[data-package-id="${openId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [openId]);

  // ── Render ───────────────────────────────────────────────────────────────────────────────────────
  const paged = usePaged(filtered, `${seg}|${query}|${sort}|${JSON.stringify(filters)}|${hasDue}`);
  const sel = useRowSelection(useMemo(() => paged.pageRows.map((p) => String(p.id)), [paged.pageRows]));
  const tableRef = useRef(null);
  const loading = !packages && !error;
  const chipValue = (k) => options[k].find((o) => o.id === filters[k])?.label;
  const statusSelect = <StatusSelect segments={SEGMENTS} stats={stats} selected={seg} loading={loading} label="Package status" onPick={(id, on) => patch({ seg: on ? 'all' : (id === 'active' ? '' : id) }, { push: true })} />;
  const chips = (
    <>
      {statusSelect}
      <FilterChip label="Package type" value={filters.type} options={options.type} onChange={(v) => patch({ pt: v })} selectedLabel={chipValue('type')} />
      <FilterChip label="Service" value={filters.service} options={options.service} onChange={(v) => patch({ sv: v })} selectedLabel={chipValue('service')} />
      <FilterChip label="Sold by" value={filters.seller} options={options.seller} onChange={(v) => patch({ by: v })} selectedLabel={chipValue('seller')} />
      {isOverall && <FilterChip label={`${wordBranchCap()}`} value={filters.branch} options={options.branch} onChange={(v) => patch({ br: v })} selectedLabel={chipValue('branch')} />}
      {hasDue && <ClearableChip label="Has due" onClear={() => patch({ due: '' })} />}
    </>
  );
  const sortMenu = <SortMenu sorts={SORTS} value={sort} onChange={(id) => patch({ sort: id === 'ends' ? '' : id })} />;
  const searchBox = <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Search guest, phone or package" ariaLabel="Search packages" className="w-full sm:min-w-[200px] sm:max-w-[300px] sm:flex-1" />;
  // Below sm only the search sticks; the chips and sort scroll with the page so the pinned block stays small.
  const toolbar = isSm
    ? (
      <div className="flex flex-wrap items-center gap-2.5 pt-3.5 pb-2">
        <ListTotal count={loading || error ? null : filtered.length} noun={filtered.length === 1 ? 'package' : 'packages'} />
        <div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end">{chips}{sortMenu}{searchBox}</div>
      </div>
    )
    : <div className="pt-3 pb-1"><ListTotal count={loading || error ? null : filtered.length} noun={filtered.length === 1 ? 'package' : 'packages'} /></div>;

  const showPackage = wLg; // below desktop the package name sits under the guest's name instead
  const showValid = wMd;
  const showPaid = wLg;
  const showBranch = wLg && isOverall;
  const colCount = 3 + (showPackage ? 1 : 0) + (showValid ? 1 : 0) + (showBranch ? 1 : 0) + (showPaid ? 1 : 0) + (wSm ? 1 : 0) + 1;
  const th = stickyThClass(stuck);
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling

  const anyFilter = !!(query || filters.type || filters.service || filters.seller || filters.branch || hasDue);
  const clearAll = () => { setSearchText(''); patch({ q: '', pt: '', sv: '', by: '', br: '', due: '', seg: 'all' }, { push: true }); };

  let body = null;
  if (loading) {
    body = Array.from({ length: 7 }).map((_, i) => (
      <TableRow key={i} id={`sk${i}`} isDisabled><TableCell /><TableCell colSpan={colCount - 2}><Skeleton className="h-8 w-full" /></TableCell><TableCell /></TableRow>
    ));
  } else if (!error) {
    body = paged.pageRows.map((p) => {
      const status = displayStatus(p, today);
      const dim = status === 'usedUp' || status === 'expired';
      const selected = p.id === openId;
      const action = rowAction(p, status);
      const d = daysUntil(p.expiryDate, today);
      const warn = !dim && d != null && d >= 0 && d <= ENDS_SOON_DAYS;
      const fade = dim ? 'opacity-[.55]' : '';
      const sessionsLabel = status === 'usedUp' ? `All ${p.sessionsTotal} used`
        : status === 'expired' ? `${p.sessionsRemaining} unused`
          : <>{p.sessionsRemaining} left <span className="text-text-tertiary font-normal">of {p.sessionsTotal}</span></>;
      const validMain = status === 'usedUp' ? `Used up ${shortDate(p.lastRedeemedDate || p.expiryDate, today)}` : status === 'expired' ? `Ended ${shortDate(p.expiryDate, today)}` : longDate(p.expiryDate);
      const validSub = status === 'usedUp' ? `valid to ${longDate(p.expiryDate)}` : status === 'expired' ? `${p.sessionsRemaining} session${p.sessionsRemaining === 1 ? '' : 's'} unused` : relativeUntil(p.expiryDate, today);
      return (
        <TableRow key={p.id} id={p.id} data-package-id={p.id} data-status={status}
          onAction={() => patch({ open: p.id })}
          style={{ scrollMarginTop: stickyTop + blockH + 40 }}
          className={`group cursor-pointer ${selected ? 'bg-primary/10' : 'hover:bg-background-secondary-hover'}`}>
          {selectCell(p.guestName)}
          <TableCell className={selected ? 'shadow-[inset_3px_0_0_0_var(--color-primary)]' : ''}>
            <div className={`flex items-center gap-3 pl-2 ${fade}`}>
              <Avatar name={p.guestName} />
              <div className="min-w-0">
                <div className=" tracking-[-0.1px] text-text-primary truncate">{p.guestName}</div>
                <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate tabular-nums">{showPackage ? (phoneLabel(p) || '—') : p.packageTypeName}</div>
              </div>
            </div>
          </TableCell>
          {showPackage && (
            <TableCell>
              <div className={fade}>
                <div className=" text-text-primary truncate">{p.packageTypeName}</div>
                <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">{p.serviceName}{p.serviceDurationMinutes ? ` · ${p.serviceDurationMinutes} min` : ''}</div>
              </div>
            </TableCell>
          )}
          <TableCell>
            <div className={`flex flex-col gap-1.5 ${fade}`}>
              <div className=" text-text-primary tabular-nums whitespace-nowrap" data-sessions>{sessionsLabel}</div>
              <SessionMeter total={p.sessionsTotal} remaining={p.sessionsRemaining} status={status} width={isSm ? 150 : 96} />
            </div>
          </TableCell>
          {showValid && (
            <TableCell>
              <div className={fade}>
                <div className=" text-text-primary tabular-nums whitespace-nowrap">{validMain}</div>
                {validSub && <div className={`text-caption-1-regular mt-0.5 whitespace-nowrap ${warn ? 'text-[#B45309] font-medium' : 'text-text-tertiary'}`} data-valid-hint>{validSub}</div>}
              </div>
            </TableCell>
          )}
          {showBranch && <TableCell className="text-text-secondary  truncate"><span className={fade}>{p.branchName}</span></TableCell>}
          {showPaid && (
            <TableCell className="text-end">
              <div className={fade}>
                <div className=" text-text-primary tabular-nums whitespace-nowrap">{npr(p.paidAmount)}</div>
                {(p.dueAmount > 0 || p.paymentMethod) && (
                  <div className="text-caption-1-regular mt-0.5 whitespace-nowrap" data-paid-sub>
                    {p.dueAmount > 0
                      ? <span className="inline-flex items-center gap-1.5 font-medium text-text-primary tabular-nums" data-due><i className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />{npr(p.dueAmount)} due</span>
                      : <span className="text-text-tertiary">{p.paymentMethod}</span>}
                  </div>
                )}
              </div>
            </TableCell>
          )}
          {wSm && <TableCell><span className={fade}><StatusPill status={status} /></span></TableCell>}
          {actionCell(<RowMenu label={p.guestName} items={[
            { label: 'Open', icon: 'ExternalLink', onClick: () => patch({ open: p.id }) },
            action && { label: action.label, icon: action.icon || (action.label === 'Renew' ? 'RefreshCw' : 'CalendarPlus'),
              onClick: action.href ? () => window.open(action.href, '_blank', 'noopener,noreferrer') : action.run },
          ]} />)}
        </TableRow>
      );
    });
  }

  return (
    <div>
      {!loading && !error && needs.length > 0 && (
        <div className="mt-3"><NeedsYouNow items={needs} active={needActive} onPick={onNeed} quietTail /></div>
      )}
      <div ref={sentinelRef} aria-hidden="true" className="h-px mt-0.5" />
      <div ref={blockRef} className={`sticky z-sticky-filter bg-white ${CARD_TOP}`} style={{ top: stickyTop }}>{toolbar}</div>
      {!isSm && <ScrollRow className="pb-2 px-3" wrapperClassName="py-0 border-x border-border" search={searchBox}>{chips}{sortMenu}</ScrollRow>}

      <div className={CARD_BODY}>
      {error ? (
        <ErrorBlock error={error} onRetry={onRetry} />
      ) : (
        <><BulkBar sel={sel} tableRef={tableRef} name="packages" />
        <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Packages" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[720px]">
          <TableHeader>
              {selectColumn(th)}
              <TableColumn id="c1" isRowHeader className={`${th} `} style={thTop}>Guest</TableColumn>
              {showPackage && <TableColumn id="c2" className={`${th}`} style={thTop}>Package</TableColumn>}
              <TableColumn id="c3" className={`${th} `} style={thTop}>Sessions</TableColumn>
              {showValid && <TableColumn id="c4" className={`${th} `} style={thTop}>Valid until</TableColumn>}
              {showBranch && <TableColumn id="c5" className={`${th}`} style={thTop}>{wordBranchCap()}</TableColumn>}
              {showPaid && <TableColumn id="c6" className={`${th} text-end `} style={thTop}>Paid</TableColumn>}
              {wSm && <TableColumn id="c7" className={`${th}`} style={thTop}>Status</TableColumn>}
              {actionColumn(th)}
            </TableHeader>
          <TableBody>{body}</TableBody>
        </Table></>
      )}

      {!loading && !error && filtered.length === 0 && (all.length === 0
        ? <EmptyBlock title="No packages sold yet" hint="Packages you sell to guests appear here." action={readOnly ? null : { label: 'Sell package', run: () => onSell() }} />
        : <EmptyBlock title="No packages match" hint={anyFilter ? 'Try a different search or clear a filter.' : `Nothing is in “${segmentById(seg)?.label}” right now.`} action={{ label: 'Clear filters', run: clearAll }} />)}
      </div>
      {!loading && !error && filtered.length > 0 ? (
        <ListFooter page={paged.page} pageCount={paged.pageCount} onPage={paged.setPage}>{filtered.length} package{filtered.length === 1 ? '' : 's'}</ListFooter>
      ) : <CardBottom />}

      {openId && (
        <PackageDetailPanel
          packageId={openId}
          today={today}
          readOnly={readOnly}
          canBook={canBook}
          onBook={book}
          onClose={() => patch({ open: '' })}
          onChanged={onChanged}
        />
      )}
    </div>
  );
};

const displayStatusLabel = (p, today) => DISPLAY_STATUS[displayStatus(p, today)].label;

export default PackageListPanel;
