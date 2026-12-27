import React, { useEffect, useState } from 'react';
import ModalShell from './ModalShell';
import Button from './Button';

// ConfirmDialog for the app-wide providers (ZNLY-566): a static import there put the whole dropdown and text-field
// library into the first download. Call preloadConfirmDialog() as soon as a dialog becomes possible, so it opens at once.
let Dialog = null;
let loading = null;

export const preloadConfirmDialog = () => {
  // A failed download resolves to undefined under lib/version.js's stale-tab handler, or rejects: retry next time either way.
  loading ||= import('./ConfirmDialog')
    .then((m) => m?.default, () => null)
    .then((d) => { if (d) Dialog = d; else loading = null; return d; });
  return loading;
};

export default function DeferredConfirmDialog(props) {
  const [state, setState] = useState(Dialog ? 'ready' : 'loading');

  // After a slow load the dialog's own "previous focus" is gone, so remember who had it before either frame opened.
  const [opener] = useState(() => document.activeElement);
  useEffect(() => () => { if (opener?.isConnected) opener.focus?.(); }, [opener]);

  useEffect(() => {
    if (state !== 'loading') return undefined;
    let alive = true;
    preloadConfirmDialog().then((d) => { if (alive) setState(d ? 'ready' : 'failed'); });
    return () => { alive = false; };
  }, [state]);

  if (state === 'ready') return <Dialog {...props} />;
  // Slow or failed download: still a modal, so no click falls through and Esc / Close cancel safely.
  return (
    <ModalShell onClose={props.onClose} className="max-w-xs">
      <div className="p-5 space-y-4 text-center">
        <p role="status" className="font-body text-sm text-text-secondary">
          {state === 'failed' ? "This didn't load. Close and try again." : 'Loading...'}
        </p>
        <Button variant="secondary" onClick={props.onClose}>Close</Button>
      </div>
    </ModalShell>
  );
}
