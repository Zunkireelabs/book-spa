import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { useSearchParams } from 'react-router-dom';
import { FilterChip } from '../../../../components/ui/ListToolbarKit';
import { fetchVoucherActivity } from '../../../../services/api';
import { RANGES, rangeFor, rangeLead } from '../../../../services/membershipsView';
import { KINDS, buildActivity, activityTotals, activityWhen, matchesVoucherSearch, shortName, npr } from '../../../../services/vouchersView';
import { friendlyError } from '../../../../utils/friendlyError';
import { useMinWidth, useSlashFocus, useStickyBlock, stickyThClass, SearchBox, ClearableChip, RangeMenu, ListTotal, ListFooter, usePaged, isDate, csvDownload, EmptyBlock, ErrorBlock, leadNodes, CARD_TOP, CARD_BODY, CardBottom } from '../Area/listKit';
import { wordBranchCap } from '../../../../utils/industryTerms';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { Skeleton } from 'components/base/skeleton/skeleton';

// Activity (V23, was "Redemptions"): everything that happened to vouchers in a date range (This month by default): sold, given
// free, redeemed, coupon used, extended, checked (the one-off review) and corrected, with who did it. Amounts are voucher VALUE;
// money taken shows only on a sale ("Paid …"). Filters: search, What happened, Branch, Staff, and one voucher (`?voucher=` from
// the panel). Row click opens that voucher's panel.
const VoucherActivityPanel = ({ vouchers, today, stickyTop, registerExport, onOpen, onLead }) => {
  const [sp, setSp] = useSearchParams();
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  const isLg = useMinWidth(1024);
  const spRef = useRef(sp);
  spRef.current = sp;
  const patch = useCallback((obj) => {
    const next = new URLSearchParams(spRef.current);
    Object.entries(obj).forEach(([k, v]) => { if (v == null || v === '') next.delete(k); else next.set(k, String(v)); });
    spRef.current = next;
    setSp(next, { replace: true });
  }, [setSp]);

  const rParam = sp.get('r');
  const custom = rParam === 'custom' && isDate(sp.get('from')) && isDate(sp.get('to'));
  const rangeId = custom ? 'custom' : (RANGES.some((r) => r.id === rParam) ? rParam : 'month');
  const { from, to } = custom ? { from: sp.get('from'), to: sp.get('to') } : rangeFor(rangeId, today);
  const query = sp.get('q') || '';
  const filters = { kind: sp.get('kind') || '', branch: sp.get('br') || '', staff: sp.get('by') || '', voucher: sp.get('voucher') || '' };

  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    setError(null);
    const { data, error: err } = await fetchVoucherActivity({ from, to });
    if (err) { setError(friendlyError(err, 'Failed to load voucher activity.')); return; }
    setRows(buildActivity(data));
  }, [from, to]);
  useEffect(() => { setRows(null); load(); }, [load]);

  const [searchText, setSearchText] = useState(query);
  const searchRef = useRef(null);
  useEffect(() => {
    const t = setTimeout(() => { if (searchText !== query) patch({ q: searchText }); }, 200);
    return () => clearTimeout(t);
  }, [searchText]); // eslint-disable-line react-hooks/exhaustive-deps
  useSlashFocus(searchRef);

  const all = useMemo(() => rows || [], [rows]);
  const options = useMemo(() => {
    const staff = new Map();
    const branches = new Map();
    all.forEach((r) => {
      if (r.performerId && !staff.has(r.performerId)) staff.set(r.performerId, r.performerName || '—');
      if (r.branchId && !branches.has(r.branchId)) branches.set(r.branchId, r.branchName || '—');
    });
    const sorted = (m) => [...m].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
    return { kind: Object.entries(KINDS).map(([id, k]) => ({ id, label: k.label })), branch: sorted(branches), staff: sorted(staff) };
  }, [all]);
  const filtered = useMemo(() => all.filter((r) => {
    if (filters.kind && r.kind !== filters.kind) return false;
    if (filters.branch && r.branchId !== filters.branch) return false;
    if (filters.staff && r.performerId !== filters.staff) return false;
    if (filters.voucher && r.voucherId !== filters.voucher) return false;
    return matchesVoucherSearch({ voucherCode: r.code, guestName: r.guestName }, query);
  }), [all, query, filters.kind, filters.branch, filters.staff, filters.voucher]);
  const voucherLabel = filters.voucher ? ((vouchers || []).find((v) => v.id === filters.voucher)?.guestName || all.find((r) => r.voucherId === filters.voucher)?.guestName || 'One voucher') : '';

  // Lead: "October so far: NPR X sold · NPR Y given free · NPR Z redeemed" over what is listed.
  useEffect(() => {
    if (!rows) { onLead(' '); return; }
    const t = activityTotals(filtered);
    onLead(<>{rangeLead(rangeId, from, to)}{filters.voucher ? ` · ${voucherLabel}` : ''}: {leadNodes([{ strong: npr(t.sold) }, { text: ' sold · ' }, { strong: npr(t.free) }, { text: ' given free · ' }, { strong: npr(t.redeemed) }, { text: ' redeemed' }])}</>);
  }, [rows, filtered, rangeId, from, to, filters.voucher, voucherLabel, onLead]);
  useEffect(() => () => onLead(' '), [onLead]);

  const exportCsv = useCallback(() => {
    csvDownload(`voucher-activity-${from}_to_${to}.csv`, ['Date', 'Time', 'Guest', 'Code', 'What happened', 'Detail', `${wordBranchCap()}`, 'By', 'Voucher value', 'Paid'],
      filtered.map((r) => { const w = activityWhen(r, today); return [r.date, w.time, r.guestName, r.code, KINDS[r.kind]?.label, r.detail, r.branchName, r.performerName, r.amount, r.paid]; }));
  }, [filtered, from, to, today]);
  useEffect(() => { registerExport({ run: exportCsv, disabled: !rows || filtered.length === 0 }); }, [exportCsv, rows, filtered.length, registerExport]);
  useEffect(() => () => registerExport(null), [registerExport]);

  const { blockRef, blockH, sentinelRef, stuck } = useStickyBlock(stickyTop);
  const paged = usePaged(filtered, `${from}|${to}|${query}|${JSON.stringify(filters)}`);
  const sel = useRowSelection(useMemo(() => paged.pageRows.map((r) => String(r.id)), [paged.pageRows]));
  const tableRef = useRef(null);
  const loading = !rows && !error;
  const chipValue = (k) => options[k].find((o) => o.id === filters[k])?.label;
  const chips = (
    <>
      <FilterChip label="What happened" value={filters.kind} options={options.kind} onChange={(v) => patch({ kind: v })} selectedLabel={chipValue('kind')} />
      <FilterChip label={`${wordBranchCap()}`} value={filters.branch} options={options.branch} onChange={(v) => patch({ br: v })} selectedLabel={chipValue('branch')} />
      <FilterChip label="Staff" value={filters.staff} options={options.staff} onChange={(v) => patch({ by: v })} selectedLabel={chipValue('staff')} />
      {filters.voucher && <ClearableChip label={`Voucher: ${voucherLabel}`} onClear={() => patch({ voucher: '' })} />}
    </>
  );
  const rangeMenu = <RangeMenu id={rangeId} from={from} to={to} today={today} onPick={(id, f, t) => patch(id === 'custom' ? { r: 'custom', from: f, to: t } : { r: id === 'month' ? '' : id, from: '', to: '' })} />;
  const searchBox = <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Search guest or voucher code" ariaLabel="Search voucher activity" className="w-full sm:min-w-[200px] sm:max-w-[260px] sm:flex-1" />;

  const scrollCols = !isSm; // phone: the same columns as desktop, the table scrolls sideways (BoardUI)
  const showWhen = isSm || scrollCols;
  const showBranch = isLg || scrollCols;
  const showBy = isLg || scrollCols;
  const colCount = (showWhen ? 1 : 0) + 1 + (isSm || scrollCols ? 1 : 0) + (showBranch ? 1 : 0) + (showBy ? 1 : 0) + 1 + 2;
  const th = stickyThClass(stuck);
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling
  const anyFilter = !!(query || filters.kind || filters.branch || filters.staff || filters.voucher);

  let body = null;
  if (loading) {
    body = Array.from({ length: 8 }).map((_, i) => (
      <TableRow key={i} id={`sk${i}`} isDisabled><TableCell /><TableCell colSpan={colCount - 2}><Skeleton className="h-8 w-full" /></TableCell><TableCell /></TableRow>
    ));
  } else if (!error) {
    body = paged.pageRows.map((r) => {
      const w = activityWhen(r, today);
      const k = KINDS[r.kind] || { label: 'Other', tag: 'bg-[#F3F4F6] text-[#4B5563]' };
      return (
        <TableRow key={r.id} id={String(r.id)} data-activity-id={r.id} data-kind={r.kind} onAction={() => onOpen(r.voucherId)}
          className="cursor-pointer hover:bg-background-secondary-hover">
          {selectCell(r.code || r.guestName)}
          {showWhen && (
            <TableCell>
              <div className=" text-text-primary whitespace-nowrap">{w.day}</div>
              {w.time && <div className="text-caption-1-regular text-text-tertiary mt-0.5 tabular-nums">{w.time}</div>}
            </TableCell>
          )}
          <TableCell>
            <div className=" text-text-primary truncate">{r.guestName}</div>
            <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">{showWhen ? <span className="font-data">{r.code}</span> : `${w.day}${w.time ? ` ${w.time}` : ''} · ${k.label}`}</div>
          </TableCell>
          {(isSm || scrollCols) && (
            <TableCell>
              <div className="flex items-center gap-2 min-w-0">
                <span className={`h-[20px] px-[7px] rounded-md text-caption-2-medium inline-flex items-center whitespace-nowrap shrink-0 ${k.tag}`} data-kind-tag>{k.label}</span>
                {isMd && <span className=" truncate">{r.detail}</span>}
              </div>
            </TableCell>
          )}
          {showBranch && <TableCell className="text-text-secondary  truncate">{r.branchName || '—'}</TableCell>}
          {showBy && <TableCell className="text-text-secondary  truncate">{r.performerName ? shortName(r.performerName) : '—'}</TableCell>}
          <TableCell className="text-end">
            <span className={` tabular-nums whitespace-nowrap ${r.amount > 0 ? 'text-[#15803D]' : r.amount < 0 ? 'text-text-primary' : 'text-text-tertiary'}`} data-amount>
              {r.amount === 0 ? '—' : `${r.amount > 0 ? '+' : '−'} ${npr(Math.abs(r.amount))}`}
            </span>
          </TableCell>
          {actionCell(<RowMenu label={r.code || r.guestName} items={[{ label: 'Open voucher', icon: 'ExternalLink', onClick: () => onOpen(r.voucherId) }]} />)}
        </TableRow>
      );
    });
  }

  return (
    <div>
      <div ref={sentinelRef} aria-hidden="true" className="h-px" />
      <div ref={blockRef} className={`sticky z-sticky-filter bg-white ${CARD_TOP}`} style={{ top: stickyTop }}>
        <div className="flex flex-wrap items-center gap-2.5 pt-[18px] pb-2">
          <ListTotal count={loading || error ? null : filtered.length} noun={filtered.length === 1 ? 'entry' : 'entries'} />
          {isSm && rangeMenu}
          <div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end max-sm:w-full">
            {isSm && chips}
            {isSm && searchBox}
          </div>
        </div>
      </div>
      {!isSm && <ScrollRow className="pb-2 px-3" wrapperClassName="py-0 border-x border-border" search={searchBox}>{rangeMenu}{chips}</ScrollRow>}

      <div className={CARD_BODY}>
      {error ? <ErrorBlock error={error} onRetry={load} /> : (
        <><BulkBar sel={sel} tableRef={tableRef} name="voucher-activity" />
        <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Voucher activity" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[720px]">
          <TableHeader>
              {selectColumn(th)}
              {showWhen && <TableColumn id="c1" isRowHeader className={`${th}`} style={thTop}>When</TableColumn>}
              <TableColumn id="c2" className={`${th} `} style={thTop}>Voucher</TableColumn>
              {(isSm || scrollCols) && <TableColumn id="c3" className={`${th}`} style={thTop}>What happened</TableColumn>}
              {showBranch && <TableColumn id="c4" className={`${th}`} style={thTop}>{wordBranchCap()}</TableColumn>}
              {showBy && <TableColumn id="c5" className={`${th}`} style={thTop}>By</TableColumn>}
              <TableColumn id="c6" className={`${th} text-end `} style={thTop}>Voucher value</TableColumn>
              {actionColumn(th)}
            </TableHeader>
          <TableBody>{body}</TableBody>
        </Table></>
      )}

      {!loading && !error && filtered.length === 0 && (all.length === 0
        ? <EmptyBlock icon="Ticket" title="No voucher activity in this period" hint="Vouchers sold, given, redeemed and extended show up here." action={rangeId !== 'all' ? { label: 'Show all time', run: () => patch({ r: 'all', from: '', to: '' }) } : null} />
        : <EmptyBlock icon="Ticket" title="Nothing matches" hint={anyFilter ? 'Try a different search or clear a filter.' : ''} action={{ label: 'Clear filters', run: () => { setSearchText(''); patch({ q: '', kind: '', br: '', by: '', voucher: '' }); } }} />)}
      </div>
      {!loading && !error && filtered.length > 0 ? (
        <ListFooter page={paged.page} pageCount={paged.pageCount} onPage={paged.setPage}>{filtered.length} entr{filtered.length === 1 ? 'y' : 'ies'}</ListFooter>
      ) : <CardBottom />}
      <p className="text-caption-1-regular text-text-tertiary leading-relaxed">
        Amounts are voucher value, not money. Money taken shows on each sale (&quot;Paid …&quot;) and in the daily closing; a free voucher brings in nothing, and redeeming is never new income.
      </p>
    </div>
  );
};

export default VoucherActivityPanel;
