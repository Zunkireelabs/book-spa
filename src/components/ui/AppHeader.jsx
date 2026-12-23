import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import Icon from '../AppIcon';
import NotificationBell from './NotificationBell';
import RealtimeStatus from './RealtimeStatus';
import { useNotifications } from '../../contexts/NotificationsContext';
import Button from 'components/ui/Button';
import { useOrg } from '../../contexts/OrgContext';

// Shared top bar for the manager and staff dashboards. Per-dashboard bits come in as props:
// `leftExtra` (e.g. the period filter) and the notification props passed straight to NotificationBell.
// Phone (mockup 3): ☰ (opens the sidebar sheet, `onOpenMenu`), branch, bell; search and the account live in the drawer.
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
  crumbTo, // link of that sidebar item
  crumb, // label of the current sidebar item; AppShell passes it
}) => {
  const { orgName } = useOrg();
  const { orgSlug } = useParams();
  const ctx = useNotifications();
  // A page title that repeats the breadcrumb ("Sales" > "Sales") is hidden in the header slot, for every page; the lead / actions beside it stay.
  // An area sub-page title (Settings > Services) moves into the breadcrumb instead of repeating under it.
  const [sub, setSub] = useState('');
  useEffect(() => {
    const slot = document.getElementById('app-header-slot');
    if (!slot || !crumb) return undefined;
    const sync = () => slot.querySelectorAll('h1').forEach((h) => {
      const t = Array.from(h.childNodes).find((n) => n.nodeType === 3)?.textContent.trim() ?? h.textContent.trim();
      const asSub = h.hasAttribute('data-page-title') && t !== crumb;
      setSub(asSub ? t : '');
      h.hidden = t === crumb || asSub;
      const chip = h.nextElementSibling; // a bare count chip beside the title ("10") goes with it
      if (chip && /^\d+$/.test(chip.textContent.trim())) chip.hidden = h.hidden;
    });
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(slot, { childList: true, subtree: true, characterData: true });
    return () => mo.disconnect();
  }, [crumb]);
  // Phone: the page title is not in the header slot, so the page (AreaPage) announces it here and it becomes the last crumb, as on desktop.
  const [pageTitle, setPageTitle] = useState('');
  useEffect(() => {
    const on = (e) => setPageTitle(e.detail || '');
    window.addEventListener('page-title', on);
    return () => window.removeEventListener('page-title', on);
  }, []);
  const crumbSub = sub || (pageTitle && pageTitle !== crumb ? pageTitle : '');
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
          <nav aria-label="Breadcrumb" className="crumb-default flex items-center gap-2 min-w-0 text-body-medium text-text-tertiary">
            {orgName && <><Link to={`/${orgSlug}/dashboard`} aria-label={`${orgName} dashboard`} className="shrink-0 w-6 h-6 rounded-full bg-primary/15 text-primary text-caption-1-medium flex items-center justify-center lg:pointer-events-none">{orgName.trim().charAt(0).toUpperCase()}</Link><Link to={`/${orgSlug}/dashboard`} className="truncate hover:text-text-primary hover:underline underline-offset-4 max-lg:hidden">{orgName}</Link><Icon name="ChevronRight" size={14} className="shrink-0" /></>}
            {crumbTo ? <Link to={crumbTo} className={`${crumbSub ? 'text-text-tertiary hover:text-text-primary' : 'text-text-secondary'} truncate hover:underline underline-offset-4`}>{crumb}</Link> : <span className={`${crumbSub ? 'text-text-tertiary' : 'text-text-secondary'} truncate`}>{crumb}</span>}
            {crumbSub && <><Icon name="ChevronRight" size={14} className="shrink-0" /><span className="text-text-secondary truncate">{crumbSub}</span></>}
          </nav>
        )}
      </div>
      <div id="app-header-slot" className="flex-1 min-w-0 lg:min-h-9 lg:flex lg:items-start lg:[&>*]:flex-1 lg:[&>*]:min-w-0 lg:[&>*]:items-start lg:[&_h1]:leading-none lg:[&_h1[hidden]+div]:ml-auto empty:hidden lg:col-span-2 lg:col-start-1 lg:row-start-2" />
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
