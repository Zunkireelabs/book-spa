import { addDays } from '../../../utils/nepalTime';
import { friendlyError } from '../../../utils/friendlyError';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import Icon from '../../../components/AppIcon';
import FilterBar from '../../../components/ui/FilterBar';
import { PERIOD_PRESETS, getPeriodRange, getTodayISO } from '../../../utils/periodPresets';
import { fetchAttendanceReport } from '../../../services/api';
import { wordBranch } from '../../../utils/industryTerms';
import Tooltip from 'components/ui/Tooltip';

const STAFF_TYPE_OPTIONS = [
  { value: 'all', label: 'All staff' },
  { value: 'service', label: 'Service' },
  { value: 'support', label: 'Support' },
];

const DAY_ABBR = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

// Parse 'YYYY-MM-DD' as a LOCAL date (avoids UTC-midnight timezone shift).
function parseLocalDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// Build ordered list of ISO date strings in [startDate, endDate].
function getDatesInRange(startDate, endDate) {
  const dates = [];
  // Pure date-string arithmetic (a local-midnight Date run through toISOString is the previous day on any device east of UTC).
  for (let cur = startDate; cur <= endDate; cur = addDays(cur, 1)) dates.push(cur);
  return dates;
}

// Return display config for an attendance status.
function statusCell(status) {
  switch (status) {
    case 'Present':                      return { bg: 'bg-success',    title: 'Present' };
    case 'Absent':                       return { bg: 'bg-error',      title: 'Absent' };
    case 'Leave':
    case 'Annual Leave':
    case 'Sick Leave':                   return { bg: 'bg-warning',    title: status };
    case 'Day Off':                      return { bg: 'bg-primary/60', title: 'Day Off' };
    case '1st-Half Day':                 return { bg: 'bg-accent/60',  title: '1st Half Day' };
    case '2nd-Half Day':                 return { bg: 'bg-accent/60',  title: '2nd Half Day' };
    default:                             return { bg: 'bg-border/50', title: 'No record' };
  }
}

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function SummaryCard({ label, value, tone }) {
  const toneClass = {
    primary: 'text-text-primary',
    success: 'text-success',
    error: 'text-error',
    warning: 'text-warning',
    secondary: 'text-secondary',
  }[tone] || 'text-text-primary';
  return (
    <div className="bg-surface rounded-spa border border-border px-4 py-3">
      <p className="font-caption text-[11px] text-text-tertiary uppercase tracking-wide">{label}</p>
      <p className={`font-heading font-heading-semibold text-2xl ${toneClass}`}>{value}</p>
    </div>
  );
}

// ── Grid view ─────────────────────────────────────────────────────────────────

