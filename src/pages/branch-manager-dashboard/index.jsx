import Toast from 'components/ui/Toast';
import { announceBooking } from '../../utils/visitAnnounce';
import { nepalToday } from '../../utils/nepalTime';
import { nepalNow } from '../../utils/customerDirectory';
import { needsDayLockRecheck } from '../../utils/dayLockRecheck';
import { needsDiscountReload } from '../../utils/discountRecheck';
import React, { Suspense, useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams, Navigate } from 'react-router-dom';
import Icon from '../../components/AppIcon';
import Button from '../../components/ui/Button';
import { useAuth } from '../../contexts/AuthContext';
import { useLock } from '../../contexts/LockContext';
import { useBranch } from '../../contexts/BranchContext';
import AppShell from '../../components/ui/AppShell';
import { fetchTherapists, hasLockedBookings, fetchPendingDiscounts, getDashboardScreen } from '../../services/api';
import { formatNPR } from '../../services/bookingTransformers';
import { newBookingBellItem } from '../../lib/notificationRules';
import { usePendingApprovalsReload } from '../../hooks/usePendingApprovalsReload';
import { supabase } from '../../lib/supabase';
import { useNotifications } from '../../contexts/NotificationsContext';
import { useOrg } from '../../contexts/OrgContext';

// Import all components
import MetricsCard from './components/MetricsCard';
import TherapistUtilizationChart from './components/TherapistUtilizationChart';
import BookingPipelineChart from './components/BookingPipelineChart';
import RealtimeBookingFeed from './components/RealtimeBookingFeed';
import RevenueAnalyticsChart from './components/RevenueAnalyticsChart';
import RevenueCards from './components/RevenueCards';
import TipsSummaryCard from './components/TipsSummaryCard';
import TodayInsightsPanel from './components/TodayInsightsPanel';
import PeriodFilter from './components/PeriodFilter';
import { getTodayISO } from '../../utils/periodPresets';
import UtilizationPanel from './components/UtilizationPanel';
import RiskIndicatorsPanel from './components/RiskIndicatorsPanel';
import TopPerformersCard from './components/Performance/TopPerformersCard';
import StatusLegend from '../../components/ui/StatusLegend';
import PendingDiscountsPanel from './components/PendingDiscountsPanel';
import BranchPending from './components/Area/BranchPending';
import AreaTabs from './components/Area/AreaTabs';
import { getAreaForView, resolveAreaView, AREA_VIEW_ALIASES } from './components/Area/areaTabsRegistry';
import { isSettingsView } from './components/Settings/settingsRegistry';
import { isReportView } from './components/Reports/reportRegistry';
import ReportsPinGate from './components/Reports/ReportsPinGate';
import {
  calendarFile, bookingsFile, customersFile, homeFile, settingsFile, reportsFile, salesFile, teamFile, outreachFile, deskFile,
  AttendanceCalendarPage,
} from './viewPages';
import { prefetchFiles } from '../../lib/prefetchFiles';
import { rum } from '../../lib/rum';
import { canOpenView, areaOfView } from 'navigation/viewAccess';
import { useToast } from './components/Area/listKit';
import { MEMBERSHIP_ENABLED, CUSTOMER_REFERRALS_ENABLED, VOUCHER_ENABLED, OUTREACH_ENABLED, PRODUCTS_ENABLED, CAMPAIGNS_ENABLED } from '../../lib/featureFlags';
import { wordBranch, wordBranchCap } from '../../utils/industryTerms';
import { isRestricted } from '../../services/dataMasking';

