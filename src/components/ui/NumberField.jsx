import React from 'react';
import { NumberField as BoardNumberField } from 'components/base/number-field/number-field';

// The house number field = the BoardUI NumberField (typed or stepped, with - / + buttons). Drop-in for <input type="number">:
// same props (value as string or number, min, max, step, disabled, placeholder, aria-label, className) and an event-shaped
// onChange(e) so callers keep reading e.target.value (a string, '' when empty).
// shortcut: React Aria commits the number on blur / Enter / stepper, not per keystroke, so do not use this where a total
// must update while typing (cash received, split amounts: those keep PanelFormKit MoneyInput / SplitPayment's own input).
const toNumber = (v) => (v === '' || v == null ? NaN : Number(v));

const NumberField = ({ value, onChange, min, max, step, disabled, placeholder, className = '', label, hint, size, formatOptions, hideSteppers, ...rest }) => (
  <BoardNumberField
    value={toNumber(value)}
    onChange={(n) => onChange?.({ target: { value: Number.isNaN(n) ? '' : String(n) } })}
    minValue={min === undefined ? undefined : Number(min)}
    maxValue={max === undefined ? undefined : Number(max)}
    step={step === undefined || step === 'any' ? undefined : Number(step)}
    isDisabled={disabled}
    placeholder={placeholder}
    label={label}
    hint={hint}
    size={size}
    hideSteppers={hideSteppers}
    aria-label={rest['aria-label']}
    isRequired={rest.required}
    formatOptions={formatOptions ?? { maximumFractionDigits: 20, useGrouping: false }}
    className={className}
  />
);

export default NumberField;
