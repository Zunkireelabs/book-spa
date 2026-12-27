// @vitest-environment jsdom
// Adding a service in the booking panel tells the calendar what to draw as the ghost card, and clears it when the form closes.
import React from 'react';
import { it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

const svc = { id: 's1', name: 'Brow Threading', duration_minutes: 20, price: 500 };
let confirmStep = true;
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ useConfirmationStep: confirmStep }) }));
vi.mock('../../contexts/AvailabilityOverrideContext', () => ({ useAvailabilityGuard: () => ({ guard: vi.fn() }) }));
vi.mock('../../lib/pickerData', () => ({ usePickerList: () => ({ data: [svc], ready: true }) }));
vi.mock('../../hooks/useServicePickerData', () => ({ default: () => ({ tiers: {} }) }));
vi.mock('../../pages/branch-manager-dashboard/components/calendar/quickCreateSubmit', () => ({ submitQuickCreate: vi.fn() }));
vi.mock('../../pages/branch-manager-dashboard/components/calendar/InlineServicePicker', () => ({ default: ({ onPick }) => <button onClick={() => onPick('s1')}>pick service</button> }));
vi.mock('./StaffPicker', () => ({ default: ({ onChange }) => <button onClick={() => onChange(['t1'])}>pick Sami</button> }));
vi.mock('./StaffPickRow', () => ({ default: ({ renderPicker }) => renderPicker(() => {}) }));
import InlineAddService from './InlineAddService';
import { submitQuickCreate } from '../../pages/branch-manager-dashboard/components/calendar/quickCreateSubmit';

afterEach(cleanup);

it('starts with the last service staff, reports the ghost card, moves it to the picked staff, and clears it', () => {
  const onDraftChange = vi.fn();
  const { unmount } = render(<InlineAddService booking={{ bookingId: 'b1', date: '2026-12-26', customerName: 'Walk-in' }} rows={[{ id: 'r1', end: '11:40', staffIds: ['t1'] }, { id: 'r2', end: '13:20', staffIds: ['t2'] }]} therapists={[{ id: 't1', name: 'Sami Rai' }, { id: 't2', name: 'Asha' }]} onDraftChange={onDraftChange} />);
  expect(onDraftChange).toHaveBeenLastCalledWith(null);
  fireEvent.click(screen.getByText('pick service'));
  expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ date: '2026-12-26', startTime: '13:20', durationMinutes: 20, therapistId: 't2', serviceName: 'Brow Threading' }));
  fireEvent.click(screen.getByText('pick Sami'));
  expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ therapistId: 't1' }));
  fireEvent.click(screen.getByText('Change service'));
  expect(onDraftChange).toHaveBeenLastCalledWith(null);
  fireEvent.click(screen.getByText('pick service'));
  unmount();
  expect(onDraftChange).toHaveBeenLastCalledWith(null);
});

it('Add only makes a "Not saved" card; its tick saves it once, and a refused save stays on the card', async () => {
  const onAdded = vi.fn();
  render(<InlineAddService booking={{ bookingId: 'b1', date: '2026-12-26', customerName: 'Walk-in' }} rows={[{ id: 'r1', end: '13:20', staffIds: ['t1'] }]} therapists={[{ id: 't1', name: 'Sami Rai' }]} onAdded={onAdded} />);
  fireEvent.click(screen.getByText('pick service'));
  fireEvent.click(screen.getByText('Add service'));
  expect(screen.getByText('Not saved')).toBeTruthy();
  expect(submitQuickCreate).not.toHaveBeenCalled();
  submitQuickCreate.mockResolvedValueOnce({ error: 'Sami is busy then.' });
  fireEvent.click(screen.getByLabelText('Save service'));
  expect((await screen.findByRole('alert')).textContent).toBeTruthy();
  expect(onAdded).not.toHaveBeenCalled();
  submitQuickCreate.mockResolvedValueOnce({ toast: { msg: 'ok' }, bookingId: 'b2' });
  fireEvent.click(screen.getByLabelText('Save service'));
  await vi.waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
  expect(submitQuickCreate).toHaveBeenLastCalledWith(expect.objectContaining({ formData: expect.objectContaining({ serviceId: 's1', bookingTime: '13:20', therapistIds: ['t1'] }) }));
});

it('confirms the added service only when the confirmation step is off', async () => {
  for (const [step, confirm] of [[true, false], [false, true]]) {
    confirmStep = step;
    submitQuickCreate.mockClear();
    submitQuickCreate.mockResolvedValue({ toast: { msg: 'ok' } });
    render(<InlineAddService booking={{ bookingId: 'b1', date: '2026-12-26', customerName: 'Walk-in' }} rows={[{ id: 'r1', end: '13:20', staffIds: ['t1'] }]} therapists={[{ id: 't1', name: 'Sami Rai' }]} />);
    fireEvent.click(screen.getByText('pick service'));
    fireEvent.click(screen.getByText('Add service'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save service' })); });
    expect(submitQuickCreate.mock.calls[0][0].formData.confirmAfterCreate).toBe(confirm);
    cleanup();
  }
});
