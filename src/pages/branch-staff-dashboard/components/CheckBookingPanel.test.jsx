// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, act, cleanup, screen } from '@testing-library/react';

const api = vi.hoisted(() => ({ searchBookings: vi.fn(), updateBookingStatus: vi.fn(), rescheduleBooking: vi.fn() }));
vi.mock('../../../services/api', () => api);
vi.mock('../../../hooks/useIndustry', () => ({ useIndustry: () => ({ staffLabel: 'Staff' }) }));
// Stand-ins: the test drives searches directly and reads which booking is shown.
vi.mock('../../booking-management-portal/components/BookingSearch', () => ({
  default: ({ onSearch }) => (<><button onClick={() => onSearch('first')}>s1</button><button onClick={() => onSearch('second')}>s2</button></>),
}));
vi.mock('../../booking-management-portal/components/BookingCard', () => ({
  default: ({ booking, onReschedule }) => (<>
    <div data-testid="card">{booking.id}</div>
    <div data-testid="details">{`${booking.service}|${booking.branchName}|${booking.date}|${booking.time}|${booking.createdAt}`}</div>
    <button onClick={() => onReschedule(booking)}>resched</button>
  </>),
}));
vi.mock('../../booking-management-portal/components/BookingHistory', () => ({ default: () => null }));
vi.mock('./StaffReschedulePanel', () => ({
  default: ({ booking, onConfirm }) => <button onClick={() => onConfirm({ bookingId: booking.bookingId, newDate: '2026-12-10', newStartTime: '15:30' })}>confirm</button>,
}));
import CheckBookingPanel from './CheckBookingPanel';

const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const row = (n) => ({ id: `uuid-${n}`, booking_number: n, status: 'Pending', final_amount: 100 });

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('CheckBookingPanel search', () => {
  it('last request wins: an older search finishing late does not overwrite the newer result', async () => {
    const first = deferred(); const second = deferred();
    api.searchBookings.mockImplementation((_b, q) => (q === 'first' ? first.promise : second.promise));
    render(<CheckBookingPanel branchId="b1" />);
    act(() => { screen.getByText('s1').click(); });
    act(() => { screen.getByText('s2').click(); });
    await act(async () => { second.resolve({ data: [row('BK-SECOND')], error: null }); });
    await act(async () => { first.resolve({ data: [row('BK-FIRST')], error: null }); });
    expect(screen.getByTestId('card').textContent).toBe('BK-SECOND');
  });
});

describe('CheckBookingPanel reschedule (ZNLY-567)', () => {
  const full = {
    id: 'uuid-1', booking_number: 'BK-1', status: 'Confirmed', final_amount: 100, date: '2026-12-09', start_time: '10:00:00',
    service: { name: 'Swedish Massage', duration_minutes: 60 }, branch: { name: 'Thamel' }, created_at: '2026-12-01T09:00:00Z',
  };
  const searchAndReschedule = async (result) => {
    api.searchBookings.mockResolvedValue({ data: [full], error: null });
    api.rescheduleBooking.mockResolvedValue(result);
    render(<CheckBookingPanel branchId="b1" />);
    await act(async () => { screen.getByText('s1').click(); });
    act(() => { screen.getByText('resched').click(); });
    await act(async () => { screen.getByText('confirm').click(); });
  };

  it('keeps service, branch and booked-on, and shows the new date and time', async () => {
    // The real partial shape rescheduleBooking returns.
    await searchAndReschedule({ data: { success: true, bookingId: 'uuid-1', bookingDate: '2026-12-10', startTime: '15:30:00', endTime: '16:30:00', therapistId: null, roomId: null }, error: null });
    expect(screen.getByTestId('details').textContent).toBe('Swedish Massage|Thamel|2026-12-10|15:30|2026-12-01T09:00:00Z');
  });

  it('a failed reschedule leaves the card as it was', async () => {
    await searchAndReschedule({ data: null, error: { code: 'ROOM_CONFLICT', message: 'x' } });
    expect(screen.getByTestId('details').textContent).toBe('Swedish Massage|Thamel|2026-12-09|10:00|2026-12-01T09:00:00Z');
  });
});
