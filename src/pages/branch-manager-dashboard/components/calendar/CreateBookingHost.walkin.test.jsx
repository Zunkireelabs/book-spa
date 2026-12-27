// @vitest-environment jsdom
// ZNLY-566: a walk-in at the desk starts Confirmed; any other new booking leaves the status to the studio setting.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

const submit = vi.hoisted(() => vi.fn(async () => ({ toast: { msg: 'ok' }, bookingId: 'b1' })));
vi.mock('./QuickCreatePanel', () => ({ default: ({ onSubmit }) => <button onClick={() => onSubmit({})}>go</button> }));
vi.mock('./quickCreateSubmit', () => ({ submitQuickCreate: submit }));
vi.mock('../../../../contexts/AvailabilityOverrideContext', () => ({ useAvailabilityGuard: () => ({ guard: (f) => f() }) }));
vi.mock('../../../../lib/pickerData', () => ({ usePickerList: () => ({ data: [], ready: true }) }));
vi.mock('../../../../services/api', () => ({ fetchAttendance: vi.fn(async () => ({ data: [] })), getCalendarBookings: vi.fn(async () => ({ data: null })) }));

import CreateBookingHost from './CreateBookingHost';

afterEach(cleanup);
describe('CreateBookingHost walk-in', () => {
  it.each([[true, { confirmAfterCreate: true }], [false, {}]])('walkIn %s', (walkIn, formData) => {
    submit.mockClear();
    render(<CreateBookingHost slot={{ day: '2026-11-20', walkIn }} branchId="br" />);
    fireEvent.click(screen.getByText('go'));
    expect(submit.mock.calls[0][0].formData).toEqual(formData);
  });
});
