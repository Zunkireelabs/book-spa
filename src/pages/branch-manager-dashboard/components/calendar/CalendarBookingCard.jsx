import { useBookingPanelPrefetch } from '../../../../hooks/useBookingPanelPrefetch';
import Tooltip from '../../../../components/ui/Tooltip';
import { createRefuseHold } from './refuseHold';
import { spansBooking } from './heldBookings';
import { NEPAL_TZ } from '../../../../utils/nepalTime';
import React, { useState, useRef, useEffect, useCallback, useId, useLayoutEffect, useContext } from 'react';
import { MoveModeContext, showEndGrip } from './moveMode';
import { HOLD_MS } from './touchAwareSensor';
import { nameForList } from '../../../../services/dataMasking';
import { useDraggable } from '@dnd-kit/core';

import { useCategoryColors } from './categoryColors';
import { useBookingHover, HOVER_CARD_ID } from './BookingHoverCard';
import { formatClockTime, formatClockRange, formatClockRangeBare } from '../../../../utils/clockTime';
import { isNoShow } from '../../../../services/bookingTransformers';
import { OUTSIDE_HOURS_OUTLINE } from '../../../../services/availabilityShading';
import { cardTier, iconsForBooking, statusTag, lockReason, planFullCard, planLine1, planTiny, tinyIconLimits, nameForms, pickFit, NARROW_BELOW, LANE_BELOW, LINE_GAP, LINE_PX } from '../../../../services/calendarCardLayout';
import Icon from '../../../../components/AppIcon';
import CardIcon, { MoreChip, iconWord, alsoText } from './CardIcon';
import { useCardIconPrefs } from './cardIconPrefs';
import { snapLength, lengthLabel } from '../../../../utils/calendarStep';
import { birthdayWeekLabel } from './birthdayWeek';
import { phoneCardPlan, startNoMeridiem, coupleName } from './phoneCalendarLayout';
import { useViewOnly, useOwnBookingsOnly } from '../../../../contexts/AuthContext';

// Fixed icon widths for the fit rules (13 px glyphs; the lock is 12; a group icon carries its count; "+N" is one digit).
const iconWidth = (i) => (i.key === 'lock' ? 12 : i.key === 'group' ? 14 + 6 * String(i.count).length : i.key === 'visit' ? 13 + 6 * `${i.pos}/${i.size}`.length : 13);
const CHIP_WIDTH = 14;
const BADGE_ROOM = 14; // a phone lane card keeps this much free for its corner badge

// Statuses that cannot be dragged (terminal states)
const NON_DRAGGABLE_STATUSES = ['Completed', 'Cancelled', 'No Show'];

function getNepalNow() {
  return new Date(new Date().toLocaleString('en-US', { timeZone: NEPAL_TZ }));
}

// Confirmed/In-Progress lock once their start time has passed; Pending stays
// movable even if overdue, since staff still need to reschedule/assign it.
function isTimeLocked(booking) {
  if (booking.status === 'Pending') return false;
  if (!booking.date || !booking.startTime) return false;
  const start = new Date(`${booking.date}T${booking.startTime}`);
  return getNepalNow() >= start;
}

// What a finger held on a card that cannot be moved is told (the card and its row in the "+N" list share it).
export const refuseText = (booking, ownOnly) => (ownOnly
  ? 'Ask a manager to move this booking.'
  : `${lockReason(booking, getNepalNow()) || 'This booking can\'t be moved by dragging'}. Open it to change the time or staff.`);

// One id per drawn card: the draggable's id and the key of its row in the "+N" list. Combo parts can share a column, so each carries its index (ZNLY-707).
export const cardDragId = (booking) => ((booking._colTherapistId || booking._colRoomId)
  ? `${booking.bookingId || booking.id}__${booking._colTherapistId || booking._colRoomId}${booking._comboIndex != null ? `__c${booking._comboIndex}` : ''}`
  : (booking.bookingId || booking.id));

// Check if booking can be dragged
export function canDragBooking(booking, viewOnly = false, ownOnly = false, columnMode = 'therapist') {
  if (viewOnly || ownOnly) return false; // ZNLY-697 view-only; ZNLY-701 own-bookings-only (cannot read the moved row back)
  // A couple booking split across two room columns (isRoomShared) has no per-companion drag target: a plain drag would move
  // bookings.room_id only and desync it from the companion's booking_therapists.room_id. Reassign rooms in the booking panel.
  if (booking.isRoomShared) return false;
  // ZNLY-791: a combo STEP moves on its own (assign_combo_line) between staff columns and times. In a room column there is no step target: stays fixed.
  if (booking.isCombo && columnMode === 'room') return false;
  // Cannot drag terminal statuses
  if (NON_DRAGGABLE_STATUSES.includes(booking.status)) return false;
  // Cannot drag paid bookings
  if (booking.paymentStatus === 'paid') return false;
  // Cannot drag locked bookings (day-closed)
  if (booking.isLocked) return false;
  // Cannot drag once the booking has started — status check catches an early
  // start (before the scheduled slot), isTimeLocked catches an overdue one.
  if (booking.status === 'In-Progress') return false;
  if (isTimeLocked(booking)) return false;
  return true;
}

