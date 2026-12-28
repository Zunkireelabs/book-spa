// @vitest-environment jsdom
// Saves on leaving the field: per keystroke, typing "30" saved :03 and locked the field.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import CalendarSettingsPanel from './CalendarSettingsPanel';
import { updateOrgProfileSetting } from '../../../../services/api';

vi.mock('../../../../services/api', () => ({ updateOrgProfileSetting: vi.fn(async () => ({})) }));
vi.mock('../../../../contexts/OrgContext', () => ({ useOrg: () => ({ refreshOrg: async () => {}, orgSettings: { calendar_start_time: '09:00' } }) }));

afterEach(cleanup);

describe('calendar start time', () => {
  it('sends nothing while typing or half typed, and the finished time on leaving', async () => {
    render(<CalendarSettingsPanel />);
    const minute = screen.getAllByRole('spinbutton', { name: /minute/i })[0];
    fireEvent.keyDown(minute, { key: 'Backspace' });
    await act(async () => { fireEvent.blur(minute); });
    screen.getByText('Pick a time');
    fireEvent.keyDown(minute, { key: 'ArrowUp' });
    fireEvent.keyDown(minute, { key: 'ArrowUp' });
    expect(updateOrgProfileSetting).not.toHaveBeenCalled();
    await act(async () => { fireEvent.blur(minute); });
    expect(updateOrgProfileSetting).toHaveBeenCalledTimes(1);
    expect(updateOrgProfileSetting.mock.calls[0]).toEqual(['calendar_start_time', expect.stringMatching(/^09:0\d$/)]);
  });

  it('Enter in the field saves, without leaving it', async () => {
    updateOrgProfileSetting.mockClear();
    render(<CalendarSettingsPanel />);
    const minute = screen.getAllByRole('spinbutton', { name: /minute/i })[0];
    await act(async () => { minute.focus(); });
    fireEvent.keyDown(minute, { key: 'ArrowUp' });
    await act(async () => { fireEvent.keyDown(minute, { key: 'Enter' }); });
    expect(updateOrgProfileSetting).toHaveBeenCalledTimes(1);
  });
});
