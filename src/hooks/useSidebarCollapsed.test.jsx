// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { useSidebarCollapsed, resetSidebarCollapsedCache, SIDEBAR_KEY } from './useSidebarCollapsed';

const Probe = ({ id }) => {
  const [c, set] = useSidebarCollapsed();
  return <button data-testid={id} onClick={() => set(!c)}>{c ? 'collapsed' : 'expanded'}</button>;
};

beforeEach(() => { cleanup(); localStorage.clear(); resetSidebarCollapsedCache(); vi.restoreAllMocks(); });

describe('useSidebarCollapsed', () => {
  it('starts collapsed when nothing is stored (old keys are ignored = one-time reset)', () => {
    localStorage.setItem('sidebar.rail', '0');
    render(<Probe id="a" />);
    expect(screen.getByTestId('a').textContent).toBe('collapsed');
  });

  it('remembers the last choice and shares it with other mounts', () => {
    render(<><Probe id="a" /><Probe id="b" /></>);
    fireEvent.click(screen.getByTestId('a'));
    expect(screen.getByTestId('b').textContent).toBe('expanded');
    expect(localStorage.getItem(SIDEBAR_KEY)).toBe('0');
    cleanup(); resetSidebarCollapsedCache();
    render(<Probe id="c" />);
    expect(screen.getByTestId('c').textContent).toBe('expanded');
  });

  it('still works when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    render(<Probe id="a" />);
    expect(screen.getByTestId('a').textContent).toBe('collapsed');
    fireEvent.click(screen.getByTestId('a'));
    expect(screen.getByTestId('a').textContent).toBe('expanded');
  });
});
