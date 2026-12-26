import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import SearchBox from './SearchBox';
import Button from 'components/ui/Button';
import Icon from '../AppIcon';
import BottomSheet, { useMediaQuery } from './BottomSheet';
import { CONTROL } from './control';
import { MENU_ITEM } from './SideMenu';
import { Select, SelectItem } from 'components/base/select/select';

// Shared by the list pages' toolbars (Customers, Bookings): outside-click/Esc dismissal, the dashed "+ Filter" chip and a small menu.

export const useDismiss = (open, setOpen, ref) => {
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc, true); };
  }, [open, setOpen, ref]);
};

// Phone (< md): every filter chip / menu opens the shared BottomSheet (title, ×, 44px rows, check on the selected one, swipe / Esc / tap-outside to close)
// instead of a popover. >= md keeps the dropdowns.
export const usePhone = () => useMediaQuery('(max-width: 767.98px)');
const SHEET_ROWS = '[&_button]:min-h-11 [&_label]:min-h-11 [&_button]:px-4 [&_label]:px-4 [&_button]:py-2 [&_label]:py-2';
// The calendar toolbar's menu card (docs/DESIGN-SYSTEM.md §5); rows are MENU_ITEM. MENU_CHECK = the selected row's check, left of the label.
// Rows: the house MENU_ITEM at the calendar menus' 34 px height (MENU_ITEM alone collapses to 29 px: its spans keep line-height normal).
export const MENU_ROW = `${MENU_ITEM} min-h-[34px]`;
export const MENU_CARD = 'bg-background-primary-default border border-border-button-default rounded-[14px] shadow-dropdown p-1';
export const MENU_CHECK = (on) => <span className="w-4 shrink-0">{on && <Icon name="Check" size={16} className="text-accent-500" />}</span>;
export const MENU_BOX = 'w-4 h-4 rounded-[5px] border-border-button-default text-accent-500 focus:ring-accent-500/40';
// A list longer than this gets a search box on top (the calendar's team filter does the same).
const SEARCH_FROM = 8;

// A yes/no filter in the same dashed look as FilterChip ("+ Birthday this week"); once on, the caller shows a ClearableChip.
export const ToggleChip = ({ label, onClick }) => (
  <span className="h-9 max-md:h-11 rounded-full inline-flex items-center text-body-medium border border-dashed border-border-button-hover text-text-secondary hover:bg-background-primary-hover">
    <Button variant="ghost" size="sm" onClick={onClick} className="h-full rounded-full"><Icon name="Plus" size={16} />{label}</Button>
  </span>
);

// "All services", "All staff", "All categories", "All statuses"; a label that is not a plain noun ("Sold by", "Who", "Counts as") shows as it is.
export const allOptionText = (label) => {
  const l = String(label).toLowerCase();
  if (/\b(by|at|as|free|happened)$|^who$/.test(l)) return String(label);
  if (/(us|ss)$/.test(l)) return `All ${l}es`;
  if (/(s|ff)$/.test(l)) return `All ${l}`;
  return `All ${/[^aeiou]y$/.test(l) ? `${l.slice(0, -1)}ies` : `${l}s`}`;
};

