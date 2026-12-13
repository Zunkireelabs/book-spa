import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../AppIcon';
import Button from './Button';
import { buildPaymentMethodTree } from '../../services/paymentMethods';
import { placeFlyout } from '../../utils/flyoutPlacement';
import { MENU_CARD } from './ListToolbarKit';

// Flyout geometry for placement: `w-32` = 128px; each sub row is 32px (MENU_ITEM: py-1.5 + 20px line)
// inside a p-1 box.
const FLYOUT_WIDTH = 128;
const FLYOUT_ROW_HEIGHT = 32;
const FLYOUT_PADDING = 8;


// Hierarchical payment-method picker: top-level methods first, click a group (e.g.
// Card) to open a flyout submenu to its right showing the sub-options (Mastercard,
// Visa) — pick one and everything closes with the leaf value active. Replaces a
// flat CustomSelect so grouped methods don't get flattened into one long list.
//
// The flyout is rendered via a portal to document.body and positioned from the
// triggering row's own bounding rect — it must NOT be a normal descendant of the
// scrollable dropdown box, since that box's overflow-y-auto clips any content
// (like a right-side flyout) that extends past its edges, per the CSS rule that
// forces overflow-x to clip once overflow-y isn't `visible`.
const PaymentMethodSelector = ({
  value,
  onChange,
  paymentMethods,
  extraLeaf = null,
  placeholder = 'Select...',
  size = 'md',
  className = '',
  disabled = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [openSubmenu, setOpenSubmenu] = useState(null);
  const [submenuPos, setSubmenuPos] = useState(null); // { top, left, side }
  const containerRef = useRef(null);
  const flyoutRef = useRef(null);

  const tree = useMemo(() => {
    const base = buildPaymentMethodTree(paymentMethods);
    const extras = Array.isArray(extraLeaf) ? extraLeaf.filter(Boolean) : (extraLeaf ? [extraLeaf] : []);
    return extras.length > 0 ? [...base, ...extras] : base;
  }, [paymentMethods, extraLeaf]);

  const selectedLabel = useMemo(() => {
    for (const item of tree) {
      if (String(item.value) === String(value)) return item.label;
      const sub = (item.subMethods || []).find((s) => String(s.value) === String(value));
      if (sub) return sub.label;
    }
    return null;
  }, [tree, value]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      const insideMain = containerRef.current && containerRef.current.contains(e.target);
      const insideFlyout = flyoutRef.current && flyoutRef.current.contains(e.target);
      if (!insideMain && !insideFlyout) setIsOpen(false);
    };
    if (isOpen) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      // Always re-enter with no submenu open next time it opens.
      const t = setTimeout(() => setOpenSubmenu(null), 200);
      return () => clearTimeout(t);
    }
  }, [isOpen]);

  // The flyout is position: fixed from a rect measured at click time, so any
  // viewport change makes it stale — close it rather than leave it adrift.
  useEffect(() => {
    if (!openSubmenu) return undefined;
    const close = () => setOpenSubmenu(null);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [openSubmenu]);

  const toggleOpen = () => {
    if (disabled) return;
    setIsOpen((prev) => !prev);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
    }
  };

  const selectValue = (v) => {
    onChange(v);
    setIsOpen(false);
    setOpenSubmenu(null);
  };

  const toggleSubmenu = (item, e) => {
    if (openSubmenu === item.value) {
      setOpenSubmenu(null);
      return;
    }
    const rowRect = e.currentTarget.getBoundingClientRect();
    setSubmenuPos(placeFlyout(rowRect, {
      width: FLYOUT_WIDTH,
      height: item.subMethods.length * FLYOUT_ROW_HEIGHT + FLYOUT_PADDING,
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
    }));
    setOpenSubmenu(item.value);
  };

  const activeGroupItem = tree.find((item) => item.value === openSubmenu);

  return (
    <div ref={containerRef} className="relative" onKeyDown={handleKeyDown}>
      <Button
        variant="secondary"
        size={size === 'sm' ? 'sm' : 'md'}
        onClick={toggleOpen}
        disabled={disabled}
        fullWidth
        className={`justify-between gap-2 ${className}`}
      >
        <span className={`truncate ${selectedLabel ? 'text-text-primary' : 'text-text-secondary'}`}>
          {selectedLabel || placeholder}
        </span>
        <Icon
          name="ChevronDown"
          size={16}
          className={`text-text-secondary shrink-0 transition-transform`}
        />
      </Button>

      {isOpen && (
        <div
          className={`absolute left-0 top-full mt-1 w-48 max-w-[80vw] ${MENU_CARD} z-dropdown max-h-72 overflow-y-auto`}
        >
          {tree.map((item) => {
            const hasSub = (item.subMethods || []).length > 0;
            const isSubmenuOpen = openSubmenu === item.value;
            const isSelected = !hasSub && String(value) === String(item.value);
            const activeSub = hasSub && (item.subMethods || []).some((s) => String(s.value) === String(value));
            return (
              <Button
                key={item.value}
                variant={isSelected || activeSub || isSubmenuOpen ? 'secondary' : 'ghost'}
                size="sm"
                fullWidth
                onClick={(e) => (hasSub ? toggleSubmenu(item, e) : selectValue(item.value))}
                className="justify-between"
              >
                <span className="truncate">{item.label}</span>
                {hasSub ? (
                  <Icon
                    name={isSubmenuOpen && submenuPos?.side === 'left' ? 'ChevronLeft' : 'ChevronRight'}
                    size={16}
                    className="text-text-secondary shrink-0"
                  />
                ) : isSelected ? (
                  <Icon name="Check" size={16} className="text-accent-600 shrink-0" />
                ) : null}
              </Button>
            );
          })}
        </div>
      )}

      {isOpen && openSubmenu && activeGroupItem && submenuPos &&
        createPortal(
          <div
            ref={flyoutRef}
            className={`fixed z-popover w-32 max-w-[60vw] ${MENU_CARD} animate-fade-in`}
            style={{ top: submenuPos.top, left: submenuPos.left }}
          >
            {activeGroupItem.subMethods.map((sub) => {
              const isSubSelected = String(value) === String(sub.value);
              return (
                <Button
                  key={sub.value}
                  variant={isSubSelected ? 'secondary' : 'ghost'}
                  size="sm"
                  fullWidth
                  onClick={() => selectValue(sub.value)}
                  className="justify-between"
                >
                  <span className="truncate">{sub.label}</span>
                  {isSubSelected && <Icon name="Check" size={16} className="text-accent-600 shrink-0" />}
                </Button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
};

export default PaymentMethodSelector;
