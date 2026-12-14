import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { FilterChip } from '../../../../components/ui/ListToolbarKit';
import { fetchSalesRows } from '../../../../services/api';
import { whenLabel } from '../../../../services/membershipsView';
import { rangeLabel } from '../../../../utils/bookingsList';
import DateNavigator from '../Bookings/DateNavigator';
import { friendlyError } from '../../../../utils/friendlyError';
import { nepalToday } from '../../../../utils/nepalTime';
import { wordBranchCap } from '../../../../utils/industryTerms';
import { isDenied, amt, SALE_STATUS, SALE_STATUS_OPTIONS, SALE_TYPES, SALE_SORTS, BILL_STATUSES, SALES_SEGMENTS, salesStats, salesSelected, saleWhat, rowTarget, salesCsv } from '../../../../services/salesView';
import { useMinWidth, useSlashFocus, useStickyBlock, stickyThClass, SearchBox, SortMenu, ListTotal, LifecycleStrip, StatusPill, EmptyBlock, ErrorBlock, csvDownload, leadNodes, CARD_TOP, CARD_BODY, CardBottom } from '../Area/listKit';
import { useListUrl, useDebouncedSearch, useRpcList, PAGE_SIZE } from './useRangeList';
import Pager from './Pager';
import SummaryRow from './SummaryRow';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { Skeleton } from 'components/base/skeleton/skeleton';

