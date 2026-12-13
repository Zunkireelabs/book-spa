import React, { useState } from 'react';
import Icon from '../AppIcon';
import CustomSelect from './CustomSelect';
import Tooltip from 'components/ui/Tooltip';
import { CONTROL } from './control';
import { DateField } from './PanelFormKit';
import Button from './Button';

/**
 * Reusable FilterBar component for consistent filtering UI across the app.
 *
 * Renders a two-tier layout: an optional count chip + search on the first row,
 * then preset pills, date-range inputs and filter dropdowns on a second row.
 *
 * @example
 * <FilterBar
 *   count={{ value: 228, label: 'Leads' }}
 *   search={{ value, onChange, placeholder: "Search..." }}
 *   presets={[{ label: 'Last 7 Days', active: true, onClick: () => {} }]}
 *   dateRange={{ from, onFromChange, to, onToChange, max, onApply, applyDisabled, applyActive }}
 *   filters={[
 *     { value, onChange, options: [{ value: 'all', label: 'All' }] },
 *   ]}
 *   resultCount={{ filtered: 10, total: 100 }}
 *   onClear={() => {}}
 *   hasActiveFilters={true}
 * />
 */

const FilterBar = ({
  count,
  search,
  presets = [],
  dateRange,
  filters = [],
  resultCount,
  onClear,
  hasActiveFilters = false,
  className = '',
}) => {
  const hasTopRow = count != null || !!search;
  const hasFilterRow = presets.length > 0 || !!dateRange || filters.length > 0;
  const showMeta = !!resultCount || (hasActiveFilters && !!onClear);

  // "Custom" mode (below the lg breakpoint) — toggled when the user picks Custom
  // from the preset dropdown. Date inputs only render below lg while this is true
  // (or while the parent already reports applyActive — i.e. a custom range is in effect).
  const [mobileCustomOpen, setMobileCustomOpen] = useState(false);
  const isMobileCustomMode = mobileCustomOpen || !!dateRange?.applyActive;
  // Synthetic "Custom" option appended to the mobile preset dropdown when a
  // date range picker is available. Selected when no preset is active and we're
  // in custom mode.
  const presetMobileValue =
    (presets.find((p) => p.active) || {}).label
    || (isMobileCustomMode && dateRange ? 'Custom' : '');

  const meta = showMeta && (
    <div className="flex items-center gap-2 ml-auto shrink-0">
      {resultCount && (
        <span className="text-body-regular text-text-secondary whitespace-nowrap">
          {resultCount.filtered} of {resultCount.total}
        </span>
      )}
      {hasActiveFilters && onClear && (
        <Tooltip label="Clear filters" className="contents"><Button variant="ghost" size="small" iconOnly aria-label="Clear filters" onClick={onClear}
          icon={<Icon name="X" />} className="text-foreground-icon-secondary!" /></Tooltip>
      )}
    </div>
  );

  // On mobile, the second row only carries the date inputs + Apply (since
  // preset pills move into the search row as a dropdown). Hide it entirely
  // when not in custom mode and there are no `filters[]` to render.
  const showFilterRowMobile = isMobileCustomMode || filters.length > 0;

  // Mobile preset dropdown — declared once so it can render either in the
  // search row (when a top row exists) or in the filter row (when it doesn't).
  const mobilePresetDropdown = presets.length > 0 && (
    <div className="lg:hidden w-[160px] shrink-0">
      <CustomSelect
        size="sm"
        value={presetMobileValue}
        onChange={(label) => {
          if (label === 'Custom') {
            setMobileCustomOpen(true);
            return;
          }
          const match = presets.find((p) => p.label === label);
          if (match) {
            setMobileCustomOpen(false);
            match.onClick();
          }
        }}
        options={[
          ...presets.map((p) => ({ value: p.label, label: p.label })),
          ...(dateRange ? [{ value: 'Custom', label: 'Custom' }] : []),
        ]}
        placeholder="Period"
      />
    </div>
  );

  return (
    <div className={`flex flex-col bg-background-primary-default rounded-2xl border border-border ${className}`}>
      {/* Row 1 — count chip + search + (mobile) preset dropdown.
          Mobile layout puts the preset dropdown on the right of the search box. */}
      {hasTopRow && (
        <div className={`flex flex-wrap items-center gap-2 sm:gap-3 p-3 ${hasFilterRow ? 'border-b border-border' : ''}`}>
          {count != null && (
            <span className="hidden sm:inline-flex items-center h-9 px-3 rounded-2lg bg-background-secondary-default border border-border-button-default text-body-medium text-text-secondary whitespace-nowrap">
              {count.value}{count.label ? ` ${count.label}` : ''}
            </span>
          )}
          {search && (
            <div className="relative flex-1 min-w-0 sm:min-w-[200px]">
              <Icon name="Search" size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-foreground-icon-tertiary pointer-events-none" />
              <input
                type="text"
                placeholder={search.placeholder || 'Search...'}
                value={search.value}
                onChange={(e) => search.onChange(e.target.value)}
                className={`${CONTROL} ps-9! ${search.value ? 'pe-9!' : ''}`}
                aria-label={search.placeholder || 'Search'}
              />
              {search.value && (
                <Button
                  variant="ghost"
                  size="xs"
                  iconOnly
                  iconName="X"
                  aria-label="Clear search"
                  onClick={() => search.onChange('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2"
                />
              )}
            </div>
          )}
          {/* Mobile-only preset dropdown — sits to the right of the search box */}
          {mobilePresetDropdown}
          {!hasFilterRow && meta}
        </div>
      )}

      {/* Row 2 — preset pills (wide desktop, lg+), date range + Apply, filter dropdowns.
          Below lg, only renders when in Custom mode or filters[] is non-empty. */}
      {hasFilterRow && (
        // flex-wrap on every breakpoint (not lg:flex-nowrap + lg:overflow-x-auto) — an
        // overflow-x:auto container forces overflow-y to compute to auto too (CSS
        // overflow spec), which clips any dropdown's popover that opens below this row.
        // Wrapping to a second line keeps every filter dropdown fully visible instead.
        <div className={`${showFilterRowMobile ? 'flex' : 'hidden lg:flex'} flex-wrap items-center gap-2 p-3`}>
          {/* Preset pill buttons — wide desktop only (lg+) */}
          {presets.length > 0 && (
            <div className="hidden lg:flex flex-nowrap shrink-0 items-center gap-2">
              {presets.map((p) => (
                <Button key={p.label} variant="secondary" onClick={p.onClick} aria-pressed={!!p.active}
                  className={p.active ? 'bg-accent-50! border-accent-300! text-accent-700!' : ''}>
                  {p.label}
                </Button>
              ))}
            </div>
          )}

          {/* Mobile preset dropdown rendered in the filter row only when there's
              no top row to host it (rare). Normally it lives in the search row above. */}
          {!hasTopRow && mobilePresetDropdown}

          {/* Date range inputs.
              Wide desktop (lg+): always shown next to the preset pills.
              Below lg: only shown when the user picked "Custom" in the dropdown
                        or a custom range is already applied. */}
          {dateRange && (
            <div className={`${isMobileCustomMode ? 'flex' : 'hidden'} lg:flex items-center flex-wrap lg:flex-nowrap gap-1 sm:gap-2 flex-1 lg:flex-none min-w-0`}>
              {/* The app's date picker (mini month popover), not the browser's native date input. */}
              <div className="w-[140px] min-w-0 lg:shrink-0"><DateField value={dateRange.from} max={dateRange.max} onChange={dateRange.onFromChange} /></div>
              <span className="text-caption-1-medium text-text-tertiary shrink-0">to</span>
              <div className="w-[140px] min-w-0 lg:shrink-0"><DateField value={dateRange.to} max={dateRange.max} onChange={dateRange.onToChange} /></div>
              {dateRange.onApply && (
                <Button variant="secondary" onClick={dateRange.onApply} disabled={dateRange.applyDisabled} aria-pressed={!!dateRange.applyActive}
                  className={`whitespace-nowrap lg:shrink-0 ${dateRange.applyActive ? 'bg-accent-50! border-accent-300! text-accent-700!' : ''}`}>
                  Apply
                </Button>
              )}
            </div>
          )}

          {/* Filter Dropdowns */}
          {filters.map((filter, index) => (
            <div key={index} className="shrink-0">
              <CustomSelect
                value={filter.value}
                onChange={filter.onChange}
                options={filter.options}
                size="sm"
              />
            </div>
          ))}

          {meta}
        </div>
      )}
    </div>
  );
};

export default FilterBar;
