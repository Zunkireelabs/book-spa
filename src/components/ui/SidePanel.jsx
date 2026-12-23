import { CloseButton } from 'components/base/buttons/close-button';
import Button from 'components/ui/Button';
import React, { useEffect, useId, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../AppIcon';
// Hand-off: call right before one docked panel closes and another opens in its place (New booking -> the booking it just made).
// Within the next 1.5 s a closing panel vanishes at once and an opening one appears already in place: no slide-out then slide-in.
let handoffUntil = 0;
export const markPanelHandoff = () => { handoffUntil = Date.now() + 1500; };
const handoffNow = () => Date.now() < handoffUntil;
export const PANEL_WIDTH = 420; // px; default docked-panel width at lg+ (form/peek panels)
// ONE width for every panel that does booking work over the calendar (view booking, New booking, Assign list): 640 on wide screens,
// shrinking (never below 460) so the calendar isn't starved. Docked (lg+) only; below lg the panel is a sheet as before.
export const PANEL_WIDTH_BOOKING = 'min(640px, max(460px, 100vw - 640px))';
// Room the docked panel takes beyond its own width: 12px to the screen edge (BoardUI Drawer) + the 40px button column
// outside its left edge and the 12px gap before it. Content beside the panel reserves width + PANEL_INSET.
export const PANEL_INSET = 12 + 12 + 40;
export const bookingPanelPx = (viewportW) => Math.min(640, Math.max(460, viewportW - 640)); // same rule in px, for JS that needs a number

function useMediaQuery(query) {
  const get = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

// Generic right-hand panel shell (header with ×, scrolling body, sticky footer).
//  * lg+ (>=1024px): a fixed, full-height overlay on the right (420px, hairline left border, soft shadow, NO scrim) that slides in.
//    Nothing underneath moves or reflows; pages keep the draft visible by scrolling their own content (see CalendarGrid).
//  * below lg: a right-hand sheet (full-screen under 640px) with a light scrim covering the whole viewport.
// `onClose` is called for ×, Esc and the scrim — callers put any dirty-draft guard behind it. Both variants are portalled to <body>.
// `header`: replaces the default title row entirely (the caller then renders its own × and the element with `titleId`).
// `sideActions`: extra round buttons stacked under the × outside the left edge (also with a custom `header`, which then omits its own ×).
// `width`: any CSS width for the docked panel (default 420px), booking-work panels pass PANEL_WIDTH_BOOKING.
const SidePanel = ({ isOpen, title, onClose, onBack, children, footer, headerExtra, header, sideActions, titleId: titleIdProp, width = `${PANEL_WIDTH}px` }) => {
  const docked = useMediaQuery('(min-width: 1024px)');
  const autoId = useId();
  const titleId = titleIdProp || `side-panel-title-${autoId}`;

  // Keep content mounted during the close transition (docked), then unmount so nothing stays focusable.
  const [mounted, setMounted] = useState(isOpen);
  useEffect(() => {
    if (isOpen) { setMounted(true); return undefined; }
    const t = setTimeout(() => setMounted(false), 300); // the slide-out's length
    return () => clearTimeout(t);
  }, [isOpen]);

  const [instant, setInstant] = useState(false); // open with no slide (hand-off)
  useLayoutEffect(() => {
    if (!handoffNow()) return undefined;
    if (isOpen) {
      setMounted(true); setShown(true); setInstant(true);
      let r2; const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => setInstant(false)); });
      return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2); };
    }
    setMounted(false); setShown(false);
    return undefined;
  }, [isOpen]);

  // `shown` flips one frame after mount/open so the slide-in transition actually runs (and back on close).
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!isOpen) { setShown(false); return undefined; }
    const raf = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(raf);
  }, [isOpen]);

  // Esc closes (through the caller's guard) unless an inner control already handled it.
  useEffect(() => {
    if (!isOpen) return undefined;
    // Deferred a tick so an inner popover/menu that handles the same Esc (and calls preventDefault) closes first, regardless of
    // listener registration order; the panel only closes on an Esc nothing else claimed.
    let t;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      clearTimeout(t);
      t = setTimeout(() => { if (!e.defaultPrevented) onClose?.(); }, 0);
    };
    document.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); document.removeEventListener('keydown', onKey); };
  }, [isOpen, onClose]);

  const inner = (
    <div
      role="dialog"
      aria-modal={docked ? 'false' : 'true'}
      aria-labelledby={titleId}
      className={`drawer-type h-full flex flex-col bg-surface ${docked ? 'rounded-3xl overflow-hidden' : ''}`}
      style={{ width: '100%' }}
    >
      {header ? <div className="shrink-0 bg-surface">{header}</div> : <div className="h-14 shrink-0 flex items-center justify-between gap-2 px-5 border-b border-border bg-surface">
        <div className="flex items-center gap-1 min-w-0">
          <h3 id={titleId} className="font-heading text-headline-medium text-text-primary truncate">{title}</h3>
        </div>
        {!docked && <div className="flex items-center gap-2 [&_button]:size-10 [&_button]:rounded-full [&_button]:bg-surface [&_button]:ring-1 [&_button]:ring-border [&_button]:shadow-spa-elevated [&_[data-existing-birthday]]:size-10 [&_[data-existing-birthday]]:bg-surface [&_button]:text-foreground-icon-secondary [&_button:hover]:bg-background-tertiary-default [&_button:hover]:text-text-primary">{/* phone: the same round white buttons as the desktop side stack */}
          {headerExtra}
          <CloseButton size="md" onClick={onClose} aria-label="Close" />
        </div>}
      </div>}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        {/* Back sits under the header, just above the content, in every panel (same place as the booking panel). */}
        {onBack && <div className="px-4 pt-3"><Button variant="ghost" size="sm" iconName="ChevronLeft" onClick={onBack} aria-label="Back" className="-ms-2" data-panel-back>Back</Button></div>}
        {children}
      </div>
      {footer && <div className="shrink-0 border-t border-border bg-surface px-4 py-2.5">{footer}</div>}
    </div>
  );

  if (docked) {
    // Desktop: a floating drawer (BoardUI Drawer look: 12px inside the viewport, radius 3xl, slides in from past its edge while it
    // sharpens from a 4px blur, 300ms iOS sheet curve). No scrim, so the calendar beside it stays usable. Portalled to <body>.
    return mounted ? createPortal(
      <aside
        aria-hidden={!isOpen}
        data-side-panel="true"
        className={`fixed top-[calc(var(--app-banner-h)+12px)] right-3 bottom-3 z-modal rounded-3xl shadow-spa-modal transform-gpu ${instant ? 'transition-none' : 'transition-[translate,filter,opacity]'} duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] ${shown ? 'translate-x-0' : 'motion-safe:translate-x-[calc(100%+24px)] motion-safe:blur-[4px] motion-reduce:opacity-0'}`}
        style={{ width, maxWidth: 'calc(100vw - 24px)' }}
      >
        {/* Desktop: × and the panel's header actions float just outside its left edge (a custom `header` keeps its own). */}
        {(!header || sideActions) && (
          <div className={`absolute top-0 right-full mr-3 flex flex-col items-center gap-2 transition-opacity duration-200 [&>*]:shadow-spa-elevated [&>*]:ring-1 [&>*]:ring-border [&>*]:rounded-full [&_button]:size-10 [&_button]:rounded-full [&_button]:bg-surface [&_[data-existing-birthday]]:size-10 [&_[data-existing-birthday]]:bg-surface [&_button]:text-foreground-icon-secondary [&_button:hover]:bg-background-tertiary-default [&_button:hover]:text-text-primary ${shown ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
            <CloseButton size="md" onClick={onClose} aria-label="Close" />
            {headerExtra}
            {sideActions}
          </div>
        )}
        {inner}
      </aside>,
      document.body
    ) : null;
  }

  if (!isOpen) return null;
  // Portalled to <body>: an ancestor stacking context (e.g. the dashboard's `relative z-0` row) would otherwise trap
  // the overlay beneath the sticky app header, so the scrim would not cover the whole viewport.
  return createPortal(
    <>
      <div className={`fixed inset-0 z-modal modal-backdrop-frost md:bg-black/10 md:[backdrop-filter:none] md:[-webkit-backdrop-filter:none]`} onClick={onClose} aria-hidden="true" />
      <div className={`fixed top-2 right-2 bottom-2 sm:top-3 sm:right-3 sm:bottom-3 w-[calc(100%-16px)] sm:w-[400px] max-w-[calc(100%-16px)] z-modal rounded-3xl overflow-hidden shadow-spa-modal`}>
        {inner}
      </div>
    </>,
    document.body
  );
};

export default SidePanel;
