import React from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { cardDragId, canDragBooking } from './CalendarBookingCard';
import { useBookingHover } from './BookingHoverCard';
import { useViewOnly, useOwnBookingsOnly } from '../../../../contexts/AuthContext';

// Shared by the Month grid and the Week / 4-Day lists: the raw calendar row -> the card shape, a draggable booking chip,
// and a droppable day cell (dropping a chip on another day moves the booking to that day, same time: useCalendarDnd).

// calendarData.bookings are raw DB rows (snake_case); the panel a click opens needs the same camelCase fields the grid maps to.
export const toCard = (raw) => ({
  ...raw,
  id: raw.id,
  bookingId: raw.id,
  bookingNumber: raw.booking_number,
  customerName: raw.customer_name,
  customerPhone: raw.customer_phone || null,
  serviceName: raw.service?.name || 'Service',
  paymentStatus: raw.payment_status,
  startTime: (raw.start_time || '').slice(0, 8),
  endTime: (raw.end_time || '').slice(0, 8),
  roomId: raw.room_id,
  therapistId: raw.therapist_id,
  serviceCategory: raw.service?.category || null,
});

export const groupByDate = (bookings) => {
  const map = {};
  for (const raw of bookings) {
    if (!raw.date) continue;
    const b = toCard(raw);
    (map[b.date] ||= []).push(b);
  }
  for (const list of Object.values(map)) list.sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));
  return map;
};

const key = (fn) => (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(e); } };

export const BookingChip = ({ b, color, name, time, onOpen, stacked = false, draggable = true, hideSensitive = false }) => {
  const viewOnly = useViewOnly();
  const ownOnly = useOwnBookingsOnly();
  const can = draggable && canDragBooking(b, viewOnly, ownOnly); // past / started / paid bookings stay put, as on the grid
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: cardDragId(b), data: { booking: b, type: 'booking' }, disabled: !can });
  // the same hover card as a calendar card
  const { ref: hoverRef, handlers: hover, hideNow } = useBookingHover(b, { draggable: can, suppress: hideSensitive || isDragging });
  const open = (e) => { e.stopPropagation(); if (!isDragging) { hideNow(); onOpen?.(b, e); } };
  return (
    <div ref={(node) => { hoverRef.current = node; setNodeRef(node); }} role="button" tabIndex={0} onClick={open} onKeyDown={key(open)} data-booking-card="true" onPointerEnter={hover.onPointerEnter} onPointerLeave={hover.onPointerLeave} onFocus={hover.onFocus} onBlur={hover.onBlur}
      {...listeners} {...attributes}
      className={`select-none px-1.5 flex gap-x-1 rounded-xl text-[12px] font-medium shadow-[inset_0_0_0_1px_rgba(0,0,0,.06)] hover:brightness-[.97] ${can ? 'cursor-grab active:cursor-grabbing' : ''} ${isDragging ? 'opacity-40' : ''} ${stacked ? 'flex-col py-1 leading-tight' : 'h-[22px] items-center'}`}
      style={{ background: color.fill, color: color.text }}>
      {stacked ? (
        <>
          <span className="whitespace-nowrap font-normal opacity-80">{time}</span>
          <span className="truncate">{name}</span>
        </>
      ) : (
        <>
          <span className="flex-1 truncate">{name}</span>
          <span className="shrink-0 font-normal opacity-80">{time}</span>
        </>
      )}
    </div>
  );
};

// A day that accepts a dropped booking. Renders the element itself so the caller keeps its own layout classes.
export const DayDropCell = ({ day, className = '', children, ...rest }) => {
  const { setNodeRef, isOver } = useDroppable({ id: `day-${day}`, data: { type: 'day-cell', day } });
  return <div ref={setNodeRef} data-day-cell={day} className={`${className} ${isOver ? 'bg-primary/5 ring-2 ring-inset ring-primary/40' : ''}`} {...rest}>{children}</div>;
};
