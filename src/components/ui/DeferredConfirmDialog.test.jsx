// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const props = { title: 'Leave without saving?', message: 'm', confirmLabel: 'Leave', requireReason: false, onConfirm: () => {} };
const load = async () => (await import('./DeferredConfirmDialog'));

beforeEach(() => { cleanup(); vi.resetModules(); vi.doUnmock('./ConfirmDialog'); });

describe('DeferredConfirmDialog', () => {
  it('while the file loads it holds the screen and Esc cancels, then shows the dialog', async () => {
    let release;
    vi.doMock('./ConfirmDialog', () => new Promise((r) => { release = () => r({ default: (p) => <div>{p.title}</div> }); }));
    const { default: Dialog } = await load();
    const onClose = vi.fn();
    render(<Dialog {...props} onClose={onClose} />);
    expect(screen.getByRole('dialog').textContent).toContain('Loading');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
    await vi.waitFor(() => expect(release).toBeTruthy());
    release();
    expect(await screen.findByText(props.title)).toBeTruthy();
  });

  it('a failed download says so and can be closed', async () => {
    vi.doMock('./ConfirmDialog', () => ({ default: undefined })); // what vite's swallowed preload error resolves to
    const { default: Dialog } = await load();
    const onClose = vi.fn();
    render(<Dialog {...props} onClose={onClose} />);
    expect(await screen.findByText(/didn't load/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('once preloaded it opens on the first render, with no loading frame', async () => {
    vi.doMock('./ConfirmDialog', () => ({ default: (p) => <div>{p.title}</div> }));
    const { default: Dialog, preloadConfirmDialog } = await load();
    await preloadConfirmDialog();
    render(<Dialog {...props} onClose={() => {}} />);
    expect(screen.getByText(props.title)).toBeTruthy();
    expect(screen.queryByText('Loading...')).toBeNull();
  });
});

describe('DeferredConfirmDialog focus after a slow load', () => {
  it('the reason box keeps its autofocus on the swap, and focus returns to the opener on close', async () => {
    let release;
    const real = await vi.importActual('./ModalShell');
    const Shell = real.default;
    vi.doMock('./ConfirmDialog', () => new Promise((r) => { release = () => r({ default: (p) => <Shell onClose={p.onClose}><textarea aria-label="Reason" autoFocus /></Shell> }); }));
    const { default: Dialog } = await load();
    const opener = document.body.appendChild(document.createElement('input'));
    opener.focus();
    const view = render(<Dialog {...props} onClose={() => {}} />);
    await vi.waitFor(() => expect(release).toBeTruthy());
    release();
    const box = await screen.findByRole('textbox', { name: 'Reason' });
    await vi.waitFor(() => expect(screen.queryByText('Loading...')).toBeNull());
    expect(document.activeElement).toBe(box);
    view.rerender(<></>);
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

describe('DeferredConfirmDialog with the real reason dialog (the "Book anyway" shape)', () => {
  it('focuses the reason box after a slow load', async () => {
    let release;
    const real = await vi.importActual('./ConfirmDialog');
    vi.doMock('./ConfirmDialog', () => new Promise((r) => { release = () => r(real); }));
    const { default: Dialog } = await load();
    render(<Dialog {...props} requireReason onClose={() => {}} />);
    await vi.waitFor(() => expect(release).toBeTruthy());
    release();
    const box = await screen.findByRole('textbox');
    await vi.waitFor(() => expect(screen.queryByText('Loading...')).toBeNull());
    expect(document.activeElement).toBe(box);
  });
});
