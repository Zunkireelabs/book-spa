// @vitest-environment jsdom
// ZNLY-545: a failed load never shows zero counts. First load fails -> error + Retry, chips without a number, no rows.
// A reload fails while data is on screen -> the old rows and counts stay, the error with Retry sits above them. Retry recovers.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const m = vi.hoisted(() => ({ screen: vi.fn() }));
const TIMEOUT = { code: '57014', message: 'canceling statement due to statement timeout' };
const okData = (n) => ({
  data: {
    rows: Array.from({ length: n }, (_, i) => ({
      id: `id-${i}`, booking_number: `BK-${i}`, branch_id: 'b1', date: '2026-12-07', start_time: '10:00:00', end_time: '11:00:00',
      status: 'Confirmed', payment_status: 'unpaid', customer_name: `Zz Guest ${i}`, service_name_snapshot: 'Massage', base_amount: 1000, discount_amount: 0, final_amount: 1000,
    })),
    total: n, counts: { all: n, come: n, spa: 0, done: 0, unpaid: n, void: 0 }, rooms: [], branch: null, eligibility: {},
  },
  error: null,
});

vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'admin', id: 'u1' } }), useOptionalAuth: () => ({ profile: { role: 'admin' } }) }));
vi.mock('../../../contexts/OrgContext', () => ({ useOrg: () => ({ multiServiceBookings: false }), useOptionalOrg: () => ({}) }));
vi.mock('../../../contexts/BranchContext', () => ({ useBranch: () => ({ isOverall: true }) }));
vi.mock('../../../contexts/AvailabilityOverrideContext', () => ({ useAvailabilityGuard: () => ({ guard: (fn) => fn() }) }));
vi.mock('../../../hooks/useIndustry', () => ({ useIndustry: () => ({ enableRooms: false, locationLabel: 'Room' }) }));
vi.mock('../../../lib/pickerData', () => ({ usePickerList: () => ({ data: [] }) }));
vi.mock('../../../components/ui/UnlinkedLoginNotice', () => ({ default: () => null }));
vi.mock('../../../components/ui/BookingActionModal', () => ({ default: () => null }));
vi.mock('../../dashboard-home/DashboardPanels', () => ({ CreateBookingHost: () => null }));
vi.mock('../../../services/api', async (importOriginal) => {
  const empty = async () => ({ data: [], error: null });
  return {
    ...(await importOriginal()),
    getBookingsScreen: m.screen,
    fetchTherapists: empty, fetchAttendance: empty, fetchBlocksForRange: empty, fetchTransferOccurrences: empty, fetchShiftsForRange: empty, fetchRenderedVisitTherapists: empty,
  };
});

import BookingsViewPanel from './BookingsViewPanel';

const renderPanel = () => render(<MemoryRouter initialEntries={['/x/dashboard?view=bookings']}><BookingsViewPanel branchId="b1" /></MemoryRouter>);
// the number shown on the "All" view chip ('' = no number)
const allCount = () => document.querySelector('[data-count="all"]')?.textContent ?? null;

beforeEach(() => {
  m.screen.mockReset();
  window.matchMedia = window.matchMedia || ((q) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} }));
  globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
});
afterEach(() => cleanup());

describe('Bookings list: a failed load (ZNLY-545)', () => {
  it('first load fails: plain error + Retry, the chips show no number (never 0), no rows; Retry recovers', async () => {
    m.screen.mockResolvedValueOnce({ data: null, error: TIMEOUT });
    renderPanel();
    await screen.findByText('The server took too long to answer. Please try again.');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(allCount()).toBe('');
    expect(screen.queryByText(/No bookings/)).toBeNull();
    expect(screen.queryByText('Zz Guest 0')).toBeNull();

    m.screen.mockResolvedValueOnce(okData(3));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Zz Guest 0');
    expect(allCount()).toBe('3');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('a reload fails while data is on screen: the old rows and counts stay, the error with Retry sits above them', async () => {
    m.screen.mockResolvedValueOnce(okData(2));
    renderPanel();
    await screen.findByText('Zz Guest 1');
    expect(allCount()).toBe('2');

    m.screen.mockResolvedValueOnce({ data: null, error: TIMEOUT });
    // a search re-reads the same date range: the rows on screen are still this range's
    fireEvent.change(screen.getByLabelText('Search bookings'), { target: { value: 'Zz' } });
    await screen.findByText('The server took too long to answer. Please try again.', {}, { timeout: 2000 });
    expect(screen.getByText('Zz Guest 1')).toBeTruthy();
    expect(allCount()).toBe('2');
    const err = await screen.findByText('The server took too long to answer. Please try again.');
    // eslint-disable-next-line no-bitwise
    expect(err.compareDocumentPosition(screen.getByText('Zz Guest 1')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    m.screen.mockResolvedValueOnce(okData(2));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull());
  });
});
