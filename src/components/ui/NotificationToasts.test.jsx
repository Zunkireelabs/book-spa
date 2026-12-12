// @vitest-environment jsdom
// ZNLY-674: a burst popup has no `item`; the card must render it, and a bad popup must never take the app down.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Card, ToastBoundary } from './NotificationToasts';

const words = { one: 'booking', many: 'bookings' };
const show = (p) => render(<MemoryRouter><Card p={{ inboxPath: '/x/inbox', ...p }} words={words} onOpen={() => {}} onClose={() => {}} /></MemoryRouter>);
afterEach(cleanup);

describe('NotificationToasts Card', () => {
  it('burst popup (no item) shows the count and Open Inbox, no throw', () => {
    show({ key: 'burst', burst: 5, type: 'new_online_booking', category: 'bookings', sticky: false });
    expect(screen.getByText('5 new online bookings')).toBeTruthy();
    expect(screen.getByText('Open Inbox').getAttribute('href')).toBe('/x/inbox');
  });
  it('normal popup still shows its title and CTA', () => {
    show({ key: 'a', item: { id: 'a', title: 'New online booking', body: 'Asha, 3pm', bookingId: 'b1' }, type: 'new_online_booking', category: 'bookings', sticky: false });
    expect(screen.getByText('New online booking')).toBeTruthy();
    expect(screen.getByText('Open booking')).toBeTruthy();
  });
  it('attendance-gap popup renders', () => {
    show({ key: 'g', item: { id: 'g', title: 'Gaps', body: '2 missing' }, type: 'attendance_gaps', category: 'attendance', sticky: false });
    expect(screen.getByText('Open')).toBeTruthy();
  });
});

describe('ToastBoundary', () => {
  it('renders nothing and reports when a child throws', () => {
    const report = vi.fn(); window.__COMPONENT_ERROR__ = report;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Bomb = () => { throw new Error('boom'); };
    const { container } = render(<ToastBoundary><Bomb /></ToastBoundary>);
    expect(container.innerHTML).toBe('');
    expect(report).toHaveBeenCalled();
  });
});
