// Which page a URL opens, for fetching its files before it is drawn (ZNLY-566). Mirrors src/Routes.jsx.
// Staff pages only when a session is stored: a signed-out visitor downloads none of them.
const NO_HEAD_START = ['platform', 'preview', 'customer-booking-flow', 'booking-management-portal',
  'branch-staff-dashboard', 'branch-manager-dashboard', 'booking-details', 'booking-details-assignment-modal'];

export function routePage(pathname, signedIn) {
  if (pathname === '/login') return 'orgFinder';
  const [org, section, id] = pathname.split('/').filter(Boolean);
  if (!org) return signedIn ? 'dashboard' : null; // "/" is the installed app's start_url
  if (NO_HEAD_START.includes(org)) return null;
  if (!section || section === 'book') return 'book';
  if (section === 'login' || section === 'bill') return section;
  if (!signedIn) return null;
  if (section === 'customers') return id ? (pathname.endsWith('/messages') ? null : 'customer') : null;
  return { dashboard: 'dashboard', bookings: 'booking', staff: 'staff', services: 'service', inbox: 'inbox',
    messages: 'messages', assistant: 'assistant', 'attendance-calendar': 'attendance' }[section] || null;
}
