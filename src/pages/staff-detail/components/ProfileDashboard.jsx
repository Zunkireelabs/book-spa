import React, { useMemo, useState } from 'react';
import { RiCalendarCheckFill, RiCalendarLine, RiCoinsFill, RiHistoryLine, RiScissors2Fill, RiTimeFill, RiWalletFill } from '@remixicon/react';
import { Chip } from 'components/base/badges/chip';
import Button from 'components/ui/Button';
import { addDays } from '../../../utils/nepalTime';
import { cx } from 'utils/cx';

// The staff profile dashboard (BoardUI medical-profile layout, on white): profile, bookings bars, on-time ring, busiest days, today, recent changes, then the four figures.
// Every card is only as tall as its content. All numbers come from what the page already loaded (overview + activity); nothing here reads the database.

const npr = (n) => `NPR ${Number(n || 0).toLocaleString('en-IN')}`;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dowMon = (iso) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
const daysIn = (ym) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const fmtShort = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kathmandu' });

const Panel = ({ label, headline, sub, action, children, className }) => (
  <section className={cx('flex h-full w-full min-w-0 flex-col gap-2.5 rounded-[20px] border border-border-button-default bg-background-primary-default p-2.5', className)}>
    {(label || headline || action) && (
      <div className={cx('flex justify-between gap-2 px-[11px] pt-[3px]', headline ? 'items-start' : 'items-center')}>
        <div className="flex min-w-0 flex-col gap-0.5">
          {label && <p className="text-body-medium text-text-secondary">{label}</p>}
          {headline && <div className="flex items-baseline gap-1"><p className="whitespace-nowrap text-title-1-medium tabular-nums text-text-primary">{headline}</p>{sub && <span className="text-caption-1-medium text-text-secondary">{sub}</span>}</div>}
        </div>
        {action}
      </div>
    )}
    <div className="flex flex-1 flex-col gap-2.5">{children}</div>
  </section>
);
const Inner = ({ children, className, ...rest }) => <div className={cx('flex items-center gap-3 rounded-2lg border border-border-button-default bg-background-primary-default p-2.5', className)} {...rest}>{children}</div>;
const Circle = ({ icon: I, bg }) => <span className={cx('flex size-8 shrink-0 items-center justify-center rounded-full', bg)}><I className="size-[18px] text-white" aria-hidden /></span>;
const Pill = ({ children }) => <span className="shrink-0 whitespace-nowrap rounded-md bg-background-tertiary-default px-1.5 py-px text-body-medium text-text-secondary">{children}</span>;

const Stat = ({ icon: I, tone, label, value, caption }) => (
  <section className="flex min-w-0 flex-col rounded-2xl border border-border-button-default bg-background-primary-default p-2">
    <div className="p-2"><span className={cx('flex size-10 items-center justify-center rounded-2lg bg-linear-to-b', tone)}><I className="size-5 text-white" aria-hidden /></span></div>
    <div className="flex flex-col gap-0.5 px-2 pb-3.5 pt-2.5"><p className="truncate text-body-medium text-text-secondary">{label}</p><p className="whitespace-nowrap text-title-1-medium tabular-nums text-text-primary">{value}</p></div>
    <div className="mt-auto rounded-2lg border border-border-button-default bg-background-primary-default px-2.5 py-1.5"><p className="truncate text-body-regular text-text-secondary">{caption}</p></div>
  </section>
);

