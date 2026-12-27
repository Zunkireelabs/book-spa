import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { useSearchParams } from 'react-router-dom';
import Icon from '../../../../components/AppIcon';
import Button from 'components/ui/Button';
import { FilterChip } from '../../../../components/ui/ListToolbarKit';
import {
  SORTS, STATUS, NEED_FILTERS, segmentById, visibleSegments, statusOf, stripStats, needsItems, sortVouchers, matchesVoucherSearch, remindedHint,
  isCoupon, hasUse, isEnded, isReady, remainingOf, valueOf, longDate, daysUntil, forPhone, EXPIRING_DAYS,
} from '../../../../services/vouchersView';
import { formatPhoneGrouped } from '../../../../utils/phone';
import NeedsYouNow from '../Bookings/NeedsYouNow';
import {
  useMinWidth, useSlashFocus, isTyping, useStickyBlock, stickyThClass, StatusSelect, SearchBox, SortMenu, ClearableChip, StatusPill, ListTotal, ListFooter, usePaged,
  CARD_TOP, CARD_BODY, CardBottom, shortDate, relativeUntil, npr, csvDownload, EmptyBlock, ErrorBlock,
} from '../Area/listKit';
import { KindTag, voucherTag, VoucherMeter } from './voucherBits';
import VoucherReview from './VoucherReview';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { Skeleton } from 'components/base/skeleton/skeleton';

const uniqueOptions = (list, idOf, labelOf) => {
  const seen = new Map();
  list.forEach((v) => { const id = idOf(v); if (id && !seen.has(id)) seen.set(id, labelOf(v)); });
  return [...seen].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
};
const KIND_OPTIONS = [{ id: 'sold', label: 'Sold' }, { id: 'free', label: 'Given free' }];
const MATCH_LABEL = 'Matches a customer';
const phoneText = (p) => (p ? (formatPhoneGrouped(p) || p) : '');

/** The "For" sub-line: "From <buyer>", else the phone, else the company / note. */
const forSub = (v) => {
  if (v.buyerName) return `From ${v.buyerName}`;
  const phone = forPhone(v);
  if (phone) return phoneText(phone);
  return v.guestInfo || '';
};

