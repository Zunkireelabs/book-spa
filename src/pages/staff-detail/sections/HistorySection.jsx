import { NEPAL_TZ } from '../../../utils/nepalTime';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
import Button from 'components/ui/Button';
import React from 'react';
import Icon from '../../../components/AppIcon';
import { Card, Loading, Problem } from './ui';
import TransferPill from '../../../components/ui/TransferPill';
import { attendanceTone, attendanceSummary } from '../profileModel';
import Tooltip from 'components/ui/Tooltip';

const TONE_CLASS = { 'on-time': 'bg-primary/70', late: 'bg-warning', leave: 'bg-blue-300', off: 'bg-border', absent: 'bg-error/70', none: 'bg-border/40' };
const TONE_LABEL = { 'on-time': 'On time', late: 'Late', leave: 'Leave', off: 'Day off', absent: 'Absent' };
const CAT_ICON = { profile: 'User', pay: 'Banknote', hours: 'Clock', transfers: 'Building2', created: 'Plus' };

const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: NEPAL_TZ });
const monthTitle = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });

const HistorySection = ({
  month, attendance, attendanceLoading, attendanceError, activity, activityLoading, activityError, onRetry,
  filter, setFilter, canSeePay, firstName, openAttendance, hideChanges,
}) => {
  const chips = [['all', 'All'], ['profile', 'Profile'], ...(canSeePay ? [['pay', 'Pay']] : []), ['hours', 'Hours'], ['transfers', 'Transfers']];
  const items = activity?.items || [];
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-medium text-text-primary mb-3">Attendance · {monthTitle(month)}{attendance?.length && attendanceSummary(attendance) ? <span className="font-normal text-text-secondary"> · {attendanceSummary(attendance)}</span> : null}</p>
        {attendanceLoading ? <Loading /> : attendanceError ? <Problem message={attendanceError} /> : !attendance?.length || attendance.every((r) => attendanceTone(r) === 'none') ? (
          <Card className="py-8 text-center text-sm text-text-secondary">No attendance recorded this month.</Card>
        ) : (
          <>
            <div className="flex flex-wrap gap-1">
              {attendance.map((r) => {
                const tone = attendanceTone(r);
                return <Tooltip key={r.date} label={`${fmtDate(`${r.date}T12:00:00+05:45`)} · ${TONE_LABEL[tone] || 'Nothing recorded'}`} className="contents"><span className={`h-6 w-6 sm:w-7 rounded-xs ${TONE_CLASS[tone]}`} /></Tooltip>;
              })}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
              {Object.keys(TONE_CLASS).filter((t) => t !== 'none').map((t) => <span key={t} className="inline-flex items-center gap-1.5"><span className={`w-2.5 h-2.5 rounded-xs ${TONE_CLASS[t]}`} />{TONE_LABEL[t]}</span>)}
              <Button variant="ghost" size="xs" className="ml-auto" onClick={openAttendance}>Open attendance</Button>
            </div>
          </>
        )}
      </div>

      {!hideChanges && <div>
        <p className="text-sm font-medium text-text-primary mb-3">Changes <span className="font-normal text-text-secondary">· to {firstName}'s record, transfers and status, newest first</span></p>
        <SegmentedControl aria-label="History filter" className="mb-3 max-w-full overflow-x-auto" selectedKeys={[filter]} onSelectionChange={(k) => { const v = [...k][0]; if (v) setFilter(v); }}>
          {chips.map(([id, label]) => <SegmentedControlItem key={id} id={id}>{label}</SegmentedControlItem>)}
        </SegmentedControl>
        {activityLoading ? <Loading /> : activityError ? <Problem message={activityError} onRetry={onRetry} /> : items.length === 0 ? (
          <Card className="py-8 text-center text-sm text-text-secondary">
            {activity?.since ? `History is recorded from ${fmtDate(activity.since)}.` : 'Nothing recorded yet.'}{filter !== 'all' ? ' Nothing in this filter yet.' : ''}
          </Card>
        ) : (
          <>
            <Card className="divide-y divide-border">
              {items.map((it) => (
                <div key={it.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="w-8 h-8 rounded-full border border-border flex items-center justify-center shrink-0 text-text-secondary"><Icon name={it.transfer && !it.transfer.state.startsWith('permanent') ? 'ArrowRightLeft' : (CAT_ICON[it.category] || 'Circle')} size={14} /></span>
                  {it.transfer ? (
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-text-primary flex flex-wrap items-center gap-2">{it.text}<TransferPill state={it.transfer.state}>{it.transfer.pill}</TransferPill></p>
                      {it.transfer.windowLine && <p className="text-xs text-text-secondary">{it.transfer.windowLine}{it.transfer.duration ? ` · ${it.transfer.duration}` : ''}</p>}
                      <p className="text-xs text-text-tertiary">{[`Set by ${it.actorName || 'someone'} · ${fmtDate(it.at)}`, it.transfer.note ? `“${it.transfer.note}”` : null].filter(Boolean).join(' · ')}</p>
                    </div>
                  ) : (
                    <>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-text-primary">{it.text}</p>
                        {it.actorName && <p className="text-xs text-text-secondary">{it.actorName}</p>}
                      </div>
                      <span className="text-xs text-text-tertiary whitespace-nowrap">{fmtDate(it.at)}</span>
                    </>
                  )}
                </div>
              ))}
            </Card>
            {activity?.since && <p className="mt-2 text-xs text-text-tertiary">History is recorded from {fmtDate(activity.since)}.</p>}
          </>
        )}
      </div>}
    </div>
  );
};

export default HistorySection;
