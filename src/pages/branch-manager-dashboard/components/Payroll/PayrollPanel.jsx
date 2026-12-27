import { nepalLocalDate } from '../../../../utils/nepalTime';
import HeaderSlot from 'components/ui/HeaderSlot';
import { friendlyError } from '../../../../utils/friendlyError';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Icon from '../../../../components/AppIcon';
import CustomSelect from '../../../../components/ui/CustomSelect';
import { PanelShell, FormBody } from '../../../../components/ui/PanelFormKit';
import { useBranch } from '../../../../contexts/BranchContext';
import {
  fetchStaffCompensation,
  setStaffCompensation,
  getPayrollRun,
  fetchPayrollBranchSplit,
  generatePayroll,
  finalizePayroll,
  fetchTherapistProductSales,
} from '../../../../services/api';
import { Avatar, ErrorBlock, EmptyBlock, shortDate } from '../Area/listKit';
import { teamMemberLower, teamMemberWord, wordBranch } from '../../../../utils/industryTerms';
import Tooltip from 'components/ui/Tooltip';
import Button from 'components/ui/Button';
import { LinkButton } from 'components/base/buttons/link-button';
import { Tabs, TabList, Tab } from 'components/base/tabs/tabs';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

// Display-only mirror of services/api.js's SICK_LEAVE_PAID_CAP_DAYS/ANNUAL_LEAVE_PAID_CAP_DAYS
// (the actual deduction is computed server-side) — keep these two numbers in sync if the policy
// changes.
const SICK_LEAVE_CAP = 14;
const ANNUAL_LEAVE_CAP = 18;

const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
const formatNPR = (amount) => `NPR ${fmt(amount)}`;