// Each view's component, out of its area's file (viewPages.js).
const OperationalCalendar = calendarFile();
const BookingsViewPanel = bookingsFile();
const CustomersPanel = customersFile();
const DashboardHome = homeFile();
const [SettingsLayout, RoomManagementPanel, ServiceManagementPanel, CategoryManagementPanel, PaymentMethodsPanel, BookingSettingsPanel, CalendarSettingsPanel, ClosedDatesPanel, AttendanceSettingsPanel, ProviderProfilePanel, OnlineBookingCapacityPanel, AdvanceBookingWindowPanel, LocationsPanel, BillingSettingsPanel, PriceTiersPanel, NotificationSettingsContent, AuditPanel, RolesAccessPanel, RewardCatalogPanel] = ['SettingsLayout', 'RoomManagementPanel', 'ServiceManagementPanel', 'CategoryManagementPanel', 'PaymentMethodsPanel', 'BookingSettingsPanel', 'CalendarSettingsPanel', 'ClosedDatesPanel', 'AttendanceSettingsPanel', 'ProviderProfilePanel', 'OnlineBookingCapacityPanel', 'AdvanceBookingWindowPanel', 'LocationsPanel', 'BillingSettingsPanel', 'PriceTiersPanel', 'NotificationSettingsContent', 'AuditPanel', 'RolesAccessPanel', 'RewardCatalogPanel'].map(settingsFile);
const [ReportsLayout, TherapistPerformancePanel, DiscountsPanel, AttendanceReportPanel, TransferReportPanel, ReferralsReportPanel, CustomerReferralsReportPanel, ReferralWalletPanel, ServiceRevenueReportPanel, CategoryRevenueReportPanel] = ['ReportsLayout', 'TherapistPerformancePanel', 'DiscountsPanel', 'AttendanceReportPanel', 'TransferReportPanel', 'ReferralsReportPanel', 'CustomerReferralsReportPanel', 'ReferralWalletPanel', 'ServiceRevenueReportPanel', 'CategoryRevenueReportPanel'].map(reportsFile);
const [SalesPage, PackagesPage, MembershipsPage, VouchersPage, ProductsPage] = ['SalesPage', 'PackagesPage', 'MembershipsPage', 'VouchersPage', 'ProductsPage'].map(salesFile);
const [TherapistsPage, AttendancePanel, PayrollPanel] = ['TherapistsPage', 'AttendancePanel', 'PayrollPanel'].map(teamFile);
const [CampaignsPanel, RulesEditorPanel, TemplateEditorPanel, ReviewQueuePanel, MessageLogPanel, ProviderSettingsPanel] = ['CampaignsPanel', 'RulesEditorPanel', 'TemplateEditorPanel', 'ReviewQueuePanel', 'MessageLogPanel', 'ProviderSettingsPanel'].map(outreachFile);
const [CheckBookingPanel, CollectPaymentPanel, EnrollMemberPanel, NewVoucherPanel] = ['CheckBookingPanel', 'CollectPaymentPanel', 'EnrollMemberPanel', 'NewVoucherPanel'].map(deskFile);

// A view whose file is still on its way shows the spinner inside its layout, never a blank page (ZNLY-566).
const pending = (el) => <Suspense fallback={<BranchPending />}>{el}</Suspense>;

// Views that render org-wide data and therefore hide the branch switcher —
// see the comment at its render site for why each one qualifies.
const ORG_WIDE_VIEWS = new Set(['customers', 'transfer-report']);

