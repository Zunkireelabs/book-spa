import React, { useState, useEffect, useCallback, useRef } from 'react';
import Button from 'components/ui/Button';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import Icon from '../AppIcon';
import BrandMark from './BrandMark';
import { useAuth } from 'contexts/AuthContext';
import { useLock } from 'contexts/LockContext';
import { pinHint } from './pinHint';
import { useBranch } from 'contexts/BranchContext';
import { useIndustry } from 'hooks/useIndustry';
import { useOrg } from 'contexts/OrgContext';
import { useAutoRefresh } from 'hooks/useAutoRefresh';
import { fetchPendingApprovalCount } from 'services/api';
import { useOptionalCommandPalette, SHORTCUT_LABEL } from 'components/CommandPalette/useCommandPalette';
import { getNav, navPath } from 'navigation/navRegistry';
import { resolveActiveNav } from 'navigation/navActive';
import { useNotifications } from 'contexts/NotificationsContext';
import ProfileMenu from './ProfileMenu';
import Tooltip from './Tooltip';
import { AppSidebar } from '@/components/application/dashboard/dashboard-sidebar';
import { useSidebarCollapsed } from 'hooks/useSidebarCollapsed';
import { isRestricted } from 'services/dataMasking';
import AssistantChatsTab from './AIAssistant/AssistantChatsTab';
import { CUSTOMER_MESSAGES_ENABLED } from 'lib/featureFlags';
import { useAIAssistant } from 'contexts/AIAssistantContext';

let pendingRead = { key: '', at: 0, count: 0 }; // the approval badge's last read, per branch (see loadPendingApprovals); module scope: the sidebar remounts when the route changes layout
// ZNLY-530: one number each. A screen change reuses a count under 2 min old; the poll reads every 2 min (skipped while the tab is hidden);
// a new request (realtime notification) or any approve / decline fires 'pending-approvals-changed', which always reads.
export const APPROVALS_REUSE_MS = 120000;
export const APPROVALS_POLL_MS = 120000;

