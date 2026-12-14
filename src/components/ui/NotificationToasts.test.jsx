// @vitest-environment jsdom
// ZNLY-674: a burst popup has no `item`; the card must render it, and a bad popup must never take the app down.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
const ctx = vi.hoisted(() => ({ value: null }));
vi.mock('../../contexts/NotificationsContext', () => ({ useNotifications: () => ctx.value }));
vi.mock('../../hooks/useIndustry', () => ({ useIndustry: () => 'spa' }));
import NotificationToasts, { Card, ToastBoundary } from './NotificationToasts';

const words = { one: 'booking', many: 'bookings' };
const Where = () => <span data-testid="where">{useLocation().pathname}</span>;
const show = (p) => render(<MemoryRouter><Card p={{ inboxPath: '/x/inbox', ...p }} words={words} onOpen={() => {}} onClose={() => {}} /><Where /></MemoryRouter>);
// BoardUI Notification runs its countdown bar with Element.animate, which jsdom lacks.
Element.prototype.animate = Element.prototype.animate || (() => ({ cancel() {}, pause() {}, play() {} }));
afterEach(cleanup);

describe('NotificationToasts Card', () => {
  it('burst popup (no item) shows the count and Open Inbox, no throw', () => {
    show({ key: 'burst', burst: 5, type: 'new_online_booking', category: 'bookings', sticky: false });
    expect(screen.getByText('5 new online bookings')).toBeTruthy();
    fireEvent.click(screen.getByText('Open Inbox')); // BoardUI card: a button that navigates (was a link)
    expect(screen.getByTestId('where').textContent).toBe('/x/inbox');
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

describe('NotificationToasts stack', () => {
  it('a card that throws is closed on its own and the sibling card still renders', () => {
    const closePopup = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    window.__COMPONENT_ERROR__ = vi.fn();
    ctx.value = {
      popups: [
        { key: 'bad', type: 'discount_approved', category: 'approvals', sticky: false }, // no item and not a burst: Card throws
        { key: 'ok', item: { id: 'ok', title: 'Good one', body: 'x' }, type: 'attendance_gaps', category: 'team', sticky: false },
      ],
      soundPill: false, visibleCount: 3, openItem() {}, closePopup, inboxPath: '/x/inbox', branches: [], askDesktop: false,
    };
    render(<MemoryRouter><NotificationToasts /></MemoryRouter>);
    expect(screen.getByText('Good one')).toBeTruthy();
    expect(closePopup).toHaveBeenCalledWith('bad');
    expect(closePopup).not.toHaveBeenCalledWith('ok');
  });
});
