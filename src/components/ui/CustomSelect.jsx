import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import Icon from '../AppIcon';

const SIZE_CLASSES = {
  sm: 'h-9 px-3 text-sm',
  md: 'h-10 px-3 text-sm',
  lg: 'h-11 px-3 text-sm', // 44px phone touch target
};

const CustomSelect = ({
  value,
  onChange,
  options = [],
  placeholder = 'Select...',
  disabled = false,
  className = '',
  size = 'md',
  error = false,
  valueClassName = '',
  searchable = false,
  // Optional explicit dropdown width + anchor side — lets a narrow trigger (e.g.
  // an inline "Select staff" button) open a wider menu without the menu's width
  // being locked to the trigger's own width (the w-full default below). Anchor
  // 'right' grows the menu leftward from the trigger's right edge instead of
  // rightward from its left edge, so a narrow trigger near a panel's right edge
  // doesn't push the menu past the panel boundary.
  menuWidth,
  menuAlign = 'left',
  openDown = false, // always open below the trigger (a sheet that scrolls to the list, never flipped upward out of view)
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const [searchTerm, setSearchTerm] = useState('');
  const [openUpward, setOpenUpward] = useState(false);
  const dropdownRef = useRef(null);
  const listRef = useRef(null);
  const searchInputRef = useRef(null);

  const selectedOption = options.find((opt) => String(opt.value) === String(value));
  const displayLabel = selectedOption ? selectedOption.label : placeholder;

  // Filter options when searchable. Ranked by match position — an earlier
  // match in searchLabel outranks a later one (e.g. a phone-first searchLabel
  // means a phone-digit search surfaces above a same-position name match).
  const filteredOptions = useMemo(() => {
    if (!searchable || !searchTerm.trim()) return options;
    const term = searchTerm.toLowerCase();
    return options
      .map((opt) => ({ opt, idx: (opt.searchLabel || opt.label).toLowerCase().indexOf(term) }))
      .filter(({ idx }) => idx !== -1)
      .sort((a, b) => a.idx - b.idx)
      .map(({ opt }) => opt);
  }, [options, searchTerm, searchable]);

  // Close on click outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  // Reset search term and focused index when opening/closing
  useEffect(() => {
    if (isOpen) {
      setSearchTerm('');
      const idx = filteredOptions.findIndex((opt) => String(opt.value) === String(value));
      setFocusedIndex(idx >= 0 ? idx : 0);
      // Auto-focus search input when searchable
      if (searchable) {
        setTimeout(() => searchInputRef.current?.focus(), 0);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, value, searchable]);

  // Reset focused index when filtered options change
  useEffect(() => {
    if (isOpen && searchable) {
      setFocusedIndex(filteredOptions.length > 0 ? 0 : -1);
    }
  }, [filteredOptions, isOpen, searchable]);

  // Scroll focused item into view
  useEffect(() => {
    if (isOpen && listRef.current && focusedIndex >= 0) {
      const items = listRef.current.children;
      if (items[focusedIndex]) {
        items[focusedIndex].scrollIntoView({ block: 'nearest' });
      }
    }
  }, [focusedIndex, isOpen]);

  const handleSelect = useCallback(
    (optionValue) => {
      onChange(optionValue);
      setIsOpen(false);
    },
    [onChange]
  );

  const handleKeyDown = useCallback(
    (e) => {
      if (disabled) return;

      switch (e.key) {
        case 'Escape':
          e.preventDefault();
          setIsOpen(false);
          break;
        case 'Enter':
          e.preventDefault();
          if (isOpen && focusedIndex >= 0 && focusedIndex < filteredOptions.length) {
            handleSelect(filteredOptions[focusedIndex].value);
          } else if (!isOpen) {
            setIsOpen(true);
          }
          break;
        case ' ':
          if (!searchable || !isOpen) {
            e.preventDefault();
            if (isOpen && focusedIndex >= 0 && focusedIndex < filteredOptions.length) {
              handleSelect(filteredOptions[focusedIndex].value);
            } else {
              setIsOpen(true);
            }
          }
          break;
        case 'ArrowDown':
          e.preventDefault();
          if (!isOpen) {
            setIsOpen(true);
          } else {
            setFocusedIndex((prev) => Math.min(prev + 1, filteredOptions.length - 1));
          }
          break;
        case 'ArrowUp':
          e.preventDefault();
          if (isOpen) {
            setFocusedIndex((prev) => Math.max(prev - 1, 0));
          }
          break;
        default:
          break;
      }
    },
    [disabled, isOpen, focusedIndex, filteredOptions, handleSelect, searchable]
  );

  const toggleOpen = () => {
    if (disabled) return;
    if (!isOpen && dropdownRef.current) {
      const rect = dropdownRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      setOpenUpward(!openDown && spaceBelow < 240);
    }
    setIsOpen(!isOpen);
  };

  return (
    <div ref={dropdownRef} className="relative">
      <button
        type="button"
        onClick={toggleOpen}
        onKeyDown={handleKeyDown}
        disabled={disabled}
        className={`
          field-text flex items-center justify-between gap-2 w-full
          border ${error ? 'border-error' : 'border-border'} rounded-spa bg-surface
          font-body font-body-normal
          focus:outline-hidden focus:ring-2 focus:ring-primary/50 focus:border-primary
          disabled:opacity-50 disabled:cursor-not-allowed
          spa-transition-fast cursor-pointer
          ${SIZE_CLASSES[size] || SIZE_CLASSES.md}
          ${className}
        `}
      >
        <span
          className={`truncate ${
            !selectedOption
              ? 'text-text-secondary'
              : valueClassName || 'text-text-primary'
          }`}
        >
          {selectedOption?.swatch && <span aria-hidden="true" className="inline-block w-3 h-3 rounded-full border border-black/20 mr-2 align-[-1px]" style={{ backgroundColor: selectedOption.swatch }} />}{displayLabel}
        </span>
        <Icon
          name="ChevronDown"
          size={14}
          className={`text-text-secondary shrink-0 transition-transform ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          className={`absolute ${menuAlign === 'right' ? 'right-0' : 'left-0'} ${
            menuWidth ? '' : 'w-full min-w-[120px]'
          } bg-white border border-gray-200 rounded-md shadow-lg z-dropdown py-1 max-h-60 overflow-hidden flex flex-col ${
            openUpward ? 'bottom-full mb-1' : 'top-full mt-1'
          }`}
          style={menuWidth ? { width: menuWidth } : undefined}
          role="listbox"
        >
          {/* Search input */}
          {searchable && (
            <div className="px-2 py-1.5 border-b border-gray-100 shrink-0">
              <div className="relative">
                <Icon name="Search" size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-text-secondary" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Search..."
                  className="w-full pl-7 pr-2 py-1.5 text-sm border border-border rounded-sm bg-surface text-text-primary placeholder:text-text-secondary/50 focus:outline-hidden focus:ring-1 focus:ring-primary/30"
                  onClick={(e) => e.stopPropagation()}
                />
              </div>
            </div>
          )}

          {/* Options list */}
          <div ref={listRef} className="overflow-y-auto flex-1">
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-3 text-sm text-text-secondary text-center">
                No results found
              </div>
            ) : (
              filteredOptions.map((opt, index) => {
                const isSelected = String(value) === String(opt.value);
                const isFocused = focusedIndex === index;
                const isOptionDisabled = opt.disabled;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={isOptionDisabled}
                    onClick={() => !isOptionDisabled && handleSelect(opt.value)}
                    onMouseEnter={() => !isOptionDisabled && setFocusedIndex(index)}
                    className={`w-full text-left px-3 py-2 text-sm ${
                      isOptionDisabled
                        ? 'text-text-secondary/50 cursor-not-allowed bg-gray-50/50'
                        : isFocused
                          ? 'bg-gray-100'
                          : isSelected
                            ? 'bg-gray-50'
                            : ''
                    } ${
                      isOptionDisabled ? '' : isSelected ? 'text-primary font-medium' : 'text-gray-700'
                    } ${isOptionDisabled ? '' : 'hover:bg-gray-50'}`}
                  >
                    {opt.swatch && <span aria-hidden="true" className="inline-block w-3 h-3 rounded-full border border-black/20 mr-2 align-[-1px]" style={{ backgroundColor: opt.swatch }} />}{opt.label}{opt.suffix && <span className="ml-1.5 text-text-tertiary font-normal">{opt.suffix}</span>}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default CustomSelect;
