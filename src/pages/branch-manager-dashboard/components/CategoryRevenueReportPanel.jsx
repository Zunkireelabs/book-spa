import { friendlyError } from '../../../utils/friendlyError';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Icon from '../../../components/AppIcon';
import FilterBar from '../../../components/ui/FilterBar';
import { PERIOD_PRESETS, getPeriodRange, getTodayISO } from '../../../utils/periodPresets';
import { getCategoryRevenueByBranch } from '../../../services/api';
import { wordBranchCap } from '../../../utils/industryTerms';
import Button from 'components/ui/Button';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

function formatNPR(amount) {
  return `NPR ${Number(amount || 0).toLocaleString('en-IN')}`;
}

const EMPTY_DATA = { branches: [], categories: [], branchTotals: {}, grandTotalRevenue: 0, grandTotalCount: 0 };

const CategoryRevenueReportPanel = ({ branchId }) => {
  const today = getTodayISO();
  const [data, setData] = useState(EMPTY_DATA);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [mode, setMode] = useState('all'); // 'all' | 'preset' | 'custom'
  const [activePreset, setActivePreset] = useState('monthly');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [appliedFrom, setAppliedFrom] = useState('');
  const [appliedTo, setAppliedTo] = useState('');

  const [sortKey, setSortKey] = useState('total'); // 'name' | 'total'
  const [sortDir, setSortDir] = useState('desc');

  const [expanded, setExpanded] = useState(() => new Set());
  const toggleExpand = (key) => {
    setExpanded(prev => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  };

  const isPreset = mode === 'preset';

  const range = useMemo(() => {
    if (mode === 'all') return { from: undefined, to: undefined };
    if (mode === 'custom' && appliedFrom) {
      return { from: appliedFrom, to: appliedTo || today };
    }
    const r = getPeriodRange(activePreset);
    return { from: r.startDate, to: r.endDate };
  }, [mode, activePreset, appliedFrom, appliedTo, today]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data: result, error: err } = await getCategoryRevenueByBranch({ branchId, from: range.from, to: range.to });
    if (err) {
      setError(friendlyError(err, 'Failed to load category revenue.'));
    } else {
      setData(result || EMPTY_DATA);
    }
    setLoading(false);
  }, [branchId, range.from, range.to]);

  useEffect(() => { load(); }, [load]);

  const customDirty = customFrom && (customFrom !== appliedFrom || customTo !== appliedTo);

  const handleCustomApply = () => {
    if (!customFrom) return;
    setAppliedFrom(customFrom);
    setAppliedTo(customTo);
    setMode('custom');
  };

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return data.categories;
    return data.categories.filter(c => c.categoryName.toLowerCase().includes(q));
  }, [data.categories, searchQuery]);

  const sorted = useMemo(() => {
    const arr = [...filtered];
    const dir = sortDir === 'asc' ? 1 : -1;
    arr.sort((a, b) => {
      if (sortKey === 'name') return dir * a.categoryName.localeCompare(b.categoryName);
      return dir * (a.totalRevenue - b.totalRevenue);
    });
    return arr;
  }, [filtered, sortKey, sortDir]);

  const sel = useRowSelection(useMemo(() => sorted.map((r) => r.categoryName), [sorted]));
  const tableRef = useRef(null);

  const handleSort = (key) => {
    if (sortKey === key) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  const sortIcon = (key) => (
    <Icon
      name={sortKey === key ? (sortDir === 'asc' ? 'ChevronUp' : 'ChevronDown') : 'ChevronsUpDown'}
      size={14}
      className={sortKey === key ? 'text-primary' : 'text-text-tertiary'}
    />
  );

  const handleExportCSV = () => {
    if (!filtered.length) return;
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Category', `${wordBranchCap()}`, 'Revenue', 'Bookings'];
    let csv = header.join(',') + '\n';
    sorted.forEach((c) => {
      data.branches.forEach((b) => {
        const cell = c.byBranch[b.id];
        if (!cell) return;
        csv += [esc(c.categoryName), esc(b.name), esc(cell.revenue), esc(cell.count)].join(',') + '\n';
      });
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'category-revenue-report.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const presetItems = [
    { label: 'All Time', active: mode === 'all', onClick: () => setMode('all') },
    ...PERIOD_PRESETS.map((p) => ({
      label: p.label,
      active: isPreset && activePreset === p.id,
      onClick: () => { setMode('preset'); setActivePreset(p.id); },
    })),
  ];

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-heading font-heading-semibold text-lg text-text-primary">Sales by Category</h3>
          <p className="font-body text-sm text-text-secondary">
            {loading
              ? 'Loading…'
              : `${formatNPR(data.grandTotalRevenue)} across ${data.grandTotalCount} paid booking${data.grandTotalCount !== 1 ? 's' : ''}`}
          </p>
        </div>
        {filtered.length > 0 && (
          <Button variant="secondary" iconName="Download" onClick={handleExportCSV}>Export CSV</Button>
        )}
      </div>

      {/* Filters */}
      <FilterBar
        count={{ value: data.grandTotalCount, label: data.grandTotalCount === 1 ? 'Booking' : 'Bookings' }}
        search={{ value: searchQuery, onChange: setSearchQuery, placeholder: 'Search by category…' }}
        presets={presetItems}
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
        hasActiveFilters={searchQuery.trim().length > 0}
        onClear={() => setSearchQuery('')}
      />

      {/* Error */}
      {error && (
        <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-sm">
          <Icon name="AlertCircle" size={16} />
          <span>{error}</span>
        </div>
      )}

      {/* Table */}
      <div className="bg-surface border border-border rounded-spa overflow-hidden">
        {loading ? (
          <div className="py-12 text-center">
            <div className="animate-spin w-8 h-8 border-2 border-primary border-t-transparent rounded-full mx-auto mb-3" />
            <p className="font-body text-sm text-text-secondary">Loading category revenue...</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center">
            <Icon name="Tags" size={32} className="text-text-tertiary mx-auto mb-3" />
            <p className="font-body text-sm text-text-secondary">
              {data.categories.length === 0
                ? 'No paid bookings in this period.'
                : 'No categories match the current filters.'}
            </p>
          </div>
        ) : (
          <>
          <BulkBar sel={sel} tableRef={tableRef} name="category-revenue" />
          <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Revenue by category" size="sm">
            <TableHeader>
              {selectColumn()}
              <TableColumn id="name" isRowHeader>
                <Button variant="ghost" size="xs" onClick={() => handleSort('name')}>
                  <span>Category</span>{sortIcon('name')}
                </Button>
              </TableColumn>
              <TableColumn id="total" className="text-end">
                <Button variant="ghost" size="xs" onClick={() => handleSort('total')} className="ml-auto">
                  <span>Total</span>{sortIcon('total')}
                </Button>
              </TableColumn>
              <TableColumn id="count" className="text-end"># Bookings</TableColumn>
              <TableColumn id="chevron" className="w-10" />
              {actionColumn()}
            </TableHeader>
            <TableBody>
              {[
                ...sorted.flatMap((c) => {
                  const key = c.categoryName;
                  const isOpen = expanded.has(key);
                  const branchRows = data.branches.filter(b => c.byBranch[b.id]);
                  return [
                    <TableRow
                      key={key}
                      id={key}
                      onAction={() => toggleExpand(key)}
                      className="cursor-pointer hover:bg-background-secondary-hover"
                    >
                      {selectCell(c.categoryName)}
                      <TableCell>
                        <span className="font-body font-body-medium text-sm text-text-primary">{c.categoryName}</span>
                      </TableCell>
                      <TableCell className="text-end tabular-nums-medium text-sm text-success font-semibold whitespace-nowrap">
                        {formatNPR(c.totalRevenue)}
                      </TableCell>
                      <TableCell className="text-end tabular-nums text-sm text-text-secondary whitespace-nowrap">
                        {c.totalCount}
                      </TableCell>
                      <TableCell className="text-text-tertiary">
                        <Icon name={isOpen ? 'ChevronUp' : 'ChevronDown'} size={16} />
                      </TableCell>
                      {actionCell(<RowMenu label={c.categoryName} items={[{ label: isOpen ? 'Hide breakdown' : 'Show breakdown', icon: isOpen ? 'ChevronUp' : 'ChevronDown', onClick: () => toggleExpand(key) }]} />)}
                    </TableRow>,
                    ...(isOpen ? branchRows : []).map((b) => (
                      <TableRow key={`${key}::${b.id}`} id={`${key}::${b.id}`} className="bg-background-secondary-default" isDisabled>
                        <TableCell />
                        <TableCell colSpan={5}>
                          <div className="flex items-center justify-between gap-3 flex-wrap pl-4">
                            <span className="inline-flex items-center gap-1.5 font-body text-sm text-text-primary">
                              <Icon name="Building2" size={14} className="text-primary" />
                              {b.name}
                            </span>
                            <div className="flex items-center gap-4 shrink-0">
                              <span className="font-body text-xs text-text-secondary">
                                {c.byBranch[b.id].count} booking{c.byBranch[b.id].count !== 1 ? 's' : ''}
                              </span>
                              <span className="font-data text-sm text-success font-semibold w-24 text-right tabular-nums">
                                {formatNPR(c.byBranch[b.id].revenue)}
                              </span>
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    )),
                  ];
                }),
                <TableRow key="__total" id="__total" isDisabled className="bg-background-secondary-default">
                  <TableCell />
                  <TableCell className="font-body font-body-semibold text-sm text-text-primary">Total</TableCell>
                  <TableCell className="text-end tabular-nums-semibold text-sm text-success whitespace-nowrap">
                    {formatNPR(data.grandTotalRevenue)}
                  </TableCell>
                  <TableCell className="text-end tabular-nums-semibold text-sm text-text-secondary whitespace-nowrap">
                    {data.grandTotalCount}
                  </TableCell>
                  <TableCell>{null}</TableCell>
                  <TableCell />
                </TableRow>,
              ]}
            </TableBody>
          </Table>
          </>
        )}
      </div>
    </div>
  );
};

export default CategoryRevenueReportPanel;
