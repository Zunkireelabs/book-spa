import React, { Suspense, lazy, useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../../contexts/AuthContext';
import { useBranch } from '../../../../contexts/BranchContext';
import { viewerAccess } from '../../../../services/dataMasking';
import Icon from '../../../../components/AppIcon';
import InboxBookingPanel from '../../../inbox/InboxBookingPanel';
import { ListPageShell, useExportSlot, ExportButton, EmptyBlock } from '../Area/listKit';

// Sales & Finance (ZNLY-476): one header + area tabs over three lazy pages. Daily summary and All sales are the "sales" area; All payments is the "payments" area.
const SalesDailyPanel = lazy(() => import('./SalesDailyPanel'));
const SalesListPanel = lazy(() => import('./SalesListPanel'));
const PaymentsListPanel = lazy(() => import('./PaymentsListPanel'));

const PrintButton = ({ onClick }) => (
  <button type="button" onClick={onClick} className="h-8 px-3 rounded-md border border-border bg-white text-[13px] font-medium inline-flex items-center gap-1.5 hover:bg-[#FAFAF9]">
    <Icon name="Printer" size={14} />Print
  </button>
);

const TITLES = { 'sales-daily': 'Sales', 'sales-all': 'Sales', 'payments-all': 'Payments' };

const SalesPage = ({ view, branchId, readOnly = false }) => {
  const { profile } = useAuth();
  const { isOverall, branches } = useBranch();
  const canMoney = viewerAccess(profile).canViewPrices;
  const role = profile?.role;
  const { registerExport, runExport, exportReady } = useExportSlot();
  const [lead, setLead] = useState(' ');
  const [extra, setExtra] = useState(null); // { print, closeDay } the daily panel registers for the header buttons
  const [, setSp] = useSearchParams();
  const [bookingId, setBookingId] = useState(null);

  // The branches this screen reads: the selected one, or every branch of the org in Overall.
  const branchIds = useMemo(() => (isOverall ? branches.map((b) => b.id) : [branchId]).filter(Boolean), [isOverall, branches, branchId]);
  const onLead = useCallback((x) => setLead(x), []);
  // A voucher / package / membership row opens its own page with the panel open (?open=).
  const openPage = useCallback((target) => setSp({ view: target.view, open: target.id }), [setSp]);
  const openTarget = useCallback((t) => { if (t.type === 'booking') setBookingId(t.id); else if (t.type === 'page') openPage(t); }, [openPage]);

  const actions = (
    <>
      {view === 'sales-daily' && extra?.print && <PrintButton onClick={extra.print} />}
      <ExportButton onClick={runExport} disabled={!exportReady} />
      {view === 'sales-daily' && extra?.closeDay && !readOnly && ['manager', 'admin'].includes(role) && (
        <button type="button" onClick={extra.closeDay} className="h-8 px-3 rounded-md bg-primary text-white text-[13px] font-medium inline-flex items-center gap-1.5 hover:bg-primary/95">Close the day</button>
      )}
    </>
  );

  return (
    <ListPageShell view={view} title={TITLES[view] || 'Sales'} lead={lead} actions={canMoney ? actions : null}>
      {(stickyTop) => {
        if (!canMoney) return <EmptyBlock icon="Lock" title="You can't see money figures" hint='Ask an admin to turn on "Can view prices" for your login.' />;
        const props = { branchIds, branchId, isOverall, branches, stickyTop, registerExport, onLead, onOpen: openTarget, readOnly, role };
        return (
          <Suspense fallback={<div className="pt-6"><div className="h-24 rounded-lg bg-[#F1F1EF] animate-pulse" /></div>}>
            {view === 'sales-daily' && <SalesDailyPanel {...props} setExtra={setExtra} />}
            {view === 'sales-all' && <SalesListPanel {...props} />}
            {view === 'payments-all' && <PaymentsListPanel {...props} />}
            {bookingId && <InboxBookingPanel bookingId={bookingId} onClose={() => setBookingId(null)} onChanged={() => {}} />}
          </Suspense>
        );
      }}
    </ListPageShell>
  );
};

export default SalesPage;
