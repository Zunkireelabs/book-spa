// @vitest-environment jsdom
// ZNLY-779: customer self-cancel switch and cut-off hours.
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

let settings = {};
const save = vi.fn();
vi.mock('../../../../services/api', () => ({ updateOrgProfileSetting: (...a) => save(...a) }));
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => ({ orgSettings: settings, refreshOrg: vi.fn() }) }));
vi.mock('../../../../hooks/useIndustry', () => ({ useIndustry: () => ({ staffLabel: 'Staff', staffLabelPlural: 'Staff', branchWord: 'branch' }) }));

import BookingSettingsPanel from './BookingSettingsPanel';

const sw = () => screen.getByRole('switch', { name: 'Customers can cancel online' });
const field = () => within(screen.getByTestId('customer-cancel-cutoff-row')).getByLabelText('Up to');
const saveBtn = () => screen.getByTestId('customer-cancel-cutoff-row').querySelector('button');

beforeEach(() => { settings = {}; save.mockReset().mockResolvedValue({ error: null }); });
afterEach(cleanup);

describe('customer cancel settings', () => {
  it('defaults: off, 2 hours, field and Save disabled', () => {
    render(<BookingSettingsPanel />);
    expect(sw().getAttribute('aria-checked')).toBe('false');
    expect(field().value).toBe('2');
    expect(field().disabled).toBe(true);
    expect(saveBtn().disabled).toBe(true);
  });

  it('the switch saves a boolean', async () => {
    render(<BookingSettingsPanel />);
    fireEvent.click(sw());
    await waitFor(() => expect(save).toHaveBeenCalledWith('customer_cancel_enabled', true));
  });

  it.each([0, 24, 168])('saves %i hours as an integer', async (n) => {
    settings = { customer_cancel_enabled: true };
    render(<BookingSettingsPanel />);
    fireEvent.change(field(), { target: { value: String(n) } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(save).toHaveBeenCalledWith('customer_cancel_cutoff_hours', n));
  });

  it.each(['', '-1', '1.5', '169'])('refuses "%s" with a message and saves nothing', (v) => {
    settings = { customer_cancel_enabled: true };
    render(<BookingSettingsPanel />);
    fireEvent.change(field(), { target: { value: v } });
    expect(screen.getByText('Enter a whole number from 0 to 168.')).toBeTruthy();
    fireEvent.click(saveBtn());
    expect(save).not.toHaveBeenCalled();
  });

  it('a failed save shows the friendly error, not the raw one', async () => {
    settings = { customer_cancel_enabled: true };
    save.mockResolvedValue({ error: { code: '42883', message: 'function public.x(text) does not exist' } });
    render(<BookingSettingsPanel />);
    fireEvent.change(field(), { target: { value: '5' } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(screen.getByText(/Failed to update setting|went wrong|try again/i)).toBeTruthy());
    expect(screen.queryByText(/does not exist/)).toBeNull();
  });
});
