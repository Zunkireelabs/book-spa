import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Button from 'components/ui/Button';
import { createPortal } from 'react-dom';
import { useMediaQuery } from 'components/ui/BottomSheet';
import Icon from 'components/AppIcon';
import Tooltip from 'components/ui/Tooltip';

// Shared "area" shell used by Reports and Settings: a 232px internal menu (collapsible, persisted per area) beside a content
// column. `children` is a render function receiving `{ reopen }` (the » button to place in the content header while the menu is
// hidden), so each area can lay out its own header.
//
// menuTop: extra rows above the category list (e.g. Reports' "All reports" / "Favourites"), rendered with the same row styles.
// Same look as the outer sidebar rows (BoardUI type and row height, green selected pill with white text). The panel floats clearly
// shorter than the outer sidebar (outer: 12px from the screen top/bottom, this one 28px).
export const menuRow = (active) => `w-full justify-start ${active ? 'bg-linear-to-b! from-accent-500! to-accent-600! shadow-nav-selected text-white! [&_*]:text-white!' : ''}`;

const AreaLayout = ({ title, menuStorageKey, menuTop = null, categories, activeView, onNavigate, children }) => {
  const [menuOpen, setMenuOpen] = useState(() => { try { return localStorage.getItem(menuStorageKey) !== 'collapsed'; } catch { return true; } });
  const toggleMenu = () => setMenuOpen((o) => { try { localStorage.setItem(menuStorageKey, o ? 'collapsed' : 'open'); } catch { /* ignore */ } return !o; });

  const reopen = !menuOpen && (
    <Tooltip label={`Show ${title.toLowerCase()} menu`} className="hidden lg:contents">
      <Button variant="ghost" size="sm" iconOnly iconName="PanelLeftOpen" onClick={toggleMenu} aria-label={`Show ${title.toLowerCase()} menu`} className="-ml-1.5" />
    </Tooltip>
  );

  const menu = menuOpen && (
    <aside className="hidden lg:flex w-[232px] shrink-0 flex-col mt-3 mb-7 overflow-hidden rounded-3xl border border-border-button-white bg-background-secondary-default p-[5px] shadow-sidebar">
      <div className="h-10 px-2 flex items-center justify-between shrink-0">
        <span className="text-headline-medium text-text-primary px-0.5">{title}</span>
        <Tooltip label={`Hide ${title.toLowerCase()} menu`} className="contents"><Button variant="ghost" size="sm" iconOnly iconName="PanelLeftClose" onClick={toggleMenu} aria-label={`Hide ${title.toLowerCase()} menu`} /></Tooltip>
      </div>
      <nav className="sidebar-scroll flex-1 overflow-y-auto px-1 pb-2" aria-label={title}>
        {menuTop}
        {categories.map((c) => (
          <div key={c.id} className="mb-3">
            {c.label && <p className="px-2.5 mb-1 text-caption-2-medium uppercase tracking-wide text-text-tertiary">{c.label}</p>}
            {c.items.map((r) => (
              <Button key={r.id} variant="ghost" size="sm" iconName={r.icon} className={`${menuRow(activeView === r.view)} mb-0.5`} onClick={() => onNavigate(r.view)} aria-current={activeView === r.view ? 'page' : undefined}>
                <span className="flex w-full items-center gap-2"><span className="flex-1 truncate text-left">{r.title}</span>
                {r.count > 0 && <span className="text-caption-2-medium text-text-tertiary tabular-nums">{r.count}</span>}</span>
              </Button>
            ))}
          </div>
        ))}
      </nav>
    </aside>
  );

  return (
    <div className="h-full flex min-h-0">
      {menu}
      <div className={`flex-1 min-w-0 min-h-0 flex flex-col ${menuOpen ? 'lg:pl-4' : ''}`}>
        {children({ reopen })}
      </div>
    </div>
  );
};

