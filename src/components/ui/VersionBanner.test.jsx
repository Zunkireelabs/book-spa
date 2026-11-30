// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CURRENT_VERSION } from 'lib/version';
import VersionBanner, { isStaffPath } from './VersionBanner';
import { DirtyGuardProvider, useDirtyGuard } from 'contexts/DirtyGuardContext';

const Dirty = () => { useDirtyGuard(true, 1); return null; };
const mount = (path = '/nuad/dashboard', { dirty = false } = {}) => render(
  <MemoryRouter initialEntries={[path]}><DirtyGuardProvider><VersionBanner />{dirty && <Dirty />}</DirtyGuardProvider></MemoryRouter>
);
const serve = (v) => { globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => v })); };

beforeEach(() => { cleanup(); sessionStorage.clear(); document.documentElement.style.removeProperty('--app-banner-h'); });

describe('VersionBanner', () => {
  it('shows Refresh and a Later (x) when a newer build exists', async () => {
    serve({ id: 'new-build' });
    mount();
    expect(await screen.findByRole('button', { name: /refresh now/i })).toBeTruthy();
    expect(screen.getByLabelText('Remind me in 30 minutes')).toBeTruthy();
  });
  it('shows nothing when the server has the same build', async () => {
    serve({ id: CURRENT_VERSION.id });
    mount();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('unsaved changes: Save first, aria-disabled, no reload', async () => {
    serve({ id: 'new-build' });
    mount('/nuad/dashboard', { dirty: true });
    const btn = await screen.findByRole('button', { name: /save first/i });
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByRole('button', { name: /refresh now/i })).toBeNull();
  });
  it('important: chip, no x, never snoozable', async () => {
    serve({ id: 'new-build', important: true });
    mount();
    await screen.findByText('Important');
    expect(screen.queryByLabelText('Remind me in 30 minutes')).toBeNull();
  });
  it('x hides it for 30 minutes', async () => {
    serve({ id: 'new-build' });
    mount();
    fireEvent.click(await screen.findByLabelText('Remind me in 30 minutes'));
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });
  it('stays hidden on the customer pages', async () => {
    serve({ id: 'new-build' });
    mount('/nuad/book');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('isStaffPath', () => {
    expect(isStaffPath('/nuad/dashboard')).toBe(true);
    expect(isStaffPath('/nuad/bill/abc')).toBe(false);
    expect(isStaffPath('/nuad/book')).toBe(false);
    expect(isStaffPath('/nuad/login')).toBe(false);
    expect(isStaffPath('/login')).toBe(false);
  });
});
