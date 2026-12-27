import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchSupplierLastReceived } from '../../../../services/api';
import { npr } from '../../../../services/productsView';
import { useMinWidth, useSlashFocus, useStickyBlock, stickyThClass, SearchBox, Avatar, shortDate, csvDownload, EmptyBlock, ErrorBlock, PrimaryButton, CARD_TOP, CARD_BODY, CardBottom, ListTotal, usePaged, ListFooter } from '../Area/listKit';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

// Suppliers (V25): who you buy from, how many products they supply, what that stock is worth here at cost, and when you last received
// from them. Row click opens the supplier panel. Managers/admins/viewers only.
const SuppliersPanel = ({ catalog, rows, today, isOverall, canManage, stickyTop, registerExport, onOpen, onNew, refreshKey, error, onRetry }) => {
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  // Phone: every column shows (same as desktop) and the table scrolls sideways (BoardUI).
  const wSm = true;
  const wMd = isMd || !isSm;
  const [query, setQuery] = useState('');
  const [last, setLast] = useState(null);
  const searchRef = useRef(null);
  useSlashFocus(searchRef);
  useEffect(() => {
    let live = true;
    fetchSupplierLastReceived().then(({ data }) => { if (live) setLast(data || {}); });
    return () => { live = false; };
  }, [refreshKey]);

  const list = useMemo(() => {
    const by = new Map();
    rows.forEach((p) => { if (p.supplierId) { const e = by.get(p.supplierId) || { n: 0, value: 0 }; e.n += 1; e.value += p.stockValue || 0; by.set(p.supplierId, e); } });
    const q = query.trim().toLowerCase();
    return catalog.suppliers.map((s) => ({
      id: s.id, name: s.name, contactName: s.contact_name || '', phone: s.phone || '', email: s.email || '', notes: s.notes || '', isActive: s.is_active !== false,
      products: by.get(s.id)?.n || 0, value: by.get(s.id)?.value || 0, lastReceived: last?.[s.id] || null,
    })).filter((s) => !q || `${s.name} ${s.contactName} ${s.phone}`.toLowerCase().includes(q))
      .sort((a, b) => (Number(b.isActive) - Number(a.isActive)) || a.name.localeCompare(b.name));
  }, [catalog.suppliers, rows, last, query]);

  const exportCsv = useCallback(() => {
    csvDownload('suppliers.csv', ['Supplier', 'Contact', 'Phone', 'Email', 'Products', 'Stock value at cost', 'Last received', 'Active'],
      list.map((s) => [s.name, s.contactName, s.phone, s.email, s.products, s.value, s.lastReceived ? s.lastReceived.slice(0, 10) : '', s.isActive ? 'Yes' : 'No']));
  }, [list]);
  useEffect(() => { registerExport({ run: exportCsv, disabled: list.length === 0 }); }, [exportCsv, list.length, registerExport]);
  useEffect(() => () => registerExport(null), [registerExport]);

  const { page, setPage, pageCount, pageRows } = usePaged(list, query);
  const sel = useRowSelection(useMemo(() => pageRows.map((s) => String(s.id)), [pageRows]));
  const tableRef = useRef(null);
  const { blockRef, sentinelRef, blockH, stuck } = useStickyBlock(stickyTop);
  const th = stickyThClass(stuck);
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling
  const sub = (s) => [s.contactName, s.phone].filter(Boolean).join(' · ') || s.email || '—';

  return (
    <div>
      <div ref={sentinelRef} aria-hidden="true" className="h-px mt-0.5" />
      <div ref={blockRef} className={`sticky z-sticky-filter bg-white ${CARD_TOP}`} style={{ top: stickyTop }}>
        <div className="flex items-center gap-2 pt-3 pb-2 flex-wrap">
          <ListTotal count={list.length} noun={list.length === 1 ? 'supplier' : 'suppliers'} />
          <div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end">
            <SearchBox ref={searchRef} value={query} onChange={setQuery} placeholder="Search supplier" ariaLabel="Search suppliers" />
            {canManage && <PrimaryButton icon="Plus" onClick={onNew} data-new-supplier>New supplier</PrimaryButton>}
          </div>
        </div>
      </div>
      <div className={CARD_BODY}>
      {error ? <ErrorBlock error={error} onRetry={onRetry} /> : (
        <><BulkBar sel={sel} tableRef={tableRef} name="suppliers" />
        <Table ref={tableRef} {...sel.props} aria-label="Suppliers" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[720px]">
          <TableHeader>
              {selectColumn(th)}
              <TableColumn id="c1" isRowHeader className={`${th}`} style={thTop}>Supplier</TableColumn>
              {wSm && <TableColumn id="c2" className={`${th} text-end `} style={thTop}>Products</TableColumn>}
              {wMd && <TableColumn id="c3" className={`${th} text-end `} style={thTop}>Stock {isOverall ? '' : 'here, '}at cost</TableColumn>}
              {wMd && <TableColumn id="c4" className={`${th} text-end `} style={thTop}>Last received</TableColumn>}
              {actionColumn(th)}
            </TableHeader>
          <TableBody>
            {pageRows.map((s) => (
              <TableRow key={s.id} id={s.id} data-supplier-id={s.id} onAction={() => onOpen(s.id)}
                className="cursor-pointer hover:bg-background-secondary-hover">
                {selectCell(s.name)}
                <TableCell>
                  <div className={`flex items-center gap-3 min-w-0 ${s.isActive ? '' : 'opacity-[.55]'}`}>
                    <Avatar name={s.name} size={32} />
                    <div className="min-w-0">
                      <div className=" text-text-primary truncate">{s.name}{!s.isActive && <span className="ml-2 text-caption-2-regular text-text-tertiary">Inactive</span>}</div>
                      <div className="text-caption-1-regular text-text-tertiary truncate">{sub(s)}</div>
                    </div>
                  </div>
                </TableCell>
                {wSm && <TableCell className="text-end tabular-nums">{s.products}</TableCell>}
                {wMd && <TableCell className="text-end tabular-nums">{s.products ? npr(s.value) : '—'}</TableCell>}
                {wMd && <TableCell className="text-text-secondary text-end tabular-nums">{s.lastReceived ? shortDate(s.lastReceived, today) : '—'}</TableCell>}
                {actionCell(<RowMenu label={s.name} items={[{ label: 'Open', icon: 'ExternalLink', onClick: () => onOpen(s.id) }]} />)}
              </TableRow>
            ))}
          </TableBody>
        </Table></>
      )}
      {!error && list.length === 0 && (catalog.suppliers.length === 0
        ? <EmptyBlock icon="Truck" title="No suppliers yet" hint={canManage ? 'Add who you buy from, then pick them when you receive stock.' : 'Suppliers appear here once a manager adds them.'} action={canManage ? { label: 'New supplier', run: onNew } : null} />
        : <EmptyBlock icon="Truck" title="No suppliers match" hint="Try a different search." action={{ label: 'Clear search', run: () => setQuery('') }} />)}
      </div>
      {!error && list.length > 0 ? <ListFooter page={page} pageCount={pageCount} onPage={setPage}>{list.length} supplier{list.length === 1 ? '' : 's'}</ListFooter> : <CardBottom />}
      {!error && list.length > 0 && <p className="text-caption-1-regular text-text-tertiary py-4">Stock orders to suppliers (order, then receive in part or in full) come next.</p>}
    </div>
  );
};

export default SuppliersPanel;