const AttendanceGrid = ({ rankedStaff, data }) => {
  const dates = useMemo(
    () => getDatesInRange(data.startDate, data.endDate),
    [data.startDate, data.endDate]
  );

  // Build lookup: { [therapistId]: { [date]: status } }
  const lookup = useMemo(() => {
    const map = {};
    for (const r of (data.dayRecords || [])) {
      if (!map[r.therapistId]) map[r.therapistId] = {};
      map[r.therapistId][r.date] = r.status;
    }
    return map;
  }, [data.dayRecords]);

  const tooManyDays = dates.length > 62;

  if (tooManyDays) {
    return (
      <div className="bg-surface border border-border rounded-spa p-8 text-center">
        <Icon name="CalendarRange" size={32} className="text-text-tertiary mx-auto mb-3" />
        <p className="font-body text-sm text-text-secondary">
          Grid view is available for periods up to 2 months ({dates.length} days selected).
        </p>
        <p className="font-body text-xs text-text-tertiary mt-1">Switch to Table view or narrow the date range.</p>
      </div>
    );
  }

  return (
    <div className="bg-surface border border-border rounded-spa overflow-hidden">
      {/* Legend */}
      <div className="flex items-center gap-3 px-4 py-2.5 bg-background border-b border-border flex-wrap">
        {[
          { label: 'Present', cls: 'bg-success' },
          { label: 'Absent', cls: 'bg-error' },
          { label: 'Leave', cls: 'bg-warning' },
          { label: 'Day Off', cls: 'bg-primary/60' },
          { label: 'Half Day', cls: 'bg-accent/60' },
          { label: 'No record', cls: 'bg-border/50' },
        ].map((l) => (
          <span key={l.label} className="inline-flex items-center gap-1.5 font-body text-xs text-text-secondary">
            <span className={`inline-block w-4 h-4 rounded-xs ${l.cls}`} />
            {l.label}
          </span>
        ))}
      </div>

      <div className="overflow-x-auto">
        <table className="border-collapse" style={{ minWidth: `${200 + dates.length * 44}px` }}>
          <thead>
            {/* Day-of-week row */}
            <tr className="bg-background border-b border-border">
              <th className="sticky left-0 z-10 bg-background px-4 py-2 text-left font-body font-body-medium text-xs text-text-secondary uppercase tracking-wide whitespace-nowrap min-w-[180px]">
                Staff
              </th>
              {dates.map((iso) => {
                const d = parseLocalDate(iso);
                const dayIdx = d.getDay();
                const isWeekend = dayIdx === 0 || dayIdx === 6;
                return (
                  <th
                    key={iso}
                    className={`px-1 py-2 text-center min-w-[40px] ${isWeekend ? 'bg-background/60' : 'bg-background'}`}
                  >
                    <div className={`font-caption text-[10px] font-semibold uppercase ${isWeekend ? 'text-text-tertiary' : 'text-text-secondary'}`}>
                      {DAY_ABBR[dayIdx]}
                    </div>
                    <div className={`font-data text-xs mt-0.5 ${isWeekend ? 'text-text-tertiary' : 'text-text-primary'}`}>
                      {d.getDate()}
                    </div>
                  </th>
                );
              })}
              {/* Attendance % column */}
              <th className="sticky right-0 bg-background px-3 py-2 text-center font-body font-body-medium text-xs text-text-secondary uppercase tracking-wide whitespace-nowrap">
                Rate
              </th>
            </tr>
          </thead>
          <tbody>
            {rankedStaff.length === 0 ? (
              <tr>
                <td colSpan={dates.length + 2} className="px-4 py-8 text-center">
                  <Icon name="CalendarX" size={28} className="text-text-tertiary mx-auto mb-2" />
                  <p className="font-body text-sm text-text-tertiary">No attendance data for this period.</p>
                </td>
              </tr>
            ) : (
              rankedStaff.map((s, rowIdx) => {
                const byDate = lookup[s.therapistId] || {};
                return (
                  <tr
                    key={s.therapistId}
                    className={`border-b border-border last:border-b-0 ${rowIdx % 2 === 1 ? 'bg-background/30' : ''}`}
                  >
                    {/* Sticky staff name */}
                    <td className={`sticky left-0 z-10 px-4 py-2.5 min-w-[180px] ${rowIdx % 2 === 1 ? 'bg-background/30' : 'bg-surface'}`}>
                      <Tooltip label={s.therapistName} className="contents"><p className="font-body font-body-medium text-sm text-text-primary truncate max-w-[160px]">
                        {s.therapistName}
                      </p></Tooltip>
                      <p className="font-caption text-[10px] text-text-tertiary">
                        {s.isServiceStaff ? 'Service' : 'Support'}
                      </p>
                    </td>

                    {/* Day cells */}
                    {dates.map((iso) => {
                      const st = byDate[iso];
                      const cell = statusCell(st);
                      const d = parseLocalDate(iso);
                      const isWeekend = d.getDay() === 0 || d.getDay() === 6;
                      return (
                        <td
                          key={iso}
                          className={`px-1 py-2 text-center ${isWeekend ? 'bg-background/20' : ''}`}
                        ><Tooltip label={`${s.therapistName} · ${iso} · ${cell.title}`} className="contents">
                          <span
                            className={`inline-block w-7 h-7 rounded-xs ${cell.bg}`}
                          />
                        </Tooltip></td>
                      );
                    })}

                    {/* Sticky rate column */}
                    <td className={`sticky right-0 px-3 py-2.5 text-center ${rowIdx % 2 === 1 ? 'bg-background/30' : 'bg-surface'}`}>
                      <span className="font-data text-sm text-text-primary">
                        {s.marked > 0 ? `${s.attendanceRate}%` : '—'}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ── Main panel ────────────────────────────────────────────────────────────────

const AttendanceReportPanel = ({ branchId }) => {
  const { orgSlug } = useParams();
  const today = getTodayISO();

  const [activePreset, setActivePreset] = useState('monthly');
  const [mode, setMode] = useState('preset'); // 'preset' | 'custom'
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [appliedFrom, setAppliedFrom] = useState('');
  const [appliedTo, setAppliedTo] = useState('');
  const [staffType, setStaffType] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [displayMode, setDisplayMode] = useState('table'); // 'table' | 'grid'

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const range = useMemo(() => {
    if (mode === 'custom' && appliedFrom) {
      return { startDate: appliedFrom, endDate: appliedTo || today };
    }
    return getPeriodRange(activePreset);
  }, [mode, activePreset, appliedFrom, appliedTo, today]);

  const customDirty = customFrom && (customFrom !== appliedFrom || customTo !== appliedTo);

  const loadData = useCallback(async () => {
    if (!branchId) return;
    setLoading(true);
    setError(null);
    const result = await fetchAttendanceReport({ branchId, ...range });
    if (result.error) {
      setError(friendlyError(result.error, 'Failed to load attendance report.'));
    } else {
      setData(result.data);
    }
    setLoading(false);
  }, [branchId, range]);

  useEffect(() => { loadData(); }, [loadData]);

  const handlePreset = (id) => {
    setMode('preset');
    setActivePreset(id);
  };

  const handleCustomApply = () => {
    if (!customFrom) return;
    setAppliedFrom(customFrom);
    setAppliedTo(customTo);
    setMode('custom');
  };

  const handleExportCSV = () => {
    if (!data) return;
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const staff = (data.perStaff || []).filter((s) =>
      staffType === 'all' ? true : staffType === 'service' ? s.isServiceStaff : !s.isServiceStaff
    );
    const t = staff.reduce(
      (acc, s) => {
        acc.present += s.present; acc.absent += s.absent; acc.leave += s.leave;
        acc.halfDay += s.halfDay; acc.marked += s.marked;
        return acc;
      },
      { present: 0, absent: 0, leave: 0, halfDay: 0, marked: 0 }
    );
    t.attendanceRate = t.marked > 0 ? Math.round((t.present / t.marked) * 100) : 0;
    const staffTypeLabel = staffType === 'all' ? 'All' : staffType === 'service' ? 'Service' : 'Support';
    const rows = [];

    rows.push('ATTENDANCE REPORT');
    rows.push(`Period,${data.startDate} to ${data.endDate}`);
    rows.push(`Staff filter,${staffTypeLabel}`);
    rows.push('');

    rows.push('SUMMARY');
    rows.push(`Total Staff,${staff.length}`);
    rows.push(`Records,${t.marked}`);
    rows.push(`Present,${t.present}`);
    rows.push(`Absent,${t.absent}`);
    rows.push(`Leave,${t.leave}`);
    rows.push(`Half Day,${t.halfDay}`);
    rows.push(`Attendance %,${t.attendanceRate}`);
    rows.push('');

    rows.push('PER-STAFF BREAKDOWN');
    rows.push(['Staff', 'Type', 'Present', 'Absent', 'Leave', 'Half Day', 'Days Marked', 'Attendance %'].join(','));
    const sorted = [...staff].sort(
      (a, b) => b.marked - a.marked || a.therapistName.localeCompare(b.therapistName)
    );
    for (const s of sorted) {
      rows.push([
        esc(s.therapistName),
        s.isServiceStaff ? 'Service staff' : 'Support staff',
        s.present,
        s.absent,
        s.leave,
        s.halfDay,
        s.marked,
        s.marked > 0 ? s.attendanceRate : '',
      ].join(','));
    }

    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `attendance-report-${data.startDate}-to-${data.endDate}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="bg-surface rounded-spa-lg border border-border p-6 animate-pulse">
        <div className="h-5 bg-background rounded-sm w-56 mb-4" />
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-4">
          {[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="h-16 bg-background rounded-sm" />)}
        </div>
        <div className="space-y-3">
          {[0, 1, 2].map(i => <div key={i} className="h-12 bg-background rounded-sm" />)}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-error/5 border border-error/20 rounded-spa p-4 flex items-center space-x-3">
        <Icon name="AlertCircle" size={18} className="text-error shrink-0" />
        <p className="font-body text-sm text-error">{error}</p>
        <button onClick={loadData} className="ml-auto font-body font-body-medium text-sm text-error underline">
          Retry
        </button>
      </div>
    );
  }

  const allStaff = data?.perStaff || [];
  const perStaff = allStaff.filter((s) =>
    staffType === 'all' ? true : staffType === 'service' ? s.isServiceStaff : !s.isServiceStaff
  );
  const totals = perStaff.reduce(
    (acc, s) => {
      acc.present += s.present;
      acc.absent += s.absent;
      acc.leave += s.leave;
      acc.halfDay += s.halfDay;
      acc.marked += s.marked;
      return acc;
    },
    { present: 0, absent: 0, leave: 0, halfDay: 0, marked: 0 }
  );
  totals.attendanceRate = totals.marked > 0 ? Math.round((totals.present / totals.marked) * 100) : 0;
  const filteredStaffCount = perStaff.length;
  const q = searchQuery.trim().toLowerCase();
  const searchedStaff = q
    ? perStaff.filter((s) => (s.therapistName || '').toLowerCase().includes(q))
    : perStaff;
  const rankedStaff = [...searchedStaff].sort((a, b) => b.marked - a.marked || a.therapistName.localeCompare(b.therapistName));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="font-heading font-heading-semibold text-xl text-text-primary">Attendance Report</h2>
          <p className="font-body text-sm text-text-secondary">
            Staff attendance over a period. Period: {formatDate(data?.startDate)} – {formatDate(data?.endDate)}
          </p>
        </div>
        <div className="flex items-center gap-2 self-start flex-wrap">
          {/* View toggle */}
          <div className="flex items-center gap-0.5 p-0.5 bg-background border border-border rounded-spa">
            <Tooltip label="Table view" className="contents"><button
              onClick={() => setDisplayMode('table')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-body-medium transition-colors ${
                displayMode === 'table' ? 'bg-surface text-primary shadow-xs' : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              <Icon name="List" size={14} />
              Table
            </button></Tooltip>
            <Tooltip label="Calendar grid view" className="contents"><button
              onClick={() => setDisplayMode('grid')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-body-medium transition-colors ${
                displayMode === 'grid' ? 'bg-surface text-primary shadow-xs' : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              <Icon name="LayoutGrid" size={14} />
              Grid
            </button></Tooltip>
          </div>

          {orgSlug && (
            <Tooltip label="Open attendance calendar in full page" className="contents"><Link
              to={`/${orgSlug}/attendance-calendar`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-spa border border-border bg-surface font-body font-body-medium text-sm text-text-secondary hover:bg-background spa-transition-fast"
            >
              <Icon name="ExternalLink" size={14} />
              Full page
            </Link></Tooltip>
          )}

          <Tooltip label="Export to CSV" className="contents"><button
            onClick={handleExportCSV}
            disabled={!data || totals.marked === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-spa border border-border bg-surface font-body font-body-medium text-sm text-text-secondary hover:bg-background disabled:opacity-50 disabled:cursor-not-allowed spa-transition-fast"
          >
            <Icon name="Download" size={15} />
            Export CSV
          </button></Tooltip>
          <Tooltip label="Refresh" className="contents"><button aria-label="Refresh" onClick={loadData} className="p-2 rounded-lg hover:bg-gray-100 transition-colors">
            <Icon name="RefreshCw" size={16} className="text-text-tertiary" />
          </button></Tooltip>
        </div>
      </div>

      {/* Filters */}
      <FilterBar
        count={{ value: filteredStaffCount, label: 'Staff' }}
        search={{ value: searchQuery, onChange: setSearchQuery, placeholder: 'Search staff by name…' }}
        presets={PERIOD_PRESETS.map((p) => ({
          label: p.label,
          active: mode === 'preset' && activePreset === p.id,
          onClick: () => handlePreset(p.id),
        }))}
        dateRange={{
          from: customFrom,
          onFromChange: setCustomFrom,
          to: customTo,
          onToChange: setCustomTo,
          max: today,
          onApply: handleCustomApply,
          applyDisabled: !customFrom || !customDirty,
          applyActive: mode === 'custom',
        }}
        filters={[{ value: staffType, onChange: setStaffType, options: STAFF_TYPE_OPTIONS }]}
      />

      {/* Applied custom range indicator */}
      {mode === 'custom' && appliedFrom && (
        <div className="flex items-center gap-1.5 -mt-1">
          <Icon name="CalendarRange" size={14} className="text-text-tertiary" />
          <span className="font-body text-xs text-text-secondary">
            Showing {formatDate(appliedFrom)} – {formatDate(appliedTo || today)}
          </span>
        </div>
      )}

      {/* Summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <SummaryCard label="Staff" value={filteredStaffCount} tone="primary" />
        <SummaryCard label="Records" value={totals.marked} tone="primary" />
        <SummaryCard label="Present" value={totals.present} tone="success" />
        <SummaryCard label="Absent" value={totals.absent} tone="error" />
        <SummaryCard label="Leave" value={totals.leave} tone="warning" />
        <SummaryCard label="Half Day" value={totals.halfDay} tone="secondary" />
      </div>

      {/* Table view */}
      {displayMode === 'table' && (
        <div className={`bg-surface rounded-spa-lg border border-border ${rankedStaff.length > 10 ? 'max-h-[640px] overflow-y-auto' : ''}`}>
          <div className="hidden lg:grid lg:grid-cols-[1.6fr_90px_90px_90px_110px_110px_110px] gap-3 px-5 py-3 bg-background border-b border-border rounded-t-spa-lg sticky top-0 z-sticky-filter">
            {['Staff', 'Present', 'Absent', 'Leave', 'Half Day', 'Days Marked', 'Attendance %'].map((h, i) => (
              <span key={h} className={`font-body font-body-medium text-xs text-text-secondary uppercase tracking-wide ${i === 0 ? '' : 'text-center'}`}>{h}</span>
            ))}
          </div>

          {perStaff.length === 0 ? (
            <div className="p-8 text-center">
              <Icon name="CalendarCheck" size={32} className="text-text-tertiary mx-auto mb-3" />
              <p className="font-body text-sm text-text-tertiary">No active staff for this {wordBranch()}.</p>
            </div>
          ) : totals.marked === 0 ? (
            <div className="p-8 text-center">
              <Icon name="CalendarX" size={32} className="text-text-tertiary mx-auto mb-3" />
              <p className="font-body text-sm text-text-tertiary">No attendance recorded in this period.</p>
            </div>
          ) : rankedStaff.length === 0 ? (
            <div className="p-8 text-center">
              <Icon name="SearchX" size={32} className="text-text-tertiary mx-auto mb-3" />
              <p className="font-body text-sm text-text-tertiary">No staff match "{searchQuery.trim()}".</p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {rankedStaff.map(s => (
                <div
                  key={s.therapistId}
                  className="grid grid-cols-2 lg:grid-cols-[1.6fr_90px_90px_90px_110px_110px_110px] gap-2 lg:gap-3 px-5 py-3 lg:items-center"
                >
                  <div className="min-w-0 col-span-2 lg:col-span-1">
                    <p className="font-body font-body-medium text-sm text-text-primary truncate">{s.therapistName}</p>
                    <p className="font-caption text-[11px] text-text-tertiary">{s.isServiceStaff ? 'Service staff' : 'Support staff'}</p>
                  </div>
                  <div className="lg:text-center">
                    <span className="lg:hidden font-caption text-[11px] text-text-tertiary uppercase mr-1">Present:</span>
                    <span className="font-data text-sm text-success">{s.present}</span>
                  </div>
                  <div className="lg:text-center">
                    <span className="lg:hidden font-caption text-[11px] text-text-tertiary uppercase mr-1">Absent:</span>
                    <span className="font-data text-sm text-error">{s.absent}</span>
                  </div>
                  <div className="lg:text-center">
                    <span className="lg:hidden font-caption text-[11px] text-text-tertiary uppercase mr-1">Leave:</span>
                    <span className="font-data text-sm text-warning">{s.leave}</span>
                  </div>
                  <div className="lg:text-center">
                    <span className="lg:hidden font-caption text-[11px] text-text-tertiary uppercase mr-1">Half Day:</span>
                    <span className="font-data text-sm text-secondary">{s.halfDay}</span>
                  </div>
                  <div className="lg:text-center">
                    <span className="lg:hidden font-caption text-[11px] text-text-tertiary uppercase mr-1">Days:</span>
                    <span className="font-data text-sm text-text-primary">{s.marked}</span>
                  </div>
                  <div className="lg:text-center">
                    <span className="lg:hidden font-caption text-[11px] text-text-tertiary uppercase mr-1">Rate:</span>
                    <span className="font-data text-sm text-text-primary">{s.marked > 0 ? `${s.attendanceRate}%` : '—'}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Grid view */}
      {displayMode === 'grid' && data && (
        <AttendanceGrid rankedStaff={rankedStaff} data={data} />
      )}
    </div>
  );
};

export default AttendanceReportPanel;
