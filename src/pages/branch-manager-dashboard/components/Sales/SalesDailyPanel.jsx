import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { nepalToday } from '../../../../utils/nepalTime';
import { friendlyError } from '../../../../utils/friendlyError';
import { makeRange, addDays } from '../../../../utils/bookingsList';
import { formatClockIso } from '../../../../utils/clockTime';
import { useUse24h } from '../../../../hooks/useUse24h';
import { useAutoRefresh } from '../../../../hooks/useAutoRefresh';
import { fetchSalesDay } from '../../../../services/api';
import { isDenied, amt, money, signedAmt, soldTable, methodTable, prepaidSplit, bridgeTerms, closedInfo, dailyStats, dailyCsv, DAILY_SEGMENTS } from '../../../../services/salesView';
import { LifecycleStrip, EmptyBlock, ErrorBlock, csvDownload, longDate, useMinWidth } from '../Area/listKit';
import DateNavigator from '../Bookings/DateNavigator';
import DailyClosingPanel from '../DailyClosingPanel';
import { useRpcList } from './useRangeList';

// Sales > Daily summary: one day, one RPC (get_sales_day). Left = what was sold (earned, = Business health); right = how it was paid (money in, = the Close card).
// The day lives in the URL (?d=), never in the future. The previous day is fetched in idle time so the ‹ arrow is instant.
const TH = 'h-[34px] text-[12px] font-medium whitespace-nowrap border-b border-border bg-[#FAFAF9] text-text-tertiary';
const TD = 'h-[40px] border-b border-[#F1F1EF] text-[13px] tabular-nums';
const Box = ({ title, aside, children }) => (
  <section className="border border-border rounded-xl overflow-hidden">
    <h3 className="text-[14px] font-semibold px-4 py-3 border-b border-[#EEF0F1] flex items-center justify-between gap-2">{title}{aside}</h3>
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
  ? <p className="pt-3 pb-1 text-[12px] font-medium text-text-tertiary">{label}</p>
  : (
    <div className={`flex items-baseline justify-between gap-3 min-h-[40px] py-2 border-b border-[#F1F1EF] last:border-b-0 text-[13px] ${strong ? 'font-semibold bg-[#FAFAF9] -mx-4 px-4' : ''}`}>
      <span className="min-w-0">{label}{sub && <span className="block text-[11.5px] font-normal text-text-tertiary">{sub}</span>}</span>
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
    <div id="sales-daily-print" className="pt-[18px]">
      <style>{'@media print { body * { visibility: hidden !important; } #sales-daily-print, #sales-daily-print * { visibility: visible !important; } #sales-daily-print { position: absolute; left: 0; top: 0; width: 100%; background: #fff; padding-top: 0 !important; } .no-print { display: none !important; } }'}</style>
      <div className="hidden print:block mb-4" data-print-title>
        <h1 className="text-[18px] font-semibold">Daily summary · {longDate(day)}</h1>
        <p className="text-[12px] text-[#515152]">{isOverall ? 'All branches' : (branches || []).find((b) => b.id === branchId)?.name || ''}{closed ? ` · Closed at ${formatClockIso(closed.closedAt, use24h)}${closed.by ? ` by ${closed.by}` : ''}` : ''}</p>
      </div>
      <div className="no-print flex items-center gap-3 flex-wrap">
        <DateNavigator range={makeRange('day', day)} today={today} onChange={(r) => setDay(r.from)} dayOnly max={today} />
        {closed && <span className="text-[12.5px] text-text-tertiary">Closed at {formatClockIso(closed.closedAt, use24h)}{closed.by ? ` by ${closed.by}` : ''}</span>}
      </div>

      {closing && !isOverall && <div className="no-print mt-4"><DailyClosingPanel branchId={branchId} date={day} /></div>}

      {isDenied(error) ? <EmptyBlock icon="Lock" title="You can't see money figures" hint='Ask an admin to turn on "Can view prices" for your login.' /> : error ? <ErrorBlock error={friendlyError(error, "Couldn't load sales")} onRetry={retry} /> : (
        <div className={fetching && data ? 'opacity-60 transition-opacity' : ''}>
          <LifecycleStrip segments={DAILY_SEGMENTS} stats={stats} loading={loading} onPick={() => {}} ariaLabel="Totals for the day" gridClass="grid-cols-2 sm:grid-cols-3" />
          {!loading && !nothing && (
            <>
              <p className="mt-3 rounded-lg bg-[#F7F7F5] px-3 py-2.5 text-[12.5px] text-[#515152] leading-relaxed" data-bridge>
                Why sales and money in differ:{' '}
                {terms.map((t, i) => <span key={t.label}>{i > 0 ? ' ' : ' '}{t.sign && <>{t.sign} </>}<b className="tabular-nums font-semibold text-text-primary">{t.value}</b> {t.label}</span>)}
                {' '}= <b className="tabular-nums font-semibold text-text-primary">{amt(data?.taken)}</b> money in.{' '}
                <Link to={{ search: '?view=business-health' }} className="text-primary font-medium whitespace-nowrap no-print">Open Business health →</Link>
              </p>
              <details className="no-print mt-2 text-[12.5px] text-[#515152]">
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
              <Box title="What you sold" aside={sold.hidden > 0 || showEmpty ? <button type="button" onClick={() => setShowEmpty((v) => !v)} className="no-print text-[12px] font-normal text-text-tertiary hover:text-text-primary">{showEmpty ? 'Hide empty lines' : `Show empty lines (${sold.hidden})`}</button> : null}>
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
                  <table className="w-full border-collapse">
                    <thead><tr><th className={`${TH} text-left pl-4`}>Item</th><th className={`${TH} text-right`}>Items</th><th className={`${TH} text-right`}>Refunded</th><th className={`${TH} text-right pr-4`}>Amount</th></tr></thead>
                    <tbody>
                      {sold.rows.map((l) => (
                        <tr key={l.key} data-line={l.key} className={l.empty ? 'text-[#B4B4BA]' : ''}>
                          <td className={`${TD} pl-4`}>{l.label}</td><td className={`${TD} text-right`}>{l.qty}</td><td className={`${TD} text-right`}>{l.refund_qty}</td><td className={`${TD} text-right pr-4`}>{amt(l.gross)}</td>
                        </tr>
                      ))}
                      {sold.refund > 0 && <tr data-line="refunds"><td className={`${TD} pl-4`}>Refunds on these sales</td><td className={TD} /><td className={TD} /><td className={`${TD} text-right pr-4 text-error`}>− {amt(sold.refund)}</td></tr>}
                      <tr className="bg-[#FAFAF9] font-semibold" data-line="total"><td className={`${TD} pl-4 border-b-0`}>Total sales</td><td className={`${TD} text-right border-b-0`}>{sold.qty}</td><td className={`${TD} text-right border-b-0`}>{sold.refundQty}</td><td className={`${TD} text-right pr-4 border-b-0`}>{amt(sold.total)}</td></tr>
                      <tr><th colSpan={4} className={`${TH} text-left pl-4 pt-3 border-t border-border`}>Prepaid sold <span className="font-normal">· not sales until used</span></th></tr>
                      {sold.prepaidRows.map((l) => (
                        <tr key={l.key} data-line={l.key} className={l.empty ? 'text-[#B4B4BA]' : ''}>
                          <td className={`${TD} pl-4`}>{l.label}{l.free_qty > 0 && <span className="text-[11.5px] text-text-tertiary"> ({l.free_qty} free, NPR 0)</span>}</td><td className={`${TD} text-right`}>{l.qty}</td><td className={`${TD} text-right`}>0</td><td className={`${TD} text-right pr-4`}>{amt(l.amount)}</td>
                        </tr>
                      ))}
                      <tr className="bg-[#FAFAF9] font-semibold" data-line="prepaid-total"><td className={`${TD} pl-4 border-b-0`}>Prepaid sold</td><td className={`${TD} text-right border-b-0`}>{sold.prepaidQty}</td><td className={`${TD} text-right border-b-0`}>0</td><td className={`${TD} text-right pr-4 border-b-0`}>{amt(sold.prepaidTotal)}</td></tr>
                    </tbody>
                  </table>
                )}
              </Box>

              <Box title="How it was paid" aside={<span className="text-[12px] font-normal text-text-tertiary">by method</span>}>
                {loading ? <div className="p-4 space-y-2">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-8 rounded-sm bg-[#F1F1EF] animate-pulse" />)}</div> : !isSm ? (
                  <div className="px-4 pb-1" data-phone-paid>
                    {methods.rows.length === 0 && <PLine label="No money taken." value="" />}
                    {methods.rows.map((r) => <PLine key={r.mode} label={r.label} sub={r.refunds ? `after − ${amt(r.refunds)} refunds` : ''} value={amt(r.net)} />)}
                    <PLine strong label="Money in" value={amt(methods.taken)} />
                    <PLine label="Paid from prepaid" sub={split || 'not money in'} value={amt(data?.paid_from_prepaid?.total)} tone="text-text-tertiary" />
                    <PLine label="Tips recorded" sub="staff's money, not in totals" value={amt(data?.tips?.amount)} tone="text-text-tertiary" />
                    <p className="py-3 text-[12px] text-text-tertiary" data-cash-expected>Cash to have in the till: <b className="text-text-primary tabular-nums">{money(data?.cash_expected)}</b></p>
                    {closed?.changed ? <p className="pb-3 text-[12px] text-text-tertiary">Changed after close: {signedAmt(closed.changed)}</p> : null}
                  </div>
                ) : (
                  <>
                    <table className="w-full border-collapse">
                      <thead><tr><th className={`${TH} text-left pl-4`}>Method</th><th className={`${TH} text-right`}>Collected</th><th className={`${TH} text-right`}>Refunds paid</th><th className={`${TH} text-right pr-4`}>Net</th></tr></thead>
                      <tbody>
                        {methods.rows.length === 0 && <tr><td colSpan={4} className={`${TD} pl-4 text-text-tertiary`}>No money taken.</td></tr>}
                        {methods.rows.map((r) => (
                          <tr key={r.mode} data-method={r.mode}><td className={`${TD} pl-4`}>{r.label}</td><td className={`${TD} text-right`}>{amt(r.collected)}</td>
                            <td className={`${TD} text-right ${r.refunds ? 'text-error' : ''}`}>{r.refunds ? `− ${amt(r.refunds)}` : amt(0)}</td><td className={`${TD} text-right pr-4`}>{amt(r.net)}</td></tr>
                        ))}
                        <tr className="bg-[#FAFAF9] font-semibold" data-line="money-in"><td className={`${TD} pl-4`}>Money in</td><td className={`${TD} text-right`}>{amt(methods.moneyIn)}</td>
                          <td className={`${TD} text-right ${methods.refunds ? 'text-error' : ''}`}>{methods.refunds ? `− ${amt(methods.refunds)}` : amt(0)}</td><td className={`${TD} text-right pr-4`}>{amt(methods.taken)}</td></tr>
                        <tr data-line="from-prepaid" className="text-[#515152]"><td className={`${TD} pl-4 h-[52px]`}>Paid from prepaid{split && <div className="text-[11.5px] text-text-tertiary">{split}</div>}</td><td className={`${TD} text-right`}>{amt(data?.paid_from_prepaid?.total)}</td><td className={TD} /><td className={`${TD} text-right pr-4 text-text-tertiary`}>not money in</td></tr>
                        <tr data-line="tips" className="text-[#515152]"><td className={`${TD} pl-4 border-b-0`}>Tips recorded <span className="text-[11.5px] text-text-tertiary">(staff&apos;s money)</span></td><td className={`${TD} text-right border-b-0`}>{amt(data?.tips?.amount)}</td><td className={`${TD} border-b-0`} /><td className={`${TD} text-right pr-4 border-b-0 text-text-tertiary`}>not in totals</td></tr>
                      </tbody>
                    </table>
                    <p className="px-4 py-3 border-t border-[#EEF0F1] text-[12px] text-text-tertiary" data-cash-expected>Cash to have in the till: <b className="text-text-primary tabular-nums">{money(data?.cash_expected)}</b> (+ tips handed in cash, if any)</p>
                    {closed?.changed ? <p className="px-4 pb-3 text-[12px] text-text-tertiary">Changed after close: {signedAmt(closed.changed)}</p> : null}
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
