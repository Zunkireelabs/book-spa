// @vitest-environment jsdom
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

const org = {
  id: 'a', name: 'Test Spa', owner: 'o@example.com', status: 'Active', branches: 1, staff: 3, plan: 'Team', yearly: false, price: 5999, next: null, commissionVat: false,
  rules: [{ id: 'r', name: 'Services', of: 'Services', value: 5, kind: '%', from: '2026-01', to: null }], months: {}, collected: [],
  ledger: [{ kind: 'charge', date: '2026-01-01', what: 'Team plan', amount: 6779, due: '2026-01-15', month: null }],
};
vi.mock('services/platformApi', () => ({
  billingData: () => Promise.resolve({ settings: { vat: false, dueDays: 15 }, prices: { Solo: 999, Team: 5999, Business: 14999 }, orgs: [org] }),
  billingRpc: () => Promise.resolve({}),
}));
vi.mock('contexts/PlatformAuthContext', () => ({ usePlatformAuth: () => ({ user: { email: 'admin@example.com' }, signOut: () => {} }) }));
vi.mock('lib/supabase', () => ({ supabasePlatform: {} }));
vi.mock('services/noticesApi', () => ({ listAllNotices: () => Promise.resolve([]), listOrgs: () => Promise.resolve([]) }));

const { default: PlatformApp } = await import('./PlatformApp');
afterEach(cleanup);
window.matchMedia ||= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.ResizeObserver ||= class { observe() {} unobserve() {} disconnect() {} };

test.each([
  'overview', 'businesses', 'commission', 'charges', 'payments', 'plans', 'subscriptions', 'invoices', 'automation', 'reports', 'notices', 'assistant',
  'business&id=a&tab=Overview', 'business&id=a&tab=Plan and rates', 'business&id=a&tab=Charges and payments', 'business&id=a&tab=Sales and commission', 'business&id=a&tab=Settings',
  'overview&settings=general', 'overview&settings=businesses',
])('renders %s', async (q) => {
  render(<MemoryRouter initialEntries={[`/platform/billing?screen=${q}`]}><PlatformApp /></MemoryRouter>);
  expect((await screen.findAllByRole('button', {}, { timeout: 5000 })).length).toBeGreaterThan(0);
  expect(screen.queryByText(/Could not load/)).toBeNull();
});