const CalendarBookingCard = ({ booking, style, onClick, columnMode = 'therapist', onResize, isSelected = false, onSelect, isPanelSelected = false, isLinkedActive = false, onSharedActivate, onSharedDeactivate, onClientActivate, onClientDeactivate, sameClient = false, hideSensitive = false, use24h = false, outsideHours = null, phone = false, stackTime = false, narrow = false, chipWidth = 0, extendEnabled = false, onExtend, pxPerMin = 2 }) => {
  // ZNLY-414: switch OFF = exactly the status colours; ON = category fill, status stays the (5 px) left border.
  const { flagOn: byCategory, colorsFor } = useCategoryColors();
  const colors = colorsFor(booking, isNoShow(booking) ? 'No Show' : booking.status);
  const viewOnly = useViewOnly();
  const ownOnly = useOwnBookingsOnly();
  const isDraggable = canDragBooking(booking, viewOnly, ownOnly, columnMode);
  const birthdayLabel = hideSensitive ? '' : birthdayWeekLabel(booking.customerDateOfBirth, booking.date);

  // Hover card: one shared popover (see BookingHoverCard.jsx). Not shown for the booking already open in the side panel.
  const prefetch = useBookingPanelPrefetch(booking); // warms the panel's one read on hover / focus (ZNLY-495)
  const { ref: cardRef, handlers: hoverHandlers, open: hoverOpen, hideNow } = useBookingHover(booking, { draggable: isDraggable, suppress: isPanelSelected || hideSensitive });
  // ZNLY-407: make the appointment longer by dragging its bottom edge (length only; the price never changes). Whole 5-minute steps, never shorter than the service.
  const [extLen, setExtLen] = useState(null); // live length in minutes while dragging
  const toMinutes = (t) => { if (!t) return null; const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
  const lenNow = toMinutes(booking.endTime) != null && toMinutes(booking.startTime) != null ? toMinutes(booking.endTime) - toMinutes(booking.startTime) : null;
  const baseLen = booking.serviceMinutes ?? booking.serviceDuration; // the calendar's rows carry serviceDuration, the panel's carry serviceMinutes
  // ZNLY-666: a finger hold picks the card (touch move mode; see useCalendarDnd). Only the picked card shows its end grip on a touch screen, so a scroll can't catch it.
  const dragId = cardDragId(booking);
  const { pickedKey, heldKey, hasDraft, notify } = useContext(MoveModeContext);
  const isPicked = pickedKey != null && (pickedKey === dragId || heldKey === dragId);
  const coarse = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
  const canExtendThis = showEndGrip({ extendEnabled, isPicked, hasDraft, phone, coarse }) && !!onExtend && baseLen > 0 && lenNow > 0 && ['pending', 'confirmed', 'in-progress'].includes(String(booking.status || '').toLowerCase())
    && !booking.isLocked && !booking.isCombo && !booking.isRoomShared && spansBooking(booking);
  const startExtend = (e) => {
    if (e.button != null && e.button !== 0) return;
    // A finger never lengthens a booking: a swipe that starts on the 9px bottom edge is a scroll (tablet bug).
    if (e.pointerType === 'touch') return;
    e.preventDefault(); e.stopPropagation();
    const y0 = e.clientY; const el = e.currentTarget;
    try { el.setPointerCapture(e.pointerId); } catch { /* older browsers: window listeners below still work */ }
    let last = lenNow;
    const move = (ev) => { last = snapLength(lenNow + (ev.clientY - y0) / pxPerMin, baseLen); setExtLen(last); };
    const end = async (ev) => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
      try { el.releasePointerCapture(ev.pointerId); } catch { /* already released */ }
      if (ev.type !== 'pointercancel' && last !== lenNow && Math.abs(ev.clientY - y0) >= 3) await onExtend(booking, last - baseLen);
      setExtLen(null);
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  };
  const [isResizing, setIsResizing] = useState(false);
  const [resizeDir, setResizeDir] = useState(null); // 'top' or 'bottom'
  const [resizeDelta, setResizeDelta] = useState(0);
  const resizeStartY = useRef(null);
  const canResize = false; // Disabled: resize handles temporarily turned off

  const handleResizeStart = useCallback((e, direction) => {
    if (!canResize) return;
    e.stopPropagation();
    e.preventDefault();
    resizeStartY.current = e.clientY;
    setIsResizing(true);
    setResizeDir(direction);
    setResizeDelta(0);

    const handleMouseMove = (me) => {
      setResizeDelta(me.clientY - resizeStartY.current);
    };

    const handleMouseUp = (me) => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      const finalDelta = me.clientY - resizeStartY.current;
      setIsResizing(false);
      setResizeDir(null);
      setResizeDelta(0);
      resizeStartY.current = null;
      if (Math.abs(finalDelta) > 5 && onResize) {
        onResize(booking, finalDelta, direction);
      }
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, [canResize, booking, onResize]);

  // Setup draggable
  const {
    attributes,
    listeners,
    setNodeRef,
    isDragging,
  } = useDraggable({
    id: dragId,
    data: {
      booking,
      type: 'booking',
    },
    disabled: !isDraggable,
  });

  // A finger held on a card that cannot be moved says why (once), instead of doing nothing.
  const refuseHold = useRef(null);
  if (!refuseHold.current) refuseHold.current = createRefuseHold({ ms: HOLD_MS });
  useEffect(() => () => refuseHold.current.cancel(), []);
  const refuseHandlers = !isDraggable && !viewOnly && notify ? { // a view-only login is simply not given a move: no "can't be moved" hint either
    onPointerDown: (e) => {
      if (e.pointerType !== 'touch') return;
      refuseHold.current.start(e.clientX, e.clientY, () => notify(refuseText(booking, ownOnly)));
    },
    onPointerMove: (e) => refuseHold.current.move(e.clientX, e.clientY),
    onPointerUp: () => refuseHold.current.cancel(),
    onPointerCancel: () => refuseHold.current.cancel(),
  } : {};

  const rangeLabel = formatClockRange(booking.startTime, booking.endTime, use24h);
  const cardHeight = typeof style?.height === 'number' ? style.height : parseFloat(style?.height) || 0;
  // Phone day view (ZNLY-299): its own tiers (phoneCalendarLayout.js); `narrow` = one of two lanes side by side in a column.
  const phonePlan = phone ? phoneCardPlan(cardHeight) : null;
  const tier = phone ? (phonePlan.mode === 'one' ? 'tiny' : 'full') : (stackTime && cardTier(cardHeight) === 'tiny' ? 'short' : cardTier(cardHeight)); // stackTime (Week / 4-Day): time on its own line, name under it, never one clipped line
  // ZNLY-487: one width rule for desktop and phone: a card narrower than LANE_BELOW (80 px) uses the lane form (time + initials, top icon as a
  // corner badge listing every flag). The plan can also force it when the "+N" chip would not fit whole (noFit = that card width + content).
  const [cardW, setCardW] = useState(0);
  const [noFit, setNoFit] = useState(null);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return undefined;
    const read = () => setCardW(Math.round(card.offsetWidth));
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(card);
    return () => ro.disconnect();
  }, [cardRef]);
  const fitKey = `${cardW}|${booking.customerName}|${booking.startTime}|${booking.endTime}|${booking.status}`;
  const lane = (phone && narrow) || (cardW > 0 && cardW < LANE_BELOW) || noFit === fitKey;
  const uid = useId().replace(/:/g, '');
  const prefs = useCardIconPrefs();
  const tag = statusTag(booking);
  const lockWhy = prefs.lock !== false ? lockReason(booking, getNepalNow()) : null;
  const visit = booking._visit; // same-visit marker "1/2" (CalendarGrid, sameVisit.visitGroups): last, so it is the first to fold into "+N"
  const icons = [...iconsForBooking(booking, prefs, lockWhy), ...(visit && prefs.visit !== false ? [{ key: 'visit', pos: visit.pos, size: visit.size }] : [])]; // ZNLY-487: the lock is a normal icon
  const tagColor = tag === 'No-show' ? '#374151' : '#991B1B';
  const displayName = hideSensitive ? '•••••' : nameForList(booking.customerName, booking.customerPhone);
  const cardName = phone && !hideSensitive ? coupleName(displayName, booking.companionName) : displayName;
  const nameOpts = phone && booking.companionName ? [cardName, cardName, cardName, cardName] : nameForms(cardName); // a couple stays whole
  const startOnly = formatClockTime(booking.startTime, use24h);
  const rangeShort = booking.endTime ? formatClockRangeBare(booking.startTime, booking.endTime, use24h) : startOnly;
  const timeOpts = [rangeLabel, rangeShort, startOnly]; // start AND end always show, and am/pm is never dropped: range → range with one am/pm → start only (lane cards under 80 px)
  const WORDS = { wordBreak: 'keep-all', overflowWrap: 'normal' }; // whole words only; overflow ends in an ellipsis
  const CLAMP2 = { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden', ...WORDS };
  const squeezed = tier === 'tiny' && cardHeight > 0 && cardHeight < 18; // a 10-min card next to the booking after it: the line shrinks to fit, nothing is cut
  const nameCls = `font-body font-semibold ${squeezed ? 'text-[10px] leading-none' : phone ? 'text-[12.5px]' : 'text-[13px]'} text-text-primary`;
  const timeCls = `font-data ${squeezed ? 'text-[10px] leading-none' : 'text-[11px]'} text-text-secondary whitespace-nowrap shrink-0`;

  // ONE measuring pass per card (same cost class as before): widths of the 3 time forms, 4 name forms and the status word go to the
  // pure rules in calendarCardLayout.js, which return how much of each fits. Icon widths are fixed numbers (13 px glyphs).
  const lineRef = useRef(null);
  const measureRef = useRef(null);
  const svcMeasureRef = useRef(null);
  const [plan, setPlan] = useState(null); // { timeIdx, nameIdx, k (icons shown, the rest is "+N"), inline (name on line 1) }
  const [svcNeeded, setSvcNeeded] = useState(1); // natural (wrapped) line count of the status words + service
  useLayoutEffect(() => {
    if (tier !== 'full') return undefined;
    const m = svcMeasureRef.current;
    if (!m) return undefined;
    const measure = () => setSvcNeeded(Math.max(1, Math.round(m.offsetHeight / LINE_PX.service)));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(m);
    return () => ro.disconnect();
  }, [tier, booking.serviceName, tag, outsideHours]);
  // ZNLY-487 option 1: a short (30-min) card that is not narrow reads "start time · name · icons" on line 1 and the service on line 2 (phone: also a full-tier card too short for the service).
  const short1Want = !stackTime && !lane && cardW >= NARROW_BELOW && (phone ? phonePlan.mode === 'full' && !phonePlan.showService : tier === 'short');
  const planKey = `${tier}|${stackTime}|${squeezed}|${lane}|${short1Want}|${fitKey}|${phone}|${nameOpts[0]}|${timeOpts[0]}|${tag || ''}|${icons.map((i) => `${i.key}${i.state || ''}${i.count || ''}${i.pos || ''}`).join(',')}`;
  useLayoutEffect(() => {
    const line = lineRef.current;
    const m = measureRef.current;
    const card = cardRef.current;
    if (!line || !m || !card) return undefined;
    const run = () => {
      const w = [...m.children].map((c) => c.getBoundingClientRect().width); // [3 times, 4 names, status word?]
      const k = squeezed ? 10 / 11 : 1, kn = squeezed ? 10 / 13 : 1; // the measurer spans are 11 px / 13 px; a squeezed card draws both at 10 px
      const [t0, t1, t2] = w.slice(0, 3).map((x) => x * k); // 3 time forms
      const [n0, n1, n2, n3] = w.slice(3, 7).map((x) => x * kn); // 4 name forms
      const tagW = w[7] || 0;
      const iconWidths = icons.map(iconWidth);
      const lineWidth = line.clientWidth;
      // option 1: the same one ladder as a one-line card, with the start time only; when it does not fit, the two-line layout below
      const short1 = short1Want && !lane ? planTiny({ lineWidth, timeWidths: [t1], tagWidth: tagW, nameWidths: [n0, n1, n2, n3], iconWidths, chipWidth: CHIP_WIDTH, ...tinyIconLimits(icons, !!tag) }) : null;
      let next;
      if (lane) { // corner badge instead of a right-hand icon group; initials only
        next = { timeIdx: 2, nameIdx: pickFit([n0, n1, n2, n3], tier === 'tiny' ? lineWidth - t2 - LINE_GAP - BADGE_ROOM : lineWidth - BADGE_ROOM), k: icons.length, inline: tier === 'tiny' };
      } else if (short1?.fits) {
        next = { timeIdx: 1, nameIdx: short1.nameIdx, k: short1.k, inline: true, short1: true };
      } else if (tier === 'tiny') {
        const lim = tinyIconLimits(icons, !!tag);
        let p = planTiny({ lineWidth, timeWidths: [t1, t2], tagWidth: tagW, nameWidths: [n0, n1, n2, n3], iconWidths, chipWidth: CHIP_WIDTH, ...lim });
        // Start AND end are never cut (desktop): before the time drops to the start alone, every icon folds into the "+N" chip.
        let range = null;
        if (p.timeIdx > 0) {
          const q = planTiny({ lineWidth, timeWidths: [t1], tagWidth: tagW, nameWidths: [n0, n1, n2, n3], iconWidths, chipWidth: CHIP_WIDTH, kMin: 0, kCap: lim.kCap });
          if (q.fits) p = q;
          // Still no room: the time range wins over everything. No icons and no "+N" (they are in the hover card), the name takes what is left.
          else if (t1 <= lineWidth) range = { timeIdx: 1, nameIdx: pickFit([n0, n1, n2, n3], lineWidth - t1 - LINE_GAP), k: 0, noIcons: true };
        }
        next = range ? { ...range, inline: true } : { ...p, timeIdx: p.timeIdx + 1, inline: true };
      } else {
        const p = planLine1({ lineWidth, timeWidths: stackTime ? [t0, t1] : [t0, t1, t2], nameWidth: n0, iconWidths, chipWidth: CHIP_WIDTH, allowInline: !phone && !short1Want && !stackTime && card.offsetWidth >= NARROW_BELOW });
        next = { timeIdx: p.timeIdx, k: p.k, inline: p.inline, nameIdx: p.inline ? 0 : pickFit([n0, n1, n2, n3], lineWidth) };
        // stackTime: start AND end always show. When the icons do not fit beside the time they are left out of line 1; the name is on line 2.
        if (stackTime && !p.fits) next = { timeIdx: t0 <= lineWidth ? 0 : 1, k: 0, inline: false, nameIdx: pickFit([n0, n1, n2, n3], lineWidth), noIcons: true };
        else if (!p.fits) setNoFit(fitKey); // the chip cannot fit whole: use the lane form
      }
      setPlan((prev) => (prev && prev.timeIdx === next.timeIdx && prev.nameIdx === next.nameIdx && prev.k === next.k && prev.inline === next.inline && prev.short1 === next.short1 && prev.noIcons === next.noIcons ? prev : next));
    };
    run();
    // Re-measure once the webfont has loaded: the first pass may have used the fallback font's widths.
    const fonts = typeof document !== 'undefined' ? document.fonts : null;
    if (fonts?.addEventListener) fonts.addEventListener('loadingdone', run);
    if (typeof ResizeObserver === 'undefined') return () => fonts?.removeEventListener?.('loadingdone', run);
    const ro = new ResizeObserver(run);
    ro.observe(line);
    return () => { ro.disconnect(); fonts?.removeEventListener?.('loadingdone', run); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey, cardHeight]);
  const P = plan || { timeIdx: tier === 'tiny' ? (phone ? 2 : 1) : 0, nameIdx: 0, k: icons.length, inline: true };
  const shownIcons = icons.slice(0, P.k);
  const hiddenIcons = icons.slice(P.k);
  // Icons are always on line 1, top right (ZNLY-487). A lane card (phone, two side by side) shows the top icon as a corner badge instead.
  const iconGroup = icons.length > 0 && !lane && !P.noIcons ? (
    <span className="ml-auto flex items-center gap-[5px] shrink-0 text-[rgba(45,90,39,0.75)]">
      {shownIcons.map((i) => <CardIcon key={i.key} icon={i} uid={uid} />)}
      {hiddenIcons.length > 0 && <MoreChip hidden={hiddenIcons} />}
    </span>
  ) : null;
  const laneBadge = lane && icons.length > 0 ? (
    <span className="absolute top-[3px] right-[3px] z-1 inline-flex text-[rgba(45,90,39,0.75)]">
      <CardIcon icon={icons[0]} uid={uid} size={11} label={icons.length > 1 ? `${iconWord(icons[0])} · ${alsoText(icons.slice(1))}` : undefined} wrap />
    </span>
  ) : null;
  const serviceBitsOf = (withTag) => (
    <>
      {booking.isWalkIn && <span className="font-bold text-[10px] uppercase tracking-wide text-warning">Walk-in · </span>}
      {withTag && tag && <span className="font-medium text-[11px]" style={{ color: tagColor }}>{booking.isWalkIn ? '' : '· '}{tag}{booking.serviceName || outsideHours ? ' · ' : ''}</span>}
      {outsideHours && <span className="font-medium text-[11px]" style={{ color: OUTSIDE_HOURS_OUTLINE }}>{booking.isWalkIn || (withTag && tag) ? '' : '· '}{outsideHours}{booking.serviceName ? ' · ' : ''}</span>}
      {booking.serviceName}
    </>
  );
  const serviceBits = serviceBitsOf(true);
  const roomLine = columnMode === 'room' ? booking.therapistName : columnMode === 'therapist' ? booking.roomName : null;
  const hasLead = !!(tag || outsideHours || booking.serviceName);
  const fullPlan = tier === 'full'
    ? (phone ? { serviceLines: phonePlan.showService && !lane ? 2 : 0, showRoom: false }
      : planFullCard({ height: cardHeight, nameDown: !P.inline, hasLead, serviceLines: svcNeeded, hasRoom: !!roomLine }))
    : null;

  return (
    <div
      ref={(node) => {
        cardRef.current = node;
        setNodeRef(node);
      }}
      className={`group/card absolute left-1 right-1 rounded-[10px] overflow-visible outline-hidden focus-visible:ring-2 focus-visible:ring-primary/60 transition-colors duration-150 ease-out hover:z-dropdown hover:brightness-[0.97] ${
        isDraggable && !isResizing ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
      } ${isSelected ? 'ring-2 ring-accent-500 ring-offset-2' : ''} ${isPanelSelected || isPicked ? 'ring-[1.5px] ring-accent-500 ring-offset-2 z-3 shadow-spa-elevated' : ''} ${booking.isWalkIn && !isPanelSelected && !byCategory ? 'shadow-[inset_4px_0_0_0_--theme(--color-warning/40%)]' : ''}`}
      data-booking-card="true"
      data-picked={isPicked ? 'true' : undefined}
      data-booking-key={booking.bookingId || booking.id}
      data-customer-id={booking.customerId || undefined}
      data-outside-hours={outsideHours ? 'true' : undefined}
      data-booking-id={(booking.isShared || booking.isRoomShared) ? booking.bookingId : undefined}
      data-shared={(booking.isShared || booking.isRoomShared) ? 'true' : undefined}
      data-bar={(booking.isShared || booking.isRoomShared) ? colors.bar : undefined}
      style={{
        ...style,
        ...(isPicked ? { touchAction: 'none' } : {}),
        WebkitTouchCallout: 'none',
        WebkitUserSelect: 'none',
        userSelect: 'none',
        ...(extLen != null ? { height: Math.max((style?.height || 60) + (extLen - lenNow) * pxPerMin, 24), zIndex: 9999 } : {}),
        ...(isResizing && resizeDir === 'bottom' ? { height: Math.max((style?.height || 60) + resizeDelta, 20), zIndex: 9999 } : {}),
        ...(isResizing && resizeDir === 'top' ? { top: (style?.top || 0) + resizeDelta, height: Math.max((style?.height || 60) - resizeDelta, 20), zIndex: 9999 } : {}),
        // Secondary copies of a shared booking stay readable: a lighter fill and a softer bar, not ghosted.
        // The open booking: one step deeper than its own status fill (ZNLY-285), so it stands out from same-client outlines.
        backgroundColor: isPanelSelected ? `color-mix(in srgb, ${colors.fill} 80%, ${colors.bar})` : booking._isFaded ? `color-mix(in srgb, ${colors.fill} 55%, white)` : colors.fill,
        opacity: isDragging ? 0.3 : 1, // the original stays where it was (faded) while its copy follows the pointer in the DragOverlay
        // BoardUI raised block (mockup 2A): a faint ring in the block's own colour, a top highlight and a soft drop shadow.
        color: colors.bar,
        ...(!isPanelSelected && !isSelected && !isPicked ? { boxShadow: 'inset 0 0 0 1px color-mix(in srgb, currentColor 16%, transparent), inset 0 1px 0 rgba(255,255,255,.7), 0 1px 2px rgba(0,0,0,.06), 0 2px 6px -3px rgba(0,0,0,.08)' } : {}),
        // Booked before the therapist's hours / break / leave changed: left where it is, flagged (ZNLY-100).
        ...(outsideHours && !isDragging ? { boxShadow: `inset 0 0 0 1.5px ${OUTSIDE_HOURS_OUTLINE}` } : {}),
        // Linked highlight (all copies of the hovered/focused/open shared booking); the panel ring wins on the open card.
        ...(isLinkedActive && !isPanelSelected && !isDragging ? { outline: `1.5px solid ${colors.bar}`, outlineOffset: 1 } : {}),
        // Same visit as the hovered / focused / open booking (ZNLY-402): brand outline; same client but another visit: faint outline (sameClient.js); a linked (spa) copy keeps its own status-colour outline.
        ...(sameClient && !isLinkedActive && !isPanelSelected && !isDragging ? { outline: sameClient === 'client' ? '1.5px solid rgba(45, 90, 39, 0.35)' : '2px solid #2D5A27', outlineOffset: 1 } : {}),
      }}
      {...refuseHandlers}
      onContextMenu={(e) => { if (isPicked || isDragging) e.preventDefault(); }} // no OS long-press menu on a card being moved
      onClick={(e) => {
        if (isPicked) { e.stopPropagation(); return; } // the click that ends a hold, or a tap on the card being moved
        if (pickedKey != null) { e.stopPropagation(); return; } // another card is being moved: a tap elsewhere does nothing
        if (!isDragging && !isResizing) {
          e.stopPropagation();
          hideNow();
          if (onSelect && (e.metaKey || e.ctrlKey)) {
            onSelect(booking, e);
          } else {
            onClick(booking, e);
          }
        }
      }}
      tabIndex={0}
      aria-label={`${hideSensitive ? 'Booking' : booking.customerName}, ${booking.status}, ${rangeLabel}${booking.serviceName ? `, ${booking.serviceName}` : ''}`}
      aria-describedby={hoverOpen ? HOVER_CARD_ID : undefined}
      onKeyDown={(e) => {
        hoverHandlers.onKeyDown(e);
        if (!e.defaultPrevented && e.key === 'Enter' && e.target === e.currentTarget && !isResizing) { e.preventDefault(); hideNow(); onClick(booking, e); }
      }}
      onPointerEnter={(e) => { hoverHandlers.onPointerEnter?.(e); prefetch.onEnter(e); onClientActivate?.(booking.bookingId || booking.id); if (booking.isShared || booking.isRoomShared) onSharedActivate?.(booking.bookingId); }}
      onPointerLeave={(e) => { hoverHandlers.onPointerLeave?.(e); prefetch.onLeave(); onClientDeactivate?.(); if (booking.isShared || booking.isRoomShared) onSharedDeactivate?.(); }}
      onFocus={(e) => { hoverHandlers.onFocus?.(e); prefetch.onEnter(e); onClientActivate?.(booking.bookingId || booking.id); if (booking.isShared || booking.isRoomShared) onSharedActivate?.(booking.bookingId); }}
      onBlur={(e) => { hoverHandlers.onBlur?.(e); prefetch.onLeave(); onClientDeactivate?.(); if (booking.isShared || booking.isRoomShared) onSharedDeactivate?.(); }}
    >
      {/* 3 px status bar: a straight bar clipped by the rounded corner (a CSS border would taper) */}
      <span aria-hidden="true" className="absolute inset-0 rounded-[10px] overflow-hidden pointer-events-none">
        <span className="absolute inset-y-0 left-0 w-[3px]" style={{ backgroundColor: booking._isFaded ? `color-mix(in srgb, ${colors.bar} 50%, transparent)` : colors.bar }} />
      </span>
      {laneBadge}
      {birthdayLabel && (
        <span className="absolute top-[3px] right-[3px] z-[1]">
          <Tooltip label={birthdayLabel}>
            <span role="img" aria-label={birthdayLabel} className="text-[#EA7A1A] leading-none"><Icon name="Cake" size={12} /></span>
          </Tooltip>
        </span>
      )}
      {/* Drag handle area — middle section of card, not edges */}
      <div
        className={`${tier === 'tiny' ? 'py-0 justify-center' : tier === 'short' ? 'py-[2px]' : 'py-[3px]'} pl-[9px] pr-2 relative h-full flex flex-col overflow-hidden`}
        {...(isDraggable && !isResizing ? { ...listeners, ...attributes, tabIndex: -1, role: undefined, 'aria-describedby': undefined } : {})}
      >
        {lane ? (
          tier === 'tiny' ? (
            <div ref={lineRef} className="flex items-center gap-1 min-w-0 h-full leading-tight pr-3">
              <span className={timeCls}>{timeOpts[2]}</span>
              <span className={`${nameCls} truncate min-w-0`} style={WORDS}>{nameOpts[P.nameIdx]}</span>
            </div>
          ) : (
            <>
              <div ref={lineRef} className="flex items-center min-w-0 shrink-0 leading-[1.3] pr-3"><span className={timeCls}>{timeOpts[2]}</span></div>
              <div className={`${nameCls} leading-tight truncate`} style={WORDS}>{nameOpts[P.nameIdx]}</div>
            </>
          )
        ) : P.short1 ? (
          <>
            <div ref={lineRef} className="flex items-center gap-1 min-w-0 shrink-0 leading-[1.3]">
              <span className={timeCls}>{timeOpts[1]}</span>
              {tag && <span className="text-[11px] font-medium whitespace-nowrap truncate" style={{ color: tagColor, flex: '0 1 auto', minWidth: 14 }}>· {tag}</span>}
              <span className={`${nameCls} truncate min-w-0`} style={WORDS}>{nameOpts[P.nameIdx]}</span>
              {iconGroup}
            </div>
            <div className="font-body text-[11px] text-text-secondary leading-[1.3] truncate shrink-0">{serviceBitsOf(false)}</div>
          </>
        ) : tier === 'tiny' ? (
          <div ref={lineRef} className="flex items-center gap-1 min-w-0 leading-tight">
            <span className={timeCls}>{timeOpts[P.timeIdx]}</span>
            <span className={`${nameCls} truncate min-w-0`} style={WORDS}>{nameOpts[P.nameIdx]}</span>
            {tag && <span className="text-[11px] font-medium whitespace-nowrap truncate" style={{ color: tagColor, flex: '0 1 auto', minWidth: 14 }}>· {tag}</span>}
            {iconGroup}
          </div>
        ) : (
          <>
            <div ref={lineRef} className="flex items-center gap-1 min-w-0 shrink-0 leading-[1.3]">
              <span className={timeCls}>{timeOpts[P.timeIdx]}</span>
              {P.inline && <span className={`${nameCls} truncate min-w-0`} style={WORDS}>{nameOpts[0]}</span>}
              {iconGroup}
            </div>
            {tier === 'short' ? (
              P.inline ? (
                <div className="font-body text-[11px] text-text-secondary leading-[1.3] truncate shrink-0">{serviceBits}</div>
              ) : (
                <div className={`${nameCls} leading-[1.3] truncate shrink-0`} style={WORDS}>{nameOpts[P.nameIdx]}</div>
              )
            ) : (
              <>
                {!P.inline && <div className={`${nameCls} leading-[1.3] truncate shrink-0`} style={WORDS}>{nameOpts[P.nameIdx]}</div>}
                {fullPlan.serviceLines > 0 && (
                  <div className="font-body text-[12px] text-text-secondary leading-[1.3] overflow-hidden wrap-break-word shrink-0 mt-px" style={{ maxHeight: `${fullPlan.serviceLines * LINE_PX.service}px`, display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: fullPlan.serviceLines, ...WORDS }}>
                    {serviceBits}
                  </div>
                )}
                {fullPlan.showRoom && <div className="font-body text-[11px] text-text-tertiary leading-tight truncate shrink-0">{roomLine}</div>}
                {/* invisible measurer: natural wrapped height of status words + service */}
                <div ref={svcMeasureRef} aria-hidden="true" className="absolute left-[11px] right-2 top-0 invisible pointer-events-none font-body text-[12px] leading-[1.3] wrap-break-word">{serviceBits}</div>
              </>
            )}
          </>
        )}
        {/* invisible measurer: the 3 time forms, 4 name forms and the status word (one layout read per card) */}
        <div ref={measureRef} aria-hidden="true" className="absolute left-0 top-0 invisible pointer-events-none flex flex-col items-start whitespace-nowrap">
          {timeOpts.map((t, i) => <span key={`t${i}`} className="font-data text-[11px]">{t}</span>)}
          {nameOpts.map((n, i) => <span key={`n${i}`} className={nameCls}>{n}</span>)}
          {(tier === 'tiny' || short1Want) && tag && <span className="text-[11px] font-medium">· {tag}</span>}
        </div>
      </div>

      {canExtendThis && (
        <>
          <div data-extend-grip role="separator" aria-label="Drag to make this longer" onPointerDown={startExtend} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
            className="absolute left-0 right-0 bottom-[-3px] h-[9px] z-10 cursor-ns-resize touch-none flex items-end justify-center group/grip">
            <span className={`mb-[3px] h-[3px] w-6 rounded-full bg-text-secondary/60 transition-opacity ${extLen != null || isPicked ? 'opacity-100' : 'opacity-0 group-hover/card:opacity-100'}`} />
          </div>
          {extLen != null && (
            <div data-extend-label className="absolute left-1 top-full mt-1 z-10000 whitespace-nowrap px-1.5 py-0.5 rounded-spa bg-surface border border-border font-data text-[11px] text-text-primary shadow-spa-resting pointer-events-none">
              {lengthLabel(formatClockTime(`${String(Math.floor((toMinutes(booking.startTime) + extLen) / 60) % 24).padStart(2, '0')}:${String((toMinutes(booking.startTime) + extLen) % 60).padStart(2, '0')}`, use24h), extLen, baseLen)}
            </div>
          )}
        </>
      )}

      {/* Resize handles for shared booking cards */}
      {canResize && (
        <>
          <div
            className="absolute -top-1 left-0 right-0 h-3 cursor-n-resize z-10 group/resize-top"
            onMouseDown={(e) => handleResizeStart(e, 'top')}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="absolute top-1 left-1 right-1 h-1 rounded-full bg-primary/40 group-hover/resize-top:bg-primary transition-colors" />
          </div>
          <div
            className="absolute -bottom-1 left-0 right-0 h-3 cursor-s-resize z-10 group/resize-bottom"
            onMouseDown={(e) => handleResizeStart(e, 'bottom')}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="absolute bottom-1 left-1 right-1 h-1 rounded-full bg-primary/40 group-hover/resize-bottom:bg-primary transition-colors" />
          </div>
        </>
      )}

    </div>
  );
};

export default CalendarBookingCard;
