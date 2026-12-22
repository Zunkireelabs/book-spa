import ClientDayLine from './ClientDayLine';
import { isNoShow } from '../../../../services/bookingTransformers';
import { nameForList } from '../../../../services/dataMasking';
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../../../components/AppIcon';
import AvailabilityNoteLine from '../../../../components/ui/AvailabilityNoteLine';
import { getBookingStatusColors } from '../../../../utils/bookingStatusColors';
import { useCategoryColors } from './categoryColors';
import { categoryFill, findCategory } from '../../../../utils/calendarCategoryColors';
import { paymentStatusLabel } from '../../../../utils/paymentStatusLabel';
import { formatClockRange } from '../../../../utils/clockTime';
import { useUse24h } from '../../../../hooks/useUse24h';
import Tooltip from 'components/ui/Tooltip';
import Button from 'components/ui/Button';
import { Glyph } from './CardIcon';
import { iconsForBooking, iconWord, lockReason } from '../../../../services/calendarCardLayout';
import { NEPAL_TZ } from '../../../../utils/nepalTime';
import { CardBody } from './BookingCard';

// ── Hover-card controller (module singleton) ──────────────────────────────────────────────────────────────────────────
// One popover for the whole calendar. Cards report enter/leave/focus; this decides when to show it:
//  * ~350ms hover intent on first open; once something is open (or was closed < 600ms ago, "warm"), switching to another
//    booking is instant. Closing waits 150ms after the pointer leaves BOTH the card and the popover, so the pointer can
//    travel into the popover (it is interactive: phone link, copy buttons).
//  * suppressed while a mouse button is down (any drag: booking, block, drag-to-create), while a modal dialog is open,
//    and for touch pointers.
export const HOVER_CARD_ID = 'booking-hover-card';
const OPEN_DELAY = 350;
const CLOSE_DELAY = 150;
const WARM_MS = 600;

let state = { booking: null, anchor: null, draggable: false, id: 0 };
const listeners = new Set();
let openTimer = null;
let closeTimer = null;
let lastClosedAt = 0;
let pointerDown = false;
const emit = () => listeners.forEach((l) => l());
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
const getState = () => state;

const modalOpen = () => !!document.querySelector('[aria-modal="true"]');
const canHoverDevice = () => typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(hover: hover)').matches;

function setOpen(booking, anchor, draggable) {
  clearTimeout(openTimer); clearTimeout(closeTimer);
  state = { booking, anchor, draggable, id: state.id + 1 };
  emit();
}
function hide() {
  clearTimeout(openTimer); clearTimeout(closeTimer);
  if (state.booking) { lastClosedAt = Date.now(); state = { booking: null, anchor: null, draggable: false, id: state.id + 1 }; emit(); }
}
function scheduleClose() {
  clearTimeout(openTimer); clearTimeout(closeTimer);
  closeTimer = setTimeout(hide, CLOSE_DELAY);
}
function request(booking, anchor, draggable, { immediate = false } = {}) {
  clearTimeout(closeTimer); clearTimeout(openTimer);
  if (pointerDown || modalOpen()) return;
  const warm = state.booking || Date.now() - lastClosedAt < WARM_MS;
  if (immediate || warm) setOpen(booking, anchor, draggable);
  else openTimer = setTimeout(() => { if (!pointerDown && !modalOpen()) setOpen(booking, anchor, draggable); }, OPEN_DELAY);
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => {
    if (e.target?.closest?.(`#${HOVER_CARD_ID}`)) return; // pressing inside the popover (copy buttons, phone link) must not dismiss it
    pointerDown = true; hide();
  }, true);
  const up = () => { pointerDown = false; };
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', up, true);
  window.addEventListener('blur', hide);
  window.addEventListener('scroll', hide, true);
}

