import React, { lazy, Suspense, useEffect } from "react";
import { preloadableLazy } from "lib/preloadableLazy";
import { hasStoredSession } from "lib/session";
import { routePage } from "lib/routePage";
// Keeps the snow wrapper in the entry chunk: as its own file, a failed download would take the page down (ZNLY-566).
import 'components/ui/ChristmasSnowLayer';
import { DirtyGuardProvider } from "contexts/DirtyGuardContext";
import { BrowserRouter, Routes as RouterRoutes, Route, useLocation, useParams, Navigate } from "react-router-dom";
import ScrollToTop from "components/ScrollToTop";
import VersionBanner from "components/ui/VersionBanner";
import ErrorBoundary from "components/ErrorBoundary";
import ProtectedRoute, { LoadingScreen } from "components/ProtectedRoute";
import { NotificationsProvider } from "contexts/NotificationsContext";
import ScreenReadyProbe from "components/ScreenReadyProbe";
import DashboardRum from "components/DashboardRum";
import { TenantProvider } from "contexts/TenantContext";
import { useAuth } from "contexts/AuthContext";
import { PlatformAuthProvider } from 'contexts/PlatformAuthContext';
import ProtectedPlatformRoute from 'components/ProtectedPlatformRoute';
import { AttendanceCalendarPage, preloadView } from "pages/branch-manager-dashboard/viewPages";
import { PLATFORM_ADMIN_ENABLED } from 'lib/featureFlags';

// Route components are lazy-loaded so a visitor only downloads the page they
// asked for. Before this, all 20 pages were static imports, so Vite emitted a
// single 4.19 MB chunk (986 kB gzipped) and a customer opening /:orgSlug/book
// paid for the manager dashboard, payroll panel, charts and the XLSX exporter
// before anything rendered. See docs/planning/perf-audit-2026-11-12.html.
const CustomerBookingFlowV2 = preloadableLazy(() => import("pages/customer-booking-flow-v2"));
const StaffLoginAuthentication = preloadableLazy(() => import("pages/login"));
const BranchStaffDashboard = preloadableLazy(() => import("pages/branch-staff-dashboard"));
const PublicBill = preloadableLazy(() => import("pages/public-bill"));
const BookingDetailsAssignmentModal = preloadableLazy(() => import("pages/booking-details-assignment-modal"));
const StaffDetailPage = preloadableLazy(() => import("pages/staff-detail"));
const LocationDetailPage = lazy(() => import("pages/location-detail"));
const ServiceDetailPage = preloadableLazy(() => import("pages/service-detail"));
const CustomerDetailPage = preloadableLazy(() => import("pages/customer-detail"));
const StaffProfilePreview = import.meta.env.DEV ? lazy(() => import("pages/preview/StaffProfilePreview")) : null; // dev-only look, sample data
const CustomerProfilePreview = import.meta.env.DEV ? lazy(() => import("pages/preview/CustomerProfilePreview")) : null; // dev-only look, sample data
const CustomerSentMessagesPage = lazy(() => import("pages/customer-sent-messages"));
// The dashboard is drawn only once the opened view's file is in too: the two download side by side, and no spinner in between.
let openedView = null;
const BranchManagerDashboard = preloadableLazy(() => Promise.all([import("pages/branch-manager-dashboard"), openedView]).then(([page]) => page));
const OrgFinder = preloadableLazy(() => import("pages/org-finder"));
const CustomerOrgFinder = lazy(() => import("pages/customer-org-finder"));
const CustomerLoginAuthentication = lazy(() => import("pages/customer-login"));
const CustomerSignup = lazy(() => import("pages/customer-signup"));
const CustomerAccount = lazy(() => import("pages/customer-account"));
const InboxPage = preloadableLazy(() => import("pages/inbox"));
const MessagesPage = preloadableLazy(() => import("pages/messages"));
const AssistantPage = preloadableLazy(() => import("pages/assistant"));
const NotFound = lazy(() => import("pages/NotFound"));
const PlatformLogin = lazy(() => import("pages/platform/PlatformLogin"));
const PlatformDashboard = lazy(() => import("pages/platform/PlatformDashboard"));
const PlatformOrgDetail = lazy(() => import("pages/platform/PlatformOrgDetail"));
const PlatformNotices = lazy(() => import("pages/platform/PlatformNotices"));

