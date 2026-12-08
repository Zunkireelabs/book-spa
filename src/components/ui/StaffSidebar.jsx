import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import Icon from '../AppIcon';
import BrandMark from './BrandMark';
import zennlyIcon from 'assets/brand/zennly-icon.png';
import { useAuth } from 'contexts/AuthContext';
import { useLock } from 'contexts/LockContext';
import { useBranch } from 'contexts/BranchContext';
import { useIndustry } from 'hooks/useIndustry';
import { useOrg } from 'contexts/OrgContext';
import { useAutoRefresh } from 'hooks/useAutoRefresh';
import { fetchPendingApprovalCount } from 'services/api';
import { useOptionalCommandPalette, SHORTCUT_LABEL } from 'components/CommandPalette/useCommandPalette';
import { getNav, navPath } from 'navigation/navRegistry';
import { resolveActiveNav } from 'navigation/navActive';
import { useNotifications } from 'contexts/NotificationsContext';
import { pinHint } from './pinHint';
import Tooltip from './Tooltip';
import ProfileMenu from './ProfileMenu';
import { AppSidebar } from '@/components/application/dashboard/dashboard-sidebar';
import { useSidebarCollapsed } from 'hooks/useSidebarCollapsed';
import { isRestricted } from 'services/dataMasking';
import AssistantChatsTab from './AIAssistant/AssistantChatsTab';

let pendingRead = { key: '', at: 0, count: 0 }; // the approval badge's last read, per branch (see loadPendingApprovals); module scope: the sidebar remounts when the route changes layout
// ZNLY-530: one number each. A screen change reuses a count under 2 min old; the poll reads every 2 min (skipped while the tab is hidden);
// a new request (realtime notification) or any approve / decline fires 'pending-approvals-changed', which always reads.
export const APPROVALS_REUSE_MS = 120000;
export const APPROVALS_POLL_MS = 120000;

