import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
import Button from 'components/ui/Button';
import { useParams } from 'react-router-dom';
import CustomSelect from 'components/ui/CustomSelect';
import PlatformShell from './components/PlatformShell';
import { Stats, stat, Section } from './components/kit';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import { RiShoppingBag3Line, RiBankCardLine } from '@remixicon/react';
import {
  listRates, listCollections, getOrgBookings,
  getOrgMembershipDeposits, getOrgVoucherSales,
  getRevenueRollup, formatNPR,
} from 'services/platformApi';
import { getTodayISO, toISO } from 'utils/periodPresets';
import { exportRowsToExcel, exportSheetsToExcel } from 'utils/exportExcel';
import { PageNav } from '../branch-manager-dashboard/components/Area/listKit';
import { canonicalMode } from 'lib/dayMoney';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

// Same exclusion list as migration-142's platform_org_sales_base (originally
// migration-116) — these payment modes settle out of a wallet/membership/package
// balance, not new money, so they must be excluded here or they'd double-count
// against the Paid Memberships/Vouchers lists (and, for SessionPackage, against
// the money already collected when the package itself was sold).
const WALLET_PAYMENT_MODES = ['Membership', 'ReferralWallet', 'VoucherWallet', 'ReferralVoucher', 'SessionPackage'];

const nonWalletAmount = (booking) =>
  (booking.payments || [])
    .filter((p) => !WALLET_PAYMENT_MODES.includes(canonicalMode(p.payment_mode)))
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);

// Pure row-shapers, reused both for the currently-loaded period (via useMemo
// below) and for an on-demand per-period Detail export (a historical period
// whose itemized bookings/memberships/vouchers aren't already in state).
const toBookingRows = (bookings) =>
  bookings
    .filter((b) => b.payment_status === 'paid')
    .map((b) => ({ ...b, nonWalletAmount: nonWalletAmount(b) }))
    .filter((b) => b.nonWalletAmount > 0)
    .map((b) => ({
      key: `booking-${b.booking_id}`, type: 'Booking', date: b.date,
      branch_name: b.branch_name, description: b.service_name, amount: b.nonWalletAmount,
    }));

const toMembershipRows = (membershipDeposits) =>
  membershipDeposits.map((m, i) => ({
    key: `membership-${i}`, type: 'Membership', date: m.date, branch_name: m.branch_name,
    description: m.customer_name + (m.notes ? ` — ${m.notes}` : ''), amount: Number(m.amount || 0),
  }));

const toVoucherRows = (voucherSales) =>
  voucherSales.map((v, i) => ({
    key: `voucher-${i}`, type: 'Voucher', date: v.date, branch_name: v.branch_name,
    description: `${v.guest_name} (${v.voucher_code})`, amount: Number(v.amount || 0),
  }));

const dayAfter = (isoDate) => {
  const d = new Date(`${isoDate}T00:00:00`);
  d.setDate(d.getDate() + 1);
  return toISO(d);
};

const ALL_TIME_FROM = '2000-01-01';