// The opened page's files are asked for straight from the URL, alongside the session check, so they are usually there
// before the page is first drawn (ZNLY-566).
const DASHBOARD_KIND = 'zn_dashboard_kind'; // which dashboard this browser last showed
const PAGES = {
  orgFinder: OrgFinder, login: StaffLoginAuthentication, book: CustomerBookingFlowV2, bill: PublicBill,
  booking: BookingDetailsAssignmentModal, staff: StaffDetailPage, service: ServiceDetailPage, customer: CustomerDetailPage,
  inbox: InboxPage, messages: MessagesPage, assistant: AssistantPage, attendance: AttendanceCalendarPage,
};
try {
  const name = routePage(window.location.pathname, hasStoredSession());
  const kind = name === 'dashboard' && localStorage.getItem(DASHBOARD_KIND);
  const page = kind ? { staff: BranchStaffDashboard, manager: BranchManagerDashboard }[kind] : PAGES[name];
  if (name === 'dashboard' && kind !== 'staff') openedView = preloadView(new URLSearchParams(window.location.search).get('view') || 'dashboard');
  page?.preload();
} catch { /* storage blocked: the page loads when it is drawn, as before */ }

// Wrapper component that provides tenant context
const TenantWrapper = ({ children }) => (
  <TenantProvider>
    {children}
  </TenantProvider>
);

// Root + legacy dashboard URLs → the user's org-scoped dashboard (or /login when signed out)
const LegacyDashboardRedirect = () => {
  const { user, profile, loading } = useAuth();

  if (loading) {
    return <LoadingScreen />;
  }

  // Not logged in - redirect to org finder
  if (!user || !profile) {
    return <Navigate to="/login" replace />;
  }

  // Get org slug from profile
  const orgSlug = profile?.organizations?.slug;
  if (!orgSlug) {
    // No org slug found - something is wrong, go to org finder
    return <Navigate to="/login" replace />;
  }

  // Redirect to org-scoped dashboard
  return <Navigate to={`/${orgSlug}/dashboard`} replace />;
};

// Unified Dashboard - renders appropriate dashboard based on role
const UnifiedDashboard = () => {
  const { profile } = useAuth();
  const isManagerOrAdmin = ['manager', 'admin', 'admin_viewer'].includes(profile?.role);
  useEffect(() => {
    try { localStorage.setItem(DASHBOARD_KIND, isManagerOrAdmin ? 'manager' : 'staff'); } catch { /* private mode */ }
  }, [isManagerOrAdmin]);

  return (
    <>
      <DashboardRum defaultView={isManagerOrAdmin ? 'dashboard' : 'calendar'} />
      {isManagerOrAdmin ? <BranchManagerDashboard /> : <BranchStaffDashboard />}
    </>
  );
};

