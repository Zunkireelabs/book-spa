// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import DateNavigator from './DateNavigator';

afterEach(cleanup);
const media = (phone) => { window.matchMedia = (q) => ({ matches: phone && q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }); };
const range = { mode: 'day', from: '2026-12-27', to: '2026-12-27' };

describe('DateNavigator', () => {
  it('phone: the calendar opens outside the (clipping) row and a day can be picked', () => {
    media(true);
    const onChange = vi.fn();
    const { container } = render(<DateNavigator range={range} today="2026-12-27" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /27 Dec/ }));
    const day = screen.getByRole('button', { name: '2026-12-29' });
    expect(container.contains(day)).toBe(false);
    fireEvent.pointerDown(day);
    fireEvent.mouseDown(day);
    fireEvent.click(day);
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ from: '2026-12-29' }));
  });
});
