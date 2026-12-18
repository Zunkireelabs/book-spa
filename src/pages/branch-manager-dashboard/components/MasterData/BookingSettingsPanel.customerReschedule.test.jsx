// @vitest-environment jsdom
// ZNLY-800: customer self-reschedule switch and cut-off hours, independent of Cancel (ZNLY-779).
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

let settings = {};
const save = vi.fn();
vi.mock('../../../../services/api', () => ({ updateOrgProfileSetting: (...a) => save(...a) }));
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => ({ orgSettings: settings, refreshOrg: vi.fn() }) }));
vi.mock('../../../../hooks/useIndustry', () => ({ useIndustry: () => ({ staffLabel: 'Staff', staffLabelPlural: 'Staff', branchWord: 'branch' }) }));

import BookingSettingsPanel from './BookingSettingsPanel';

const sw = () => screen.getByRole('switch', { name: 'Customers can reschedule online' });
const cancelSw = () => screen.getByRole('switch', { name: 'Customers can cancel online' });
const field = () => screen.getByLabelText('Hours before the appointment customers can reschedule');
const cancelField = () => within(screen.getByTestId('customer-cancel-cutoff-row')).getByLabelText('Up to');
const saveBtn = () => screen.getByTestId('customer-reschedule-cutoff-row').querySelector('button');
const cancelSaveBtn = () => screen.getByTestId('customer-cancel-cutoff-row').querySelector('button');

beforeEach(() => { settings = {}; save.mockReset().mockResolvedValue({ error: null }); });
afterEach(cleanup);

describe('customer reschedule settings', () => {
  it('defaults: off, 2 hours, field and Save disabled', () => {
    render(<BookingSettingsPanel />);
    expect(sw().getAttribute('aria-checked')).toBe('false');
    expect(field().value).toBe('2');
    expect(field().disabled).toBe(true);
    expect(saveBtn().disabled).toBe(true);
  });

  it('the switch saves a boolean under its own key', async () => {
    render(<BookingSettingsPanel />);
    fireEvent.click(sw());
    await waitFor(() => expect(save).toHaveBeenCalledWith('customer_reschedule_enabled', true));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('reads the saved values back', () => {
    settings = { customer_reschedule_enabled: true, customer_reschedule_cutoff_hours: 12 };
    render(<BookingSettingsPanel />);
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(field().value).toBe('12');
    expect(saveBtn().disabled).toBe(true);   // unchanged value: nothing to save
  });

  it.each([0, 24, 168])('saves %i hours as an integer', async (n) => {
    settings = { customer_reschedule_enabled: true };
    render(<BookingSettingsPanel />);
    fireEvent.change(field(), { target: { value: String(n) } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(save).toHaveBeenCalledWith('customer_reschedule_cutoff_hours', n));
  });

  it.each(['', '-1', '2.5', '169', '200'])('refuses "%s" with a message and saves nothing', (v) => {
    settings = { customer_reschedule_enabled: true };
    render(<BookingSettingsPanel />);
    fireEvent.change(field(), { target: { value: v } });
    expect(within(screen.getByTestId('customer-reschedule-cutoff-row')).getByText('Enter a whole number from 0 to 168.')).toBeTruthy();
    expect(saveBtn().disabled).toBe(true);
    fireEvent.click(saveBtn());
    expect(save).not.toHaveBeenCalled();
  });

  it('a failed save shows the friendly error, not the raw one', async () => {
    settings = { customer_reschedule_enabled: true };
    save.mockResolvedValue({ error: { code: '42883', message: 'function public.x(text) does not exist' } });
    render(<BookingSettingsPanel />);
    fireEvent.change(field(), { target: { value: '5' } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(screen.getByText(/Failed to update setting|went wrong|try again/i)).toBeTruthy());
    expect(screen.queryByText(/does not exist/)).toBeNull();
  });

  it('independent of Cancel: switching or editing one never saves or changes the other', async () => {
    settings = { customer_cancel_enabled: true, customer_reschedule_enabled: true, customer_cancel_cutoff_hours: 6 };
    render(<BookingSettingsPanel />);
    // editing Reschedule hours leaves Cancel's field and Save alone
    fireEvent.change(field(), { target: { value: '9' } });
    expect(cancelField().value).toBe('6');
    expect(cancelSaveBtn().disabled).toBe(true);
    fireEvent.click(saveBtn());
    await waitFor(() => expect(save).toHaveBeenCalledWith('customer_reschedule_cutoff_hours', 9));
    expect(save.mock.calls.every(([k]) => k.startsWith('customer_reschedule_'))).toBe(true);
    // and the other way round
    save.mockClear();
    fireEvent.change(cancelField(), { target: { value: '30' } });
    expect(field().value).toBe('2');
    fireEvent.click(cancelSaveBtn());
    await waitFor(() => expect(save).toHaveBeenCalledWith('customer_cancel_cutoff_hours', 30));
    fireEvent.click(cancelSw());
    await waitFor(() => expect(save).toHaveBeenCalledWith('customer_cancel_enabled', false));
    expect(save.mock.calls.every(([k]) => k.startsWith('customer_cancel_'))).toBe(true);
    expect(sw().getAttribute('aria-checked')).toBe('true');
  });
});
