// @vitest-environment jsdom
// ZNLY-566: on a phone the form date picker opens as a sheet (the popover ran past the right edge at 390).
import React from 'react';
import { it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { DateField } from './PanelFormKit';

vi.mock('../../pages/branch-manager-dashboard/components/calendar/MiniMonthCalendar', () => ({
  default: ({ onDateSelect }) => <button type="button" onClick={() => onDateSelect('2026-12-30')}>30</button>,
}));

afterEach(() => { cleanup(); delete window.matchMedia; });

it('phone: opens the sheet, and picking a day returns it', () => {
  window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  const onChange = vi.fn();
  render(<DateField label="New date" value="2026-12-29" onChange={onChange} />);
  fireEvent.click(screen.getByText('Tue 29 Dec'));
  const sheet = screen.getByRole('dialog', { name: 'New date' });
  const day = [...sheet.querySelectorAll('button')].find((b) => b.textContent.trim() === '30');
  fireEvent.mouseDown(day);
  fireEvent.click(day);
  expect(onChange).toHaveBeenCalledWith('2026-12-30');
});
