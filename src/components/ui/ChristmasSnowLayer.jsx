import React, { lazy, Suspense } from 'react';
import { CHRISTMAS_ENABLED } from '../../lib/featureFlags';

const ChristmasSnow = lazy(() => import('./ChristmasSnow')); // three.js loads only when the Christmas flag is on

// Drop-in snow for pages outside AppShell (login, sign up). Renders nothing unless CHRISTMAS_ENABLED.
const ChristmasSnowLayer = () => (CHRISTMAS_ENABLED ? <Suspense fallback={null}><ChristmasSnow /></Suspense> : null);

export default ChristmasSnowLayer;