// Sales > All sales: one row per sale (a bill, or a stand-alone product / voucher / package / membership top-up), the server filters, sorts, pages and totals
// (get_sales_rows). The cards are the whole range's totals AND the status filter. Row click opens the booking panel or the voucher / package / member page.
const BILLS = '__bills';
const SalesListPanel = ({ branchIds, isOverall, branches, stickyTop, registerExport, onLead, onOpen }) => {
  const today = nepalToday();
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  const isLg = useMinWidth(1024);
  const { sp, patch, range, from, to, query, page, onRange } = useListUrl(today);
  const [searchText, setSearchText] = useDebouncedSearch(query, patch);
  const searchRef = useRef(null);
  useSlashFocus(searchRef);

  const types = sp.get('type') ? [sp.get('type')] : [];
  const statuses = (sp.get('status') || '').split(',').filter(Boolean);
  const soldBy = sp.get('by') || '';
  const branch = sp.get('br') || '';
  const sort = SALE_SORTS[sp.get('sort')] ? sp.get('sort') : 'date_desc';
  const ids = branch && branchIds.includes(branch) ? [branch] : branchIds;

  const params = useMemo(() => ({ branchIds: ids, from, to, q: query, types, statuses, soldBy, sort, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    [ids.join(','), from, to, query, types.join(','), statuses.join(','), soldBy, sort, page]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data, error, fetching, loading, retry } = useRpcList(fetchSalesRows, params, ids.length > 0);
  const rows = data?.rows || [];
  const totals = data?.totals;
  const anyFilter = !!(query || types.length || statuses.length || soldBy || branch);

  useEffect(() => {
    if (!totals) { onLead(' '); return; }
    onLead(<>{rangeLabel(range, today)}: {leadNodes([{ strong: `NPR ${amt(totals.sales)}` }, { text: ' sales · ' }, { strong: `NPR ${amt(totals.prepaid_sold)}` }, { text: ' prepaid sold' }])}</>);
  }, [totals, range, today, onLead]);
  useEffect(() => () => onLead(' '), [onLead]);

  useEffect(() => {
    registerExport({
      run: async () => {
        // The export is the whole filtered range, not just the visible page (one call, the server's 500-row cap per call, so loop).
        let all = []; let off = 0;
        for (;;) { const { data: d } = await fetchSalesRows({ ...params, limit: 500, offset: off }); const r = d?.rows || []; all = all.concat(r); if (r.length < 500 || all.length >= 20000) break; off += 500; }
        const c = salesCsv(all); csvDownload(`sales-${from}_to_${to}.csv`, c.head, c.rows);
      },
      disabled: !data || rows.length === 0,
    });
    return () => registerExport(null);
  }, [registerExport, params, from, to, data, rows.length]);

  const { blockRef, blockH, sentinelRef, stuck } = useStickyBlock(stickyTop);
  const people = (data?.people || []).map((p) => ({ id: p.id, label: p.name }));
  const statusValue = statuses.length === 0 ? '' : (statuses.length > 1 ? BILLS : statuses[0]);
  const statusOptions = [{ id: BILLS, label: 'All sales (not prepaid)' }, ...SALE_STATUS_OPTIONS];
  const chips = (
    <>
      <FilterChip label="Type" value={types[0] || ''} options={SALE_TYPES} onChange={(v) => patch({ type: v })} selectedLabel={SALE_TYPES.find((t) => t.id === types[0])?.label} />
      <FilterChip label="Status" value={statusValue} options={statusOptions} onChange={(v) => patch({ status: v === BILLS ? BILL_STATUSES.join(',') : v })} selectedLabel={statusValue === BILLS ? 'All sales' : statusValue} />
      <FilterChip label="Sold by" value={soldBy} options={people} onChange={(v) => patch({ by: v })} selectedLabel={people.find((p) => p.id === soldBy)?.label} />
      {isOverall && <FilterChip label={wordBranchCap()} value={branch} options={branches.map((b) => ({ id: b.id, label: b.name }))} onChange={(v) => patch({ br: v })} selectedLabel={branches.find((b) => b.id === branch)?.name} />}
    </>
  );
  const onPickCard = useCallback((id, on) => {
    if (id === 'sales') patch({ status: on ? '' : BILL_STATUSES.join(',') });
    else if (id === 'prepaid') patch({ status: on ? '' : 'Prepaid' });
  }, [patch]);

  const showWhat = isMd; const showWhen = isSm; const showMoney = isLg; const showBranch = isOverall && isLg;
  const colCount = 1 + (showWhen ? 1 : 0) + (showWhat ? 2 : 0) + (showMoney ? 3 : 0) + (showBranch ? 1 : 0) + 1 + 2; // + checkbox and ⋯ columns
  const th = stickyThClass(stuck);
  const sel = useRowSelection(useMemo(() => rows.map((r) => String(r.sale_key)), [rows]));
  const tableRef = useRef(null);
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling
  const clear = () => { setSearchText(''); patch({ q: '', type: '', status: '', by: '', br: '' }); };

  let body = null;
  if (loading) {
    body = Array.from({ length: 8 }).map((_, i) => <TableRow key={i} id={`sk${i}`} isDisabled><TableCell colSpan={colCount}><Skeleton className="h-8 w-full" /></TableCell></TableRow>);
  } else if (!error) {
    body = rows.map((r) => {
      const w = whenLabel(r.sold_at, today);
      const target = rowTarget(r.kind, r.ref_id);
      const open = target ? () => onOpen(target) : undefined;
      return (
        <TableRow key={r.sale_key} id={String(r.sale_key)} data-sale-id={r.sale_key} data-kind={r.kind} onAction={open}
          className={target ? 'cursor-pointer hover:bg-background-secondary-hover' : ''}>
          {selectCell(r.sale_no)}
          <TableCell>
            <div className=" text-text-primary truncate">{r.customer_name || 'Walk-in'}</div>
            <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate"><span className="font-data">{r.sale_no}</span>{!showWhen ? ` · ${w.day} ${w.time}` : ''}{!showWhat ? ` · ${r.status}` : ''}</div>
          </TableCell>
          {showWhen && <TableCell><div className=" text-text-primary whitespace-nowrap">{w.day}</div><div className=" text-text-tertiary mt-0.5 tabular-nums">{w.time}</div></TableCell>}
          {showWhat && <TableCell className={`text-text-secondary  truncate`}>{saleWhat(r)}</TableCell>}
          {showWhat && <TableCell><StatusPill status={r.status} config={SALE_STATUS} /></TableCell>}
          {showBranch && <TableCell className={`text-text-secondary  truncate`}>{r.branch_name}</TableCell>}
          <TableCell className={`text-end tabular-nums whitespace-nowrap`} data-gross>{amt(r.gross)}</TableCell>
          {showMoney && <TableCell className={`text-end tabular-nums`}>{r.status === 'Prepaid' ? '–' : amt(r.paid)}</TableCell>}
          {showMoney && <TableCell className={`text-end tabular-nums ${r.due > 0 ? 'text-[#B45309] font-medium' : 'text-text-tertiary'}`}>{r.status === 'Prepaid' ? '–' : (r.due > 0 ? amt(r.due) : '0')}</TableCell>}
          {showMoney && <TableCell className={`text-end tabular-nums ${r.tips > 0 ? '' : 'text-text-tertiary'}`}>{r.tips > 0 ? amt(r.tips) : '–'}</TableCell>}
          {actionCell(<RowMenu label={r.sale_no} items={[{ label: 'Open', icon: 'ExternalLink', hidden: !target, onClick: open }]} />)}
        </TableRow>
      );
    });
  }

  // Phone: each sale is a card (customer + gross on top; sale # · time + status below).
  const phoneList = (
    <div className={fetching && !loading ? 'opacity-60 transition-opacity' : ''} data-phone-list>
      {loading ? Array.from({ length: 6 }).map((_, i) => <div key={i} className="py-3 border-b border-[#F1F1EF]"><div className="h-10 rounded-sm bg-[#F1F1EF] animate-pulse" /></div>) : rows.map((r) => {
        const w = whenLabel(r.sold_at, today);
        const target = rowTarget(r.kind, r.ref_id);
        return (
          <div key={r.sale_key} data-sale-id={r.sale_key} role={target ? 'button' : undefined} tabIndex={target ? 0 : undefined} onClick={target ? () => onOpen(target) : undefined}
            className={`py-3 border-b border-[#F1F1EF] min-h-[64px] ${target ? 'cursor-pointer active:bg-[#FAFAF9]' : ''}`}>
            <div className="flex items-baseline justify-between gap-3"><span className="text-body-medium text-text-primary truncate">{r.customer_name || 'Walk-in'}</span><b className="text-body-regular tabular-nums whitespace-nowrap">{amt(r.gross)}</b></div>
            <div className="flex items-center justify-between gap-3 mt-1 text-caption-1-regular text-text-tertiary"><span className="truncate"><span className="font-data">{r.sale_no}</span> · {w.day} {w.time}{isOverall ? ` · ${r.branch_name}` : ''}</span><StatusPill status={r.status} config={SALE_STATUS} /></div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div>
      {isSm
        ? <LifecycleStrip segments={SALES_SEGMENTS} stats={salesStats(totals)} selected={salesSelected(statuses)} onPick={onPickCard} loading={loading} ariaLabel="Totals for the range" />
        : <SummaryRow segments={SALES_SEGMENTS} stats={salesStats(totals)} selected={salesSelected(statuses)} onPick={onPickCard} loading={loading} ariaLabel="Totals for the range" />}
      <div ref={sentinelRef} aria-hidden="true" className="h-px" />
      <div ref={blockRef} className={`sticky z-sticky-filter bg-white ${CARD_TOP}`} style={{ top: stickyTop }}>
        <div className="flex items-center gap-2 pt-3 pb-3 flex-wrap">
          <ListTotal count={loading || error ? null : (totals?.count ?? rows.length)} noun="sales" />
          <DateNavigator range={range} today={today} onChange={onRange} past max={today} />
          <div className="flex flex-wrap items-center gap-2.5 sm:ml-auto">
            {isMd && chips}
            {isMd && <SortMenu sorts={SALE_SORTS} value={sort} onChange={(v) => patch({ sort: v === 'date_desc' ? '' : v })} />}
            <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Sale # or customer" ariaLabel="Search sales" className="w-full sm:w-[280px]" />
          </div>
        </div>
      </div>
      {!isMd && <ScrollRow className="py-2.5" wrapperClassName="py-0">{chips}<span className="sm:ml-auto"><SortMenu sorts={SALE_SORTS} value={sort} onChange={(v) => patch({ sort: v === 'date_desc' ? '' : v })} /></span></ScrollRow>}
      <div className={CARD_BODY}>
      {isDenied(error) ? <EmptyBlock icon="Lock" title="You can't see money figures" hint='Ask an admin to turn on "Can view prices" for your login.' /> : error ? <ErrorBlock error={friendlyError(error, "Couldn't load sales")} onRetry={retry} /> : !isSm ? phoneList : (
        <><BulkBar sel={sel} tableRef={tableRef} name="sales" />
        <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Sales" size="sm" className={`${fetching && !loading ? 'opacity-60 transition-opacity' : ''}`} containerClassName="mt-2 overflow-visible">
          <TableHeader>
              {React.cloneElement(selectColumn(th), { style: thTop })}
              <TableColumn id="c1" isRowHeader className={`${th}  pl-2`} style={thTop}>Customer</TableColumn>
              {showWhen && <TableColumn id="c2" className={`${th} `} style={thTop}>When</TableColumn>}
              {showWhat && <TableColumn id="c3" className={`${th} `} style={thTop}>What</TableColumn>}
              {showWhat && <TableColumn id="c4" className={`${th} `} style={thTop}>Status</TableColumn>}
              {showBranch && <TableColumn id="c5" className={`${th} `} style={thTop}>{wordBranchCap()}</TableColumn>}
              <TableColumn id="c6" className={`${th} text-end`} style={thTop}>Gross</TableColumn>
              {showMoney && <TableColumn id="c7" className={`${th} text-end`} style={thTop}>Paid</TableColumn>}
              {showMoney && <TableColumn id="c8" className={`${th} text-end`} style={thTop}>Due</TableColumn>}
              {showMoney && <TableColumn id="c9" className={`${th} text-end pr-3`} style={thTop}>Tips</TableColumn>}
              {React.cloneElement(actionColumn(th), { style: thTop })}
            </TableHeader>
          <TableBody>{body}</TableBody>
        </Table></>
      )}

      {!loading && !error && rows.length === 0 && (anyFilter
        ? <EmptyBlock icon="Receipt" title="No sales match" hint="Try a different search or clear a filter." action={{ label: 'Clear filters', run: clear }} />
        : <EmptyBlock icon="Receipt" title="Nothing sold in this period" hint="Completed bills, fees kept, products and prepaid sold show up here." />)}
      </div>
      {!loading && !error ? <Pager page={page} total={totals?.count || 0} onPage={(p) => patch({ p }, { keepPage: true })} noun="sales" /> : <CardBottom />}
      <p className="text-caption-1-regular text-text-tertiary leading-relaxed">
        Click a row: a bill opens the booking, a voucher, package or member opens its own page. Open and upcoming bookings are not here (not sales yet): see Bookings and Money owed.
      </p>
    </div>
  );
};

export default SalesListPanel;
