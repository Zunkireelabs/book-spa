import React, { useState } from 'react';
import Icon from '../AppIcon';
import CustomSelect from './CustomSelect';
import Tooltip from 'components/ui/Tooltip';
import SearchBox from './SearchBox';
import { Select, SelectItem } from 'components/base/select/select';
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

  // The BoardUI data-table header: "Total Results / N" on the left; presets, dates, Select filters, pill search on the right.
  const total = count != null ? `${count.value}${count.label ? ` ${count.label}` : ''}` : resultCount ? `${resultCount.filtered} of ${resultCount.total}` : null;
  const ALL = (v) => String(v);
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 bg-background-primary-default rounded-2xl border border-border p-3 ${className}`}>
      {total != null && (
        <div className="mr-2 shrink-0">
          <p className="text-body-medium text-text-tertiary">Total Results</p>
          <p className="text-body-medium tabular-nums text-text-primary">{total}</p>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5 sm:justify-end">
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
        {mobilePresetDropdown}
        {dateRange && (
          <div className={`${isMobileCustomMode ? 'flex' : 'hidden'} lg:flex items-center flex-wrap lg:flex-nowrap gap-1 sm:gap-2 min-w-0`}>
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
        {filters.map((filter, index) => (
          <Select key={index} aria-label={filter.ariaLabel || filter.label || 'Filter'} className="shrink-0" popoverClassName="min-w-40"
            selectedKey={ALL(filter.value)} onSelectionChange={(k) => filter.onChange(filter.options.find((o) => ALL(o.value) === String(k))?.value)}>
            {filter.options.map((o) => <SelectItem key={ALL(o.value)} id={ALL(o.value)} textValue={String(o.label)}>{o.label}</SelectItem>)}
          </Select>
        ))}
        {search && <SearchBox value={search.value} onChange={search.onChange} placeholder={search.placeholder || 'Search...'} ariaLabel={search.placeholder || 'Search'} className="w-full sm:w-[260px]" />}
        {hasActiveFilters && onClear && (
          <Tooltip label="Clear filters" className="contents"><Button variant="ghost" size="small" iconOnly aria-label="Clear filters" onClick={onClear}
            icon={<Icon name="X" />} className="text-foreground-icon-secondary!" /></Tooltip>
        )}
      </div>
    </div>
  );
};

export default FilterBar;
