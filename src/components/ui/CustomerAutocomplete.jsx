import React, { useState, useRef, useEffect, useMemo, useCallback, useLayoutEffect } from 'react';
import { CONTROL } from './control';
import { MENU_CARD } from './ListToolbarKit';
import { MENU_ITEM } from './SideMenu';
import { formatPhoneGrouped } from '../../utils/phone';
import Icon from '../AppIcon';
import usePopoverIntoView from '../../hooks/usePopoverIntoView';
import { usePickerList, useServerCustomerSearch } from '../../lib/pickerData';
import Tooltip from 'components/ui/Tooltip';
import { Avatar } from './CustomerPickRow';

// Color tokens for the inline membership pill (mirrors MembershipsPanel).
const MEMBERSHIP_PILL_STYLES = {
  active:   'bg-success/10 text-success',
  lapsed:   'bg-warning/10 text-warning',
  pending:  'bg-amber-100 text-amber-800',
  depleted: 'bg-gray-100 text-gray-600',
};

const NO_CUSTOMERS = [];
const CustomerAutocomplete = ({
  value,
  onChange,
  onSelect,
  branchId,
  searchBy = 'name',
  placeholder = searchBy === 'phone' ? '98XXXXXXXX'
    : searchBy === 'email' ? 'Enter customer email'
    : searchBy === 'any' ? 'Search by name, phone or email…'
    : 'Enter customer name',
  inputClassName,
  inputMode,
  inputRef: externalRef,
  onBlur,
  required = false,
  id,
  ariaInvalid,
  ariaDescribedBy,
  customers: preloaded, // optional: a customer list the caller already loaded (skips this component's own fetch)
}) => {
  // ZNLY-474: the branch's customers come from the shared picker store (ready before this field is touched), not a fetch of its own.
  const store = usePickerList('customers', branchId, !preloaded);
  const customers = preloaded || store.data || NO_CUSTOMERS;
  const listReady = !!preloaded || store.ready;
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const containerRef = useRef(null);
  const listRef = useRef(null);
  const internalRef = useRef(null);
  // Suggestions open only after the user types, and stay closed after one is picked (until they type again): a pick rewrites
  // other fields, which would otherwise re-open this list (and the sibling field's) over the form.
  const typedRef = useRef(false);
  // A value change that did not come from this input (a pick made in a sibling field) also closes the list and clears `typed`.
  const ownChangeRef = useRef(false);
  const prevValueRef = useRef(value);
  useLayoutEffect(() => {
    if (prevValueRef.current !== value) {
      if (!ownChangeRef.current) typedRef.current = false;
      prevValueRef.current = value;
    }
    ownChangeRef.current = false;
  }, [value]);
  const ref = externalRef || internalRef;

  // Filter suggestions client-side
  const localSuggestions = useMemo(() => {
    if (!value || value.trim().length < 2) return [];
    const term = value.toLowerCase();
    return customers
      .filter((c) => {
        if (searchBy === 'phone') return c.phone && c.phone.includes(term);
        if (searchBy === 'email') return c.email && c.email.toLowerCase().includes(term);
        if (searchBy === 'any') {
          // Phone is compared digits-only on both sides so a typed local number
          // still matches a stored international one — "9841221840" finds
          // "+977 9841221840", which a plain substring test would miss.
          const digits = term.replace(/\D/g, '');
          const phoneHit = digits.length >= 2
            && c.phone
            && c.phone.replace(/\D/g, '').includes(digits);
          return (
            (c.full_name && c.full_name.toLowerCase().includes(term))
            || (c.email && c.email.toLowerCase().includes(term))
            || phoneHit
          );
        }
        return c.full_name.toLowerCase().includes(term);
      })
      .slice(0, 8);
    // searchBy belongs in the deps: without it, switching mode kept the old
    // filter's results until the query changed.
  }, [value, customers, searchBy]);
  // The list is still loading, OR it has no match (a customer added on another device may not be in it yet): also ask the server (name / phone), one bounded request.
  const server = useServerCustomerSearch(branchId, value, (!listReady || localSuggestions.length === 0) && searchBy !== 'email' && typedRef.current);
  const suggestions = useMemo(() => {
    if (!server.rows.length) return localSuggestions;
    const seen = new Set(localSuggestions.map((c) => c.id));
    return [...localSuggestions, ...server.rows.filter((c) => !seen.has(c.id))].slice(0, 8);
  }, [localSuggestions, server.rows]);

  // Show/hide suggestions based on matches
  useEffect(() => {
    setShowSuggestions(typedRef.current && suggestions.length > 0);
    setFocusedIndex(-1);
  }, [suggestions]);
  const listIntoView = usePopoverIntoView(showSuggestions, suggestions.length); // ZNLY-325: keep the list clear of a panel's sticky footer

  // Close on click outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Scroll focused item into view
  useEffect(() => {
    if (listRef.current && focusedIndex >= 0) {
      const items = listRef.current.children;
      if (items[focusedIndex]) {
        items[focusedIndex].scrollIntoView({ block: 'nearest' });
      }
    }
  }, [focusedIndex]);

  const handleSelectCustomer = useCallback((customer) => {
    typedRef.current = false;
    onSelect(customer);
    setShowSuggestions(false);
  }, [onSelect]);

  const handleKeyDown = (e) => {
    if (!showSuggestions) return;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setFocusedIndex((prev) => Math.min(prev + 1, suggestions.length - 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setFocusedIndex((prev) => Math.max(prev - 1, 0));
        break;
      case 'Enter':
        if (focusedIndex >= 0 && focusedIndex < suggestions.length) {
          e.preventDefault();
          handleSelectCustomer(suggestions[focusedIndex]);
        }
        break;
      case 'Escape':
        setShowSuggestions(false);
        break;
      default:
        break;
    }
  };

  return (
    <div ref={containerRef} className={`relative ${searchBy === 'phone' ? 'flex-1 min-w-0' : ''}`}>
      <input
        ref={ref}
        id={id}
        aria-invalid={ariaInvalid || undefined}
        aria-describedby={ariaDescribedBy}
        type="text"
        inputMode={inputMode}
        value={value}
        onChange={(e) => {
          typedRef.current = true;
          ownChangeRef.current = true;
          setTimeout(() => { ownChangeRef.current = false; }, 0);
          onChange(e.target.value);
        }}
        onKeyDown={handleKeyDown}
        onFocus={() => { if (typedRef.current && suggestions.length > 0) setShowSuggestions(true); }}
        onBlur={onBlur}
        required={required}
        placeholder={placeholder}
        className={inputClassName || CONTROL}
      />

      {showSuggestions && (
        <div
          ref={(n) => { listRef.current = n; listIntoView(n); }}
          className={`absolute top-full mt-1 w-full min-w-[280px] max-w-[calc(100vw-2rem)] ${MENU_CARD} z-dropdown max-h-72 overflow-y-auto ${searchBy === 'phone' ? 'right-0' : 'left-0'}`}
        >
          {suggestions.map((customer, index) => {
            const m = customer.primaryMembership;
            const pillClass = m ? (MEMBERSHIP_PILL_STYLES[m.status] || MEMBERSHIP_PILL_STYLES.pending) : '';
            return (
              <button
                key={customer.id}
                type="button"
                onClick={() => handleSelectCustomer(customer)}
                onMouseEnter={() => setFocusedIndex(index)}
                className={`${MENU_ITEM} gap-3! min-h-[56px] justify-between ${focusedIndex === index ? 'bg-background' : ''}`}
              >
                {/* Same row as the customer picker's: initial avatar · name over phone. */}
                <Avatar type="existing" name={customer.full_name} />
                <span className="flex-1 min-w-0">
                  <span className="block truncate text-body-medium text-text-primary">{customer.full_name}</span>
                  {/* In 'any' mode the match may have been on email, so show it —
                      otherwise a row matched by email looks like a false hit. */}
                  {(customer.phone || (searchBy === 'any' && customer.email)) && (
                    <span className="block truncate text-caption-1-regular text-text-secondary">
                      {[customer.phone && formatPhoneGrouped(customer.phone), searchBy === 'any' && customer.email].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </span>
                {m && (
                  <Tooltip label={[m.tierName, m.membershipNumber, m.status !== 'active' ? m.status : null].filter(Boolean).join(' · ')} className="contents"><span
                    className={`shrink-0 max-w-26 truncate inline-flex items-center px-1.5 py-0.5 rounded-full text-caption-1-medium tracking-wide ${pillClass}`}
                  >
                    {m.tierName || m.membershipNumber}
                    {m.status !== 'active' && ` · ${m.status}`}
                  </span></Tooltip>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default CustomerAutocomplete;
