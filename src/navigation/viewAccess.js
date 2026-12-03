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

export const canOpenView = (role, view, roleAccess) => {
  const area = areaOfView(view);
  return !area || canOpenArea(role, area, roleAccess);
};
