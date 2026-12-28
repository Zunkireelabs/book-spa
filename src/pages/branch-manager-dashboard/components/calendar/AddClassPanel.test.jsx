// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor, screen } from '@testing-library/react';

const api = vi.hoisted(() => ({ fetchClassTypes: vi.fn(), createClass: vi.fn(), saveClassType: vi.fn(), fetchActiveCategories: vi.fn(), fetchRooms: vi.fn(), fetchTherapists: vi.fn() }));
vi.mock('../../../../services/api', () => api);
vi.mock('../../../../hooks/useIndustry', () => ({ useIndustry: () => ({ staffLabel: 'Instructor', locationLabel: 'Studio' }) }));

import AddClassPanel from './AddClassPanel';

beforeAll(() => {
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  window.HTMLElement.prototype.scrollIntoView = () => {};
});
beforeEach(() => {
  api.fetchClassTypes.mockResolvedValue({ data: [{ id: 's1', name: 'Mat Pilates', duration_minutes: 60, price_npr: 900, is_active: true }], error: null });
  api.createClass.mockReset().mockResolvedValue({ data: { success: true }, error: null });
  api.fetchActiveCategories.mockResolvedValue({ data: [{ name: 'Pilates' }], error: null });
  api.fetchRooms.mockResolvedValue({ data: [{ id: 'r1', name: 'Studio A', capacity: 15 }, { id: 'r2', name: 'Studio B', capacity: 8 }], error: null });
  api.fetchTherapists.mockResolvedValue({ data: [{ id: 't1', name: 'Asha' }], error: null });
});
afterEach(cleanup);

// 7 Jan 2030 is a Monday
const initial = { typeId: 's1', date: '2030-01-07', time: '09:30', therapistId: 't1', roomId: 'r1' };
const open = (over = {}) => render(<AddClassPanel branchId="b1" initial={{ ...initial, ...over }} onClose={() => {}} onSaved={vi.fn()} />);
const add = () => screen.getByRole('button', { name: 'Add to calendar' });

describe('Add class', () => {
  it('saves the defaults without opening "More options", with the class it was opened for', async () => {
    open();
    await waitFor(() => expect(screen.getByText(/No end · 15 spots/)).toBeTruthy());
    await waitFor(() => expect(add().disabled).toBe(false));
    fireEvent.click(add());
    await waitFor(() => expect(api.createClass).toHaveBeenCalled());
    expect(api.createClass.mock.calls[0][0]).toMatchObject({ serviceId: 's1', weekdays: [1], startsOn: '2030-01-07', date: null, start: '09:30', spots: 15, endsOn: null, skipClashes: false });
  });
  it('spots follow the studio again after the studio changes', async () => {
    open();
    await waitFor(() => expect(screen.getByText(/15 spots/)).toBeTruthy());
    fireEvent.click(screen.getByText('More options'));
    fireEvent.click(screen.getByRole('button', { name: 'Decrease' }));
    expect(screen.getByText(/14 spots/)).toBeTruthy();
    fireEvent.click(screen.getByText('Studio A · holds 15'));
    fireEvent.click(await screen.findByText('Studio B · holds 8'));
    expect(screen.getByText(/· 8 spots/)).toBeTruthy();
  });
  it('asks for Spots in the main form when the studio has no capacity, and will not save without it', async () => {
    api.fetchRooms.mockResolvedValue({ data: [{ id: 'r1', name: 'Studio A', capacity: null }], error: null });
    open();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Spots' })).toBeTruthy());
    expect(add().disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: 'Spots' }), { target: { value: '10' } });
    expect(add().disabled).toBe(false);
  });
  it('lists clashing dates and offers to add the rest', async () => {
    api.createClass.mockResolvedValue({ data: { success: false, clashes: [{ date: '2030-01-14', reason: 'Asha is busy' }], total: 8 }, error: null });
    open();
    await waitFor(() => expect(add().disabled).toBe(false));
    fireEvent.click(add());
    await waitFor(() => expect(screen.getByText('Asha is busy')).toBeTruthy());
    fireEvent.click(screen.getByText('Add without these dates'));
    await waitFor(() => expect(api.createClass.mock.calls[1][0].skipClashes).toBe(true));
  });
  it('a full course: a number of classes, its last date, one price, make-ups off', async () => {
    api.createClass.mockResolvedValue({ data: { success: true, created: 13 }, error: null });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Full course' }));
    expect(screen.getByText(/^Ends .*25 Mar/)).toBeTruthy(); // 12 Mondays
    expect(screen.getByText(/No make-ups/)).toBeTruthy();
    expect(add().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Course price/), { target: { value: '9000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Increase' }));
    await waitFor(() => expect(add().disabled).toBe(false));
    fireEvent.click(screen.getByText('More options'));
    expect(screen.queryByText('No end')).toBeNull();
    fireEvent.click(add());
    await waitFor(() => expect(api.createClass).toHaveBeenCalled());
    expect(api.createClass.mock.calls[0][0]).toMatchObject({ weekdays: [1], endsOn: '2030-04-01', coursePrice: 9000, allowMakeups: false });
  });
  it('a weekly class sends no course price', async () => {
    open();
    await waitFor(() => expect(add().disabled).toBe(false));
    fireEvent.click(add());
    await waitFor(() => expect(api.createClass).toHaveBeenCalled());
    expect(api.createClass.mock.calls[0][0]).toMatchObject({ coursePrice: null, allowMakeups: false });
  });
});
