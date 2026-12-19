// @vitest-environment jsdom
// ZNLY-791: "Assign >" on a COMBO opens the booking panel (step by step); a normal booking still goes to the staff step.
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

const api = vi.hoisted(() => ({ rows: [], assign: vi.fn() }));
vi.mock('../../../../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchUnassignedBookings: vi.fn(async () => ({ data: api.rows, error: null })),
  getCalendarBookings: vi.fn(async () => ({ data: { bookings: [], therapists: [] }, error: null })),
  fetchAttendance: vi.fn(async () => ({ data: [] })),
  fetchShiftsForRange: vi.fn(async () => ({ data: [] })),
  assignTherapist: (...a) => api.assign(...a),
}));
vi.mock('../../../../contexts/AvailabilityOverrideContext', () => ({ useAvailabilityGuard: () => ({ guard: async (run) => run(undefined), canOverride: false }) }));
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => ({ allowStaffOverlap: false }) }));
import AssignFlow from './AssignFlow';
import { nepalNow } from '../../../../utils/customerDirectory';

beforeAll(() => {
  window.ResizeObserver = window.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
});
beforeEach(() => { api.rows = []; api.assign = vi.fn(); });
afterEach(cleanup);

const today = () => nepalNow().today;
const combo = (id, name) => ({ id, customer_name: name, status: 'Confirmed', date: today(), start_time: '23:00:00', end_time: '23:30:00', created_by: 'u', service: { name: 'Combo' },
  booking_combo_items: [{ id: `${id}-s`, therapist_id: null, room_id: null, service: { requires_therapist: true }, room: null }], booking_therapists: [] });
const plain = (id, name) => ({ id, customer_name: name, status: 'Confirmed', date: today(), start_time: '22:00:00', end_time: '22:30:00', created_by: 'u', service: { name: 'Massage', requires_therapist: true }, booking_therapists: [], booking_combo_items: [] });
const flow = (props = {}) => <AssignFlow isOpen onClose={props.onClose || vi.fn()} branchId="b1" currentDate={today()} calendarData={{ rooms: [], therapists: [], bookings: [] }} attendanceMap={{}} shiftsByTherapist={{}} onOpenCombo={props.onOpenCombo} {...props} />;

// The list rows are re-created on every render, so settle first, then tap the live node.
const tap = async (text) => { await screen.findByText(text); await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); fireEvent.click(screen.getByText(text)); };

describe('Assign tray with a combo (ZNLY-791)', () => {
  it('tapping a combo row opens the panel for it, closes the tray, and assigns nobody', async () => {
    api.rows = [combo('c1', 'Sita Combo'), plain('p1', 'Plain Guest')];
    const onOpenCombo = vi.fn(); const onClose = vi.fn();
    render(flow({ onOpenCombo, onClose }));
    await tap('Sita Combo');
    expect(onOpenCombo).toHaveBeenCalledWith('c1');
    expect(onClose).toHaveBeenCalled();
    expect(api.assign).not.toHaveBeenCalled();
  });

  it('a normal row still goes to the staff step, not the panel', async () => {
    api.rows = [combo('c1', 'Sita Combo'), plain('p1', 'Plain Guest')];
    const onOpenCombo = vi.fn();
    render(flow({ onOpenCombo }));
    await tap('Plain Guest');
    await screen.findByText(/Plain Guest/);
    expect(onOpenCombo).not.toHaveBeenCalled();
  });

  it('the auto-pick of a single unassigned combo opens the panel too', async () => {
    api.rows = [combo('c9', 'Only Combo')];
    const onOpenCombo = vi.fn();
    render(flow({ onOpenCombo }));
    await waitFor(() => expect(onOpenCombo).toHaveBeenCalledWith('c9'));
    expect(api.assign).not.toHaveBeenCalled();
  });

  it('the bar\'s target (startBookingId) for a combo opens the panel', async () => {
    api.rows = [combo('c1', 'Sita Combo'), plain('p1', 'Plain Guest')];
    const onOpenCombo = vi.fn();
    render(flow({ onOpenCombo, startBookingId: 'c1' }));
    await waitFor(() => expect(onOpenCombo).toHaveBeenCalledWith('c1'));
  });
});
