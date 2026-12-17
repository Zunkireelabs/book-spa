// @vitest-environment jsdom
// ZNLY-791: the confirm for a combo step says it moves ONE service of the booking, not the whole booking.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';

vi.mock('../../../../contexts/AvailabilityOverrideContext', () => ({ useAvailabilityGuard: () => ({ canOverride: false, guard: (run) => run(undefined) }) }));
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => ({ allowStaffOverlap: false }) }));
vi.mock('../../../../contexts/BranchContext', () => ({ useActiveBranchId: () => 'br1' }));
vi.mock('../../../../components/ui/StaffPicker', () => ({ useServiceEligibility: () => null }));
import ReassignConfirmDialog from './ReassignConfirmDialog';

const pr = (over = {}) => ({ booking: { customerName: 'Walk-in Sita', serviceName: 'ENERGISE BODY', date: '2026-12-12' }, bookingId: 'b1', type: 'therapist', sourceColId: 'unassigned',
  targetColId: 'tA', sourceColName: 'Unassigned', targetColName: 'Manisha', newDate: '2026-12-12', newStartTime: '11:00', newEndTime: '11:30', timeChanged: true, timeOnly: false, ...over });
const text = (p) => render(<ReassignConfirmDialog pendingReassign={p} calendarData={{ bookings: [] }} staffLabel="Staff" locationLabel="Room" onCancel={vi.fn()} onConfirm={vi.fn()} />).baseElement.textContent;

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
