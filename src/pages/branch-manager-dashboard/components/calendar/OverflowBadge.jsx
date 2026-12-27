import React, { useContext, useEffect, useRef, useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import Icon from '../../../../components/AppIcon';
import { canDragBooking, cardDragId, refuseText } from './CalendarBookingCard';
import { createRefuseHold } from './refuseHold';
import { MoveModeContext } from './moveMode';
import { HOLD_MS } from './touchAwareSensor';
import { useBookingHover } from './BookingHoverCard';
import { formatClockRange } from '../../../../utils/clockTime';
import Tooltip from 'components/ui/Tooltip';
import { useViewOnly, useOwnBookingsOnly } from '../../../../contexts/AuthContext';

// One row in the overflow popover's hidden-bookings list. Draggable exactly
// like CalendarBookingCard (same activation constraint tells clicks from
// drags apart) so staff can reassign a hidden booking to another therapist
// without first opening it. Reports its dragging state up so the popover can
// fade out (not unmount — unmounting mid-drag would tear down dnd-kit's
// active drag) while it's in flight, then close once the drag ends.
const OverflowPopoverRow = ({ booking, onClick, onDragChange, use24h, hideSensitive }) => {
  const viewOnly = useViewOnly();
  const ownOnly = useOwnBookingsOnly();
  const isDraggable = canDragBooking(booking, viewOnly, ownOnly);
  // A finger held on a row that cannot be moved says why (as on a card); a view-only login is simply not given a move (ZNLY-707).
  const { notify } = useContext(MoveModeContext);
  const refuseHold = useRef(null);
  if (!refuseHold.current) refuseHold.current = createRefuseHold({ ms: HOLD_MS });
  useEffect(() => () => refuseHold.current.cancel(), []);
  const refuseHandlers = !isDraggable && !viewOnly && notify ? {
    onPointerDown: (e) => { if (e.pointerType === 'touch') refuseHold.current.start(e.clientX, e.clientY, () => notify(refuseText(booking, ownOnly))); },
    onPointerMove: (e) => refuseHold.current.move(e.clientX, e.clientY),
    onPointerUp: () => refuseHold.current.cancel(),
    onPointerCancel: () => refuseHold.current.cancel(),
  } : {};
  const dragId = cardDragId(booking);

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    data: { booking, type: 'booking' },
    disabled: !isDraggable,
  });

  // Only report actual true<->false transitions, not the initial mount
  // (isDragging starts false) — otherwise the popover would close itself
  // the instant it opens.
  const prevDragging = useRef(false);
  useEffect(() => {
    if (prevDragging.current !== isDragging) {
      prevDragging.current = isDragging;
      onDragChange(isDragging);
    }
  }, [isDragging, onDragChange]);

  // Same hover card as a regular card (shared popover; see BookingHoverCard.jsx).
  const { ref: rowRef, handlers: hoverHandlers, hideNow } = useBookingHover(booking, { draggable: isDraggable, suppress: hideSensitive });

  return (
    <>
      <button
        ref={(node) => { rowRef.current = node; setNodeRef(node); }}
        type="button"
        data-hold-drag="true"
        className={`w-full text-left px-2.5 py-1.5 border-b border-border/50 last:border-b-0 hover:bg-background/80 transition-colors ${
          isDraggable ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
        onClick={() => {
          if (!isDragging) { hideNow(); onClick(booking); }
        }}
        onPointerEnter={hoverHandlers.onPointerEnter}
        onPointerLeave={hoverHandlers.onPointerLeave}
        onFocus={hoverHandlers.onFocus}
        onBlur={hoverHandlers.onBlur}
        onKeyDown={hoverHandlers.onKeyDown}
        {...(isDraggable ? { ...listeners, ...attributes } : refuseHandlers)}
      >
        <div className="text-[11px] font-medium text-text-primary truncate">{hideSensitive ? '•••••' : (booking.customerName || 'Guest')}</div>
        <div className="text-[10px] text-text-secondary truncate">{booking.serviceName || 'Service'}</div>
        <div className="text-[10px] font-data text-text-secondary/80">{formatClockRange(booking.startTime, booking.endTime, use24h)}</div>
      </button>
    </>
  );
};

const OverflowClassRow = ({ cls, drawnColId, canDrag, onClick, onDragChange, use24h }) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `class-${cls.id}`, data: { type: 'class', cls, drawnColId }, disabled: !canDrag });
  const prevDragging = useRef(false);
  useEffect(() => {
    if (prevDragging.current !== isDragging) { prevDragging.current = isDragging; onDragChange(isDragging); }
  }, [isDragging, onDragChange]);
  return (
    <button
      ref={setNodeRef}
      type="button"
      data-hold-drag="true"
      className={`w-full text-left px-2.5 py-1.5 border-b border-border/50 last:border-b-0 hover:bg-background/80 ${canDrag ? 'cursor-grab active:cursor-grabbing' : ''}`}
      onClick={() => { if (!isDragging) onClick(cls); }}
      {...(canDrag ? { ...listeners, ...attributes } : {})}
    >
      <div className="text-[11px] font-medium text-text-primary truncate">{cls.name}</div>
      <div className="text-[10px] text-text-secondary truncate">{cls.therapist_name} · {cls.booked}/{cls.spots}</div>
      <div className="text-[10px] font-data text-text-secondary/80">{formatClockRange(cls.start_time, cls.end_time, use24h)}</div>
    </button>
  );
};

// Badge showing "+N" for overflow in compact overlap layout. Split into two
// stacked regions: a small "+" strip on top (add a new booking at this same
// time — onAdd) and the count below. Clicking the count expands — but not
// into the badge's own narrow sliver, which is too thin to show a readable
// list. Instead it takes over the FULL cluster area (`expandedStyle`, same
// top/height/left/width the two cards + badge together already occupy) —
// still the same time slot, same therapist column, nothing floats outside
// it — and lists the hidden bookings (`bookings`) with a scroll. Deliberately
// NOT the 2 already-visible ones too: they're already rendered as their own
// draggable CalendarBookingCard, and dnd-kit doesn't allow two draggable
// elements sharing the same id in one DndContext.
const OverflowBadge = ({ count, bookings, style, expandedStyle, onBookingClick, onClassClick, canDragClass, drawnColId, onAdd, use24h, hideSensitive, onOpenChange }) => {
  const [expanded, setExpanded] = useState(false);
  // The grid lifts this cluster above its neighbours and hides the hover time label while the list is open (ZNLY-712).
  useEffect(() => { onOpenChange?.(expanded); }, [expanded]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { onOpenChange?.(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [rowDragging, setRowDragging] = useState(false);
  const wrapRef = useRef(null);

  // A list opened in a column scrolled partly under the pinned column or the header is brought fully into view (ZNLY-712).
  // Day view's scroll-padding keeps it clear of those sticky parts; 4-Day has none, so the sticky header is measured
  // (as useCalendarDnd does) and the grid scrolled up by what is still under it.
  useEffect(() => {
    const el = expanded ? wrapRef.current : null;
    if (!el?.scrollIntoView) return;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const sc = el.closest('[data-sticky-left]');
    const hdr = sc?.querySelector('.sticky.top-0');
    const under = hdr ? hdr.getBoundingClientRect().bottom - el.getBoundingClientRect().top : 0;
    if (under > 0) sc.scrollBy?.(0, -under);
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return undefined;
    const close = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setExpanded(false);
    };
    // Delay so the opening click itself doesn't immediately close it
    const id = setTimeout(() => {
      document.addEventListener('mousedown', close);
      document.addEventListener('keydown', close);
    }, 0);
    return () => {
      clearTimeout(id);
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [expanded]);

  if (expanded) {
    return (
      <div
        ref={wrapRef}
        data-overflow-list="true"
        className="absolute overflow-hidden border-2 border-primary/50 bg-surface rounded-sm flex flex-col z-dropdown shadow-spa-elevated"
        style={{ ...(expandedStyle || style), opacity: rowDragging ? 0 : 1, pointerEvents: rowDragging ? 'none' : 'auto' }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 flex items-center justify-between px-1.5 py-0.5 border-b border-border bg-background/60" style={{ height: 20 }}>
          <span className="text-[10px] font-semibold text-text-primary truncate">+{count} more</span>
          <Tooltip label="Collapse" className="contents"><button aria-label="Collapse"
            type="button"
            className="shrink-0 text-text-secondary hover:text-text-primary"
            onClick={(e) => { e.stopPropagation(); setExpanded(false); }}
          >
            <Icon name="X" size={11} />
          </button></Tooltip>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto">
          {(bookings || []).map((booking) => (booking.isClass ? (
            <OverflowClassRow
              key={`class-${booking.id}`}
              cls={booking.cls}
              use24h={use24h}
              drawnColId={drawnColId}
              canDrag={!!canDragClass?.(booking.cls)}
              onClick={(c) => { setExpanded(false); onClassClick?.(c); }}
              onDragChange={(dragging) => { setRowDragging(dragging); if (!dragging) setExpanded(false); }}
            />
          ) : (
            <OverflowPopoverRow
              key={cardDragId(booking)}
              booking={booking}
              use24h={use24h}
              hideSensitive={hideSensitive}
              onClick={(b) => {
                setExpanded(false);
                onBookingClick?.(b);
              }}
              onDragChange={(dragging) => {
                setRowDragging(dragging);
                if (!dragging) setExpanded(false);
              }}
            />
          )))}
        </div>
      </div>
    );
  }

  return (
    <div
      className="absolute overflow-hidden border-2 border-primary/40 bg-background/80 rounded-sm flex flex-col z-dropdown"
      data-overflow-booking-ids={(bookings || []).map(b => b.bookingId || b.id).join(' ')}
      style={style}
    >
      {!!onAdd && (
        <Tooltip label="Add booking at this time" className="contents"><button aria-label="Add booking at this time"
          type="button"
          className="shrink-0 flex items-center justify-center border-b border-primary/30 bg-primary/10 text-primary hover:bg-primary hover:text-white spa-transition-fast"
          style={{ height: 18 }}
          onClick={(e) => {
            e.stopPropagation();
            onAdd();
          }}
        >
          <Icon name="Plus" size={12} strokeWidth={3} />
        </button></Tooltip>
      )}
      <Tooltip label={`${count} more booking${count === 1 ? '' : 's'} — click to view`} className="contents"><button
        type="button"
        className="flex-1 min-h-0 flex items-center justify-center cursor-pointer hover:bg-background"
        onClick={(e) => {
          e.stopPropagation();
          setExpanded(true);
        }}
      >
        <span className="font-data text-[10px] leading-tight text-text-secondary px-0.5 whitespace-nowrap">
          +{count}
        </span>
      </button></Tooltip>
    </div>
  );
};

export default OverflowBadge;
