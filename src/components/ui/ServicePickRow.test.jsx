// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

vi.mock('../../hooks/useServicePickerData', () => ({ default: () => ({ counts: [], categoryOrder: {}, tiers: {} }) }));
import ServicePickRow from './ServicePickRow';

beforeEach(() => { window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }); });
afterEach(cleanup);
const svcs = [{ id: 'a', name: 'Lash Tint', duration_minutes: 30, price_npr: 1500 }];

describe('ServicePickRow empty look (ZNLY-322)', () => {
  it('required: solid border, primary text', () => {
    render(<ServicePickRow required services={svcs} value="" onChange={() => {}} />);
    const btn = screen.getByRole('button');
    expect(btn.className).not.toContain('border-dashed');
    expect(screen.getByText(/Pick a service/).className).toContain('text-text-primary');
  });
  it('optional: dashed border, secondary text', () => {
    render(<ServicePickRow services={svcs} value="" onChange={() => {}} />);
    expect(screen.getByRole('button').className).toContain('border-dashed');
    expect(screen.getByText(/Pick a service/).className).toContain('text-text-secondary');
  });
  it('invalid + empty: red ring-3 and the reason line; picked: none', () => {
    const { rerender } = render(<ServicePickRow required invalid services={svcs} value="" onChange={() => {}} />);
    expect(screen.getByRole('alert').textContent).toBe('Pick a service');
    expect(screen.getByRole('button').className).toContain('border-error');
    rerender(<ServicePickRow required invalid services={svcs} value="a" onChange={() => {}} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('ServicePickRow opens on the full list; All categories opens the grid (many services, 2+ categories)', () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, name: `Svc ${i}`, category: i < 5 ? 'Hair' : 'Nails', duration_minutes: 30, price_npr: 100 }));
  it('list first; the grid opens from All categories and a tile shows only its services', () => {
    const onChange = vi.fn();
    render(<ServicePickRow services={many} value="s6" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button'));
    expect(screen.queryByRole('group', { name: 'Categories' })).toBeNull();
    expect(screen.getByLabelText('Svc 0')).toBeTruthy(); // every service, straight away
    fireEvent.click(screen.getByRole('button', { name: /All categories/ }));
    expect(screen.getByRole('group', { name: 'Categories' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Nails/ }).getAttribute('aria-pressed')).toBe('true'); // the picked service's category
    fireEvent.click(screen.getByRole('button', { name: /Hair/ }));
    expect(screen.getByLabelText('Svc 0')).toBeTruthy();
    expect(screen.queryByLabelText('Svc 6')).toBeNull();
    fireEvent.click(screen.getByLabelText('Svc 2'));
    expect(onChange).toHaveBeenCalledWith('s2');
  });
  it('few services: the plain list, no grid', () => {
    render(<ServicePickRow services={svcs} value="" onChange={() => {}} />);
    fireEvent.click(screen.getByRole('button'));
    expect(screen.queryByRole('group', { name: 'Categories' })).toBeNull();
    expect(screen.getByLabelText('Lash Tint')).toBeTruthy();
  });
});
