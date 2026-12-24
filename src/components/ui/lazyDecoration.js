import { lazy } from 'react';

const NONE = { default: () => null };

// Decoration only: a failed download shows nothing instead of taking the page down.
// (lib/version.js's stale-tab handler can make a failed import resolve to undefined rather than reject.)
export const loadDecoration = (load) => load().then((m) => m ?? NONE, () => NONE);
export const lazyDecoration = (load) => lazy(() => loadDecoration(load));
