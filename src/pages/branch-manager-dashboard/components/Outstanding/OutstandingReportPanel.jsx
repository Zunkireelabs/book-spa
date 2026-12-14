import { friendlyError } from '../../../../utils/friendlyError';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Icon from '../../../../components/AppIcon';
import Button from 'components/ui/Button';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { rowStop } from '../Area/listKit';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import FilterBar from '../../../../components/ui/FilterBar';
import CustomSelect from '../../../../components/ui/CustomSelect';
import PaymentModal from '../../../../components/ui/PaymentModal';
import { submitCheckout } from '../../../../services/checkoutSubmit';
import { PERIOD_PRESETS, getPeriodRange, getTodayISO } from '../../../../utils/periodPresets';
import { getOutstandingByStaff, fetchDueHolderNames, setDueHolder, recordPayment, getCustomerOutstandingBalance, recordBundledAllocations } from '../../../../services/api';
import Spotlight from '../../../../components/ui/Spotlight';
import { SHIPPED_AT, NOTICE_DAYS } from '../CRM/CustomersSpotlight';
import { daysBetween, nepalNow } from '../../../../utils/customerDirectory';
import SettledDueHistoryPanel from './SettledDueHistoryPanel';
import NeedsClosingSection from './NeedsClosingSection';
import { useAuth } from '../../../../contexts/AuthContext';
import Tooltip from 'components/ui/Tooltip';
import { recordTips } from '../../../../services/recordTips';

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

const UNASSIGNED_LABEL = 'Unassigned';

