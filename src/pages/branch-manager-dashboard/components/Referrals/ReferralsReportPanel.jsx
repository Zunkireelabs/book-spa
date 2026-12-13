import { friendlyError } from '../../../../utils/friendlyError';
import { Checkbox } from 'components/base/checkbox/checkbox';
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import Icon from '../../../../components/AppIcon';
import FilterBar from '../../../../components/ui/FilterBar';
import CustomSelect from '../../../../components/ui/CustomSelect';
import { PERIOD_PRESETS, getPeriodRange, getTodayISO } from '../../../../utils/periodPresets';
import { getReferralsReport, setReferralCommission } from '../../../../services/api';
import Button from 'components/ui/Button';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { rowStop } from '../Area/listKit';

function formatNPR(amount) {
  return `NPR ${Number(amount || 0).toLocaleString('en-IN')}`;
}

function formatDateOnly(d) {
  if (!d) return '—';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric',
  });
}

function commissionLabel(type, value) {
  if (!type) return 'Not set';
  if (type === 'percentage') return `${Number(value)}%`;
  return formatNPR(value);
}

const TYPE_OPTIONS = [
  { value: 'percentage', label: '%' },
  { value: 'amount', label: 'NPR' },
];

const ReferralsReportPanel = ({ branchId }) => {
  const today = getTodayISO();
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [mode, setMode] = useState('all'); // 'all' | 'preset' | 'custom'
  const [activePreset, setActivePreset] = useState('monthly');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [appliedFrom, setAppliedFrom] = useState('');
  const [appliedTo, setAppliedTo] = useState('');

  const [expanded, setExpanded] = useState(() => new Set());
  const [editing, setEditing] = useState(null); // bookingId being edited
  const [editType, setEditType] = useState('percentage');
  const [editValue, setEditValue] = useState('');
  const [saving, setSaving] = useState(false);

  const [selectedGroups, setSelectedGroups] = useState(() => new Set());
  const [bulkType, setBulkType] = useState('percentage');
  const [bulkValue, setBulkValue] = useState('');
  const [bulkSaving, setBulkSaving] = useState(false);

  const [sortKey, setSortKey] = useState('commission'); // 'name' | 'commission' | 'bookings'
  const [sortDir, setSortDir] = useState('desc');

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
    const { data, error: err } = await getReferralsReport({ branchId, from: range.from, to: range.to });
    if (err) {
      setError(friendlyError(err, 'Failed to load referrals.'));
    } else {
      setGroups(data || []);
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
    if (!q) return groups;
    return groups
      .map(g => {
        if (g.referredBy.toLowerCase().includes(q)) return g;
        const bookings = g.bookings.filter(b =>
          (b.customerName || '').toLowerCase().includes(q) ||
          (b.bookingNumber || '').toLowerCase().includes(q) ||
          (b.serviceName || '').toLowerCase().includes(q)
        );
        if (bookings.length === 0) return null;
        const totalCommission = Math.round(bookings.reduce((s, b) => s + Number(b.commission || 0), 0) * 100) / 100;
        return { ...g, bookings, bookingCount: bookings.length, totalCommission };
      })
      .filter(Boolean);
  }, [groups, searchQuery]);

  const totalCommission = useMemo(
    () => filtered.reduce((s, g) => s + Number(g.totalCommission || 0), 0),
    [filtered]
  );
  const totalBookings = useMemo(
    () => filtered.reduce((s, g) => s + g.bookingCount, 0),
    [filtered]
  );

  const sorted = useMemo(() => {
    const arr = [...filtered];
    const dir = sortDir === 'asc' ? 1 : -1;
    arr.sort((a, b) => {
      if (sortKey === 'name') return dir * a.referredBy.localeCompare(b.referredBy);
      if (sortKey === 'bookings') return dir * (a.bookingCount - b.bookingCount);
      return dir * (Number(a.totalCommission) - Number(b.totalCommission));
    });
    return arr;
  }, [filtered, sortKey, sortDir]);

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

  const sortAria = (key) => (sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none');

  const toggleExpand = (key) => {
    setExpanded(prev => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  };

  const selectedInView = useMemo(
    () => filtered.filter(g => selectedGroups.has(g.referredBy)).length,
    [filtered, selectedGroups]
  );
  const allSelected = filtered.length > 0 && selectedInView === filtered.length;

  const toggleSelect = (key) => {
    setSelectedGroups(prev => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedGroups(allSelected ? new Set() : new Set(filtered.map(g => g.referredBy)));
  };

  const applyBulk = async () => {
    const v = Number(bulkValue);
    if (!(v >= 0) || (bulkType === 'percentage' && v > 100)) {
      setError(bulkType === 'percentage' ? 'Percentage must be between 0 and 100.' : 'Amount must be zero or more.');
      return;
    }
    const ids = [];
    filtered.forEach(g => {
      if (selectedGroups.has(g.referredBy)) g.bookings.forEach(b => ids.push(b.bookingId));
    });
    if (ids.length === 0) return;
    setBulkSaving(true);
    setError(null);
    const results = await Promise.all(
      ids.map(id => setReferralCommission({ bookingId: id, commissionType: bulkType, commissionValue: v }))
    );
    setBulkSaving(false);
    const failed = results.filter(r => r.error).length;
    if (failed > 0) {
      setError(`Updated ${ids.length - failed} of ${ids.length} booking(s). ${failed} could not be changed (the day may be closed).`);
    }
    setSelectedGroups(new Set());
    setBulkValue('');
    await load();
  };

  const startEdit = (b) => {
    setEditing(b.bookingId);
    setEditType(b.commissionType || 'percentage');
    setEditValue(b.commissionValue != null ? String(b.commissionValue) : '');
  };

  const saveEdit = async (bookingId) => {
    const v = Number(editValue);
    if (!(v >= 0) || (editType === 'percentage' && v > 100)) {
      setError(editType === 'percentage' ? 'Percentage must be between 0 and 100.' : 'Amount must be zero or more.');
      return;
    }
    setSaving(true);
    const { error: err } = await setReferralCommission({ bookingId, commissionType: editType, commissionValue: v });
    setSaving(false);
    if (err) {
      setError(friendlyError(err, 'Failed to save commission.'));
      return;
    }
    setEditing(null);
    await load();
  };

  const clearEdit = async (bookingId) => {
    setSaving(true);
    const { error: err } = await setReferralCommission({ bookingId, commissionType: null, commissionValue: null });
    setSaving(false);
    if (err) {
      setError(friendlyError(err, 'Failed to clear commission.'));
      return;
    }
    setEditing(null);
    await load();
  };

  const handleExportCSV = () => {
    if (!filtered.length) return;
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Referrer', 'Customer', 'Booking #', 'Date', 'Service', 'Final', 'Commission Rule', 'Commission Earned'];
    let csv = header.join(',') + '\n';
    sorted.forEach((g) => {
      g.bookings.forEach((b) => {
        csv += [
          esc(g.referredBy),
          esc(b.customerName),
          esc(b.bookingNumber),
          esc(formatDateOnly(b.date)),
          esc(b.serviceName),
          esc(b.finalAmount),
          esc(commissionLabel(b.commissionType, b.commissionValue)),
          esc(b.commission),
        ].join(',') + '\n';
      });
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'referrals-report.csv';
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
          <h3 className="font-heading font-heading-semibold text-lg text-text-primary">Referrals Report</h3>
          <p className="font-body text-sm text-text-secondary">
            {loading
              ? 'Loading…'
              : `${formatNPR(totalCommission)} commission across ${totalBookings} paid booking${totalBookings !== 1 ? 's' : ''}`}
          </p>
        </div>
        {filtered.length > 0 && (
          <Button variant="secondary" iconName="Download" onClick={handleExportCSV}>Export CSV</Button>
        )}
      </div>

      {/* Filters */}
      <FilterBar
        count={{ value: totalBookings, label: totalBookings === 1 ? 'Booking' : 'Bookings' }}
        search={{ value: searchQuery, onChange: setSearchQuery, placeholder: 'Search by referrer, customer, or booking…' }}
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

      {/* Bulk-apply bar */}
      {selectedInView > 0 && (
        <div className="flex items-center gap-3 flex-wrap p-3 bg-primary/5 border border-primary/20 rounded-spa">
          <span className="font-body font-body-medium text-sm text-text-primary whitespace-nowrap">
            {selectedInView} referrer{selectedInView !== 1 ? 's' : ''} selected
          </span>
          <span className="font-body text-xs text-text-secondary">Apply commission to all their paid bookings:</span>
          <div className="w-20">
            <CustomSelect options={TYPE_OPTIONS} value={bulkType} onChange={setBulkType} size="sm" />
          </div>
          <input
            type="number"
            min="0"
            step="0.01"
            value={bulkValue}
            onChange={(e) => setBulkValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') applyBulk(); }}
            placeholder={bulkType === 'percentage' ? '%' : 'NPR'}
            className="w-24 rounded-spa border border-border bg-surface px-2 py-1.5 font-data text-sm text-text-primary focus:outline-hidden focus:ring-2 focus:ring-primary/50 focus:border-primary"
          />
          <Button variant="primary" onClick={applyBulk} disabled={bulkValue === ''} loading={bulkSaving}>{bulkSaving ? 'Applying…' : 'Apply'}</Button>
          <Button variant="secondary" onClick={() => setSelectedGroups(new Set())}>Clear</Button>
        </div>
      )}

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
            <p className="font-body text-sm text-text-secondary">Loading referrals...</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center">
            <Icon name="UserPlus" size={32} className="text-text-tertiary mx-auto mb-3" />
            <p className="font-body text-sm text-text-secondary">
              {groups.length === 0
                ? 'No paid bookings with a referrer in this period.'
                : 'No referrals match the current filters.'}
            </p>
          </div>
        ) : (
          <Table aria-label="Referrals report" size="sm">
            <TableHeader>
              <TableColumn id="select" className="w-10">
                <Checkbox size="sm" slot={null} aria-label="Select all" isSelected={allSelected} isIndeterminate={selectedInView > 0 && !allSelected} onChange={toggleSelectAll} />
              </TableColumn>
              <TableColumn id="name" isRowHeader aria-sort={sortAria('name')}>
                <Button variant="ghost" size="xs" onClick={() => handleSort('name')}>
                  <span>Referred By</span>{sortIcon('name')}
                </Button>
              </TableColumn>
              <TableColumn id="commission" className="text-end" aria-sort={sortAria('commission')}>
                <Button variant="ghost" size="xs" onClick={() => handleSort('commission')}>
                  <span>Commission</span>{sortIcon('commission')}
                </Button>
              </TableColumn>
              <TableColumn id="bookings" className="text-end" aria-sort={sortAria('bookings')}>
                <Button variant="ghost" size="xs" onClick={() => handleSort('bookings')}>
                  <span># Bookings</span>{sortIcon('bookings')}
                </Button>
              </TableColumn>
              <TableColumn id="toggle" className="w-10"><span className="sr-only">Expand</span></TableColumn>
            </TableHeader>
            <TableBody>
              {[
                ...sorted.flatMap((g) => {
                  const key = g.referredBy;
                  const isOpen = expanded.has(key);
                  return [
                    <TableRow key={key} id={key} onAction={() => toggleExpand(key)}>
                      <TableCell>
                        <div {...rowStop}>
                          <Checkbox size="sm" slot={null} aria-label={`Select ${g.referredBy}`} isSelected={selectedGroups.has(key)} onChange={() => toggleSelect(key)} />
                        </div>
                      </TableCell>
                      <TableCell>
                        <span className="inline-flex items-center gap-1.5 font-body font-body-medium text-sm text-text-primary">
                          <Icon name="UserCheck" size={15} className="text-primary" />
                          {g.referredBy}
                        </span>
                      </TableCell>
                      <TableCell className="text-end-medium text-sm text-success font-semibold whitespace-nowrap">
                        {formatNPR(g.totalCommission)}
                      </TableCell>
                      <TableCell className="text-end text-sm text-text-secondary whitespace-nowrap">
                        {g.bookingCount}
                      </TableCell>
                      <TableCell className="text-text-tertiary">
                        <Icon name={isOpen ? 'ChevronUp' : 'ChevronDown'} size={16} />
                      </TableCell>
                    </TableRow>,
                    ...(isOpen ? g.bookings.map((b) => (
                      <TableRow key={`${key}::${b.bookingId}`} id={`${key}::${b.bookingId}`} className="bg-background/30">
                        <TableCell colSpan={5}>
                          <div {...rowStop} className="flex items-center justify-between gap-3 flex-wrap pl-4">
                            <div className="min-w-0">
                              <span className="font-body font-body-medium text-sm text-text-primary">{b.customerName}</span>
                              <span className="font-body text-xs text-text-secondary ml-2">
                                #{b.bookingNumber} · {b.serviceName} · {formatDateOnly(b.date)} · {formatNPR(b.finalAmount)}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              {editing === b.bookingId ? (
                                <div className="flex items-center gap-1.5">
                                  <div className="w-20">
                                    <CustomSelect options={TYPE_OPTIONS} value={editType} onChange={setEditType} size="sm" />
                                  </div>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    autoFocus
                                    value={editValue}
                                    onChange={(e) => setEditValue(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === 'Enter') saveEdit(b.bookingId); }}
                                    placeholder={editType === 'percentage' ? '%' : 'NPR'}
                                    className="w-24 rounded-spa border border-border bg-surface px-2 py-1 font-data text-xs text-text-primary focus:outline-hidden focus:ring-2 focus:ring-primary/50 focus:border-primary"
                                  />
                                  <Button variant="primary" size="xs" onClick={() => saveEdit(b.bookingId)} disabled={saving || editValue === ''}>Save</Button>
                                  {b.commissionType && (
                                    <Button variant="secondary" size="xs" onClick={() => clearEdit(b.bookingId)} disabled={saving}>Clear</Button>
                                  )}
                                  <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label="Cancel edit" onClick={() => setEditing(null)} />
                                </div>
                              ) : (
                                <>
                                  <span className="font-body text-xs text-text-secondary">
                                    Rule: <span className="text-text-primary font-body-medium">{commissionLabel(b.commissionType, b.commissionValue)}</span>
                                  </span>
                                  <span className="font-data text-sm text-success font-semibold w-24 text-end">
                                    {formatNPR(b.commission)}
                                  </span>
                                  <Button variant="secondary" size="xs" iconName="Pencil" onClick={() => startEdit(b)}>{b.commissionType ? 'Edit' : 'Set'}</Button>
                                </>
                              )}
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    )) : []),
                  ];
                }),
                <TableRow key="total" id="total" className="bg-background font-semibold">
                  <TableCell>{null}</TableCell>
                  <TableCell className="font-body font-body-semibold text-sm text-text-primary">Total</TableCell>
                  <TableCell className="text-end-semibold text-sm text-success whitespace-nowrap">
                    {formatNPR(totalCommission)}
                  </TableCell>
                  <TableCell className="text-end text-sm text-text-secondary">{totalBookings}</TableCell>
                  <TableCell>{null}</TableCell>
                </TableRow>,
              ]}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
};

export default ReferralsReportPanel;