// Bookings per day, this week or this month: tall rounded bars on a light track.
const BarsCard = ({ daily, today }) => {
  const [range, setRange] = useState('Week');
  const { bars, total } = useMemo(() => {
    const monday = addDays(today, -dowMon(today));
    const dates = range === 'Week' ? DAYS.map((_, i) => addDays(monday, i)) : Array.from({ length: daysIn(today.slice(0, 7)) }, (_, i) => `${today.slice(0, 7)}-${String(i + 1).padStart(2, '0')}`);
    const list = dates.map((d, i) => ({ d, label: range === 'Week' ? DAYS[i] : String(i + 1), n: d > today ? 0 : (daily?.[d] || 0) }));
    return { bars: list, total: list.reduce((s, x) => s + x.n, 0) };
  }, [daily, today, range]);
  const max = Math.max(...bars.map((b) => b.n), 1);
  return (
    <Panel label="Bookings" headline={String(total)} sub={range === 'Week' ? 'this week' : 'this month'}
      action={<div className="flex items-center gap-1 rounded-lg border border-border-button-default p-0.5 text-body-medium">{['Week', 'Month'].map((r) => <button key={r} type="button" aria-pressed={r === range} onClick={() => setRange(r)} className={cx('rounded-md px-2.5 py-0.5', r === range ? 'bg-background-tertiary-default text-text-primary' : 'text-text-secondary hover:text-text-primary')}>{r}</button>)}</div>}>
      <div className={cx('flex min-h-[200px] flex-1 items-stretch', range === 'Week' ? 'gap-2' : 'gap-[3px]')} role="img" aria-label={`Bookings per day, ${range === 'Week' ? 'this week' : 'this month'}`}>
        {bars.map((b) => (
          <div key={b.d} className="flex min-w-0 flex-1 flex-col items-center gap-2">
            <div className="flex w-full flex-1 flex-col justify-end overflow-hidden rounded-xl bg-background-tertiary-default"><div className="w-full rounded-xl bg-accent-300" style={{ height: `${(b.n / max) * 100}%` }} /></div>
            <span className="h-4 text-caption-1-regular text-text-tertiary">{range === 'Month' && Number(b.label) % 5 !== 1 ? '' : b.label}</span>
          </div>
        ))}
      </div>
    </Panel>
  );
};

