import { canOpenArea } from 'services/roleAccess';
import { isReportView } from 'pages/branch-manager-dashboard/components/Reports/reportRegistry';
import { isSettingsView } from 'pages/branch-manager-dashboard/components/Settings/settingsRegistry';

const SALES_VIEWS = new Set(['sales-daily', 'sales-all', 'payments-all']); // ZNLY-476: money pages = report-level access
const STAFF_VIEWS = new Set(['therapists', 'therapists-inactive', 'therapists-positions', 'therapists-transfers', 'roster']);

// Which access area a `?view=` belongs to, or null (open to everyone who can reach the dashboard).
export const areaOfView = (view) => {
  if (isReportView(view) || SALES_VIEWS.has(view)) return 'reports';
  if (isSettingsView(view)) return 'settings';
  if (STAFF_VIEWS.has(view)) return 'staff';
  if (view === 'payroll') return 'payroll';
  return null;
};

// ZNLY-495: a restricted login (isRestricted(profile)) never opens Customers (its data is behind the masked views, the screen is hidden for them).
export const canOpenView = (role, view, roleAccess, restricted = false) => {
  if (restricted && view === 'customers') return false;
  const area = areaOfView(view);
  return !area || canOpenArea(role, area, roleAccess);
};
