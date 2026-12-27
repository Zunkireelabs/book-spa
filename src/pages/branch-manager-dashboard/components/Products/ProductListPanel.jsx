import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { useSearchParams } from 'react-router-dom';
import { FilterChip } from '../../../../components/ui/ListToolbarKit';
import {
  SORTS, STATUS, SEGMENTS, NEED_FILTERS, segmentById, stripStats, needsItems, sortProducts, matchesProductSearch, marginRange, sizesText, sizeCount, npr,
} from '../../../../services/productsView';
import NeedsYouNow from '../Bookings/NeedsYouNow';
import {
  useMinWidth, useSlashFocus, isTyping, useStickyBlock, stickyThClass, StatusSelect, SearchBox, SortMenu, ClearableChip, StatusPill, csvDownload,
  EmptyBlock, ErrorBlock, CARD_TOP, CARD_BODY, CardBottom, ListTotal, usePaged, ListFooter,
} from '../Area/listKit';
import { ProductThumb, Tag, StockMeter } from './productBits';
import { wordBranches } from '../../../../utils/industryTerms';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { Skeleton } from 'components/base/skeleton/skeleton';

const uniqueOptions = (rows, pick) => {
  const seen = new Map();
  rows.forEach((p) => { const v = pick(p); if (v && !seen.has(v.id)) seen.set(v.id, v.label); });
  return [...seen].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
};

