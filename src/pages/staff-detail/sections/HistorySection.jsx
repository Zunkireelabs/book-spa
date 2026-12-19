import { NEPAL_TZ } from '../../../utils/nepalTime';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
import Button from 'components/ui/Button';
import React from 'react';
import { Loading, Problem } from './ui';
import { Panel, Inner, Circle, Pill } from '../components/ProfileDashboard';
import { RiUserSmileFill, RiMoneyDollarCircleFill, RiTimeFill, RiBuilding2Fill, RiAddCircleFill } from '@remixicon/react';
import TransferPill from '../../../components/ui/TransferPill';
import { attendanceTone, attendanceSummary } from '../profileModel';
import Tooltip from 'components/ui/Tooltip';

const TONE_CLASS = { 'on-time': 'bg-primary/70', late: 'bg-warning', leave: 'bg-blue-300', off: 'bg-border', absent: 'bg-error/70', none: 'bg-border/40' };
const TONE_LABEL = { 'on-time': 'On time', late: 'Late', leave: 'Leave', off: 'Day off', absent: 'Absent' };
const CAT_ICON = { profile: [RiUserSmileFill, 'bg-blue-400'], pay: [RiMoneyDollarCircleFill, 'bg-orange-400'], hours: [RiTimeFill, 'bg-amber-400'], transfers: [RiBuilding2Fill, 'bg-purple-500'], created: [RiAddCircleFill, 'bg-emerald-500'] };

const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: NEPAL_TZ });
const monthTitle = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });

const HistorySection = ({
  month, attendance, attendanceLoading, attendanceError, activity, activityLoading, activityError, onRetry,
  filter, setFilter, canSeePay, firstName, openAttendance, hideChanges,
}) => {
  const chips = [['all', 'All'], ['profile', 'Profile'], ...(canSeePay ? [['pay', 'Pay']] : []), ['hours', 'Hours'], ['transfers', 'Transfers']];
  const items = activity?.items || [];
  const hasAtt = attendance?.length && !attendance.every((r) => attendanceTone(r) === 'none');
  return (
    <div className={`grid grid-cols-1 items-stretch gap-4 ${hideChanges ? '' : 'lg:grid-cols-2'}`}>
      <Panel label={`Attendance · ${monthTitle(month)}`} action={<Button variant="secondary" size="sm" onClick={openAttendance}>Open attendance</Button>}>
        {attendanceLoading ? <Loading /> : attendanceError ? <Problem message={attendanceError} /> : !hasAtt ? (
          <Inner className="justify-center py-6 text-body-regular text-text-secondary">No attendance recorded this month.</Inner>
        ) : (
          <Inner className="flex-col items-stretch gap-3">
            <div className="flex flex-wrap gap-1">
              {attendance.map((r) => {
                const tone = attendanceTone(r);
                return <Tooltip key={r.date} label={`${fmtDate(`${r.date}T12:00:00+05:45`)} · ${TONE_LABEL[tone] || 'Nothing recorded'}`} className="contents"><span className={`h-7 w-7 rounded-md ${TONE_CLASS[tone]}`} /></Tooltip>;
              })}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption-1-regular text-text-secondary">
              {Object.keys(TONE_CLASS).filter((t) => t !== 'none').map((t) => <span key={t} className="inline-flex items-center gap-1.5"><span className={`size-2.5 rounded-sm ${TONE_CLASS[t]}`} />{TONE_LABEL[t]}</span>)}
            </div>
            {attendanceSummary(attendance) && <p className="text-body-regular text-text-secondary">{attendanceSummary(attendance)}</p>}
          </Inner>
        )}
      </Panel>

      {!hideChanges && (
        <Panel label="Changes" headline={activityLoading || activityError ? undefined : String(items.length)} sub={`to ${firstName}'s record, newest first`}
          action={<SegmentedControl aria-label="History filter" className="max-w-full overflow-x-auto" selectedKeys={[filter]} onSelectionChange={(k) => { const v = [...k][0]; if (v) setFilter(v); }}>
            {chips.map(([id, label]) => <SegmentedControlItem key={id} id={id}>{label}</SegmentedControlItem>)}
          </SegmentedControl>}>
          {activityLoading ? <Loading /> : activityError ? <Problem message={activityError} onRetry={onRetry} /> : items.length === 0 ? (
            <Inner className="justify-center py-6 text-body-regular text-text-secondary">
              {activity?.since ? `History is recorded from ${fmtDate(activity.since)}.` : 'Nothing recorded yet.'}{filter !== 'all' ? ' Nothing in this filter yet.' : ''}
            </Inner>
          ) : (
            <>
              {items.map((it) => {
                const [I, bg] = CAT_ICON[it.category] || CAT_ICON.profile;
                return (
                  <Inner key={it.id} className="items-start">
                    <Circle icon={I} bg={bg} />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-body-medium text-text-primary">{it.text}{it.transfer && <TransferPill state={it.transfer.state}>{it.transfer.pill}</TransferPill>}</p>
                      {it.transfer?.windowLine && <p className="text-body-2-regular text-text-secondary">{it.transfer.windowLine}{it.transfer.duration ? ` · ${it.transfer.duration}` : ''}</p>}
                      <p className="text-body-2-regular text-text-secondary">{it.transfer ? [`Set by ${it.actorName || 'someone'}`, it.transfer.note ? `“${it.transfer.note}”` : null].filter(Boolean).join(' · ') : it.actorName}</p>
                    </div>
                    <Pill>{fmtDate(it.at)}</Pill>
                  </Inner>
                );
              })}
              {activity?.since && <p className="px-[11px] text-caption-1-regular text-text-tertiary">History is recorded from {fmtDate(activity.since)}.</p>}
            </>
          )}
        </Panel>
      )}
    </div>
  );
};

export default HistorySection;
