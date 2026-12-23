import React, { useRef, useImperativeHandle } from 'react';
import { SearchField } from 'components/base/search-field/search-field';

// The BoardUI SearchField (pill, search icon, clear button) — the one search control for every list, picker and panel.
// `ref.focus()` focuses the input (used by "/" and the pickers). Extra props (autoFocus, size…) go to SearchField.
const SearchBox = React.forwardRef(({ value, onChange, placeholder, ariaLabel, className = 'w-full sm:w-[300px]', ...rest }, ref) => {
  const box = useRef(null);
  useImperativeHandle(ref, () => ({ focus: (opts) => box.current?.querySelector('input')?.focus(opts) }));
  return (
    <div ref={box} className={className}>
      <SearchField {...rest} value={value} onChange={onChange} placeholder={placeholder} aria-label={ariaLabel || placeholder} />
    </div>
  );
});
SearchBox.displayName = 'SearchBox';
export default SearchBox;