// Products (V25): lifecycle strip (In stock / Running low / Out / Not tracked / Off sale) → Needs you now → sticky toolbar + column headings →
// one row per product. Row click opens the product in the right-hand panel (page-level, `?open=`). List state lives in the URL.
// Managers/admins also see Supplier + Margin; staff see neither (and no cost anywhere).
const ProductListPanel = ({
  rows, catalog, error, onRetry, readOnly, canManage, canCost, canSell, isOverall, branchName, stickyTop, registerExport, onOpen, openId, onAction, sendFromIds = null,
}) => {
  const [sp, setSp] = useSearchParams();
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  const isLg = useMinWidth(1024);
  const isXl = useMinWidth(1280);
  // Phone: every column shows (same as desktop) and the table scrolls sideways (BoardUI).
  const wSm = true;
  const wMd = isMd || !isSm;
  const wLg = isLg || !isSm;
  const wXl = isXl || !isSm;
  const here = isOverall ? `in all ${wordBranches()}` : `here`;

  const seg = segmentById(sp.get('seg')) ? sp.get('seg') : null;
  const query = sp.get('q') || '';
  const sort = SORTS[sp.get('sort')] ? sp.get('sort') : 'attention';
  const filters = { category: sp.get('category') || '', supplier: sp.get('supplier') || '', brand: sp.get('brand') || '' };
  const need = NEED_FILTERS[sp.get('need')] ? sp.get('need') : '';
  const spRef = useRef(sp);
  spRef.current = sp;
  const patch = useCallback((obj, { push = false } = {}) => {
    const next = new URLSearchParams(spRef.current);
    Object.entries(obj).forEach(([k, v]) => { if (v == null || v === '') next.delete(k); else next.set(k, String(v)); });
    spRef.current = next;
    setSp(next, { replace: !push });
  }, [setSp]);

  const [searchText, setSearchText] = React.useState(query);
  const searchRef = useRef(null);
  useEffect(() => {
    const t = setTimeout(() => { if (searchText !== query) patch({ q: searchText }); }, 200);
    return () => clearTimeout(t);
  }, [searchText]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSearchText(query); }, [query]);
  useSlashFocus(searchRef);

  const all = useMemo(() => rows || [], [rows]);
  const stats = useMemo(() => stripStats(all), [all]);
  const options = useMemo(() => ({
    category: uniqueOptions(all, (p) => (p.category ? { id: p.category, label: p.category } : null)),
    supplier: uniqueOptions(all, (p) => (p.supplierId ? { id: p.supplierId, label: p.supplierName || '—' } : null)),
    brand: uniqueOptions(all, (p) => (p.brand ? { id: p.brand, label: p.brand } : null)),
  }), [all]);
  const filtered = useMemo(() => {
    const segment = seg ? segmentById(seg) : null;
    const needF = need ? NEED_FILTERS[need] : null;
    const list = all.filter((p) => {
      if (segment && !segment.test(p)) return false;
      if (needF && !needF.test(p)) return false;
      if (filters.category && p.category !== filters.category) return false;
      if (filters.supplier && p.supplierId !== filters.supplier) return false;
      if (filters.brand && p.brand !== filters.brand) return false;
      return matchesProductSearch(p, query);
    });
    return sortProducts(list, sort);
  }, [all, seg, need, filters.category, filters.supplier, filters.brand, query, sort]);

  const { page, setPage, pageCount, pageRows } = usePaged(filtered, `${seg}|${need}|${query}|${sort}|${filters.category}|${filters.supplier}|${filters.brand}`);

  // Needs you now. Managers act (Receive / Move here); everyone else just narrows the list.
  const needs = useMemo(() => (isOverall ? [] : needsItems(all, { canManage, canSendFrom: (id) => !sendFromIds || sendFromIds.has(id) })), [all, canManage, isOverall, sendFromIds]);
  const needsActive = need;
  const onNeed = (id) => {
    if (!id) { patch({ need: '' }, { push: true }); return; }
    const it = needs.find((n) => n.id === id);
    if (id === 'out' && it?.product && canManage) { onAction('move', { product: it.product, from: it.from }); return; }
    if (id === 'low' && canManage) {
      const list = all.filter((p) => p.trackStock && p.isActive && NEED_FILTERS.low.test(p));
      if (list.length === 1) { onAction('receive', { product: list[0] }); return; }
    }
    patch({ need: id }, { push: true });
  };

  const rowAction = (p) => {
    if (readOnly) return null;
    if (canManage && !isOverall && p.trackStock && (p.status === 'low' || p.status === 'out')) return { label: 'Receive', primary: true, run: () => onAction('receive', { product: p }) };
    if (!canManage && canSell && !isOverall && p.isActive && p.sellAtCheckout && (!p.trackStock || p.stockHere > 0)) return { label: 'Sell', icon: 'ShoppingCart', run: () => onAction('sell', { product: p }) };
    return null;
  };

  const exportCsv = useCallback(() => {
    const head = ['Name', 'Brand', 'Size', 'Category', 'Barcode', 'SKU', 'Supplier', ...(canCost ? ['Cost'] : []), 'Retail price', 'Low at', 'Reorder qty', 'Stock'];
    const lines = [];
    filtered.forEach((p) => p.variants.forEach((v) => {
      lines.push([p.name, p.brand, v.name, p.category, v.barcode, v.sku, p.supplierName, ...(canCost ? [v.lastCost ?? v.avgCost ?? ''] : []), v.price, v.low ?? '', v.reorder ?? '', p.trackStock ? v.qty : '']);
    }));
    csvDownload(`products-${isOverall ? 'all-branches' : branchName || 'branch'}.csv`.toLowerCase().replace(/\s+/g, '-'), head, lines);
  }, [filtered, canCost, isOverall, branchName]);
  useEffect(() => { registerExport({ run: exportCsv, disabled: !rows || filtered.length === 0 }); }, [exportCsv, rows, filtered.length, registerExport]);
  useEffect(() => () => registerExport(null), [registerExport]);

  const { blockRef, sentinelRef, blockH, stuck, scrollToListTop } = useStickyBlock(stickyTop);
  const listKey = `${seg}|${need}|${query}|${sort}|${filters.category}|${filters.supplier}|${filters.brand}`;
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) { firstKey.current = false; return; }
    if (stuck) scrollToListTop();
  }, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!openId) return undefined;
    const onKey = (e) => {
      if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || isTyping(e.target)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], .z-modal-overlay')) return;
      const i = pageRows.findIndex((p) => p.id === openId);
      const nxt = i < 0 ? null : pageRows[i + (e.key === 'ArrowDown' ? 1 : -1)];
      if (!nxt) return;
      e.preventDefault();
      onOpen(nxt.id);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openId, pageRows, onOpen]);
  useEffect(() => {
    if (openId) document.querySelector(`tr[data-product-id="${openId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [openId]);

  const sel = useRowSelection(useMemo(() => pageRows.map((p) => String(p.id)), [pageRows]));
  const tableRef = useRef(null);
  const loading = !rows && !error;
  const chipValue = (k) => options[k].find((o) => o.id === filters[k])?.label;
  const statusSelect = <StatusSelect segments={SEGMENTS} stats={stats} selected={seg} loading={loading} label="Stock status" onPick={(id, on) => patch({ seg: on ? '' : id, need: '' }, { push: true })} />;
  const chips = (
    <>
      {statusSelect}
      <FilterChip label="Category" value={filters.category} options={options.category} onChange={(v) => patch({ category: v })} selectedLabel={chipValue('category')} />
      {canCost && <FilterChip label="Supplier" value={filters.supplier} options={options.supplier} onChange={(v) => patch({ supplier: v })} selectedLabel={chipValue('supplier')} />}
      <FilterChip label="Brand" value={filters.brand} options={options.brand} onChange={(v) => patch({ brand: v })} selectedLabel={chipValue('brand')} />
      {need && <ClearableChip label={NEED_FILTERS[need].label} onClear={() => patch({ need: '' })} />}
    </>
  );
  const sortMenu = <SortMenu sorts={SORTS} value={sort} onChange={(id) => patch({ sort: id === 'attention' ? '' : id })} />;
  const searchBox = <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Search product, brand or SKU" ariaLabel="Search products" className="w-full sm:min-w-[200px] sm:max-w-[300px] sm:flex-1" />;
  const toolbar = isSm
    ? <div className="flex items-center gap-2 pt-3.5 pb-2 flex-wrap"><ListTotal count={loading ? null : filtered.length} noun={filtered.length === 1 ? 'product' : 'products'} /><div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end">{chips}{sortMenu}{searchBox}</div></div>
    : <div className="pt-3 pb-1"><ListTotal count={loading ? null : filtered.length} noun={filtered.length === 1 ? 'product' : 'products'} /></div>;

  const showCategory = wLg;
  const showSupplier = wXl && canCost;
  const showPrice = wMd;
  const showMargin = wLg && canCost;
  const showStatus = wSm;
  const colCount = 3 + (showCategory ? 1 : 0) + (showSupplier ? 1 : 0) + (showPrice ? 1 : 0) + (showMargin ? 1 : 0) + (showStatus ? 1 : 0) + 1;
  const th = stickyThClass(stuck);
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling
  const anyFilter = !!(query || filters.category || filters.supplier || filters.brand || need);
  const clearAll = () => { setSearchText(''); patch({ q: '', category: '', supplier: '', brand: '', need: '', seg: '' }, { push: true }); };

  let body = null;
  if (loading) {
    body = Array.from({ length: 7 }).map((_, i) => (
      <TableRow key={i} id={`sk${i}`} isDisabled><TableCell /><TableCell colSpan={colCount - 2}><Skeleton className="h-8 w-full" /></TableCell><TableCell /></TableRow>
    ));
  } else if (!error) {
    body = pageRows.map((p) => {
      const selected = p.id === openId;
      const action = rowAction(p);
      const n = sizeCount(p);
      const sub = [p.brand, sizesText(p)].filter(Boolean).join(' · ') || p.category || '';
      const w = p.weakest;
      const single = p.variants.filter((v) => v.active).length <= 1;
      const v0 = p.variants.find((v) => v.active) || p.variants[0];
      const meterQty = w ? w.qty : single ? (v0?.qty ?? 0) : p.stockHere;
      const meterLow = w ? w.low : single ? (v0?.low ?? null) : p.variants.reduce((s, v) => s + (v.active && v.low ? v.low : 0), 0) || null;
      const elsewhere = isOverall ? '' : p.othersTotal > 0 ? `+${p.othersTotal} at ${p.others.length === 1 ? p.others[0].name : `${p.others.length} branches`}` : 'none elsewhere';
      const stockSub = w && !single ? `${w.name || 'One size'} is low · ${w.qty} of ${w.low}` : elsewhere;
      const margin = canCost && p.sellAtCheckout ? marginRange(p.margins || []) : '—';
      return (
        <TableRow key={p.id} id={p.id} data-product-id={p.id} data-status={p.status}
          onAction={() => onOpen(p.id)}
          style={{ scrollMarginTop: stickyTop + blockH + 40 }}
          className={`group h-[58px] sm:h-11 cursor-pointer ${selected ? 'bg-primary/10' : 'hover:bg-background-secondary-hover'}`}>
          {selectCell(p.name)}
          <TableCell className={selected ? 'shadow-[inset_3px_0_0_0_var(--color-primary)]' : ''}>
            <div className={`pl-2 flex items-center gap-3 min-w-0 ${!p.isActive ? 'opacity-[.55]' : ''}`}>
              <ProductThumb product={p} size={36} />
              <div className="min-w-0">
                <div className=" tracking-[-0.1px] text-text-primary flex items-center gap-1.5 min-w-0">
                  <span className="truncate">{p.name}</span>
                  {p.proUse && <Tag>PRO USE</Tag>}
                  {n > 0 && <Tag>{n} SIZES</Tag>}
                  {!p.isActive && <Tag>OFF</Tag>}
                </div>
                <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">{sub || '—'}{!showCategory && p.category ? ` · ${p.category}` : ''}</div>
              </div>
            </div>
          </TableCell>
          {showCategory && <TableCell className=" text-text-primary truncate">{p.category || '—'}</TableCell>}
          {showSupplier && <TableCell className=" text-text-primary truncate">{p.supplierName || '—'}</TableCell>}
          <TableCell>
            {!p.trackStock ? <span className=" text-text-tertiary">Not counted</span> : (
              <div className="flex flex-col gap-1">
                <div className=" text-text-primary tabular-nums whitespace-nowrap truncate" data-stock>
                  <b className={`font-semibold ${p.status === 'out' ? 'text-[#991B1B]' : p.status === 'low' ? 'text-[#B45309]' : ''}`}>{p.stockHere}</b>{' '}
                  <span className="text-text-tertiary">
                    {single ? `left${meterLow != null ? ` · low at ${meterLow}` : ''}${isOverall ? ' in total' : ''}` : `left in ${p.variants.filter((v) => v.active).length} sizes`}
                  </span>
                </div>
                <StockMeter qty={meterQty} low={meterLow} status={p.status} width={isSm ? 150 : 100} />
                <div className="text-caption-1-regular text-text-tertiary tabular-nums truncate">{stockSub}</div>
              </div>
            )}
          </TableCell>
          {showPrice && (
            <TableCell className="text-end tabular-nums whitespace-nowrap">
              {!p.sellAtCheckout ? <span className="text-text-tertiary">Not sold</span> : <>{p.priceVaries && <span className="text-text-tertiary">from </span>}<span className="text-text-primary">{npr(p.priceFrom)}</span></>}
            </TableCell>
          )}
          {showMargin && <TableCell className="text-end tabular-nums text-text-primary whitespace-nowrap">{margin}</TableCell>}
          {showStatus && (
            <TableCell>
              <div className="flex items-center gap-2 justify-start">
                <StatusPill status={p.status} config={STATUS} />
              </div>
            </TableCell>
          )}
          {actionCell(<RowMenu label={p.name} items={[
            { label: 'Open', quick: true, icon: 'ExternalLink', onClick: () => onOpen(p.id) },
            action && { label: action.label, icon: action.icon || 'Download', onClick: action.run },
          ]} />, 2)}
        </TableRow>
      );
    });
  }

  return (
    <div>
      
      {!loading && !error && !isOverall && needs.length > 0 && (
        <div className="mt-3"><NeedsYouNow items={needs} active={needsActive} onPick={onNeed} tailText="Everything else is stocked" emptyText="Everything is stocked" /></div>
      )}
      {!loading && !error && !isOverall && needs.length === 0 && all.some((p) => p.trackStock) && (
        <div className="mt-3"><NeedsYouNow items={[]} active="" onPick={onNeed} emptyText="Everything is stocked" /></div>
      )}
      <div ref={sentinelRef} aria-hidden="true" className="h-px mt-0.5" />
      <div ref={blockRef} className={`sticky z-sticky-filter bg-white ${CARD_TOP}`} style={{ top: stickyTop }}>{toolbar}</div>
      {!isSm && <ScrollRow className="pb-2 px-3" wrapperClassName="py-0 border-x border-border" search={searchBox}>{chips}{sortMenu}</ScrollRow>}

      <div className={CARD_BODY}>
      {error ? <ErrorBlock error={error} onRetry={onRetry} /> : (
        <><BulkBar sel={sel} tableRef={tableRef} name="products" />
        <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Products" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[720px]">
          <TableHeader>
              {selectColumn(th)}
              <TableColumn id="c1" isRowHeader className={`${th}`} style={thTop}>Product</TableColumn>
              {showCategory && <TableColumn id="c2" className={`${th}`} style={thTop}>Category</TableColumn>}
              {showSupplier && <TableColumn id="c3" className={`${th}`} style={thTop}>Supplier</TableColumn>}
              <TableColumn id="c4" className={`${th} `} style={thTop}>In stock {here}</TableColumn>
              {showPrice && <TableColumn id="c5" className={`${th} text-end `} style={thTop}>Retail price</TableColumn>}
              {showMargin && <TableColumn id="c6" className={`${th} text-end `} style={thTop}>Margin</TableColumn>}
              {showStatus && <TableColumn id="c7" className={`${th}`} style={thTop}>Status</TableColumn>}
              {actionColumn(th, 2)}
            </TableHeader>
          <TableBody>{body}</TableBody>
        </Table></>
      )}

      {!loading && !error && filtered.length === 0 && (all.length === 0
        ? <EmptyBlock icon="Package" title="Nothing here yet" hint={canManage ? 'Add the first one with New product, or bring a list in with Import.' : 'Products appear here once a manager adds them.'} />
        : <EmptyBlock icon="Package" title="No products match" hint={anyFilter ? 'Try a different search or clear a filter.' : `Nothing is in “${segmentById(seg)?.label}” right now.`} action={{ label: 'Clear filters', run: clearAll }} />)}
      </div>
      {!loading && !error && filtered.length > 0 ? (
        <ListFooter page={page} pageCount={pageCount} onPage={setPage}>
          {filtered.length} product{filtered.length === 1 ? '' : 's'}
          {canManage && !isOverall && <span className="ml-1">· Selling and refunds update stock by themselves; everything else is Receive, Remove, Move or Count.</span>}
        </ListFooter>
      ) : <CardBottom />}
    </div>
  );
};

export default ProductListPanel;
