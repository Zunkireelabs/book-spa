import React from 'react';
import { Checkbox as BoardCheckbox } from 'components/base/checkbox/checkbox';

// The house checkbox = the BoardUI one. Same props as before (label, checked, onChange(e), name, disabled).
// Native <input type="checkbox"> elsewhere gets the same look from the global rule in styles/tailwind.css.
const Checkbox = ({ label, checked, onChange, name, disabled = false }) => (
  <BoardCheckbox
    name={name}
    isSelected={checked}
    isDisabled={disabled}
    onChange={(isSelected) => onChange?.({ target: { name, checked: isSelected } })}
  >
    {label}
  </BoardCheckbox>
);

export { Checkbox };