// Props to spread on a booking element (card or overflow row). `suppress` = e.g. the booking open in the side panel.
export function useBookingHover(booking, { draggable = false, suppress = false } = {}) {
  const ref = useRef(null);
  const key = booking.bookingId || booking.id;
  const open = useSyncExternalStore(subscribe, () => (getState().booking && (getState().booking.bookingId || getState().booking.id) === key && getState().anchor === ref.current));
  useEffect(() => () => { if (getState().anchor === ref.current) hide(); }, []);
  const handlers = {
    onPointerEnter: (e) => {
      if (e.pointerType !== 'mouse' || suppress || !canHoverDevice()) return;
      request(booking, ref.current, draggable);
    },
    onPointerLeave: (e) => { if (e.pointerType === 'mouse') scheduleClose(); },
    onFocus: (e) => {
      if (suppress || e.target !== e.currentTarget || !e.target.matches?.(':focus-visible')) return;
      request(booking, ref.current, draggable);
    },
    onBlur: (e) => { if (e.target === e.currentTarget) hide(); },
    onKeyDown: (e) => {
      if (e.key === 'Escape' && getState().booking) { e.preventDefault(); hide(); }
    },
  };
  return { ref, handlers, open, hideNow: hide };
}

// id of the booking whose popover is open, so linked highlights (shared-booking copies) survive the pointer moving
// from the card onto its popover.
export function useHoverCardBookingId() {
  return useSyncExternalStore(subscribe, () => (getState().booking ? (getState().booking.bookingId || getState().booking.id) : null));
}

// ── Content ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const AMBER = { fill: '#FBF5E6', text: '#7A5408' };
const PILL_COLORS = { success: { fill: '#EAF6F0', text: '#125E41' }, warning: AMBER, neutral: { fill: '#F1F1EF', text: '#515152' } };

