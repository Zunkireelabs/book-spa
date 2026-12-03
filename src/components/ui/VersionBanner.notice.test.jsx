// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import VersionBanner from './VersionBanner';
import { CURRENT_VERSION } from 'lib/version';
import { DirtyGuardProvider } from 'contexts/DirtyGuardContext';

const CURRENT_ID = CURRENT_VERSION.id;
const h = vi.hoisted(() => ({ notice: null, dismiss: vi.fn() }));
vi.mock('hooks/usePlatformNotice', () => ({ default: () => ({ notice: h.notice, dismiss: h.dismiss }) }));

const NOTICE = { id: 'n1', message: 'Maintenance tonight 11 pm–11:30 pm', tone: 'warning', emoji: null, link_url: 'https://zennly.io/x', link_label: 'Read more' };
const mount = (path = '/nuad/dashboard') => render(<MemoryRouter initialEntries={[path]}><DirtyGuardProvider><VersionBanner /></DirtyGuardProvider></MemoryRouter>);
const serve = (v) => { globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => v })); };

beforeEach(() => { cleanup(); sessionStorage.clear(); h.notice = NOTICE; h.dismiss.mockClear(); document.documentElement.style.removeProperty('--app-banner-h'); });

describe('VersionBanner carries platform notices', () => {
  it('shows the notice (whole message, tone, link) when no update is waiting', async () => {
    serve({ id: CURRENT_ID });
    mount();
    const strip = await screen.findByRole('status');
    expect(strip.getAttribute('data-tone')).toBe('warning');
    expect(strip.textContent).toContain('Maintenance tonight 11 pm–11:30 pm'); // never truncated
    const link = screen.getByRole('link', { name: /read more/i });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(document.documentElement.hasAttribute('data-app-banner')).toBe(true);
  });
  it('an update that is SHOWING wins: one strip at a time', async () => {
    serve({ id: 'new-build' });
    mount();
    expect(await screen.findByRole('button', { name: /refresh now/i })).toBeTruthy();
    expect(screen.queryByText(/Maintenance tonight/)).toBeNull();
  });
  it('once the update is snoozed (x), the notice takes the slot', async () => {
    serve({ id: 'new-build' });
    mount();
    fireEvent.click(await screen.findByLabelText('Remind me in 30 minutes'));
    await waitFor(() => expect(screen.getByText(/Maintenance tonight/)).toBeTruthy());
    expect(screen.queryByRole('button', { name: /refresh now/i })).toBeNull();
  });
  it('x dismisses by id; an in-app link stays in the app', async () => {
    serve({ id: CURRENT_ID });
    h.notice = { ...NOTICE, link_url: '/reports' };
    mount();
    expect((await screen.findByRole('link', { name: /read more/i })).getAttribute('target')).toBeNull();
    fireEvent.click(screen.getByLabelText('Dismiss this notice'));
    expect(h.dismiss).toHaveBeenCalledWith('n1');
  });
  it('no notice and no update: no strip', async () => {
    serve({ id: CURRENT_ID });
    h.notice = null;
    mount();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('never on the platform admin pages (the update strip there is unchanged)', async () => {
    serve({ id: CURRENT_ID });
    mount('/platform/notices');
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();
    cleanup();
    serve({ id: 'new-build' });
    mount('/platform/notices');
    expect(await screen.findByRole('button', { name: /refresh now/i })).toBeTruthy();
  });
  it('never on the customer pages', () => {
    serve({ id: CURRENT_ID });
    mount('/nuad/book');
    expect(screen.queryByRole('status')).toBeNull();
  });
});
