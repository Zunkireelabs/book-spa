// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const load = async () => (await import('./DeferredBookingActionModal')).default;
beforeEach(() => { cleanup(); vi.resetModules(); vi.doUnmock('./BookingActionModal'); });

describe('DeferredBookingActionModal', () => {
  it('closed it draws nothing; opened early it says it is loading, then shows the booking', async () => {
    let release;
    vi.doMock('./BookingActionModal', () => new Promise((r) => { release = () => r({ default: (p) => (p.isOpen ? <div>the booking</div> : null) }); }));
    const Deferred = await load();
    const view = render(<Deferred variant="panel" isOpen={false} onClose={() => {}} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    view.rerender(<Deferred variant="panel" isOpen onClose={() => {}} />);
    expect(screen.getByRole('status').textContent).toContain('Loading');
    await vi.waitFor(() => expect(release).toBeTruthy());
    release();
    expect(await screen.findByText('the booking')).toBeTruthy();
  });

  it('a failed download says so and can be closed', async () => {
    vi.doMock('./BookingActionModal', () => ({ default: undefined })); // what vite's swallowed preload error resolves to
    const Deferred = await load();
    const onClose = vi.fn();
    render(<Deferred isOpen onClose={onClose} />);
    expect(await screen.findByText(/didn't load/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});
