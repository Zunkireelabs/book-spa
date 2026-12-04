import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { FilterChip } from '../../../../components/ui/ListToolbarKit';
import { fetchPaymentsRows } from '../../../../services/api';
import { whenLabel } from '../../../../services/membershipsView';
import { rangeLabel } from '../../../../utils/bookingsList';
import DateNavigator from '../Bookings/DateNavigator';
import { friendlyError } from '../../../../utils/friendlyError';
import { nepalToday } from '../../../../utils/nepalTime';
import { wordBranchCap } from '../../../../utils/industryTerms';
import { isDenied, stripCols, amt, PAY_KINDS, PAY_SORTS, payMethod, payTag, paymentCards, rowTarget, paymentsCsv } from '../../../../services/salesView';
import { useMinWidth, useSlashFocus, useStickyBlock, thClass, SearchBox, SortMenu, LifecycleStrip, EmptyBlock, ErrorBlock, csvDownload, leadNodes } from '../Area/listKit';
import { useListUrl, useDebouncedSearch, useRpcList, PAGE_SIZE } from './useRangeList';
import Pager from './Pager';
import SummaryRow from './SummaryRow';

// Finance > All payments: every payment, refund and tip as its own row, on the day it happened (get_payments_rows). The cards are the totals of the whole
// range AND the method filter (tap Cash = only cash rows); Paid from prepaid and Tips are never in Money in.
const PaymentsListPanel = ({ branchIds, isOverall, branches, stickyTop, registerExport, onLead, onOpen }) => {
  const today = nepalToday();
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  const isLg = useMinWidth(1024);
  const { sp, patch, range, from, to, query, page, onRange } = useListUrl(today);
  const [searchText, setSearchText] = useDebouncedSearch(query, patch);
  const searchRef = useRef(null);
  useSlashFocus(searchRef);

  const kinds = sp.get('kind') ? [sp.get('kind')] : [];
  const methods = (sp.get('pm') || '').split(',').filter(Boolean);
  const takenBy = sp.get('by') || '';
  const branch = sp.get('br') || '';
  const sort = PAY_SORTS[sp.get('sort')] ? sp.get('sort') : 'date_desc';
  const ids = branch && branchIds.includes(branch) ? [branch] : branchIds;

  const params = useMemo(() => ({ branchIds: ids, from, to, q: query, kinds, methods, takenBy, sort, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    [ids.join(','), from, to, query, kinds.join(','), methods.join(','), takenBy, sort, page]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data, error, fetching, loading, retry } = useRpcList(fetchPaymentsRows, params, ids.length > 0);
  const rows = data?.rows || [];
  const totals = data?.totals;
  const cards = useMemo(() => paymentCards(totals), [totals]);
  const prepaidModes = Object.keys(totals?.by_prepaid || {});
  const anyFilter = !!(query || kinds.length || methods.length || takenBy || branch);

  const selected = (() => {
    if (kinds[0] === 'tip' && !methods.length) return 'tips';
    if (kinds.length) return null;
    if (!methods.length) return 'in';
    if (methods.length === 1) { const id = Object.entries(cards.byId).find(([, m]) => m === methods[0])?.[0]; if (id) return id; }
    return methods.every((m) => prepaidModes.includes(m)) ? 'prepaid' : null;
  })();
  const onPickCard = useCallback((id, on) => {
    if (id === 'in' || on) patch({ pm: '', kind: '' });
    else if (id === 'tips') patch({ pm: '', kind: 'tip' });
    else if (id === 'prepaid') patch({ pm: prepaidModes.join(','), kind: '' });
    else if (cards.byId[id]) patch({ pm: cards.byId[id], kind: '' });
  }, [patch, prepaidModes, cards]);

  useEffect(() => {
    if (!totals) { onLead(' '); return; }
    onLead(<>{rangeLabel(range, today)}: {leadNodes([{ strong: `NPR ${amt(totals.money_in)}` }, { text: ' money in · ' }, { strong: `NPR ${amt(totals.paid_from_prepaid)}` }, { text: ' paid from prepaid' }])}</>);
  }, [totals, range, today, onLead]);
  useEffect(() => () => onLead(' '), [onLead]);
  useEffect(() => {
    registerExport({
      run: async () => {
        let all = []; let off = 0;
        for (;;) { const { data: d } = await fetchPaymentsRows({ ...params, limit: 500, offset: off }); const r = d?.rows || []; all = all.concat(r); if (r.length < 500 || all.length >= 20000) break; off += 500; }
        const c = paymentsCsv(all); csvDownload(`payments-${from}_to_${to}.csv`, c.head, c.rows);
      },
      disabled: !data || rows.length === 0,
    });
    return () => registerExport(null);
  }, [registerExport, params, from, to, data, rows.length]);

  const { blockRef, blockH, sentinelRef, stuck } = useStickyBlock(stickyTop);
  const people = (data?.people || []).map((p) => ({ id: p.id, label: p.name }));
  const chips = (
    <>
      <FilterChip label="Taken by" value={takenBy} options={people} onChange={(v) => patch({ by: v })} selectedLabel={people.find((p) => p.id === takenBy)?.label} />
      <FilterChip label="Kind" value={kinds[0] || ''} options={PAY_KINDS} onChange={(v) => patch({ kind: v })} selectedLabel={PAY_KINDS.find((k) => k.id === kinds[0])?.label} />
      {isOverall && <FilterChip label={wordBranchCap()} value={branch} options={branches.map((b) => ({ id: b.id, label: b.name }))} onChange={(v) => patch({ br: v })} selectedLabel={branches.find((b) => b.id === branch)?.name} />}
    </>
  );

  const showBranch = isOverall && isLg; const showCustomer = isMd; const showBy = isLg; const showRef = isSm;
  const colCount = 1 + (showRef ? 1 : 0) + (showCustomer ? 1 : 0) + (showBy ? 1 : 0) + (showBranch ? 1 : 0) + 2;
  const th = thClass(stuck);
  const thTop = { top: stickyTop + blockH };
  const cell = 'h-[58px] border-b border-[#F1F1EF] pr-3';
  const clear = () => { setSearchText(''); patch({ q: '', kind: '', pm: '', by: '', br: '' }); };

  let body = null;
  if (loading) {
    body = Array.from({ length: 8 }).map((_, i) => <tr key={i}><td colSpan={colCount} className="h-[58px] border-b border-[#F1F1EF]"><div className="h-8 rounded-sm bg-[#F1F1EF] animate-pulse" /></td></tr>);
  } else if (!error) {
    body = rows.map((r) => {
      const w = whenLabel(r.at, today);
      const target = r.kind === 'tip' ? rowTarget('booking', r.ref_id) : rowTarget(r.ref_kind, r.ref_id);
      const open = target ? () => onOpen(target) : undefined;
      const tag = payTag(r);
      const muted = r.kind === 'tip' || r.prepaid;
      return (
        <tr key={`${r.kind}-${r.id}`} data-pay-id={r.id} data-kind={r.kind} tabIndex={target ? 0 : undefined} onClick={open} onKeyDown={(e) => { if (open && e.key === 'Enter') open(); }}
          className={target ? 'cursor-pointer hover:bg-[#FAFAF9] focus:outline-hidden focus-visible:bg-[#FAFAF9]' : ''}>
          <td className={`${cell} pl-2`}>
            <div className="text-[13px] font-medium text-text-primary whitespace-nowrap">{w.day} · <span className="tabular-nums font-normal text-[#515152]">{w.time}</span></div>
            {!showRef && <div className="text-[12.5px] text-text-tertiary mt-0.5 truncate">{r.customer_name || 'Walk-in'} · {payMethod(r)}</div>}
            {showRef && !showCustomer && <div className="text-[12.5px] text-text-tertiary mt-0.5 truncate">{r.customer_name || 'Walk-in'}</div>}
          </td>
          {showRef && <td className={`${cell} font-data text-[12.5px] text-[#515152] truncate`}>{r.ref}</td>}
          {showCustomer && <td className={`${cell} text-[13px] text-[#515152] truncate`}>{r.customer_name || 'Walk-in'}</td>}
          {showBy && <td className={`${cell} text-[13px] text-[#515152] truncate`}>{r.kind === 'tip' ? '→ ' : ''}{r.by_name || '—'}</td>}
          {showBranch && <td className={`${cell} text-[13px] text-[#515152] truncate`}>{r.branch_name}</td>}
          <td className={cell}>
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <span className="text-[13px] text-text-primary whitespace-nowrap">{showRef ? payMethod(r) : ''}</span>
              {tag && <span className={`h-[20px] px-[7px] rounded-md text-[11.5px] font-medium inline-flex items-center whitespace-nowrap ${r.advance ? 'bg-[#EFF6FF] text-[#1D4ED8]' : 'bg-[#F3F4F6] text-[#4B5563]'}`}>{tag}</span>}
            </div>
          </td>
          <td className={`${cell} text-right text-[13px] font-semibold tabular-nums whitespace-nowrap ${r.amount < 0 ? 'text-error' : muted ? 'text-text-tertiary' : ''}`} data-amount>{r.amount < 0 ? `− ${amt(-r.amount)}` : amt(r.amount)}</td>
        </tr>
      );
    });
  }

  // Phone: each payment is a card (customer + amount on top; ref · time + method / tag below).
  const phoneList = (
    <div className={fetching && !loading ? 'opacity-60 transition-opacity' : ''} data-phone-list>
      {loading ? Array.from({ length: 6 }).map((_, i) => <div key={i} className="py-3 border-b border-[#F1F1EF]"><div className="h-10 rounded-sm bg-[#F1F1EF] animate-pulse" /></div>) : rows.map((r) => {
        const w = whenLabel(r.at, today);
        const target = r.kind === 'tip' ? rowTarget('booking', r.ref_id) : rowTarget(r.ref_kind, r.ref_id);
        const tag = payTag(r);
        return (
          <div key={`${r.kind}-${r.id}`} data-pay-id={r.id} role={target ? 'button' : undefined} tabIndex={target ? 0 : undefined} onClick={target ? () => onOpen(target) : undefined}
            className={`py-3 border-b border-[#F1F1EF] min-h-[64px] ${target ? 'cursor-pointer active:bg-[#FAFAF9]' : ''}`}>
            <div className="flex items-baseline justify-between gap-3"><span className="text-[14px] font-medium text-text-primary truncate">{r.customer_name || 'Walk-in'}</span>
              <b className={`text-[14px] tabular-nums whitespace-nowrap ${r.amount < 0 ? 'text-error' : r.kind === 'tip' || r.prepaid ? 'text-text-tertiary' : ''}`}>{r.amount < 0 ? `− ${amt(-r.amount)}` : amt(r.amount)}</b></div>
            <div className="flex items-center justify-between gap-3 mt-1 text-[12.5px] text-text-tertiary"><span className="truncate"><span className="font-data">{r.ref}</span> · {w.day} {w.time}{isOverall ? ` · ${r.branch_name}` : ''}</span>
              <span className="whitespace-nowrap">{payMethod(r)}{tag ? ` · ${tag}` : ''}</span></div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div>
      <div ref={sentinelRef} aria-hidden="true" className="h-px" />
      <div ref={blockRef} className="sticky z-sticky-filter bg-white" style={{ top: stickyTop }}>
        <div className="flex items-center gap-2 pt-3.5 pb-3 flex-wrap">
          <DateNavigator range={range} today={today} onChange={onRange} past max={today} />
          <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Ref # or customer" ariaLabel="Search payments" className="w-full sm:w-[280px]" />
          {isMd && chips}
          {isMd && <span className="sm:ml-auto"><SortMenu sorts={PAY_SORTS} value={sort} onChange={(v) => patch({ sort: v === 'date_desc' ? '' : v })} /></span>}
        </div>
      </div>
      {!isMd && <ScrollRow className="py-2.5" wrapperClassName="py-0">{chips}<span className="sm:ml-auto"><SortMenu sorts={PAY_SORTS} value={sort} onChange={(v) => patch({ sort: v === 'date_desc' ? '' : v })} /></span></ScrollRow>}
      {isSm
        ? <LifecycleStrip segments={cards.segments} stats={cards.stats} selected={selected} onPick={onPickCard} loading={loading} ariaLabel="Totals for the range" gridClass={`grid-cols-2 sm:grid-cols-3 ${stripCols(cards.segments.length)}`} />
        : <SummaryRow segments={cards.segments} stats={cards.stats} selected={selected} onPick={onPickCard} loading={loading} ariaLabel="Totals for the range" />}
      <p className="text-[12px] text-text-tertiary mt-2">Tap a card to filter the list to it. Same numbers as Daily summary for the same day.</p>

      {isDenied(error) ? <EmptyBlock icon="Lock" title="You can't see money figures" hint='Ask an admin to turn on "Can view prices" for your login.' /> : error ? <ErrorBlock error={friendlyError(error, "Couldn't load payments")} onRetry={retry} /> : !isSm ? phoneList : (
        <table className={`w-full border-collapse table-fixed mt-1 ${fetching && !loading ? 'opacity-60 transition-opacity' : ''}`}>
          <colgroup>
            <col style={{ width: isSm ? 150 : undefined }} />
            {showRef && <col style={{ width: 150 }} />}
            {showCustomer && <col />}
            {showBy && <col style={{ width: 120 }} />}
            {showBranch && <col style={{ width: 104 }} />}
            <col style={{ width: isSm ? 230 : 120 }} />
            <col style={{ width: 120 }} />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className={`${th} text-left pl-2`} style={thTop}>Date / time</th>
              {showRef && <th scope="col" className={`${th} text-left`} style={thTop}>Ref #</th>}
              {showCustomer && <th scope="col" className={`${th} text-left`} style={thTop}>Customer</th>}
              {showBy && <th scope="col" className={`${th} text-left`} style={thTop}>Taken by</th>}
              {showBranch && <th scope="col" className={`${th} text-left`} style={thTop}>{wordBranchCap()}</th>}
              <th scope="col" className={`${th} text-left`} style={thTop}>Method</th>
              <th scope="col" className={`${th} text-right pr-3`} style={thTop}>Amount</th>
            </tr>
          </thead>
          <tbody>{body}</tbody>
        </table>
      )}

      {!loading && !error && rows.length === 0 && (anyFilter
        ? <EmptyBlock icon="Banknote" title="No payments match" hint="Try a different search or clear a filter." action={{ label: 'Clear filters', run: clear }} />
        : <EmptyBlock icon="Banknote" title="No payments in this period" hint="Payments, refunds and tips show up here on the day they happened." />)}
      {!loading && !error && <Pager page={page} total={data?.n || 0} onPage={(p) => patch({ p }, { keepPage: true })} noun="payments" />}
      <p className="text-[12.5px] text-text-tertiary leading-relaxed">
        &quot;Taken by&quot; = who recorded the money; tips show who received them. Wallet and prepaid payments are listed but are never money in.
      </p>
    </div>
  );
};

export default PaymentsListPanel;
