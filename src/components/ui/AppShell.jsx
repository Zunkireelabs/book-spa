import React, { createContext, Suspense, useContext, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import StaffSidebar from './StaffSidebar';
import { useSidebarCollapsed } from 'hooks/useSidebarCollapsed';
import AppHeader from './AppHeader';
import { useMediaQuery } from './BottomSheet';
import { CommandPaletteProvider } from '../CommandPalette/useCommandPalette';
import NotificationToasts from './NotificationToasts';
import AssistantDock from './AIAssistant/AssistantDock';
import AIAssistantContext from 'contexts/AIAssistantContext';
import ChristmasSnowLayer from './ChristmasSnowLayer';
import { lazyDecoration } from './lazyDecoration';
import { CHRISTMAS_ENABLED } from '../../lib/featureFlags';

const ChristmasSleigh = lazyDecoration(() => import('./ChristmasSleigh'));

// The scroller of the content frame (desktop). Pages that need to scroll programmatically use this instead of `window`.
const ScrollerContext = createContext(null);
export const useAppScroller = () => useContext(ScrollerContext);

// One shell for every signed-in dashboard page: sidebar + 48px header + a content area with no box around it (BoardUI look: the page is white, only the sidebar floats).
//
// lg+: the shell is h-dvh and the frame is clipped, so its border and rounded corner stay put like a window frame while
//      only the inner `.content-scroll` scroller moves (variants "page" and "flush"). Variant "fill" (the calendar) has no
//      scroller of its own: the child fills the frame and manages its own scroll.
// <lg: plain document scroll, as before, so the browser chrome can collapse and the floating bottom nav behaves the same.
//
// Variants: "page" (padded scroller), "flush" (scroller without padding, for pages that bring their own), "fill".
// Props: sidebar (StaffSidebar props), header (AppHeader props), banner (between header and frame), floating (toasts etc.),
//        aside (stays fixed beside the frame; none by default: the Assistant is its own page, /:orgSlug/assistant),
//        asideOpen (adds the gap while it is open).
const AppShell = ({ sidebar, header, banner = null, floating = null, aside, asideOpen, variant = 'page', children }) => {
  const [crumbTo, setCrumbTo] = useState(null); // where the current sidebar item's breadcrumb links
  const [crumb, setCrumb] = useState(null); // current sidebar item, shown as the header breadcrumb
  const [menuOpen, setMenuOpen] = useState(false); // the phone drawer: ☰ in the header opens it
  const [collapsed] = useSidebarCollapsed();
  const scrollerRef = useRef(null);
  const { pathname, search } = useLocation();
  const view = new URLSearchParams(search).get('view');

  // New page or dashboard view -> start at the top (the window scrolls on mobile, the frame's scroller on desktop).
  useEffect(() => {
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
    window.scrollTo(0, 0);
  }, [pathname, view]);

  // A classic (always-visible) scrollbar narrows the scroller but not the header above it: publish its width as --sbw so the header
  // keeps the same right edge as the content on every page (overlay scrollbars measure 0).
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || !el.parentElement) return undefined;
    const set = () => el.parentElement.style.setProperty('--sbw', `${el.offsetWidth - el.clientWidth}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const dockOpen = !!useContext(AIAssistantContext)?.isOpen && !pathname.endsWith('/assistant');
  const desktop = useMediaQuery('(min-width: 1024px)'); // lg+: the header bar sits inside the page box (mockup 2A), phone keeps it on top
  const headerBar = <AppHeader {...header} crumb={crumb} crumbTo={crumbTo} inFrame={desktop} />;
  const fill = variant === 'fill';
  const padded = variant === 'page';

  return (
    <CommandPaletteProvider>
    <ChristmasSnowLayer />
    <div className={`app-shell min-h-[calc(100dvh-var(--app-banner-h))] bg-surface-dim lg:h-[calc(100dvh-var(--app-banner-h))] lg:overflow-hidden ${fill ? 'h-[calc(100dvh-var(--app-banner-h))] overflow-hidden' : ''}`}>
      <StaffSidebar {...sidebar} onActiveLabel={(label, to) => { setCrumb(label); setCrumbTo(to || null); }} mobileOpen={menuOpen} onMobileOpen={() => setMenuOpen(true)} onMobileClose={() => setMenuOpen(false)} />

      <div className={`app-shell-main ${collapsed ? 'lg:ml-[72px]' : 'lg:ml-[272px]'} transition-all duration-200 flex flex-col lg:h-[calc(100dvh-var(--app-banner-h))] ${fill ? 'h-[calc(100dvh-var(--app-banner-h))]' : ''}`}>
        {!desktop && headerBar}
        {banner}
        {floating}

        {CHRISTMAS_ENABLED && <Suspense fallback={null}><ChristmasSleigh /></Suspense>}
        <div className={`relative z-0 flex lg:pt-0.5 ${asideOpen || (dockOpen && desktop) ? 'gap-2 sm:gap-3' : ''} ${fill ? 'flex-1 min-h-0' : 'flex-1 min-h-[calc(100dvh-48px-var(--app-banner-h))] lg:min-h-0'}`}>
          <main className="app-shell-frame px-gutter relative flex flex-col flex-1 min-w-0 min-h-0 overflow-clip bg-surface-dim">
            {desktop && headerBar}
            <ScrollerContext.Provider value={scrollerRef}>
              <div
                ref={scrollerRef}
                className={fill
                  // -mr/pr gutter: the box reaches the window-side margin but its content width is unchanged, so a page's own scroller (AreaPage) can pull its scrollbar into the margin like the page scroller does.
                  ? `flex-1 min-h-0 overflow-hidden ${view === 'calendar' ? '' : 'pb-[86px]'} lg:-ml-1 lg:pl-1 lg:-mr-[var(--page-gutter)] lg:pr-[var(--page-gutter)] lg:pb-[var(--page-gutter)]` // pb: the same gap below as at the sides, on every full-height page; phone: clear of the bottom bar, except the calendar (its own scroller already ends with that clearance, tailwind.css)
                  // pb-20: the floating Assistant button never covers the last row. pt-4 = the 16px the pages' sticky blocks cancel with top:-16px (more leaves a see-through gap).
                  : `content-scroll flex-1 min-h-0 lg:overflow-y-auto pb-20 lg:-ml-1 lg:pl-1 lg:-mr-[var(--page-gutter)] lg:pr-[calc(var(--page-gutter)-var(--sbw,0px))] ${padded ? 'pt-4 lg:-mt-1' : ''}`}
              >
                {children}
              </div>
            </ScrollerContext.Provider>
          </main>
          {aside ?? <AssistantDock />}
        </div>
      </div>
    </div>
    <NotificationToasts />
    </CommandPaletteProvider>
  );
};


export default AppShell;
