import { useEffect, useRef } from 'react';
import { rum, hasOwnReady } from '../lib/rum';
import { useOptionalAuth } from '../contexts/AuthContext';
import { useBranch } from '../contexts/BranchContext';

// ZNLY-457: mount once per screen (key it by the screen name); renders nothing. Times the screen via lib/rum and reports `screen_ready`
// with the org slug, role and branch count (no names, ids or amounts). Pass `ready` (a boolean) only when the screen has its own "first data is on
// screen" flag; leave it out to use the network-settled basis, the same definition the speed baseline used.
// ZNLY-515: a screen listed in lib/rum SCREEN_READY waits for its own flag too, which the screen sends with hooks/useScreenReady.
export default function ScreenReadyProbe({ screen, ready }) {
  const auth = useOptionalAuth();
  const { branches } = useBranch();
  const explicit = typeof ready === 'boolean' || hasOwnReady(screen);
  const w = useRef(null);
  // read when the event fires, so values that load after the screen mounts (the branch list) are the real ones
  const latest = useRef({});
  latest.current = { org: auth?.profile?.organizations?.slug || null, role: auth?.profile?.role || null, branch_count: branches?.length ?? 0 };
  useEffect(() => {
    w.current = rum.watchScreen(screen, () => latest.current, { explicit });
    return () => w.current?.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one timer per screen mount
  }, [screen]);
  useEffect(() => { if (explicit && ready) w.current?.setReady(true); }, [explicit, ready]);
  return null;
}
