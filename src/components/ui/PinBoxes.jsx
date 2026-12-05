import React, { useEffect, useRef } from 'react';

// Four digit boxes (ZNLY-411): digits only, auto-advance, Backspace steps back, paste fills all four.
// `nextId`: element to focus once all four are typed (the next field). `value` is the digits typed so far (0-4 chars). `focusKey`: change it to put focus back in box 1 (after a wrong PIN).
const PinBoxes = ({ value, onChange, disabled = false, error = false, masked = true, autoFocus = false, focusKey = 0, label = 'PIN', idPrefix = 'pin', align = 'center', nextId = null }) => {
  const refs = useRef([]);
  const digits = value.padEnd(4, ' ').split('');

  useEffect(() => {
    if (!disabled && (autoFocus || focusKey)) refs.current[0]?.focus();
  }, [focusKey, autoFocus, disabled]);

  const set = (next, focusAt) => {
    onChange(next);
    if (focusAt != null) refs.current[Math.min(3, focusAt)]?.focus();
  };

  const onInput = (i, raw) => {
    const d = raw.replace(/\D/g, '');
    if (!d) return;
    const next = (value.slice(0, i) + d).slice(0, 4);
    set(next, next.length); // next empty box (or the last one when full)
    if (next.length === 4 && nextId) setTimeout(() => document.getElementById(nextId)?.focus(), 0);
  };

  const onKeyDown = (i, e) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (value.length > i) set(value.slice(0, i), i);
      else if (i > 0) set(value.slice(0, i - 1), i - 1);
    } else if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1]?.focus();
    else if (e.key === 'ArrowRight' && i < 3) refs.current[i + 1]?.focus();
  };

  const onPaste = (e) => {
    const d = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 4);
    if (!d) return;
    e.preventDefault();
    set(d, d.length);
  };

  return (
    <div role="group" aria-label={label} className={`flex gap-2.5 ${align === 'center' ? 'justify-center' : 'justify-start'}`}>
      {[0, 1, 2, 3].map((i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          id={`${idPrefix}-${i}`}
          type={masked ? 'password' : 'text'}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          maxLength={1}
          aria-label={`${label}, digit ${i + 1}`}
          aria-invalid={error || undefined}
          disabled={disabled}
          value={digits[i].trim()}
          // onBeforeInput, not onChange: retyping the SAME digit over a selected one fires no change event.
          onBeforeInput={(e) => { e.preventDefault(); onInput(i, e.data || ''); }}
          onChange={(e) => onInput(i, e.target.value)} // autofill / paste into one box
          onKeyDown={(e) => onKeyDown(i, e)}
          onPaste={onPaste}
          onFocus={(e) => e.target.select()}
          className={`h-14 w-12 text-center text-xl font-semibold text-text-primary bg-surface border rounded-spa focus:outline-hidden focus:ring-2 focus:ring-primary/30 focus:border-primary disabled:bg-background disabled:text-text-tertiary disabled:cursor-not-allowed ${error ? 'border-error focus:border-error focus:ring-error/30' : 'border-border'}`}
        />
      ))}
    </div>
  );
};

export default PinBoxes;
