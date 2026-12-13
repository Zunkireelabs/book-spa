import { nepalToday } from '../../../../utils/nepalTime';
import React, { useMemo, useState } from 'react';
import { nameForList } from '../../../../services/dataMasking';
import { formatClockRangeBare } from '../../../../utils/clockTime';
import { useCategoryColors } from './categoryColors';
import { monthCells } from './CalendarDatePicker';
import { isNoShow } from '../../../../services/bookingTransformers';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const MAX_CHIPS_PER_DAY = 3;
// Start–end on every chip, without am/pm ("10:00–11:30"): the end time is never dropped.
const span = (b, use24h) => formatClockRangeBare(b.startTime, b.endTime, use24h);

// Month grid view — a navigation/overview surface, not a management one: day
// cells show a handful of booking chips (click -> open that booking) and the
// date itself (click -> jump to Day view). No drag-and-drop, no per-staff
// columns, no attendance — those stay Day/Week-only.
const MonthGridView = ({ currentDate, bookings = [], hideSensitive, use24h = false, onDayClick, onBookingClick, phone = false }) => {
  const todayStr = nepalToday();
  const { colorsFor } = useCategoryColors();
  const tint = (b) => colorsFor(b, isNoShow(b) ? 'No Show' : b.status);
  const [picked, setPicked] = useState(null); // phone: the day whose bookings list below the grid

  const weeks = useMemo(() => monthCells(`${currentDate.slice(0, 7)}-01`), [currentDate]);

  const bookingsByDate = useMemo(() => {
    const map = {};
    for (const raw of bookings) {
      if (!raw.date) continue;
      // calendarData.bookings are raw DB rows (snake_case); the grid maps them to this card shape, so the month chips (and the
      // booking the panel opens) need the same camelCase fields.
      const b = {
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
      };
      (map[b.date] ||= []).push(b);
    }
    for (const list of Object.values(map)) {
      list.sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));
    }
    return map;
  }, [bookings]);

  const viewedMonth = new Date(currentDate + 'T00:00:00').getMonth();

  const who = (b) => (hideSensitive ? '•••••' : (nameForList(b.customerName, b.customerPhone) || b.serviceName));
  const open = (b) => (e) => { e.stopPropagation(); onBookingClick?.(b, e); };
  const key = (fn) => (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(e); } };

  if (phone) {
    // Mockup 3F: chips don't fit a 50px day, so each day shows coloured dots (+N past 3). Tap a day: its bookings list below; tap again for Day view.
    const day = picked || (currentDate.slice(0, 7) === todayStr.slice(0, 7) ? todayStr : currentDate);
    const list = bookingsByDate[day] || [];
    return (
      <div className="h-full overflow-auto px-3 pb-24">
        <div className="bg-[#f7f7f7] rounded-xl p-2">
          <div className="grid grid-cols-7 text-center text-[12px] text-[#8a8a90] pb-1.5">{WEEKDAY_LABELS.map((l) => <span key={l}>{l[0]}</span>)}</div>
          <div className="grid grid-cols-7 gap-1">
            {weeks.flat().map((dateStr) => {
              const inMonth = new Date(dateStr + 'T00:00:00').getMonth() === viewedMonth;
              const dayB = bookingsByDate[dateStr] || [];
              return (
                <button type="button" key={dateStr} onClick={() => (dateStr === day ? onDayClick?.(dateStr) : setPicked(dateStr))} aria-pressed={dateStr === day}
                  className={`h-[52px] rounded-xl flex flex-col items-center pt-1.5 gap-1 text-[14px] ${inMonth ? 'bg-white shadow-[0_0_0_1px_#ececef]' : 'text-[#b8b8b8]'} ${dateStr === day ? 'shadow-[0_0_0_1.5px_#309d4b]!' : ''}`}>
                  <span className={dateStr === todayStr ? 'w-6 h-6 -mt-0.5 rounded-full bg-[#309d4b] text-white flex items-center justify-center font-semibold' : ''}>{Number(dateStr.slice(8, 10))}</span>
                  {inMonth && dayB.length > 0 && (
                    <span className="flex items-center gap-[3px] text-[9px] text-[#8a8a90]">
                      {dayB.slice(0, MAX_CHIPS_PER_DAY).map((b, i) => <i key={i} className="w-[5px] h-[5px] rounded-full" style={{ background: tint(b).bar }} />)}
                      {dayB.length > MAX_CHIPS_PER_DAY && `+${dayB.length - MAX_CHIPS_PER_DAY}`}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <p className="px-1 pt-3 pb-2 text-[13px] text-[#7a7a7a]">
          {new Date(day + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} · {list.length} booking{list.length === 1 ? '' : 's'}
        </p>
        <div className="space-y-1.5">
          {list.map((b, i) => {
            const c = tint(b);
            return (
              <button type="button" key={b.bookingId || i} data-booking-card="true" onClick={open(b)}
                className="w-full min-h-[52px] px-3 rounded-xl flex items-center gap-2 text-left text-[14px] font-medium" style={{ background: c.fill, color: c.text }}>
                <span className="flex-1 truncate">{who(b)} · {b.serviceName}</span>
                <span className="shrink-0 font-normal">{span(b, use24h)}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // Mockup 2D (without the grey tray, user 2026-12-08): the weekday row, one white board split by straight lines, chips tinted like the day cards.
  return (
    <div className="flex flex-col mx-4 mb-4 h-[calc(100%-1rem)] overflow-hidden bg-white rounded-xl border border-[#e9e9ec] shadow-[0_1px_2px_rgba(0,0,0,.05),0_6px_14px_-8px_rgba(0,0,0,.10)]">
      <div className="grid grid-cols-7 shrink-0 h-[46px] items-center border-b border-[#ececef]">
        {WEEKDAY_LABELS.map((label) => <div key={label} className="text-center text-[13px] text-[#8a8a90]">{label}</div>)}
      </div>
      <div className="flex-1 min-h-0 overflow-auto grid" style={{ gridTemplateRows: `repeat(${weeks.length}, minmax(110px, 1fr))` }}>
        {weeks.map((row, ri) => (
          <div key={ri} className="grid grid-cols-7 min-h-0 border-b border-[#ececef] last:border-b-0">
            {row.map((dateStr) => {
              const inMonth = new Date(dateStr + 'T00:00:00').getMonth() === viewedMonth;
              const isToday = dateStr === todayStr;
              const dayBookings = bookingsByDate[dateStr] || [];
              const shown = dayBookings.length > MAX_CHIPS_PER_DAY ? MAX_CHIPS_PER_DAY - 1 : dayBookings.length; // the "+N more" line takes a chip's place
              const overflow = dayBookings.length - shown;
              return (
                <div role="button" tabIndex={0} key={dateStr} onClick={() => onDayClick?.(dateStr)} onKeyDown={key(() => onDayClick?.(dateStr))}
                  aria-label={new Date(dateStr + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}
                  className={`min-w-0 min-h-0 overflow-hidden flex flex-col p-2 border-r border-[#ececef] last:border-r-0 cursor-pointer spa-transition-fast ${inMonth ? 'hover:bg-[#fafafa]' : 'bg-[#f7f7f7]'}`}>
                  <span className={`self-start text-[13.5px] ${isToday ? 'min-w-[24px] h-6 px-1 rounded-full bg-[#309d4b] text-white font-semibold flex items-center justify-center' : inMonth ? 'text-text-primary' : 'text-[#b8b8b8]'}`}>
                    {Number(dateStr.slice(8, 10))}
                  </span>
                  {overflow > 0 && <span className="mt-1 text-[12px] text-[#8a8a90]">+{overflow} more</span>}
                  <div className="mt-auto pt-1 space-y-1 min-w-0">
                    {dayBookings.slice(0, shown).map((b, i) => {
                      const c = tint(b);
                      return (
                        <div key={b.bookingId || b.id || i} role="button" tabIndex={0} onClick={open(b)} onKeyDown={key(open(b))} data-booking-card="true"
                          className="h-[22px] px-1.5 flex items-center gap-1 rounded-xl text-[12px] font-medium shadow-[inset_0_0_0_1px_rgba(0,0,0,.06)] hover:brightness-[.97]"
                          style={{ background: c.fill, color: c.text }}>
                          <span className="flex-1 truncate">{who(b)}</span>
                          <span className="shrink-0 font-normal opacity-80">{span(b, use24h)}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
};

export default MonthGridView;