function formatMonth(isoDate) {
  if (!isoDate) return '—';
  const [y, m] = isoDate.split('-');
  return new Date(y, Number(m) - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

// Build last-12-month options for the month picker.
function buildMonthOptions() {
  const options = [];
  const now = nepalLocalDate(); // the spa's current month, not the device's
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    options.push({ value, label });
  }
  return options;
}

const MONTH_OPTIONS = buildMonthOptions();
const NEW_TAG = <span className="ml-1.5 text-[9.5px] font-semibold tracking-[.04em] text-primary bg-[#EEF3EC] rounded-sm px-1 py-px align-middle">NEW</span>;
const rateInput = 'w-[72px] h-8 rounded-md border border-border bg-white px-2 text-right text-body-2-regular tabular-nums focus:outline-hidden focus:border-[#B9C7B6] focus:ring-[3px] focus:ring-primary/10';

// ── Pay rates ────────────────────────────────────────────────────────────────────────────────

const CompensationPanel = ({ branchId, readOnly = false }) => {
  const [staff, setStaff] = useState(null);
  const [error, setError] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [editing, setEditing] = useState(null); // therapistId
  const [editSalary, setEditSalary] = useState('');
  const [editRate, setEditRate] = useState('');
  const [editProductRate, setEditProductRate] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    const { data, error: err } = await fetchStaffCompensation(branchId);
    if (err) { setLoadError(friendlyError(err, 'Failed to load staff compensation.')); setStaff([]); return; }
    setStaff(data || []);
  }, [branchId]);
  useEffect(() => { setStaff(null); load(); }, [load]);

  const startEdit = (s) => {
    setEditing(s.therapistId);
    setEditSalary(String(s.monthlySalary));
    setEditRate(String(s.commissionRate));
    setEditProductRate(String(s.productCommissionRate ?? 0));
    setError(null);
  };
  const cancelEdit = () => setEditing(null);
  const saveEdit = async (therapistId) => {
    const salary = Number(editSalary);
    const rate = Number(editRate);
    const productRate = Number(editProductRate);
    if (!(salary >= 0)) { setError('Salary must be zero or more.'); return; }
    if (!(rate >= 0) || rate > 100) { setError('Treatment commission must be 0–100.'); return; }
    if (!(productRate >= 0) || productRate > 100) { setError('Product commission must be 0–100.'); return; }
    setSaving(true);
    setError(null);
    const { error: err } = await setStaffCompensation({ therapistId, monthlySalary: salary, commissionRate: rate, productCommissionRate: productRate });
    setSaving(false);
    if (err) { setError(friendlyError(err, 'Failed to save.')); return; }
    setEditing(null);
    await load();
  };
  // The inputs and Save/Cancel sit inside a selectable row: keep their clicks and keys from reaching the row (no selecting while typing).
  const onKey = (id) => (e) => { e.stopPropagation(); if (e.key === 'Enter') saveEdit(id); if (e.key === 'Escape') cancelEdit(); };
  const inStop = { onPointerDown: (e) => e.stopPropagation(), onClick: (e) => e.stopPropagation() };
  const sel = useRowSelection(useMemo(() => (staff || []).map((s) => String(s.therapistId)), [staff]));
  const tableRef = useRef(null);

  return (
    <div data-pay-rates>
      {error && <p role="alert" className="mt-3 text-body-2-regular text-error flex items-center gap-2"><Icon name="AlertCircle" size={14} />{error}</p>}
      {loadError ? <ErrorBlock error={loadError} onRetry={load} /> : (
        <div className="mt-3 rounded-2xl border border-border overflow-hidden"><BulkBar sel={sel} tableRef={tableRef} name="pay-rates" /><Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Pay rates" size="sm" className="min-w-[720px]">
          <TableHeader>
            {selectColumn()}
            <TableColumn id="name" isRowHeader>{teamMemberWord()}</TableColumn>
            <TableColumn id="salary" className="text-end">Monthly salary</TableColumn>
            <TableColumn id="commission" className="text-end">Treatment commission</TableColumn>
            <TableColumn id="product" className="text-end">Product commission{NEW_TAG}</TableColumn>
            {actionColumn()}
          </TableHeader>
          <TableBody>
            {staff === null && Array.from({ length: 4 }).map((_, i) => <TableRow key={i} id={`sk${i}`} isDisabled><TableCell /><TableCell colSpan={4}><div className="h-7 rounded-sm bg-[#F1F1EF] animate-pulse" /></TableCell><TableCell /></TableRow>)}
            {(staff || []).map((s) => {
              const on = editing === s.therapistId;
              return (
                <TableRow key={s.therapistId} id={s.therapistId} data-therapist={s.therapistId} className={on ? 'bg-[#F7F9F6]' : ''}>
                  {selectCell(s.name)}
                  <TableCell>
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar name={s.name} size={28} />
                      <div className="min-w-0">
                        <div className=" text-text-primary truncate">{s.name}</div>
                        {s.position && <div className="text-caption-1-regular text-text-tertiary truncate">{s.position}</div>}
                      </div>
                    </div>
                  </TableCell>
                  {on ? (
                    <>
                      <TableCell className="text-end"><input type="number" min="0" step="1" autoFocus aria-label={`${s.name} monthly salary`} value={editSalary} onChange={(e) => setEditSalary(e.target.value)} onKeyDown={onKey(s.therapistId)} {...inStop} className={`${rateInput} w-28`} /></TableCell>
                      <TableCell className="text-end"><input type="number" min="0" max="100" step="0.1" aria-label={`${s.name} treatment commission %`} value={editRate} onChange={(e) => setEditRate(e.target.value)} onKeyDown={onKey(s.therapistId)} {...inStop} className={rateInput} /></TableCell>
                      <TableCell className="text-end"><input type="number" min="0" max="100" step="0.1" aria-label={`${s.name} product commission %`} value={editProductRate} onChange={(e) => setEditProductRate(e.target.value)} onKeyDown={onKey(s.therapistId)} {...inStop} className={rateInput} data-product-rate-input /></TableCell>
                      {actionCell(
                        <div {...inStop} onKeyDown={(ev) => ev.stopPropagation()} className="flex items-center gap-1.5 justify-end">
                          <Button variant="primary" size="sm" onClick={() => saveEdit(s.therapistId)} loading={saving} data-save-rate>Save</Button>
                          <Button variant="ghost" size="sm" iconOnly iconName="X" aria-label="Cancel" onClick={cancelEdit} />
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <TableCell className="text-end tabular-nums">{fmt(s.monthlySalary)}</TableCell>
                      <TableCell className="text-end tabular-nums">{s.commissionRate}%</TableCell>
                      <TableCell className="text-end tabular-nums" data-product-rate>{s.productCommissionRate ?? 0}%</TableCell>
                      {actionCell(<RowMenu label={s.name} items={[{ label: 'Edit', icon: 'Pencil', hidden: readOnly, onClick: () => startEdit(s) }]} />)}
                    </>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table></div>
      )}
      {staff && staff.length === 0 && !loadError && <EmptyBlock icon="Users" title={`No active ${teamMemberLower()}s`} hint="Add people under Team first." />}
      <p className="mt-4 text-caption-1-regular text-[#515152] bg-[#F7F7F5] rounded-lg px-3 py-2.5 max-w-[640px] flex gap-2"><Icon name="Info" size={14} className="mt-0.5 flex-none text-text-tertiary" /><span>Product commission is a share of what the {teamMemberLower()} <b className="font-medium">sold</b>, after refunds, for products marked <b className="font-medium">Earns commission</b>. It is separate from treatment commission, which stays as it is today.</span></p>
    </div>
  );
};

// ── Drill-down: the product sales behind one person's numbers ────────────────────────────────────

const ProductSalesDrill = ({ item, branchId, periodMonth, onClose }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let live = true;
    fetchTherapistProductSales({ branchId, therapistId: item.therapistId, periodMonth }).then(({ data: d, error: err }) => {
      if (!live) return;
      if (err) setError(friendlyError(err, 'Could not load the sales.')); else setData(d);
    });
    return () => { live = false; };
  }, [item.therapistId, branchId, periodMonth]);
  const credited = data?.credited || [];
  const earlier = data?.earlierRefunds || [];
  const row = (s, note) => (
    <li key={s.id} className="flex items-center gap-3 px-3.5 py-2.5 text-body-2-regular tabular-nums">
      <div className="min-w-0 flex-1">
        <p className={`truncate ${s.refundedAt ? 'line-through text-text-tertiary' : 'text-text-primary font-medium'}`}>{s.name} × {s.quantity}</p>
        <p className="text-caption-1-regular text-text-tertiary">{shortDate(s.createdAt, periodMonth)}{s.refundedAt ? ' · refunded' : ''}{!s.earns ? ' · does not earn commission' : ''}{note ? ` · ${note}` : ''}</p>
      </div>
      <span className={s.refundedAt ? 'text-text-tertiary' : 'font-medium'}>{fmt(s.amount)}</span>
    </li>
  );
  return (
    <PanelShell variant="panel" title={`${item.therapistName} · products`} onClose={onClose} hideFooter>
      <FormBody>
        {error && <p role="alert" className="text-body-2-regular text-error">{error}</p>}
        {!data && !error && <div className="h-24 rounded-lg bg-[#F1F1EF] animate-pulse" />}
        {data && (
          <>
            <dl className="border border-border rounded-[10px] divide-y divide-[#F1F1EF] text-body-2-regular tabular-nums" data-drill-summary>
              <div className="flex justify-between px-3.5 py-2.5"><dt className="text-[#515152]">Products sold, after refunds</dt><dd className="font-medium">{formatNPR(item.productRevenue)}</dd></div>
              <div className="flex justify-between px-3.5 py-2.5"><dt className="text-[#515152]">Rate</dt><dd className="font-medium">{item.productCommissionRate}%</dd></div>
              <div className="flex justify-between px-3.5 py-2.5"><dt className="text-[#515152]">Commission earned</dt><dd className="font-medium">{formatNPR(item.productCommission)}</dd></div>
              {item.productCommissionDeduction > 0 && <div className="flex justify-between px-3.5 py-2.5"><dt className="text-[#515152]">Refunds of earlier months</dt><dd className="font-medium text-error">−{formatNPR(item.productCommissionDeduction)}</dd></div>}
            </dl>
            <div>
              <p className="text-caption-2-medium text-text-tertiary uppercase tracking-wider mb-2">Credited in {formatMonth(`${periodMonth}-01`)}</p>
              {credited.length === 0 ? <p className="text-body-2-regular text-text-tertiary">No product sales credited this month.</p> : <ul className="border border-border rounded-[10px] divide-y divide-[#F1F1EF]" data-drill-credited>{credited.map((s) => row(s))}</ul>}
            </div>
            {earlier.length > 0 && (
              <div>
                <p className="text-caption-2-medium text-text-tertiary uppercase tracking-wider mb-2">Refunds of earlier months</p>
                <ul className="border border-border rounded-[10px] divide-y divide-[#F1F1EF]" data-drill-earlier>{earlier.map((s) => row(s, 'taken off this run if it was already paid'))}</ul>
              </div>
            )}
          </>
        )}
      </FormBody>
    </PanelShell>
  );
};

// ── Pay runs ─────────────────────────────────────────────────────────────────────────────────

const RunPayrollPanel = ({ branchId, readOnly = false }) => {
  const [selectedMonth, setSelectedMonth] = useState(MONTH_OPTIONS[1]?.value || MONTH_OPTIONS[0]?.value);
  const [runData, setRunData] = useState(null); // { run, items }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [showFinalizeConfirm, setShowFinalizeConfirm] = useState(false);
  const [drill, setDrill] = useState(null); // an item
  const [split, setSplit] = useState(null); // { byTherapist, visitorLine }

  const loadRun = useCallback(async (month) => {
    setLoading(true);
    setError(null);
    const { data, error: err } = await getPayrollRun({ branchId, periodMonth: month });
    if (err) setError(friendlyError(err, 'Failed to load payroll run.')); else setRunData(data);
    const sp = await fetchPayrollBranchSplit({ branchId, periodMonth: month });
    setSplit(sp.data || null);
    setLoading(false);
  }, [branchId]);
  useEffect(() => { if (selectedMonth) loadRun(selectedMonth); }, [loadRun, selectedMonth]);

  const handleGenerate = async () => {
    setGenerating(true);
    setError(null);
    const { data, error: err } = await generatePayroll({ branchId, periodMonth: selectedMonth });
    setGenerating(false);
    if (err) setError(friendlyError(err, 'Failed to generate payroll.')); else setRunData(data);
  };
  const handleFinalize = async () => {
    setShowFinalizeConfirm(false);
    setFinalizing(true);
    setError(null);
    const { error: err } = await finalizePayroll({ runId: runData.run.id });
    setFinalizing(false);
    if (err) setError(friendlyError(err, 'Failed to finalize payroll.')); else await loadRun(selectedMonth);
  };

  const handleExportCSV = () => {
    if (!runData?.items?.length) return;
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = [
      'Staff', 'Month', 'Salary', 'Days In Month',
      'Present', 'Absent', 'Half Days', 'Leave', 'Unpaid Leave (over cap)',
      'Attendance Deduction', 'Service Revenue', 'Service Commission',
      'Referral Commission', 'Products Sold', 'Product Commission %', 'Product Commission', 'Product Refund Deduction', 'Net Pay',
    ];
    let csv = header.join(',') + '\n';
    const month = formatMonth(runData.run.periodMonth);
    runData.items.forEach((i) => {
      csv += [
        esc(i.therapistName), esc(month),
        esc(i.monthlySalary), esc(i.daysInMonth),
        esc(i.presentDays), esc(i.absentDays), esc(i.halfDays), esc(i.leaveDays), esc(i.unpaidLeaveDays),
        esc(i.attendanceDeduction), esc(i.serviceRevenue), esc(i.serviceCommission),
        esc(i.referralCommission), esc(i.productRevenue), esc(i.productCommissionRate), esc(i.productCommission), esc(i.productCommissionDeduction), esc(i.netPay),
      ].join(',') + '\n';
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `payroll-${selectedMonth}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const isFinalized = runData?.run?.status === 'finalized';
  const hasDraftRun = runData?.run?.status === 'draft';
  const items = runData?.items || [];
  const num = 'text-end tabular-nums whitespace-nowrap';
  const sel = useRowSelection(useMemo(() => items.map((i) => String(i.therapistId)), [items]));
  const tableRef = useRef(null);
  const drillBtn = (item, children) => (
    <LinkButton type="button" variant="secondary" size="xs" onClick={() => setDrill(item)} aria-label={`Show ${item.therapistName}'s product sales`} data-drill>{children}</LinkButton>
  );

  return (
    <div data-pay-runs>
      <div className="flex items-center gap-3 flex-wrap mt-4">
        <div className="w-52"><CustomSelect options={MONTH_OPTIONS} value={selectedMonth} onChange={setSelectedMonth} size="sm" /></div>
        {!readOnly && !isFinalized && (
          <Button variant="primary" iconName={hasDraftRun ? 'RefreshCw' : 'Play'} onClick={handleGenerate} disabled={loading} loading={generating} data-generate>{generating ? 'Generating…' : hasDraftRun ? 'Regenerate' : 'Generate'}</Button>
        )}
        {!readOnly && hasDraftRun && !isFinalized && (
          <Button variant="secondary" iconName="Lock" onClick={() => setShowFinalizeConfirm(true)} disabled={finalizing} data-finalize>Finalize</Button>
        )}
        {items.length > 0 && (
          <Button variant="secondary" iconName="Download" onClick={handleExportCSV}>Export CSV</Button>
        )}
        {isFinalized && (
          <span className="inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-full bg-[#EEF3EC] text-primary text-caption-1-medium"><Icon name="CheckCircle" size={13} />Finalized {runData.run.finalizedAt ? new Date(runData.run.finalizedAt).toLocaleDateString('en-GB') : ''}</span>
        )}
      </div>

      {showFinalizeConfirm && (
        <div className="mt-3 flex items-start gap-3 p-4 bg-[#FEF7E8] border border-[#F3E2B8] rounded-[10px]">
          <Icon name="AlertTriangle" size={18} className="text-[#B45309] shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-body-2-medium text-text-primary">Finalize payroll for {formatMonth(`${selectedMonth}-01`)}?</p>
            <p className="text-xs text-[#515152] mt-0.5">Once finalized this run is permanently locked and cannot be regenerated or edited. A product refund after this point is taken off the next run.</p>
            <div className="flex gap-2 mt-3">
              <Button variant="primary" onClick={handleFinalize} data-confirm-finalize>Yes, finalize</Button>
              <Button variant="secondary" onClick={() => setShowFinalizeConfirm(false)}>Cancel</Button>
            </div>
          </div>
        </div>
      )}

      {error && <ErrorBlock error={error} onRetry={() => loadRun(selectedMonth)} />}

      {loading ? (
        <div className="mt-4 space-y-2">{[0, 1, 2].map((i) => <div key={i} className="h-[52px] rounded-sm bg-[#F1F1EF] animate-pulse" />)}</div>
      ) : !runData ? (
        <EmptyBlock icon="FileText" title="No pay run for this month yet" hint={readOnly ? '' : 'Pick a month and press Generate.'} />
      ) : (
        <div className="mt-3">
          {split?.visitorLine && <p className="text-caption-1-regular text-text-tertiary mb-2">{split.visitorLine}</p>}
          <div className="rounded-2xl border border-border overflow-hidden">
          <BulkBar sel={sel} tableRef={tableRef} name="pay-run" />
          <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Pay run" size="sm" className="min-w-[980px]">
            <TableHeader>
              {selectColumn()}
              <TableColumn id="name" isRowHeader>{teamMemberWord()}</TableColumn>
              <TableColumn id="base" className="text-end">Base salary</TableColumn>
              <TableColumn id="pahl" className="text-end"><Tooltip label="Present / Absent / Half / Leave" className="contents">P/A/H/L</Tooltip></TableColumn>
              <TableColumn id="ded" className="text-end">Deduction</TableColumn>
              <TableColumn id="treat" className="text-end">Treatments</TableColumn>
              <TableColumn id="tcomm" className="text-end">Treatment commission</TableColumn>
              <TableColumn id="ref" className="text-end">Referral</TableColumn>
              <TableColumn id="psold" className="text-end">Products sold{NEW_TAG}</TableColumn>
              <TableColumn id="pcomm" className="text-end">Product commission{NEW_TAG}</TableColumn>
              <TableColumn id="net" className="text-end">Net pay</TableColumn>
              {actionColumn()}
            </TableHeader>
            <TableBody>
              {items.map((item) => {
                const net = round2(item.productCommission - item.productCommissionDeduction);
                return (
                  <TableRow key={item.therapistId} id={item.therapistId} data-item={item.therapistId} className="hover:bg-background-secondary-hover">
                    {selectCell(item.therapistName)}
                    <TableCell>
                      <div className="flex items-center gap-3 min-w-0"><Avatar name={item.therapistName} size={28} /><span className=" text-text-primary truncate">{item.therapistName}</span></div>
                    </TableCell>
                    <TableCell className={num}>{fmt(item.monthlySalary)}</TableCell>
                    <TableCell className={`${num} text-text-tertiary`}>
                      {item.presentDays}/{item.absentDays}/{item.halfDays}/{item.leaveDays}
                      {item.unpaidLeaveDays > 0 && <Tooltip label={`${item.unpaidLeaveDays} leave day(s) beyond the paid cap (${SICK_LEAVE_CAP} sick / ${ANNUAL_LEAVE_CAP} annual per year), deducted like Absent`} className="contents"><span className="ml-1 text-caption-2-medium text-error">({item.unpaidLeaveDays} unpaid)</span></Tooltip>}
                    </TableCell>
                    <TableCell className={`${num} ${item.attendanceDeduction > 0 ? 'text-error' : 'text-text-tertiary'}`}>{item.attendanceDeduction > 0 ? `−${fmt(item.attendanceDeduction)}` : '—'}</TableCell>
                    <TableCell className={`${num} text-text-secondary`}>
                      {item.serviceRevenue > 0 ? fmt(item.serviceRevenue) : '—'}
                      {split?.byTherapist?.[item.therapistId]?.lentTotal > 0 && (
                        <div className="text-caption-2-regular text-text-tertiary">
                          At home {fmt(split.byTherapist[item.therapistId].atHome)}
                          {Object.values(split.byTherapist[item.therapistId].lent).map((l) => ` · at ${l.branchName} (lent) ${fmt(l.revenue)}`).join('')}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className={num}>{item.serviceCommission > 0 ? fmt(item.serviceCommission) : '—'}</TableCell>
                    <TableCell className={num}>{item.referralCommission > 0 ? fmt(item.referralCommission) : '—'}</TableCell>
                    <TableCell className={`${num} bg-background-secondary-default`} data-products-sold>{item.productRevenue > 0 ? drillBtn(item, fmt(item.productRevenue)) : (item.productCommissionDeduction > 0 ? drillBtn(item, '—') : '—')}</TableCell>
                    <TableCell className={`${num} bg-background-secondary-default`} data-product-commission>
                      {item.productCommission > 0 || item.productCommissionDeduction > 0 ? drillBtn(item, fmt(net)) : '—'}
                      {item.productCommissionDeduction > 0 && <div className="text-caption-2-regular text-error">−{fmt(item.productCommissionDeduction)} refund of an earlier month</div>}
                    </TableCell>
                    <TableCell className={`${num} font-semibold`}>{fmt(item.netPay)}</TableCell>
                    {actionCell(<RowMenu label={item.therapistName} items={[{ label: 'Product sales', icon: 'Package', onClick: () => setDrill(item) }]} />)}
                  </TableRow>
                );
              })}
              <TableRow id="total" isDisabled>
                <TableCell />
                <TableCell colSpan={9} className="font-semibold text-text-primary">Total payout, {formatMonth(`${selectedMonth}-01`)}</TableCell>
                <TableCell className="text-end text-[15px] font-semibold text-primary tabular-nums whitespace-nowrap" data-total-net>{formatNPR(runData.run.totalNet)}</TableCell>
                <TableCell />
              </TableRow>
            </TableBody>
          </Table>
          </div>
        </div>
      )}

      {runData && (
        <p className="mt-3 text-caption-1-regular text-[#515152] bg-[#F7F7F5] rounded-lg px-3 py-2.5 flex gap-2">
          <Icon name="Package" size={14} className="mt-0.5 flex-none text-text-tertiary" />
          <span>
            Products sold = product sales credited to that person in {formatMonth(`${selectedMonth}-01`)}, minus refunds. Click a number to see the sales behind it. A refund after the run is finalised shows as a deduction in the next run.{' '}
            {isFinalized ? `Finalized on ${new Date(runData.run.finalizedAt).toLocaleDateString('en-GB')}.` : `Draft, generated ${new Date(runData.run.generatedAt).toLocaleDateString('en-GB')}; you can regenerate until it is finalized.`}{' '}
            Attendance deduction = salary ÷ {runData.items[0]?.daysInMonth ?? '—'} days × (absent + 0.5 × half-days + unpaid leave days). Day Off and the first {SICK_LEAVE_CAP} Sick / {ANNUAL_LEAVE_CAP} Annual Leave days per calendar year are paid.
          </span>
        </p>
      )}
      {drill && <ProductSalesDrill item={drill} branchId={branchId} periodMonth={selectedMonth} onClose={() => setDrill(null)} />}
    </div>
  );
};

const round2 = (n) => Math.round(Number(n) * 100) / 100;

// ── Main panel ───────────────────────────────────────────────────────────────────────────────

const TABS = [
  { id: 'compensation', label: 'Pay rates' },
  { id: 'run', label: 'Pay runs' },
];

// readOnly: view-only (admin_viewer) — hides rate editing and Generate/Finalize; Export CSV stays.
const PayrollPanel = ({ branchId, isOverall, readOnly = false }) => {
  const [activeTab, setActiveTab] = useState('compensation');
  const { branchName } = useBranch();

  if (isOverall) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <Icon name="Wallet" size={40} className="text-text-tertiary mb-4" />
        <h3 className="font-heading font-heading-semibold text-lg text-text-primary mb-1">Select a specific {wordBranch()}</h3>
        <p className="font-body text-sm text-text-secondary max-w-sm">Payroll is {wordBranch()}-specific. Use the {wordBranch()} switcher in the header to select a {wordBranch()} before running payroll.</p>
      </div>
    );
  }

  return (
    <div className="pb-6 lg:-mt-3">
      <HeaderSlot>
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="text-title-2-medium text-text-primary shrink-0">Payroll</h1>
          <p className="truncate text-body-regular text-text-tertiary">{branchName ? `${branchName} · ` : ''}{readOnly ? 'monthly pay for your team (view only)' : 'monthly pay for your team'}</p>
        </div>
      </HeaderSlot>
      <Tabs selectedKey={activeTab} onSelectionChange={(k) => setActiveTab(String(k))} className="-ml-2.5">
        <TabList aria-label="Payroll">
          {TABS.map((t) => <Tab key={t.id} id={t.id}>{t.label}</Tab>)}
        </TabList>
      </Tabs>
      {activeTab === 'compensation' && <CompensationPanel branchId={branchId} readOnly={readOnly} />}
      {activeTab === 'run' && <RunPayrollPanel branchId={branchId} readOnly={readOnly} />}
    </div>
  );
};

export default PayrollPanel;
