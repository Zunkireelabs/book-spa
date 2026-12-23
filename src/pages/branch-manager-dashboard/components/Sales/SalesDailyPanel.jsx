import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Button from 'components/ui/Button';
import { nepalToday } from '../../../../utils/nepalTime';
import { friendlyError } from '../../../../utils/friendlyError';
import { makeRange, addDays } from '../../../../utils/bookingsList';
import { formatClockIso } from '../../../../utils/clockTime';
import { useUse24h } from '../../../../hooks/useUse24h';
import { useAutoRefresh } from '../../../../hooks/useAutoRefresh';
import { fetchSalesDay } from '../../../../services/api';
import { isDenied, amt, money, signedAmt, soldTable, methodTable, prepaidSplit, bridgeTerms, closedInfo, dailyStats, dailyCsv, DAILY_SEGMENTS } from '../../../../services/salesView';
import { LifecycleStrip, EmptyBlock, ErrorBlock, csvDownload, longDate, useMinWidth } from '../Area/listKit';
import ScrollRow from '../../../../components/ui/ScrollRow';
import DateNavigator from '../Bookings/DateNavigator';
import DailyClosingPanel from '../DailyClosingPanel';
import { useRpcList } from './useRangeList';
import { useRowSelection, selectColumn, selectCell, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

// Sales > Daily summary: one day, one RPC (get_sales_day). Left = what was sold (earned, = Business health); right = how it was paid (money in, = the Close card).
// The day lives in the URL (?d=), never in the future. The previous day is fetched in idle time so the ‹ arrow is instant.
const Box = ({ title, aside, children }) => (
  <section className="border border-border rounded-xl overflow-hidden [&_tbody_tr]:h-9">
    <h3 className="text-body-semibold px-4 h-[52px] border-b border-[#EEF0F1] flex items-center justify-between gap-2">{title}{aside}</h3>
    {children}
  </section>
);

const DEFS = [
  ['Total sales', 'Completed bills at their final price minus refunds on them, plus the money kept on no-shows and late cancellations, plus products. Same as Business health.'],
  ['Prepaid sold', 'Vouchers, packages and memberships sold. They count as sales when they are used.'],
  ['Money in', 'Money received by cash, card, QR or other, minus refunds paid, on the day it happened. Same as the Close card.'],
  ['Tips', "The staff's money. Never in sales or money in."],
];

// Phone: two-column rows (label | amount), no 4-column table.
const PLine = ({ label, value, strong = false, tone = '', sub = '', head = false }) => (head
  ? <p className="pt-3 pb-1 text-caption-1-medium text-text-tertiary">{label}</p>
  : (
    <div className={`flex items-baseline justify-between gap-3 min-h-[40px] py-2 border-b border-[#F1F1EF] last:border-b-0 text-body-2-regular ${strong ? 'font-semibold bg-[#FAFAF9] -mx-4 px-4' : ''}`}>
      <span className="min-w-0">{label}{sub && <span className="block text-caption-2-regular text-text-tertiary">{sub}</span>}</span>
      <span className={`tabular-nums whitespace-nowrap ${tone}`}>{value}</span>
    </div>
  ));

const SalesDailyPanel = ({ branchIds, branchId, isOverall, branches, onLead, registerExport, setExtra }) => {
  const isSm = useMinWidth(640);
  const [use24h] = useUse24h();
  const today = nepalToday();
  const [sp, setSp] = useSearchParams();
  const asked = sp.get('d');
  const day = /^\d{4}-\d{2}-\d{2}$/.test(asked || '') && asked <= today ? asked : today;
  const setDay = useCallback((d) => {
    const next = new URLSearchParams(sp);
    if (!d || d === today) next.delete('d'); else next.set('d', d);
    setSp(next, { replace: true });
  }, [sp, setSp, today]);
  const [showEmpty, setShowEmpty] = useState(false);
  const [closing, setClosing] = useState(false);

  const params = useMemo(() => ({ branchIds, day }), [branchIds, day]);
  const { data, error, fetching, loading, retry } = useRpcList(fetchSalesDay, params, branchIds.length > 0);
  useAutoRefresh(retry, { intervalMs: 60000, enabled: day === today });

  // ‹ should be instant: warm the previous day while the browser is idle.
  useEffect(() => {
    if (!data || !branchIds.length) return undefined;
    const run = () => fetchSalesDay({ branchIds, day: addDays(day, -1) });
    const id = typeof requestIdleCallback === 'function' ? requestIdleCallback(run) : setTimeout(run, 400);
    return () => (typeof cancelIdleCallback === 'function' ? cancelIdleCallback(id) : clearTimeout(id));
  }, [data, branchIds, day]);

  const sold = useMemo(() => soldTable(data, showEmpty), [data, showEmpty]);
  const methods = useMemo(() => methodTable(data), [data]);
  const closed = useMemo(() => closedInfo(data), [data]);
  const terms = useMemo(() => bridgeTerms(data), [data]);
  const stats = useMemo(() => dailyStats(data, closed), [data, closed]);
  const split = prepaidSplit(data);
  const soldRef = useRef(null);
  const paidRef = useRef(null);
  const selSold = useRowSelection(useMemo(() => [...sold.rows, ...sold.prepaidRows].map((l) => l.key), [sold]));
  const selPaid = useRowSelection(useMemo(() => methods.rows.map((r) => r.mode), [methods]));
  const nothing = !loading && !error && sold.nothing;

  // Header: lead sentence, Print / Export / Close the day.
  useEffect(() => {
    if (!data) { onLead(' '); return; }
    onLead(longDate(day));
  }, [data, day, onLead]);
  useEffect(() => () => onLead(' '), [onLead]);
  useEffect(() => {
    setExtra({ print: () => window.print(), closeDay: !isOverall && data && !closed ? () => setClosing((c) => !c) : null });
    return () => setExtra(null);
  }, [setExtra, isOverall, data, closed]);
  useEffect(() => {
    registerExport({ run: () => { const c = dailyCsv(data, day); csvDownload(`sales-daily-${day}.csv`, c.head, c.rows); }, disabled: !data || nothing });
    return () => registerExport(null);
  }, [registerExport, data, day, nothing]);

  return (
    <div id="sales-daily-print">
      <style>{'@media print { body * { visibility: hidden !important; } #sales-daily-print, #sales-daily-print * { visibility: visible !important; } #sales-daily-print { position: absolute; left: 0; top: 0; width: 100%; background: #fff; padding-top: 0 !important; } .no-print { display: none !important; } }'}</style>
      <div className="hidden print:block mb-4" data-print-title>
        <h1 className="text-[18px] font-semibold">Daily summary · {longDate(day)}</h1>
        <p className="text-caption-1-regular text-[#515152]">{isOverall ? 'All branches' : (branches || []).find((b) => b.id === branchId)?.name || ''}{closed ? ` · Closed at ${formatClockIso(closed.closedAt, use24h)}${closed.by ? ` by ${closed.by}` : ''}` : ''}</p>
      </div>
      {/* Same toolbar row as the other Sales tabs: one scrolling row on phone, inline on md+. */}
      <ScrollRow className="no-print md:flex-wrap md:gap-3" gap="gap-3" wrapperClassName="no-print">
        <DateNavigator range={makeRange('day', day)} today={today} onChange={(r) => setDay(r.from)} dayOnly max={today} />
        {closed && <span className="text-caption-1-regular text-text-tertiary">Closed at {formatClockIso(closed.closedAt, use24h)}{closed.by ? ` by ${closed.by}` : ''}</span>}
      </ScrollRow>

      {closing && !isOverall && <div className="no-print mt-4"><DailyClosingPanel branchId={branchId} date={day} /></div>}

      {isDenied(error) ? <EmptyBlock icon="Lock" title="You can't see money figures" hint='Ask an admin to turn on "Can view prices" for your login.' /> : error ? <ErrorBlock error={friendlyError(error, "Couldn't load sales")} onRetry={retry} /> : (
        <div className={fetching && data ? 'opacity-60 transition-opacity' : ''}>
          <LifecycleStrip segments={DAILY_SEGMENTS} stats={stats} loading={loading} onPick={() => {}} ariaLabel="Totals for the day" gridClass="grid-cols-2 sm:grid-cols-3" />
          {!loading && !nothing && (
            <>
              <p className="mt-3 rounded-lg bg-[#F7F7F5] px-3 py-2.5 text-caption-1-regular text-[#515152] leading-relaxed" data-bridge>
                Why sales and money in differ:{' '}
                {terms.map((t, i) => <span key={t.label}>{i > 0 ? ' ' : ' '}{t.sign && <>{t.sign} </>}<b className="tabular-nums font-semibold text-text-primary">{t.value}</b> {t.label}</span>)}
                {' '}= <b className="tabular-nums font-semibold text-text-primary">{amt(data?.taken)}</b> money in.{' '}
                <Link to={{ search: '?view=business-health' }} className="text-primary font-medium whitespace-nowrap no-print">Open Business health →</Link>
              </p>
              <details className="no-print mt-2 text-caption-1-regular text-[#515152]">
                <summary className="cursor-pointer text-text-tertiary w-fit">What do these numbers mean?</summary>
                <dl className="mt-2 grid grid-cols-[130px_1fr] gap-x-4 gap-y-1.5 leading-snug">
                  {DEFS.map(([k, v]) => <React.Fragment key={k}><dt className="font-semibold text-text-primary">{k}</dt><dd>{v}</dd></React.Fragment>)}
                </dl>
              </details>
            </>
          )}
          {nothing && <EmptyBlock icon="Receipt" title={`Nothing sold on ${longDate(day)}`} hint="No sales, payments or refunds were recorded." action={day !== today ? { label: 'Go to today', run: () => setDay(today) } : null} />}
          {!nothing && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
              <Box title="What you sold" aside={sold.hidden > 0 || showEmpty ? <Button variant="ghost" size="xs" onClick={() => setShowEmpty((v) => !v)} className="no-print text-caption-1-medium! text-text-secondary!">{showEmpty ? 'Hide empty lines' : `Show empty lines (${sold.hidden})`}</Button> : null}>
                {loading ? <div className="p-4 space-y-2">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-8 rounded-sm bg-[#F1F1EF] animate-pulse" />)}</div> : !isSm ? (
                  <div className="px-4 pb-1" data-phone-sold>
                    {sold.rows.map((l) => <PLine key={l.key} label={`${l.label} · ${l.qty}`} value={amt(l.gross)} tone={l.empty ? 'text-[#B4B4BA]' : ''} />)}
                    {sold.refund > 0 && <PLine label={`Refunds on these sales${sold.refundQty ? ` · ${sold.refundQty}` : ''}`} value={`− ${amt(sold.refund)}`} tone="text-error" />}
                    <PLine strong label={`Total sales · ${sold.qty}`} value={amt(sold.total)} />
                    <PLine head label="Prepaid sold · not sales until used" />
                    {sold.prepaidRows.map((l) => <PLine key={l.key} label={`${l.label} · ${l.qty}${l.free_qty > 0 ? ` (${l.free_qty} free)` : ''}`} value={amt(l.amount)} tone={l.empty ? 'text-[#B4B4BA]' : ''} />)}
                    <PLine strong label={`Prepaid sold · ${sold.prepaidQty}`} value={amt(sold.prepaidTotal)} />
                  </div>
                ) : (
                  <><BulkBar sel={selSold} tableRef={soldRef} name="sales-sold" />
                  <Table ref={soldRef} {...selSold.props} disabledBehavior="selection" aria-label="What you sold" size="sm">
                    <TableHeader>
                      {selectColumn()}
                      <TableColumn id="item" isRowHeader>Item</TableColumn>
                      <TableColumn id="qty" className="text-end">Items</TableColumn>
                      <TableColumn id="refunded" className="text-end">Refunded</TableColumn>
                      <TableColumn id="amount" className="text-end">Amount</TableColumn>
                    </TableHeader>
                    <TableBody>
                      {sold.rows.map((l) => (
                        <TableRow key={l.key} id={l.key} data-line={l.key} className={l.empty ? 'text-text-tertiary' : ''}>
                          {selectCell(l.label)}
                          <TableCell>{l.label}</TableCell><TableCell className="text-end tabular-nums">{l.qty}</TableCell><TableCell className="text-end tabular-nums">{l.refund_qty}</TableCell><TableCell className="text-end tabular-nums">{amt(l.gross)}</TableCell>
                        </TableRow>
                      ))}
                      {sold.refund > 0 && <TableRow id="refunds" data-line="refunds" isDisabled><TableCell /><TableCell>Refunds on these sales</TableCell><TableCell /><TableCell /><TableCell className="text-end tabular-nums text-error">− {amt(sold.refund)}</TableCell></TableRow>}
                      <TableRow id="total" className="bg-background-secondary-default font-semibold" data-line="total" isDisabled><TableCell /><TableCell>Total sales</TableCell><TableCell className="text-end tabular-nums">{sold.qty}</TableCell><TableCell className="text-end tabular-nums">{sold.refundQty}</TableCell><TableCell className="text-end tabular-nums">{amt(sold.total)}</TableCell></TableRow>
                      <TableRow id="prepaid-head" isDisabled><TableCell /><TableCell colSpan={4} className="text-text-tertiary pt-3">Prepaid sold <span className="font-normal">· not sales until used</span></TableCell></TableRow>
                      {sold.prepaidRows.map((l) => (
                        <TableRow key={l.key} id={l.key} data-line={l.key} className={l.empty ? 'text-text-tertiary' : ''}>
                          {selectCell(l.label)}
                          <TableCell>{l.label}{l.free_qty > 0 && <span className=" text-text-tertiary"> ({l.free_qty} free, NPR 0)</span>}</TableCell><TableCell className="text-end tabular-nums">{l.qty}</TableCell><TableCell className="text-end tabular-nums">0</TableCell><TableCell className="text-end tabular-nums">{amt(l.amount)}</TableCell>
                        </TableRow>
                      ))}
                      <TableRow id="prepaid-total" className="bg-background-secondary-default font-semibold" data-line="prepaid-total" isDisabled><TableCell /><TableCell>Prepaid sold</TableCell><TableCell className="text-end tabular-nums">{sold.prepaidQty}</TableCell><TableCell className="text-end tabular-nums">0</TableCell><TableCell className="text-end tabular-nums">{amt(sold.prepaidTotal)}</TableCell></TableRow>
                    </TableBody>
                  </Table></>
                )}
              </Box>

              <Box title="How it was paid" aside={<span className="text-caption-1-medium text-text-secondary">by method</span>}>
                {loading ? <div className="p-4 space-y-2">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-8 rounded-sm bg-[#F1F1EF] animate-pulse" />)}</div> : !isSm ? (
                  <div className="px-4 pb-1" data-phone-paid>
                    {methods.rows.length === 0 && <PLine label="No money taken." value="" />}
                    {methods.rows.map((r) => <PLine key={r.mode} label={r.label} sub={r.refunds ? `after − ${amt(r.refunds)} refunds` : ''} value={amt(r.net)} />)}
                    <PLine strong label="Money in" value={amt(methods.taken)} />
                    <PLine label="Paid from prepaid" sub={split || 'not money in'} value={amt(data?.paid_from_prepaid?.total)} tone="text-text-tertiary" />
                    <PLine label="Tips recorded" sub="staff's money, not in totals" value={amt(data?.tips?.amount)} tone="text-text-tertiary" />
                    <p className="py-3 text-caption-1-regular text-text-tertiary" data-cash-expected>Cash to have in the till: <b className="text-text-primary tabular-nums">{money(data?.cash_expected)}</b></p>
                    {closed?.changed ? <p className="pb-3 text-caption-1-regular text-text-tertiary">Changed after close: {signedAmt(closed.changed)}</p> : null}
                  </div>
                ) : (
                  <>
                    <BulkBar sel={selPaid} tableRef={paidRef} name="sales-paid-by-method" />
                    <Table ref={paidRef} {...selPaid.props} disabledBehavior="selection" aria-label="How it was paid" size="sm">
                      <TableHeader>
                        {selectColumn()}
                        <TableColumn id="method" isRowHeader>Method</TableColumn>
                        <TableColumn id="collected" className="text-end">Collected</TableColumn>
                        <TableColumn id="refunds" className="text-end">Refunds paid</TableColumn>
                        <TableColumn id="net" className="text-end">Net</TableColumn>
                      </TableHeader>
                      <TableBody>
                        {methods.rows.length === 0 && <TableRow id="none" isDisabled><TableCell /><TableCell colSpan={4} className="text-text-tertiary">No money taken.</TableCell></TableRow>}
                        {methods.rows.map((r) => (
                          <TableRow key={r.mode} id={r.mode} data-method={r.mode}>{selectCell(r.label)}<TableCell>{r.label}</TableCell><TableCell className="text-end tabular-nums">{amt(r.collected)}</TableCell>
                            <TableCell className={`text-end tabular-nums ${r.refunds ? 'text-error' : ''}`}>{r.refunds ? `− ${amt(r.refunds)}` : amt(0)}</TableCell><TableCell className="text-end tabular-nums">{amt(r.net)}</TableCell></TableRow>
                        ))}
                        <TableRow id="money-in" className="bg-background-secondary-default font-semibold" data-line="money-in" isDisabled><TableCell /><TableCell>Money in</TableCell><TableCell className="text-end tabular-nums">{amt(methods.moneyIn)}</TableCell>
                          <TableCell className={`text-end tabular-nums ${methods.refunds ? 'text-error' : ''}`}>{methods.refunds ? `− ${amt(methods.refunds)}` : amt(0)}</TableCell><TableCell className="text-end tabular-nums">{amt(methods.taken)}</TableCell></TableRow>
                        <TableRow id="from-prepaid" data-line="from-prepaid" className="" isDisabled><TableCell /><TableCell>Paid from prepaid{split && <div className=" text-text-tertiary">{split}</div>}</TableCell><TableCell className="text-end tabular-nums">{amt(data?.paid_from_prepaid?.total)}</TableCell><TableCell /><TableCell className="text-end tabular-nums text-text-tertiary">not money in</TableCell></TableRow>
                        <TableRow id="tips" data-line="tips" className="" isDisabled><TableCell /><TableCell>Tips recorded <span className=" text-text-tertiary">(staff&apos;s money)</span></TableCell><TableCell className="text-end tabular-nums">{amt(data?.tips?.amount)}</TableCell><TableCell /><TableCell className="text-end tabular-nums text-text-tertiary">not in totals</TableCell></TableRow>
                      </TableBody>
                    </Table>
                    <p className="px-4 py-3 border-t border-[#EEF0F1] text-caption-1-regular text-text-tertiary" data-cash-expected>Cash to have in the till: <b className="text-text-primary tabular-nums">{money(data?.cash_expected)}</b> (+ tips handed in cash, if any)</p>
                    {closed?.changed ? <p className="px-4 pb-3 text-caption-1-regular text-text-tertiary">Changed after close: {signedAmt(closed.changed)}</p> : null}
                  </>
                )}
              </Box>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default SalesDailyPanel;
