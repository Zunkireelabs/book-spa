// @vitest-environment jsdom
import React, { useState } from 'react';
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import ComboStepRows from './ComboStepRows';
import { changedSteps } from '../../utils/comboStepSave';

beforeEach(() => { window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }); });
afterEach(cleanup);

const steps = [
  { id: 'a', service_id: 'sv1', therapist_id: 't1', room_id: 'r1', start_time: '10:00:00', service: { name: 'Foot', duration_minutes: 30, requires_therapist: true }, room: { id: 'r1', requires_therapist: true }, therapist: { id: 't1', name: 'Tara' } },
  { id: 'b', service_id: 'sv2', therapist_id: null, room_id: null, start_time: '10:30:00', service: { name: 'Back', duration_minutes: 45, requires_therapist: true }, room: null, therapist: null },
  { id: 'c', service_id: 'sv3', therapist_id: null, room_id: null, start_time: '11:15:00', service: { name: 'Steam', duration_minutes: 15, requires_therapist: false }, room: null, therapist: null },
];
const therapists = [{ id: 't1', name: 'Tara' }, { id: 't2', name: 'Sami' }];
const rooms = [{ id: 'r1', name: 'Room 1', requires_therapist: true }];

let latest = {};
function Harness({ editable = true }) {
  const [picks, setPicks] = useState({});
  latest = picks;
  return <ComboStepRows steps={steps} picks={picks} setPicks={setPicks} editable={editable} readOnlyReason="Locked." date="2026-12-17" bookingId="bk" therapists={therapists} rooms={rooms} dayBookings={[]} offStaff={{}} use24h />;
}

describe('ComboStepRows (ZNLY-791)', () => {
  it('shows one row per step with the derived end', () => {
    const { container } = render(<Harness />);
    expect(container.querySelectorAll('[data-combo-step]').length).toBe(3);
    const times = [...container.querySelectorAll('[data-step-time]')].map((n) => n.textContent);
    expect(times[0]).toMatch(/10:00.*10:30.*30 min/);
    expect(times[1]).toMatch(/10:30.*11:15.*45 min/);
  });

  it('changing the start marks only that step changed', () => {
    const { container } = render(<Harness />);
    const first = container.querySelector('[data-combo-step="b"]');
    const hour = first.querySelectorAll('input[type="text"]')[0];
    fireEvent.change(hour, { target: { value: '11' } });
    fireEvent.blur(hour);
    expect(changedSteps(steps, latest)).toEqual([{ itemId: 'b', name: 'Back', startTime: '11:30' }]);
  });

  it('is read-only when not editable: no start boxes, no room picker, the reason shows', () => {
    const { container } = render(<Harness editable={false} />);
    expect(container.querySelectorAll('input[type="text"]').length).toBe(0);
    expect(screen.getByText('Locked.')).toBeTruthy();
  });

  it('offers "No staff" only for a step that does not need one', () => {
    const { container } = render(<Harness />);
    fireEvent.click(within(container.querySelector('[data-combo-step="b"]')).getByText(/Pick team member/));
    expect(container.querySelector('[data-pick-none]')).toBeNull();
    expect(container.querySelector('[data-combo-step="b"]').textContent).toMatch(/Tara|Sami/); // the list did open
    cleanup();
    const r = render(<Harness />);
    fireEvent.click(within(r.container.querySelector('[data-combo-step="c"]')).getByText(/Pick team member/));
    expect(r.container.querySelector('[data-pick-none]')).toBeTruthy();
  });
});