// Hard mathematical ceiling — matches the chk_vat_rate_sane DB constraint
// (migration-126). VAT backs out of gross sales as 1 + rate/100, so anything
// above 100 has no sane interpretation.
const PlatformOrgDetail = () => {
  const { orgId } = useParams();

  const [rates, setRates] = useState([]);
  const [collections, setCollections] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [membershipDeposits, setMembershipDeposits] = useState([]);
  const [voucherSales, setVoucherSales] = useState([]);
  const [error, setError] = useState('');

  const [orgRollup, setOrgRollup] = useState(null);
  // Uncollected-since date: day after the latest recorded collection's period end,
  // else the oldest rate's start date, else today (nothing to collect on yet).
  const uncollectedSince = useMemo(() => {
    if (collections.length > 0) {
      const lastEnd = collections.reduce((max, c) => (c.period_end > max ? c.period_end : max), collections[0].period_end);
      return dayAfter(lastEnd);
    }
    if (rates.length > 0) {
      return rates.reduce((min, r) => (r.effective_from < min ? r.effective_from : min), rates[0].effective_from);
    }
    return ALL_TIME_FROM;
  }, [collections, rates]);

  // Dates default to "last collection's end → today" and stay editable.
  const [wizFrom, setWizFrom] = useState(uncollectedSince);
  const [wizTo, setWizTo] = useState(getTodayISO());
  useEffect(() => {
    setWizFrom(uncollectedSince);
    setWizTo(getTodayISO());
  }, [uncollectedSince]);

  // Rates/collections aren't period-scoped (full history) — only refetch on
  // org change or after a commission is collected, never on a date edit.
  const reloadRatesAndCollections = useCallback(() => {
    setError('');
    Promise.all([listRates(orgId), listCollections(orgId)])
      .then(([r, c]) => { setRates(r || []); setCollections(c || []); })
      .catch((e) => setError(e.message || 'Load failed'));
  }, [orgId]);

  useEffect(() => { reloadRatesAndCollections(); }, [reloadRatesAndCollections]);

  // Bookings/memberships/vouchers ARE period-scoped — refetch whenever the
  // shared Period start/end changes.
  useEffect(() => {
    setError('');
    Promise.all([
      getOrgBookings(orgId, wizFrom, wizTo),
      getOrgMembershipDeposits(orgId, wizFrom, wizTo),
      getOrgVoucherSales(orgId, wizFrom, wizTo),
    ])
      .then(([b, md, vs]) => {
        setBookings(b || []); setMembershipDeposits(md || []); setVoucherSales(vs || []);
      })
      .catch((e) => setError(e.message || 'Load failed'));
  }, [orgId, wizFrom, wizTo]);

  useEffect(() => {
    let alive = true;
    getRevenueRollup(wizFrom, wizTo)
      .then((rows) => { if (alive) setOrgRollup((rows || []).find((r) => r.org_id === orgId) || null); })
      .catch((e) => { if (alive) setError(e.message || 'Failed to load revenue'); });
    return () => { alive = false; };
  }, [orgId, wizFrom, wizTo]);

  const bookingRows = useMemo(() => toBookingRows(bookings), [bookings]);
  const membershipRows = useMemo(() => toMembershipRows(membershipDeposits), [membershipDeposits]);
  const voucherRows = useMemo(() => toVoucherRows(voucherSales), [voucherSales]);

  const [drillFilter, setDrillFilter] = useState('all'); // 'all' | 'bookings' | 'memberships' | 'vouchers'
  const [branchFilter, setBranchFilter] = useState('all');

  const branchOptions = useMemo(() => {
    const names = new Set([...bookingRows, ...membershipRows, ...voucherRows].map((r) => r.branch_name));
    return [{ value: 'all', label: 'All branches' },
      ...[...names].sort().map((n) => ({ value: n, label: n }))];
  }, [bookingRows, membershipRows, voucherRows]);

  const drillRows = useMemo(() => {
    const rows = drillFilter === 'bookings' ? bookingRows
      : drillFilter === 'memberships' ? membershipRows
      : drillFilter === 'vouchers' ? voucherRows
      : [...bookingRows, ...membershipRows, ...voucherRows];
    return rows
      .filter((r) => branchFilter === 'all' || r.branch_name === branchFilter)
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }, [drillFilter, branchFilter, bookingRows, membershipRows, voucherRows]);

  const drillSubtotal = drillRows.reduce((sum, r) => sum + r.amount, 0);

  const DRILL_PAGE_SIZE = 100;
  const [drillPage, setDrillPage] = useState(1);
  useEffect(() => { setDrillPage(1); }, [drillFilter, branchFilter, wizFrom, wizTo]);
  const drillPageCount = Math.max(1, Math.ceil(drillRows.length / DRILL_PAGE_SIZE));
  const drillPageRows = drillRows.slice((drillPage - 1) * DRILL_PAGE_SIZE, drillPage * DRILL_PAGE_SIZE);
  const colSel = useRowSelection(useMemo(() => collections.map((c) => String(c.id)), [collections]));
  const drillSel = useRowSelection(useMemo(() => drillPageRows.map((r) => String(r.key)), [drillRows, drillPage])); // eslint-disable-line react-hooks/exhaustive-deps
  const colTableRef = useRef(null);
  const drillTableRef = useRef(null);

  const DRILL_FILTERS = [
    { value: 'all', label: 'All' },
    { value: 'bookings', label: 'Paid Bookings' },
    { value: 'memberships', label: 'Paid Memberships' },
    { value: 'vouchers', label: 'Paid Vouchers' },
  ];

  const [tab, setTab] = useState('history');
  const grossSales = Number(orgRollup?.gross_total || 0);
  const buildCollectionSummaryRows = (list) => list.map((c) => {
    const vatExclBase = c.gross_sales == null ? null
      : c.commission_basis === 'vat_exclusive' ? c.gross_sales / (1 + Number(c.vat_rate_percent || 0) / 100)
      : c.gross_sales;
    return {
      'Period Start': c.period_start,
      'Period End': c.period_end,
      'Sales': c.gross_sales == null ? '' : Number(c.gross_sales),
      'VAT-excl. Base': vatExclBase == null ? '' : Number(vatExclBase),
      'Cut %': c.rate_percent == null ? '' : Number(c.rate_percent),
      'Amount To Be Collected': c.expected_amount == null ? '' : Number(c.expected_amount),
      'Amount Already Collected': Number(c.amount_collected),
      'Collected On': c.collected_at,
      'Notes': c.notes || '',
    };
  });

  // Whole-table summary export — every past collection period, one row each.
  const handleExportAllSummary = async () => {
    try {
      await exportRowsToExcel(`commission-collection-history-${orgId}`, buildCollectionSummaryRows(collections), 'Collection History');
    } catch (e) { setError(e.message || 'Export failed'); }
  };

  // Single-period summary export — same shape, one row.
  const handleExportRowSummary = async (c) => {
    try {
      await exportRowsToExcel(`commission-summary-${orgId}-${c.period_start}_to_${c.period_end}`,
        buildCollectionSummaryRows([c]), 'Summary');
    } catch (e) { setError(e.message || 'Export failed'); }
  };

  // Single-period detail export — itemized bookings/memberships/vouchers for
  // THAT historical period's own dates, fetched on demand (not already in
  // state, since only the currently-selected Period is loaded live).
  // Itemized bookings/memberships/vouchers for an arbitrary historical period
  // (not the currently-selected Period — fetched fresh for whatever dates a
  // past collection row covers).
  const fetchPeriodDetailRows = async (periodStart, periodEnd) => {
    const [b, md, vs] = await Promise.all([
      getOrgBookings(orgId, periodStart, periodEnd),
      getOrgMembershipDeposits(orgId, periodStart, periodEnd),
      getOrgVoucherSales(orgId, periodStart, periodEnd),
    ]);
    return [...toBookingRows(b || []), ...toMembershipRows(md || []), ...toVoucherRows(vs || [])]
      .sort((r1, r2) => (r1.date < r2.date ? 1 : r1.date > r2.date ? -1 : 0))
      .map((r) => ({ Date: r.date, Type: r.type, Branch: r.branch_name, Description: r.description, Amount: r.amount }));
  };

  const [detailExportingId, setDetailExportingId] = useState(null);
  const handleExportRowDetail = async (c) => {
    setDetailExportingId(c.id);
    try {
      const rows = await fetchPeriodDetailRows(c.period_start, c.period_end);
      await exportRowsToExcel(`commission-detail-${orgId}-${c.period_start}_to_${c.period_end}`, rows, 'Detail');
    } catch (e) {
      setError(e.message || 'Detail export failed');
    } finally {
      setDetailExportingId(null);
    }
  };

  // Every period's itemized detail in one workbook — one sheet per period
  // (fetched in parallel) plus a Summary sheet up front for context.
  const [allDetailExporting, setAllDetailExporting] = useState(false);
  const handleExportAllDetail = async () => {
    setAllDetailExporting(true);
    try {
      const perPeriod = await Promise.all(
        collections.map(async (c) => ({
          name: `${c.period_start}_${c.period_end}`,
          rows: await fetchPeriodDetailRows(c.period_start, c.period_end),
        }))
      );
      await exportSheetsToExcel(`commission-detail-all-${orgId}`, [
        { name: 'Summary', rows: buildCollectionSummaryRows(collections) },
        ...perPeriod,
      ]);
    } catch (e) {
      setError(e.message || 'Detail export failed');
    } finally {
      setAllDetailExporting(false);
    }
  };

  // Itemized export for the present period — exactly what's on screen in the
  // Paid Bookings/Memberships/Vouchers table below (already loaded, no extra
  // fetch), respecting the current branch/type filters (what you see is what
  // you download).
  const handleExportPresentPeriodDetail = async () => {
    const rows = drillRows.map((r) => ({
      Date: r.date, Type: r.type, Branch: r.branch_name, Description: r.description, Amount: r.amount,
    }));
    try {
      await exportRowsToExcel(`commission-present-period-detail-${orgId}-${wizFrom}_to_${wizTo}`, rows, 'Present Period Detail');
    } catch (e) { setError(e.message || 'Export failed'); }
  };

  return (
    <PlatformShell title={orgRollup?.org_name || 'Business'} crumbs={[['Businesses', '/platform/businesses'], [orgRollup?.org_name || 'Business']]}>
        {error && <p role="alert" className="text-body-regular text-status-rose-text">{error}</p>}
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-body-regular text-text-secondary">From
            <input type="date" value={wizFrom} onChange={(e) => setWizFrom(e.target.value)}
              className="mt-1 block rounded-spa border border-border px-2 py-1" />
          </label>
          <label className="text-body-regular text-text-secondary">To
            <input type="date" value={wizTo} onChange={(e) => setWizTo(e.target.value)}
              className="mt-1 block rounded-spa border border-border px-2 py-1" />
          </label>
          <div className="w-48"><CustomSelect value={branchFilter} onChange={setBranchFilter} options={branchOptions} /></div>
        </div>
        <Stats stats={[stat(RiShoppingBag3Line, 'Sales', formatNPR(grossSales), 'Period'), stat(RiBankCardLine, 'Collected', formatNPR(orgRollup?.collected_to_date), 'Total', 'lime')]} />
        <Tabs selectedKey={tab} onSelectionChange={setTab}>
          <TabList aria-label="Business sections" className="overflow-x-auto"><Tab id="history">Collection history</Tab><Tab id="sales">Paid sales</Tab></TabList>
        </Tabs>

        {/* Collection history */}
        {tab === 'history' && <Section title="Collection history" action={<div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={handleExportAllSummary} disabled={collections.length === 0}>Export All (Summary)</Button>
          <Button variant="secondary" size="sm" onClick={handleExportAllDetail} disabled={collections.length === 0 || allDetailExporting}>{allDetailExporting ? 'Loading…' : 'Export All (Detail)'}</Button>
        </div>}>
          {collections.length === 0 ? (
            <p className="text-text-secondary font-body text-sm">Nothing collected yet.</p>
          ) : (
            <div className="border border-border rounded-spa">
              <BulkBar sel={colSel} tableRef={colTableRef} name="collections" />
              <Table ref={colTableRef} {...colSel.props} aria-label="Collections" size="sm" className="font-data">
                <TableHeader>
                  {selectColumn()}
                  <TableColumn id="period" isRowHeader>Period</TableColumn>
                  <TableColumn id="sales" className="text-end">Sales</TableColumn>
                  <TableColumn id="base" className="text-end">VAT-excl. base</TableColumn>
                  <TableColumn id="cut" className="text-end">Cut %</TableColumn>
                  <TableColumn id="expected" className="text-end">Expected</TableColumn>
                  <TableColumn id="collected" className="text-end">Collected</TableColumn>
                  <TableColumn id="on">Collected On</TableColumn>
                  <TableColumn id="notes">Notes</TableColumn>
                  {actionColumn()}
                </TableHeader>
                <TableBody>
                  {collections.map((c) => {
                    const vatExclBase = c.gross_sales == null ? null
                      : c.commission_basis === 'vat_exclusive' ? c.gross_sales / (1 + Number(c.vat_rate_percent || 0) / 100)
                      : c.gross_sales;
                    return (
                      <TableRow key={c.id} id={c.id} className="whitespace-nowrap">
                        {selectCell(`${c.period_start} to ${c.period_end}`)}
                        <TableCell className="text-text-primary">{c.period_start} → {c.period_end}</TableCell>
                        <TableCell className="text-end tabular-nums text-text-primary">{c.gross_sales == null ? '—' : formatNPR(c.gross_sales)}</TableCell>
                        <TableCell className="text-end tabular-nums text-text-secondary">{vatExclBase == null ? '—' : formatNPR(vatExclBase)}</TableCell>
                        <TableCell className="text-end tabular-nums text-text-primary">
                          {c.rate_percent != null
                            ? `${c.rate_percent}% (${c.commission_basis === 'vat_exclusive' ? `excl. @ ${c.vat_rate_percent}%` : 'incl.'})`
                            : '—'}
                        </TableCell>
                        <TableCell className="text-end tabular-nums text-text-secondary">
                          {c.expected_amount == null ? '—' : formatNPR(c.expected_amount)}
                        </TableCell>
                        <TableCell className="text-end tabular-nums text-text-primary font-heading-semibold">
                          {formatNPR(c.amount_collected)}
                          {c.expected_amount != null && Number(c.expected_amount) !== Number(c.amount_collected) && (
                            <span className="block text-xs font-body font-body-normal text-warning">adjusted</span>
                          )}
                        </TableCell>
                        <TableCell className="text-text-secondary">{c.collected_at}</TableCell>
                        <TableCell className="text-text-secondary">{c.notes || '—'}</TableCell>
                        {actionCell(<RowMenu label={`${c.period_start} to ${c.period_end}`} items={[
                          { label: 'Export summary', icon: 'Download', onClick: () => handleExportRowSummary(c) },
                          { label: detailExportingId === c.id ? 'Loading…' : 'Export detail', icon: 'Download', onClick: () => { if (detailExportingId === c.id) return; handleExportRowDetail(c); } },
                        ]} />)}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </Section>}

        {/* Itemized paid drill-in */}
        {tab === 'sales' && <Section title="Paid bookings, memberships & vouchers" action={<Button variant="secondary" size="sm" onClick={handleExportPresentPeriodDetail} disabled={drillRows.length === 0}>Export Excel (Detail)</Button>}>
          <p className="font-body text-xs text-text-secondary">
            Paid only. Unpaid/refunded bookings are excluded (not new money, or not money yet), and
            wallet-funded portions of a booking (membership/referral/voucher redemption) are excluded
            here since they're already counted in Paid Memberships/Vouchers. Filtered by the Period
            dates above — matches the "Sales (period)" figure above exactly.
          </p>

          <SegmentedControl aria-label="Drill-down filter" className="max-w-full overflow-x-auto" selectedKeys={[drillFilter]} onSelectionChange={(k) => { const v = [...k][0]; if (v) setDrillFilter(v); }}>
            {DRILL_FILTERS.map((f) => <SegmentedControlItem key={f.value} id={f.value}>{f.label}</SegmentedControlItem>)}
          </SegmentedControl>

          <div className="border border-border rounded-spa">
            <BulkBar sel={drillSel} tableRef={drillTableRef} name="paid-items" />
            <Table ref={drillTableRef} {...drillSel.props} disabledBehavior="selection" aria-label="Drill-down" size="sm" className="font-data" containerClassName="overflow-y-auto max-h-112">
              <TableHeader>
                {selectColumn('sticky top-0 z-sticky-filter')}
                <TableColumn id="date" isRowHeader className="sticky top-0 z-sticky-filter">Date</TableColumn>
                <TableColumn id="type" className="sticky top-0 z-sticky-filter">Type</TableColumn>
                <TableColumn id="branch" className="sticky top-0 z-sticky-filter">Branch</TableColumn>
                <TableColumn id="desc" className="sticky top-0 z-sticky-filter">Description</TableColumn>
                <TableColumn id="amount" className="text-end sticky top-0 z-sticky-filter">Amount</TableColumn>
              </TableHeader>
              <TableBody>
                {drillPageRows.map((r) => (
                  <TableRow key={r.key} id={r.key}>
                    {selectCell(r.description || r.type)}
                    <TableCell>{r.date}</TableCell>
                    <TableCell>{r.type}</TableCell>
                    <TableCell>{r.branch_name}</TableCell>
                    <TableCell>{r.description}</TableCell>
                    <TableCell className="text-end tabular-nums">{formatNPR(r.amount)}</TableCell>
                  </TableRow>
                ))}
                {drillRows.length === 0 && (
                  <TableRow id="empty" isDisabled><TableCell colSpan={6} className="py-6 text-center font-body text-text-secondary">Nothing in range.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>

          {drillRows.length > 0 && (
            <div className="flex items-center justify-between font-body text-sm text-text-secondary">
              <PageNav page={drillPage} pageCount={drillPageCount} onPage={setDrillPage} />
              <span>{drillRows.length} row{drillRows.length === 1 ? '' : 's'}</span>
            </div>
          )}

          <div className="sticky bottom-0 -mx-4 -mb-4 px-4 py-2 bg-surface border-t border-border shadow-spa-elevated flex items-center justify-between font-data font-body-semibold">
            <span className="font-body text-sm text-text-secondary">Subtotal</span>
            <span className="text-text-primary">{formatNPR(drillSubtotal)}</span>
          </div>
        </Section>}
    </PlatformShell>
  );
};

export default PlatformOrgDetail;
