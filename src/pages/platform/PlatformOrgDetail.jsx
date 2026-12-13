import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
import Button from 'components/ui/Button';
import { useParams, Link } from 'react-router-dom';
import CustomSelect from 'components/ui/CustomSelect';
import PlatformNav from './components/PlatformNav';
import {
  listRates, listCollections, collectCommission, getOrgBookings,
  getOrgMembershipDeposits, getOrgVoucherSales,
  getRevenueRollup, previewBlendedCommission, formatNPR,
} from 'services/platformApi';
import { getTodayISO, toISO } from 'utils/periodPresets';
import { exportRowsToExcel, exportSheetsToExcel } from 'utils/exportExcel';
import { PageNav } from '../branch-manager-dashboard/components/Area/listKit';
import { canonicalMode } from 'lib/dayMoney';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

const BASIS_OPTIONS = [
  { value: 'vat_inclusive', label: 'VAT inclusive (rate on full amount)' },
  { value: 'vat_exclusive', label: 'VAT exclusive (back VAT out first)' },
];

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
const VAT_RATE_MAX = 100;

const PlatformOrgDetail = () => {
  const { orgId } = useParams();

  const [rates, setRates] = useState([]);
  const [collections, setCollections] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [membershipDeposits, setMembershipDeposits] = useState([]);
  const [voucherSales, setVoucherSales] = useState([]);
  const [error, setError] = useState('');

  const [orgRollup, setOrgRollup] = useState(null);
  const [rollupLoading, setRollupLoading] = useState(true);

  const activeRate = rates.find((r) => !r.effective_to);
  const lastCollection = collections[0]; // platform_list_collections orders by collected_at DESC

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

  // Collect-commission wizard — period always defaults to "last collection's end
  // → today" so each cycle starts fresh from where the last one left off; the
  // dates stay editable for a custom-range override.
  const [wizFrom, setWizFrom] = useState(uncollectedSince);
  const [wizTo, setWizTo] = useState(getTodayISO());
  useEffect(() => {
    setWizFrom(uncollectedSince);
    setWizTo(getTodayISO());
  }, [uncollectedSince]);

  const [wizBasis, setWizBasis] = useState('vat_inclusive');
  const [wizVat, setWizVat] = useState('13');
  const [wizRate, setWizRate] = useState('');
  const [wizNotes, setWizNotes] = useState('');
  const [wizActualAmount, setWizActualAmount] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [collecting, setCollecting] = useState(false);

  // Prefill the wizard's basis/VAT%/cut% from the last collection's snapshot
  // (what actually applied last cycle), falling back to the currently open
  // rate row for orgs that have a rate but no collection yet. Runs once, the
  // first time either list has data, so it never clobbers an in-progress edit.
  const prefilledRef = useRef(false);
  useEffect(() => {
    if (prefilledRef.current) return;
    const src = lastCollection?.rate_percent != null ? lastCollection : activeRate;
    if (!src) return;
    prefilledRef.current = true;
    setWizBasis(src.commission_basis);
    setWizVat(String(src.vat_rate_percent));
    setWizRate(String(src.rate_percent));
  }, [lastCollection, activeRate]);

  const effectiveFrom = wizFrom;
  const effectiveTo = wizTo;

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
    setRollupLoading(true);
    getRevenueRollup(effectiveFrom, effectiveTo)
      .then((rows) => { if (alive) setOrgRollup((rows || []).find((r) => r.org_id === orgId) || null); })
      .catch((e) => { if (alive) setError(e.message || 'Failed to load revenue'); })
      .finally(() => { if (alive) setRollupLoading(false); });
    return () => { alive = false; };
  }, [orgId, effectiveFrom, effectiveTo]);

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

  const grossSales = Number(orgRollup?.gross_total || 0);
  const wizVatNum = Number(wizVat || 0);
  const wizRateNum = Number(wizRate || 0);
  const commissionBase = wizBasis === 'vat_exclusive' ? grossSales / (1 + wizVatNum / 100) : grossSales;
  const computedCommission = commissionBase * wizRateNum / 100;

  // The rate row with the latest effective_from — the currently-open rate
  // if one exists (an org's open row always has the latest effective_from
  // by construction), otherwise the most recent closed segment for an org
  // with no open rate at all.
  const mostRecentRate = rates.length > 0
    ? rates.reduce((latest, r) => (r.effective_from > latest.effective_from ? r : latest), rates[0])
    : null;

  // True when this period would hit platform_collect_commission's backdate
  // guard (migration-123/144) — Period Start predates the most recent rate
  // segment AND there's more than one historical rate segment, so the flat
  // Basis/VAT%/Cut% inputs above don't apply: the backend will blend each
  // overlapping segment's own rate instead of the typed-in one.
  const willBlend = !!mostRecentRate && wizFrom < mostRecentRate.effective_from && rates.length > 1;

  const [blendedPreview, setBlendedPreview] = useState(null);
  const [blendedPreviewLoading, setBlendedPreviewLoading] = useState(false);
  useEffect(() => {
    if (!willBlend) { setBlendedPreview(null); return; }
    let alive = true;
    setBlendedPreviewLoading(true);
    previewBlendedCommission(orgId, wizFrom, wizTo)
      .then((res) => { if (alive) setBlendedPreview(res); })
      .catch((e) => { if (alive) setError(e.message || 'Failed to preview blended commission'); })
      .finally(() => { if (alive) setBlendedPreviewLoading(false); });
    return () => { alive = false; };
  }, [willBlend, orgId, wizFrom, wizTo]);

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

  // Present-period export — the not-yet-collected numbers currently shown in
  // the Collect Commission panel, for whatever Period start/end is selected.
  const handleExportPresentPeriodSummary = async () => {
    try {
    await exportRowsToExcel(`commission-present-period-summary-${orgId}`, [{
      'Period Start': wizFrom,
      'Period End': wizTo,
      'Sales (Period)': grossSales,
      'Owed To Date': orgRollup?.commission_owed_to_date == null ? '' : Number(orgRollup.commission_owed_to_date),
      'Collected To Date': orgRollup?.collected_to_date == null ? '' : Number(orgRollup.collected_to_date),
      'Net Owed': orgRollup?.net_owed == null ? '' : Number(orgRollup.net_owed),
    }], 'Present Period Summary');
    } catch (e) { setError(e.message || 'Export failed'); }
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

  const submitCollect = async () => {
    setCollecting(true);
    try {
      await collectCommission({
        orgId, periodStart: wizFrom, periodEnd: wizTo,
        ratePercent: wizRateNum, basis: wizBasis, vatRatePercent: wizVatNum,
        collectedAt: getTodayISO(), notes: wizNotes, actualAmount: wizActualAmount,
      });
      setWizNotes('');
      setWizActualAmount('');
      setConfirming(false);
      reloadRatesAndCollections();
    } catch (err) { setError(err.message); }
    finally { setCollecting(false); }
  };

  return (
    <div className="min-h-screen bg-background">
      <PlatformNav />
      <main className="max-w-6xl mx-auto px-6 py-6 space-y-4">
        <Link to="/platform/dashboard" className="font-body text-sm text-primary hover:underline">← All clients</Link>
        {error && <p className="font-body text-sm text-error">{error}</p>}

        <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr] gap-6 items-start">
          {/* Period filter — drives every section on this page (Collect Commission,
              Collection history, and the Paid Bookings/Memberships/Vouchers drill-in) */}
          <aside className="bg-surface rounded-spa-lg shadow-spa-resting p-4 space-y-3 lg:sticky lg:top-6">
            <h3 className="font-heading font-heading-semibold text-text-primary text-sm">Period</h3>
            <label className="font-body text-sm text-text-secondary block">Start
              <input type="date" value={wizFrom} onChange={(e) => setWizFrom(e.target.value)}
                className="block border border-border rounded-spa px-2 py-1 w-full mt-1" />
            </label>
            <label className="font-body text-sm text-text-secondary block">End
              <input type="date" value={wizTo} onChange={(e) => setWizTo(e.target.value)}
                className="block border border-border rounded-spa px-2 py-1 w-full mt-1" />
            </label>
            <div className="pt-2 border-t border-border">
              <span className="font-body text-sm text-text-secondary block mb-1">Branch</span>
              <CustomSelect value={branchFilter} onChange={setBranchFilter} options={branchOptions} />
            </div>
          </aside>

          <div className="space-y-6 min-w-0">

        {/* Collect Commission wizard */}
        <section className="bg-surface rounded-spa-lg shadow-spa-resting p-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="font-heading font-heading-semibold text-text-primary">Collect Commission</h3>
            <Button variant="secondary" size="sm" onClick={handleExportPresentPeriodSummary} disabled={rollupLoading}>Export Excel (Present Period Summary)</Button>
          </div>

          {rollupLoading ? (
            <p className="font-body text-sm text-text-secondary">Loading…</p>
          ) : (
            <>
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4 font-data text-sm pt-2 border-t border-border">
                <div>
                  <dt className="font-body text-xs text-text-secondary">Sales (period)</dt>
                  <dd className="text-text-primary">{formatNPR(grossSales)}</dd>
                </div>
                <div>
                  <dt className="font-body text-xs text-text-secondary">Owed to date</dt>
                  <dd className="text-text-primary">{orgRollup?.commission_owed_to_date == null ? '—' : formatNPR(orgRollup.commission_owed_to_date)}</dd>
                </div>
                <div>
                  <dt className="font-body text-xs text-text-secondary">Collected to date</dt>
                  <dd className="text-text-primary">{formatNPR(orgRollup?.collected_to_date)}</dd>
                </div>
                <div>
                  <dt className="font-body text-xs text-text-secondary">Net owed</dt>
                  <dd className="text-text-primary font-heading-semibold">{orgRollup?.net_owed == null ? '—' : formatNPR(orgRollup.net_owed)}</dd>
                </div>
              </dl>

              {willBlend && (
                <p className="font-body text-xs text-text-secondary pt-2 border-t border-border">
                  This period starts before the org's most recent rate ({mostRecentRate.effective_from}) and
                  spans multiple historical rate changes — commission will be calculated per rate
                  segment automatically. Basis/VAT%/Cut% below are ignored for this collection.
                </p>
              )}
              <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-border">
                <div className="w-64">
                  <span className="font-body text-sm text-text-secondary">Basis</span>
                  <CustomSelect value={wizBasis} onChange={setWizBasis} options={BASIS_OPTIONS} />
                </div>
                <label className="font-body text-sm text-text-secondary">VAT %
                  <input type="number" step="0.01" value={wizVat} onChange={(e) => setWizVat(e.target.value)}
                    className={`block border rounded-spa px-2 py-1 w-20 ${wizVatNum > VAT_RATE_MAX ? 'border-error' : 'border-border'}`} />
                  {wizVatNum > VAT_RATE_MAX && (
                    <span className="block text-xs text-error mt-0.5">Max {VAT_RATE_MAX}%</span>
                  )}
                </label>
                <label className="font-body text-sm text-text-secondary">Cut %
                  <input type="number" step="0.01" value={wizRate} onChange={(e) => setWizRate(e.target.value)}
                    className="block border border-border rounded-spa px-2 py-1 w-24" />
                </label>
              </div>
              <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-border">
                <label className="font-body text-sm text-text-secondary">Actual amount collected (if different)
                  <input type="number" step="0.01" placeholder="Use computed" value={wizActualAmount}
                    onChange={(e) => setWizActualAmount(e.target.value)}
                    className="block border border-border rounded-spa px-2 py-1 w-40" />
                </label>
                <label className="font-body text-sm text-text-secondary flex-1 min-w-40">Notes
                  <input value={wizNotes} onChange={(e) => setWizNotes(e.target.value)}
                    className="block border border-border rounded-spa px-2 py-1 w-full" />
                </label>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-border">
                <div>
                  <p className="font-body text-xs text-text-secondary">Commission ({wizFrom} → {wizTo})</p>
                  <p className="font-data text-lg font-heading-semibold text-text-primary">
                    {willBlend
                      ? (blendedPreviewLoading ? 'Loading…' : formatNPR(blendedPreview?.amount))
                      : formatNPR(computedCommission)}
                  </p>
                  {willBlend && <p className="font-body text-xs text-text-secondary">Blended across historical rate periods</p>}
                  {wizActualAmount !== '' && (
                    <p className="font-body text-xs text-text-secondary">Will record actual: {formatNPR(Number(wizActualAmount))}</p>
                  )}
                </div>
                {!confirming ? (
                  <Button onClick={() => setConfirming(true)} disabled={willBlend
                      ? (blendedPreviewLoading || blendedPreview == null)
                      : (!wizRateNum || Number.isNaN(wizVatNum) || wizRateNum < 0 || wizVatNum < 0 || wizVatNum > VAT_RATE_MAX)}>Collect Commission</Button>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="font-body text-sm text-text-secondary">
                      {willBlend
                        ? `Record ${wizActualAmount !== '' ? formatNPR(Number(wizActualAmount)) : formatNPR(blendedPreview?.amount)} (blended across historical rates)?`
                        : `Record ${wizActualAmount !== '' ? formatNPR(Number(wizActualAmount)) : formatNPR(computedCommission)} at ${wizRateNum}% · ${wizBasis === 'vat_exclusive' ? `VAT-excl @ ${wizVatNum}%` : 'VAT-incl'}?`}
                    </span>
                    <Button variant="secondary" size="sm" onClick={() => setConfirming(false)} disabled={collecting}>Cancel</Button>
                    <Button size="sm" loading={collecting} onClick={submitCollect} disabled={collecting}>{collecting ? 'Collecting…' : 'Confirm & Collect'}</Button>
                  </div>
                )}
              </div>
            </>
          )}
        </section>

        {/* Collection history */}
        <section className="bg-surface rounded-spa-lg shadow-spa-resting p-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="font-heading font-heading-semibold text-text-primary">Collection history</h3>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={handleExportAllSummary} disabled={collections.length === 0}>Export All (Summary)</Button>
              <Button variant="secondary" size="sm" onClick={handleExportAllDetail} disabled={collections.length === 0 || allDetailExporting}>{allDetailExporting ? 'Loading…' : 'Export All (Detail)'}</Button>
            </div>
          </div>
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
        </section>

        {/* Itemized paid drill-in */}
        <section className="bg-surface rounded-spa-lg shadow-spa-resting p-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="font-heading font-heading-semibold text-text-primary">Paid Bookings, Memberships & Vouchers</h3>
            <Button variant="secondary" size="sm" onClick={handleExportPresentPeriodDetail} disabled={drillRows.length === 0}>Export Excel (Detail)</Button>
          </div>
          <p className="font-body text-xs text-text-secondary">
            Paid only. Unpaid/refunded bookings are excluded (not new money, or not money yet), and
            wallet-funded portions of a booking (membership/referral/voucher redemption) are excluded
            here since they're already counted in Paid Memberships/Vouchers. Filtered by the Period
            dates on the left — matches the "Sales (period)" figure above exactly.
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
        </section>

          </div>
        </div>
      </main>
    </div>
  );
};

export default PlatformOrgDetail;