const AppRoutes = () => {
  const location = useLocation();
  return (
      <ErrorBoundary key={location.pathname}>
      <ScrollToTop />
      <Suspense fallback={<LoadingScreen />}>
      <RouterRoutes>
        {/* ZNLY-488: root opens the app (own dashboard, or /login), never the website: also the ErrorBoundary "Back" and the installed app's start_url */}
        <Route path="/" element={<LegacyDashboardRedirect />} />

        {/* ==================== ORG-SCOPED STAFF ROUTES ==================== */}

        {/* The customer's bill link: public, no login (ZNLY-410) */}
        <Route path="/:orgSlug/bill/:token" element={<PublicBill />} />

        {/* Org-scoped login */}
        <Route path="/:orgSlug/login" element={
          <TenantWrapper>
            <StaffLoginAuthentication />
          </TenantWrapper>
        } />

        {/* Org-scoped unified dashboard (role determines view) */}
        <Route path="/:orgSlug/dashboard" element={
          <ProtectedRoute allowedRoles={['staff', 'manager', 'admin', 'admin_viewer']}>
            <UnifiedDashboard />
          </ProtectedRoute>
        } />

        <Route path="/:orgSlug/inbox" element={
          <ProtectedRoute allowedRoles={['staff', 'manager', 'admin', 'admin_viewer']}>
            <InboxPage />
          </ProtectedRoute>
        } />

        <Route path="/:orgSlug/messages" element={
          <ProtectedRoute allowedRoles={['staff', 'manager', 'admin', 'admin_viewer']}>
            <MessagesPage />
          </ProtectedRoute>
        } />

        <Route path="/:orgSlug/assistant" element={
          <ProtectedRoute allowedRoles={['staff', 'manager', 'admin', 'admin_viewer']}>
            <AssistantPage />
          </ProtectedRoute>
        } />

        {/* Attendance calendar — dedicated full-page grid view */}
        <Route path="/:orgSlug/attendance-calendar" element={
          <ProtectedRoute area="reports" allowedRoles={['manager', 'admin', 'admin_viewer']}>
            <AttendanceCalendarPage />
          </ProtectedRoute>
        } />

        {/* Org-scoped booking details */}
        <Route path="/:orgSlug/bookings/:bookingId" element={
          <ProtectedRoute allowedRoles={['staff', 'manager', 'admin', 'admin_viewer']}>
            <BookingDetailsAssignmentModal />
          </ProtectedRoute>
        } />

        {/* Org-scoped staff detail (add/edit) — one page handles both flows,
            :staffId present = edit, absent (/staff/new) = create */}
        <Route path="/:orgSlug/staff/new" element={
          <ProtectedRoute area="staff" allowedRoles={['manager', 'admin']}>
            <StaffDetailPage />
          </ProtectedRoute>
        } />
        <Route path="/:orgSlug/staff/:staffId" element={
          <ProtectedRoute area="staff" allowedRoles={['manager', 'admin', 'admin_viewer']}>
            <ScreenReadyProbe screen="staff_profile" />
            <StaffDetailPage />
          </ProtectedRoute>
        } />

        {/* Org-scoped location detail (add/edit) — same one-page-handles-both-flows
            pattern as staff/service detail above: :branchId present = edit, absent
            (/locations/new) = create. Admin-only (no manager/admin_viewer — Locations
            manages branches org-wide, unlike per-branch staff/service writes). */}
        <Route path="/:orgSlug/locations/new" element={
          <ProtectedRoute allowedRoles={['admin']}>
            <NewLocationRedirect />
          </ProtectedRoute>
        } />
        <Route path="/:orgSlug/locations/:branchId" element={
          <ProtectedRoute allowedRoles={['admin']}>
            <LocationDetailPage />
          </ProtectedRoute>
        } />

        {/* Org-scoped service detail (add/edit) — same one-page-handles-both-flows
            pattern as staff detail above: :serviceId present = edit, absent
            (/services/new) = create. */}
        <Route path="/:orgSlug/services/new" element={
          <ProtectedRoute area="settings" allowedRoles={['manager', 'admin']}>
            <NewServiceRedirect />
          </ProtectedRoute>
        } />
        <Route path="/:orgSlug/services/:serviceId" element={
          <ProtectedRoute area="settings" allowedRoles={['manager', 'admin']}>
            <ServiceDetailPage />
          </ProtectedRoute>
        } />

        {CustomerProfilePreview && <Route path="/preview/customer-profile" element={<CustomerProfilePreview />} />}
        {StaffProfilePreview && <Route path="/preview/staff-profile" element={<StaffProfilePreview />} />}

        {/* Org-scoped customer detail */}
        <Route path="/:orgSlug/customers/:customerId" element={
          <ProtectedRoute allowedRoles={['staff', 'manager', 'admin', 'admin_viewer']}>
            <ScreenReadyProbe screen="customer_profile" />
            <CustomerDetailPage />
          </ProtectedRoute>
        } />

        <Route path="/:orgSlug/customers/:customerId/messages" element={
          <ProtectedRoute allowedRoles={['staff', 'manager', 'admin', 'admin_viewer']}>
            <CustomerSentMessagesPage />
          </ProtectedRoute>
        } />

        {/* ==================== PLATFORM ADMIN ROUTES (flag-gated) ==================== */}
        {PLATFORM_ADMIN_ENABLED && (
          <>
            <Route path="/platform/login" element={
              <PlatformAuthProvider><PlatformLogin /></PlatformAuthProvider>
            } />
            <Route path="/platform/dashboard" element={
              <PlatformAuthProvider>
                <ProtectedPlatformRoute><PlatformDashboard /></ProtectedPlatformRoute>
              </PlatformAuthProvider>
            } />
            <Route path="/platform/notices" element={
              <PlatformAuthProvider>
                <ProtectedPlatformRoute><PlatformNotices /></ProtectedPlatformRoute>
              </PlatformAuthProvider>
            } />
            <Route path="/platform/dashboard/:orgId" element={
              <PlatformAuthProvider>
                <ProtectedPlatformRoute><PlatformOrgDetail /></ProtectedPlatformRoute>
              </PlatformAuthProvider>
            } />
          </>
        )}

        {/* ==================== LEGACY STAFF ROUTES (REDIRECTS) ==================== */}

        {/* Legacy /login - shows org finder for non-logged-in, redirects logged-in users */}
        <Route path="/login" element={<OrgFinder />} />

        {/* Legacy staff dashboard - redirect to org-scoped URL */}
        <Route path="/branch-staff-dashboard" element={<LegacyDashboardRedirect />} />

        {/* Legacy manager dashboard - redirect to org-scoped URL */}
        <Route path="/branch-manager-dashboard" element={<LegacyDashboardRedirect />} />

        {/* Legacy booking details modal (no booking ID) - redirect to dashboard */}
        <Route path="/booking-details-assignment-modal" element={<LegacyDashboardRedirect />} />

        {/* Legacy booking details with ID - redirect to org-scoped URL */}
        <Route path="/booking-details/:bookingId" element={<LegacyBookingRedirect />} />

        {/* ==================== CUSTOMER-FACING ROUTES ==================== */}

        {/* Customer booking flow — v2 (side-by-side service + booking panel) is now the
            live default; v1 (pages/customer-booking-flow) stays in the repo, unrouted, in
            case of a fast rollback. */}
        <Route path="/:orgSlug/book" element={<TenantWrapper><CustomerBookingFlowV2 /></TenantWrapper>} />
        <Route path="/:orgSlug/manage" element={<ManageRedirect />} />

        {/* Customer login / signup / account */}
        <Route path="/:orgSlug/customer-login" element={<TenantWrapper><div className="zn-buttons contents"><CustomerLoginAuthentication /></div></TenantWrapper>} />
        <Route path="/:orgSlug/signup" element={<TenantWrapper><div className="zn-buttons contents"><CustomerSignup /></div></TenantWrapper>} />
        <Route path="/:orgSlug/account" element={<TenantWrapper><div className="zn-buttons contents"><CustomerAccount /></div></TenantWrapper>} />

        {/* Legacy customer routes — predate multi-tenancy, no single default org to
            assume anymore (multiple orgs are live in production). Send to a
            customer-facing org picker instead of a hardcoded tenant. */}
        <Route path="/customer-booking-flow" element={<CustomerOrgFinder />} />
        <Route path="/booking-management-portal" element={<CustomerOrgFinder />} />

        {/* ==================== CATCH-ALL ==================== */}

        {/* Org slug without explicit path - treat as customer booking (existing behavior) */}
        <Route path="/:orgSlug" element={<TenantWrapper><CustomerBookingFlowV2 /></TenantWrapper>} />

        <Route path="*" element={<NotFound />} />
      </RouterRoutes>
      </Suspense>
      </ErrorBoundary>
  );
};

