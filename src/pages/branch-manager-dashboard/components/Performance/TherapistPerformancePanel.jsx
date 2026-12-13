import { friendlyError } from '../../../../utils/friendlyError';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Icon from '../../../../components/AppIcon';
import FilterBar from '../../../../components/ui/FilterBar';
import { PERIOD_PRESETS, getPeriodRange, getTodayISO } from '../../../../utils/periodPresets';
import { getTherapistPerformance } from '../../../../services/api';
import TherapistDetailView from './TherapistDetailView';
import { useIndustry } from '../../../../hooks/useIndustry';
import Button from 'components/ui/Button';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

function getTier(score) {
  if (score >= 85) return { label: 'Top Performer', color: 'bg-success/10 text-success' };
  if (score >= 70) return { label: 'Strong', color: 'bg-primary/10 text-primary' };
  if (score >= 55) return { label: 'Average', color: 'bg-warning/10 text-warning' };
  return { label: 'Needs Attention', color: 'bg-error/10 text-error' };
}

function ScoreBadge({ score }) {
  const tier = getTier(score);
  return (
    <div className="flex items-center space-x-2">
      <span className="font-data font-data-medium text-sm text-text-primary">{score}</span>
      <span className={`inline-flex items-center px-2 py-0.5 rounded-sm font-caption font-caption-medium text-caption-2-regular ${tier.color}`}>
        {tier.label}
      </span>
    </div>
  );
}

function formatHours(h) {
  return `${Number(h || 0).toLocaleString('en-IN', { maximumFractionDigits: 1 })}h`;
}

