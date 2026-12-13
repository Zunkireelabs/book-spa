import { LinkButton } from 'components/base/buttons/link-button';
import React, { useMemo, useRef } from 'react';
import Icon from '../../../../components/AppIcon';
import { outcomes, servicesDelivered, notClosedByService, didntHappen, shortDate, dayRange } from './therapistInnerView';
import { durationText } from 'utils/durationText';
import Amount from './Amount';
import Button from 'components/ui/Button';
import { useRowSelection, selectColumn, selectCell, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

const n0 = (v) => Number(v || 0).toLocaleString('en-IN');
const SEG = { completed: 'bg-primary', notClosed: 'bg-warning', cancelled: 'bg-black/25', noShow: 'bg-[#7C3AED]', upcoming: 'bg-blue-500' };
const Card = ({ title, aside, titleCls = 'text-text-primary', children }) => (
  <div className="bg-surface rounded-spa-lg border border-border">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 pt-3 pb-2"><h3 className={`font-heading font-heading-semibold text-sm ${titleCls}`}>{title}</h3>{aside && <span className="text-caption-2-regular text-text-tertiary">{aside}</span>}</div>
    {children}
  </div>
);
const Foot = ({ children }) => <div className="px-4 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption-2-regular text-text-tertiary border-t border-border/70">{children}</div>;
const Mini = ({ share }) => <div className="h-2 w-16 rounded-full bg-black/[0.07] overflow-hidden"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }} /></div>;
const OUTCOME_CHIP = { cancelled: ['Cancelled', 'bg-black/6 text-text-secondary'], noShow: ['No-show', 'bg-[#7C3AED]/10 text-[#7C3AED]'] };

