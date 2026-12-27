// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const m = vi.hoisted(() => ({ fetchClassesReport: vi.fn(), downloadCsv: vi.fn(), industryType: 'fitness', branch: null }));
vi.mock('services/api', () => ({ fetchClassesReport: m.fetchClassesReport }));
vi.mock('utils/csvExport', () => ({ downloadCsv: m.downloadCsv }));
vi.mock('contexts/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'manager' } }) }));
vi.mock('contexts/BranchContext', () => ({ useBranch: () => m.branch }));
vi.mock('hooks/useIndustry', () => ({ useIndustry: () => ({ staffLabel: 'Instructor', staffLabelPlural: 'Instructors', industryType: m.industryType }) }));
vi.mock('./useBusinessHealth', () => ({ useBusinessHealth: () => ({ range: { days: 30 } }) }));
vi.mock('./BusinessHealthReport', () => ({ default: () => null }));
vi.mock('./MoneyOwedReport', () => ({ default: () => null }));
vi.mock('./TherapistPerformanceReport', () => ({ default: () => null }));

import ReportsLayout from './ReportsLayout';
import { buildTiles, exportRows } from './classesReportView';

const row = (name, o) => ({ therapist_id: name, name, classes: 0, spots: 0, booked: 0, came: 0, no_show: 0, late: 0, cancelled: 0, ...o });
const MAYA = row('Maya', { classes: 3, spots: 30, booked: 20, came: 18, no_show: 2, late: 1 });
const RAVI = row('Ravi', { classes: 1, spots: 8, booked: 5, came: 5, cancelled: 2 });
const open = () => render(
  <MemoryRouter initialEntries={['/x?view=classes-report&period=custom&from=2026-12-11&to=2026-12-20']}><ReportsLayout view="classes-report" renderReport={() => null} /></MemoryRouter>,
);

beforeEach(() => {
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  m.industryType = 'fitness';
  m.branch = { branchId: 'b1', branches: [{ id: 'b1' }, { id: 'b2' }], isOverall: false, loading: false };
  m.downloadCsv.mockReset();
  m.fetchClassesReport.mockReset().mockResolvedValue({ data: { rows: [MAYA, RAVI] }, error: null });
});
afterEach(cleanup);

describe('Classes report', () => {
  it('shows a row per instructor and the total, for the period and the one before it', async () => {
    open();
    const cells = async (name) => within((await screen.findByRole('cell', { name })).closest('tr')).getAllByRole('cell').map((c) => c.textContent);
    expect(await cells('Maya')).toEqual(['Maya', '3', '30', '20', '18', '2', '1', '0']);
    expect(await cells('Total')).toEqual(['Total', '4', '38', '25', '23', '2', '1', '2']);
    expect(m.fetchClassesReport.mock.calls.map(([a]) => a)).toEqual([
      { branchIds: ['b1'], from: '2026-12-11', to: '2026-12-20' }, { branchIds: ['b1'], from: '2026-12-01', to: '2026-12-10' }]);
    fireEvent.click(screen.getByText('Export CSV'));
    expect(m.downloadCsv).toHaveBeenCalledWith('classes-2026-12-11-to-2026-12-20.csv', exportRows([MAYA, RAVI], 'Instructor'));
  });
  it('asks for every branch under All branches', async () => {
    m.branch = { ...m.branch, branchId: null, isOverall: true };
    open();
    await screen.findByRole('cell', { name: 'Maya' });
    expect(m.fetchClassesReport.mock.calls[0][0].branchIds).toEqual(['b1', 'b2']);
  });
  it('says when there is nothing, and when it failed', async () => {
    m.fetchClassesReport.mockResolvedValue({ data: { rows: [] }, error: null });
    open();
    await screen.findByText('No classes in this period');
    cleanup();
    m.fetchClassesReport.mockResolvedValue({ data: {}, error: new Error('x') });
    open();
    await screen.findByText(/Couldn't load Classes/);
    expect(screen.queryByText('Export CSV')).toBeNull();
  });
  it('a spa cannot open it by its address and never asks for the numbers', () => {
    m.industryType = 'spa';
    open();
    expect(screen.getByText(/isn't available/)).toBeTruthy();
    expect(screen.queryByText('Classes')).toBeNull();
    expect(m.fetchClassesReport).not.toHaveBeenCalled();
  });
});

describe('tiles', () => {
  const tile = (key, prev) => buildTiles([MAYA, RAVI], prev).find((t) => t.key === key);
  it('compares with the period before; more no-shows is bad', () => {
    const prev = [row('Maya', { classes: 2, no_show: 1 })];
    expect(tile('classes', prev)).toMatchObject({ value: '4', prevText: 'vs 2', delta: { text: '▲ 100%', tone: 'good' } });
    expect(tile('no_show', prev).delta.tone).toBe('bad');
  });
  it('compares nothing when there was nothing before', () => {
    expect(tile('classes', [])).toMatchObject({ prevText: '', delta: null });
  });
});
