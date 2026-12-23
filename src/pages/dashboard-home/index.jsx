import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from 'components/base/segmented-control/segmented-control';
import { useAuth } from '../../contexts/AuthContext';
import { useBranch, OVERALL_BRANCH_ID } from '../../contexts/BranchContext';
import { useIndustry } from '../../hooks/useIndustry';
import Icon from '../../components/AppIcon';
import { fetchDashboard, fetchSetupState, getDashboardScreen } from '../../services/api';
import BranchView from './BranchView';
import BusinessView from './BusinessView';
import FrontDeskView from './FrontDeskView';
import MyDayView from './MyDayView';
import { isNewTenant, setupSteps } from '../../lib/dashboardTenant';
import { useSearchParams } from 'react-router-dom';
import { nepalNow } from '../../utils/customerDirectory';
import { Card } from './dashKit';
import { VIEWS, availableViews, defaultView, dayPhase, readRememberedView, rememberView } from '../../lib/dashboardViews';
import { localizeBranch, wordBranch, wordBranches } from '../../utils/industryTerms';
import ScrollRow from '../../components/ui/ScrollRow';
import useScreenReady from 'hooks/useScreenReady';
import HeaderSlot from 'components/ui/HeaderSlot';
import BranchSwitcher from 'components/ui/BranchSwitcher';
import { useMediaQuery } from 'components/ui/BottomSheet';

const PHASES = [
  { key: 'prep', label: 'Prep', icon: 'Sun' },
  { key: 'live', label: 'Live', icon: 'Activity' },
  { key: 'close', label: 'Close', icon: 'Moon' },
];

// Block names per view and phase. V36c/d replace these placeholders with the real cards (mockup: dashboard-v2.html).
const BLOCKS = {
  business: { all: ['Business pulse', 'Branches today', 'Needs your decision', 'Insights'] },
  branch: {
    prep: ['Day brief', 'Roster and rooms', 'Today\'s first bookings', 'Needs you'],
    live: ['Today so far', 'Needs you now', 'Floor', 'Insights'],
    close: ['Day summary', 'Cash to reconcile', 'Open bookings', 'Tomorrow'],
  },
  frontdesk: { all: ['Who is here now', 'Next arrivals', 'Quick actions'] },
  myday: { all: ['My bookings today', 'My earnings today', 'My attendance'] },
};

const toMin = (t) => (t ? Number(String(t).slice(0, 2)) * 60 + Number(String(t).slice(3, 5)) : null);

const greetingFor = (hm) => {
  const h = Number(hm.slice(0, 2));
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
};

