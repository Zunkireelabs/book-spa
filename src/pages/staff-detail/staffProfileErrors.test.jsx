// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

// A failed profile load must show friendly words and a Retry, never the database's own text (owner rule: no SQL/RPC text on screen).
const RAW = 'canceling statement due to statement timeout';
const loadStaffProfile = vi.fn();

vi.mock('react-router-dom', () => ({ useNavigate: () => () => {}, useLocation: () => ({ pathname: '/x/staff/s1', search: '', hash: '' }), useParams: () => ({ orgSlug: 'x', staffId: 's1' }) }));
vi.mock('../../contexts/DirtyGuardContext', () => ({ useDirtyGuard: () => {}, useGuardedNavigate: () => () => {} }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'admin' } }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ branchId: 'b1', branches: [{ id: 'b1', name: 'Main' }], isOverall: false }) }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ enableStaffRatings: false }) }));
vi.mock('../../hooks/useIndustry', () => ({ useIndustry: () => ({ staffLabel: 'Team member', staffLabelPlural: 'Team members', locationLabel: 'Branch' }) }));
vi.mock('../../hooks/useAvailabilityConflictGuard', () => ({ useAvailabilityConflictGuard: () => ({ confirmConflicts: async () => true, conflictModal: null }) }));
vi.mock('../../hooks/useUse24h', () => ({ useUse24h: () => [false, () => {}] }));
vi.mock('../../components/ui/AppShell', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('./sections/TodayBookingPanel', () => ({ default: () => null }));
vi.mock('../../components/ui/ConfirmDialog', () => ({ default: () => null }));
vi.mock('../../components/ui/TransferManagementModal', () => ({ default: () => null }));
vi.mock('../branch-manager-dashboard/components/calendar/TransferFromCalendarModal', () => ({ default: () => null }));
vi.mock('../../services/api', async (orig) => ({
  ...(await orig()),
  fetchTherapistsForManagement: vi.fn(async () => ({ data: [] })), getStaffProfileTabRaw: vi.fn(async () => ({ data: null, error: null })),
  upsertTherapistWorkingHours: vi.fn(), createTherapist: vi.fn(), updateTherapist: vi.fn(), uploadStaffPhoto: vi.fn(), setStaffCompensation: vi.fn(),
}));
vi.mock('../../services/therapistProfileApi', async (orig) => ({ ...(await orig()), loadStaffProfile: (...a) => loadStaffProfile(...a) }));

import StaffDetailPage from './index';

beforeEach(() => {
  window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  loadStaffProfile.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Staff profile load error', () => {
  it('shows friendly text + Retry, never the raw database message; Retry loads again', async () => {
    loadStaffProfile.mockResolvedValue({ data: null, error: { message: RAW } });
    render(<StaffDetailPage />);
    expect(await screen.findByText(/The server took too long to answer/)).toBeTruthy();
    expect(document.body.textContent).not.toContain(RAW);
    const calls = loadStaffProfile.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(loadStaffProfile.mock.calls.length).toBeGreaterThan(calls));
  });

  it('an unknown technical error gets the page fallback, not its own words', async () => {
    loadStaffProfile.mockResolvedValue({ data: null, error: { message: 'get_staff_profile: relation "staff_x" does not exist' } });
    render(<StaffDetailPage />);
    expect(await screen.findByText("Couldn't load this team member. Please try again.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/relation|get_staff_profile/);
  });
});
