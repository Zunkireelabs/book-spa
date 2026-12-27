import React, { useCallback, useEffect, useState } from 'react';
import { useToast } from '../branch-manager-dashboard/components/Area/listKit';
import { LinkButton } from 'components/base/buttons/link-button';
import { nameWithTailDigits } from '../../services/dataMasking';
import { UNLINKED_LOGIN_MESSAGE } from '../../services/dataMasking';
import Button from '../../components/ui/Button';
import { Card, SuggestionsCard, clock12, npr } from './dashKit';
import { DashPanels } from './DashboardPanels';
import { fetchAttendancePunches, punchIn, punchOut } from '../../services/api';
import { dayStatus, dayMeta, dayChip, myEarnings, nextClient } from '../../lib/dashboardMyDay';
import { fmtClock, fmtDuration, upcomingGaps } from '../../lib/dashboardFloor';
import { friendlyError } from '../../utils/friendlyError';
import Tooltip from 'components/ui/Tooltip';
import { Chip } from 'components/base/badges/chip';

const ordinal = (n) => { const v = n % 100; return `${n}${['th', 'st', 'nd', 'rd'][(v - 20) % 10] || ['th', 'st', 'nd', 'rd'][v] || 'th'}`; };

/**
 * My day (mockup scene E phone, works at 375px): next-client card, my day list (Done / Next / Free), my earnings today and this month
 * (own tips + commission, never anyone else's), Check in / out + Request leave as two full-width buttons.
 * `data` is get_dashboard for the branch; its my_day follows the login's linked person (ZNLY-150).
 */