// mobileOpen / onMobileClose / onMobileOpen: the phone drawer (mockup 3B), opened by "More" in the bottom bar; AppShell holds the state.
const StaffSidebar = ({ userRole: propRole, userName: propName, branchName: propBranch, mobileOpen = false, onMobileClose, onMobileOpen, onActiveLabel }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { orgSlug: urlOrgSlug } = useParams();
  const { profile, signOut } = useAuth();
  const { lock, hasPin } = useLock();
  const canLock = hasPin === true;
  const { newChat, toggleAssistant, isOpen: dockOpen } = useAIAssistant();
  const { branchName: contextBranchName, branchId, isOverall } = useBranch();
  const [pendingApprovals, setPendingApprovals] = useState(() => pendingRead.count); // a remount shows the kept count, not 0, until it is re-read
  const { unreadCount: inboxUnread } = useNotifications();
  const { staffLabelPlural, productLabel } = useIndustry();
  const palette = useOptionalCommandPalette();
  const openPalette = palette?.openPalette;
  // Shared across pages (hooks/useSidebarCollapsed); the arrow below is the only thing that changes it.
  const [isCollapsed, setIsCollapsed] = useSidebarCollapsed();

  // The drawer closes when the page changes (a row was picked).
  useEffect(() => { onMobileClose?.(); }, [location.pathname, location.search]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back closes the open drawer: it takes one history entry while open. shortcut: picking a row leaves that entry behind (same page), so one extra Back is a no-op.
  const swipe = useRef(null);
  useEffect(() => {
    if (!mobileOpen) return undefined;
    window.history.pushState({ ...window.history.state, zunNavDrawer: true }, '');
    let popped = false;
    const onPop = () => { popped = true; onMobileClose?.(); };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (!popped && window.history.state?.zunNavDrawer) window.history.back();
    };
  }, [mobileOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // The Assistant is a full page (mockup 4), not a side panel.
  const assistantPath = `/${urlOrgSlug || profile?.organizations?.slug}/assistant`;
  const messagesPath = assistantPath.replace(/assistant$/, 'messages');
  const onAssistantPage = location.pathname.endsWith('/assistant');

  // On the Assistant pages, Home goes to the Dashboard: fetch its code in idle time so the click does not wait for the download.
  useEffect(() => {
    if (!(onAssistantPage || location.pathname.endsWith('/messages'))) return undefined;
    const load = () => (['manager', 'admin', 'admin_viewer'].includes(profile?.role) ? import('pages/branch-manager-dashboard') : import('pages/branch-staff-dashboard'));
    const id = window.requestIdleCallback ? window.requestIdleCallback(load) : setTimeout(load, 500);
    return () => (window.cancelIdleCallback ? window.cancelIdleCallback(id) : clearTimeout(id));
  }, [onAssistantPage, location.pathname, profile?.role]);

  // ⌘J / Ctrl+J starts a new Assistant chat (the hint sits on the Assistant tab's New chat row).
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'j' || e.key === 'J')) { e.preventDefault(); newChat(); navigate(assistantPath); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newChat, navigate, assistantPath]);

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

  // The nav is generated from the module registry (src/navigation/navRegistry.js): flat items under section labels, Settings pinned
  // at the bottom. Labels are hidden when the role sees only a handful of items (staff).
  const roleAccess = useOrg().orgSettings?.role_access; // ZNLY-411: areas the owner took away from a role
  const { sections, footer, showLabels } = getNav({ role: userRole, isOverall, staffLabelPlural, productLabel, roleAccess, restricted: isRestricted(profile) });

  // The phone's bottom bar (Sadin 22 Dec: phones keep our tab bar): four primary pages (three for staff) and "More" for the rest.
  const phonePrimaryIds = ['dashboard', 'calendar', 'bookings', ...(isManagerOrAdmin ? ['customers'] : [])];
  // The single current item (navigation/navActive.js), which the sidebar marks.
  const flatItems = [...sections.flatMap((sec) => sec.items), ...footer].map((item) => ({ ...item, routePath: item.path, path: navPath(item, basePath) }));
  const onDashboard = location.pathname === basePath;
  const active = resolveActiveNav({ pathname: location.pathname, view: onDashboard ? new URLSearchParams(location.search).get('view') : null, role: userRole, items: flatItems, primaryIds: phonePrimaryIds });

  const activeItem = [...flatItems].find((i) => i.id === active.itemId);
  // The phone's round New booking button, stage's rule: not on the calendar/dashboard (they have their own), Settings, or the staff profile (it covered Save).
  const currentView = onDashboard ? (new URLSearchParams(location.search).get('view') || (userRole === 'staff' ? 'calendar' : 'dashboard')) : null;
  const showNewBookingFab = !isOverall && userRole !== 'admin_viewer' && currentView !== 'calendar' && currentView !== 'dashboard' && active.itemId !== 'settings' && !/\/staff\//.test(location.pathname) && !onAssistantPage;
  // The Assistant pages are not registry items, so the breadcrumb would say Dashboard: name them here.
  const assistantCrumb = onAssistantPage ? 'Assistant' : (location.pathname.endsWith('/messages') ? 'Customer messages' : null);
  // Phone bottom bar (as on stage): the day-to-day pages, and More for everything else, which opens the sidebar sheet.
  const primaryIds = ['dashboard', 'calendar', 'bookings', isManagerOrAdmin ? 'customers' : null].filter(Boolean);
  const mobilePrimary = primaryIds.map((id) => flatItems.find((i) => i.id === id)).filter(Boolean);
  const onPrimary = !assistantCrumb && mobilePrimary.some((i) => i.id === active.itemId); // Assistant / Messages are not registry pages: they light More
  // The More panel (as on stage): every page the bar does not show, under its section label, Settings last.
  const moreGroups = [];
  [...sections.map((sec) => ({ label: sec.label, items: sec.items })), { label: null, items: footer }].forEach(({ label, items }) => {
    const rows = items.filter((i) => !primaryIds.includes(i.id)).map((i) => ({ ...i, path: navPath(i, basePath) }));
    if (rows.length) moreGroups.push({ label, rows });
  });
  const activeLabel = assistantCrumb || activeItem?.label;
  const activePath = assistantCrumb ? location.pathname : activeItem?.path;
  useEffect(() => { onActiveLabel?.(activeLabel || null, activePath); }, [activeLabel, activePath]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const toSection = (sec) => ({ key: sec.id, title: showLabels ? sec.label : undefined, items: sec.items.map(toBoardItem) });
  // Tabs under the logo (mockups 1A / 1B / 1D): Home holds every page but people work; Assistant lists past chats (ZNLY-580, icon
  // only); Team holds the People section (Staff, Attendance, Payroll) and is left out when the role sees none of it.
  const people = sections.find((sec) => sec.id === 'people');
  const onTeamPage = !!people?.items.some((i) => i.id === active.itemId);
  const tabs = [
    // Settings is pinned above the profile card (footerItems below), so it stays put while the list scrolls (user 2026-12-10; it scrolled with the list on 2026-12-08).
    { key: 'home', label: 'Home', icon: tabIcon('Home'), items: [], onOpen: () => { if (location.pathname.endsWith('/messages') || onAssistantPage || onTeamPage) navigate(basePath); }, // Home from the Assistant or Team pages goes to the Dashboard
      sections: [...sections.filter((sec) => sec !== people).map(toSection)] },
    { key: 'assistant', label: 'Assistant', icon: tabIcon('Sparkles'), items: [], content: <AssistantChatsTab />, onOpen: () => { if (!onAssistantPage && !location.pathname.endsWith('/messages')) navigate(assistantPath); } }, // the chat opens with the tab
    ...(people ? [{ key: 'team', label: 'Team', icon: tabIcon('Users'), items: people.items.map(toBoardItem), onOpen: () => { if (!onTeamPage) navigate(navPath(people.items[0], basePath)); } }] : []), // Team opens its first page (Staff)
  ];
  const sidebarProps = {
    selected: (location.pathname.endsWith('/messages') || onAssistantPage) ? 'assistant' : active.itemId, // Customer messages and the chat live in the Assistant tab
    tabs,
    onQuickSearch: openPalette,
    quickSearchHint: SHORTCUT_LABEL,
    footerItems: footer.map(toBoardItem),
    footer: ({ collapsed }) => <ProfileMenu variant="card" collapsed={collapsed} />,
  };
  // The rail (mockup 1C) has no logo: its tabs sit at the top.
  const brand = ({ collapsed }) => (collapsed ? null : (
    <Link to={basePath} aria-label="Dashboard" className="flex items-center">
      <BrandMark className="ml-1 h-6 w-auto shrink-0" />
    </Link>
  ));

  return (
    <>
      {/* Desktop sidebar: the BoardUI sidebar (components/application/dashboard), fed by the module registry. */}
      <div className="fixed left-3 top-[calc(var(--app-banner-h)+12px)] h-[calc(100dvh-var(--app-banner-h)-24px)] z-staff-sidebar hidden lg:block">
        <AppSidebar className="h-full" collapsed={isCollapsed} onCollapsedChange={setIsCollapsed} brand={brand} {...sidebarProps} />
      </div>

      {/* Phone: "More" slides her full sidebar in from the right (Sadin 22 Dec). It stops above the bottom bar, so the bar stays visible and tappable.
          Closes on ✕, a tap outside, a swipe right, or Back. */}
      <div className={`lg:hidden fixed inset-x-0 top-0 bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+4.25rem)] z-modal overflow-hidden ${mobileOpen ? '' : 'pointer-events-none'}`} inert={mobileOpen ? undefined : true} aria-hidden={!mobileOpen}>
        <div className={`absolute inset-0 bg-black/40 transition-opacity duration-200 ${mobileOpen ? 'opacity-100' : 'opacity-0'}`} onClick={onMobileClose} />
        <div
          onTouchStart={(e) => { swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
          onTouchEnd={(e) => {
            const t = swipe.current; swipe.current = null;
            if (t && e.changedTouches[0].clientX - t.x > 70 && Math.abs(e.changedTouches[0].clientY - t.y) < 50) onMobileClose?.();
          }}
          className={`absolute right-3 top-3 bottom-2 max-w-[calc(100vw-24px)] transition-transform duration-300 ease-out ${mobileOpen ? '' : 'translate-x-[calc(100%+12px)]'}`}>
          <AppSidebar className="h-full" mobile onClose={onMobileClose} brand={brand} {...sidebarProps} />
        </div>
      </nav>

      {/* Phone More panel (as on stage): full screen, slides in from the right, grouped list. ☰ in the header opens it too. */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-modal flex animate-slide-in-right flex-col bg-background-primary-default">
          <div className="flex shrink-0 items-center gap-3 border-b border-separator-border px-4 py-3">
            <button type="button" onClick={onMobileClose} aria-label="Back" className="-ml-1 rounded-full p-1 hover:bg-background-primary-hover">
              <Icon name="ArrowLeft" size={22} className="text-text-primary" />
            </button>
            <h2 className="text-headline-medium text-text-primary">More</h2>
          </div>
          <div className="flex-1 overflow-y-auto">
            <button type="button" onClick={() => { onMobileClose?.(); toggleAssistant(); }} className="flex w-full items-center gap-3 border-b border-separator-border px-4 py-3 text-left hover:bg-background-primary-hover">
              <Icon name="Sparkles" size={20} className="shrink-0 text-text-secondary" />
              <span className="flex-1 text-body-medium text-text-primary">Assistant</span>
              <Icon name="ChevronRight" size={16} className="shrink-0 text-text-tertiary" />
            </button>
            {CUSTOMER_MESSAGES_ENABLED && (
              <Link to={messagesPath} className="flex items-center gap-3 border-b border-separator-border px-4 py-3 hover:bg-background-primary-hover">
                <Icon name="MessageSquare" size={20} className="shrink-0 text-text-secondary" />
                <span className="flex-1 text-body-medium text-text-primary">Customer messages</span>
                <Icon name="ChevronRight" size={16} className="shrink-0 text-text-tertiary" />
              </Link>
            )}
            {moreGroups.map((g) => (
              <div key={g.label || 'footer'} className="border-b border-separator-border">
                {g.label && showLabels && <div className="px-4 pb-2 pt-4 text-caption-medium uppercase tracking-wider text-text-tertiary">{g.label}</div>}
                {g.rows.map((item) => (
                  <Link key={item.id} to={item.path} aria-current={item.id === active.itemId && !assistantCrumb ? 'page' : undefined}
                    className={`flex items-center gap-3 px-4 py-3 hover:bg-background-primary-hover ${item.id === active.itemId && !assistantCrumb ? 'bg-background-tertiary-default' : ''}`}>
                    <Icon name={item.icon} size={20} className="shrink-0 text-text-secondary" />
                    <span className="flex-1 text-body-medium text-text-primary">{item.label}</span>
                    <Icon name="ChevronRight" size={16} className="shrink-0 text-text-tertiary" />
                  </Link>
                ))}
              </div>
            ))}
            <Tooltip label={canLock ? undefined : pinHint(userRole, true)} className="contents">
              <button type="button" onClick={canLock ? () => { onMobileClose?.(); lock(); } : undefined} aria-label="Lock screen" aria-disabled={!canLock} data-lock-item data-lock-off={canLock ? undefined : 'true'}
                className={`flex w-full items-center gap-3 border-b border-separator-border px-4 py-3 text-text-primary hover:bg-background-primary-hover ${canLock ? '' : 'cursor-not-allowed opacity-60'}`}>
                <Icon name="Lock" size={20} className="shrink-0" />
                <span className="flex-1 text-left text-body-medium">Lock screen{canLock ? null : <span className="block text-caption-regular text-text-tertiary">{pinHint(userRole)}</span>}</span>
              </button>
            </Tooltip>
            <button type="button" onClick={() => { onMobileClose?.(); signOut(); }} className="flex w-full items-center gap-3 px-4 py-3 text-text-error-primary hover:bg-background-primary-hover">
              <Icon name="LogOut" size={20} className="shrink-0" />
              <span className="flex-1 text-left text-body-medium">Logout</span>
            </button>
          </div>
        </div>
      )}

      {/* Phone bottom tab bar (BoardUI look): the four main pages and More, which opens the drawer. Hidden while a panel is open (js-mobile-floating-ui). */}
      <nav aria-label="Main" className="js-mobile-floating-ui lg:hidden fixed inset-x-3 z-staff-sidebar bottom-[max(0.75rem,env(safe-area-inset-bottom))] mx-auto max-w-md rounded-3xl border border-border-button-white bg-background-secondary-default p-1.5 shadow-sidebar">
        <div className="flex items-stretch gap-1">
          {phonePrimaryIds.map((id) => flatItems.find((i) => i.id === id)).filter(Boolean).map((item) => {
            const on = active.tabId === item.id && !mobileOpen && !onAssistantPage && !location.pathname.endsWith('/messages'); // while the drawer is open only More is lit
            const badge = item.id === 'dashboard' ? pendingApprovals : 0;
            return (
              <Link key={item.id} to={item.path} aria-label={item.label} aria-current={on ? 'page' : undefined}
                className={`relative flex min-h-touch flex-1 flex-col items-center justify-center gap-0.5 rounded-2lg px-1 py-1.5 spa-transition-fast ${on ? 'bg-linear-to-b from-accent-500 to-accent-600 text-white shadow-nav-selected' : 'text-text-secondary hover:bg-background-secondary-hover'}`}>
                <Icon name={item.icon} size={20} />
                <span className="max-w-full truncate text-caption-2-medium leading-none">{item.label}</span>
                {badge > 0 && <span className="absolute right-2 top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-error px-1 text-[10px] font-semibold text-white">{badge > 9 ? '9+' : badge}</span>}
              </Link>
            );
          })}
          <button type="button" onClick={() => (mobileOpen ? onMobileClose?.() : onMobileOpen?.())} aria-label="More" aria-haspopup="dialog" aria-expanded={mobileOpen}
            className={`flex min-h-touch flex-1 flex-col items-center justify-center gap-0.5 rounded-2lg px-1 py-1.5 spa-transition-fast ${mobileOpen || active.tabId === 'more' ? 'bg-linear-to-b from-accent-500 to-accent-600 text-white shadow-nav-selected' : 'text-text-secondary hover:bg-background-secondary-hover'}`}>
            <Icon name="MoreHorizontal" size={20} />
            <span className="text-caption-2-medium leading-none">More</span>
          </button>
        </div>
      </nav>

      {showNewBookingFab && (
        <Link to={`${basePath}?view=calendar&newBooking=1`} aria-label="New booking"
          className="js-mobile-floating-ui lg:hidden fixed right-4 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-staff-sidebar inline-flex size-14 items-center justify-center rounded-full bg-linear-to-b from-accent-500 to-accent-600 text-white shadow-spa-elevated">
          <Icon name="CalendarPlus" size={24} />
        </Link>
      )}

      {/* The Assistant, icon only, floating bottom-right (mockups 1A / 3A); hidden on the Assistant tab (chat and Customer messages). */}
      {!onAssistantPage && !location.pathname.endsWith('/messages') && !(dockOpen && window.matchMedia('(min-width: 1024px)').matches) && ( // the open dock has its own ✕
        <Tooltip label="Assistant" className="contents"><Button variant="primary" size="md" iconOnly iconName="Sparkles" onClick={() => (window.matchMedia('(min-width: 1024px)').matches ? toggleAssistant() : navigate(assistantPath))} aria-label="Assistant" iconSize={22} className="js-mobile-floating-ui max-lg:hidden fixed right-(--page-gutter) lg:bottom-7 z-staff-sidebar size-12 rounded-full shadow-spa-elevated" /></Tooltip>
      )}
    </>
  );
};

export default StaffSidebar;
