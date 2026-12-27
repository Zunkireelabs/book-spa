// @vitest-environment jsdom
// Fitness: "Classes & sessions" lists class types beside private sessions. A spa's page and name stay "Services".
import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { forIndustry, getSettingByView } from '../Settings/settingsRegistry';

const m = vi.hoisted(() => ({ fitness: true, list: vi.fn(), onCalendar: vi.fn() }));
vi.mock('../../../../services/api', () => ({
  fetchServicesForManagement: m.list, fetchClassesOnCalendar: m.onCalendar,
  fetchServiceStaffIndex: async () => ({ data: null }), fetchActiveCategories: async () => ({ data: [] }),
  toggleServiceActive: vi.fn(), deleteService: vi.fn(), fetchTierPricesByService: vi.fn(), fetchServiceComboPrices: async () => ({ data: {} }),
}));
vi.mock('../../../../hooks/useIndustry', () => ({ useIndustry: () => ({ isSpa: !m.fitness, isFitness: m.fitness }) }));
vi.mock('../../../../contexts/BranchContext', () => ({ useActiveBranchId: () => 'b1', OVERALL_BRANCH_ID: 'overall' }));
vi.mock('../../../../contexts/AuthContext', () => ({ useViewOnly: () => false }));

import ServiceManagementPanel from './ServiceManagementPanel';

beforeAll(() => { window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })); });
beforeEach(() => {
  m.list.mockReset().mockResolvedValue({ data: [
    { id: 's1', name: 'Mat Pilates', is_class: true, is_active: true, duration_minutes: 60, price_npr: 900 },
    { id: 's2', name: 'Reformer', is_class: true, is_active: true, duration_minutes: 60, price_npr: 900 },
    { id: 's3', name: 'Private Pilates', is_active: true, duration_minutes: 60, price_npr: 3000 },
  ], error: null });
  m.onCalendar.mockReset().mockResolvedValue({ data: { s2: { weekdays: [1, 3], oneOff: false } }, error: null });
});
afterEach(cleanup);
const show = () => render(<MemoryRouter><ServiceManagementPanel /></MemoryRouter>);

describe('Classes & sessions', () => {
  it('fitness: class types with their type, weekdays and "Add to calendar" only where missing', async () => {
    m.fitness = true;
    show();
    await waitFor(() => expect(screen.getByText('Mon, Wed')).toBeTruthy());
    expect(m.list).toHaveBeenCalledWith({ includeClasses: true });
    expect(screen.getByText('Classes & sessions')).toBeTruthy();
    expect(screen.getByText('Add class or session')).toBeTruthy();
    expect(screen.getAllByText('Add to calendar')).toHaveLength(1);
    expect(screen.getAllByText('Private session').length).toBeGreaterThan(0);
  });
  it('spa: unchanged, and class types are not asked for', async () => {
    m.fitness = false;
    show();
    await waitFor(() => expect(screen.getByText('Service Management')).toBeTruthy());
    expect(m.list).toHaveBeenCalledWith();
    expect(screen.getByText('Add Service')).toBeTruthy();
    expect(screen.queryByText('On the calendar')).toBe(null);
    expect(m.onCalendar).not.toHaveBeenCalled();
  });
  it('the settings name changes for fitness only, and "services" still finds it', () => {
    const item = getSettingByView('services');
    expect(forIndustry(item, { industryType: 'fitness' }).title).toBe('Classes & sessions');
    expect(forIndustry(item, { industryType: 'fitness' }).keywords).toContain('services');
    expect(forIndustry(item, { industryType: 'spa' })).toBe(item);
  });
});