const OutstandingReportPanel = ({ branchId }) => {
  const { profile } = useAuth();
  const canAct = profile?.role !== 'admin_viewer'; // viewers read the report; no Pay / Assign
  const [view, setView] = useState('outstanding'); // 'outstanding' | 'settled'
  const today = getTodayISO();
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);

  // 'all' shows every outstanding balance regardless of date (the useful default
  // for cumulative credit); presets/custom narrow by booking date.
  const [mode, setMode] = useState('all'); // 'all' | 'preset' | 'custom'
  const [activePreset, setActivePreset] = useState('monthly');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [appliedFrom, setAppliedFrom] = useState('');
  const [appliedTo, setAppliedTo] = useState('');

  const [personFilter, setPersonFilter] = useState('');
  const [sortKey, setSortKey] = useState('due'); // 'customer' | 'responsible' | 'due'
  const [sortDir, setSortDir] = useState('desc');
  // bookingId currently being assigned a name → { value }
  const [assigning, setAssigning] = useState(null);
  const [assignName, setAssignName] = useState('');
  const [assignSaving, setAssignSaving] = useState(false);
  const [showAssignSuggestions, setShowAssignSuggestions] = useState(false);
  // row currently being paid (full row object, or null when closed)
  const [payingRow, setPayingRow] = useState(null);
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  // this customer's other outstanding bookings, auto-bundled into the same payment
  const [otherDueBookings, setOtherDueBookings] = useState([]);

  const filteredAssignSuggestions = useMemo(() => {
    const q = assignName.trim().toLowerCase();
    return suggestions
      .filter((n) => n && n.toLowerCase().includes(q) && n.toLowerCase() !== q)
      .slice(0, 6);
  }, [assignName, suggestions]);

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
    const { data, error: err } = await getOutstandingByStaff({ branchId, from: range.from, to: range.to });
    if (err) {
      setError(friendlyError(err, 'Failed to load outstanding balances.'));
    } else {
      setGroups(data || []);
    }
    setLoading(false);
  }, [branchId, range.from, range.to]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    let active = true;
    fetchDueHolderNames(branchId).then(({ data }) => {
      if (active && Array.isArray(data)) setSuggestions(data);
    });
    return () => { active = false; };
  }, [branchId]);

  const customDirty = customFrom && (customFrom !== appliedFrom || customTo !== appliedTo);

  const handleCustomApply = () => {
    if (!customFrom) return;
    setAppliedFrom(customFrom);
    setAppliedTo(customTo);
    setMode('custom');
  };

  // Flatten the grouped API response into one row per outstanding booking,
  // each carrying its responsible person.
  const rows = useMemo(() => {
    const out = [];
    groups.forEach((g) => {
      const responsible = g.dueHolderName || UNASSIGNED_LABEL;
      const isUnassigned = !g.dueHolderName;
      g.bookings.forEach((b) => out.push({ ...b, responsible, isUnassigned }));
    });
    return out;
  }, [groups]);

  const personOptions = useMemo(() => {
    const names = new Set();
    let hasUnassigned = false;
    rows.forEach((r) => { r.isUnassigned ? (hasUnassigned = true) : names.add(r.responsible); });
    const opts = [
      { value: '', label: 'All responsible persons' },
      ...Array.from(names).sort((a, b) => a.localeCompare(b)).map((n) => ({ value: n, label: n })),
    ];
    if (hasUnassigned) opts.push({ value: UNASSIGNED_LABEL, label: UNASSIGNED_LABEL });
    return opts;
  }, [rows]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = rows;
    if (personFilter) list = list.filter((r) => r.responsible === personFilter);
    if (q) {
      list = list.filter((r) =>
        (r.customerName || '').toLowerCase().includes(q) ||
        (r.customerPhone || '').toLowerCase().includes(q) ||
        (r.bookingNumber || '').toLowerCase().includes(q) ||
        (r.serviceName || '').toLowerCase().includes(q) ||
        r.responsible.toLowerCase().includes(q)
      );
    }
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortKey === 'due') return (Number(a.amountDue || 0) - Number(b.amountDue || 0)) * dir;
      if (sortKey === 'responsible') return a.responsible.localeCompare(b.responsible) * dir;
      return (a.customerName || '').localeCompare(b.customerName || '') * dir;
    });
  }, [rows, searchQuery, personFilter, sortKey, sortDir]);

  // Summed in paisa so float residue never shows.
  const totalOutstanding = useMemo(
    () => filtered.reduce((s, r) => s + Math.round(Number(r.amountDue || 0) * 100), 0) / 100,
    [filtered]
  );
  // Owed on closed (locked) days: still in the total, but it can't be collected from here.
  const lockedTotal = useMemo(
    () => filtered.filter((r) => r.isLocked).reduce((s, r) => s + Math.round(Number(r.amountDue || 0) * 100), 0) / 100,
    [filtered]
  );
  const totalBookings = filtered.length;
  const sel = useRowSelection(useMemo(() => filtered.map((r) => String(r.bookingId)), [filtered]));
  const tableRef = useRef(null);

  const handleSort = (key) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'due' ? 'desc' : 'asc');
    }
  };

  const sortIcon = (key) => {
    if (sortKey !== key) return 'ChevronsUpDown';
    return sortDir === 'asc' ? 'ChevronUp' : 'ChevronDown';
  };

  const sortAria = (key) => (sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none');

  const startAssign = (bookingId, current) => {
    setAssigning(bookingId);
    setAssignName(current || '');
    setShowAssignSuggestions(false);
  };

  const saveAssign = async (bookingId) => {
    const name = assignName.trim();
    if (!name) return;
    setAssignSaving(true);
    const { error: err } = await setDueHolder({ bookingId, dueHolderName: name });
    setAssignSaving(false);
    if (err) {
      setError(friendlyError(err, 'Failed to assign name.'));
      return;
    }
    setAssigning(null);
    setAssignName('');
    await load();
    fetchDueHolderNames(branchId).then(({ data }) => {
      if (Array.isArray(data)) setSuggestions(data);
    });
  };

  const openPay = async (row) => {
    setPayingRow(row);
    setOtherDueBookings([]);
    if (!row.customerPhone && !row.customerId) return;
    const { data } = await getCustomerOutstandingBalance({
      customerPhone: row.customerPhone,
      customerId: row.customerId,
      branchId,
      excludeBookingId: row.bookingId,
    });
    setOtherDueBookings(data?.bookings || []);
  };

  // ZNLY-233: every checkout goes through the one shared submit, so products on the bill are saved (never dropped); no products => the treatment-only path below.
  const handleRecordPayment = (payload) => submitCheckout({ bookingId: payingRow?.bookingId, payload, treatment: recordTreatmentOnly, onSaved: async () => { await load(); fetchDueHolderNames(branchId).then(({ data }) => { if (Array.isArray(data)) setSuggestions(data); }); } });
  const recordTreatmentOnly = async ({ tenders, additionalAllocations, dueHolderName, notes, tipSplits }) => {
    if (!payingRow) return { error: { message: 'No booking selected.' } };
    setPaymentSubmitting(true);
    // Pay the clicked row with its allocated tenders, then pay each bundled
    // other-outstanding booking with its own allocated tenders — PaymentModal
    // splits the entered amount across bookings and payment methods.
    const result = await recordPayment({ bookingId: payingRow.bookingId, tenders, dueHolderName, notes });
    if (result.error) {
      setPaymentSubmitting(false);
      return { error: result.error };
    }
    // Tip is attributed to the clicked row only, never split across bundled
    // other-outstanding bookings. Best-effort — must never undo a successful payment.
    const tipNote = await recordTips({ bookingId: payingRow.bookingId, tipSplits });
    // Honest Collect: check every bundled allocation and name any booking that was not recorded.
    const failures = await recordBundledAllocations({ allocations: additionalAllocations, notes, bookings: otherDueBookings });
    const failureMessage = failures.length ? `Payment recorded for ${payingRow.bookingNumber}, but NOT recorded for: ${failures.join('; ')}. Those bookings still show as owed.` : null;
    setPaymentSubmitting(false);
    // Checkout stays open on its success state; onClose (Done) clears payingRow.
    await load();
    if (failureMessage) setError(failureMessage);
    fetchDueHolderNames(branchId).then(({ data }) => {
      if (Array.isArray(data)) setSuggestions(data);
    });
    return { error: null, tipNote };
  };

  const handleExportCSV = () => {
    if (!filtered.length) return;
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Customer', 'Phone', 'Responsible Person', 'Booking #', 'Date', 'Service', 'Final', 'Paid', 'Outstanding', 'Status'];
    let csv = header.join(',') + '\n';
    filtered.forEach((r) => {
      csv += [
        esc(r.customerName),
        esc(r.customerPhone),
        esc(r.responsible),
        esc(r.bookingNumber),
        esc(formatDateOnly(r.date)),
        esc(r.serviceName),
        esc(r.finalAmount),
        esc(r.amountPaid),
        esc(r.amountDue),
        esc(r.paymentStatus),
      ].join(',') + '\n';
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'outstanding-report.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const presetItems = [
    { label: 'All Time', active: mode === 'all', onClick: () => setMode('all') },
    ...PERIOD_PRESETS.map((p) => ({
      label: p.label,
      active: mode === 'preset' && activePreset === p.id,
      onClick: () => { setMode('preset'); setActivePreset(p.id); },
    })),
  ];

  // The money-model notice (one Spotlight per page): Outstanding now lists only what is owed for visits that happened.
  const isMgrUp = profile?.role === 'admin' || profile?.role === 'manager';
  const sinceShipped = daysBetween(SHIPPED_AT, nepalNow().today);
  const noticeSlides = useMemo(() => (isMgrUp && sinceShipped >= 0 && sinceShipped <= NOTICE_DAYS ? [{
    id: 'balance-rule-2026-10-outstanding', version: 1, eyebrow: "What's changed",
    title: 'Balance now shows only what’s owed for visits that happened.',
    body: 'Upcoming bookings no longer count as owed, so some totals are lower. Nothing was lost.',
    primary: { label: 'See what needs closing', onClick: () => document.getElementById('needs-closing')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) },
    secondary: { label: 'Got it', onClick: ({ dismiss }) => dismiss() },
  }] : []), [isMgrUp, sinceShipped]);

  return (
    <div className="space-y-4">
      {/* Tabs */}
      <Tabs selectedKey={view} onSelectionChange={(k) => setView(String(k))} aria-label="Outstanding views" className="-ml-2.5">
        <TabList>
          <Tab id="outstanding">Outstanding</Tab>
          <Tab id="settled">Settled</Tab>
        </TabList>
      </Tabs>

      {view === 'settled' ? (
        <SettledDueHistoryPanel branchId={branchId} />
      ) : (
      <>
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-heading font-heading-semibold text-lg text-text-primary">Outstanding Report</h3>
          <p className="font-body text-sm text-text-secondary">
            {loading
              ? 'Loading…'
              : `${formatNPR(totalOutstanding)} across ${totalBookings} booking${totalBookings !== 1 ? 's' : ''}`}
          </p>
        </div>
        {filtered.length > 0 && (
          <Button variant="secondary" iconName="Download" className="shrink-0" onClick={handleExportCSV}>Export CSV</Button>
        )}
      </div>

      {/* Filters */}
      <FilterBar
        count={{ value: totalBookings, label: totalBookings === 1 ? 'Booking' : 'Bookings' }}
        search={{ value: searchQuery, onChange: setSearchQuery, placeholder: 'Search by person, customer, or booking…' }}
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
        hasActiveFilters={searchQuery.trim().length > 0 || personFilter !== ''}
        onClear={() => { setSearchQuery(''); setPersonFilter(''); }}
      />

      {/* Responsible person filter */}
      <div className="flex items-center gap-2">
        <span className="font-body text-sm text-text-secondary shrink-0">Responsible person</span>
        <CustomSelect
          value={personFilter}
          onChange={setPersonFilter}
          options={personOptions}
          size="sm"
          searchable
          className="w-60"
        />
      </div>

      {lockedTotal > 0 && !loading && (
        <p className="font-caption text-xs text-text-tertiary -mt-2">{formatNPR(lockedTotal)} is on closed days. You can still collect it: the payment is recorded today and the closed day’s report does not change.</p>
      )}
      {noticeSlides.length > 0 && <Spotlight slides={noticeSlides} label="Outstanding notice" />}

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
            <p className="font-body text-sm text-text-secondary">Loading outstanding balances...</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center">
            <Icon name="CheckCircle" size={32} className="text-success mx-auto mb-3" />
            <p className="font-body text-sm text-text-secondary">
              {groups.length === 0 ? 'No outstanding balances. Everything is settled.' : 'No balances match the current filters.'}
            </p>
          </div>
        ) : (
          <><BulkBar sel={sel} tableRef={tableRef} name="outstanding-balances" />
          <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Outstanding balances" size="sm" containerClassName={filtered.length > 10 ? 'max-h-[640px] overflow-y-auto' : undefined}>
            <TableHeader>
              {selectColumn('sticky top-0 z-5')}
              <TableColumn id="customer" isRowHeader className="sticky top-0 z-5" aria-sort={sortAria('customer')}>
                <Button variant="ghost" size="small" onClick={() => handleSort('customer')} iconName={sortIcon('customer')} iconPosition="right">Customer</Button>
              </TableColumn>
              <TableColumn id="responsible" className="sticky top-0 z-5" aria-sort={sortAria('responsible')}>
                <Button variant="ghost" size="small" onClick={() => handleSort('responsible')} iconName={sortIcon('responsible')} iconPosition="right">Responsible Person</Button>
              </TableColumn>
              <TableColumn id="due" className="sticky top-0 z-5 text-end" aria-sort={sortAria('due')}>
                <Button variant="ghost" size="small" onClick={() => handleSort('due')} iconName={sortIcon('due')} iconPosition="right">Outstanding</Button>
              </TableColumn>
              {actionColumn('sticky top-0 z-5')}
            </TableHeader>
            <TableBody>
              {[
                ...filtered.map((r) => (
                  <TableRow key={r.bookingId} id={String(r.bookingId)}>
                    {selectCell(r.customerName)}
                    <TableCell>
                      <div className="font-body font-body-medium text-sm text-text-primary">{r.customerName}</div>
                      <div className="font-caption text-xs text-text-tertiary">{r.customerPhone || '—'}</div>
                      <div className="font-body text-xs text-text-secondary">
                        #{r.bookingNumber} · {r.serviceName} · {formatDateOnly(r.date)}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div {...rowStop}>
                      {r.isUnassigned ? (
                        assigning === r.bookingId ? (
                          <div className="flex items-center gap-1.5">
                            <div className="relative w-40">
                              <input
                                type="text"
                                autoFocus
                                value={assignName}
                                onChange={(e) => { setAssignName(e.target.value); setShowAssignSuggestions(true); }}
                                onFocus={() => setShowAssignSuggestions(true)}
                                onBlur={() => setTimeout(() => setShowAssignSuggestions(false), 150)}
                                onKeyDown={(e) => { if (e.key === 'Enter') saveAssign(r.bookingId); }}
                                placeholder="Name…"
                                className="w-full rounded-spa border border-border bg-surface px-2 py-1 font-body text-xs text-text-primary placeholder:text-text-secondary/50 focus:outline-hidden focus:ring-2 focus:ring-primary/50 focus:border-primary"
                              />
                              {showAssignSuggestions && filteredAssignSuggestions.length > 0 && (
                                <div className="absolute z-dropdown left-0 right-0 mt-1 bg-surface border border-border rounded-spa shadow-spa-elevated max-h-44 overflow-y-auto">
                                  {filteredAssignSuggestions.map((name) => (
                                    <Button
                                      key={name}
                                      variant="ghost"
                                      size="xs"
                                      onMouseDown={() => { setAssignName(name); setShowAssignSuggestions(false); }}
                                      className="w-full justify-start"
                                    >
                                      {name}
                                    </Button>
                                  ))}
                                </div>
                              )}
                            </div>
                            <Button variant="primary" size="sm" onClick={() => saveAssign(r.bookingId)} disabled={assignSaving || !assignName.trim()}>Save</Button>
                            <Button variant="ghost" size="sm" iconOnly iconName="X" aria-label="Cancel assigning" onClick={() => { setAssigning(null); setAssignName(''); setShowAssignSuggestions(false); }} />
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <span className="inline-flex items-center gap-1 font-body font-body-medium text-sm text-warning">
                              <Icon name="HelpCircle" size={15} />
                              {UNASSIGNED_LABEL}
                            </span>
                          </div>
                        )
                      ) : (
                        <span className="font-body font-body-medium text-sm text-text-primary">{r.responsible}</span>
                      )}
                      </div>
                    </TableCell>
                    <TableCell className="text-end-medium text-sm text-warning font-semibold whitespace-nowrap">
                      {formatNPR(r.amountDue)}
                    </TableCell>
                    {actionCell(<div className="flex items-center justify-end gap-2">
                      {canAct && r.isLocked && <Tooltip label="The day was closed; the payment is recorded today and the closed report does not change" className="contents"><span className="font-body text-xs text-text-tertiary">Closed day</span></Tooltip>}
                      <RowMenu label={r.customerName} items={[
                        { label: 'Pay', icon: 'CreditCard', hidden: !canAct, onClick: () => openPay(r) },
                        { label: 'Assign', icon: 'UserPlus', hidden: !canAct || !r.isUnassigned, onClick: () => startAssign(r.bookingId, '') },
                      ]} />
                    </div>)}
                  </TableRow>
                )),
                <TableRow key="total" id="total" isDisabled className="bg-background font-semibold">
                  <TableCell />
                  <TableCell className="font-body font-body-semibold text-sm text-text-primary">Total</TableCell>
                  <TableCell>{null}</TableCell>
                  <TableCell className="text-end-semibold text-sm text-warning whitespace-nowrap">
                    {formatNPR(totalOutstanding)}
                  </TableCell>
                  <TableCell>{null}</TableCell>
                  <TableCell />
                </TableRow>,
              ]}
            </TableBody>
          </Table></>
        )}
      </div>
      <NeedsClosingSection branchId={branchId} from={range.from} to={range.to} />
      </>
      )}

      {payingRow && (
        <PaymentModal
          lineEdit={{ onSaved: () => load() }}
          booking={{
            bookingId: payingRow.bookingId,
            booking_number: payingRow.bookingNumber,
            branchId,
            finalAmount: payingRow.finalAmount,
            amountPaid: payingRow.amountPaid,
            service: payingRow.serviceName,
            dueHolderName: payingRow.isUnassigned ? '' : payingRow.responsible,
          }}
          additionalBookings={otherDueBookings}
          dueHolderSuggestions={suggestions}
          onConfirm={handleRecordPayment}
          savesProducts
          onClose={() => { setPayingRow(null); setOtherDueBookings([]); }}
          isSubmitting={paymentSubmitting}
        />
      )}
    </div>
  );
};

export default OutstandingReportPanel;
