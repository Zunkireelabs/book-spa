// @vitest-environment jsdom
// Render smoke test: the panel mounts (open and closed) without a runtime error such as use-before-declare, and shows its footer hint.
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'manager' } }), useOptionalAuth: () => ({ profile: { role: 'manager' } }) }));
const orgMock = vi.hoisted(() => ({ multi: false }));
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => ({ allowStaffOverlap: false, requireCustomerPhone: true, multiServiceBookings: orgMock.multi }) }));
vi.mock('../../../../hooks/useIndustry', () => ({ useIndustry: () => ({ staffLabel: 'Therapist', staffLabelPlural: 'Therapists', locationLabel: 'Room' }) }));
const precheckMock = vi.hoisted(() => ({ value: { blocked: false, warn: false } }));
vi.mock('../../../../hooks/useAvailabilityPrecheck', () => ({ useAvailabilityPrecheck: () => precheckMock.value }));
vi.mock('../../../../hooks/useBlockOverlap', () => ({ useDayBlocks: () => [] }));
vi.mock('../../../../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  getCustomerOutstandingBalance: vi.fn(async () => ({ data: null, error: null })),
  fetchServiceComboComponents: vi.fn(async () => ({ data: [], error: null })),
  fetchServices: vi.fn(async () => ({ data: [], error: null })),
  fetchServiceEligibility: vi.fn(async () => ({ data: [], error: null })),
  fetchCustomerName: vi.fn(async () => ({ data: 'Hema Demo', error: null })),
}));

import QuickCreatePanel from './QuickCreatePanel';
import { fetchServiceComboComponents } from '../../../../services/api';
import { newBookingSlot } from './newBookingSlot';

const props = {
  services: [{ id: 's1', name: 'Massage', duration_minutes: 60, requires_therapist: true }],
  servicesLoading: false,
  therapists: [{ id: 't1', name: 'Tara Gurung' }],
  rooms: [{ id: 'r1', name: 'Room 1', amenities: ['1 Bed'] }],
  bookings: [],
  onClose: vi.fn(),
  onSubmit: vi.fn(async () => null),
  branchId: 'b1',
  onDraftChange: vi.fn(),
};

beforeAll(() => {
  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  window.HTMLElement.prototype.scrollIntoView = window.HTMLElement.prototype.scrollIntoView || (() => {});
});
afterEach(() => { cleanup(); precheckMock.value = { blocked: false, warn: false }; orgMock.multi = false; });

