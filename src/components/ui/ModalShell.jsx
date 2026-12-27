import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

// The one full-screen popup frame: portalled to <body> so the dim + blur cover the sidebar, header and any side panel
// (a plain `fixed` overlay inside the page only covers its own stacking context). Same frosted backdrop and z token as
// Checkout. Esc calls onClose (unless an open CustomSelect list owns the key); focus moves in on open and returns on close. With popups stacked, only the top one takes Esc.
// viewer: a dark full screen with no card; the children lay themselves out (the photo viewer).
export const MODAL_BACKDROP_CLASS = 'fixed inset-0 z-modal-overlay modal-backdrop-frost flex items-center justify-center p-4';

const VIEWER_BACKDROP_CLASS = 'fixed inset-0 z-modal-overlay flex flex-col bg-text-primary/95 text-white font-body outline-hidden';

// sheet: bottom sheet on phones (full width, pinned to the bottom, no gutter), centred card from sm up. The caller's className sizes the card.
const SHEET_BACKDROP_CLASS = MODAL_BACKDROP_CLASS.replace('items-center', 'items-end sm:items-center').replace('p-4', 'sm:p-4');

const ModalShell = ({ onClose, closeOnEscape = true, sheet = false, viewer = false, className = 'max-w-md', children, ...rest }) => {
  const frameRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const prev = document.activeElement;
    const frame = frameRef.current;
    if (frame && !frame.contains(document.activeElement)) frame.focus();
    const onKey = (e) => {
      if (e.key !== 'Escape' || !closeOnEscape) return;
      if (frame?.querySelector('[role="listbox"]')) return;
      const shells = document.querySelectorAll('[data-modal-shell]'); // DOM order = paint order: the last one is on top
      if (shells[shells.length - 1] !== frame) return;
      e.stopPropagation();
      onCloseRef.current?.();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      // A popup that replaces this one may already hold the focus (autofocus): leave it there.
      if (document.activeElement?.closest('[data-modal-shell]') && !frame?.contains(document.activeElement)) return;
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) prev.focus();
    };
  }, [closeOnEscape]);

  if (viewer) {
    return createPortal(
      <div className={VIEWER_BACKDROP_CLASS} role="dialog" aria-modal="true" tabIndex={-1} ref={frameRef} data-modal-shell="" {...rest}>{children}</div>,
      document.body
    );
  }

  return createPortal(
    <div className={sheet ? SHEET_BACKDROP_CLASS : MODAL_BACKDROP_CLASS} role="dialog" aria-modal="true" tabIndex={-1} ref={frameRef} data-modal-shell="" {...rest}>
      <div className={`bg-surface rounded-2xl spa-shadow-modal w-full animate-fade-in outline-hidden ${className}`}>
        {children}
      </div>
    </div>,
    document.body
  );
};

export default ModalShell;
