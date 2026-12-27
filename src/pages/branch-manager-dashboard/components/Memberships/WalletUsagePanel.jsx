import { NEPAL_TZ } from '../../../../utils/nepalTime';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { useSearchParams } from 'react-router-dom';
import Icon from '../../../../components/AppIcon';
import { FilterChip } from '../../../../components/ui/ListToolbarKit';
import { fetchMembershipActivity } from '../../../../services/api';
import {
  KINDS, RANGES, extensionNote, rangeFor, rangeLead, activityTotals, whenLabel, kindLabel, shortName, npr,
} from '../../../../services/membershipsView';
import { friendlyError } from '../../../../utils/friendlyError';
import { useMinWidth, useSlashFocus, useStickyBlock, stickyThClass, SearchBox, ClearableChip, csvDownload, EmptyBlock, ErrorBlock, leadNodes, RangeMenu, isDate, CARD_TOP, CARD_BODY, CardBottom, ListTotal, usePaged, ListFooter } from '../Area/listKit';
import { wordBranchCap } from '../../../../utils/industryTerms';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { Skeleton } from 'components/base/skeleton/skeleton';

const detailOf = (r) => {
  if (r.kind === 'deduction') return [r.service, r.bookingNumber].filter(Boolean).join(' · ') || r.notes || '';
  if (r.kind === 'deposit') return [r.paymentMode, r.notes].filter(Boolean).join(' · ');
  if (r.kind === 'extension') return extensionNote(r.notes);
  return r.notes || '';
};