const StaffSidebar = ({ userRole: propRole, userName: propName, branchName: propBranch }) => {
  const location = useLocation();
  const { orgSlug: urlOrgSlug } = useParams();
  const { profile, signOut } = useAuth();
  const { lock, hasPin } = useLock();
  const canLock = hasPin === true;
  const { branchName: contextBranchName, branchId, isOverall } = useBranch();
  const [pendingApprovals, setPendingApprovals] = useState(() => pendingRead.count); // a remount shows the kept count, not 0, until it is re-read
  const { unreadCount: inboxUnread } = useNotifications();
  const { staffLabelPlural, productLabel } = useIndustry();
  const palette = useOptionalCommandPalette();
  const openPalette = palette?.openPalette;
  // Shared across pages (hooks/useSidebarCollapsed); the arrow below is the only thing that changes it.
  const [isCollapsed, setIsCollapsed] = useSidebarCollapsed();
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [isScrolling, setIsScrolling] = useState(false);
  const scrollTimeoutRef = useRef(null);

  // Shrink the floating mobile nav + FAB while the user is actively scrolling
  // any scrollable container on the page. `capture: true` catches scroll events
  // from nested scrollers (e.g. the calendar grid) that don't bubble to window.
  useEffect(() => {
    const handleScroll = () => {
      setIsScrolling(true);
      clearTimeout(scrollTimeoutRef.current);
      scrollTimeoutRef.current = setTimeout(() => setIsScrolling(false), 300);
    };
    document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('scroll', handleScroll, { capture: true });
      clearTimeout(scrollTimeoutRef.current);
    };
  }, []);

  const userRole = profile?.role || propRole || 'staff';
  const userName = profile?.full_name || propName || 'Staff Member';
  const branchName = contextBranchName || profile?.branches?.name || propBranch || '';
  const isManagerOrAdmin = ['manager', 'admin', 'admin_viewer'].includes(userRole);

  // Pending discount-approval count for the badge on "Dashboard".
  // Only approvers (manager/admin) can receive requests; re-check on branch
  // change, on navigation, and on a slow poll so the badge stays current.
  const loadPendingApprovals = useCallback(async ({ force = true } = {}) => {
    if (!isManagerOrAdmin || !branchId) {
      setPendingApprovals(0);
      return;
    }
    const last = pendingRead;
    if (!force && last.key === branchId && Date.now() - last.at < APPROVALS_REUSE_MS) { setPendingApprovals(last.count); return; }
    pendingRead = { ...last, key: branchId, at: Date.now(), count: last.key === branchId ? last.count : 0 };
    const { count, error } = await fetchPendingApprovalCount(branchId);
    if (pendingRead.key === branchId) pendingRead = error ? { ...pendingRead, at: 0 } : { ...pendingRead, count }; // a failed read is not reused
    if (!error) setPendingApprovals(count);
  }, [isManagerOrAdmin, branchId]);

  useEffect(() => {
    loadPendingApprovals({ force: false });
  }, [loadPendingApprovals, location.pathname, location.search]);

  useEffect(() => {
    window.addEventListener('pending-approvals-changed', loadPendingApprovals);
    return () => window.removeEventListener('pending-approvals-changed', loadPendingApprovals);
  }, [loadPendingApprovals]);

  useAutoRefresh(loadPendingApprovals, { intervalMs: APPROVALS_POLL_MS, enabled: isManagerOrAdmin && !!branchId });

  // Get org slug from URL params or profile
  const orgSlug = urlOrgSlug || profile?.organizations?.slug;

  // Base path for navigation - uses org-scoped URL if available
  const basePath = orgSlug ? `/${orgSlug}/dashboard` : (isManagerOrAdmin ? '/branch-manager-dashboard' : '/branch-staff-dashboard');

  const handleLogout = async () => {
    await signOut();
  };

  // The nav is generated from the module registry (src/navigation/navRegistry.js): flat items under section labels, Settings pinned
  // at the bottom. Labels are hidden when the role sees only a handful of items (staff).
  const roleAccess = useOrg().orgSettings?.role_access; // ZNLY-411: areas the owner took away from a role
  const { sections, footer, showLabels } = getNav({ role: userRole, isOverall, staffLabelPlural, productLabel, roleAccess, restricted: isRestricted(profile) });

  // The current `?view=`; the bare dashboard URL is the landing view: the dashboard for managers/admins, the calendar for staff.
  const onDashboard = location.pathname === basePath;
  const currentView = onDashboard ? (new URLSearchParams(location.search).get('view') || (userRole === 'staff' ? 'calendar' : 'dashboard')) : null;

  // New Booking is no longer a nav item (it is a tab under Bookings); the mobile FAB remains.

  // Mobile: a few primary pills, everything else in the "More" sheet (grouped by section, Settings last).
  const flatItems = [
    ...sections.flatMap((sec) => sec.items.map((item) => ({ ...item, groupLabel: sec.label }))),
    ...footer.map((item) => ({ ...item, groupLabel: null, isFooter: true })),
  ].map((item) => ({ ...item, routePath: item.path, path: navPath(item, basePath) }));
  const primaryIds = ['dashboard', 'calendar', 'bookings', isManagerOrAdmin ? 'customers' : null].filter(Boolean);
  const mobilePrimaryItems = primaryIds.map((id) => flatItems.find((i) => i.id === id)).filter(Boolean);
  const mobileOverflowItems = flatItems.filter((i) => !primaryIds.includes(i.id));
  // One shared rule (navigation/navActive.js): the single current item, and the phone pill it lights ('more' for pages inside More).
  const active = resolveActiveNav({ pathname: location.pathname, view: onDashboard ? new URLSearchParams(location.search).get('view') : null, role: userRole, items: flatItems, primaryIds });
  const isItemActive = (item) => item.id === active.itemId;
  // The FAB is hidden on calendar and dashboard (they have their own New booking) and on everything that belongs to Settings (views and the
  // /services, /locations editors): it covered rows and form fields there. Same shared rule as the nav highlight, no hand list.
  const showNewBookingFab = !isOverall && currentView !== 'calendar' && currentView !== 'dashboard' && active.itemId !== 'settings';

  // A registry item as a BoardUI row: the icon by name, the router path, a count badge (inbox unread, pending approvals).
  const toBoardItem = (item) => {
    const badgeCount = item.id === 'inbox' ? inboxUnread : (item.id === 'dashboard' ? pendingApprovals : 0);
    return {
      key: item.id,
      label: item.label,
      href: navPath(item, basePath),
      icon: ({ className }) => <Icon name={item.icon} size={20} className={className} />,
      badge: badgeCount > 0 ? (badgeCount > 99 ? '99+' : badgeCount) : undefined,
    };
  };

  const tabIcon = (name) => ({ className }) => <Icon name={name} size={20} className={className} />;

  return (
    <>
      {/* Desktop sidebar: the BoardUI sidebar (components/application/dashboard), fed by the module registry. */}
      <div className="fixed left-3 top-[calc(var(--app-banner-h)+12px)] h-[calc(100dvh-var(--app-banner-h)-24px)] z-staff-sidebar hidden lg:block">
        <AppSidebar
          className="h-full"
          collapsed={isCollapsed}
          onCollapsedChange={setIsCollapsed}
          selected={active.itemId}
          // Tabs under the logo (mockup 1A/1B): Home holds the nav; Assistant lists past chats (ZNLY-580). Team tab: not built yet.
          tabs={[
            { key: 'home', label: 'Home', icon: tabIcon('Home'), items: [], sections: sections.map((sec) => ({ key: sec.id, title: showLabels ? sec.label : undefined, items: sec.items.map(toBoardItem) })) },
            { key: 'assistant', label: 'Assistant', icon: tabIcon('Sparkles'), items: [], content: <AssistantChatsTab />, iconOnly: true },
          ]}
          footerItems={footer.map(toBoardItem)}
          onQuickSearch={openPalette}
          quickSearchHint={SHORTCUT_LABEL}
          brand={({ collapsed }) => (
            <Link to={basePath} aria-label="Dashboard" className="flex items-center">
              {collapsed
                ? <img src={zennlyIcon} alt="Zennly" className="h-9 w-auto shrink-0 rounded-md" />
                : <BrandMark className="ml-1 h-6 w-auto shrink-0" />}
            </Link>
          )}
          footer={({ collapsed }) => (
            <div className="flex flex-col gap-1">
              <ProfileMenu variant="card" collapsed={collapsed} />
              {!collapsed && (
                <div className="flex items-center justify-center gap-1.5 pt-1">
                  <span className="text-[11px] text-text-tertiary">A Product of</span>
                  <img src="/zunkireelabs-icon.png" alt="Zunkireelabs" className="h-3.5 w-3.5" />
                  <span className="text-[11px] font-medium text-text-secondary">zunkireelabs</span>
                </div>
              )}
            </div>
          )}
        />
      </div>

      {/* Mobile Floating Pill Navigation — icon + label inside the pill; subtle shrink while scrolling */}
      <nav
        className={`js-mobile-floating-ui lg:hidden fixed left-1/2 -translate-x-1/2 z-staff-sidebar bg-surface-sidebar rounded-full shadow-spa-elevated border border-border transition-all duration-200 ease-out ${
          isScrolling ? 'bottom-3 px-1.5 py-1' : 'bottom-4 px-2 py-1.5'
        }`}
      >
        <div className="flex items-center gap-0.5">
          {mobilePrimaryItems.map((item) => {
            const badgeCount = item.id === 'inbox' ? inboxUnread : (item.id === 'dashboard' ? pendingApprovals : 0);
            const showBadge = badgeCount > 0;
            return (
              <Link
                key={item.id}
                to={item.path}
                aria-label={item.label}
                className={`relative flex flex-col items-center justify-center rounded-full transition-all duration-200 ${
                  isScrolling ? 'px-2 py-1 gap-0.5' : 'px-2.5 py-1.5 gap-0.5'
                } ${
                  active.tabId === item.id
                    ? 'bg-primary/10 text-primary'
                    : 'text-gray-500 hover:text-gray-900 hover:bg-background'
                }`}
              >
                <Icon name={item.icon} size={isScrolling ? 19 : 20} />
                <span className="text-[10px] leading-none font-medium">{item.label}</span>
                {showBadge && (
                  <span className="absolute -top-0.5 -right-0.5 inline-flex items-center justify-center min-w-[14px] h-[14px] px-1 text-[10px] font-semibold text-white bg-error rounded-full">
                    {badgeCount > 9 ? '9+' : badgeCount}
                  </span>
                )}
              </Link>
            );
          })}
          {mobileOverflowItems.length > 0 && (
            <button
              onClick={() => setMobileMoreOpen(!mobileMoreOpen)}
              aria-label="More"
              className={`flex flex-col items-center justify-center rounded-full transition-all duration-200 ${
                isScrolling ? 'px-2 py-1 gap-0.5' : 'px-2.5 py-1.5 gap-0.5'
              } ${
                (mobileMoreOpen || active.tabId === 'more') ? 'bg-primary/10 text-primary' : 'text-gray-500 hover:text-gray-900 hover:bg-background'
              }`}
            >
              <Icon name="MoreHorizontal" size={isScrolling ? 19 : 20} />
              <span className="text-[10px] leading-none font-medium">More</span>
            </button>
          )}
        </div>

      </nav>

      {/* Mobile "More" full-screen panel — slides in from the right, grouped list style */}
      {mobileMoreOpen && (
        <div className="lg:hidden fixed inset-0 z-modal bg-surface flex flex-col animate-slide-in-right">
          {/* Header */}
          <div className="flex items-center gap-3 px-4 py-3 border-b border-border bg-surface shrink-0">
            <button
              onClick={() => setMobileMoreOpen(false)}
              className="p-1 -ml-1 rounded-spa hover:bg-background"
              aria-label="Back"
            >
              <Icon name="ArrowLeft" size={22} className="text-text-primary" />
            </button>
            <h2 className="font-heading font-heading-semibold text-lg text-text-primary">More</h2>
          </div>

          {/* Grouped list */}
          <div className="flex-1 overflow-y-auto">
            {(() => {
              // Group overflow items by their original parent group label.
              const groups = [];
              const groupMap = new Map();
              mobileOverflowItems.forEach(item => {
                const key = item.groupLabel || (item.isFooter ? '__footer' : 'Other');
                if (!groupMap.has(key)) {
                  const group = { label: key, items: [] };
                  groupMap.set(key, group);
                  groups.push(group);
                }
                groupMap.get(key).items.push(item);
              });
              return groups.map(group => (
                <div key={group.label} className="border-b border-border last:border-b-0">
                  {group.label !== 'Other' && group.label !== '__footer' && (
                    <div className="px-4 pt-4 pb-2 font-caption font-caption-medium text-[11px] uppercase tracking-wider text-text-tertiary">
                      {group.label}
                    </div>
                  )}
                  {group.items.map(item => (
                    <Link
                      key={item.id}
                      to={item.path}
                      onClick={() => setMobileMoreOpen(false)}
                      className={`flex items-center gap-3 px-4 py-3 transition-colors ${
                        isItemActive(item) ? 'bg-background' : 'hover:bg-background'
                      }`}
                    >
                      <Icon name={item.icon} size={20} className="text-text-secondary shrink-0" />
                      <span className="flex-1 font-body font-body-medium text-sm text-text-primary">{item.label}</span>
                      <Icon name="ChevronRight" size={16} className="text-text-tertiary shrink-0" />
                    </Link>
                  ))}
                </div>
              ));
            })()}

            {/* Lock Screen */}
            <Tooltip label={canLock ? undefined : pinHint(userRole, true)} className="contents"><button
              onClick={canLock ? () => { setMobileMoreOpen(false); lock(); } : undefined}
              aria-label="Lock screen"
              aria-disabled={!canLock}
              data-lock-item
              data-lock-off={canLock ? undefined : 'true'}
              className={`flex items-center gap-3 px-4 py-3 w-full text-text-primary hover:bg-background transition-colors border-t border-border ${canLock ? '' : 'opacity-60 cursor-not-allowed'}`}
            >
              <Icon name="Lock" size={20} className="shrink-0" />
              <span className="flex-1 text-left font-body font-body-medium text-sm">Lock Screen{canLock ? null : <span className="block text-[11px] font-normal text-text-tertiary">{pinHint(userRole)}</span>}</span>
              {canLock && <Icon name="ChevronRight" size={16} className="shrink-0" />}
            </button></Tooltip>

            {/* Logout */}
            <button
              onClick={() => { setMobileMoreOpen(false); handleLogout(); }}
              className="flex items-center gap-3 px-4 py-3 w-full text-error hover:bg-red-50 transition-colors border-t border-border"
            >
              <Icon name="LogOut" size={20} className="shrink-0" />
              <span className="flex-1 text-left font-body font-body-medium text-sm">Logout</span>
              <Icon name="ChevronRight" size={16} className="shrink-0" />
            </button>
          </div>
        </div>
      )}

      {/* Mobile floating New Booking FAB — chatbot-style, shrinks while scrolling.
          Routes to the calendar view with ?newBooking=1, which opens the Quick Booking panel. */}
      {showNewBookingFab && (
        <Link
          to={`${basePath}?view=calendar&newBooking=1`}
          aria-label="New Booking"
          className={`js-mobile-floating-ui lg:hidden fixed right-4 z-staff-sidebar inline-flex items-center justify-center rounded-full bg-primary text-white shadow-lg hover:bg-primary/90 transition-all duration-200 ease-out ${
            isScrolling ? 'bottom-[72px] w-[52px] h-[52px]' : 'bottom-20 w-14 h-14'
          }`}
        >
          <Icon name="CalendarPlus" size={isScrolling ? 22 : 24} />
        </Link>
      )}
    </>
  );
};

export default StaffSidebar;
