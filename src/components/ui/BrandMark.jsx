import React from 'react';
import zennlyLogo from 'assets/brand/zennly-logo.png';
import { CHRISTMAS_ENABLED } from '../../lib/featureFlags';

// Zennly wordmark. Height-constrained, auto width — the source asset is a
// wide 467x157 wordmark, not a square icon, so never force a square box
// around it the way the old inline SVG mark was boxed.
// Christmas (CHRISTMAS_ENABLED): a small Santa cap sits on the top-right of the "y"; its size follows the logo's height.
export const Cap = ({ top = '-40%' }) => (
  <svg viewBox="0 0 40 34" aria-hidden="true" className="pointer-events-none absolute" style={{ height: '56%', right: '-9%', top, transform: 'rotate(18deg)' }}>
    <path d="M5 28 C5 12 15 3 29 5 C27 9 28 13 35 17 C37 20 36 24 35 28 Z" fill="#d92d2d" />
    <rect x="2" y="24" width="35" height="8" rx="4" fill="#fff" stroke="#c9ced4" strokeWidth="1" />
    <circle cx="31" cy="6" r="4.2" fill="#fff" stroke="#c9ced4" strokeWidth="1" />
  </svg>
);

const BrandMark = ({ className = 'h-7 w-auto' }) => (CHRISTMAS_ENABLED ? (
  <span className="relative inline-flex">
    <img src={zennlyLogo} alt="Zennly" className={className} />
    <Cap />
  </span>
) : (
  <img src={zennlyLogo} alt="Zennly" className={className} />
));

export default BrandMark;
