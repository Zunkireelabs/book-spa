import React from 'react';

// Flat avatar illustrations for the gender controls (AppIcon names "Male" / "Female"). Fixed colours on purpose:
// they are pictures, not glyphs, so they ignore the `color` / `strokeWidth` props AppIcon passes.
const SCALE = 1.25; // a little larger than the size the control asks for: the faces need the room to read
const Frame = ({ size, className, id, children, ...rest }) => (
  <svg width={Math.round(size * SCALE)} height={Math.round(size * SCALE)} viewBox="0 0 100 100" className={className} aria-hidden="true" {...rest}>
    <defs><clipPath id={id}><circle cx="50" cy="50" r="50" /></clipPath></defs>
    <g clipPath={`url(#${id})`}>{children}</g>
  </svg>
);

export const MaleAvatar = ({ size = 24, className = '', color, strokeWidth, ...rest }) => (
  <Frame size={size} className={className} id="ga-male" {...rest}>
    <rect width="100" height="100" fill="#d1d1d3" />
    <path d="M0 100 V78 Q4 66 22 61 L40 55 H60 L78 61 Q96 66 100 78 V100Z" fill="#6785c0" />
    <path d="M38 48 H62 V58 Q50 70 38 58Z" fill="#e8ba85" />
    <path d="M40 55 Q50 66 60 55 L63 54 Q50 74 37 54Z" fill="#ececec" />
    <ellipse cx="50" cy="36" rx="15" ry="19" fill="#f2d2ab" />
    <path d="M33 34 Q30 16 50 14 Q71 14 68 36 L66 30 Q50 34 36 26Z" fill="#4d525d" />
  </Frame>
);

export const FemaleAvatar = ({ size = 24, className = '', color, strokeWidth, ...rest }) => (
  <Frame size={size} className={className} id="ga-female" {...rest}>
    <rect width="100" height="100" fill="#e9eef3" />
    <path d="M26 72 Q22 40 30 26 Q42 8 62 14 Q76 22 74 50 Q74 64 78 72Z" fill="#25201f" />
    <path d="M18 100 V82 Q20 70 36 64 L44 60 H58 L66 64 Q82 70 84 82 V100Z" fill="#5ea8d4" />
    <path d="M43 52 H57 V62 Q50 70 43 62Z" fill="#c9a874" />
    <path d="M43 62 Q50 70 57 62 L62 66 Q55 92 50 100 Q46 92 38 66Z" fill="#d65f41" />
    <ellipse cx="50" cy="40" rx="13" ry="16" fill="#e8c995" />
    <path d="M36 38 Q36 20 52 19 Q66 20 64 36 Q62 28 54 27 Q44 28 41 36Z" fill="#25201f" />
  </Frame>
);

// Staff marker: the user-in-a-circle glyph in one colour for every staff member (brand green; override with a text-* class).
export const StaffIcon = ({ size = 16, className = 'text-primary' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" className={`shrink-0 ${className}`} aria-hidden="true">
    <defs><clipPath id="si-clip"><circle cx="12" cy="12" r="9.2" /></clipPath></defs>
    <circle cx="12" cy="12" r="10.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <circle cx="12" cy="9.2" r="3.3" fill="currentColor" />
    <ellipse cx="12" cy="20.2" rx="6.8" ry="5.4" fill="currentColor" clipPath="url(#si-clip)" />
  </svg>
);