// Wallet activity (V21): every wallet movement in a date range (This month by default): money added, spent, birthday gifts,
// adjustments and extensions, with who did it. Filters: search, Type, Tier, Staff, and a member (from the panel's "See all").
// Row click opens that member's panel.
const WalletUsagePanel = ({ members, tiers, today, stickyTop, registerExport, onOpen, onLead }) => {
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
  const filters = { kind: sp.get('kind') || '', tier: sp.get('tier') || '', staff: sp.get('by') || '', member: sp.get('member') || '' };

  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    setError(null);
    const { data, error: err } = await fetchMembershipActivity({ from, to });
    if (err) { setError(friendlyError(err, 'Failed to load wallet activity.')); return; }
    setRows(data || []);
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
    all.forEach((r) => { if (r.performerId && !staff.has(r.performerId)) staff.set(r.performerId, r.performerName || '—'); });
    return {
      kind: Object.entries(KINDS).map(([id, k]) => ({ id, label: k.label })),
      tier: (tiers || []).map((t) => ({ id: t.id, label: t.name })),
      staff: [...staff].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
    };
  }, [all, tiers]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((r) => {
      if (filters.kind && r.kind !== filters.kind) return false;
      if (filters.tier && r.tierId !== filters.tier) return false;
      if (filters.staff && r.performerId !== filters.staff) return false;
      if (filters.member && r.membershipId !== filters.member) return false;
      return !q || `${r.memberName} ${r.cardNo || ''}`.toLowerCase().includes(q);
    });
  }, [all, query, filters.kind, filters.tier, filters.staff, filters.member]);
  const memberName = filters.member ? ((members || []).find((m) => m.id === filters.member)?.customerName || all.find((r) => r.membershipId === filters.member)?.memberName || 'One member') : '';

  // Lead: "October so far: NPR X added to wallets · NPR Y spent from them" over what is listed.
  useEffect(() => {
    if (!rows) { onLead(' '); return; }
    const t = activityTotals(filtered);
    onLead(<>{rangeLead(rangeId, from, to)}{filters.member ? ` · ${memberName}` : ''}: {leadNodes([{ strong: npr(t.added) }, { text: ' added to wallets · ' }, { strong: npr(t.spent) }, { text: ' spent from them' }])}</>);
  }, [rows, filtered, rangeId, from, to, filters.member, memberName, onLead]);
  useEffect(() => () => onLead(' '), [onLead]);

  const exportCsv = useCallback(() => {
    csvDownload(`wallet-activity-${from}_to_${to}.csv`, ['When', 'Member', 'Card', 'Tier', 'Type', 'Detail', 'By', `${wordBranchCap()}`, 'Amount'],
      filtered.map((r) => [new Date(r.createdAt).toLocaleString('en-GB', { timeZone: NEPAL_TZ }), r.memberName, r.cardNo, r.tierName, kindLabel(r.kind), detailOf(r), r.performerName, r.branchName, r.amount]));
  }, [filtered, from, to]);
  useEffect(() => { registerExport({ run: exportCsv, disabled: !rows || filtered.length === 0 }); }, [exportCsv, rows, filtered.length, registerExport]);
  useEffect(() => () => registerExport(null), [registerExport]);

  const { blockRef, blockH, sentinelRef, stuck } = useStickyBlock(stickyTop);
  const { page, setPage, pageCount, pageRows } = usePaged(filtered, `${rangeId}|${from}|${to}|${query}|${filters.kind}|${filters.tier}|${filters.staff}|${filters.member}`);
  const sel = useRowSelection(useMemo(() => pageRows.map((r) => String(r.id)), [pageRows]));
  const tableRef = useRef(null);
  const loading = !rows && !error;
  const chipValue = (k) => options[k].find((o) => o.id === filters[k])?.label;
  const chips = (
    <>
      <FilterChip label="Type" value={filters.kind} options={options.kind} onChange={(v) => patch({ kind: v })} selectedLabel={chipValue('kind')} />
      <FilterChip label="Tier" value={filters.tier} options={options.tier} onChange={(v) => patch({ tier: v })} selectedLabel={chipValue('tier')} />
      <FilterChip label="Staff" value={filters.staff} options={options.staff} onChange={(v) => patch({ by: v })} selectedLabel={chipValue('staff')} />
      {filters.member && <ClearableChip label={`Member: ${memberName}`} onClear={() => patch({ member: '' })} />}
    </>
  );
  const rangeMenu = <RangeMenu id={rangeId} from={from} to={to} today={today} onPick={(id, f, t) => patch(id === 'custom' ? { r: 'custom', from: f, to: t } : { r: id === 'month' ? '' : id, from: '', to: '' })} />;
  const searchBox = <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Search member or card no." ariaLabel="Search wallet activity" className="w-full sm:min-w-[200px] sm:max-w-[260px] sm:flex-1" />;

  const scrollCols = !isSm; // phone: the same columns as desktop, the table scrolls sideways (BoardUI)
  const showBy = isLg || scrollCols;
  const showWhen = isSm || scrollCols;
  const colCount = (showWhen ? 1 : 0) + 1 + (isSm || scrollCols ? 1 : 0) + (showBy ? 1 : 0) + 1 + 2;
  const th = stickyThClass(stuck);
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling
  const anyFilter = !!(query || filters.kind || filters.tier || filters.staff || filters.member);

  let body = null;
  if (loading) {
    body = Array.from({ length: 8 }).map((_, i) => (
      <TableRow key={i} id={`sk${i}`} isDisabled><TableCell /><TableCell colSpan={colCount - 2}><Skeleton className="h-8 w-full" /></TableCell><TableCell /></TableRow>
    ));
  } else if (!error) {
    body = pageRows.map((r) => {
      const w = whenLabel(r.createdAt, today);
      const k = KINDS[r.kind] || { label: 'Other', tag: 'bg-[#F3F4F6] text-[#4B5563]' };
      const detail = detailOf(r);
      return (
        <TableRow key={r.id} id={r.id} data-activity-id={r.id} data-kind={r.kind} onAction={() => onOpen(r.membershipId)}
          className="cursor-pointer hover:bg-background-secondary-hover">
          {selectCell(r.memberName)}
          {showWhen && (
            <TableCell>
              <div className=" text-text-primary whitespace-nowrap">{w.day}</div>
              <div className="text-caption-1-regular text-text-tertiary mt-0.5 tabular-nums">{w.time}</div>
            </TableCell>
          )}
          <TableCell>
            <div className=" text-text-primary truncate">{r.memberName}</div>
            <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">{showWhen ? <span className="font-data">{r.cardNo || '—'}</span> : `${w.day} ${w.time} · ${k.label}`}</div>
          </TableCell>
          {(isMd || scrollCols) && (
            <TableCell>
              <div className="flex items-center gap-2 min-w-0">
                <span className={`h-[22px] px-1.5 rounded-md text-caption-2-medium inline-flex items-center whitespace-nowrap shrink-0 ${k.tag}`} data-kind-tag>{k.label}</span>
                <span className=" truncate">{detail}</span>
              </div>
            </TableCell>
          )}
          {!isMd && isSm && (
            <TableCell>
              <span className={`h-[22px] px-1.5 rounded-md text-caption-2-medium inline-flex items-center whitespace-nowrap ${k.tag}`}>{k.label}</span>
            </TableCell>
          )}
          {showBy && <TableCell className="text-text-secondary  truncate">{r.performerName ? shortName(r.performerName) : '—'}</TableCell>}
          <TableCell className="text-end">
            <span className={` tabular-nums whitespace-nowrap ${r.amount > 0 ? 'text-[#2D7A32]' : r.amount < 0 ? 'text-text-primary' : 'text-text-tertiary'}`} data-amount>
              {r.amount === 0 ? '—' : `${r.amount > 0 ? '+' : '−'} ${npr(Math.abs(r.amount))}`}
            </span>
          </TableCell>
          {actionCell(<RowMenu label={r.memberName} items={[{ label: 'Open member', icon: 'ExternalLink', onClick: () => onOpen(r.membershipId) }]} />)}
        </TableRow>
      );
    });
  }

  return (
    <div>
      <div ref={sentinelRef} aria-hidden="true" className="h-px" />
      <div ref={blockRef} className={`sticky z-sticky-filter bg-white ${CARD_TOP}`} style={{ top: stickyTop }}>
        <div className="flex items-center gap-2 pt-3 pb-2 flex-wrap">
          <ListTotal count={loading ? null : filtered.length} noun={filtered.length === 1 ? 'entry' : 'entries'} />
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
        <><BulkBar sel={sel} tableRef={tableRef} name="wallet-activity" />
        <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Wallet activity" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[720px]">
          <TableHeader>
              {selectColumn(th)}
              {showWhen && <TableColumn id="c1" isRowHeader className={`${th}`} style={thTop}>When</TableColumn>}
              <TableColumn id="c2" className={`${th} `} style={thTop}>Member</TableColumn>
              {(isMd || isSm || scrollCols) && <TableColumn id="c3" className={`${th} `} style={thTop}>What happened</TableColumn>}
              {showBy && <TableColumn id="c4" className={`${th}`} style={thTop}>By</TableColumn>}
              <TableColumn id="c5" className={`${th} text-end `} style={thTop}>Wallet</TableColumn>
              {actionColumn(th)}
            </TableHeader>
          <TableBody>{body}</TableBody>
        </Table></>
      )}

      {!loading && !error && filtered.length === 0 && (all.length === 0
        ? <EmptyBlock icon="Wallet" title="No wallet activity in this period" hint="Money added, spent and gifts given show up here." action={rangeId !== 'all' ? { label: 'Show all time', run: () => patch({ r: 'all', from: '', to: '' }) } : null} />
        : <EmptyBlock icon="Wallet" title="Nothing matches" hint={anyFilter ? 'Try a different search or clear a filter.' : ''} action={{ label: 'Clear filters', run: () => { setSearchText(''); patch({ q: '', kind: '', tier: '', by: '', member: '' }); } }} />)}
      </div>
      {!loading && !error && filtered.length > 0 ? (
        <ListFooter page={page} pageCount={pageCount} onPage={setPage}>{filtered.length} entr{filtered.length === 1 ? 'y' : 'ies'}</ListFooter>
      ) : <CardBottom />}
    </div>
  );
};

export default WalletUsagePanel;