const MyDayView = ({ data, dataError, branchId, today, nowHm, role, staffLabelPlural = 'Staff', onReload }) => {
  const { notify, toastNode } = useToast();
  const mine = data?.my_day;
  const therapistId = mine?.therapist_ids?.[0] || null;
  const [punches, setPunches] = useState(null);
  const [punchError, setPunchError] = useState(false);
  const [panel, setPanel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const loadPunches = useCallback(async () => {
    if (!therapistId) return;
    const { data: rows, error } = await fetchAttendancePunches({ date: today, therapistId });
    setPunchError(!!error);
    if (!error) setPunches(rows);
  }, [therapistId, today]);
  useEffect(() => { loadPunches(); }, [loadPunches]);

  if (dataError) return <Card icon="User" title="My day" error onRetry={onReload} />;
  if (!data) return <Card icon="User" title="My day"><p className="text-body-regular text-text-tertiary">Loading…</p></Card>;
  if (!therapistId) {
    return (
      <Card icon="User" title="My day">
        <p className="text-body-regular text-text-secondary">{UNLINKED_LOGIN_MESSAGE}</p>
        <p className="text-caption-1-regular text-text-tertiary mt-1">{role === 'manager' || role === 'admin'
          ? `Link it in ${staffLabelPlural} → open yourself → Login.`
          : `Ask your manager to link it in the ${staffLabelPlural} list (Login field).`}</p>
      </Card>
    );
  }

  const open = (punches || []).find((p) => !p.checkOut);
  const toggle = async () => {
    setBusy(true); setMessage(null);
    const res = open ? await punchOut({ punchId: open.id }) : await punchIn({ therapistId, branchId });
    setBusy(false);
    if (res.error) setMessage(friendlyError(res.error, res.error.message || 'Could not save that.'));
    loadPunches();
  };

  const list = mine.bookings || [];
  const next = nextClient(list, nowHm);
  const earnToday = myEarnings(mine);
  const month = myEarnings(mine, 'month');
  const toMin = (t) => Number(String(t).slice(0, 2)) * 60 + Number(String(t).slice(3, 5));
  const nowMin = toMin(nowHm);
  const day = dayStatus(list, nowHm, today);
  const done = day.done;

  // The timeline: my bookings plus my free gaps (an hour or more, still ahead), in time order.
  const gaps = upcomingGaps((data.floor?.[0]?.therapists || []).find((t) => t.therapist_id === therapistId)?.gaps, nowMin);
  const timeline = [...list.map((b) => ({ at: toMin(b.start), b })), ...gaps.map((g) => ({ at: g.from_min, gap: g }))].sort((x, y) => x.at - y.at);

  const startsIn = next && next.status !== 'In-Progress' ? toMin(next.start) - nowMin : null;
  const kicker = !next ? null : next.status === 'In-Progress' ? 'WITH YOU NOW'
    : startsIn > 0 ? `YOUR NEXT CLIENT IN ${fmtDuration(startsIn).replace(/m$/, ' MIN').toUpperCase()}` : 'YOUR NEXT CLIENT IS DUE';
  const meta = next && [`${clock12(next.start)}`, next.room, next.visit ? `${ordinal(next.visit)} visit` : null].filter(Boolean).join(' · ');
  const chip = (b) => dayChip(b, { nowHm, today, nextId: next?.id });

  return (
    <div className="space-y-3 max-w-xl">
      <section className="rounded-2xl border border-border bg-surface px-4 py-4" data-myday-hero>
        {next ? (
          <>
            <div className="text-caption-2-regular tracking-wide text-text-tertiary">{clock12(nowHm).toUpperCase()} · {kicker}</div>
            <div className="text-headline-semibold text-text-primary mt-1">{nameWithTailDigits(next.customer, next.customer_tail) || next.number} · {next.service}</div>
            <div className="text-caption-1-regular text-text-secondary">{meta}</div>
          </>
        ) : (
          <div className="text-body-regular text-text-secondary">{!list.length ? 'Nothing booked for you today.' : day.allClosed ? 'All done for today.' : `No more clients today · ${day.open} not closed yet`}</div>
        )}
      </section>

      {list.length > 0 && (
        <Card title="My day" meta={dayMeta(day)}>
          <div className="-mx-4 -my-4">
            {timeline.map((it) => it.b ? (
              <div key={it.b.id} className="flex items-center gap-3 px-4 py-2.5 border-b border-separator-border last:border-0">
                <span className="font-data text-caption-1-regular text-text-secondary w-[62px] shrink-0">{clock12(it.b.start)}</span>
                <div className="min-w-0 flex-1 text-body-medium text-text-primary truncate">{[nameWithTailDigits(it.b.customer, it.b.customer_tail) || it.b.number, it.b.service].filter(Boolean).join(' · ')}</div>
                <Chip variant="caption" color={chip(it.b)[1]}>{chip(it.b)[0]}</Chip>
              </div>
            ) : (
              <div key={`g${it.at}`} className="flex items-center gap-3 px-4 py-2.5 border-b border-separator-border last:border-0">
                <span className="font-data text-caption-1-regular text-text-secondary w-[62px] shrink-0">{fmtClock(it.gap.from_min)}</span>
                <div className="min-w-0 flex-1 text-body-regular text-text-tertiary">—</div>
                <Chip variant="caption" color="soft">Free</Chip>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card title="My earnings" meta="Only you see this">
        <div className="text-body-regular text-text-primary">
          <div className="grid grid-cols-[1fr_auto_auto] gap-x-5 text-caption-2-regular text-text-tertiary pb-1"><span /><span className="text-right w-24">Today</span><span className="text-right w-24">This month</span></div>
          <div className="grid grid-cols-[1fr_auto_auto] gap-x-5 py-1.5 border-t border-separator-border"><span className="text-text-secondary">Commission</span><b className="font-data text-right w-24">{earnToday.commission == null ? 'Not set up' : npr(earnToday.commission)}</b><b className="font-data text-right w-24">{month.commission == null ? 'Not set up' : npr(month.commission)}</b></div>
          <div className="grid grid-cols-[1fr_auto_auto] gap-x-5 py-1.5 border-t border-separator-border"><span className="text-text-secondary">Tips</span><b className="font-data text-right w-24">{npr(earnToday.tips)}</b><b className="font-data text-right w-24">{npr(month.tips)}</b></div>
          <div className="grid grid-cols-[1fr_auto_auto] gap-x-5 py-2 border-t border-separator-border"><b>Total</b><b className="font-data text-right w-24">{npr(earnToday.total)}</b><b className="font-data text-right w-24">{npr(month.total)}</b></div>
        </div>
        <p className="text-caption-1-regular text-text-tertiary mt-1">Commission counts paid, completed bookings. Pay day figures come from Payroll.</p>
      </Card>

      <SuggestionsCard title="Suggestion" view="myday" branchIds={[branchId]} today={today} role={role}
        handlers={{ booking: (id) => setPanel({ type: 'booking', id }) }} />

      <div className="flex gap-2">
        <Button className="flex-1" variant={open ? 'outline-solid' : 'primary'} iconName={open ? 'LogOut' : 'LogIn'} disabled={busy || punchError || punches == null} onClick={toggle}>
          {open ? 'Check out' : 'Check in'}
        </Button>
        <Tooltip label="Leave requests aren't available yet" className="contents"><Button className="flex-1" variant="outline" iconName="CalendarOff" disabled>Request leave</Button></Tooltip>
      </div>
      {open && <p className="text-caption-1-regular text-text-tertiary">Checked in at {open.checkIn}</p>}
      {punchError && <p className="text-caption-1-regular text-error">Couldn't load attendance. <LinkButton size="xs" onClick={loadPunches}>Retry</LinkButton></p>}
      {message && <p className="text-caption-1-regular text-error">{message}</p>}
      <DashPanels panel={panel} branchId={branchId} onOpenBooking={(id) => setPanel({ type: 'booking', id })} onClose={() => setPanel(null)} onChanged={onReload} onNotice={notify} />
      {toastNode}
    </div>
  );
};

export default MyDayView;
