import React from 'react';
import Button from 'components/ui/Button';
import { createPortal } from 'react-dom';
import Icon from '../AppIcon';
import BottomSheet, { useMediaQuery } from './BottomSheet';

// The ⋮ menu of a service (BoardUI compact dropdown): a standard dropdown under the ⋮, right edges aligned, flipped above when there is no room below.
// In a portal: the panels scroll, so a menu inside one would be clipped. `children(close)` is the menu content.
export const MENU_ITEM = 'w-full flex items-center gap-2 px-2 py-1.5 rounded-[10px] text-body-medium font-medium text-left hover:bg-background disabled:opacity-40 disabled:hover:bg-transparent';
export const MENU_DIVIDER = <div className="-mx-1 h-px bg-border" />;

// `shift`: px to slide the menu right of the ⋮ (a menu beside a close button lines up with the button's right edge).
const SideMenu = ({ label, children, shift = 0 }) => {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef(null);
  const popRef = React.useRef(null);
  const [pos, setPos] = React.useState(null);
  const phone = useMediaQuery('(max-width: 767.98px)'); // a phone gets a bottom sheet
  const toggle = () => { setPos(null); setOpen((v) => !v); };
  // Placed after it renders, so the flip uses the menu's real height.
  React.useLayoutEffect(() => {
    if (!open || phone || !popRef.current) return;
    const b = ref.current.getBoundingClientRect();
    const { width, height } = popRef.current.getBoundingClientRect();
    const below = b.bottom + 4;
    const top = below + height <= window.innerHeight - 8 ? below : Math.max(8, b.top - 4 - height);
    setPos({ left: Math.min(Math.max(8, b.right + shift - width), window.innerWidth - width - 8), top });
  }, [open, phone]);
  React.useEffect(() => {
    if (!open || phone) return undefined;
    const close = () => setOpen(false);
    const away = (e) => { if (!ref.current?.contains(e.target) && !popRef.current?.contains(e.target)) close(); };
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }; // claimed: the panel must not close too
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    window.addEventListener('scroll', close, true); window.addEventListener('resize', close);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [open, phone]);
  return (
    <div className="relative shrink-0" ref={ref}>
      <Button variant="ghost" size="small" iconOnly iconName="MoreVertical" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={toggle} data-row-menu />
      {open && phone && <BottomSheet isOpen title={label} onClose={() => setOpen(false)}><div role="menu" className="flex flex-col gap-1 pb-2">{children(() => setOpen(false))}</div></BottomSheet>}
      {open && !phone && createPortal(
        <div ref={popRef} role="menu" style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }} className="fixed w-64 bg-surface border border-border rounded-[14px] shadow-spa-elevated p-1 flex flex-col gap-1 z-popover">
          {children(() => setOpen(false))}
        </div>, document.body)}
    </div>
  );
};

export default SideMenu;