const dateLine = (today) =>
  new Date(`${today}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

const DashboardHome = ({ hasBookingsToday = false }) => {
  const { profile, user } = useAuth();
  const { branchId, branchName, branches = [], isOverall, switchBranch } = useBranch();
  const { staffLabel, staffLabelPlural, locationLabelPlural, enableRooms } = useIndustry();
  const [searchParams, setSearchParams] = useSearchParams();
  const highlight = searchParams.get('highlight'); // discount notifications deep-link to the Branch view's Needs action
  const role = profile?.role || 'staff';
  const userId = user?.id || profile?.id;
  const branchCount = role === 'admin' || role === 'admin_viewer' ? branches.length : 1;

  const [now, setNow] = useState(() => nepalNow());
  useEffect(() => {
    const id = setInterval(() => setNow(nepalNow()), 60000);
    return () => clearInterval(id);
  }, []);

  const views = availableViews({ role, branchCount });
  const [picked, setPicked] = useState(null);
  const view = highlight && views.includes('branch') && !isOverall ? 'branch' : !isOverall && picked && picked !== 'business' && views.includes(picked)
    ? picked
    : defaultView({ role, branchCount, isOverall, hasBookingsToday, remembered: readRememberedView(userId) });

  // Business is All branches: picking it switches the header branch to Overall; picking any other view while on Overall
  // switches to a concrete branch (the last one used, else the first).
  const lastBranchId = useRef(null);
  useEffect(() => { if (branchId && !isOverall) lastBranchId.current = branchId; }, [branchId, isOverall]);
  const pickView = (v) => {
    setPicked(v);
    rememberView(userId, v);
    if (v === 'business') {
      if (!isOverall) switchBranch(OVERALL_BRANCH_ID);
    } else if (isOverall) {
      const target = branches.find((b) => b.id === lastBranchId.current) || branches[0];
      if (target) switchBranch(target.id);
    }
  };

  // ZNLY-495: the branch hours and the first booking date come from get_dashboard_screen (one request; with the Needs when the Branch view is showing, which asks with the same
  // arguments, so the page and the view share that one request). Front desk / My day ask for the hours and the date only.
  const [hours, setHours] = useState(null);
  const [firstBooking, setFirstBooking] = useState(undefined); // undefined = not read yet; null = no booking yet
  useEffect(() => {
    if (!branchId || isOverall) { setHours(null); setFirstBooking(undefined); return undefined; }
    let cancelled = false;
    getDashboardScreen({ branchIds: [branchId], date: now.today, withNeeds: view === 'branch' }).then(({ data }) => {
      if (cancelled || !data) return;
      setHours(data.hours ? { open: data.hours.open_time, close: data.hours.close_time } : null);
      setFirstBooking(data.first_booking_date || null);
    });
    return () => { cancelled = true; };
  }, [branchId, isOverall, view, now.today]);

  const [dash, setDash] = useState(null);
  const [dashError, setDashError] = useState(false);
  useScreenReady('dashboard', { data: dash, error: dashError }); // ZNLY-515: the view's cards have their data (or the error card)
  const loadDash = useCallback(async () => {
    const ids = isOverall ? branches.map((b) => b.id) : [branchId];
    if (!ids.length || !ids[0]) { setDash(null); setDashError(false); return; }
    const { data, error } = await fetchDashboard({ branchIds: ids });
    setDashError(!!error);
    if (!error) setDash(data); // a failed refresh keeps the last good data under the error notice
  }, [branchId, isOverall, branches]);
  useEffect(() => { loadDash(); }, [loadDash]);
  // First load: no data yet and no error. Every view shows placeholders, never zeros or a "nothing left" tick.
  const dashLoading = !dash && !dashError && (isOverall ? branches.length > 0 : !!branchId);
  useEffect(() => {
    const id = setInterval(loadDash, 60000);
    window.addEventListener('pending-approvals-changed', loadDash);
    return () => { clearInterval(id); window.removeEventListener('pending-approvals-changed', loadDash); };
  }, [loadDash]);

  // New tenant (under two weeks of bookings): the Branch view shows a setup checklist and "—" instead of comparisons.
  const [setupState, setSetupState] = useState(null);
  useEffect(() => {
    if (!branchId || isOverall || firstBooking === undefined) { setSetupState(null); return undefined; }
    let cancelled = false;
    fetchSetupState({ branchId, today: now.today, firstBookingDate: firstBooking }).then(({ data }) => { if (!cancelled) setSetupState(data); });
    return () => { cancelled = true; };
  }, [branchId, isOverall, firstBooking]);
  const newTenant = !!setupState && isNewTenant(setupState.firstBookingDate, now.today);
  const setup = setupState?.counts ? setupSteps(setupState.counts, { staffLabel, roomLabel: locationLabelPlural || 'Rooms', enableRooms }) : null;
  const nowMin = Number(now.hm.slice(0, 2)) * 60 + Number(now.hm.slice(3, 5));
  const openBranch = (id, discountId = null) => {
    switchBranch(id);
    setPicked('branch');
    if (discountId) setSearchParams({ highlight: discountId });
  };

  const autoPhase = dayPhase(now.hm, hours || {});
  const [manualPhase, setManualPhase] = useState(null); // a manual pick lasts for the session
  const phase = manualPhase || autoPhase;

  const blocks = useMemo(() => {
    const set = BLOCKS[view];
    return set.all || set[phase];
  }, [view, phase]);

  const firstName = (profile?.full_name || '').split(' ')[0];
  const showPhases = view === 'branch' || view === 'business';
  const scope = isOverall ? `${branches.length} ${(branches.length === 1 ? wordBranch() : wordBranches())}` : branchName;

  const desktop = useMediaQuery('(min-width: 1024px)');
  const wide = useMediaQuery('(min-width: 1280px)'); // from here the header row alone carries the date, so no empty header block is left to add a gap
  const viewSwitch = views.length > 1 && (
    <SegmentedControl aria-label="Dashboard view" className="self-center max-lg:flex max-lg:w-full" selectedKeys={[view]} onSelectionChange={(k) => { const v = [...k][0]; if (v) pickView(v); }}>
      {views.map((v) => <SegmentedControlItem key={v} id={v} className="max-lg:flex-1">{localizeBranch(VIEWS[v])}</SegmentedControlItem>)}
    </SegmentedControl>
  );
  const phaseSwitch = showPhases && (
    <SegmentedControl aria-label="Part of the day" className="max-lg:flex max-lg:w-full" selectedKeys={[phase]} onSelectionChange={(k) => { const v = [...k][0]; if (v) setManualPhase(String(v)); }}>
      {PHASES.map((p) => (
        <SegmentedControlItem key={p.key} id={p.key} className="max-lg:flex-1"><span className="inline-flex items-center gap-1.5"><Icon name={p.icon} size={15} />{p.label}{phase === p.key && <i className="w-1.5 h-1.5 rounded-full bg-success" />}</span></SegmentedControlItem>
      ))}
    </SegmentedControl>
  );

  const slotRow = (
  <HeaderSlot>
    <div className="flex items-center! gap-3 min-w-0">
      <h1 className="text-title-2-medium text-text-primary shrink-0">
        {greetingFor(now.hm)}{firstName ? `, ${firstName}` : ''}
      </h1>
      <span className="hidden xl:flex items-center min-w-0 text-body-regular text-text-secondary"><span className="shrink-0">{dateLine(now.today)} ·&nbsp;</span><BranchSwitcher /></span>
      {desktop && <div className="ml-3 shrink-0">{viewSwitch}</div>}
      {desktop && <div className="ml-auto flex items-center gap-3 shrink-0">{phaseSwitch}</div>}
    </div>
  </HeaderSlot>
  );

  return (
    <div className="space-y-3 sm:space-y-4">
      {wide ? slotRow : (
      <header className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div>
          {slotRow}
          <p className="text-body-regular text-text-secondary xl:hidden">{dateLine(now.today)}{scope ? ` · ${scope}` : ''}</p>
        </div>
        {!desktop && viewSwitch}
        {!desktop && showPhases && <ScrollRow gap="gap-4" wrapperClassName="max-lg:w-full sm:ml-auto self-center">{phaseSwitch}</ScrollRow>}
      </header>
      )}

      {dashLoading ? (
        <div className="space-y-3 sm:space-y-4" aria-busy="true">
          <div className="bg-surface border border-border rounded-2xl px-4 py-3 text-body-regular text-text-tertiary animate-pulse">Loading today…</div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
            <Card title="Today" loading />
            <Card title="Needs action" loading />
          </div>
        </div>
      ) : view === 'business' && isOverall ? (
        <BusinessView
          data={dash} dataError={dashError} branchIds={branches.map((b) => b.id)} today={now.today}
          role={role} onOpenBranch={openBranch} onReload={loadDash}
        />
      ) : view === 'frontdesk' && !isOverall ? (
        <FrontDeskView data={dash} dataError={dashError} branchId={branchId} today={now.today} nowMin={nowMin} role={role} staffLabel={staffLabel} onReload={loadDash} />
      ) : view === 'myday' && !isOverall ? (
        <MyDayView data={dash} dataError={dashError} branchId={branchId} today={now.today} nowHm={now.hm} role={role} staffLabelPlural={staffLabelPlural} onReload={loadDash} />
      ) : view === 'branch' && !isOverall ? (
        <BranchView
          phase={phase} data={dash} dataError={dashError} nowMin={nowMin} today={now.today} newTenant={newTenant} setup={setup}
          hours={hours ? { open: toMin(hours.open), close: toMin(hours.close) } : null}
          branchId={branchId} role={role} staffLabel={staffLabel} staffLabelPlural={staffLabelPlural} highlight={highlight} onReload={loadDash}
          nowHm={now.hm} onOpenMyDay={() => pickView('myday')}
        />
      ) : (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
        {blocks.map((name) => (
          <div key={name} className="bg-surface rounded-2xl border border-border p-4 min-h-[120px]">
            <div className="text-sm font-medium text-gray-900">{name}</div>
            <div className="text-xs text-gray-400 mt-1">Coming in the next step</div>
          </div>
        ))}
      </div>
      )}
    </div>
  );
};

export default DashboardHome;
