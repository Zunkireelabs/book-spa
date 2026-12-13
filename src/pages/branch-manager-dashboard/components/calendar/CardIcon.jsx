import React from 'react';
import Tooltip from '../../../../components/ui/Tooltip';
import { iconWord as layoutWord } from '../../../../services/calendarCardLayout';

// ZNLY-271: 13px calendar-card icons (inline SVG, same paths as the approved mockup).
const P = {
  note: <><path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3z" /><path d="M15 3v6h6" /></>,
  alert: <><path d="m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3z" /><path d="M12 9v4M12 17h.01" /></>,
  first: <><path d="M9.9 4.6 11 8.5a2 2 0 0 0 1.4 1.4l3.9 1.1-3.9 1.1a2 2 0 0 0-1.4 1.4L9.9 17.4 8.8 13.5a2 2 0 0 0-1.4-1.4L3.5 11l3.9-1.1a2 2 0 0 0 1.4-1.4z" /><path d="M19 3v4M21 5h-4M19 17v4M21 19h-4" /></>,
  online: <path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4 4 0 0 1 0 8z" />,
  pkg: <><rect x="3" y="8" width="18" height="4" rx="1" /><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5" /></>,
  lock: <><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>,
  visit: <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>,
  group: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" /></>,
};
const TAG = 'M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z';

const svgProps = { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', style: { display: 'block', flexShrink: 0 }, 'aria-hidden': true };

function PayTag({ state, uid, size = 13 }) {
  const sp = { ...svgProps, width: size, height: size };
  const hole = (f) => <circle cx="7.5" cy="7.5" r="1.3" fill={f} stroke="none" />;
  if (state === 'paid') return <svg {...sp}><path d={TAG} fill="currentColor" />{hole('#fff')}</svg>;
  if (state === 'partial') {
    const id = `ph-${uid}`;
    return (
      <svg {...sp}>
        <defs><clipPath id={id}><rect x="0" y="0" width="12" height="24" /></clipPath></defs>
        <path d={TAG} fill="currentColor" clipPath={`url(#${id})`} /><path d={TAG} />{hole('currentColor')}
      </svg>
    );
  }
  return <svg {...sp}><path d={TAG} />{hole('currentColor')}</svg>;
}

// icon = { key, state?, count? }. `terms` carries the industry-aware words for tooltips.
export function iconTitle(icon, terms = {}) {
  switch (icon.key) {
    case 'pay': return icon.state === 'paid' ? 'Paid' : icon.state === 'partial' ? 'Partly paid' : 'Unpaid';
    case 'note': return 'Booking note: special request';
    case 'alert': return `${terms.customer || 'Customer'} alert (allergy / caution)`;
    case 'first': return 'First visit';
    case 'online': return 'Booked online';
    case 'pkg': return 'Paid from a package, membership or voucher';
    case 'group': return `Group of ${icon.count}`;
    case 'lock': return icon.reason || 'Locked';
    case 'visit': return `Same visit: service ${icon.pos} of ${icon.size}`;
    default: return '';
  }
}

// The card layout's word for an icon, plus the calendar-only visit marker (not one of the layout's CARD_ICONS).
export const iconWord = (icon, terms) => (icon.key === 'visit' ? `Visit ${icon.pos}/${icon.size}` : layoutWord(icon, terms));
export const alsoText = (hidden, terms) => `Also: ${hidden.map((i) => iconWord(i, terms)).join(' · ')}`;

// The bare glyph (no tooltip): the hover card's Flags row writes the word next to it.
export function Glyph({ icon, uid, size = 13, title }) {
  const lock = icon.key === 'lock' || icon.key === 'visit'; // quiet grey, like the lock
  const color = icon.key === 'alert' || (icon.key === 'pay' && icon.state === 'unpaid') ? '#D97706' : undefined;
  return (
    <span aria-label={title} className={`inline-flex items-center gap-px ${lock ? 'text-text-tertiary' : ''}`} style={{ color }}>
      {icon.key === 'pay' ? <PayTag state={icon.state} uid={uid} size={size} /> : <svg {...svgProps} width={lock ? 12 : size} height={lock ? 12 : size}>{P[icon.key]}</svg>}
      {icon.key === 'group' && <small className="font-data text-[10px] leading-none">{icon.count}</small>}
      {icon.key === 'visit' && <small className="font-data text-[10px] leading-none">{icon.pos}/{icon.size}</small>}
    </span>
  );
}

export default function CardIcon({ icon, uid, terms, size = 13, label, wrap = false }) {
  const title = label || iconTitle(icon, terms);
  return (
    <Tooltip label={title} wrap={wrap}>
      <Glyph icon={icon} uid={uid} size={size} title={title} />
    </Tooltip>
  );
}

// "+N" for the icons a card had no room for; the tooltip names them ("Also: Booked online · First visit").
export function MoreChip({ hidden, terms }) {
  const label = alsoText(hidden, terms);
  return (
    <Tooltip label={label} wrap>
      <span aria-label={label} className="font-data text-[10px] text-text-tertiary leading-none whitespace-nowrap">+{hidden.length}</span>
    </Tooltip>
  );
}

export { P as CARD_ICON_PATHS };