// Booking self-service search moved to staff-only "Check Booking" — send anyone
// still hitting the old public /:orgSlug/manage URL back to the booking flow.
const ManageRedirect = () => {
  const { orgSlug } = useParams();
  return <Navigate to={`/${orgSlug}/book`} replace />;
};

// Legacy booking redirect - redirects old /booking-details/:bookingId to org-scoped URL
const LegacyBookingRedirect = () => {
  const { user, profile, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <LoadingScreen />;
  }

  // Not logged in - redirect to org finder
  if (!user || !profile) {
    return <Navigate to="/login" replace />;
  }

  // Get org slug from profile
  const orgSlug = profile?.organizations?.slug;
  if (!orgSlug) {
    return <Navigate to="/login" replace />;
  }

  // Extract booking ID from path
  const bookingId = location.pathname.split('/').pop();

  // Redirect to org-scoped booking details
  return <Navigate to={`/${orgSlug}/bookings/${bookingId}`} replace />;
};

// Add location is a drawer over the Locations list now; this keeps old links working.
const NewLocationRedirect = () => <Navigate to={`/${useParams().orgSlug}/dashboard?view=locations&add=1`} replace />;

const NewServiceRedirect = () => <Navigate to={`/${useParams().orgSlug}/dashboard?view=services&add=1`} replace />;

const Routes = () => (
  <BrowserRouter>
    <DirtyGuardProvider>
      <VersionBanner />
      <NotificationsProvider>
        <AppRoutes />
      </NotificationsProvider>
    </DirtyGuardProvider>
  </BrowserRouter>
);

export default Routes;