// Vouchers (V23): lifecycle strip → Needs you now → sticky toolbar + column headings → one row per voucher. Row click opens the
// voucher in the right-hand panel (page-level, `?open=`). All list state lives in the URL; `?review=1` is the one-off check of old
// free vouchers (VoucherReview).
const VoucherListPanel = ({ vouchers, types, matches, today, error, onRetry, onChanged, readOnly, isAdmin, stickyTop, registerExport, onOpen, openId, notify, remind }) => {
  const [sp, setSp] = useSearchParams();
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  const isLg = useMinWidth(1024);
  // Phone: every column shows (same as desktop) and the table scrolls sideways (BoardUI).
  const wSm = true;
  const wMd = isMd || !isSm;
  const wLg = isLg || !isSm;

  // ── URL state ────────────────────────────────────────────────────────────────────────────────────
  const seg = segmentById(sp.get('seg')) ? sp.get('seg') : null; // default: everything, sorted by Needs attention
  const query = sp.get('q') || '';
  const sort = SORTS[sp.get('sort')] ? sp.get('sort') : 'attention';
  const filters = { type: sp.get('type') || '', kind: sp.get('kind') || '', at: sp.get('at') || '' };
  const need = NEED_FILTERS[sp.get('need')] ? sp.get('need') : '';
  const matchOnly = sp.get('match') === '1';
  const review = sp.get('review') === '1' && !readOnly;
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
  const all = useMemo(() => vouchers || [], [vouchers]);
  const stats = useMemo(() => stripStats(all, today), [all, today]);
  const segments = useMemo(() => visibleSegments(all), [all]);
  const options = useMemo(() => ({
    type: uniqueOptions(all, (v) => v.voucherTypeId, (v) => v.voucherTypeName || '—'),
    kind: KIND_OPTIONS,
    at: uniqueOptions(all, (v) => v.branchId, (v) => v.branchName || '—'),
  }), [all]);
  const filtered = useMemo(() => {
    const segment = seg ? segmentById(seg) : null;
    const needF = need ? NEED_FILTERS[need] : null;
    const list = all.filter((v) => {
      if (segment && !segment.test(v, today)) return false;
      if (needF && !needF.test(v, today)) return false;
      if (matchOnly && !matches.has(v.id)) return false;
      if (filters.type && v.voucherTypeId !== filters.type) return false;
      if (filters.kind && (v.issueKind || 'sold') !== filters.kind) return false;
      if (filters.at && v.branchId !== filters.at) return false;
      return matchesVoucherSearch(v, query);
    });
    return sortVouchers(list, sort, today);
  }, [all, seg, need, matchOnly, matches, filters.type, filters.kind, filters.at, query, sort, today]);

  // ── Actions ──────────────────────────────────────────────────────────────────────────────────────
  const remindLink = (v) => {
    const href = remind.url(v, 'for') || (v.buyerName ? remind.url(v, 'buyer') : null);
    if (!href) return null;
    return { href, onClick: () => remind.log(v, remind.url(v, 'for') ? 'for' : 'buyer') };
  };
  const rowAction = (v, status) => {
    if (readOnly) return null;
    if (status === 'soon' && hasUse(v)) { const r = remindLink(v); if (r) return { label: 'Remind', icon: 'MessageSquare', ...r }; }
    if (status === 'check') return { label: 'Check', run: () => patch({ review: '1' }, { push: true }) };
    if (status === 'expired' && hasUse(v)) return isAdmin ? { label: 'Extend', run: () => onOpen(v.id, 'extend') } : null;
    if (isReady(v, today)) return isCoupon(v) ? { label: 'Mark used', run: () => onOpen(v.id, 'coupon') } : { label: 'Redeem', run: () => onOpen(v.id, 'claim') };
    return null;
  };

  // Read-only viewers can't message, extend or link, so those items just narrow the list ("View").
  const needs = useMemo(() => needsItems(all, today, { isAdmin, matches }).map((it) => (readOnly ? { ...it, action: 'View' } : it)), [all, today, isAdmin, matches, readOnly]);
  const needActive = need || (matchOnly ? 'match' : '');
  const onNeed = (id) => {
    if (!id) { patch({ need: '', match: '' }, { push: true }); return; }
    const it = needs.find((n) => n.id === id);
    if (id === 'check') { if (readOnly) patch({ seg: 'check' }, { push: true }); else patch({ review: '1' }, { push: true }); return; }
    if (id === 'match') { if (it?.voucher) onOpen(it.voucher.id); else patch({ match: '1', need: '' }, { push: true }); return; }
    if (it?.voucher && !readOnly) {
      if (id === 'remind') {
        const r = remindLink(it.voucher);
        if (r) { window.open(r.href, '_blank', 'noopener,noreferrer'); r.onClick(); return; }
        onOpen(it.voucher.id);
        return;
      }
      if (id === 'extend') { onOpen(it.voucher.id, 'extend'); return; }
    }
    patch({ need: id, match: '' }, { push: true });
  };

  const exportCsv = useCallback(() => {
    csvDownload(`vouchers-${seg || need || 'all'}-${today}.csv`,
      ['Code', 'Type', 'For', 'Phone / note', 'Bought by', 'Sold or free', 'Reason', 'Worth', 'Paid', 'Value left', 'Coupon', 'Status', 'Valid until', 'Given', 'Sold at', 'By'],
      filtered.map((v) => [v.voucherCode, v.voucherTypeName, v.guestName, v.guestInfo || '', v.buyerName || '', v.issueKind === 'free' ? 'Given free' : 'Sold',
        v.issueKind === 'free' ? (v.freeReason || '') : '', valueOf(v), v.amountPaid, isCoupon(v) ? '' : remainingOf(v), isCoupon(v) ? `${v.percentOff}% off` : '',
        STATUS[statusOf(v, today)].label, v.expiryDate, v.issuedDate, v.branchName, v.issuedByName]));
  }, [filtered, seg, need, today]);
  useEffect(() => { if (!review) registerExport({ run: exportCsv, disabled: !vouchers || filtered.length === 0 }); }, [exportCsv, vouchers, filtered.length, registerExport, review]);
  useEffect(() => () => registerExport(null), [registerExport]);

  // ── Sticky + keyboard ────────────────────────────────────────────────────────────────────────────
  const { blockRef, sentinelRef, blockH, stuck, scrollToListTop } = useStickyBlock(stickyTop);
  const listKey = `${seg}|${need}|${matchOnly}|${query}|${sort}|${filters.type}|${filters.kind}|${filters.at}`;
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) { firstKey.current = false; return; }
    if (stuck) scrollToListTop();
  }, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!openId || review) return undefined;
    const onKey = (e) => {
      if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || isTyping(e.target)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], .z-modal-overlay')) return;
      const i = filtered.findIndex((v) => v.id === openId);
      const nxt = i < 0 ? null : filtered[i + (e.key === 'ArrowDown' ? 1 : -1)];
      if (!nxt) return;
      e.preventDefault();
      onOpen(nxt.id);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openId, filtered, onOpen, review]);
  useEffect(() => {
    if (openId) document.querySelector(`tr[data-voucher-id="${openId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [openId]);

  const paged = usePaged(filtered, `${seg}|${query}|${sort}|${JSON.stringify(filters)}`);
  const sel = useRowSelection(useMemo(() => paged.pageRows.map((v) => String(v.id)), [paged.pageRows]));
  const tableRef = useRef(null);

  if (review) {
    return (
      <VoucherReview vouchers={all} today={today} stickyTop={stickyTop} onDone={() => patch({ review: '' }, { push: true })}
        onChanged={onChanged} notify={notify} onOpen={onOpen} />
    );
  }

  // ── Render ───────────────────────────────────────────────────────────────────────────────────────
  const loading = !vouchers && !error;
  const chipValue = (k) => options[k].find((o) => o.id === filters[k])?.label;
  const statusSelect = <StatusSelect segments={segments} stats={stats} selected={seg} loading={loading} label="Voucher status" onPick={(id, on) => patch({ seg: on ? '' : id, need: '' }, { push: true })} />;
  const chips = (
    <>
      {statusSelect}
      <FilterChip label="Type" value={filters.type} options={options.type} onChange={(v) => patch({ type: v })} selectedLabel={chipValue('type')} />
      <FilterChip label="Sold or free" value={filters.kind} options={options.kind} onChange={(v) => patch({ kind: v })} selectedLabel={chipValue('kind')} />
      <FilterChip label="Sold at" value={filters.at} options={options.at} onChange={(v) => patch({ at: v })} selectedLabel={chipValue('at')} />
      {need && <ClearableChip label={NEED_FILTERS[need].label} onClear={() => patch({ need: '' })} />}
      {matchOnly
        ? <ClearableChip label={MATCH_LABEL} onClear={() => patch({ match: '' })} />
        : matches.size > 0 && (
          <Button variant="secondary" size="xs" onClick={() => patch({ match: '1' }, { push: true })} icon={<Icon name="Plus" />}>
            {MATCH_LABEL}
          </Button>
        )}
    </>
  );
  const sortMenu = <SortMenu sorts={SORTS} value={sort} onChange={(id) => patch({ sort: id === 'attention' ? '' : id })} />;
  const searchBox = <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Search guest, phone or voucher code" ariaLabel="Search vouchers" className="w-full sm:min-w-[200px] sm:max-w-[300px] sm:flex-1" />;
  const toolbar = isSm
    ? (
      <div className="flex flex-wrap items-center gap-2.5 pt-3.5 pb-2">
        <ListTotal count={loading || error ? null : filtered.length} noun={filtered.length === 1 ? 'voucher' : 'vouchers'} />
        <div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end">{chips}{sortMenu}{searchBox}</div>
      </div>
    )
    : <div className="pt-3 pb-1"><ListTotal count={loading || error ? null : filtered.length} noun={filtered.length === 1 ? 'voucher' : 'vouchers'} /></div>;

  const showFor = wLg;
  const showValid = wMd;
  const colCount = 2 + (showFor ? 1 : 0) + (showValid ? 1 : 0) + (wSm ? 1 : 0) + 1 + 1;
  const th = stickyThClass(stuck);
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling
  const anyFilter = !!(query || filters.type || filters.kind || filters.at || need || matchOnly);
  const clearAll = () => { setSearchText(''); patch({ q: '', type: '', kind: '', at: '', need: '', match: '', seg: '' }, { push: true }); };

  let body = null;
  if (loading) {
    body = Array.from({ length: 7 }).map((_, i) => (
      <TableRow key={i} id={`sk${i}`} isDisabled><TableCell /><TableCell colSpan={colCount - 2}><Skeleton className="h-8 w-full" /></TableCell><TableCell /></TableRow>
    ));
  } else if (!error) {
    body = paged.pageRows.map((v) => {
      const status = statusOf(v, today);
      const fade = isEnded(status) ? 'opacity-[.55]' : '';
      const selected = v.id === openId;
      const action = rowAction(v, status);
      const coupon = isCoupon(v);
      const d = daysUntil(v.expiryDate, today);
      const left = remainingOf(v);
      const match = matches.get(v.id);
      const sub = forSub(v);
      const tag = voucherTag(v);
      let valueNode;
      if (coupon) {
        valueNode = status === 'used'
          ? <><span className="text-text-tertiary font-normal">{Number(v.percentOff)}% off</span> <span className="text-text-tertiary font-normal">used</span></>
          : <><span className="text-[#4338CA]">{Number(v.percentOff)}% off</span> <span className="text-text-tertiary font-normal">one visit</span></>;
      } else if (status === 'usedUp') {
        valueNode = <><span className="text-[#B4B4BA]">NPR 0</span> <span className="text-text-tertiary font-normal">fully redeemed</span></>;
      } else {
        const tail = status === 'check' ? 'to check' : status === 'expired' ? 'unused' : Number(v.totalClaimed) > 0 ? `left of ${npr(valueOf(v)).replace('NPR ', '')}` : 'not used yet';
        valueNode = <>{npr(left)} <span className="text-text-tertiary font-normal">{tail}</span></>;
      }
      const validMain = status === 'usedUp' ? '—' : status === 'expired' ? `Expired ${shortDate(v.expiryDate, today)}` : longDate(v.expiryDate);
      const reminded = remindedHint(v, today);
      let validSub = null;
      let validTone = 'text-text-tertiary';
      if (status === 'usedUp') validSub = v.lastClaimDate ? `Redeemed ${shortDate(v.lastClaimDate, today)}` : null;
      else if (status === 'used') validSub = 'Coupon used';
      else if (status === 'expired') { validSub = coupon ? 'not used' : `${npr(left)} not redeemed`; validTone = 'text-[#991B1B] font-medium'; }
      else {
        validSub = [relativeUntil(v.expiryDate, today), reminded].filter(Boolean).join(' · ');
        if (d != null && d <= EXPIRING_DAYS) validTone = 'text-[#B45309] font-medium';
      }
      return (
        <TableRow key={v.id} id={v.id} data-voucher-id={v.id} data-status={status}
          onAction={() => onOpen(v.id)}
          style={{ scrollMarginTop: stickyTop + blockH + 40 }}
          className={`group cursor-pointer ${selected ? 'bg-primary/10' : 'hover:bg-background-secondary-hover'}`}>
          {selectCell(v.voucherCode)}
          <TableCell className={selected ? 'shadow-[inset_3px_0_0_0_var(--color-primary)]' : ''}>
            <div className={`pl-2 min-w-0 ${fade}`}>
              <div className=" tracking-[-0.1px] text-text-primary flex items-center gap-1.5 min-w-0">
                <span className="truncate">{v.voucherTypeName}</span>{tag && <KindTag kind={tag} />}
              </div>
              <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">
                <span className="font-data">{v.voucherCode}</span>{!showFor && <> · {v.guestName}</>}
              </div>
            </div>
          </TableCell>
          {showFor && (
            <TableCell>
              <div className={`min-w-0 ${fade}`}>
                <div className=" text-text-primary truncate">{v.guestName}</div>
                <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate tabular-nums">
                  {sub}{match && <>{sub ? ' · ' : ''}<span className="text-[#4F46E5] font-medium" data-match>matches a customer</span></>}
                </div>
              </div>
            </TableCell>
          )}
          <TableCell>
            <div className={`flex flex-col gap-1.5 ${fade}`}>
              <div className=" text-text-primary tabular-nums whitespace-nowrap truncate" data-value>{valueNode}</div>
              <VoucherMeter v={v} status={status} width={isSm ? 200 : 110} />
            </div>
          </TableCell>
          {showValid && (
            <TableCell>
              <div className={fade}>
                <div className=" text-text-primary tabular-nums whitespace-nowrap">{validMain}</div>
                {validSub && <div className={`text-caption-1-regular mt-0.5 whitespace-nowrap truncate ${validTone}`} data-valid-hint>{validSub}</div>}
              </div>
            </TableCell>
          )}
          {wSm && <TableCell><span className={fade}><StatusPill status={status} config={STATUS} /></span></TableCell>}
          {actionCell(<RowMenu label={v.voucherCode} items={[
            { label: 'Open', icon: 'ExternalLink', onClick: () => onOpen(v.id) },
            action && { label: action.label, icon: action.icon || (action.label === 'Check' ? 'ClipboardCheck' : 'Check'),
              onClick: action.href ? () => { window.open(action.href, '_blank', 'noopener,noreferrer'); action.onClick(); } : action.run },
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
      {error ? <ErrorBlock error={error} onRetry={onRetry} /> : (
        <><BulkBar sel={sel} tableRef={tableRef} name="vouchers" />
        <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Vouchers" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[720px]">
          <TableHeader>
              {selectColumn(th)}
              <TableColumn id="c1" isRowHeader className={`${th}`} style={thTop}>Voucher</TableColumn>
              {showFor && <TableColumn id="c2" className={`${th}`} style={thTop}>For</TableColumn>}
              <TableColumn id="c3" className={`${th} `} style={thTop}>Value left</TableColumn>
              {showValid && <TableColumn id="c4" className={`${th}`} style={thTop}>Valid until</TableColumn>}
              {wSm && <TableColumn id="c5" className={`${th}`} style={thTop}>Status</TableColumn>}
              {actionColumn(th)}
            </TableHeader>
          <TableBody>{body}</TableBody>
        </Table></>
      )}

      {!loading && !error && filtered.length === 0 && (all.length === 0
        ? <EmptyBlock icon="Ticket" title="No vouchers yet" hint={readOnly ? 'Vouchers sold or given away appear here.' : 'Sell or give one with New voucher.'} />
        : <EmptyBlock icon="Ticket" title="No vouchers match" hint={anyFilter ? 'Try a different search or clear a filter.' : `Nothing is in “${segmentById(seg)?.label}” right now.`} action={{ label: 'Clear filters', run: clearAll }} />)}
      </div>
      {!loading && !error && filtered.length > 0 ? (
        <ListFooter page={paged.page} pageCount={paged.pageCount} onPage={paged.setPage}>{filtered.length} voucher{filtered.length === 1 ? '' : 's'}</ListFooter>
      ) : <CardBottom />}
    </div>
  );
};

export default VoucherListPanel;
