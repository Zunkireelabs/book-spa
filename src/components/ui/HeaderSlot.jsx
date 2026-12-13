import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMediaQuery } from './BottomSheet';

// Desktop: renders `children` inside the app header bar (beside the bell), so the page has no title row of its own and no empty bar above it.
// Phone / no bar: renders them in place.
const HeaderSlot = ({ children }) => {
  const desktop = useMediaQuery('(min-width: 1024px)');
  const [slot, setSlot] = useState(null);
  useLayoutEffect(() => { setSlot(document.getElementById('app-header-slot')); }, []);
  return desktop && slot ? createPortal(children, slot) : children;
};

export default HeaderSlot;
