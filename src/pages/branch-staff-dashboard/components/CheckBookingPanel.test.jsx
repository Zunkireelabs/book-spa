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
vi.mock('../../booking-management-portal/components/BookingCard', () => ({ default: ({ booking }) => <div data-testid="card">{booking.id}</div> }));
vi.mock('../../booking-management-portal/components/BookingHistory', () => ({ default: () => null }));
vi.mock('./StaffReschedulePanel', () => ({ default: () => null }));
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