// A page inside an area: slim header (back link on mobile, title, optional ☆, description) over a `.content-scroll` body.
// Same right gutter as the page scroller in AppShell (Customers etc.): the scrollbar sits in the page margin, never on the cards' edge.
// --sbw = this scroller's classic scrollbar width (0 for overlay scrollbars), so the content keeps one right edge either way.
const SCROLL_GUTTER = 'lg:-mr-[var(--page-gutter)] lg:pr-[calc(var(--page-gutter)-var(--sbw,0px))]';
const useScrollbarWidth = () => {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const set = () => el.style.setProperty('--sbw', `${el.offsetWidth - el.clientWidth}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return ref;
};

// The node a page's header actions (Live / New booking / Export ...) are portaled into. It lives in the title row, which on desktop is itself portaled into the app header
// bar after the first paint, so a page cannot look it up by id once at mount (it is not there yet): AreaPage keeps the node in state and hands it to the page.
const AreaActionsContext = createContext(null);
export const useAreaHeaderActions = () => useContext(AreaActionsContext);

export const AreaPage = ({ title, description, titleExtra = null, backLabel, onBack, reopen, tabs = null, scrollHeader = false, children }) => {
  const scrollRef = useScrollbarWidth();
  const [actionsNode, setActionsNode] = useState(null);
  // The app header shows this as the last crumb on phone (and the title above is hidden there).
  useEffect(() => { window.dispatchEvent(new CustomEvent('page-title', { detail: title })); return () => window.dispatchEvent(new CustomEvent('page-title', { detail: '' })); }, [title]);
  // Desktop: the title row sits in the app header bar beside the bell (same as the Calendar toolbar), so the page has no row of its own.
  const desktop = useMediaQuery('(min-width: 1024px)');
  const [slot, setSlot] = useState(null);
  useLayoutEffect(() => { setSlot(document.getElementById('app-header-slot')); }, []);
  const inBar = desktop && !!slot;
  const titleRow = (
    <div className="flex items-center max-md:items-start gap-2 min-w-0">
      {reopen}
      <h1 data-page-title className="text-title-2-medium text-text-primary shrink-0 max-lg:hidden">{title}</h1>
      {titleExtra}
      {inBar && description && <span className="hidden xl:block truncate text-body-regular text-text-secondary">{description}</span>}
      {/* Pages can portal their header actions here (e.g. Bookings: Live + Export). */}
      <div id="area-header-actions" ref={setActionsNode} className="ml-auto flex items-center gap-2" />
    </div>
  );
  const header = inBar ? (
    <>
      {createPortal(titleRow, slot)}
      {tabs && <div data-area-tabs={scrollHeader ? '' : undefined} className={`shrink-0 ${scrollHeader ? 'pt-1 sticky top-0 z-sticky-filter bg-white' : 'pt-[11px]'}`}>{tabs}</div>}
    </>
  ) : scrollHeader ? (
    // Title and description scroll away; the tab row stays pinned and the page's own toolbar sticks right under it.
    <>
      <div className="pt-4 pb-2.5 shrink-0">
        {backLabel && (
          <Button variant="ghost" size="sm" iconName="ChevronLeft" onClick={onBack} className="hidden">{backLabel}</Button>
        )}
        {titleRow}
        {description && <p className="text-body-regular text-text-secondary">{description}</p>}
      </div>
      {tabs && <div data-area-tabs="" className="sticky top-0 z-sticky-filter bg-white border-b border-border shrink-0">{tabs}</div>}
    </>
  ) : (
    <div className="pt-4 pb-2.5 border-b border-border shrink-0">
      {backLabel && (
        <Button variant="ghost" size="sm" iconName="ChevronLeft" onClick={onBack} className="hidden">{backLabel}</Button>
      )}
      {titleRow}
      {description && <p className="text-body-regular text-text-secondary">{description}</p>}
      {tabs}
    </div>
  );
  // scrollHeader: the header is part of the one scroller (it scrolls away, like Customers) so the page's own toolbar can stick at the very top.
  // The scroller itself is unpadded, so a page's sticky block rests flush at top: 0.
  if (scrollHeader) {
    return (
      <AreaActionsContext.Provider value={actionsNode}>
      <div ref={scrollRef} className={`content-scroll flex-1 min-h-0 overflow-y-auto ${SCROLL_GUTTER}`}>
        {header}
        <div className="py-3">{children}</div>
      </div>
      </AreaActionsContext.Provider>
    );
  }
  return (
    <AreaActionsContext.Provider value={actionsNode}>
    <>
      {header}
      <div ref={scrollRef} className={`content-scroll flex-1 min-h-0 overflow-y-auto py-3 ${SCROLL_GUTTER}`}>
        {children}
      </div>
    </>
    </AreaActionsContext.Provider>
  );
};

export default AreaLayout;
