import React from 'react';
import { Time } from '@internationalized/date';
import { TimeField } from 'components/base/time-field/time-field';
import { useUse24h } from '../../hooks/useUse24h';

// The ONE wall-clock time-of-day input: the BoardUI TimeField behind the old "HH:MM" 24h string contract.
// value 'HH:MM' | '' in, onChange('HH:MM' | '') out; shows 12h or 24h by the user's clock preference.
const toTime = (s) => {
  const [h, m] = String(s || '').split(':').map(Number);
  return Number.isInteger(h) && Number.isInteger(m) ? new Time(h, m) : null;
};
const pad = (n) => String(n).padStart(2, '0');

const TimeBoxInput = ({ value, onChange, className = 'w-36', label, hint, required, disabled, invalid, minTime, maxTime, ariaLabel, size, icon }) => {
  const [use24h] = useUse24h();
  return (
    <TimeField
      value={toTime(value)}
      onChange={(t) => onChange(t ? `${pad(t.hour)}:${pad(t.minute)}` : '')}
      label={label}
      hint={hint}
      isRequired={required}
      isDisabled={disabled}
      isInvalid={invalid || undefined}
      minValue={toTime(minTime) ?? undefined}
      maxValue={toTime(maxTime) ?? undefined}
      aria-label={label ? undefined : ariaLabel || 'Time'}
      hourCycle={use24h ? 24 : 12}
      size={size}
      icon={icon}
      className={className}
    />
  );
};

export default TimeBoxInput;
