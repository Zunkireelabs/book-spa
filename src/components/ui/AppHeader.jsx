import React from 'react';
import Icon from '../AppIcon';
import NotificationBell from './NotificationBell';
import RealtimeStatus from './RealtimeStatus';
import { useNotifications } from '../../contexts/NotificationsContext';
import Button from 'components/ui/Button';
import { useOrg } from '../../contexts/OrgContext';

// Shared top bar for the manager and staff dashboards. Per-dashboard bits come in as props:
// `leftExtra` (e.g. the period filter) and the notification props passed straight to NotificationBell.
// Phone (mockup 3): ☰ (opens the sidebar drawer, `onOpenMenu`), branch, bell; search and the account live in the drawer.
// The Assistant is the floating round button (StaffSidebar), not a header button.
// The bell reads the shared NotificationsProvider feed. A page may pass `notifications` to add its own rows on top
// (the manager dashboard merges its pending-discount rows); `unreadCount` then replaces the provider's count.
const AppHeader = ({
  realtimeStatus,
  leftExtra = null,
  onOpenMenu,
  inFrame = false, // inside the white page box (desktop): no own background, not sticky
  notifications,
  unreadCount,
  onMarkAllRead,
  onItemClick,
  crumb, // label of the current sidebar item; AppShell passes it
}) => {
  const { orgName } = useOrg();
  const ctx = useNotifications();
  const feed = notifications || ctx.items;
  const unread = notifications ? unreadCount : ctx.unreadCount;
  return (
  <header className={`shrink-0 ${inFrame ? 'bg-transparent' : 'bg-surface-sidebar sticky top-0 z-header'}`}>
    {/* Desktop (BoardUI layout): row 1 = breadcrumb, row 2 = the page's title + actions (slot), full width.
        The bell always stays at the top right of row 1, on every page. A page that puts its own back-nav in the slot hides the default crumb. */}
    <div className={`h-12 lg:h-auto ${inFrame ? '' : 'px-gutter'} flex items-center justify-between gap-2 lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-x-3 lg:gap-y-5 lg:pt-1 lg:has-[#app-header-slot_nav]:[&_.crumb-default]:hidden`}>
      <div className="flex items-center gap-2 min-w-0 lg:col-start-1 lg:row-start-1 lg:min-h-8">
        <Button variant="ghost" iconOnly iconName="Menu" aria-label="Menu" onClick={onOpenMenu} className="lg:hidden" />
        {/* BranchSwitcher removed from the header for now; it moves inside another surface (component kept). */}
        {leftExtra}
        {/* Default breadcrumb on every page: Org > current page. Hidden when a page puts its own in the header slot (HeaderSlot). */}
        {crumb && (
          <nav aria-label="Breadcrumb" className="crumb-default hidden lg:flex items-center gap-2 min-w-0 text-body-medium text-text-tertiary">
            {orgName && <><span aria-hidden className="shrink-0 w-6 h-6 rounded-full bg-primary/15 text-primary text-caption-1-medium flex items-center justify-center">{orgName.trim().charAt(0).toUpperCase()}</span><span className="truncate">{orgName}</span><Icon name="ChevronRight" size={14} className="shrink-0" /></>}
            <span className="text-text-secondary truncate">{crumb}</span>
          </nav>
        )}
      </div>
      <div id="app-header-slot" className="flex-1 min-w-0 lg:min-h-9 lg:flex lg:items-start lg:[&>*]:flex-1 lg:[&>*]:min-w-0 lg:[&>*]:items-start lg:[&_h1]:leading-none empty:hidden lg:col-span-2 lg:col-start-1 lg:row-start-2" />
      <div className="flex items-center gap-2 shrink-0 lg:col-start-2 lg:row-start-1">
        <RealtimeStatus status={realtimeStatus} />
        {(
          <div className="[&>button]:h-(--control-h) [&>button]:w-(--control-h) [&>button]:p-0 [&>button]:flex [&>button]:items-center [&>button]:justify-center [&>button]:rounded-spa-lg [&>button]:text-text-secondary [&>button:hover]:bg-black/4">
            <NotificationBell
              notifications={feed}
              unreadCount={unread}
              totalUnread={notifications ? undefined : ctx.unreadCount}
              role={ctx.role}
              branches={ctx.branches}
              inboxPath={ctx.inboxPath}
              onMarkAllRead={onMarkAllRead || ctx.markAllRead}
              onItemClick={onItemClick || ctx.openItem}
            />
          </div>
        )}
      </div>
    </div>
  </header>
  );
};

export default AppHeader;
