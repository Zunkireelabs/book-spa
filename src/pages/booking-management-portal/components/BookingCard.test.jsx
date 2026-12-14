// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import React from 'react';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import BookingCard from './BookingCard';
import { transformBooking } from '../../../services/bookingTransformers';

afterEach(cleanup);

const open = (dbRow) => {
  const { container } = render(<BookingCard booking={transformBooking(dbRow)} onReschedule={() => {}} onCancel={() => {}} />);
  fireEvent.click(container.querySelector('button'));
  return container;
};
const pins = () => document.querySelectorAll('svg.lucide-map-pin').length;
const base = { id: 'uuid-1', booking_number: 'BK-1', status: 'Confirmed', date: '2026-12-10', start_time: '10:00:00', final_amount: 100 };

describe('BookingCard (ZNLY-564)', () => {
  it('shows the branch name and the Nepal "Booked on" date', () => {
    // 20:00 UTC on 6 Dec is already 7 Dec in Nepal (UTC+05:45).
    open({ ...base, branch: { id: 'b1', name: 'Thamel' }, created_at: '2026-12-06T20:00:00Z' });
    expect(screen.getByText('Thamel')).toBeTruthy();
    expect(screen.getByText('Booked on:')).toBeTruthy();
    expect(screen.getByText('2026-12-07')).toBeTruthy();
    expect(pins()).toBe(1);
  });

  it('hides both rows when the booking has no branch or created_at', () => {
    open(base);
    expect(screen.queryByText('Booked on:')).toBeNull();
    expect(pins()).toBe(0);
  });
});