// The inner page's Services tab (ZNLY-172): built from the Overview's booking lines, so every number equals the Overview and the report.
// Each booking sits in exactly one place: delivered (completed), not closed, didn't happen (cancelled / no-show) or coming up.
const ServicesTab = ({ ov, onRetry, therapistName, range, onNeedsClosing = null }) => {
  const list = ov.data?.bookingList;
  const v = useMemo(() => {
    if (!list) return null;
    const out = outcomes(list);
    return { out, svc: servicesDelivered(list), nc: notClosedByService(out.open), dh: didntHappen(list) };
  }, [list]);
  const svcRef = useRef(null);
  const ncRef = useRef(null);
  const selSvc = useRowSelection(useMemo(() => (v?.svc.rows || []).map((r) => r.name), [v]));
  const selNc = useRowSelection(useMemo(() => (v?.nc.rows || []).map((r) => r.name), [v]));

  if (ov.loading) return <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-28 bg-background rounded-spa-lg animate-pulse" />)}</div>;
  if (ov.error) {
    return (
      <div className="bg-warning/10 border border-warning/30 rounded-spa p-4 flex items-center gap-3">
        <Icon name="AlertCircle" size={18} className="text-warning shrink-0" />
        <p className="font-body text-sm text-text-primary">{ov.error}</p>
        <Button variant="secondary" size="sm" onClick={onRetry} className="ml-auto">Retry</Button>
      </div>
    );
  }
  const period = dayRange(range.fromDate, range.toDate);
  const first = String(therapistName || '').split(' ')[0];
  if (!v || v.out.total === 0) {
    return (
      <div className="p-12 text-center bg-surface rounded-spa-lg border border-border">
        <Icon name="Sparkles" size={32} className="text-text-tertiary mx-auto mb-3" />
        <p className="font-body text-sm text-text-tertiary">No bookings with {first || 'this person'} in {period}.</p>
      </div>
    );
  }

  const { out, svc, nc, dh } = v;
  const cancelled = dh.filter((b) => b.kind === 'cancelled').length;
  const noShows = dh.length - cancelled;
  const legend = [['completed', 'Completed', out.completed], ['notClosed', 'Not closed', out.notClosed], ['cancelled', 'Cancelled', out.cancelled], ['noShow', 'No-show', out.noShow], ...(out.upcoming ? [['upcoming', 'Coming up', out.upcoming]] : [])];
  const s = (n) => (n === 1 ? '' : 's');

  return (
    <div className="space-y-4">
      <Card title={`${out.total} booking${s(out.total)} with ${first}`} aside={`dated ${period} · same split as the Overview`}>
        <div className="px-4 pb-4">
          <div className="flex h-2.5 rounded-full overflow-hidden bg-black/[0.07]">
            {legend.map(([k, , n]) => (n > 0 ? <div key={k} className={SEG[k]} style={{ width: `${(n / out.total) * 100}%` }} /> : null))}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-caption-1-regular text-text-secondary">
            {legend.map(([k, label, n]) => <span key={k}><i className={`inline-block w-2 h-2 rounded-xs mr-1.5 ${SEG[k]}`} />{label} <b className="font-data">{n}</b></span>)}
          </div>
        </div>
      </Card>

      {out.notClosed > 0 && (
        <div className="rounded-spa bg-warning/10 px-3 py-2 text-caption-1-regular text-text-primary leading-snug">
          <span className="text-warning mr-1.5">✦</span>{out.notClosed} of {out.total} bookings {out.notClosed === 1 ? 'was' : 'were'} never closed, so NPR {n0(out.openAtStake)} can't count as sales yet.
        </div>
      )}

      <Card title="Services delivered" aside={svc.rows.length ? `the ${svc.total.done} completed booking${s(svc.total.done)} · sorted by sales` : null}>
        {svc.rows.length === 0 ? <p className="px-4 pb-4 text-sm text-text-tertiary">Nothing completed yet in this period.</p> : (
          <>
            <div className="hidden md:block">
            <BulkBar sel={selSvc} tableRef={svcRef} name="services-delivered" />
            <Table ref={svcRef} {...selSvc.props} disabledBehavior="selection" aria-label="Services delivered" size="sm">
              <TableHeader>
                {selectColumn()}
                <TableColumn id="service" isRowHeader>Service</TableColumn>
                <TableColumn id="done" className="text-end">Done</TableColumn>
                <TableColumn id="avg" className="text-end">Avg price (NPR)</TableColumn>
                <TableColumn id="hours" className="text-end">Hours</TableColumn>
                <TableColumn id="sales" className="text-end">Sales (NPR)</TableColumn>
                <TableColumn id="share" className="text-end w-[22%]">Share</TableColumn>
              </TableHeader>
              <TableBody>
                {svc.rows.map((r) => (
                  <TableRow key={r.name} id={r.name}>
                    {selectCell(r.name)}
                    <TableCell className="text-text-primary">{r.name}</TableCell>
                    <TableCell className="text-end tabular-nums">{r.done}</TableCell>
                    <TableCell className="text-end tabular-nums">{n0(Math.round(r.avg))}</TableCell>
                    <TableCell className="text-end tabular-nums whitespace-nowrap">{durationText(r.minutes)}</TableCell>
                    <TableCell className="text-end tabular-nums"><Amount value={r.sales} owed={r.owed} /></TableCell>
                    <TableCell><div className="flex items-center gap-2 justify-end"><Mini share={r.share} /><span className=" tabular-nums w-9 text-end">{r.pct}%</span></div></TableCell>
                  </TableRow>
                ))}
                <TableRow id="total" isDisabled>
                  <TableCell />
                  <TableCell className="font-semibold">Total</TableCell>
                  <TableCell className="text-end tabular-nums font-semibold">{svc.total.done}</TableCell>
                  <TableCell />
                  <TableCell className="text-end tabular-nums font-semibold whitespace-nowrap">{durationText(svc.total.minutes)}</TableCell>
                  <TableCell className="text-end tabular-nums font-semibold">{n0(svc.total.sales)}</TableCell>
                  <TableCell className="text-end tabular-nums font-semibold">100%</TableCell>
                </TableRow>
              </TableBody>
            </Table>
            </div>
            <div className="md:hidden border-t border-border divide-y divide-border/60">
              {svc.rows.map((r) => (
                <div key={r.name} className="px-4 py-2.5">
                  <div className="flex items-start justify-between gap-2"><span className="text-body-2-medium text-text-primary">{r.name}</span><span className="font-data tabular-nums text-body-2-regular whitespace-nowrap pr-10"><Amount value={r.sales} owed={r.owed} /></span></div>
                  <div className="mt-0.5 text-caption-2-regular text-text-tertiary">{r.done} done · avg {n0(Math.round(r.avg))} · {durationText(r.minutes)} · {r.pct}%</div>
                </div>
              ))}
              <div className="px-4 py-2.5 flex items-start justify-between gap-2 text-body-2-semibold"><span>Total · {svc.total.done} done · {durationText(svc.total.minutes)}</span><span className="font-data tabular-nums pr-10">{n0(svc.total.sales)}</span></div>
            </div>
          </>
        )}
        <Foot>
          <span>Sales = completed bookings at their final price, paid or not (same as the Overview and the report)</span>
          <span>Hours = the booked length of each completed service</span>
          <span>Avg price = sales ÷ done</span>
        </Foot>
      </Card>

      {(nc.rows.length > 0 || dh.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-[1.9fr_1fr] gap-4 items-start">
          {nc.rows.length > 0 && (
            <Card title="Not closed yet" titleCls="text-warning" aside={`${nc.bookings} booking${s(nc.bookings)} · NPR ${n0(nc.total)} at stake`}>
              <div className="hidden md:block">
              <BulkBar sel={selNc} tableRef={ncRef} name="not-closed-yet" />
              <Table ref={ncRef} {...selNc.props} disabledBehavior="selection" aria-label="Not closed yet" size="sm">
                <TableHeader>
                  {selectColumn()}
                  <TableColumn id="service" isRowHeader>Service</TableColumn>
                  <TableColumn id="bookings" className="text-end">Bookings</TableColumn>
                  <TableColumn id="dates">Dates</TableColumn>
                  <TableColumn id="stake" className="text-end">At stake (NPR)</TableColumn>
                </TableHeader>
                <TableBody>
                  {nc.rows.map((r) => (
                    <TableRow key={r.name} id={r.name} className="align-top">
                      {selectCell(r.name)}
                      <TableCell className="text-text-primary">{r.name}</TableCell>
                      <TableCell className="text-end tabular-nums">{r.bookings}</TableCell>
                      <TableCell className=" text-text-secondary">{r.dates}</TableCell>
                      <TableCell className="text-end tabular-nums">{n0(r.atStake)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow id="total" isDisabled>
                    <TableCell />
                    <TableCell className="font-semibold">Total</TableCell>
                    <TableCell className="text-end tabular-nums font-semibold">{nc.bookings}</TableCell>
                    <TableCell />
                    <TableCell className="text-end tabular-nums font-semibold">{n0(nc.total)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
              </div>
              <div className="md:hidden border-t border-border divide-y divide-border/60">
                {nc.rows.map((r) => (
                  <div key={r.name} className="px-4 py-2.5">
                    <div className="flex items-start justify-between gap-2"><span className="text-body-2-medium text-text-primary">{r.name}</span><span className="font-data tabular-nums text-body-2-regular whitespace-nowrap">{n0(r.atStake)}</span></div>
                    <div className="mt-0.5 text-caption-2-regular text-text-tertiary">{r.bookings} booking{s(r.bookings)} · {r.dates}</div>
                  </div>
                ))}
                <div className="px-4 py-2.5 flex items-start justify-between gap-2 text-body-2-semibold"><span>Total · {nc.bookings} bookings</span><span className="font-data tabular-nums">{n0(nc.total)}</span></div>
              </div>
              <Foot>
                <span>"Not closed" = the time has passed, but nobody marked it completed or no-show. At stake = price − payments, the same rule as Needs closing.</span>
                {onNeedsClosing && <LinkButton type="button" onClick={onNeedsClosing} className="ml-auto" variant="primary" size="small">Close them in Needs closing →</LinkButton>}
              </Foot>
            </Card>
          )}
          {dh.length > 0 && (
            <Card title="Didn't happen" aside={`${cancelled} cancelled · ${noShows} no-show${s(noShows)}`}>
              <div className="border-t border-border divide-y divide-border/60 text-caption-1-regular">
                {dh.map((b, i) => (
                  <div key={i} className="px-4 py-2 flex items-center gap-3">
                    <span className="text-text-primary min-w-0 truncate">{b.service}</span>
                    <span className="ml-auto font-data text-caption-2-regular text-text-secondary whitespace-nowrap">{shortDate(b.date)} {b.start}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${OUTCOME_CHIP[b.kind][1]}`}>{OUTCOME_CHIP[b.kind][0]}</span>
                  </div>
                ))}
              </div>
              <Foot><span>Cancelled = called off ahead (grey). No-show = the customer didn't come (violet). Neither earns sales.</span></Foot>
            </Card>
          )}
        </div>
      )}

      {out.coming.length > 0 && (
        <Card title="Coming up" aside={`${out.coming.length} booking${s(out.coming.length)} not started yet`}>
          <div className="border-t border-border divide-y divide-border/60 text-caption-1-regular">
            {out.coming.map((b, i) => (
              <div key={i} className="px-4 py-2 flex items-center gap-3">
                <span className="text-text-primary min-w-0 truncate">{b.service}</span>
                <span className="ml-auto font-data text-caption-2-regular text-text-secondary whitespace-nowrap">{shortDate(b.date)} {b.start}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
};

export default ServicesTab;