const Ring = ({ pct, size = 150, stroke = 14, children }) => {
  const r = (size - stroke) / 2; const c = 2 * Math.PI * r;
  return (
    <div className="relative mx-auto" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} className="size-full -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-background-tertiary-default" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${(Math.max(0, Math.min(100, pct)) / 100) * c} ${c}`} className="stroke-accent-500" />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-title-1-medium tabular-nums text-text-primary">{children}</span>
    </div>
  );
};

const OnTimeCard = ({ month }) => {
  const pct = month?.onTimePct; const n = month?.onTimeSample || 0;
  const onTime = pct != null ? Math.round((pct / 100) * n) : 0;
  const word = pct == null ? 'No data yet' : pct >= 90 ? 'Excellent' : pct >= 75 ? 'Good' : 'Needs attention';
  return (
    <Panel label="On time" headline={word} action={<Pill>This month</Pill>}>
      <div className="flex flex-1 items-center justify-center"><Ring pct={pct ?? 0}>{pct != null ? `${pct}%` : '—'}</Ring></div>
      <div className="flex flex-col rounded-2lg border border-border-button-default bg-background-primary-default px-2.5">
        <div className="flex items-center gap-2 py-2.5"><span className="size-3 rounded-sm bg-emerald-500" /><span className="flex-1 text-body-regular text-text-secondary">Checked in on time</span><span className="text-body-medium tabular-nums text-text-primary">{n ? `${onTime} of ${n}` : '—'}</span></div>
        <div className="flex items-center gap-2 border-t border-separator-border py-2.5"><span className="size-3 rounded-sm bg-amber-400" /><span className="flex-1 text-body-regular text-text-secondary">Late</span><span className="text-body-medium tabular-nums text-text-primary">{n ? n - onTime : '—'}</span></div>
      </div>
    </Panel>
  );
};

const ProfileCard = ({ avatar, name, statusNode, rows, onEdit }) => (
  <section className="flex shrink-0 flex-col overflow-hidden rounded-[20px] border border-border-button-default bg-background-primary-default">
    <div className="h-[52px] shrink-0 bg-linear-to-r from-accent-100 to-accent-300" />
    <div className="flex flex-col px-5 pb-5">
      <div className="flex items-start justify-between">
        <div className="-mt-9 shrink-0">{avatar}</div>
        {onEdit && <Button variant="secondary" size="sm" iconName="Pencil" className="mt-3" onClick={onEdit}>Edit profile</Button>}
      </div>
      <h2 className="mt-2 text-title-2-medium text-text-primary">{name}</h2>
      {statusNode && <div className="mt-1.5">{statusNode}</div>}
      <ul className="mt-4 divide-y divide-separator-border">
        {rows.filter(([, v]) => v).map(([k, v]) => <li key={k} className="flex items-center gap-3 py-2.5"><span className="text-body-regular text-text-secondary">{k}</span><span className="ms-auto min-w-0 truncate text-body-medium text-text-primary">{v}</span></li>)}
      </ul>
    </div>
  </section>
);

// This month, a small ring per day: the more bookings, the fuller the ring.
const MonthCard = ({ daily, today, total }) => {
  const ym = today.slice(0, 7);
  const first = `${ym}-01`;
  const lead = dowMon(first);
  const days = Array.from({ length: daysIn(ym) }, (_, i) => i + 1);
  const n = (d) => daily?.[`${ym}-${String(d).padStart(2, '0')}`] || 0;
  const max = Math.max(...days.map(n), 1);
  const r = 11; const c = 2 * Math.PI * r;
  const todayNo = Number(today.slice(8, 10));
  return (
    <Panel label="Busiest days" headline={String(total ?? days.reduce((s, d) => s + n(d), 0))} sub={`bookings in ${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]}`}>
      <div className="rounded-2lg border border-border-button-default bg-background-primary-default p-3">
        <div className="mb-2 grid grid-cols-7 text-center text-caption-1-regular text-text-tertiary">{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i}>{d}</span>)}</div>
        <div className="grid grid-cols-7 gap-y-2 text-center">
          {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
          {days.map((d) => (
            <div key={d} className={cx('flex flex-col items-center gap-0.5 rounded-lg py-0.5', d === todayNo && 'border border-border-button-default')}>
              <span className="text-body-regular text-text-primary">{d}</span>
              <svg viewBox="0 0 28 28" className="size-6 -rotate-90"><title>{`${n(d)} booking${n(d) === 1 ? '' : 's'}`}</title>
                <circle cx="14" cy="14" r={r} fill="none" strokeWidth="3.5" className="stroke-background-tertiary-default" />
                <circle cx="14" cy="14" r={r} fill="none" strokeWidth="3.5" strokeLinecap="round" strokeDasharray={`${(n(d) / max) * c} ${c}`} className="stroke-accent-500" />
              </svg>
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
};

const STATUS_CHIP = { 'In-Progress': ['Now', 'lime'], Completed: ['Done', 'gray'] };
const TodayCard = ({ overview, today, hoursText, onOpenCalendar, onOpenBooking }) => {
  const list = overview?.todayBookings || [];
  const done = list.filter((b) => b.status === 'Completed').length;
  const next = list.find((b) => b.status !== 'Completed' && b.status !== 'In-Progress');
  const tiles = [['Bookings', String(list.length), 'bg-emerald-500'], ['Done', String(done), 'bg-blue-400'], ['Hours', hoursText, 'bg-amber-400']];
  return (
    <Panel label="Today" headline={new Date(`${today}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}
      action={onOpenCalendar && <Button variant="secondary" size="sm" iconName="Calendar" onClick={onOpenCalendar}>Calendar</Button>}>
      <div className="grid grid-cols-3 gap-2">{tiles.map(([k, v, c]) => <Inner key={k} className="flex-col items-start gap-0.5"><span className="flex items-center gap-1.5 text-body-regular text-text-secondary"><span className={cx('size-2.5 rounded-sm', c)} />{k}</span><span className="text-body-medium tabular-nums text-text-primary">{v}</span></Inner>)}</div>
      {list.length === 0 && <Inner><p className="text-body-regular text-text-secondary">Nothing booked today.</p></Inner>}
      {list.map((b) => {
        const chip = STATUS_CHIP[b.status] || (b === next ? ['Next', 'cyan'] : null);
        return (
          <Inner key={b.id} className={onOpenBooking ? 'cursor-pointer hover:bg-background-primary-hover' : ''} onClick={onOpenBooking ? () => onOpenBooking(b) : undefined}>
            <Circle icon={RiScissors2Fill} bg="bg-emerald-500" />
            <div className="min-w-0 flex-1"><p className="truncate text-body-medium text-text-primary">{b.serviceName || 'Booking'}</p><p className="truncate text-body-2-regular text-text-secondary">{b.customerName || '—'}</p></div>
            {chip && <Chip variant="bold" color={chip[1]}>{chip[0]}</Chip>}
            <Pill>{b.startTime}</Pill>
          </Inner>
        );
      })}
    </Panel>
  );
};

