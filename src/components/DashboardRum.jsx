import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import ScreenReadyProbe from './ScreenReadyProbe';
import { rum, screenForView } from '../lib/rum';
import { isReportView } from '../pages/branch-manager-dashboard/components/Reports/reportRegistry';
import { isSettingsView } from '../pages/branch-manager-dashboard/components/Settings/settingsRegistry';

// ZNLY-457: speed monitoring for the dashboard, for BOTH shells (manager/admin and staff): one place, renders nothing.
// A change of ?view= is a new navigation, so screens measure from the switch; the first render is the page load (cold).
export default function DashboardRum({ defaultView }) {
  const [sp] = useSearchParams();
  const view = sp.get('view') || defaultView;
  const prev = useRef(view); // compared, not "first run": React StrictMode runs effects twice on mount
  useEffect(() => { if (prev.current !== view) { prev.current = view; rum.markNavigation(); } }, [view]);
  const screen = screenForView(view, { isReports: isReportView(view), isSettings: isSettingsView(view) });
  return <ScreenReadyProbe key={screen} screen={screen} />;
}