const TherapistPerformancePanel = ({ branchId }) => {
  const { staffLabel, staffLabelPlural } = useIndustry();
  const today = getTodayISO();

  const [activePreset, setActivePreset] = useState('monthly');
  const [mode, setMode] = useState('preset'); // 'preset' | 'custom'
  const [customFrom, setCustomFrom] = useState('');   // live input value
  const [customTo, setCustomTo] = useState('');       // live input value
  const [appliedFrom, setAppliedFrom] = useState(''); // committed on Apply
  const [appliedTo, setAppliedTo] = useState('');     // committed on Apply
  const [searchQuery, setSearchQuery] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedTherapist, setSelectedTherapist] = useState(null); // { id, name } | null

  // Range is driven by APPLIED dates so editing the pickers doesn't re-fetch
  // until the user clicks Apply.
  const range = useMemo(() => {
    if (mode === 'custom' && appliedFrom) {
      return { fromDate: appliedFrom, toDate: appliedTo || today };
    }
    const { startDate, endDate } = getPeriodRange(activePreset);
    return { fromDate: startDate, toDate: endDate };
  }, [mode, activePreset, appliedFrom, appliedTo, today]);

  // True when the inputs differ from what's currently applied (pending Apply).
  const customDirty = customFrom && (customFrom !== appliedFrom || customTo !== appliedTo);

  const loadData = useCallback(async () => {
    if (!branchId) return;
    setLoading(true);
    setError(null);

    const result = await getTherapistPerformance({ branchId, ...range });

    if (result.error) {
      setError(friendlyError(result.error, 'Failed to load performance data.'));
      setLoading(false);
      return;
    }

    setData(result.data);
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

  const visibleTherapists = useMemo(() => {
    const all = data?.therapists || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return all;
    return all.filter((t) => (t.therapistName || '').toLowerCase().includes(q));
  }, [data, searchQuery]);

  const sel = useRowSelection(useMemo(() => visibleTherapists.map((t) => String(t.therapistId)), [visibleTherapists]));
  const tableRef = useRef(null);

  const handleExportCSV = () => {
    const rows = visibleTherapists;
    if (!rows.length) return;
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Rank', staffLabel, 'Score', 'Tier', 'Services', 'Customers', 'Worked (h)', 'Occupied (h)', 'Utilization %'];
    let csv = header.join(',') + '\n';
    rows.forEach((t, idx) => {
      csv += [
        idx + 1,
        esc(t.therapistName),
        t.performanceScore,
        esc(getTier(t.performanceScore).label),
        t.servicesCompleted,
        t.customersAttended,
        t.workedHours,
        t.occupiedHours,
        t.utilizationRate,
      ].join(',') + '\n';
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `performance-report-${data?.periodStart || ''}-to-${data?.periodEnd || ''}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // ── Drill-down: therapist detail view replaces this whole panel ──────────
  if (selectedTherapist) {
    return (
      <TherapistDetailView
        therapistId={selectedTherapist.id}
        therapistName={selectedTherapist.name}
        branchId={branchId}
        onBack={() => setSelectedTherapist(null)}
        backLabel="Back to Performance"
      />
    );
  }

  // ── Loading ────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="space-y-4">
        <div className="bg-surface rounded-spa-lg border border-border p-6 animate-pulse">
          <div className="h-5 bg-background rounded-sm w-48 mb-4" />
          <div className="space-y-3">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="h-12 bg-background rounded-sm" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ── Error ──────────────────────────────────────────────────
  if (error) {
    return (
      <div className="bg-error/5 border border-error/20 rounded-spa p-4 flex items-center space-x-3">
        <Icon name="AlertCircle" size={18} className="text-error shrink-0" />
        <p className="font-body text-sm text-error">{error}</p>
        <Button variant="secondary" size="sm" onClick={loadData} className="ml-auto">Retry</Button>
      </div>
    );
  }

  const therapists = visibleTherapists;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-heading font-heading-semibold text-xl text-text-primary">{staffLabel} Performance Index</h2>
          <p className="font-body text-sm text-text-secondary">
            Ranked by weighted performance score. Click a {staffLabel.toLowerCase()} for the full breakdown.
            {data && ` Period: ${data.periodStart} to ${data.periodEnd}`}
          </p>
        </div>
        {therapists.length > 0 && (
          <Button variant="secondary" iconName="Download" onClick={handleExportCSV}>Export CSV</Button>
        )}
      </div>

      {/* Filters */}
      <FilterBar
        count={{ value: therapists.length, label: therapists.length === 1 ? staffLabel : staffLabelPlural }}
        search={{ value: searchQuery, onChange: setSearchQuery, placeholder: `Search ${staffLabel.toLowerCase()} by name…` }}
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
      />

      {/* Tier Legend */}
      <div className="flex flex-wrap items-center gap-3">
        {[
          { label: 'Top Performer (85+)', color: 'bg-success' },
          { label: 'Strong (70–84)', color: 'bg-primary' },
          { label: 'Average (55–69)', color: 'bg-warning' },
          { label: 'Needs Attention (<55)', color: 'bg-error' },
        ].map(t => (
          <div key={t.label} className="flex items-center space-x-1.5">
            <span className={`w-2.5 h-2.5 rounded-full ${t.color}`} />
            <span className="font-caption font-caption-normal text-caption-2-regular text-text-tertiary">{t.label}</span>
          </div>
        ))}
      </div>

      {/* Table */}
      <div className="bg-surface rounded-spa-lg border border-border overflow-hidden">
        {therapists.length === 0 ? (
          <div className="p-12 text-center">
            <Icon name="Users" size={40} className="text-text-tertiary mx-auto mb-3" />
            <h3 className="font-body font-body-medium text-sm text-text-primary mb-1">No Performance Data</h3>
            <p className="font-body text-xs text-text-tertiary">No active {staffLabelPlural.toLowerCase()} or bookings found for this period.</p>
          </div>
        ) : (
          <>
          <div className="hidden md:block">
            <BulkBar sel={sel} tableRef={tableRef} name="performance" />
            <Table ref={tableRef} {...sel.props} aria-label="Performance" size="sm" className="min-w-[720px]">
              <TableHeader>
                {selectColumn()}
                <TableColumn id="rank" className="w-12">#</TableColumn>
                <TableColumn id="name" isRowHeader>{staffLabel}</TableColumn>
                <TableColumn id="score">Score</TableColumn>
                <TableColumn id="services" className="text-end">Services</TableColumn>
                <TableColumn id="customers" className="text-end">Customers</TableColumn>
                <TableColumn id="worked" className="text-end">Worked</TableColumn>
                <TableColumn id="occupied" className="text-end">Occupied</TableColumn>
                <TableColumn id="util" className="text-end">Utilization</TableColumn>
                {actionColumn()}
              </TableHeader>
              <TableBody>
                {therapists.map((t, idx) => {
                  const rank = idx + 1;
                  return (
                    <TableRow
                      key={t.therapistId}
                      id={String(t.therapistId)}
                      onAction={() => setSelectedTherapist({ id: t.therapistId, name: t.therapistName })}
                      className="cursor-pointer hover:bg-background-secondary-hover"
                    >
                      {selectCell(t.therapistName)}
                      {/* Rank */}
                      <TableCell>
                        <span className={`inline-flex items-center justify-center w-7 h-7 rounded-full font-data font-data-medium text-xs ${
                          rank <= 3 ? 'bg-accent/10 text-accent' : 'bg-background text-text-tertiary'
                        }`}>
                          {rank}
                        </span>
                      </TableCell>

                      {/* Therapist */}
                      <TableCell>
                        <div className="flex items-center space-x-2 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                            <Icon name="User" size={14} className="text-primary" />
                          </div>
                          <span className="font-body font-body-medium text-sm text-text-primary truncate">{t.therapistName}</span>
                          <Icon name="ChevronRight" size={14} className="text-text-tertiary ml-auto shrink-0" />
                        </div>
                      </TableCell>

                      {/* Score */}
                      <TableCell>
                        <ScoreBadge score={t.performanceScore} />
                      </TableCell>

                      {/* Services */}
                      <TableCell className="text-end tabular-nums">
                        <span className="font-data font-data-normal text-sm text-text-primary">{t.servicesCompleted}</span>
                      </TableCell>

                      {/* Customers */}
                      <TableCell className="text-end tabular-nums">
                        <span className="font-data font-data-normal text-sm text-text-primary">{t.customersAttended}</span>
                      </TableCell>

                      {/* Worked */}
                      <TableCell className="text-end tabular-nums">
                        <span className="font-data font-data-normal text-sm text-text-primary">{formatHours(t.workedHours)}</span>
                      </TableCell>

                      {/* Occupied */}
                      <TableCell className="text-end tabular-nums">
                        <span className="font-data font-data-normal text-sm text-text-primary">{formatHours(t.occupiedHours)}</span>
                      </TableCell>

                      {/* Utilization */}
                      <TableCell className="text-end tabular-nums">
                        <span className={`font-data font-data-normal text-sm ${
                          t.utilizationRate >= 70 ? 'text-success' : t.utilizationRate >= 40 ? 'text-warning' : 'text-error'
                        }`}>
                          {t.utilizationRate}%
                        </span>
                      </TableCell>
                      {actionCell(<RowMenu label={t.therapistName} items={[{ label: 'Open', icon: 'ExternalLink', onClick: () => setSelectedTherapist({ id: t.therapistId, name: t.therapistName }) }]} />)}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {/* Mobile card stack */}
          <div className="md:hidden divide-y divide-border">
            {therapists.map((t, idx) => {
              const rank = idx + 1;
              return (
                <div
                  key={t.therapistId}
                  onClick={() => setSelectedTherapist({ id: t.therapistId, name: t.therapistName })}
                  role="button"
                  tabIndex={0}
                  className="p-4 space-y-3 cursor-pointer active:bg-background/40"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`inline-flex items-center justify-center w-7 h-7 rounded-full font-data font-data-medium text-xs shrink-0 ${
                        rank <= 3 ? 'bg-accent/10 text-accent' : 'bg-background text-text-tertiary'
                      }`}>
                        {rank}
                      </span>
                      <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                        <Icon name="User" size={14} className="text-primary" />
                      </div>
                      <span className="font-body font-body-medium text-sm text-text-primary truncate">{t.therapistName}</span>
                      <Icon name="ChevronRight" size={14} className="text-text-tertiary shrink-0" />
                    </div>
                    <ScoreBadge score={t.performanceScore} />
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-text-tertiary text-xs">Services</span>
                      <span className="font-data font-data-normal text-text-primary">{t.servicesCompleted}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-tertiary text-xs">Customers</span>
                      <span className="font-data font-data-normal text-text-primary">{t.customersAttended}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-tertiary text-xs">Worked</span>
                      <span className="font-data font-data-normal text-text-primary">{formatHours(t.workedHours)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-tertiary text-xs">Occupied</span>
                      <span className="font-data font-data-normal text-text-primary">{formatHours(t.occupiedHours)}</span>
                    </div>
                    <div className="flex justify-between col-span-2">
                      <span className="text-text-tertiary text-xs">Utilization</span>
                      <span className={`font-data font-data-normal ${
                        t.utilizationRate >= 70 ? 'text-success' : t.utilizationRate >= 40 ? 'text-warning' : 'text-error'
                      }`}>{t.utilizationRate}%</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          </>
        )}
      </div>
    </div>
  );
};

export default TherapistPerformancePanel;