const BranchManagerDashboard = () => {
  const { profile, user } = useAuth();
  // Gates the online-booking-limit panel: the cap only bites when customers DON'T pick a staff member (check_branch_online_capacity()
  // exempts bookings with a therapist_id). orgLoading matters because settings are null until the org loads.
  const { showStaffSelection, loading: orgLoading, orgId, orgSettings } = useOrg();
  const { notify: notifyAccess, toastNode: accessToast } = useToast();
  const { branchId, branchName, isOverall, branches = [], loading: branchLoading } = useBranch();
  const { items: persistentNotifs, openItem: openNotificationItem, markAllRead: markAllPersistentRead } = useNotifications();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [currentTime, setCurrentTime] = useState(new Date());
  const [period, setPeriodState] = useState(() => ({ key: 'daily', from: getTodayISO(), to: getTodayISO() }));
  const todayDateStr = getTodayISO();
  const setPeriod = setPeriodState;
  const viewMode = searchParams.get('view') || 'dashboard';
  // The most used views, once the opened screen has settled, so switching to them waits for nothing (ZNLY-566). The files
  // come by <link> first; only when all have arrived are they run, so that import() cannot fail. Running them early
  // matters: a view not yet run draws a spinner, which React then holds for 300 ms.
  useEffect(() => rum.whenSettled(() => [['calendar', calendarFile], ['bookings', bookingsFile], ['dashboard', homeFile], ['customers', customersFile]]
    .forEach(([key, file]) => prefetchFiles(key).then((ok) => ok && file.preload()))), []);
  const [dayLocked, setDayLocked] = useState(false); // any of today's bookings closed → the "This day is closed" banner
  const [loading, setLoading] = useState(true);
  const [newBookingNotification, setNewBookingNotification] = useState(null);
  const [actionSuccess, setActionSuccess] = useState(null);
  const showSuccess = (msg) => {
    setActionSuccess(msg);
    setTimeout(() => setActionSuccess(null), 3000);
  };
  const [notifications, setNotifications] = useState([]);
  const [discountNotifs, setDiscountNotifs] = useState([]);
  const [readDiscountIds, setReadDiscountIds] = useState(() => new Set());
  const [realtimeStatus, setRealtimeStatus] = useState('connecting'); // 'connecting' | 'connected' | 'disconnected' | 'idle' (no subscription, e.g. Overall)

  const managerData = {
    name: profile?.full_name || 'Manager',
    role: profile?.role === 'admin' ? 'Admin' : `${wordBranchCap()} Manager`,
    branch: branchName || profile?.branches?.name || '',
    avatar: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=150',
    email: profile?.email || ''
  };

  // The banner only needs a yes/no, so ask for exactly that (a head count), not the day's bookings with their joins.
  const loadDayLock = useCallback(async ({ silent = false } = {}) => {
    if (!branchId) return;
    if (!silent) setLoading(true); // a realtime re-check must not flash the banner away
    const today = nepalNow().today; // the spa's day (Nepal), not the UTC date, which is yesterday until 05:45
    const result = await hasLockedBookings(branchId, today);
    if (result.data != null) setDayLocked(result.data);
    if (!silent) setLoading(false);
  }, [branchId]);

  const loadDayLockRef = useRef(loadDayLock);
  loadDayLockRef.current = loadDayLock;
  useEffect(() => { loadDayLock(); }, [loadDayLock]);

  // Pending discount approvals routed to the current user → notification feed
  // ZNLY-544: on Overall the rows come from get_dashboard_screen (same rule, migration 473) with the Business view's arguments, so the two share ONE request.
  const overallIds = isOverall ? branches.map((b) => b.id).join(',') : '';
  const loadDiscountNotifs = useCallback(async ({ fresh = false } = {}) => {
    if (!branchId) { setDiscountNotifs([]); return; }
    let data;
    if (overallIds) {
      const res = await getDashboardScreen({ branchIds: overallIds.split(','), date: nepalNow().today, fresh });
      if (res.error) return; // keep the list on screen; the next trigger retries
      data = [...(res.data?.needs?.discounts || [])].reverse().map((r) => ({ // newest first, as the header always listed them
        bookingId: r.id, bookingNumber: r.booking_number, customerName: r.customer_name, discountAmount: Number(r.discount_amount),
        discountPercent: Number(r.base_amount) > 0 ? Math.round((Number(r.discount_amount) / Number(r.base_amount)) * 100) : 0,
        requestedByName: r.requester?.full_name || null,
      }));
    } else {
      if (isOverall) return; // Overall before the branch list has loaded
      ({ data } = await fetchPendingDiscounts(branchId));
    }
    setDiscountNotifs(
      (data || []).map((d) => ({
        id: `discount-${d.bookingId}`,
        type: 'discount',
        bookingId: d.bookingId,
        bookingNumber: d.bookingNumber,
        customerName: d.customerName,
        discountPercent: d.discountPercent,
        discountAmount: d.discountAmount,
        requestedByName: d.requestedByName,
        // ZNLY-555: the bell's own wording (as 'Big discount: 20% · Name'). No createdAt: no request time is stored, so no time text.
        title: `Discount request: ${d.discountPercent}%${d.customerName ? ` · ${d.customerName}` : ''}`,
        body: `${d.requestedByName ? `Asked by ${d.requestedByName.trim().split(' ')[0]}` : 'Asked'} on ${d.bookingNumber || 'a booking'} (${formatNPR(d.discountAmount)} off)`,
      }))
    );
  }, [branchId, isOverall, overallIds]);

  // ZNLY-526: no timer. The list reloads on mount / branch change, on 'pending-approvals-changed' (which the booking channel
  // below fires on a realtime discount change, so the dashboard panel and badge reload too) and when a hidden tab is shown again.
  usePendingApprovalsReload(loadDiscountNotifs);
  const shownDiscountIds = useRef(new Set());
  shownDiscountIds.current = new Set(discountNotifs.map((n) => n.bookingId));

  // Real-time subscription for booking changes
  useEffect(() => {
    // Overall is a read-only org-wide aggregate — no single branch to subscribe to. Nothing is
    // subscribed there, so report 'idle' (the header shows no status) rather than a stale 'disconnected'
    // left by the previous branch's channel closing.
    if (isOverall) { setRealtimeStatus('idle'); return; }
    if (!branchId) return;
    let active = true;
    setRealtimeStatus('connecting');

    // A burst of booking events (a group booking, a bulk update) re-checks the day lock once, not once per event.
    let lockTimer = null;
    const scheduleLockCheck = () => {
      clearTimeout(lockTimer);
      lockTimer = setTimeout(() => { if (active) loadDayLockRef.current?.({ silent: true }); }, 400);
    };
    let discountTimer = null;
    const scheduleDiscountReload = () => {
      clearTimeout(discountTimer);
      discountTimer = setTimeout(() => { if (active) window.dispatchEvent(new CustomEvent('pending-approvals-changed')); }, 400);
    };

    const handleRealtimeUpdate = (payload) => {
      // Small delay to ensure DB triggers (booking_number generation, end_time calculation) complete
      setTimeout(() => {
        if (needsDayLockRecheck(payload, nepalNow().today)) scheduleLockCheck(); // ZNLY-526: only an event on today (or a lock flip) can change today's banner
        if (needsDiscountReload(payload, shownDiscountIds.current)) scheduleDiscountReload();

        // Show notification for new bookings not for today
        if (payload.eventType === 'INSERT' && payload.new) {
          const newBooking = payload.new;
          // ZNLY-402: once per multi-service booking, and never for one that was rolled back (rows without a visit_id announce at once, as before).
          announceBooking(newBooking, async (id) => (await supabase.from('bookings').select('status').eq('id', id).maybeSingle()).data?.status, () => {
          const today = nepalToday();
          const isToday = newBooking.date === today;

          // Add every new booking to the header notification feed (deduped by id). Online bookings (created_by IS NULL) already
          // arrive as a persisted new_online_booking notification (migration-335), so they are not added a second time here.
          if (newBooking.created_by != null) setNotifications((prev) =>
            prev.some((n) => n.id === newBooking.id)
              ? prev
              : [newBookingBellItem(newBooking), ...prev].slice(0, 30)
          );

          // Online bookings (created_by IS NULL) get the NotificationsProvider pop-up card instead.
          if (!isToday && newBooking.date && newBooking.created_by != null && newBooking.created_by !== user?.id) { // not for a booking this user just made
            const bookingDate = new Date(newBooking.date);
            const formattedDate = bookingDate.toLocaleDateString('en-GB', {
              weekday: 'short',
              day: 'numeric',
              month: 'short'
            });
            setNewBookingNotification({
              message: `New booking received for ${formattedDate}`,
              customerName: newBooking.customer_name,
              date: newBooking.date,
              bookingNumber: newBooking.booking_number
            });

            // Auto-dismiss after 8 seconds
            setTimeout(() => setNewBookingNotification(null), 8000);
          }
          });
        }
      }, 150);
    };

    const channel = supabase
      .channel(`bookings-manager-${branchId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'bookings',
        filter: `branch_id=eq.${branchId}`
      }, handleRealtimeUpdate)
      .subscribe((status) => {
        // Ignore callbacks from a channel this effect has already torn down (its CLOSED must not read as offline).
        if (!active) return;
        if (status === 'SUBSCRIBED') {
          setRealtimeStatus('connected');
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setRealtimeStatus('disconnected');
        }
      });

    return () => { active = false; clearTimeout(lockTimer); clearTimeout(discountTimer); supabase.removeChannel(channel); };
  }, [branchId, isOverall]); // the channel is rebuilt only when the branch (its filter) changes

  // The old single Outreach page: its tabs are now URL tabs, so old links land on Rules.
  useEffect(() => {
    if (viewMode === 'outreach') navigate('?view=outreach-rules', { replace: true });
    // V23: the old "All vouchers" overview is now the Vouchers tab.
    if (viewMode === 'voucher-overview') navigate('?view=vouchers', { replace: true });
    // ZNLY-476: the old Day close report and the "Payments & tips" placeholder are now Sales > Daily summary and Finance > Payments.
    if (viewMode === 'reports') navigate('?view=sales-daily', { replace: true });
    if (viewMode === 'payments-tips') navigate('?view=payments-all', { replace: true });
    // An area id (?view=payments, ?view=sales) lands on that area's first tab.
    const first = AREA_VIEW_ALIASES[viewMode] ? viewMode : resolveAreaView(viewMode);
    if (first !== viewMode) navigate(`?view=${first}`, { replace: true });
  }, [viewMode, navigate]);

  // ZNLY-411: a page the owner took away from this role (or never gave it): back to the dashboard with a plain message.
  // Nothing of the page renders meanwhile (blockedView), also while the org settings are still loading.
  const blockedView = !canOpenView(profile?.role, viewMode, orgSettings?.role_access, isRestricted(profile));
  const accessPending = orgLoading && !!areaOfView(viewMode);
  useEffect(() => {
    if (!blockedView || orgLoading) return;
    notifyAccess("You don't have access to that page.");
    navigate('?view=dashboard', { replace: true });
  }, [blockedView, orgLoading, navigate, notifyAccess]);

  // Overall is read-only: redirect away from booking-creation / per-branch write views.
  useEffect(() => {
    const writeOnlyViews = ['new-booking', 'check-booking', 'attendance', 'rooms', 'services', 'categories'];
    if (isOverall && writeOnlyViews.includes(viewMode)) {
      navigate('?view=dashboard', { replace: true });
    }
  }, [isOverall, viewMode, navigate]);

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setPeriodState((prev) =>
      prev.key === 'daily' && prev.from === prev.to && prev.from !== todayDateStr
        ? { key: 'daily', from: todayDateStr, to: todayDateStr }
        : prev
    );
  }, [todayDateStr]);

  // Handle viewing a booking from the new booking notification
  const handleViewNewBooking = () => {
    setNewBookingNotification(null);
    navigate('?view=bookings');
  };

  // Header notification feed — pending approvals, decision updates, then new bookings
  const feedNotifications = [
    ...discountNotifs.map((n) => ({ ...n, read: readDiscountIds.has(n.id) })),
    ...persistentNotifs,
    ...notifications,
  ];
  const unreadNotifications = feedNotifications.filter((n) => !n.read).length;
  const markAllNotificationsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setReadDiscountIds(new Set(discountNotifs.map((n) => n.id)));
    markAllPersistentRead();
  };
  const handleNotificationClick = (n) => {
    if (n.type === 'discount') {
      setReadDiscountIds((prev) => new Set(prev).add(n.id));
      navigate(`?view=dashboard&highlight=${n.bookingId}`);
      return;
    }
    if (n.type === 'new_online_booking' || n.type === 'discount_approved' || n.type === 'discount_declined') {
      openNotificationItem(n); // marks read; opens the booking, or the Inbox when the booking is gone
      return;
    }
    setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
    navigate('?view=bookings');
  };

  // V36a: the old widget stack is retired; DashboardHome owns the dashboard (the widgets stay in the repo for Reports).
  // V36c: the Branch view carries its own Needs action (incl. pending discounts + the ?highlight= deep link).
  const renderDashboardView = () => <DashboardHome />;

  const renderCalendarView = () => (
    <OperationalCalendar branchId={branchId} />
  );

  // The Reports area: the layout frames each report; the panels themselves are unchanged and keep their own guards.
  const isReportsView = isReportView(viewMode);
  const renderReportView = (view) => {
    if (branchLoading) return <BranchPending />; // panels need the resolved branch
    switch (view) {
      case 'reports': return null; // redirected to Sales > Daily summary (ZNLY-476)
      case 'service-revenue': return <ServiceRevenueReportPanel branchId={branchId} />;
      case 'category-revenue': return <CategoryRevenueReportPanel branchId={branchId} />;
      case 'discounts': return <DiscountsPanel branchId={branchId} />;
      case 'performance': return <TherapistPerformancePanel branchId={branchId} />;
      case 'attendance-report': return <AttendanceReportPanel branchId={branchId} />;
      case 'attendance-calendar': return <AttendanceCalendarPage embedded />;
      case 'transfer-report': return <TransferReportPanel />;
      case 'referrals': return <ReferralsReportPanel branchId={branchId} />;
      case 'customer-referrals': return CUSTOMER_REFERRALS_ENABLED ? <CustomerReferralsReportPanel branchId={branchId} /> : null;
      case 'referral-wallet': return CUSTOMER_REFERRALS_ENABLED ? <ReferralWalletPanel branchId={branchId} /> : null;
      default: return null;
    }
  };

  // Tabbed areas (Bookings, Packages, plus flagged Memberships / Vouchers) and single pages (Therapists, Attendance, Payroll): each tab
  // is an existing view; the panels keep their own role / Overall guards.
  const areaForView = getAreaForView(viewMode);
  const renderAreaView = (view) => {
    if (branchLoading) return <BranchPending />; // panels need the resolved branch
    const salesReadOnly = profile?.role === 'admin_viewer'; // #411 access is view-only
    const salesViewer = ['manager', 'admin', 'admin_viewer'].includes(profile?.role); // #411: admin_viewer can open Packages / Memberships / Vouchers
    const frontDesk = ['manager', 'admin'].includes(profile?.role);
    // Panel is the second child so switching between the sell tabs doesn't remount (refetch + flash) the bookings list
    const withBookingsList = (overlay) => (<><BookingsViewPanel key="bookings-list" branchId={branchId} />{overlay}</>);
    const outreachAdmin = OUTREACH_ENABLED && profile?.role === 'admin';
    switch (view) {
      case 'bookings': return withBookingsList(null);
      case 'new-booking': return !isOverall ? withBookingsList(null) : null; // the New booking panel opens over the list (BookingsViewPanel reads ?view=new-booking)
      case 'check-booking': return !isOverall ? <CheckBookingPanel branchId={branchId} /> : null;
      // Front-desk tools (ZNLY-149): manager and admin sell and collect too; admin_viewer stays read-only.
      case 'collect-payment': return frontDesk && !isOverall ? <CollectPaymentPanel onSuccess={showSuccess} /> : null;
      case 'new-membership':
        return MEMBERSHIP_ENABLED && frontDesk && !isOverall ? withBookingsList(
          <EnrollMemberPanel
            onClose={() => setSearchParams({ view: 'bookings' })}
            onEnrolled={(id, info) => {
              setSearchParams({ view: 'bookings' });
              showSuccess(info.message || 'Membership created.');
            }}
          />,
        ) : null;
      case 'new-voucher':
        return VOUCHER_ENABLED && frontDesk && !isOverall ? withBookingsList(
          <NewVoucherPanel
            userRole={profile?.role}
            onClose={() => setSearchParams({ view: 'bookings' })}
            onIssued={() => {
              setSearchParams({ view: 'bookings' });
              showSuccess('Voucher issued.');
            }}
          />,
        ) : null;
      case 'therapists':
      case 'therapists-inactive':
      case 'therapists-positions':
      case 'therapists-transfers':
      case 'roster': return <TherapistsPage view={view} />;
      case 'attendance': return !isOverall ? <AttendancePanel branchId={branchId} /> : null;
      case 'payroll': return ['admin', 'admin_viewer'].includes(profile?.role) ? <PayrollPanel branchId={branchId} isOverall={isOverall} readOnly={profile?.role === 'admin_viewer'} /> : null;
      case 'package-overview':
      case 'packages': return salesViewer ? <PackagesPage view={view} branchId={branchId} readOnly={salesReadOnly} /> : null;
      case 'memberships':
      case 'membership-collection':
      case 'wallet-usage': return MEMBERSHIP_ENABLED && salesViewer ? <MembershipsPage view={view} branchId={branchId} readOnly={salesReadOnly} /> : null;
      case 'outreach-rules': return outreachAdmin ? <RulesEditorPanel /> : null;
      case 'outreach-templates': return outreachAdmin ? <TemplateEditorPanel /> : null;
      case 'outreach-review': return outreachAdmin ? <ReviewQueuePanel /> : null;
      case 'outreach-log': return outreachAdmin ? <MessageLogPanel /> : null;
      case 'outreach-settings': return outreachAdmin ? <ProviderSettingsPanel /> : null;
      case 'sales-daily':
      case 'sales-all':
      case 'payments-all': return salesViewer ? <SalesPage view={view} branchId={branchId} readOnly={salesReadOnly} /> : null;
      case 'vouchers':
      case 'voucher-types':
      case 'voucher-activity': return VOUCHER_ENABLED && salesViewer ? <VouchersPage view={view} branchId={branchId} readOnly={salesReadOnly} /> : null;
      case 'products':
      case 'stock-history':
      case 'suppliers':
      case 'product-categories': return PRODUCTS_ENABLED ? <ProductsPage view={view} readOnly={salesReadOnly} /> : null;
      default: return null;
    }
  };

  // The Settings area: same idea as Reports; the layout enforces role / Overall visibility.
  const isSettingsViewActive = isSettingsView(viewMode);
  const renderSettingView = (view) => {
    if (branchLoading) return <BranchPending />; // panels need the resolved branch
    switch (view) {
      case 'rooms': return <RoomManagementPanel branchId={branchId} />;
      case 'services': return <ServiceManagementPanel />;
      case 'categories': return <CategoryManagementPanel />;
      case 'roles-access': return <RolesAccessPanel />;
      case 'payment-methods': return <PaymentMethodsPanel />;
      case 'reward-catalog': return <RewardCatalogPanel />;
      case 'booking-settings': return (
        <div className="space-y-8">
          <BookingSettingsPanel />
          {!isOverall && !orgLoading ? (
            <>
              {!showStaffSelection && (
                <div className="border-t border-border pt-8"><OnlineBookingCapacityPanel branchId={branchId} /></div>
              )}
              <div className="border-t border-border pt-8"><AdvanceBookingWindowPanel branchId={branchId} /></div>
            </>
          ) : (
            <div className="border-t border-border pt-8 font-body text-sm text-text-secondary">
              Select a specific {wordBranch()} to configure the online booking limit and advance booking window.
            </div>
          )}
        </div>
      );
      case 'locations': return profile?.role === 'admin' ? <LocationsPanel orgId={orgId} /> : null;
      case 'billing': return profile?.role === 'admin' ? <BillingSettingsPanel /> : null;
      case 'price-tiers': return !isOverall && ['manager', 'admin', 'admin_viewer'].includes(profile?.role) ? <PriceTiersPanel readOnly={profile?.role === 'admin_viewer'} /> : null;
      case 'calendar-settings': return profile?.role === 'admin' ? <CalendarSettingsPanel /> : null;
      case 'attendance-settings': return !isOverall && ['admin', 'manager'].includes(profile?.role) ? <AttendanceSettingsPanel branchId={branchId} /> : null;
      case 'closed-dates': return !isOverall && profile?.role === 'admin' ? <ClosedDatesPanel branchId={branchId} /> : null;
      case 'provider-profile': return <ProviderProfilePanel />;
      case 'notifications': return <NotificationSettingsContent />;
      case 'audit': return <AuditPanel branchId={branchId} initialRecordId={searchParams.get('recordId') || ''} />;
      default: return null;
    }
  };

  return (
    <>
      <title>{`${wordBranchCap()} Manager Dashboard - Zennly`}</title>
      <meta name="description" content={`Comprehensive ${wordBranch()} management dashboard for Zennly managers with analytics, staff oversight, and operational controls.`} />

      <AppShell
        variant={viewMode === 'calendar' || isReportsView || isSettingsViewActive || areaForView ? 'fill' : 'page'}
        sidebar={{ userRole: 'manager', userName: managerData.name, branchName: managerData.branch }}
        header={{
          realtimeStatus,
          leftExtra: null, // the dashboard is always today, so no period picker
          notifications: feedNotifications,
          unreadCount: unreadNotifications,
          onMarkAllRead: markAllNotificationsRead,
          onItemClick: handleNotificationClick,
        }}
        banner={
          viewMode === 'dashboard' && !loading && dayLocked && (
            <div className="bg-amber-50 border-b border-amber-200 px-4 sm:px-6 lg:px-8 py-2">
              <div className="flex items-center space-x-2 text-amber-700">
                <Icon name="Lock" size={16} />
                <span className="font-body font-body-medium text-sm">
                  This day is closed. Financial records are locked.
                </span>
              </div>
            </div>
          )
        }
        floating={
          actionSuccess ? (
            <Toast tone="success" title={actionSuccess} onClose={() => setActionSuccess(null)} />
          ) : newBookingNotification && (
            <Toast tone="info" title={newBookingNotification.message}
              description={newBookingNotification.customerName ? `${newBookingNotification.customerName}${newBookingNotification.bookingNumber ? ` - ${newBookingNotification.bookingNumber}` : ''}` : undefined}
              action={{ label: 'View', onClick: handleViewNewBooking }} onClose={() => setNewBookingNotification(null)} />
          )
        }
      >
          {accessToast}
          {viewMode === 'dashboard' && pending(renderDashboardView())}
          {viewMode === 'calendar' && pending(renderCalendarView())}
          {!blockedView && !accessPending && isReportsView && <ReportsPinGate>{pending(<ReportsLayout view={viewMode} renderReport={(v) => pending(renderReportView(v))} />)}</ReportsPinGate>}
          {!blockedView && !accessPending && isSettingsViewActive && pending(<SettingsLayout view={viewMode} renderSetting={(v) => pending(renderSettingView(v))} />)}
          {!blockedView && !accessPending && areaForView && <AreaTabs area={areaForView} view={viewMode}>{pending(renderAreaView(viewMode))}</AreaTabs>}
          {viewMode === 'customers' && pending(branchLoading ? <BranchPending /> : <CustomersPanel branchId={branchId} readOnly={isOverall} />)}
          {CAMPAIGNS_ENABLED && viewMode === 'campaigns' && ['manager','admin'].includes(profile?.role) && pending(<CampaignsPanel />)}
      </AppShell>
    </>
  );
};

export default BranchManagerDashboard;
