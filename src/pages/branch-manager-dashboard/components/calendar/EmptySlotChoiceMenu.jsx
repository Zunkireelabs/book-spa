import React, { useEffect, useRef } from 'react';
import Icon from '../../../../components/AppIcon';
import { DropdownItem } from 'components/base/dropdown/dropdown';

// Small popover shown after clicking an empty calendar slot, letting staff pick what to create
// there. Anchored at the click position (slotInfo.clientX/clientY), clamped on-screen.
// Content-agnostic on purpose: add an option (e.g. 3c's "Transfer staff") by appending to the
// `options` array built in index.jsx — { key, label, icon, onSelect } — with no change here.
const MENU_WIDTH = 220;
const ITEM_HEIGHT = 34; // MENU_ITEM row height, for the on-screen clamp

const EmptySlotChoiceMenu = ({ x, y, options, onClose, header = null }) => {
  const ref = useRef(null);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onClose();
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [onClose]);

  const height = options.length * ITEM_HEIGHT + 10 + (header ? 30 : 0);
  // No click coordinates (e.g. opened from the "+N" badge): centre it rather than pinning to 0,0.
  const hasPoint = x != null && y != null && (x > 0 || y > 0);
  const baseX = hasPoint ? x : (window.innerWidth - MENU_WIDTH) / 2;
  const baseY = hasPoint ? y : (window.innerHeight - height) / 2;
  const left = Math.min(Math.max(baseX, 8), window.innerWidth - MENU_WIDTH - 8);
  const top = Math.max(Math.min(baseY, window.innerHeight - height - 8), 8);

  return (
    <div
      ref={ref}
      role="menu"
      className="fixed z-popover bg-background-primary-default border border-border-button-default rounded-[14px] shadow-dropdown p-1"
      style={{ left, top, width: MENU_WIDTH }}
    >
      {header && (
        <div className="px-2 pt-1 pb-1.5 mb-1 border-b border-separator-border text-caption-1-medium text-warning" data-menu-reason="true">
          {header}
        </div>
      )}
      {options.map((opt) => (
        <DropdownItem
          key={opt.key}
          onSelect={() => { if (opt.disabled) return; onClose(); opt.onSelect(); }}
          className={opt.disabled ? 'text-text-tertiary cursor-not-allowed hover:bg-transparent' : ''}
        >
          <Icon name={opt.icon} size={16} className="text-foreground-icon-secondary shrink-0" />
          <span className="whitespace-nowrap">{opt.label}</span>
          {opt.disabled && opt.note && <span className="ml-auto text-caption-1-medium text-text-tertiary">{opt.note}</span>}
        </DropdownItem>
      ))}
    </div>
  );
};

export default EmptySlotChoiceMenu;
