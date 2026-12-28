import { lazy } from 'react';

// React.lazy that can be started early (ZNLY-566). Once the file has arrived it renders in the same pass: the thenable
// below calls back synchronously, so there is no Suspense fallback and none of React's 300 ms wait before swapping it out.
// lazyGroup: several components from one file; fetching it for one readies them all. Returns pick(exportName).
export function lazyGroup(factory) {
  let mod;
  let pending;
  const load = () => (pending ||= factory().then(
    // lib/version.js can make a failed import resolve to undefined: never keep that.
    (m) => { if (m) mod = m; else pending = null; return m; },
    (e) => { pending = null; throw e; },
  ));
  const preload = () => load().catch(() => {}); // the render that needs it reports the failure
  const pickFrom = (name = 'default') => {
    const pick = (m) => m && { default: m[name] };
    const Component = lazy(() => (mod ? { then: (resolve) => resolve(pick(mod)) } : load().then(pick)));
    Component.preload = preload;
    return Component;
  };
  pickFrom.preload = preload;
  return pickFrom;
}

export const preloadableLazy = (factory) => lazyGroup(factory)();
