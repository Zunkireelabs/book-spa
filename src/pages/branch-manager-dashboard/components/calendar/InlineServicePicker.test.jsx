// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

vi.mock('../../../../hooks/useServicePickerData', () => ({ default: () => ({ categoryOrder: {}, tiers: {} }) }));
import InlineServicePicker from './InlineServicePicker';

beforeAll(() => { window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })); });
afterEach(cleanup);
const svc = (id, name, category) => ({ id, name, category, duration_minutes: 30, price_npr: 500 });

describe('InlineServicePicker categories', () => {
  it('one category: no chip row (nothing to filter)', () => {
    render(<InlineServicePicker services={[svc('1', 'Brow Threading', 'Brows'), svc('2', 'Brow Tint', 'Brows')]} onPick={() => {}} />);
    expect(screen.queryByRole('button', { name: 'All' })).toBeNull();
  });
  it('2+ categories: All + one chip per category; a chip lands on that category only', () => {
    render(<InlineServicePicker services={[svc('1', 'Brow Threading', 'Brows'), svc('2', 'Lash Extensions', 'Lashes')]} onPick={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Lashes' }));
    expect(screen.getByText('Lash Extensions')).toBeTruthy();
    expect(screen.queryByText('Brow Threading')).toBeNull();
  });
  it('7+ categories: opens on every service; All categories opens the grid and picking one lands on that category', () => {
    const cats = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    render(<InlineServicePicker services={cats.map((c, i) => svc(String(i), `Svc ${c}`, c))} onPick={() => {}} />);
    expect(screen.queryByRole('dialog', { name: 'All categories' })).toBeNull(); // the list first, no grid
    expect(screen.getByText('Svc A')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /All categories · 7/ }));
    expect(screen.getByRole('dialog', { name: 'All categories' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^G\s*1$/ }));
    expect(screen.getByText('Svc G')).toBeTruthy();
    expect(screen.queryByText('Svc A')).toBeNull();
    expect(screen.queryByRole('button', { name: 'All' })).toBeNull(); // no green All chip next to the black button
    fireEvent.click(screen.getByRole('button', { name: /All categories · 7/ }));
    fireEvent.click(screen.getByRole('button', { name: /^All services\s*7$/ })); // the way back to every service
    expect(screen.getByText('Svc A')).toBeTruthy();
  });
  it('7+ categories: typing in search leaves the grid for the matching services', () => {
    const cats = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    render(<InlineServicePicker services={cats.map((c, i) => svc(String(i), `Svc ${c}`, c))} onPick={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /All categories · 7/ }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search services' }), { target: { value: 'Svc G' } });
    expect(screen.queryByRole('dialog', { name: 'All categories' })).toBeNull();
    expect(screen.getByText('Svc G')).toBeTruthy();
  });
});
