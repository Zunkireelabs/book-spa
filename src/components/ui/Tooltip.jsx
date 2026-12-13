import React, { useState, useRef, useId, useCallback, useLayoutEffect, useEffect } from 'react';
import { createPortal } from 'react-dom';

// Instant dark-pill tooltip (native `title` waits ~1s). Mouse hover + keyboard focus only: touch gets none (tap still acts on the target).
// Portal + semantic z token; sits above the target, flips below near the top edge.
const SHOW_DELAY = 60;     // ms
const WARM_WINDOW = 250;   // moving between neighbouring tooltips shows the next one at once (no flicker)
let lastHideAt = 0;

// A wrapper with className="contents" has no box of its own (so wrapping never shifts a layout); measure what it holds instead.
const rectOf = (el) => {
  if (getComputedStyle(el).display !== 'contents') return el.getBoundingClientRect();
  const r = document.createRange();
  r.selectNodeContents(el);
  return r.getBoundingClientRect();
};

// wrap: a long label (a list) wraps at ~280 px instead of running off in one line.
export default function Tooltip({ label, children, className = 'inline-flex', wrap = false }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const anchorRef = useRef(null);
  const tipRef = useRef(null);
  const timer = useRef(null);
  const id = useId();

  const show = useCallback((instant) => {
    clearTimeout(timer.current);
    // A trigger whose menu is open (aria-expanded) shows no tooltip: it would sit on the menu's corner.
    const go = () => { if (!anchorRef.current?.querySelector('[aria-expanded="true"]')) setOpen(true); };
    if (instant || Date.now() - lastHideAt < WARM_WINDOW) go(); else timer.current = setTimeout(go, SHOW_DELAY);
  }, []);
  const hide = useCallback(() => {
    clearTimeout(timer.current);
    setOpen(prev => { if (prev) lastHideAt = Date.now(); return false; });
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  useLayoutEffect(() => {
    if (!open || !anchorRef.current || !tipRef.current) return;
    const a = rectOf(anchorRef.current);
    const t = tipRef.current.getBoundingClientRect();
    const above = a.top - t.height - 6 >= 4;
    const left = Math.min(Math.max(a.left + a.width / 2 - t.width / 2, 4), window.innerWidth - t.width - 4);
    setPos({ left, top: above ? a.top - t.height - 6 : a.bottom + 6 });
  }, [open, label]);
  useEffect(() => { if (!open) setPos(null); }, [open]);

  if (!label) return children;
  return (
    <span
      ref={anchorRef}
      className={className}
      aria-describedby={open ? id : undefined}
      data-tt=""
      // pointerover bubbles: with nested tooltips only the innermost one under the pointer shows (like native title)
      onPointerOver={(e) => {
        if (e.pointerType !== 'mouse') return;
        if (e.target.closest('[data-tt]') === e.currentTarget) show(false); else hide();
      }}
      onPointerLeave={hide}
      onPointerDown={hide}
      onClick={hide} // keyboard Enter / Space opens a menu too
      // keyboard focus only: a menu that focuses its first row after a click must not pop that row's tooltip
      onFocus={(e) => { if (e.target.matches?.(':focus-visible')) show(true); }}
      onBlur={hide}
    >
      {children}
      {open && createPortal(
        <div ref={tipRef} id={id} role="tooltip"
          className={`fixed z-popover pointer-events-none px-2 py-1 rounded-md bg-text-primary text-white text-caption-1-regular leading-tight font-body shadow-spa-elevated ${wrap ? 'whitespace-normal w-max max-w-[280px]' : 'whitespace-nowrap'}`}
          style={{ left: pos ? pos.left : -9999, top: pos ? pos.top : -9999 }}>
          {label}
        </div>,
        document.body
      )}
    </span>
  );
}
