import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import Icon from 'components/AppIcon';
import Tooltip from './Tooltip';
import { useIsDirty } from 'contexts/DirtyGuardContext';
import { useOptionalAuth } from 'contexts/AuthContext';
import usePlatformNotice from 'hooks/usePlatformNotice';
import NoticeContent from './NoticeContent';
import { CURRENT_VERSION, STALE_EVENT, fetchRemoteVersion, isNewer, isSnoozed, snooze } from 'lib/version';

// "New version available" strip (ZNLY-462). Sits at the very top of the staff app, above the sidebar and header, and pushes the
// whole app down: it publishes its height as --app-banner-h, which the fixed sidebar, the shell and the side panel start below.
// While it shows, the app below is a card in front of it (data-app-banner on <html>, see tailwind.css).
// Never reloads by itself: a half-filled booking must not be lost.
// The same slot also carries platform notices (ZNLY-466): a version update wins while it SHOWS; once snoozed (or none), the top notice takes the slot. One strip at a time.
const CHECK_MS = 5 * 60 * 1000;
const OVERLAP = 12; // the strip is 12px taller than what shows: the app card (rounded-spa-lg) starts 12px up and covers it (see .version-banner)
const PUBLIC_SECOND_SEGMENTS = ['book', 'bill', 'manage', 'login'];
const PUBLIC_FIRST_SEGMENTS = ['login', 'customer-booking-flow', 'booking-management-portal'];

// Staff app only: not the customer booking page, the bill link or the login screens.
export const isStaffPath = (pathname) => {
  const [first, second] = pathname.split('/').filter(Boolean);
  if (!first || PUBLIC_FIRST_SEGMENTS.includes(first)) return false;
  return !PUBLIC_SECOND_SEGMENTS.includes(second);
};

/** Polls /version.json (every 5 min, when the tab becomes visible, when the network returns). Returns the newer build or null. */
function useRemoteVersion(enabled) {
  const [remote, setRemote] = useState(() => (window.__znStale ? { id: 'stale' } : null));
  useEffect(() => {
    if (!enabled) return undefined;
    const check = async () => {
      if (navigator.onLine === false) return;
      const v = await fetchRemoteVersion();
      if (v && isNewer(CURRENT_VERSION, v)) setRemote(v);
    };
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    const onStale = () => setRemote((r) => r || { id: 'stale' });
    const timer = setInterval(() => { if (document.visibilityState === 'visible') check(); }, CHECK_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', check);
    window.addEventListener(STALE_EVENT, onStale);
    check();
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', check);
      window.removeEventListener(STALE_EVENT, onStale);
    };
  }, [enabled]);
  return remote;
}

export default function VersionBanner() {
  const { pathname } = useLocation();
  const staff = isStaffPath(pathname);
  const remote = useRemoteVersion(staff);
  const dirty = useIsDirty();
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  const [snoozedUntilTick, setTick] = useState(0); // re-render after Later
  const ref = useRef(null);

  useEffect(() => {
    const on = () => setOnline(true); const off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  const important = !!remote?.important;
  // Important updates can't be snoozed. The snooze check re-runs on each render (the 5-min poll and any state change bring it back).
  const versionVisible = staff && online && !!remote && (important || !isSnoozed());
  const auth = useOptionalAuth();
  const tenantApp = staff && pathname.split('/')[1] !== 'platform'; // notices belong to the tenant app, not the platform admin pages
  const { notice, dismiss } = usePlatformNotice(tenantApp && online, auth?.user?.id);
  const noticeVisible = tenantApp && online && !versionVisible && !!notice;
  const visible = versionVisible || noticeVisible;

  // Publish the strip's height so everything fixed below starts under it (0 when hidden).
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--app-banner-h', visible && ref.current ? `${ref.current.offsetHeight - OVERLAP}px` : '0px');
    // The app below the strip becomes a card while it shows (styles in tailwind.css, keyed on this attribute). No strip = no attribute = today's look.
    if (visible) root.setAttribute('data-app-banner', ''); else root.removeAttribute('data-app-banner');
    if (!visible || !ref.current) return undefined;
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (ref.current) root.style.setProperty('--app-banner-h', `${ref.current.offsetHeight - OVERLAP}px`); });
    ro?.observe(ref.current);
    return () => { ro?.disconnect(); root.style.setProperty('--app-banner-h', '0px'); root.removeAttribute('data-app-banner'); };
  }, [visible]);

  // Snooze expiry: wake the component when the 30 minutes are up even if nothing else re-renders it.
  useEffect(() => {
    if (!remote || important) return undefined;
    const t = setInterval(() => setTick((n) => n + 1), 60 * 1000);
    return () => clearInterval(t);
  }, [remote, important]);

  if (!visible) return null;

  if (!versionVisible) {
    return (
      <div ref={ref} role="status" aria-live="polite" data-version-banner data-notice data-tone={notice.tone}
        className="version-banner relative z-app-banner flex items-start justify-center gap-2 text-[13.5px] pl-4 pr-11 md:pl-12 md:pr-12">
        <NoticeContent notice={notice} onDismiss={() => dismiss(notice.id)} />
      </div>
    );
  }

  const text = important
    ? 'Important update ready. Please refresh when you finish this step'
    : dirty ? 'A new version is ready. Save your changes first, then refresh' : 'A new version of Zennly is ready';

  return (
    <div
      ref={ref}
      role="status"
      aria-live="polite"
      data-version-banner
      className="version-banner relative z-app-banner flex items-center justify-center gap-2 text-primary-deep text-[13.5px] pl-4 pr-12 md:pl-12"
    >
      <Icon name="RefreshCw" size={16} className="flex-none" />
      {important && <span className="flex-none rounded-full bg-white border border-primary/30 text-primary text-[11px] font-semibold px-2 py-px">Important</span>}
      <span className="font-medium truncate max-md:hidden">{text}</span>
      <span className="font-medium truncate md:hidden">{dirty && !important ? 'Save, then refresh' : important ? 'Important update' : 'New version ready'}</span>
      {dirty ? (
        <Tooltip label="Save or close what you're editing first, so nothing is lost.">
          <button type="button" aria-disabled="true" onClick={(e) => e.preventDefault()}
            className="flex-none rounded-full border border-primary/50 text-primary/70 text-[12.5px] font-medium px-3 py-1 cursor-not-allowed max-md:min-h-[32px]">
            Save first
          </button>
        </Tooltip>
      ) : (
        <button type="button" onClick={() => window.location.reload()}
          className="flex-none rounded-full bg-primary text-primary-foreground text-[12.5px] font-semibold px-3 py-1 hover:bg-primary/90 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          <span className="max-md:hidden">Refresh now →</span><span className="md:hidden">Refresh →</span>
        </button>
      )}
      {!important && (
        <Tooltip label="Remind me in 30 min" className="absolute right-0 top-0 bottom-0 inline-flex">
          <button type="button" aria-label="Remind me in 30 minutes" onClick={() => { snooze(); setTick((n) => n + 1); }}
            className="w-11 h-full inline-flex items-center justify-center text-primary-deep hover:bg-primary/10">
            <Icon name="X" size={16} />
          </button>
        </Tooltip>
      )}
    </div>
  );
}
