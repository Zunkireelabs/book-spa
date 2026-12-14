import { describe, it, expect } from 'vitest';
import { hoverStaffNames } from './BookingHoverCard';

describe('hoverStaffNames (ZNLY-723)', () => {
  it('keeps two different staff who share a name', () => {
    const b = { therapistName: 'Ana, Ana', therapists: [{ id: 'a1', name: 'Ana' }, { id: 'a2', name: 'Ana' }] };
    expect(hoverStaffNames(b)).toEqual(['Ana', 'Ana']);
  });
  it('shows one person on two steps once', () => {
    const b = { therapistName: 'Ana, Ana', therapists: [{ id: 'a1', name: 'Ana' }, { id: 'a1', name: 'Ana' }] };
    expect(hoverStaffNames(b)).toEqual(['Ana']);
  });
  it('single therapist falls back to the name', () => {
    expect(hoverStaffNames({ therapistName: 'Ana', therapists: null })).toEqual(['Ana']);
  });
});
