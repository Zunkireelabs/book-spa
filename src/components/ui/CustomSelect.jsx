import React, { useState, useEffect, useMemo } from 'react';
import { CONTROL } from './control';
import Icon from '../AppIcon';
import { ComboBox, ComboBoxItem } from 'components/base/combobox/combobox';
import { Select, SelectItem } from 'components/base/select/select';

const rowContent = (o) => (
  <>
    {o.icon && <Icon name={o.icon} size={18} className="shrink-0 text-foreground-icon-secondary" />}
    {o.swatch && <span aria-hidden="true" className="inline-block w-3 h-3 rounded-full border border-black/20 shrink-0" style={{ backgroundColor: o.swatch }} />}
    <span className="truncate">{o.label}</span>
    {o.suffix && <span className="text-text-tertiary font-normal">{o.suffix}</span>}
  </>
);

// Non-searchable = the BoardUI Select (react-aria listbox, blur/scale motion, scroll fade). Trigger fills its box; the popover sits above modals (z-popover).
// react-aria places the list and flips it at the screen edge (no menuWidth / menuAlign any more; no caller used them).
const ListSelect = ({
  value, onChange, options = [], placeholder = 'Select...', disabled = false, className = '', size = 'md', error = false, valueClassName = '', compact = false,
}) => {
  const items = useMemo(() => options.map((o) => ({ ...o, id: String(o.value) })), [options]);
  const selected = items.find((o) => o.id === String(value));
  return (
    <Select
      aria-label={placeholder}
      size={size === 'sm' ? 'sm' : 'md'}
      placeholder={placeholder}
      items={items}
      selectedKey={selected ? selected.id : null}
      onSelectionChange={(key) => { const o = items.find((x) => x.id === String(key)); if (o) onChange(o.value); }}
      disabledKeys={items.filter((o) => o.disabled).map((o) => o.id)}
      isDisabled={disabled}
      isInvalid={error}
      compact={compact}
      className={`w-full ${className}`}
      triggerClassName={`aria-expanded:rounded-b-none aria-expanded:border-b-transparent ${error ? 'border-error!' : ''} ${size === 'lg' ? 'min-h-11' : size === 'md' ? 'h-9 max-md:h-11' : ''} ${!selected ? 'text-text-secondary' : valueClassName}`}
      // The open list joins the field as one box (no gap, no second outline); the 4px popover offset is pulled back with -mt-1.
      popoverClassName="z-popover min-w-[max(120px,var(--trigger-width))] data-[placement=bottom]:-mt-1 data-[placement=bottom]:rounded-t-none data-[placement=bottom]:border-t-0"
      renderValue={({ isPlaceholder, defaultChildren }) => (isPlaceholder || !selected ? defaultChildren : rowContent(selected))}
    >
      {(o) => <SelectItem id={o.id} textValue={o.label} className={(st) => (st.isSelected && !st.isFocused ? 'bg-transparent!' : '')}>{rowContent(o)}</SelectItem>}
    </Select>
  );
};

// Searchable = the BoardUI ComboBox (type to filter, check on the chosen row, opens at the field's width). Everything else keeps the list above.
// Matches rank by position like before; the popover sits above modals (z-popover). menuWidth / menuAlign do not apply: the list is as wide as the field.
const SearchableSelect = ({ value, onChange, options = [], placeholder = 'Select...', disabled = false, className = '', size = 'md', error = false }) => {
  const selected = options.find((o) => String(o.value) === String(value));
  const [input, setInput] = useState(selected?.label ?? '');
  useEffect(() => { setInput(selected?.label ?? ''); }, [selected?.label]);
  const items = useMemo(() => {
    const term = input.trim().toLowerCase();
    const all = options.map((o) => ({ ...o, id: String(o.value) }));
    if (!term || input === selected?.label) return all;
    return all
      .map((o) => ({ o, idx: (o.searchLabel || o.label).toLowerCase().indexOf(term) }))
      .filter(({ idx }) => idx !== -1)
      .sort((a, b) => a.idx - b.idx)
      .map(({ o }) => o);
  }, [options, input, selected?.label]);

  return (
    <ComboBox
      aria-label={placeholder}
      size={size === 'sm' ? 'small' : 'medium'}
      placeholder={placeholder}
      items={items}
      selectedKey={selected ? String(selected.value) : null}
      onSelectionChange={(key) => { const o = options.find((x) => String(x.value) === String(key)); if (o) onChange(o.value); }}
      inputValue={input}
      onInputChange={setInput}
      onOpenChange={(open) => { if (!open) setInput(selected?.label ?? ''); }}
      isDisabled={disabled}
      isInvalid={error}
      menuTrigger="focus"
      popoverClassName="z-popover"
      className={className}
    >
      {(o) => (
        <ComboBoxItem id={o.id} textValue={o.label} isDisabled={o.disabled}>
          {o.icon && <Icon name={o.icon} size={18} className="shrink-0 text-foreground-icon-secondary" />}
          {o.swatch && <span aria-hidden="true" className="inline-block w-3 h-3 rounded-full border border-black/20 shrink-0" style={{ backgroundColor: o.swatch }} />}
          <span className="truncate">{o.label}</span>
          {o.suffix && <span className="text-text-tertiary font-normal">{o.suffix}</span>}
        </ComboBoxItem>
      )}
    </ComboBox>
  );
};

const CustomSelect = (props) => (props.searchable ? <SearchableSelect {...props} /> : <ListSelect {...props} />);

export default CustomSelect;