export const compactRange = formatClockRange; // kept so existing imports work
const npr = (n) => `NPR ${Number(n || 0).toLocaleString('en-IN')}`;
export const formatPhone = (raw) => {
  if (!raw) return '';
  const s = String(raw).replace(/[\s-]/g, '');
  const m = s.match(/^\+?(977)?(\d{10})$/);
  if (m) return `+977 ${m[2]}`;
  const m2 = s.match(/^(\+\d{1,3})(\d{6,})$/);
  return m2 ? `${m2[1]} ${m2[2]}` : String(raw);
};
export const initialsOf = (name) => String(name || '').split(/\s+/).filter((w) => w && !/^dr\.?$/i.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

function CopyButton({ value, label }) {
  const [done, setDone] = useState(false);
  useEffect(() => { if (!done) return undefined; const t = setTimeout(() => setDone(false), 1500); return () => clearTimeout(t); }, [done]);
  return (
    <Tooltip label={done ? 'Copied' : label} className="contents"><Button variant="ghost" size="xs" iconOnly iconName={done ? 'Check' : 'Copy'} aria-label={done ? 'Copied' : label}
      onClick={(e) => { e.stopPropagation(); try { navigator.clipboard?.writeText(value); setDone(true); } catch (_) { /* clipboard unavailable */ } }} /></Tooltip>
  );
}

// "ALERTS" block shared by the hover card and the side panel's Details tab: customer notes + this visit's special request.
export function AlertsBlock({ customerNotes, specialRequests, className = '', panel = false }) {
  if (!customerNotes && !specialRequests) return null;
  const rows = [
    customerNotes && { key: 'p', icon: 'AlertTriangle', text: customerNotes, tag: 'Customer' },
    specialRequests && { key: 'v', icon: 'MessageSquare', text: specialRequests, tag: 'This visit' },
  ].filter(Boolean);
  // Side panel: each note is its own card: a small label (Customer note / This visit) over the full text, never cut to 3 lines.
  if (panel) {
    return (
      <div className={`space-y-2 ${className}`} role="note" aria-label="Alerts">
        {rows.map((r) => (
          <div key={r.key} className="rounded-2lg px-3.5 py-3" style={{ backgroundColor: AMBER.fill, color: AMBER.text }}>
            <p className="flex items-center gap-1.5 text-caption-1-medium uppercase tracking-wide opacity-80"><Icon name={r.icon} size={13} />{r.key === 'p' ? 'Customer note' : 'Note for this visit'}</p>
            <p className="mt-1 text-body-medium wrap-break-word whitespace-pre-wrap">{r.text}</p>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className={`rounded-spa px-3 py-2 space-y-1.5 ${className}`} style={{ backgroundColor: AMBER.fill, color: AMBER.text }} role="note" aria-label="Alerts">
      {rows.map((r) => (
        <div key={r.key} className="flex items-start gap-2 text-[13px] leading-snug">
          <Icon name={r.icon} size={14} className="mt-0.5 shrink-0" />
          <span className="flex-1 min-w-0 wrap-break-word" style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{r.text}</span>
          <span className="shrink-0 text-[10px] uppercase tracking-wider opacity-70 mt-0.5">{r.tag}</span>
        </div>
      ))}
    </div>
  );
}

function Avatars({ names }) {
  return (
    <span className="flex -space-x-1.5 shrink-0">
      {names.slice(0, 3).map((n, i) => (
        <span key={`${n}-${i}`} className="w-5 h-5 rounded-full bg-gray-100 text-gray-700 ring-2 ring-surface flex items-center justify-center text-[9px] font-medium">{initialsOf(n)}</span>
      ))}
    </span>
  );
}

// One entry per staff id: one person on two steps shows once, two different people with the same name stay two (ZNLY-723).
export function hoverStaffNames(booking) {
  if (!booking.therapists) return [...new Set((booking.therapistName || '').split(/,\s*/).filter(Boolean))];
  const seen = new Set();
  return booking.therapists.filter(t => !seen.has(t.id) && seen.add(t.id)).map(t => t.name);
}

export function BookingHoverContent({ booking, draggable }) {
  const [use24h] = useUse24h();
  const colors = getBookingStatusColors(isNoShow(booking) ? 'No Show' : booking.status); // the pill names the status, so it stays a status colour
  const { flagOn: byCategory, categories } = useCategoryColors();
  const catFill = byCategory ? categoryFill(findCategory(categories, booking.serviceCategory)?.color) : null;
  const range = compactRange(booking.startTime, booking.endTime, use24h);
  const names = hoverStaffNames(booking);
  const shownNames = names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
  const amount = booking.finalAmount ?? booking.baseAmount;
  const phone = formatPhone(booking.customerPhone);
  const payState = paymentStatusLabel(booking);
  const pill = { label: payState.label, ...PILL_COLORS[payState.tone] };
  const prev = booking.previousDue;
  // ZNLY-487: every flag as icon + word (the card itself may fold some into "+N"); the on/off prefs only shape the card.
  const flags = iconsForBooking(booking, {}, lockReason(booking, new Date(new Date().toLocaleString('en-US', { timeZone: NEPAL_TZ }))));
  const touch = typeof window !== 'undefined' && window.matchMedia && !window.matchMedia('(hover: hover)').matches;
  return (
    <div className="p-4 space-y-2 text-[13px] text-text-primary">
      <div className="flex items-center gap-2 min-w-0">
        <span className="font-body text-[15px] font-semibold text-text-primary truncate min-w-0">{nameForList(booking.customerName, booking.customerPhone)}</span>
        {booking.isNewCustomer && <span className="shrink-0 px-1.5 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-medium">New</span>}
        <span className="ml-auto shrink-0 px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap" style={{ backgroundColor: colors.fill, color: colors.text }}>{booking.status}</span>
      </div>
      <div className="font-body text-text-primary">
        {catFill && <span aria-hidden="true" className="inline-block w-2.5 h-2.5 rounded-xs border border-black/20 mr-1.5 align-baseline" style={{ backgroundColor: catFill }} />}
        {[range, booking.serviceName].filter(Boolean).join(' · ')}
      </div>
      {(names.length > 0 || booking.roomName) && (
        <div className="flex items-center gap-2 text-text-secondary min-w-0">
          {names.length > 0 && <Avatars names={names} />}
          <span className="truncate">{[shownNames, booking.roomName].filter(Boolean).join(' · ')}</span>
        </div>
      )}

      <AvailabilityNoteLine note={booking.availabilityNote} />
      <ClientDayLine info={booking._clientDay} range={booking._clientDay ? compactRange(booking._clientDay.first, booking._clientDay.last, use24h) : ''} className="mt-2!" />
      <AlertsBlock customerNotes={booking.customerNotes} specialRequests={booking.specialRequests} className="mt-3!" />
      {flags.length > 0 && (
        <div role="list" aria-label="Flags" className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[12px] text-text-primary mt-3!">
          {flags.map((i) => (
            <span key={i.key} role="listitem" className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="inline-flex text-[rgba(45,90,39,0.85)]"><Glyph icon={i} uid={`hv-${booking.bookingId || booking.id}-${i.key}`} size={14} /></span>
              {iconWord(i)}
            </span>
          ))}
        </div>
      )}
      {booking.referredBy && <div className="text-xs text-text-secondary">Referred by {booking.referredBy}</div>}

      <div className="border-t border-border pt-2 mt-3! space-y-2">
        <div className="flex items-center flex-wrap gap-x-2 gap-y-1">
          {booking.pricesWithheld ? <span className="font-semibold tabular-nums text-text-primary">NPR •••</span> : amount != null && <span className="font-semibold tabular-nums text-text-primary">{npr(amount)}</span>}
          <span className="px-2 py-0.5 rounded-full text-[11px] font-medium" style={{ backgroundColor: pill.fill, color: pill.text }}>{pill.label}</span>
          {booking.discountAmount > 0 && !booking.pricesWithheld && <span className="text-xs text-text-tertiary tabular-nums">−{npr(booking.discountAmount)} discount</span>}
          {prev?.amount > 0 && <span className="text-xs tabular-nums" style={{ color: AMBER.text }}>· Prev. due {npr(prev.amount)}</span>}
        </div>
        {phone && (
          <div className="group flex items-center gap-2">
            <Icon name="Phone" size={14} className="text-text-tertiary shrink-0" />
            {String(booking.customerPhone).includes('•') ? <span className="tabular-nums">{phone}</span> : <a href={`tel:${String(booking.customerPhone).replace(/\s/g, '')}`} className="tabular-nums hover:underline">{phone}</a>}
            <span className="ml-auto opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"><CopyButton value={String(booking.customerPhone)} label="Copy phone" /></span>
          </div>
        )}
      </div>

      <div className="border-t border-border pt-2 mt-3! flex items-center gap-1 text-[11px] text-text-tertiary">
        {booking.bookingNumber && (
          <>
            <span className="tabular-nums">{booking.bookingNumber}</span>
            <CopyButton value={String(booking.bookingNumber)} label="Copy booking number" />
          </>
        )}
        {!touch && <span>· {draggable ? 'Drag to reschedule' : 'Click for details'}</span>}
      </div>
    </div>
  );
}

// ── Layer: positions + renders the single popover ─────────────────────────────────────────────────────────────────────
// cardProps (calendar): show the booking card (mockup 2B) instead of the old content; its buttons call cardProps.onOpen(tab, booking).
export function BookingHoverLayer({ cardProps = null } = {}) {
  const { booking, anchor, draggable, id } = useSyncExternalStore(subscribe, getState);
  const tooltipRef = useRef(null);
  const [pos, setPos] = useState(null);
  const [shown, setShown] = useState(false);
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  useLayoutEffect(() => {
    if (!booking || !anchor || !tooltipRef.current) { setPos(null); return; }
    const W = cardProps ? 302 : 340;
    const H = tooltipRef.current.offsetHeight;
    const r = anchor.getBoundingClientRect();
    const M = 8; const GAP = 6;
    const panel = document.querySelector('[data-side-panel]');
    const pr = panel ? panel.getBoundingClientRect() : null;
    const rightBound = (pr && pr.width > 0 && pr.left < window.innerWidth ? Math.min(window.innerWidth, pr.left) : window.innerWidth) - M;
    // Never over the sticky staff-name row: the card's top stays below it.
    const top0 = Math.max(M, ...[...document.querySelectorAll('[data-cal-header]')].map((el) => el.getBoundingClientRect().bottom + M));
    const clampTop = (t) => Math.max(top0, Math.min(t, window.innerHeight - M - H));
    // The customer's other cards on screen: prefer the spot that covers the least of them (a card of the same visit weighs 10x).
    const visitIds = new Set((booking._visit?.members || []).map((m) => m.bookingId));
    const others = [...document.querySelectorAll('[data-booking-card]')]
      .filter((el) => el !== anchor && (visitIds.has(el.dataset.bookingKey) || (booking.customerId && el.dataset.customerId === String(booking.customerId))))
      .map((el) => ({ r: el.getBoundingClientRect(), w: visitIds.has(el.dataset.bookingKey) ? 10 : 1 }));
    const centred = Math.max(M, Math.min(r.left + r.width / 2 - W / 2, rightBound - W));
    // Beside the card first (right, left), then below / above centred on it, each only where it fits on screen.
    const spots = [
      r.right + GAP + W <= rightBound && { side: 'right', left: r.right + GAP, top: clampTop(r.top) },
      r.left - GAP - W >= M && { side: 'left', left: r.left - GAP - W, top: clampTop(r.top) },
      r.bottom + GAP + H <= window.innerHeight - M && { side: 'below', left: centred, top: r.bottom + GAP },
      r.top - GAP - H >= top0 && { side: 'above', left: centred, top: r.top - GAP - H },
    ].filter(Boolean);
    if (!spots.length) spots.push({ side: 'right', left: Math.min(r.right + GAP, rightBound - W), top: clampTop(r.top) });
    const covered = (p) => others.reduce((t, { r: o, w }) => t + w * Math.max(0, Math.min(o.right, p.left + W) - Math.max(o.left, p.left)) * Math.max(0, Math.min(o.bottom, p.top + H) - Math.max(o.top, p.top)), 0);
    // Right of the card whenever it fits on screen (owner 2026-12-10); only otherwise the least-covering spot.
    const { left, top, side } = spots[0].side === 'right' ? spots[0] : spots.reduce((best, p) => (covered(p) < covered(best) ? p : best), spots[0]);
    setPos({ left, top, side });
  }, [id, booking, anchor]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setShown(false);
    if (!booking) return undefined;
    const raf = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(raf);
  }, [id, !!booking]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!booking) return null;
  const hiddenUntilPlaced = !pos;
  const offset = { right: '-4px, 0', left: '4px, 0', below: '0, -4px', above: '0, 4px' }[pos?.side || 'right'];
  // Invisible bridge across the 6px gap so the pointer never leaves the card+popover union while crossing.
  const bridge = { right: { left: -8, top: 0, bottom: 0, width: 8 }, left: { right: -8, top: 0, bottom: 0, width: 8 }, below: { top: -8, left: 0, right: 0, height: 8 }, above: { bottom: -8, left: 0, right: 0, height: 8 } }[pos?.side || 'right'];
  return createPortal(
    <div
      id={HOVER_CARD_ID}
      role="tooltip"
      ref={tooltipRef}
      onPointerEnter={() => { clearTimeout(closeTimer); }}
      onPointerLeave={scheduleClose}
      className="fixed z-dropdown"
      style={{
        top: pos?.top ?? 0, left: pos?.left ?? 0, width: cardProps ? 302 : 340,
        visibility: hiddenUntilPlaced ? 'hidden' : 'visible',
        opacity: shown || reduce ? 1 : 0,
        transform: shown || reduce ? 'translate(0, 0)' : `translate(${offset})`,
        transition: reduce ? 'none' : 'opacity 120ms ease-out, transform 120ms ease-out',
      }}
    >
      <div aria-hidden="true" className="absolute" style={bridge} />
      {cardProps ? (
        <div className="rounded-2xl border border-[#ebebeb] bg-white p-2.5 shadow-[0_1px_2px_rgba(0,0,0,.04),0_7px_14px_-4px_rgba(0,0,0,.08),0_24px_48px_-12px_rgba(0,0,0,.14)]">
          <CardBody booking={booking} {...cardProps} onOpen={(tab) => { hide(); cardProps.onOpen(tab, booking); }} />
        </div>
      ) : (
        <div className="bg-surface rounded-2xl border border-border shadow-spa-elevated">
          <BookingHoverContent booking={booking} draggable={draggable} />
        </div>
      )}
    </div>,
    document.body
  );
}
