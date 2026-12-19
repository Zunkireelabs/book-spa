// @vitest-environment jsdom
// ZNLY-791: the confirm for a combo step says it moves ONE service of the booking, not the whole booking.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';

vi.mock('../../../../contexts/AvailabilityOverrideContext', () => ({ useAvailabilityGuard: () => ({ canOverride: false, guard: (run) => run(undefined) }) }));
const mocks = vi.hoisted(() => ({ index: null, overlap: false }));
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => ({ allowStaffOverlap: mocks.overlap }) }));
vi.mock('../../../../contexts/BranchContext', () => ({ useActiveBranchId: () => 'br1' }));
vi.mock('../../../../components/ui/StaffPicker', () => ({ useServiceEligibility: () => mocks.index }));
import ReassignConfirmDialog from './ReassignConfirmDialog';

const pr = (over = {}) => ({ booking: { customerName: 'Walk-in Sita', serviceName: 'ENERGISE BODY', date: '2026-12-12' }, bookingId: 'b1', type: 'therapist', sourceColId: 'unassigned',
  targetColId: 'tA', sourceColName: 'Unassigned', targetColName: 'Manisha', newDate: '2026-12-12', newStartTime: '11:00', newEndTime: '11:30', timeChanged: true, timeOnly: false, ...over });
const text = (p, bookings = []) => render(<ReassignConfirmDialog pendingReassign={p} calendarData={{ bookings }} staffLabel="Staff" locationLabel="Room" onCancel={vi.fn()} onConfirm={vi.fn()} />).baseElement.textContent;

afterEach(cleanup);
describe('combo step confirm (ZNLY-791)', () => {
  it('names the one service and says the rest of the booking stays', () => {
    const t = text(pr({ isComboLine: true }));
    expect(t).toContain('Walk-in Sita');
    expect(t).toContain('only ENERGISE BODY');
    expect(t).toContain('the rest of the booking stays');
    expect(t).toContain('Manisha');
  });
  it('a time-only step move is titled as a service reschedule', () => {
    expect(text(pr({ isComboLine: true, timeOnly: true, targetColId: 'unassigned' }))).toContain('Reschedule Service');
  });
  it('an ordinary booking move is unchanged', () => {
    const t = text(pr());
    expect(t).not.toContain('only ENERGISE BODY');
    expect(t).toContain('Reassign Staff');
  });
});

describe('combo step drag checks use the STEP, not the combo (ZNLY-791)', () => {
  // The combo's own service has no staff list (everyone passes); the step's service is done by tOther only.
  const index = { lists: { 'svc-step': ['tOther'] }, home: { tA: 'br1', tOther: 'br1' }, names: {}, labels: { 'svc-step': 'Hot stone' } };
  const step = (extra = {}) => pr({ isComboLine: true, booking: { customerName: 'Walk-in Sita', serviceName: 'Hot stone', serviceId: 'svc-combo', stepServiceId: 'svc-step', date: '2026-12-12' }, ...extra });
  it('warns that the person is not on the STEP service list, naming that service', () => {
    mocks.index = index;
    const t = text(step(), [{ id: 'b1', service_id: 'svc-combo', date: '2026-12-12' }]);
    expect(t).toContain('Hot stone');
    expect(t).toContain("Manisha doesn't do Hot stone"); // not the combo's service
  });
  it('says nothing when the person is on the step service list', () => {
    mocks.index = { ...index, lists: { 'svc-step': ['tA'] } };
    expect(text(step(), [{ id: 'b1', service_id: 'svc-combo', date: '2026-12-12' }])).not.toMatch(/doesn't (usually )?do/);
  });
  it('the overlap note follows another combo\'s STEP person and time, not its booking-level person', () => {
    mocks.index = null; mocks.overlap = true;
    const other = { id: 'b2', date: '2026-12-12', status: 'Confirmed', customer_name: 'Other Guest', therapist_id: 'tZ', start_time: '09:00:00', end_time: '10:00:00',
      booking_combo_items: [{ therapist_id: 'tA', start_time: '11:00:00', end_time: '11:30:00', service: { name: 'Back' } }] };
    expect(text(step(), [other])).toContain('Overlaps Other Guest');
    mocks.overlap = false;
  });
});
