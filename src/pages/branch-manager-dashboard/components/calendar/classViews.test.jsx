// @vitest-environment jsdom
// Fitness: classes in the month view and in the grid's columns and lanes.
import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';

vi.mock('../../../../contexts/OrgContext', async () => {
  const { createContext } = await import('react');
  return { default: createContext(null), useOrg: () => ({ orgId: 'o1', multiServiceBookings: false, calendarColorByCategory: false }) };
});
vi.mock('../../../../hooks/useIndustry', () => ({ useIndustry: () => ({ locationLabel: 'Studio', staffLabel: 'Instructor' }) }));

import MonthGridView from './MonthGridView';
import CalendarGrid from './CalendarGrid';
import { shownClasses } from './classes';

beforeAll(() => {
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  window.ResizeObserver = window.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  window.HTMLElement.prototype.scrollTo = window.HTMLElement.prototype.scrollTo || (() => {});
});
afterEach(cleanup);

const DAY = '2030-01-07';
const cls = (over = {}) => ({ id: 'c1', date: DAY, start_time: '09:00:00', end_time: '10:00:00', minutes: 60, name: 'Mat Pilates', therapist_id: 't1', therapist_name: 'Asha', room_id: 'r1', spots: 15, booked: 12, status: 'open', ...over });
const booking = { id: 'b1', date: DAY, start_time: '09:00:00', end_time: '10:00:00', therapist_id: 't1', room_id: 'r1', status: 'Confirmed', customer_name: 'Maya', service: { name: 'Private' } };

describe('month view', () => {
  it('lists a class as a line with its count; a click opens it, not the day; hiding names keeps the class name', () => {
    const onClassClick = vi.fn(); const onDayClick = vi.fn();
    const { getByText, queryByText } = render(<MonthGridView currentDate={DAY} bookings={[booking]} classes={[cls()]} hideSensitive onClassClick={onClassClick} onDayClick={onDayClick} />);
    expect(getByText('12/15')).toBeTruthy();
    expect(queryByText(/Maya/)).toBe(null);
    fireEvent.click(getByText(/Mat Pilates/));
    expect(onClassClick).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }));
    expect(onDayClick).not.toHaveBeenCalled();
  });
  it('a business without classes keeps day cells that never scroll', () => {
    const { container } = render(<MonthGridView currentDate={DAY} bookings={[booking]} />);
    expect(container.querySelector('.overflow-y-auto')).toBe(null);
  });
});

describe('grid columns and lanes', () => {
  const grid = (props) => render(
    <CalendarGrid therapists={[{ id: 't1', name: 'Asha' }, { id: 't2', name: 'Mina' }]} rooms={[{ id: 'r1', name: 'Studio A' }, { id: 'r2', name: 'Studio B' }]}
      bookings={[booking]} classes={[cls()]} attendanceMap={{}} attendanceByTherapist={{}} currentDate={DAY} onBookingClick={() => {}} {...props} />,
  );
  const columnOf = (el) => el.closest('[data-col-id]')?.getAttribute('data-col-id');

  it('puts a class in the instructor column, sharing lanes with a private booking', () => {
    const { container } = grid();
    const card = container.querySelector('[data-class-card="c1"]');
    expect(columnOf(card)).toBe('t1');
    const other = container.querySelector('[data-booking-key="b1"]');
    expect(card.parentElement).toBe(other.parentElement);
    expect(card.style.width).not.toBe('');
  });
  it('puts it in the studio column when grouped by studio', () => {
    const { container } = grid({ columnMode: 'room', classes: [cls({ room_id: 'r2' })] });
    expect(columnOf(container.querySelector('[data-class-card="c1"]'))).toBe('r2');
  });
  it('a click opens the class and never books anything', () => {
    const onClassClick = vi.fn(); const onBookingClick = vi.fn(); const onEmptySlotClick = vi.fn();
    const { container } = grid({ onClassClick, onBookingClick, onEmptySlotClick });
    fireEvent.click(container.querySelector('[data-class-card="c1"]'));
    expect(onClassClick).toHaveBeenCalled();
    expect(onBookingClick).not.toHaveBeenCalled();
    expect(onEmptySlotClick).not.toHaveBeenCalled();
  });
});

describe('cancelled classes', () => {
  const off = cls({ id: 'c2', status: 'cancelled', cancel_reason: 'Asha is busy' });
  it('stay on the calendar, except a stopped run', () => {
    expect(shownClasses([off, cls({ id: 'c3', status: 'cancelled', cancel_reason: 'Class stopped' })]).map((c) => c.id)).toEqual(['c2']);
  });
  it('show as cancelled in the month and the grid, and open', () => {
    const onClassClick = vi.fn();
    const month = render(<MonthGridView currentDate={DAY} classes={[off]} onClassClick={onClassClick} />);
    fireEvent.click(month.getByText('Cancelled'));
    expect(onClassClick).toHaveBeenCalledWith(off);
    cleanup();
    const { container } = render(<CalendarGrid therapists={[{ id: 't1', name: 'Asha' }]} rooms={[]} bookings={[]} classes={[off]} attendanceMap={{}} attendanceByTherapist={{}} currentDate={DAY} onClassClick={onClassClick} />);
    const card = container.querySelector('[data-class-card="c2"]');
    expect(card.textContent).toContain('Cancelled');
  });
});
