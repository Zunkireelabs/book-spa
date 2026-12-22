import { friendlyError } from '../../../../utils/friendlyError';
import { notRecordedNotice } from '../../../../utils/checkoutReceipt';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Icon from 'components/AppIcon';
import PaymentModal from 'components/ui/PaymentModal';
import { submitCheckout } from 'services/checkoutSubmit';
import { useAuth } from 'contexts/AuthContext';
import { useBranch } from 'contexts/BranchContext';
import { useIndustry } from 'hooks/useIndustry';
import { downloadCsv } from 'utils/csvExport';
import { fetchMoneyOwed, fetchDueHolderNames, setDueHolder, recordPayment, getCustomerOutstandingBalance, recordBundledAllocationsDetailed, assertPricesCurrent, fetchPayMoney, withFreshMoney } from 'services/api';
import { moneyOwedInsights, reminderText, reminderAllText } from 'lib/reportInsights';
import ReportFrame, { InsightList } from './ReportFrame';
import SettledDueHistoryPanel from '../Outstanding/SettledDueHistoryPanel';
import NeedsClosingSection from '../Outstanding/NeedsClosingSection';
import { isReportOpenable } from './reportRegistry';
import { num } from './businessHealthView';
import { buildOwedTiles, ageBars, isEmptyOwed, statusLabel, dayLabel, TABS, owedExportRows, responsibleOf, UNASSIGNED } from './moneyOwedView';
import { wordBranch, wordBranchCap, wordBranches } from '../../../../utils/industryTerms';
import Tooltip from 'components/ui/Tooltip';
import { recordTips } from '../../../../services/recordTips';
import Button from 'components/ui/Button';
import { useMediaQuery } from 'components/ui/BottomSheet';
import { rowStop } from '../Area/listKit';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

const DEFINITIONS = [
  { term: 'Owed', text: 'Completed bookings with payment not "paid" and balance = final amount − payments − refunds > 0, any date. Same rule as the dashboard (dashboardMoney.js + mig 368).' },
  { term: 'Packages', text: 'final amount − paid amount > 0.' },
  { term: 'Age', text: 'days since the booking date, Nepal time.' },
  { term: 'vs 30 days ago', text: "the same rule run as of that date (payments made after it don't count)." },
];

const PILL = { unpaid: 'bg-error/10 text-error', partial: 'bg-warning/10 text-warning', package: 'bg-blue-500/10 text-blue-600' };
const Pill = ({ kind }) => <span className={`inline-block rounded-full px-2 py-0.5 text-caption-2-semibold ${PILL[kind] || 'bg-black/5 text-text-secondary'}`}>{statusLabel(kind)}</span>;
const Sm = ({ children }) => <span className="block text-caption-2-regular text-text-tertiary">{children}</span>;
const ageText = (d) => (d === 0 ? 'today' : `${d} d ago`);

const copyText = async (text) => {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    try { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok; } catch { return false; }
  }
};