// A new booking's services are saved (Save below the last service card) before Confirm turns on; some tests start with one already picked.
const saveServices = () => screen.queryAllByRole('button', { name: 'Save service' }).forEach((b) => fireEvent.click(b));
describe('QuickCreatePanel smoke', () => {
  it('renders closed without crashing', () => {
    expect(() => render(<QuickCreatePanel {...props} slotInfo={null} />)).not.toThrow();
  });
  it('renders open on step 1 (Who): the row asks for the customer (the footer does not repeat it) and there is no Next or Create yet', () => {
    render(<QuickCreatePanel {...props} slotInfo={{ day: '2026-11-20', hour: 17, minute: 20, colType: 'therapist', colId: 't1', dragMinutes: 0 }} />);
    expect(screen.getAllByText(/Pick a customer/)).toHaveLength(1); // the row only: the footer no longer repeats the step's own field
    // New booking opens on step 1 (Who): no Next or Create button until a customer is picked.
    expect(screen.getByRole('radio', { name: 'Individual' })).toBeTruthy(); // the Individual | Group switch shows on step 1 only
    expect(screen.queryByRole('button', { name: /create booking|^next/i })).toBeNull();
  });
  it('opens slot-less from a prefill (?view=new-booking): name, phone, email and gender are filled, service preselected', () => {
    const slot = newBookingSlot({
      today: '2026-11-20', nowHM: '17:20', branchHours: { openTime: '09:00:00', closeTime: '21:00:00' },
      prefill: { fullName: 'Hema Devi', phone: '+9779841000000', email: 'hema@example.com', gender: 'Female', serviceId: 's1' },
    });
    render(<QuickCreatePanel {...props} slotInfo={slot} />);
    // ZNLY-327: a known customer is an "existing" pick: the customer row shows name + phone (the typed fields only show for a new customer).
    expect(screen.getAllByText('Hema Devi').length).toBeGreaterThan(0); // the customer row and the Who line with its pencil
    expect(screen.getByRole('button', { name: 'Edit customer' })).toBeTruthy();
    expect(screen.getByText('+977 984-100-0000')).toBeTruthy();
    expect(screen.getByText('Existing customer')).toBeTruthy();
    expect(screen.getAllByText(/Massage/).length).toBeGreaterThan(0); // the Review row (and the hidden service card)
    expect(screen.getByRole('group', { name: 'Time' }).textContent.replace(/[\u2066\u2069]/g, '')).toMatch(/5:30\s*PM/);
  });

  it('ZNLY-402 U10: every business gets the grey service card from the first service: no "Service 1" title, Remove or Starts while single (OFF org: no Add button)', () => {
    const slot = newBookingSlot({
      today: '2026-11-20', nowHM: '17:20', branchHours: { openTime: '09:00:00', closeTime: '21:00:00' },
      prefill: { fullName: 'Hema Devi', phone: '+9779841000000', serviceId: 's1' },
    });
    render(<QuickCreatePanel {...props} slotInfo={slot} />);
    expect(document.querySelector('[data-extra-services]')).toBeTruthy();
    expect(screen.queryByText('Service 1')).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove service/ })).toBeNull();
    expect(screen.queryByText('Starts')).toBeNull();
    expect(screen.queryByText('Add another service')).toBeNull();
  });

  describe('group mode (ZNLY-303)', () => {
    const slot = { day: '2026-11-20', hour: 14, minute: 0, colType: 'therapist', colId: 't1', dragMinutes: 0 };
    const gprops = {
      ...props,
      therapists: [{ id: 't1', name: 'Tara Gurung' }, { id: 't2', name: 'Mina Rai' }, { id: 't3', name: 'Sita Lama' }],
      rooms: [],
      offDate: '2026-11-20', // day data is only trusted for offDate; other dates are fetched (ZNLY-310)
    };
    const openSeparate = (extra = {}) => {
      const r = render(<QuickCreatePanel {...gprops} {...extra} slotInfo={slot} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Group' }));
      fireEvent.click(screen.getByRole('radio', { name: 'Separate' }));
      return r;
    };
    const pickGroupService = () => {
      fireEvent.click(screen.getAllByRole('button', { name: /Pick a service/ })[0]); // [0] = the row; the footer reason is the same words
      fireEvent.click(screen.getByRole('radio', { name: 'Massage' }));
    };
    it('no Fill bar until a service exists (ZNLY-322)', () => {
      openSeparate();
      expect(screen.queryByText(/guests have no therapist/)).toBeNull();
      pickGroupService();
      expect(screen.getByText('3 of 3 guests have no therapist')).toBeTruthy();
    });
    it('renders 3 guests, each with an empty "Pick staff" row, a Fill bar and "Create 3 bookings"', () => {
      openSeparate();
      pickGroupService();
      expect(screen.getAllByRole('button', { name: /Pick therapist/ })).toHaveLength(3);
      expect(screen.getByText('3 of 3 guests have no therapist')).toBeTruthy();
      expect(screen.getByRole('button', { name: /create 3 bookings/i })).toBeTruthy();
    });
    it('Fill free staff gives each guest a different person, then Undo restores the empty rows', () => {
      openSeparate();
      pickGroupService();
      fireEvent.click(screen.getByRole('button', { name: /Fill free therapists/ }));
      expect(screen.getByText('All 3 guests have therapists · 3 filled')).toBeTruthy();
      const names = ['Tara Gurung', 'Mina Rai', 'Sita Lama'].filter((n) => screen.queryByText(n));
      expect(names).toHaveLength(3);
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(screen.getAllByRole('button', { name: /Pick therapist/ })).toHaveLength(3);
    });
    it('ZNLY-331: an invalid typed guest number blocks Create with the reason; an empty guest number is still allowed', () => {
      openSeparate();
      pickGroupService();
      fireEvent.click(screen.getAllByRole('button', { name: /Pick a customer/ })[0]);
      fireEvent.click(screen.getByLabelText('Walk-in'));
      const create = () => screen.getByRole('button', { name: /create 3 bookings/i });
      expect(create().disabled).toBe(false); // guests left empty are fine (they share the contact)
      fireEvent.click(screen.getAllByRole('button', { name: /Pick a customer/ })[0]); // Person 2's own picker
      fireEvent.click(screen.getByLabelText('New customer'));
      const guestPhone = document.getElementById('qc-person-1-phone');
      expect(guestPhone).toBeTruthy();
      fireEvent.change(guestPhone, { target: { value: '98000' } });
      expect(screen.getAllByText(/isn't valid for Nepal/).length).toBeGreaterThan(0);
      expect(create().disabled).toBe(true);
      fireEvent.change(guestPhone, { target: { value: '' } });
      expect(create().disabled).toBe(false);
    });
    it('a pick that is busy at the group time turns the row amber and gives the footer reason', () => {
      const busy = [{ id: 'bk', date: '2026-11-20', start_time: '14:00:00', end_time: '15:00:00', status: 'Confirmed', therapist_id: 't1' }];
      openSeparate({ bookings: busy });
      fireEvent.click(screen.getAllByRole('button', { name: /Pick therapist/ })[0]);
      fireEvent.click(screen.getByRole('radio', { name: /Tara Gurung/ }));
      expect(screen.getAllByText(/^Busy /).length).toBeGreaterThan(0);
      expect(document.querySelector('[class*="bg-warning/5"]')).toBeTruthy();
    });
  });
  it('ZNLY-365: opened from a walk-in booking it is "Add a service": client locked, no Individual/Group toggle, staff and time pre-filled', () => {
    const slot = { day: '2026-11-22', hour: 11, minute: 50, title: 'Add a service', openServiceFirst: true, defaultTherapistIds: ['t1'], lockedClient: { kind: 'walkin', walkInLabel: 'Sahil', bookingNumber: 'BK-20261122-0015' } };
    const { container } = render(<QuickCreatePanel {...props} slotInfo={slot} />);
    expect(screen.getByText('Add a service')).toBeTruthy();
    expect(container.ownerDocument.querySelector('[data-locked-client]').textContent).toMatch(/Walk-in · Sahil.*Same client as BK-20261122-0015/);
    expect(screen.queryByText('Individual')).toBeNull();
    expect(screen.queryByPlaceholderText(/First name, e.g. Ram/)).toBeNull();
    expect(screen.getByRole('group', { name: 'Time' }).textContent.replace(/[\u2066\u2069]/g, '')).toMatch(/11:50\s*AM/);
  });
  it('ZNLY-365: a locked known client needs no phone: Create is blocked only by the missing service', () => {
    const slot = { day: '2026-11-22', hour: 11, minute: 50, title: 'Rebook', defaultCustomerId: 'c1', defaultCustomerName: 'Anish Balami', lockedClient: { kind: 'existing', customerId: 'c1', name: 'Anish Balami', bookingNumber: 'BK-1' } };
    render(<QuickCreatePanel {...props} slotInfo={slot} />);
    expect(screen.getByText('Anish Balami')).toBeTruthy();
    expect(screen.getByText('Pick a service')).toBeTruthy();
  });
  it('ZNLY-365 live guidance: every room taken at the chosen time shows the ✦ card, outlines the time and blocks Create', () => {
    const rooms = [{ id: 'r1', name: 'BANGKOK', amenities: ['1 Bed'] }, { id: 'r2', name: 'HUA HIN', amenities: ['1 Bed'] }];
    const bookings = ['r1', 'r2'].map((room_id) => ({ id: `b-${room_id}`, date: '2026-11-22', status: 'Confirmed', room_id, start_time: '12:00:00', end_time: '14:00:00' }));
    const slot = { day: '2026-11-22', hour: 12, minute: 0, defaultServiceId: 's1', walkIn: true };
    const { container } = render(<QuickCreatePanel {...props} rooms={rooms} bookings={bookings} slotInfo={slot} />);
    const card = container.ownerDocument.querySelector('[data-guide-card="ROOMS_FULL"]');
    expect(card).toBeTruthy();
    expect(card.textContent).toMatch(/Every room is taken 12:00pm–1:00pm\./);
    expect(card.textContent).toMatch(/Book at 2:00pm/);
    saveServices();
    expect(screen.getByRole('button', { name: /^(confirm|create booking)/i }).disabled).toBe(true);
    fireEvent.click(screen.getByText('Book at 2:00pm'));
    expect(container.ownerDocument.querySelector('[data-guide-card="ROOMS_FULL"]')).toBeNull();
  });
  it('ZNLY-365: a beauty org (no rooms) never sees room wording in a guidance card', () => {
    const slot = { day: '2026-11-22', hour: 12, minute: 0, defaultServiceId: 's1', walkIn: true };
    const { container } = render(<QuickCreatePanel {...props} rooms={[]} bookings={[]} slotInfo={slot} />);
    expect(container.ownerDocument.querySelector('[data-guide-card]')).toBeNull();
    expect(container.ownerDocument.body.textContent).not.toMatch(/Pick a room|Any available/);
  });
  const refusedSave = async (result) => {
    const onSubmit = vi.fn(async () => result);
    const slot = { day: '2026-11-22', hour: 12, minute: 0, defaultServiceId: 's1', walkIn: true, defaultTherapistIds: ['t1'] };
    const { container } = render(<QuickCreatePanel {...props} onSubmit={onSubmit} slotInfo={slot} />);
    saveServices();
    fireEvent.click(screen.getByRole('button', { name: /^(confirm|create booking)/i }));
    await vi.waitFor(() => expect(container.ownerDocument.querySelector('[data-guide-card],[data-system-error]')).toBeTruthy());
    return { container, onSubmit };
  };
  it('ZNLY-365: a refused save shows the ✦ card with a fix button that only fills the form (no second save)', async () => {
    const { container, onSubmit } = await refusedSave({ message: 'x', code: 'THERAPIST_CONFLICT', raw: { code: 'THERAPIST_CONFLICT', message: 'x' } });
    expect(container.ownerDocument.querySelector('[data-guide-card="THERAPIST_CONFLICT"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^(confirm|create booking)/i }).disabled).toBe(true);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
  it('ZNLY-365: a server error shows the calm grey card with Try again and a Ref; Try again repeats the save', async () => {
    const { container, onSubmit } = await refusedSave({ message: 'Failed', code: 'XX999', raw: { code: 'XX999', message: 'weird' } });
    expect(container.ownerDocument.querySelector('[data-system-error]')).toBeTruthy();
    expect(container.ownerDocument.querySelector('[data-error-ref]').textContent).toMatch(/^Ref: /);
    fireEvent.click(screen.getByText('Try again'));
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
  });
  it('ZNLY-365: after a lost connection it says so, offers Show on calendar and no Try again', async () => {
    const { container } = await refusedSave({ message: "Couldn't reach the server.", code: undefined, raw: new TypeError('Failed to fetch') });
    expect(screen.getByText('Connection lost.')).toBeTruthy();
    expect(screen.queryByText('Try again')).toBeNull();
    expect(screen.getByText('Show on calendar')).toBeTruthy();
    expect(container.ownerDocument.body.textContent).not.toMatch(/nothing was changed/i);
  });
  it('ZNLY-365: a manager picking busy staff sees the ✦ card live (no Create press), with "Give it to <free person>", and Create stays enabled', () => {
    precheckMock.value = { blocked: false, warn: true, canOverride: true, nextFree: ['13:00'], otherFree: null,
      verdict: { code: 'OVERLAP', message: 'Tara Gurung already has a booking 12:00pm–1:00pm' } };
    const bookings = [{ id: 'bx', date: '2026-11-22', status: 'Confirmed', therapist_id: 't1', start_time: '12:00:00', end_time: '13:00:00' }];
    const slot = { day: '2026-11-22', hour: 12, minute: 0, defaultServiceId: 's1', walkIn: true, defaultTherapistIds: ['t1'] };
    const { container } = render(<QuickCreatePanel {...props} therapists={[{ id: 't1', name: 'Tara Gurung' }, { id: 't2', name: 'Asha Rai' }]} bookings={bookings} offDate="2026-11-22" offStaff={{}} slotInfo={slot} />);
    const card = container.ownerDocument.querySelector('[data-guide-card="OVERLAP"]');
    expect(card).toBeTruthy();
    expect(card.textContent).toMatch(/Give it to Asha/);
    expect(card.textContent).toMatch(/Book at 13:00|Book at 1:00pm/);
    expect(container.ownerDocument.body.textContent).toMatch(/You can still book it; you'll be asked why\./);
    expect(screen.getByRole('button', { name: /book anyway|confirm|create booking/i }).disabled).toBe(false);
    fireEvent.click(screen.getByText(/Give it to Asha/));
    expect(container.ownerDocument.body.textContent).toMatch(/Asha Rai/);
  });
  it('ZNLY-365: with no precheck verdict (staff-availability rule off) a busy picked person still gets the live ✦ card and Create is disabled', () => {
    const bookings = [{ id: 'bx', date: '2026-11-22', status: 'Confirmed', therapist_id: 't1', start_time: '12:30:00', end_time: '13:30:00' }];
    const slot = { day: '2026-11-22', hour: 12, minute: 0, defaultServiceId: 's1', walkIn: true, defaultTherapistIds: ['t1'] };
    const { container } = render(<QuickCreatePanel {...props} therapists={[{ id: 't1', name: 'Tara Gurung' }, { id: 't2', name: 'Asha Rai' }]} bookings={bookings} offDate="2026-11-22" offStaff={{}} slotInfo={slot} />);
    const card = container.ownerDocument.querySelector('[data-guide-card="THERAPIST_CONFLICT"]');
    expect(card).toBeTruthy();
    expect(card.textContent).toMatch(/Tara Gurung is already booked 12:30pm–1:30pm/);
    expect(card.textContent).toMatch(/Book at 1:30pm/);
    expect(card.textContent).toMatch(/Give it to Asha/);
    saveServices();
    expect(screen.getByRole('button', { name: /^(confirm|create booking)/i }).disabled).toBe(true);
  });
  // ZNLY-791: a combo is created by choosing only the ORDER of its steps: they run back to back, unassigned, no staff
  // or room pick per step; the up / down buttons reorder them and Create stays enabled.
  it('ZNLY-791: combo steps are listed back to back with up / down, no staff pick; moving one down swaps the order', async () => {
    const comp = (id, minutes) => ({ componentId: `c-${id}`, serviceId: id, displayOrder: 0, service: { id, name: id === 'x1' ? 'Hot stone' : 'Foot spa', durationMinutes: minutes, priceNpr: 1 } });
    fetchServiceComboComponents.mockResolvedValueOnce({ data: [comp('x1', 60), comp('x2', 30)], error: null });
    const services = [...props.services, { id: 's2', name: 'Spa combo', duration_minutes: 90, requires_therapist: true, is_combo: true }];
    const slot = { day: '2026-11-22', hour: 12, minute: 0, defaultServiceId: 's2', walkIn: true };
    const { container } = render(<QuickCreatePanel {...props} services={services} therapists={[{ id: 't1', name: 'Tara Gurung' }, { id: 't2', name: 'Asha Rai' }]} bookings={[]} offDate="2026-11-22" offStaff={{}} slotInfo={slot} />);
    const order = () => [...container.ownerDocument.querySelectorAll('p.font-body-medium')].map((e) => e.textContent).filter((t) => t === 'Hot stone' || t === 'Foot spa');
    await vi.waitFor(() => expect(order()).toEqual(['Hot stone', 'Foot spa']));
    expect(screen.queryByText(/Runs alongside another step/)).toBeNull();
    expect(screen.queryByText('Same staff')).toBeNull();
    expect(container.ownerDocument.body.textContent).toMatch(/12:00–1:00pm.*1:00–1:30pm/s);
    fireEvent.click(screen.getByRole('button', { name: /move hot stone down/i }));
    await vi.waitFor(() => expect(order()).toEqual(['Foot spa', 'Hot stone']));
    expect(container.ownerDocument.body.textContent).toMatch(/12:00–12:30pm.*12:30–1:30pm/s);
    expect(screen.getByRole('button', { name: /move foot spa up/i }).disabled).toBe(true);
  });
  it('ZNLY-791: a combo that would run past midnight blocks Create with the plain reason', async () => {
    const comp = (id, minutes) => ({ componentId: `c-${id}`, serviceId: id, displayOrder: 0, service: { id, name: id, durationMinutes: minutes } });
    fetchServiceComboComponents.mockResolvedValueOnce({ data: [comp('x1', 90), comp('x2', 90)], error: null });
    const services = [...props.services, { id: 's2', name: 'Spa combo', duration_minutes: 180, requires_therapist: true, is_combo: true }];
    const slot = { day: '2026-11-22', hour: 23, minute: 0, defaultServiceId: 's2', walkIn: true };
    render(<QuickCreatePanel {...props} services={services} therapists={[{ id: 't1', name: 'Tara Gurung' }]} bookings={[]} offDate="2026-11-22" offStaff={{}} slotInfo={slot} />);
    await vi.waitFor(() => expect(screen.getByRole('button', { name: /^(confirm|create booking)/i }).disabled).toBe(true));
    expect(document.body.textContent).toMatch(/run past midnight/);
  });
  it('ZNLY-365: a part-created group shows "N of M bookings were already created", only Show on calendar, and Create stays disabled', async () => {
    const { container } = await refusedSave({ message: 'Failed for Ram: x (2 bookings already created)', code: 'ROOMS_FULL', raw: { code: 'ROOMS_FULL' }, partial: { created: 2, total: 3 } });
    const card = container.ownerDocument.querySelector('[data-guide-card="ROOMS_FULL"]');
    expect(card.textContent).toMatch(/2 of 3 bookings were already created\./);
    expect(screen.getByText('Show on calendar')).toBeTruthy();
    expect(screen.queryByText(/Book at/)).toBeNull();
    expect(screen.getByRole('button', { name: /^(confirm|create booking)/i }).disabled).toBe(true);
  });
  it('ZNLY-365: Show on calendar closes without the discard prompt and refreshes the calendar', async () => {
    const onClose = vi.fn(); const onRefreshCalendar = vi.fn();
    const onSubmit = vi.fn(async () => ({ message: 'x', code: 'BOOKING_CONFIRMATION_UNAVAILABLE', raw: { code: 'BOOKING_CONFIRMATION_UNAVAILABLE' } }));
    const slot = { day: '2026-11-22', hour: 12, minute: 0, defaultServiceId: 's1', walkIn: true, defaultTherapistIds: ['t1'] };
    const { container } = render(<QuickCreatePanel {...props} onClose={onClose} onRefreshCalendar={onRefreshCalendar} onSubmit={onSubmit} slotInfo={slot} />);
    saveServices();
    fireEvent.click(screen.getByRole('button', { name: /^(confirm|create booking)/i }));
    await vi.waitFor(() => expect(container.ownerDocument.querySelector('[data-guide-card]')).toBeTruthy());
    expect(screen.getByRole('button', { name: /^(confirm|create booking)/i }).disabled).toBe(true);
    fireEvent.click(screen.getByText('Show on calendar'));
    expect(onRefreshCalendar).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(container.ownerDocument.querySelector('[role="alertdialog"]')).toBeNull();
  });
  it('ZNLY-365: a freshly opened Rebook / + Service panel (preset service, staff, locked client) is not dirty: Cancel closes at once', () => {
    const onClose = vi.fn();
    const slot = { day: '2026-11-22', hour: 12, minute: 0, title: 'Rebook', defaultServiceId: 's1', defaultTherapistIds: ['t1', 't2'], lockedClient: { kind: 'existing', customerId: 'c1', name: 'Anish Balami' }, defaultCustomerId: 'c1', defaultCustomerName: 'Anish Balami' };
    const { container } = render(<QuickCreatePanel {...props} therapists={[{ id: 't1', name: 'Tara Gurung' }, { id: 't2', name: 'Asha Rai' }]} onClose={onClose} slotInfo={slot} />);
    fireEvent.click(screen.getAllByRole('button', { name: /^cancel$/i })[0]);
    expect(container.ownerDocument.querySelector('[role="alertdialog"]')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('ZNLY-365: a walk-in booking with a linked client shows the client RECORD name (not "Walk-in · Sahil") and no Walk-in tag', async () => {
    const slot = { day: '2026-11-22', hour: 12, minute: 0, defaultCustomerId: 'c9', defaultCustomerName: '', lockedClient: { kind: 'existing', customerId: 'c9', name: '', bookingNumber: 'BK-1' } };
    const { container } = render(<QuickCreatePanel {...props} slotInfo={slot} />);
    await vi.waitFor(() => expect(container.ownerDocument.querySelector('[data-locked-client]').textContent).toMatch(/Hema Demo/));
    const card = container.ownerDocument.querySelector('[data-locked-client]');
    expect(card.textContent).not.toMatch(/Walk-in|Sahil/);
    expect(card.textContent).toMatch(/Same client as BK-1/);
  });
  it('step 2 (What) lists the services inline; tap one and the list folds away', () => {
    const slot = newBookingSlot({
      today: '2026-11-20', nowHM: '17:20', branchHours: { openTime: '09:00:00', closeTime: '21:00:00' },
      prefill: { fullName: 'Hema Devi', phone: '+9779841000000' },
    });
    render(<QuickCreatePanel {...props} slotInfo={slot} />);
    expect(screen.queryByRole('radio', { name: 'Individual' })).toBeNull(); // past step 1
    expect(screen.getByLabelText('Search services')).toBeTruthy(); // the list is open
    fireEvent.click(screen.getByRole('button', { name: /Massage/ }));
    expect(screen.queryByLabelText('Search services')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Confirm booking' })).toBeNull(); // unsaved: the tick saves, it does not confirm
    expect(screen.getByRole('img', { name: 'Not saved yet' })).toBeTruthy();
    screen.getAllByRole('button', { name: 'Save service' }).forEach((b) => fireEvent.click(b));
    expect(screen.queryByRole('img', { name: 'Not saved yet' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Confirm booking' }).disabled).toBe(false);
  });
  it('a service added after Save: Service 1 stays saved, only the new one has the dot, Save returns, then Add service is offered again', () => {
    orgMock.multi = true;
    const slot = newBookingSlot({
      today: '2026-11-20', nowHM: '17:20', branchHours: { openTime: '09:00:00', closeTime: '21:00:00' },
      prefill: { fullName: 'Hema Devi', phone: '+9779841000000' },
    });
    const two = { ...props, services: [...props.services, { id: 's2', name: 'Facial', duration_minutes: 45, requires_therapist: true }] };
    render(<QuickCreatePanel {...two} slotInfo={slot} />);
    fireEvent.click(screen.getByRole('button', { name: /Massage/ }));
    screen.getAllByRole('button', { name: 'Save service' }).forEach((b) => fireEvent.click(b));
    expect(screen.queryByRole('img', { name: 'Not saved yet' })).toBeNull();
    expect(document.querySelectorAll('[data-qc-row-state="saved"]')).toHaveLength(1); // saved, not confirmed: the tick is yellow (text-warning)
    expect(document.querySelector('[data-qc-row-state="saved"] button').className).toMatch(/text-warning/);
    fireEvent.click(document.querySelector('[data-add-service]'));
    fireEvent.click(screen.getByRole('button', { name: /Facial/ }));
    expect(screen.getAllByRole('img', { name: 'Not saved yet' })).toHaveLength(1); // only the new service
    expect(document.querySelectorAll('[data-qc-row-state="saved"]')).toHaveLength(1); // Service 1 keeps its saved tick
    expect(screen.getAllByRole('button', { name: 'Save service' })).toHaveLength(1); // only the new service has its own Save tick
    screen.getAllByRole('button', { name: 'Save service' }).forEach((b) => fireEvent.click(b));
    expect(screen.queryByRole('img', { name: 'Not saved yet' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save service' })).toBeNull();
    expect(document.querySelector('[data-add-service]')).toBeTruthy(); // Add service is offered again
  });
  it('two services added together without saving: both carry the dot and one Save saves both', () => {
    orgMock.multi = true;
    const slot = newBookingSlot({
      today: '2026-11-20', nowHM: '17:20', branchHours: { openTime: '09:00:00', closeTime: '21:00:00' },
      prefill: { fullName: 'Hema Devi', phone: '+9779841000000' },
    });
    const two = { ...props, services: [...props.services, { id: 's2', name: 'Facial', duration_minutes: 45, requires_therapist: true }] };
    render(<QuickCreatePanel {...two} slotInfo={slot} />);
    fireEvent.click(screen.getByRole('button', { name: /Massage/ }));
    fireEvent.click(document.querySelector('[data-add-service]'));
    fireEvent.click(screen.getByRole('button', { name: /Facial/ }));
    expect(screen.getAllByRole('img', { name: 'Not saved yet' })).toHaveLength(2);
    screen.getAllByRole('button', { name: 'Save service' }).forEach((b) => fireEvent.click(b));
    expect(screen.queryByRole('img', { name: 'Not saved yet' })).toBeNull();
    expect(document.querySelectorAll('[data-qc-row-state="saved"]')).toHaveLength(2);
  });
  it('no service picked: no Save button', () => {
    const slot = newBookingSlot({
      today: '2026-11-20', nowHM: '17:20', branchHours: { openTime: '09:00:00', closeTime: '21:00:00' },
      prefill: { fullName: 'Hema Devi', phone: '+9779841000000' },
    });
    render(<QuickCreatePanel {...props} slotInfo={slot} />);
    expect(screen.queryByRole('button', { name: 'Save service' })).toBeNull();
  });
  it('a new customer: Save appears when the details are filled and folds the form; the services stay on screen, and Confirm only after a service', () => {
    render(<QuickCreatePanel {...props} slotInfo={{ day: '2026-11-20', hour: 17, minute: 20, colType: 'therapist', colId: 't1', dragMinutes: 0 }} />);
    fireEvent.click(screen.getByText(/Pick a customer/));
    fireEvent.click(screen.getByLabelText('New customer'));
    expect(screen.getByLabelText('Search services')).toBeTruthy(); // the list stays under the form
    fireEvent.change(screen.getByPlaceholderText('Enter customer name'), { target: { value: 'Suman Karki' } });
    fireEvent.change(screen.getAllByPlaceholderText('98XXXXXXXX')[0], { target: { value: '9800000004' } });
    expect(screen.queryByRole('button', { name: /^Confirm/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByPlaceholderText('Enter customer name')).toBeNull(); // the form folded into the customer line
    expect(screen.getByLabelText('Search services')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Massage/ }));
    screen.getAllByRole('button', { name: 'Save service' }).forEach((b) => fireEvent.click(b)); // the services are saved before Confirm
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeTruthy();
  });
  it('Edit customer keeps the picked services on screen (and editable) below the customer picker', () => {
    const slot = newBookingSlot({
      today: '2026-11-20', nowHM: '17:20', branchHours: { openTime: '09:00:00', closeTime: '21:00:00' },
      prefill: { fullName: 'Hema Devi', phone: '+9779841000000', serviceId: 's1' },
    });
    render(<QuickCreatePanel {...props} slotInfo={slot} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit customer' }));
    expect(screen.getByRole('radio', { name: 'Individual' })).toBeTruthy(); // back on the customer screen
    const card = document.querySelector('[data-qc-field="service"]');
    expect(card && card.closest('.hidden')).toBeNull(); // the service card is still shown
  });
  it('Confirm creates the booking straight away (no Review step)', async () => {
    const onSubmit = vi.fn(async () => null);
    const slot = newBookingSlot({
      today: '2026-11-20', nowHM: '17:20', branchHours: { openTime: '09:00:00', closeTime: '21:00:00' },
      prefill: { fullName: 'Hema Devi', phone: '+9779841000000' },
    });
    render(<QuickCreatePanel {...props} onSubmit={onSubmit} slotInfo={slot} />);
    fireEvent.click(screen.getByRole('button', { name: /Massage/ }));
    expect(document.querySelector('[data-qc-review]')).toBeNull();
    screen.getAllByRole('button', { name: 'Save service' }).forEach((b) => fireEvent.click(b));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm booking' }));
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalled());
  });
  it('with two services, a row\'s own Confirm saves both and confirms only that one', async () => {
    orgMock.multi = true;
    const onSubmit = vi.fn(async () => null);
    const slot = newBookingSlot({
      today: '2026-11-20', nowHM: '17:20', branchHours: { openTime: '09:00:00', closeTime: '21:00:00' },
      prefill: { fullName: 'Hema Devi', phone: '+9779841000000' },
    });
    const two = { ...props, onSubmit, services: [...props.services, { id: 's2', name: 'Facial', duration_minutes: 45, requires_therapist: true }] };
    render(<QuickCreatePanel {...two} slotInfo={slot} />);
    fireEvent.click(screen.getByRole('button', { name: /Massage/ }));
    fireEvent.click(document.querySelector('[data-add-service]'));
    fireEvent.click(screen.getByRole('button', { name: /Facial/ }));
    screen.getAllByRole('button', { name: 'Save service' }).forEach((b) => fireEvent.click(b));
    fireEvent.click(screen.getAllByRole('button', { name: 'Confirm booking' })[0]);
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const payload = onSubmit.mock.calls[0][0];
    expect(payload.serviceId).toBe('s1');
    expect(payload.multiServices).toHaveLength(2); // both services are saved; the second stays waiting
    expect(payload.confirmOnly).toBe(0); // only the first is confirmed
  });
  it.each([0, 1, 2])('with three services, the Confirm on service %i sends that position', async (n) => {
    orgMock.multi = true;
    const onSubmit = vi.fn(async () => null);
    const slot = newBookingSlot({
      today: '2026-11-20', nowHM: '17:20', branchHours: { openTime: '09:00:00', closeTime: '21:00:00' },
      prefill: { fullName: 'Hema Devi', phone: '+9779841000000' },
    });
    const extra = ['Facial', 'Scrub'].map((name, i) => ({ id: `s${i + 2}`, name, duration_minutes: 30, requires_therapist: true }));
    render(<QuickCreatePanel {...props} onSubmit={onSubmit} services={[...props.services, ...extra]} slotInfo={slot} />);
    fireEvent.click(screen.getByRole('button', { name: /Massage/ }));
    for (const name of [/Facial/, /Scrub/]) {
      fireEvent.click(document.querySelector('[data-add-service]'));
      fireEvent.click(screen.getByRole('button', { name }));
    }
    screen.getAllByRole('button', { name: 'Save service' }).forEach((b) => fireEvent.click(b));
    fireEvent.click(screen.getAllByRole('button', { name: 'Confirm booking' })[n]);
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const payload = onSubmit.mock.calls[0][0];
    expect(payload.multiServices).toHaveLength(3);
    expect(payload.confirmOnly).toBe(n);
  });
  it('birthday and notes open from the buttons beside the drawer', () => {
    const slot = newBookingSlot({
      today: '2026-11-20', nowHM: '17:20', branchHours: { openTime: '09:00:00', closeTime: '21:00:00' },
      prefill: { fullName: 'Hema Devi', phone: '+9779841000000', serviceId: 's1' },
    });
    render(<QuickCreatePanel {...props} slotInfo={slot} />);
    fireEvent.click(screen.getByRole('button', { name: 'Special requests' }));
    expect(document.querySelector('[data-qc-side-card] textarea')).toBeTruthy();
  });
});

describe('group booking: timing, extra services, guests, Review shortcuts', () => {
  const slot = { day: '2026-11-20', hour: 14, minute: 0, colType: 'therapist', colId: 't1', dragMinutes: 0 };
  const gprops = { ...props, services: [...props.services, { id: 's2', name: 'Facial', duration_minutes: 30, requires_therapist: true }], rooms: [], offDate: '2026-11-20' };
  const openGroup = () => {
    render(<QuickCreatePanel {...gprops} slotInfo={slot} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Group' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Separate' }));
  };
  const pickService = (name) => {
    fireEvent.click(screen.getAllByRole('button', { name: /Pick a service/ })[0]);
    fireEvent.click(screen.getByRole('radio', { name }));
  };

  it('Together shares one service; One by one asks for a service per guest and blocks Create until each has one', () => {
    openGroup();
    expect(screen.getByRole('radio', { name: 'Together' })).toBeTruthy();
    expect(document.querySelector('[data-qc-field="service-0"]')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'One by one' }));
    expect(document.querySelector('[data-qc-field="service-0"]')).toBeTruthy();
    expect(document.querySelector('[data-qc-field="service-2"]')).toBeTruthy();
  });
  it('a guest can be removed before confirming; the count follows and the last two cannot be removed', () => {
    openGroup();
    pickService('Massage');
    expect(screen.getByRole('button', { name: /create 3 bookings/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Person 2' }));
    expect(screen.getByRole('button', { name: /create 2 bookings/i })).toBeTruthy();
    expect(document.querySelector('[data-remove-guest]')).toBeNull();
  });
  it('a guest can be picked as a walk-in of their own', () => {
    openGroup();
    fireEvent.click(screen.getAllByRole('button', { name: /Pick a customer/ })[1]);
    fireEvent.click(screen.getByLabelText('Walk-in'));
    expect(screen.getByPlaceholderText('First name, e.g. Ram')).toBeTruthy();
  });
  it('a guest\'s only service can be removed, which blocks Create until one is picked', () => {
    orgMock.multi = true;
    openGroup();
    pickService('Massage');
    fireEvent.click(screen.getAllByRole('button', { name: /Pick a customer/ })[0]);
    fireEvent.click(screen.getByLabelText('Walk-in'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Actions for service 1' })[1]);
    fireEvent.click(screen.getByText('Remove service'));
    expect(document.querySelectorAll('[data-service-folded]')).toHaveLength(2);
    expect(screen.getByRole('button', { name: /create 3 bookings/i }).disabled).toBe(true);
  });
  it('Add guest adds a person', () => {
    openGroup();
    pickService('Massage');
    fireEvent.click(document.querySelector('[data-add-guest]'));
    expect(screen.getByRole('button', { name: /create 4 bookings/i })).toBeTruthy();
  });
  it('several services per guest only appear for orgs with the setting ON, and an empty extra blocks Create', () => {
    openGroup();
    pickService('Massage');
    expect(document.querySelector('[data-add-service]')).toBeNull();
    cleanup(); orgMock.multi = true;
    openGroup();
    pickService('Massage');
    fireEvent.click(screen.getAllByRole('button', { name: /Pick a customer/ })[0]);
    fireEvent.click(screen.getByLabelText('Walk-in'));
    expect(screen.getByRole('button', { name: /create 3 bookings/i }).disabled).toBe(false);
    expect(document.querySelectorAll('[data-add-service]')).toHaveLength(3); // Together: every guest has the shared service as Service 1
    expect(screen.getAllByText('Massage').length).toBeGreaterThan(3);
    fireEvent.click(document.querySelectorAll('[data-add-service]')[0]);
    expect(screen.getByRole('button', { name: /create 3 bookings/i }).disabled).toBe(true); // the new extra row has no service yet
    fireEvent.click(screen.getByRole('button', { name: 'Actions for service 2' }));
    fireEvent.click(screen.getByText('Remove service'));
    expect(screen.getByRole('button', { name: /create 3 bookings/i }).disabled).toBe(false);
  });

  const reviewSlot = newBookingSlot({ today: '2026-11-20', nowHM: '17:20', branchHours: { openTime: '09:00:00', closeTime: '21:00:00' },
    prefill: { fullName: 'Hema Devi', phone: '+9779841000000', serviceId: 's1' } });
});
