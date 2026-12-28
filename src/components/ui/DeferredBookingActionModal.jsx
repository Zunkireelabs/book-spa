import React, { useEffect, useState } from 'react';
import ModalShell from './ModalShell';
import SidePanel, { PANEL_WIDTH_BOOKING } from './SidePanel';
import Button from './Button';
import { prefetchFiles } from '../../lib/prefetchFiles';
import { rum } from '../../lib/rum';

// BookingActionModal on demand (ZNLY-566): it was ~190 kB of the first download. Its files are fetched once the screen has
// settled, after which it is mounted closed, as before, and opens at once. Opened earlier than that, it says it is loading.
let Modal = null;
let loading = null;

const load = () => {
  // A failed download resolves to undefined under lib/version.js's stale-tab handler, or rejects: retry next time either way.
  loading ||= import('./BookingActionModal')
    .then((m) => m?.default, () => null)
    .then((d) => { if (d) Modal = d; else loading = null; return d; });
  return loading;
};

export default function DeferredBookingActionModal(props) {
  const { isOpen, onClose, variant } = props;
  const [, setArrived] = useState(!!Modal);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (Modal) return undefined;
    let alive = true;
    const get = () => load().then((d) => { if (alive) { setArrived(!!d); setFailed(!d); } });
    if (isOpen) { get(); return () => { alive = false; }; }
    setFailed(false);
    const cancel = rum.whenSettled(() => prefetchFiles('bookingPanel').then((ok) => { if (ok && alive) get(); }));
    return () => { alive = false; cancel(); };
  }, [isOpen]);

  if (Modal) return <Modal {...props} />;
  if (!isOpen) return null;
  const note = (
    <div className="p-5 space-y-4 text-center">
      <p role="status" className="font-body text-sm text-text-secondary">
        {failed ? "This didn't load. Close and try again." : 'Loading...'}
      </p>
      <Button variant="secondary" onClick={onClose}>Close</Button>
    </div>
  );
  return variant === 'panel'
    ? <SidePanel isOpen title="Booking" width={PANEL_WIDTH_BOOKING} onClose={onClose}>{note}</SidePanel>
    : <ModalShell onClose={onClose} className="max-w-xs">{note}</ModalShell>;
}
