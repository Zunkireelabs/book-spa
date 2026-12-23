import React, { Suspense, useSyncExternalStore } from 'react';
import { CHRISTMAS_ENABLED } from '../../lib/featureFlags';
import { lazyDecoration } from './lazyDecoration';

const ChristmasSnow = lazyDecoration(() => import('./ChristmasSnow')); // three.js loads only when this renders it

// Computer screens only: below 1024 px or with "reduce motion" there is no snow and three.js is never requested.
const QUERY = '(min-width: 1024px) and (prefers-reduced-motion: no-preference)';
const subscribe = (onChange) => {
  const mq = window.matchMedia?.(QUERY);
  mq?.addEventListener('change', onChange);
  return () => mq?.removeEventListener('change', onChange);
};
const matches = () => !!window.matchMedia?.(QUERY).matches;

const Snow = () => (useSyncExternalStore(subscribe, matches) ? <Suspense fallback={null}><ChristmasSnow /></Suspense> : null);

// Drop-in falling snow (app shell, login, sign up). Renders nothing unless CHRISTMAS_ENABLED.
const ChristmasSnowLayer = () => (CHRISTMAS_ENABLED ? <Snow /> : null);

export default ChristmasSnowLayer;
