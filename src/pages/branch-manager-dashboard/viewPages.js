import { preloadableLazy, lazyGroup } from 'lib/preloadableLazy';

// The manager dashboard's views, on demand (ZNLY-566). This file is in the entry chunk, so the URL can start the opened
// view's file together with the dashboard's, not after it. One file per area: fifty separate ones put 5 kB of file lists
// into the entry chunk. The dashboard picks its components out of these (file('ExportName')).
export const calendarFile = lazyGroup(() => import('pages/branch-manager-dashboard/components/calendar'));
export const bookingsFile = lazyGroup(() => import('pages/branch-manager-dashboard/components/BookingsViewPanel'));
export const customersFile = lazyGroup(() => import('pages/branch-manager-dashboard/components/CRM/CustomersPanel'));
export const homeFile = lazyGroup(() => import('pages/dashboard-home'));
export const settingsFile = lazyGroup(() => import('pages/branch-manager-dashboard/settingsViews'));
export const reportsFile = lazyGroup(() => import('pages/branch-manager-dashboard/reportsViews'));
export const salesFile = lazyGroup(() => import('pages/branch-manager-dashboard/salesViews'));
export const teamFile = lazyGroup(() => import('pages/branch-manager-dashboard/teamViews'));
export const outreachFile = lazyGroup(() => import('pages/branch-manager-dashboard/outreachViews'));
export const deskFile = lazyGroup(() => import('pages/branch-manager-dashboard/deskViews'));
export const AttendanceCalendarPage = preloadableLazy(() => import('pages/attendance-calendar'));

// Which ?view= needs which file. Listed here rather than pulling the report and settings registries into the entry chunk;
// viewPages.test.js fails if a registry gains a view that is missing.
export const VIEW_FILES = [
  [homeFile, 'dashboard'],
  [calendarFile, 'calendar'],
  [bookingsFile, 'bookings new-booking'],
  [customersFile, 'customers'],
  [settingsFile, 'settings infrastructure rooms services price-tiers locations categories payment-methods billing reward-catalog booking-settings calendar-settings closed-dates provider-profile attendance-settings notifications roles-access audit'],
  [reportsFile, 'all-reports business-health money-owed outstanding due-report performance reports service-revenue category-revenue payments-tips discounts referrals customer-referrals referral-wallet attendance-report attendance-calendar transfer-report'],
  [AttendanceCalendarPage, 'attendance-calendar'],
  [salesFile, 'sales-daily sales-all payments-all package-overview packages memberships membership-collection wallet-usage vouchers voucher-types voucher-activity products stock-history suppliers product-categories'],
  [teamFile, 'therapists therapists-inactive therapists-positions therapists-transfers roster attendance payroll'],
  [outreachFile, 'campaigns outreach-rules outreach-templates outreach-review outreach-log outreach-settings'],
  [deskFile, 'check-booking collect-payment new-membership new-voucher'],
];
export const preloadView = (view) => Promise.all(VIEW_FILES.filter(([, views]) => views.split(' ').includes(view)).map(([file]) => file.preload()));
