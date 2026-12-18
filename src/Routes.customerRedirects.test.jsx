// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('contexts/AuthContext', () => ({ useAuth: () => ({}) }));
vi.mock('contexts/TenantContext', () => ({ TenantProvider: ({ children }) => children }));
vi.mock('contexts/DirtyGuardContext', () => ({ DirtyGuardProvider: ({ children }) => children }));
vi.mock('contexts/NotificationsContext', () => ({ NotificationsProvider: ({ children }) => children }));
vi.mock('contexts/PlatformAuthContext', () => ({ PlatformAuthProvider: ({ children }) => children }));
vi.mock('components/ProtectedPlatformRoute', () => ({ default: () => null }));
vi.mock('components/ProtectedRoute', () => ({ default: () => null, LoadingScreen: () => null }));
vi.mock('components/ScrollToTop', () => ({ default: () => null }));
vi.mock('components/ui/VersionBanner', () => ({ default: () => null }));
vi.mock('components/ErrorBoundary', () => ({ default: ({ children }) => children }));
vi.mock('components/ScreenReadyProbe', () => ({ default: () => null }));
vi.mock('components/DashboardRum', () => ({ default: () => null }));
vi.mock('lib/featureFlags', () => ({ PLATFORM_ADMIN_ENABLED: false }));
vi.mock('pages/login', () => ({ default: () => 'staff login' }));
vi.mock('pages/org-finder', () => ({ default: () => 'org finder' }));

const { AppRoutes } = await import('./Routes');

const replace = vi.fn();
const open = (path) => {
  vi.stubGlobal('location', { replace });
  render(<MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>);
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); replace.mockReset(); });

describe('retired customer links leave for the marketplace (ZNLY-768)', () => {
  it.each([
    ['/some-spa/book', 'https://zennly.io/go/some-spa'],
    ['/some-spa', 'https://zennly.io/go/some-spa'],
    ['/some-spa/manage', 'https://zennly.io/go/some-spa'],
    ['/some-spa/customer-login', 'https://zennly.io/account'],
    ['/some-spa/signup', 'https://zennly.io/account'],
    ['/some-spa/account', 'https://zennly.io/account'],
    ['/customer-booking-flow', 'https://zennly.io'],
    ['/booking-management-portal', 'https://zennly.io'],
    ['/a%20b/book', 'https://zennly.io/go/a%20b'],
  ])('%s -> %s', async (path, target) => {
    open(path);
    await waitFor(() => expect(replace).toHaveBeenCalledWith(target));
  });

  it.each([['/login', 'org finder'], ['/some-spa/login', 'staff login']])('%s stays in the app', async (path, page) => {
    open(path);
    await screen.findByText(page);
    expect(replace).not.toHaveBeenCalled();
  });
});
