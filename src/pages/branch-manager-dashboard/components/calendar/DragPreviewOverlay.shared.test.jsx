// @vitest-environment jsdom
// ZNLY-666 scope cut: a booking with 2+ staff moves people only, so the drag preview keeps the booking's own time wherever it is hovered.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('@dnd-kit/core', () => ({ DragOverlay: ({ children }) => <div>{children}</div> }));
vi.mock('./categoryColors', () => ({ useCategoryColors: () => ({ colorsFor: () => ({ fill: '#fff', bar: '#000' }) }) }));
vi.mock('../../../../hooks/useUse24h', () => ({ useUse24h: () => [false] }));
import DragPreviewOverlay from './DragPreviewOverlay';

const card = { id: 'b1', customerName: 'Walk-in', status: 'Confirmed', startTime: '11:00', endTime: '12:00', _bookingStartTime: '10:00', _bookingEndTime: '12:00', isShared: true, _colTherapistId: 'tA', serviceDuration: 60 };
describe('drag preview of a shared booking', () => {
  it('shows the dragged person\'s own 11:00-12:00 slice (what the new person takes) over a 14:00 slot', () => {
    const { container } = render(<DragPreviewOverlay activeDragBooking={card} overSlotData={{ hour: 14, minute: 0, colId: 'tB', day: '2026-12-12' }} />);
    expect(container.textContent).toContain('11:00am–12:00pm');
    expect(container.textContent).not.toContain('2:00pm–');
  });
  it('the MAIN card shows the booking time (what the new main takes)', () => {
    const { container } = render(<DragPreviewOverlay activeDragBooking={{ ...card, _isMainCard: true }} overSlotData={{ hour: 14, minute: 0, colId: 'tB', day: '2026-12-12' }} />);
    expect(container.textContent).toContain('10:00am–12:00pm');
  });
  it('an ordinary booking still follows the hovered slot', () => {
    const { container } = render(<DragPreviewOverlay activeDragBooking={{ ...card, isShared: false }} overSlotData={{ hour: 14, minute: 0, colId: 'tB', day: '2026-12-12' }} />);
    expect(container.textContent).toMatch(/^2:00.*3:00pm/);
  });
});