const MoneyOwedReport = ({ reopen, onBack, onHome, onOpenView, titleExtra, isFavourite, onToggleFav }) => {
  const { profile } = useAuth();
  const { branchId, branches, isOverall, loading: branchLoading, switchBranch } = useBranch();
  const { staffLabel } = useIndustry();
  const [params, setParams] = useSearchParams();
  const onlyTherapist = params.get('therapist'); // set by a therapist's inner page: Needs closing shows only their bookings
  const showAllTherapists = () => { const next = new URLSearchParams(params); next.delete('therapist'); next.delete('tname'); setParams(next); };
  const role = profile?.role;
  const canCollect = ['manager', 'admin'].includes(role); // admin_viewer is read-only
  const canAssign = role !== 'admin_viewer'; // same as the old Outstanding page

  const ids = useMemo(() => (isOverall ? branches.map((b) => b.id) : [branchId]).filter(Boolean), [isOverall, branches, branchId]);
  const key = ids.join(',');
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const load = useCallback(async () => {
    if (!ids.length) return;
    const { data, error } = await fetchMoneyOwed({ branchIds: ids });
    const empty = !error && !data?.totals;
    setState({ data: error || empty ? null : data, error: error || (empty ? new Error('No data') : null), loading: false });
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!branchLoading) load(); }, [branchLoading, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data, error, loading } = state;
  const tableRef = useRef(null); // one table shows at a time
  const selBooking = useRowSelection(useMemo(() => (data?.rows || []).map((r) => `${r.src}-${r.id}`), [data]));
  const selCustomer = useRowSelection(useMemo(() => (data?.by_customer || []).map((c) => c.key), [data]));
  const selResp = useRowSelection(useMemo(() => (data?.by_responsible || []).map((r) => r.name || UNASSIGNED), [data]));
  const selBranch = useRowSelection(useMemo(() => (data?.by_branch || []).map((b) => b.branch_id), [data]));
  const selStaff = useRowSelection(useMemo(() => (data?.by_staff || []).map((s) => s.name), [data]));

  const desk = useMediaQuery('(min-width: 1024px)'); // desktop rows keep stage's one-click Collect and Assign beside the ⋮; a phone has them in the menu
  const [tab, setTab] = useState('booking');
  const [notice, setNotice] = useState('');
  const flash = (msg) => { setNotice(msg); setTimeout(() => setNotice(''), 3500); };
  const tabs = data ? TABS(data, ids.length) : [];
  const activeTab = tabs.some((t) => t.id === tab) ? tab : 'booking';
  const empty = !loading && !error && isEmptyOwed(data);
  const ready = !!data?.totals && !empty;
  const insights = useMemo(() => (ready ? moneyOwedInsights(data) : []), [data, ready]);

  // ── Remind: copy only (no payment-due outreach exists yet, ZNLY-163) ──
  const remind = async (rows, all) => {
    const ok = await copyText(all ? reminderAllText(rows) : reminderText(rows[0]));
    flash(ok ? (all ? `Copied ${rows.length} reminders` : 'Reminder copied') : 'Could not copy. Select the text and copy it by hand.');
  };

  const [suggestions, setSuggestions] = useState([]);
  // ── Assign a responsible person to an unassigned row (setDueHolder; names suggested from fetchDueHolderNames) ──
  const [assigning, setAssigning] = useState(null); // booking id being named
  const [assignName, setAssignName] = useState('');
  const [assignSaving, setAssignSaving] = useState(false);
  const [showSug, setShowSug] = useState(false);
  const startAssign = (row) => {
    setAssigning(row.id); setAssignName(''); setShowSug(false);
    fetchDueHolderNames(row.branch_id).then(({ data: d }) => { if (Array.isArray(d)) setSuggestions(d); });
  };
  const saveAssign = async (row) => {
    const name = assignName.trim();
    if (!name) return;
    setAssignSaving(true);
    const { error: err } = await setDueHolder({ bookingId: row.id, dueHolderName: name });
    setAssignSaving(false);
    if (err) { flash(friendlyError(err, 'Could not assign the name.')); return; }
    setAssigning(null); setAssignName('');
    await load();
  };
  const assignSuggestions = useMemo(() => {
    const q = assignName.trim().toLowerCase();
    return suggestions.filter((n) => n && n.toLowerCase().includes(q) && n.toLowerCase() !== q).slice(0, 6);
  }, [assignName, suggestions]);

  // ── Collect: the existing PaymentModal on that booking ──
  const [paying, setPaying] = useState(null);
  const [others, setOthers] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const openPay = async (row) => {
    setPaying(row);
    setOthers([]);
    fetchDueHolderNames(row.branch_id).then(({ data: d }) => { if (Array.isArray(d)) setSuggestions(d); });
    if (!row.customer_phone) return;
    const { data: d } = await getCustomerOutstandingBalance({ customerPhone: row.customer_phone, branchId: row.branch_id, excludeBookingId: row.id });
    setOthers(d?.bookings || []);
  };
  // ZNLY-233: every checkout goes through the one shared submit, so products on the bill are saved (never dropped); no products => the treatment-only path below.
  const handleRecordPayment = (payload) => submitCheckout({ bookingId: paying?.id, payload, treatment: recordTreatmentOnly, onSaved: () => load() });
  // ZNLY-691: a refused payment (price changed): show the new amounts in this checkout and in the list.
  const refreshPaying = async () => {
    if (!paying) return;
    const fresh = await fetchPayMoney([paying.id, ...others.map((o) => o.bookingId)], { strict: true });
    const f = fresh[paying.id];
    if (f) setPaying((r) => (r ? { ...r, total: f.finalAmount, paid: f.amountPaid } : r));
    setOthers((list) => list.map((o) => withFreshMoney(o, fresh)));
    load();
  };
  const recordTreatmentOnly = async ({ tenders, additionalAllocations, dueHolderName, notes, tipSplits, expectedFinals = {} }) => {
    if (!paying) return { error: { message: 'No booking selected.' } };
    const stale = await assertPricesCurrent(expectedFinals);
    if (stale) return stale;
    setSubmitting(true);
    const result = await recordPayment({ bookingId: paying.id, tenders, dueHolderName, notes, expectedFinal: expectedFinals[paying.id] });
    if (result.error) { setSubmitting(false); return { error: result.error }; }
    const tipNote = await recordTips({ bookingId: paying.id, tipSplits });
    const notRecorded = await recordBundledAllocationsDetailed({ allocations: additionalAllocations, notes, bookings: others, expectedFinals });
    const tail = notRecordedNotice(notRecorded, 'Those');
    setSubmitting(false);
    await load(); // refresh after payment
    if (tail) flash(`Payment recorded for ${paying.ref}${tail}`);
    return { error: null, tipNote, notRecorded };
  };

  const insightList = (
    <InsightList
      insights={insights.map((i) => ({ ...i, onAct: () => remind(i.remindRows, true), actLabel: `Remind all ${i.remindRows.length}` }))}
      canOpen={(v) => isReportOpenable(v, role)} onOpen={onOpenView}
    />
  );

  const bookingTable = () => (
    <><BulkBar sel={selBooking} tableRef={tableRef} name="owed-bookings" />
    <Table ref={tableRef} {...selBooking.props} disabledBehavior="selection" aria-label="Owed bookings" size="sm">
      <TableHeader>
        {selectColumn()}
        <TableColumn id="customer" isRowHeader>Customer</TableColumn>
        <TableColumn id="date">Date</TableColumn>
        <TableColumn id="service">Service · {staffLabel.toLowerCase()}</TableColumn>
        <TableColumn id="responsible">Responsible</TableColumn>
        <TableColumn id="total" className="text-end">Total</TableColumn>
        <TableColumn id="paid" className="text-end">Paid</TableColumn>
        <TableColumn id="balance" className="text-end">Balance</TableColumn>
        <TableColumn id="status">Status</TableColumn>
        {actionColumn('', desk ? 3 : 1)}
      </TableHeader>
      <TableBody>
        {data.rows.map((r) => (
          <TableRow key={`${r.src}-${r.id}`} id={`${r.src}-${r.id}`}>
            {selectCell(r.customer_name)}
            <TableCell className="whitespace-nowrap">{r.customer_name}<Sm>{[r.ref, r.branch_name].filter(Boolean).join(' · ')}</Sm></TableCell>
            <TableCell className="whitespace-nowrap">{dayLabel(r.date)}<Sm>{ageText(r.age_days)}</Sm></TableCell>
            <TableCell className="max-w-[135px]"><Tooltip label={r.service} className="contents"><span className="block truncate">{r.service}</span></Tooltip><Sm>{r.staff || ''}</Sm></TableCell>
            <TableCell className={`whitespace-nowrap ${r.responsible ? '' : 'text-text-tertiary'}`}>
              {r.responsible || r.src !== 'booking' || !canAssign ? responsibleOf(r) : assigning === r.id ? (
                <div className="flex items-center gap-1.5">
                  <div className="relative w-36">
                    <input
                      type="text" autoFocus value={assignName} placeholder="Name…" aria-label="Responsible person"
                      onChange={(e) => { setAssignName(e.target.value); setShowSug(true); }}
                      onFocus={() => setShowSug(true)} onBlur={() => setTimeout(() => setShowSug(false), 150)}
                      onKeyDown={(e) => { if (e.key === 'Enter') saveAssign(r); if (e.key === 'Escape') setAssigning(null); }}
                      className="w-full rounded-spa border border-border bg-surface px-2 py-1 text-xs text-text-primary placeholder:text-text-tertiary focus:outline-hidden focus:ring-2 focus:ring-primary/30"
                    />
                    {showSug && assignSuggestions.length > 0 && (
                      <div className="absolute z-dropdown left-0 right-0 mt-1 bg-surface border border-border rounded-spa shadow-spa-elevated max-h-44 overflow-y-auto">
                        {assignSuggestions.map((n) => (
                          <Button key={n} variant="ghost" size="xs" onMouseDown={() => { setAssignName(n); setShowSug(false); }} className="w-full justify-start">{n}</Button>
                        ))}
                      </div>
                    )}
                  </div>
                  <Button variant="primary" size="sm" onClick={() => saveAssign(r)} disabled={assignSaving || !assignName.trim()}>Save</Button>
                  <Button variant="ghost" size="sm" iconOnly iconName="X" aria-label="Cancel" onClick={() => { setAssigning(null); setAssignName(''); }} />
                </div>
              ) : (desk && !r.responsible && r.src === 'booking' && canAssign
                ? <span className="inline-flex items-center gap-2">{UNASSIGNED}<Button variant="secondary" size="xs" onClick={() => startAssign(r)} {...rowStop}>Assign</Button></span>
                : UNASSIGNED)}
            </TableCell>
            <TableCell className="text-end tabular-nums whitespace-nowrap">{num(r.total)}</TableCell><TableCell className="text-end tabular-nums whitespace-nowrap">{num(r.paid)}</TableCell><TableCell className="text-end tabular-nums whitespace-nowrap font-semibold">{num(r.balance)}</TableCell>
            <TableCell className="whitespace-nowrap"><Pill kind={r.kind} /></TableCell>
            {actionCell(<div className="flex items-center justify-end">{desk && canCollect && r.src === 'booking' && <Button variant="secondary" size="sm" className="shrink-0 mr-1.5" onClick={() => openPay(r)} {...rowStop}>Collect</Button>}<RowMenu label={r.customer_name} items={[
              { label: 'Collect', icon: 'Wallet', hidden: desk || !(canCollect && r.src === 'booking'), onClick: () => openPay(r) },
              { label: 'Open package', icon: 'ExternalLink', hidden: r.src !== 'package', onClick: () => onOpenView('packages') },
              { label: 'Assign', icon: 'UserPlus', hidden: desk || !(!r.responsible && r.src === 'booking' && canAssign), onClick: () => startAssign(r) },
              { label: 'Copy reminder', icon: 'Copy', onClick: () => remind([r], false) },
            ]} /></div>, desk ? 3 : 1)}
          </TableRow>
        ))}
        <TableRow id="totals-row" isDisabled>
          <TableCell />
          <TableCell className="font-semibold">{data.totals.count} booking{data.totals.count === 1 ? '' : 's'}</TableCell><TableCell /><TableCell /><TableCell />
          <TableCell className="text-end tabular-nums whitespace-nowrap">{num(data.totals.total)}</TableCell><TableCell className="text-end tabular-nums whitespace-nowrap">{num(data.totals.paid)}</TableCell><TableCell className="text-end tabular-nums whitespace-nowrap font-semibold">{num(data.totals.amount)}</TableCell><TableCell /><TableCell />
        </TableRow>
      </TableBody>
    </Table></>
  );

  const customerTable = () => (
    <><BulkBar sel={selCustomer} tableRef={tableRef} name="owed-by-customer" />
    <Table ref={tableRef} {...selCustomer.props} aria-label="Owed by customer" size="sm">
      <TableHeader>
        {selectColumn()}
        <TableColumn id="customer" isRowHeader>Customer</TableColumn>
        <TableColumn id="bookings" className="text-end">Bookings</TableColumn>
        <TableColumn id="last">Last visit</TableColumn>
        <TableColumn id="oldest" className="text-end">Oldest</TableColumn>
        <TableColumn id="balance" className="text-end">Balance</TableColumn>
        {actionColumn()}
      </TableHeader>
      <TableBody>
        {data.by_customer.map((c) => (
          <TableRow key={c.key} id={c.key}>
            {selectCell(c.name)}
            <TableCell>{c.name}<Sm>{c.phone || ''}</Sm></TableCell>
            <TableCell className="text-end tabular-nums">{c.count}</TableCell>
            <TableCell>{dayLabel(c.last_date)}</TableCell>
            <TableCell className="text-end tabular-nums">{c.oldest_days} d</TableCell>
            <TableCell className="text-end tabular-nums font-semibold">{num(c.amount)}</TableCell>
            {actionCell(<RowMenu label={c.name} items={[
              { label: 'Copy reminder', icon: 'Copy', onClick: () => remind(data.rows.filter((r) => (r.ckey ?? '') === c.key), true) },
            ]} />)}
          </TableRow>
        ))}
      </TableBody>
    </Table></>
  );

  const responsibleTable = () => (
    <><BulkBar sel={selResp} tableRef={tableRef} name="owed-by-responsible" />
    <Table ref={tableRef} {...selResp.props} aria-label="Owed by responsible person" size="sm">
      <TableHeader>
        {selectColumn()}
        <TableColumn id="name" isRowHeader>Responsible person</TableColumn>
        <TableColumn id="bookings" className="text-end">Bookings</TableColumn>
        <TableColumn id="oldest" className="text-end">Oldest</TableColumn>
        <TableColumn id="balance" className="text-end">Balance</TableColumn>
      </TableHeader>
      <TableBody>
        {data.by_responsible.map((r) => (
          <TableRow key={r.name || UNASSIGNED} id={r.name || UNASSIGNED}>
            {selectCell(r.name || UNASSIGNED)}
            <TableCell className={r.name ? '' : 'text-text-tertiary'}>{r.name || UNASSIGNED}</TableCell>
            <TableCell className="text-end tabular-nums">{r.count}</TableCell>
            <TableCell className="text-end tabular-nums">{r.oldest_days} d</TableCell>
            <TableCell className="text-end tabular-nums font-semibold">{num(r.amount)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table></>
  );

  const branchTable = () => (
    <><BulkBar sel={selBranch} tableRef={tableRef} name="owed-by-branch" />
    <Table ref={tableRef} {...selBranch.props} disabledBehavior="selection" aria-label={`Owed by ${wordBranch()}`} size="sm">
      <TableHeader>
        {selectColumn()}
        <TableColumn id="branch" isRowHeader>{wordBranchCap()}</TableColumn>
        <TableColumn id="bookings" className="text-end">Bookings</TableColumn>
        <TableColumn id="oldest" className="text-end">Oldest</TableColumn>
        <TableColumn id="balance" className="text-end">Balance</TableColumn>
        {actionColumn()}
      </TableHeader>
      <TableBody>
        {data.by_branch.map((b) => (
          <TableRow key={b.branch_id} id={b.branch_id} onAction={() => switchBranch(b.branch_id)} className="cursor-pointer hover:bg-background-secondary-hover">
            {selectCell(b.name)}
            <TableCell>{b.name}</TableCell>
            <TableCell className="text-end tabular-nums">{b.count}</TableCell>
            <TableCell className="text-end tabular-nums">{b.oldest_days} d</TableCell>
            <TableCell className="text-end tabular-nums font-semibold">{num(b.amount)}</TableCell>
            {actionCell(<RowMenu label={b.name} items={[{ label: 'Open', icon: 'ExternalLink', onClick: () => switchBranch(b.branch_id) }]} />)}
          </TableRow>
        ))}
        <TableRow id="all" isDisabled>
          <TableCell />
          <TableCell className="font-semibold">All {wordBranches()}</TableCell>
          <TableCell className="text-end tabular-nums">{data.totals.count}</TableCell>
          <TableCell className="text-end tabular-nums">{data.totals.oldest_days} d</TableCell>
          <TableCell className="text-end tabular-nums font-semibold">{num(data.totals.amount)}</TableCell>
          <TableCell />
        </TableRow>
      </TableBody>
    </Table></>
  );

  const staffTable = () => (
    <><BulkBar sel={selStaff} tableRef={tableRef} name="owed-by-staff" />
    <Table ref={tableRef} {...selStaff.props} aria-label={`Owed by ${staffLabel.toLowerCase()}`} size="sm">
      <TableHeader>
        {selectColumn()}
        <TableColumn id="name" isRowHeader>{staffLabel}</TableColumn>
        <TableColumn id="bookings" className="text-end">Bookings</TableColumn>
        <TableColumn id="balance" className="text-end">Balance</TableColumn>
      </TableHeader>
      <TableBody>
        {data.by_staff.map((s, i) => (
          <TableRow key={`${s.name}-${i}`} id={`${s.name}-${i}`}>
            {selectCell(`${s.name}-${i}`)}
            <TableCell>{s.name}</TableCell>
            <TableCell className="text-end tabular-nums">{s.count}</TableCell>
            <TableCell className="text-end tabular-nums font-semibold">{num(s.amount)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table></>
  );

  return (
    <>
      <ReportFrame
        groupLabel="Sales & money" title="Money owed" subtitle="Completed bookings and packages not fully paid, any date. Collect or remind from here."
        titleExtra={titleExtra} reopen={reopen} onBack={onBack} onHome={onHome}
        periodSlot={<span className="h-9 px-3 rounded-spa border border-border bg-surface text-body-2-medium inline-flex items-center gap-1.5"><Icon name="CalendarClock" size={14} className="text-text-tertiary" />As of now <small className="text-xs text-text-tertiary font-normal">· vs 30 days ago</small></span>}
        tiles={ready ? buildOwedTiles(data) : []}
        previousNote={ready && !(Number(data.prev?.count) > 0 || Number(data.prev?.amount) > 0) ? 'No data for 30 days ago yet.' : null}
        tabs={ready ? tabs : []} activeTab={activeTab} onTab={setTab}
        beforeTabs={ready ? (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              {ageBars(data).map((b) => (
                <div key={b.key} className={`bg-surface border border-border rounded-spa-lg px-3.5 py-3 ${b.count === 0 ? 'opacity-60' : ''}`}>
                  <small className="block text-caption-2-regular text-text-tertiary">{b.label}</small>
                  <b className="block font-data tabular-nums text-[17px] font-semibold mt-0.5">{num(b.amount)}</b>
                  <span className="text-caption-2-regular text-text-tertiary">{b.count === 0 ? 'none' : `${b.count} booking${b.count > 1 ? 's' : ''}`}</span>
                  <div className="h-1 rounded-full bg-black/6 mt-2 overflow-hidden"><i className="block h-full" style={{ width: `${b.share * 100}%`, background: b.color }} /></div>
                </div>
              ))}
            </div>
            {insightList}
          </>
        ) : null}
        definitions={DEFINITIONS}
        isFavourite={isFavourite} onToggleFav={onToggleFav}
        onExport={ready ? () => downloadCsv(`money-owed-${data.as_of}-${activeTab}.csv`, owedExportRows(data, activeTab, staffLabel)) : null}
      >
        {notice && <p role="status" className="rounded-spa border border-border bg-surface px-3 py-2 text-xs text-text-secondary">{notice}</p>}
        {loading && !data && <p className="py-12 text-center text-sm text-text-secondary">Loading…</p>}
        {error && !loading && <p className="py-12 text-center text-sm text-error">Couldn't load Money owed. Please try again.</p>}
        {empty && (
          <div className="border border-dashed border-border rounded-spa-lg bg-surface p-7 text-center text-sm text-text-secondary leading-relaxed">
            <b className="block text-text-primary mb-1">Nothing is owed</b>No completed booking or package has an unpaid balance{isOverall ? '' : ` at this ${wordBranch()}`}.
          </div>
        )}
        {ready && (
          <>
            {activeTab === 'settled' ? <SettledDueHistoryPanel branchId={branchId} /> : (
            <>
            <div className="bg-surface border border-border rounded-spa-lg overflow-x-auto">
              {activeTab === 'booking' && bookingTable()}
              {activeTab === 'customer' && customerTable()}
              {activeTab === 'branch' && branchTable()}
              {activeTab === 'staff' && staffTable()}
              {activeTab === 'responsible' && responsibleTable()}
            </div>
            <NeedsClosingSection branchId={branchId} collapsible therapistId={onlyTherapist} therapistName={params.get('tname') || ''} onShowAll={showAllTherapists} />
            </>
            )}
          </>
        )}
      </ReportFrame>
      {paying && (
        <PaymentModal
          lineEdit={{ onSaved: () => load() }}
          booking={{ bookingId: paying.id, booking_number: paying.ref, branchId: paying.branch_id, finalAmount: paying.total, amountPaid: paying.paid, service: paying.service, dueHolderName: paying.responsible || '' }}
          additionalBookings={others}
          onStale={refreshPaying}
          dueHolderSuggestions={suggestions}
          onConfirm={handleRecordPayment}
          savesProducts
          onClose={() => { setPaying(null); setOthers([]); }}
          isSubmitting={submitting}
        />
      )}
    </>
  );
};

export default MoneyOwedReport;
