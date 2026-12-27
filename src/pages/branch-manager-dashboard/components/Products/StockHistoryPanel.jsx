import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Icon from '../../../../components/AppIcon';
import Button from 'components/ui/Button';
import { FilterChip, Menu } from '../../../../components/ui/ListToolbarKit';
import { useIndustry } from '../../../../hooks/useIndustry';
import { fetchStockMovements } from '../../../../services/api';
import {
  REASONS, reasonLabel, monthBounds, monthLabel, monthName, recentMonths, movementTotals, movementLeadParts, whenLabel, nepalDate, nepalTime, nepalTime24, npr,
} from '../../../../services/productsView';
import { friendlyError } from '../../../../utils/friendlyError';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { useMinWidth, useSlashFocus, useStickyBlock, stickyThClass, SearchBox, csvDownload, EmptyBlock, ErrorBlock, CARD_TOP, CARD_BODY, CardBottom, ListTotal, usePaged, ListFooter } from '../Area/listKit';
import { wordBranchCap, wordBranches } from '../../../../utils/industryTerms';
import { useRowSelection, selectColumn, selectCell, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { Skeleton } from 'components/base/skeleton/skeleton';

// Stock history (V25): the one ledger. One row per change: when, product + size, ±change, reason, by, details, left after. Read-only;
// a mistake is fixed with a new "Count corrected" line. One month at a time (branch = the page's branch). Managers/admins/viewers only.
const StockHistoryPanel = ({ catalog, branchId, branchName, isOverall, today, canCost, stickyTop, registerExport, onLead, refreshKey }) => {
  const { sessionLabel, sessionLabelPlural } = useIndustry();
  const [sp, setSp] = useSearchParams();
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  // Phone: every column shows (same as desktop) and the table scrolls sideways (BoardUI).
  const wSm = true;
  const wMd = isMd || !isSm;
  const month = /^\d{4}-\d{2}$/.test(sp.get('m') || '') ? sp.get('m') : today.slice(0, 7);
  const reason = REASONS[sp.get('reason')] ? sp.get('reason') : '';
  const productId = sp.get('product') || '';
  const who = sp.get('who') || '';
  const query = sp.get('q') || '';
  const spRef = useRef(sp);
  spRef.current = sp;
  const patch = useCallback((obj, { push = false } = {}) => {
    const next = new URLSearchParams(spRef.current);
    Object.entries(obj).forEach(([k, v]) => { if (v == null || v === '') next.delete(k); else next.set(k, String(v)); });
    spRef.current = next;
    setSp(next, { replace: !push });
  }, [setSp]);

  const [moves, setMoves] = useState(null);
  const [error, setError] = useState(null);
  const [searchText, setSearchText] = useState(query);
  const searchRef = useRef(null);
  useEffect(() => { const t = setTimeout(() => { if (searchText !== query) patch({ q: searchText }); }, 200); return () => clearTimeout(t); }, [searchText]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSearchText(query); }, [query]);
  useSlashFocus(searchRef);

  const load = useCallback(async () => {
    const [from, to] = monthBounds(month);
    const { data, error: err } = await fetchStockMovements({ branchId: isOverall ? null : branchId, from, to, limit: 2000 });
    if (err) { setError(friendlyError(err, 'Could not load the stock history.')); setMoves([]); return; }
    setError(null);
    setMoves(data || []);
  }, [month, branchId, isOverall]);
  useEffect(() => { setMoves(null); load(); }, [load, refreshKey]);

  const branchLabel = isOverall ? `across all ${wordBranches()}` : `at ${branchName}`;
  const totals = useMemo(() => movementTotals(moves || []), [moves]);
  useEffect(() => {
    if (!moves) { onLead(' '); return; }
    onLead(movementLeadParts(totals, { branchLabel, monthName: monthName(month), sessionsLabel: sessionLabelPlural.toLowerCase(), canCost }));
  }, [moves, totals, branchLabel, month, sessionLabelPlural, canCost, onLead]);

  const options = useMemo(() => ({
    reason: Object.keys(REASONS).map((id) => ({ id, label: reasonLabel(id, { sessionLabel }) })),
    product: [...new Map((moves || []).map((m) => [m.productId, m.productName])).entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
    who: [...new Map((moves || []).filter((m) => m.performedBy).map((m) => [m.performedBy, m.byName || '—'])).entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
  }), [moves, sessionLabel]);
  // A product filter that came from the product panel ("See all") must stay selectable even when it has no rows this month.
  const productOptions = productId && !options.product.some((o) => o.id === productId)
    ? [{ id: productId, label: catalog.products.find((p) => p.id === productId)?.name || 'Product' }, ...options.product] : options.product;

  const filtered = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (moves || []).filter((m) => {
      if (reason && m.reason !== reason) return false;
      if (productId && m.productId !== productId) return false;
      if (who && m.performedBy !== who) return false;
      if (!words.length) return true;
      const hay = `${m.productName} ${m.variantName} ${m.sku} ${m.note} ${m.customerName} ${m.supplierName} ${m.byName}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [moves, reason, productId, who, query]);

  const branchOf = (id) => catalog.branches.find((b) => b.id === id)?.name || '';
  const detailsOf = (m) => {
    if (m.reason === 'sale' || m.reason === 'refund') return [m.customerName || 'Walk-in', m.paymentMode, m.note && m.reason === 'refund' ? `“${m.note}”` : ''].filter(Boolean).join(' · ');
    if (m.reason === 'transfer_out') return `To ${branchOf(m.toBranchId)}${m.note ? ` · “${m.note}”` : ''}`;
    if (m.reason === 'transfer_in') return `From ${branchOf(m.fromBranchId)}${m.note ? ` · “${m.note}”` : ''}`;
    if (m.reason === 'received' || m.reason === 'import_opening') {
      return [m.supplierName, m.note, canCost && m.unitCost != null ? `${npr(m.unitCost)} each` : ''].filter(Boolean).join(' · ');
    }
    return m.note ? `“${m.note}”` : '';
  };
  const reasonText = (m) => {
    if (m.reason === 'transfer_out') return `Moved to ${branchOf(m.toBranchId) || '…'}`;
    if (m.reason === 'transfer_in') return `Moved from ${branchOf(m.fromBranchId) || '…'}`;
    return reasonLabel(m.reason, { sessionLabel });
  };

  const exportCsv = useCallback(() => {
    csvDownload(`stock-history-${month}.csv`, ['Date', 'Time', `${wordBranchCap()}`, 'Product', 'Size', 'Change', 'Reason', 'By', 'Details', 'Left after'],
      filtered.map((m) => [nepalDate(m.createdAt), nepalTime24(m.createdAt), m.branchName, m.productName, m.variantName, m.delta, reasonText(m), m.byName, detailsOf(m), m.qtyAfter]));
  }, [filtered, month]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { registerExport({ run: exportCsv, disabled: !moves || filtered.length === 0 }); }, [exportCsv, moves, filtered.length, registerExport]);
  useEffect(() => () => registerExport(null), [registerExport]);

  const { blockRef, sentinelRef, blockH, stuck } = useStickyBlock(stickyTop);
  const months = recentMonths(today, 12);
  const { page, setPage, pageCount, pageRows } = usePaged(filtered, `${month}|${reason}|${productId}|${who}|${query}`);
  const sel = useRowSelection(useMemo(() => pageRows.map((m) => String(m.id)), [pageRows]));
  const tableRef = useRef(null);
  const loading = !moves && !error;
  const th = stickyThClass(stuck);
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling
  const colCount = 3 + (wSm ? 1 : 0) + (wMd ? 2 : 0) + 1 + 1;
  const anyFilter = !!(reason || productId || who || query);

  const monthMenu = (
    <Menu title="Month" trigger={(open, toggle) => (
      <Button variant="secondary" size="sm" onClick={toggle} aria-haspopup="menu" aria-expanded={open} data-month iconName="Calendar" trailingIcon={<Icon name="ChevronDown" size={13} />} className="whitespace-nowrap">{monthLabel(month)}</Button>)}>
      {(close) => (
        <div className="min-w-[190px] max-h-72 overflow-y-auto">
          {months.map((k) => (
            <Button key={k} variant="ghost" size="sm" onClick={() => { patch({ m: k === today.slice(0, 7) ? '' : k }); close(); }} className="w-full justify-start" {...(k === month ? { iconName: 'Check', iconPosition: 'right' } : {})}>{monthLabel(k)}</Button>
          ))}
        </div>
      )}
    </Menu>
  );
  const label = (list, id) => list.find((o) => o.id === id)?.label;
  const searchBox = <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Search product, note or customer" ariaLabel="Search stock history" className="w-full sm:min-w-[200px] sm:max-w-[300px] sm:flex-1" />;
  const chips = (
    <>
      <FilterChip label="Reason" value={reason} options={options.reason} onChange={(v) => patch({ reason: v })} selectedLabel={label(options.reason, reason)} />
      <FilterChip label="Product" value={productId} options={productOptions} onChange={(v) => patch({ product: v })} selectedLabel={label(productOptions, productId)} />
      <FilterChip label="Who" value={who} options={options.who} onChange={(v) => patch({ who: v })} selectedLabel={label(options.who, who)} />
    </>
  );
  // Phone: search in the card, month + chips in one scrolling row under it (same as Products).
  const toolbar = isSm ? (
    <div className="flex items-center gap-2 pt-3.5 pb-2 flex-wrap">
      <ListTotal count={loading ? null : filtered.length} noun={filtered.length === 1 ? 'change' : 'changes'} />
      {monthMenu}
      <div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end">{chips}{searchBox}</div>
    </div>
  ) : <div className="pt-3 pb-1"><ListTotal count={loading ? null : filtered.length} noun={filtered.length === 1 ? 'change' : 'changes'} /></div>;

  return (
    <div>
      <div ref={sentinelRef} aria-hidden="true" className="h-px mt-0.5" />
      <div ref={blockRef} className={`sticky z-sticky-filter bg-white ${CARD_TOP}`} style={{ top: stickyTop }}>{toolbar}</div>
      {!isSm && <ScrollRow className="pb-2 px-3" wrapperClassName="py-0 border-x border-border" search={searchBox}>{monthMenu}{chips}</ScrollRow>}
      <div className={CARD_BODY}>
      {error ? <ErrorBlock error={error} onRetry={load} /> : (
        <><BulkBar sel={sel} tableRef={tableRef} name="stock-history" />
        <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Stock changes" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[720px]">
          <TableHeader>
              {selectColumn(th)}
              <TableColumn id="c1" isRowHeader className={`${th}`} style={thTop}>When</TableColumn>
              <TableColumn id="c2" className={`${th}`} style={thTop}>Product</TableColumn>
              <TableColumn id="c3" className={`${th} text-end `} style={thTop}>Change</TableColumn>
              {wSm && <TableColumn id="c4" className={`${th}`} style={thTop}>Reason</TableColumn>}
              {wMd && <TableColumn id="c5" className={`${th}`} style={thTop}>By</TableColumn>}
              {wMd && <TableColumn id="c6" className={`${th}`} style={thTop}>Details</TableColumn>}
              <TableColumn id="c7" className={`${th} text-end `} style={thTop}>Left after</TableColumn>
            </TableHeader>
          <TableBody>
            {loading ? Array.from({ length: 6 }).map((_, i) => <TableRow key={i} id={`sk${i}`} isDisabled><TableCell /><TableCell colSpan={colCount - 1}><Skeleton className="h-8 w-full" /></TableCell></TableRow>)
              : pageRows.map((m) => (
                <TableRow key={m.id} id={String(m.id)} data-movement={m.reason}>
                  {selectCell(m.productName)}
                  <TableCell>
                    <div className=" text-text-primary tabular-nums">{whenLabel(m.createdAt, today)}</div>
                    <div className="text-caption-1-regular text-text-tertiary tabular-nums">{nepalTime(m.createdAt)}</div>
                  </TableCell>
                  <TableCell className="min-w-0">
                    <div className=" text-text-primary truncate">{m.productName}</div>
                    <div className="text-caption-1-regular text-text-tertiary truncate">{[m.variantName, isOverall ? m.branchName : ''].filter(Boolean).join(' · ') || '—'}</div>
                  </TableCell>
                  <TableCell className={`text-end tabular-nums ${m.delta > 0 ? 'text-[#15803D]' : 'text-text-primary'}`}>{m.delta > 0 ? '+' : '−'}{Math.abs(m.delta)}</TableCell>
                  {isSm && (
                    <TableCell>
                      <span className={`h-[22px] rounded-md px-2 text-caption-2-medium inline-flex items-center whitespace-nowrap ${REASONS[m.reason]?.pill || ''}`}>{reasonText(m)}</span>
                    </TableCell>
                  )}
                  {wMd && <TableCell className=" text-text-primary truncate">{m.byName || '—'}</TableCell>}
                  {wMd && <TableCell className=" text-text-primary truncate">{detailsOf(m)}</TableCell>}
                  <TableCell className="text-end tabular-nums text-text-primary">{m.qtyAfter}</TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table></>
      )}
      {!loading && !error && filtered.length === 0 && (
        <EmptyBlock icon="ClipboardList" title={moves.length === 0 ? `No stock changes in ${monthLabel(month)}` : 'No changes match'}
          hint={moves.length === 0 ? 'Receiving, selling, moving and counting all show up here.' : 'Try a different search or clear a filter.'}
          action={anyFilter ? { label: 'Clear filters', run: () => { setSearchText(''); patch({ q: '', reason: '', product: '', who: '' }, { push: true }); } } : null} />
      )}
      </div>
      {!loading && !error && filtered.length > 0 ? <ListFooter page={page} pageCount={pageCount} onPage={setPage}>{filtered.length} change{filtered.length === 1 ? '' : 's'}</ListFooter> : <CardBottom />}
      {!loading && !error && filtered.length > 0 && (
        <p className="text-caption-1-regular text-text-tertiary py-4">Every change to stock is listed here, with who made it and why. Nothing can be edited or deleted; a mistake is fixed with a new “Count corrected” line.</p>
      )}
    </div>
  );
};

export default StockHistoryPanel;