const ChangesCard = ({ items, loading }) => {
  const list = (items || []).slice(0, 3);
  return (
    <Panel label="Recent changes" headline={loading ? '…' : String(list.length)} sub="latest">
      {!loading && list.length === 0 && <Inner><p className="text-body-regular text-text-secondary">Nothing recorded yet.</p></Inner>}
      {list.map((it) => (
        <Inner key={it.id} className="items-start">
          <Circle icon={RiHistoryLine} bg="bg-blue-400" />
          <div className="min-w-0 flex-1"><p className="text-body-medium text-text-primary">{it.text}</p>{it.actorName && <p className="text-body-2-regular text-text-secondary">{it.actorName}</p>}</div>
          <Pill>{it.at ? fmtShort(it.at) : ''}</Pill>
        </Inner>
      ))}
    </Panel>
  );
};

// Left column: who they are, and the month at a glance.
export const StaffSide = ({ avatar, name, statusNode, rows, onEdit, isServiceStaff, overview, today, phoneActions }) => (
  <>
    <ProfileCard avatar={avatar} name={name} statusNode={statusNode} rows={rows} onEdit={onEdit} />
    {phoneActions && <div className="sm:hidden">{phoneActions}</div>}
    {isServiceStaff && overview?.daily && <MonthCard daily={overview.daily} today={today} total={overview.month?.bookings} />}
  </>
);

// Overview tab: the four figures, then two rows of two cards (every card in a row the same height).
export const StaffOverview = ({ isServiceStaff, overview, today, activityItems, activityLoading, hoursText, canSeePay, onOpenCalendar, onOpenBooking }) => {
  const m = overview?.month;
  const delta = m?.bookingsLastMonthSameDays != null ? m.bookings - m.bookingsLastMonthSameDays : null;
  const avg = m?.paidVisits ? m.serviceRevenue / m.paidVisits : null;
  return (
    <div className="flex flex-col gap-4">
      {isServiceStaff && m && (
        <div className="grid grid-cols-2 items-stretch gap-4 lg:grid-cols-4">
          <Stat icon={RiCalendarCheckFill} tone="from-blue-500 to-blue-600" label="Bookings this month" value={m.bookings ?? '—'} caption={delta != null ? `${delta >= 0 ? '↑' : '↓'} ${Math.abs(delta)} vs last month` : ' '} />
          <Stat icon={RiWalletFill} tone="from-emerald-500 to-emerald-600" label="Service revenue" value={npr(m.serviceRevenue)} caption={avg ? `avg ${npr(avg)} / visit` : 'completed and paid'} />
          {canSeePay && m.commissionEarned != null && <Stat icon={RiCoinsFill} tone="from-orange-400 to-orange-500" label="Commission" value={npr(m.commissionEarned)} caption={m.commissionNote || "Payroll's figure"} />}
          <Stat icon={RiTimeFill} tone="from-purple-500 to-purple-600" label="On time" value={m.onTimePct != null ? `${Math.round(m.onTimePct)}%` : '—'} caption={m.onTimeSample ? `${m.onTimeSample} shift${m.onTimeSample === 1 ? '' : 's'} checked` : 'no attendance this month'} />
        </div>
      )}
      {isServiceStaff && m && overview?.daily && <div className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-2"><BarsCard daily={overview.daily} today={today} /><OnTimeCard month={m} /></div>}
      <div className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-2">
        {overview && <TodayCard overview={overview} today={today} hoursText={hoursText} onOpenCalendar={onOpenCalendar} onOpenBooking={onOpenBooking} />}
        <ChangesCard items={activityItems} loading={activityLoading} />
      </div>
    </div>
  );
};

export { Panel, Inner, Circle, Pill };