// Dashed filter chip: "+ Therapist"; once set it turns solid with the value and an × to clear.
export const FilterChip = ({ label, value, options, onChange, selectedLabel }) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef(null);
  const phone = usePhone();
  useDismiss(open && !phone, setOpen, ref);
  useEffect(() => { if (!open) setQ(''); }, [open]);
  const set = value != null && value !== '';
  const needle = q.trim().toLowerCase();
  const shown = needle ? options.filter((o) => String(o.label).toLowerCase().includes(needle)) : options;
  const pick = (id) => { onChange(id); setOpen(false); };
  const search = options.length > SEARCH_FROM && (
    <SearchBox autoFocus={!phone} value={q} onChange={setQ} placeholder={`Search ${String(label).toLowerCase()}`} ariaLabel={`Search ${label}`} className="shrink-0 w-full" />
  );
  // Desktop: always the BoardUI Select (Customers data-table header; long lists scroll and type-ahead). Phone keeps the searchable bottom sheet.
  if (!phone) {
    const ALL = '__all';
    const l = String(label).toLowerCase();
    const allText = allOptionText(label);
    return (
      <Select aria-label={String(label)} isDisabled={options.length === 0} className="shrink-0" popoverClassName="min-w-40" selectedKey={set ? String(value) : ALL}
        onSelectionChange={(k) => onChange(k === ALL ? '' : options.find((o) => String(o.id) === String(k))?.id)}>
        <SelectItem id={ALL} textValue={allText}>{allText}</SelectItem>
        {options.map((o) => <SelectItem key={o.id} id={String(o.id)} textValue={String(o.label)}>{o.label}</SelectItem>)}
      </Select>
    );
  }
  const empty = options.length === 0 ? 'Nothing to filter by yet' : shown.length === 0 ? 'No match' : null;
  const rows = shown.map((o) => (
    <Button key={o.id} variant="ghost" size="sm" role="option" aria-selected={value === o.id} onClick={() => pick(o.id)} className="w-full justify-start shrink-0">
      {MENU_CHECK(value === o.id)}<span className="truncate">{o.label}</span>
    </Button>
  ));
  return (
    <div className="relative" ref={ref}>
      {/* Phone: the same look as the desktop Select ("All categorys ▾", grey, rounded-2lg); a tap opens the searchable bottom sheet. */}
      <span className={`h-10 rounded-2lg inline-flex items-center text-body-medium border border-border-button-default ${set ? 'bg-background-primary-default text-text-primary' : 'bg-background-secondary-default text-text-secondary'}`}>
        <Button variant="ghost" size="sm" onClick={() => setOpen((o) => !o)} className="h-full rounded-2lg" aria-haspopup="listbox" aria-expanded={open}>
          {set ? `${label}: ${selectedLabel}` : (() => { const l = String(label).toLowerCase(); return `All ${/(s|ff)$/.test(l) ? l : `${l}s`}`; })()}
          {!set && <Icon name="ChevronDown" size={16} />}
        </Button>
        {set && <Button variant="ghost" size="xs" iconOnly iconName="X" onClick={() => onChange('')} aria-label={`Clear ${label}`} className="mr-1 -ml-1" />}
      </span>
      {open && phone && (
        <BottomSheet isOpen onClose={() => setOpen(false)} title={label}>
          <div className="px-3 pt-1 pb-2 flex flex-col gap-1">
            {search}
            <div role="listbox" className={`flex flex-col gap-1 ${SHEET_ROWS}`}>
              {empty && <p className="px-4 py-3 text-body-regular text-text-tertiary">{empty}</p>}
              {rows}
            </div>
          </div>
        </BottomSheet>
      )}
      {open && !phone && (
        <div className={`absolute left-0 top-full mt-1.5 z-dropdown w-64 flex flex-col gap-1 ${MENU_CARD}`}>
          {search}
          {/* 8 rows of 34px + 7 gaps of 4px: an unscrolled long list ends on a whole row, never half of one. */}
          <div role="listbox" className="flex flex-col gap-1 max-h-[300px] overflow-y-auto">
            {empty && <p className="px-2 py-1.5 text-body-regular text-text-tertiary">{empty}</p>}
            {rows}
          </div>
        </div>
      )}
    </div>
  );
};

// One row of a Menu: regular text, muted icon, soft hover; `danger` is red. Use this in every row-actions menu, never a ghost Button.
export const MenuItem = ({ icon, danger = false, disabled = false, className = '', children, ...props }) => (
  <button type="button" role="menuitem" disabled={disabled} {...props}
    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 h-9 text-start text-body-regular outline-none transition-colors disabled:cursor-not-allowed disabled:text-text-disabled focus-visible:ring-2 focus-visible:ring-border-focus-ring ${danger ? 'text-text-error-primary enabled:hover:bg-error/10' : 'text-text-primary enabled:hover:bg-background-secondary-hover'} ${className}`}>
    {icon && <Icon name={icon} size={16} className={`shrink-0 ${danger || disabled ? '' : 'text-foreground-icon-secondary'}`} />}
    <span className="truncate">{children}</span>
  </button>
);

// `title` is required: it heads the phone sheet, so say what the menu chooses ("Sort by", "Columns"); never a generic "Options".
export const Menu = ({ trigger, children, title }) => {
  if (!title && import.meta.env?.DEV) console.error('ListToolbarKit Menu: `title` is required (it heads the phone sheet).');
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const panelRef = useRef(null);
  const [side, setSide] = useState('right'); // the panel hangs from the trigger's right edge; it flips to the left edge when that would put it outside the scroller / window
  const phone = usePhone();
  useDismiss(open && !phone, setOpen, ref);
  useLayoutEffect(() => {
    if (!open) { setSide('right'); return; }
    const el = panelRef.current;
    if (!el || phone) return;
    const r = el.getBoundingClientRect();
    const sc = el.closest('.content-scroll')?.getBoundingClientRect();
    const minX = Math.max(0, sc ? sc.left : 0);
    const maxX = Math.min(window.innerWidth, sc ? sc.right : window.innerWidth);
    if (side === 'right' && r.left < minX + 4) setSide('left');
    else if (side === 'left' && r.right > maxX - 4 && r.left - (r.right - maxX) >= minX) setSide('right');
  }, [open, phone, side]);
  return (
    <div className="relative" ref={ref}>
      {trigger(open, () => setOpen((o) => !o))}
      {open && phone && (
        <BottomSheet isOpen popover onClose={() => setOpen(false)} title={title}>
          <div className={`px-3 pt-1 pb-2 flex flex-col gap-1 ${SHEET_ROWS} [&_button]:w-full [&_button]:text-left [&_label]:flex`}>{children(() => setOpen(false))}</div>
        </BottomSheet>
      )}
      {open && !phone && <div ref={panelRef} className={`absolute ${side === 'left' ? 'left-0' : 'right-0'} top-full mt-1.5 z-dropdown min-w-[200px] flex flex-col gap-1 ${MENU_CARD}`}>{children(() => setOpen(false))}</div>}
    </div>
  );
};
