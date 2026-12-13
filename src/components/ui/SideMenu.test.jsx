// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import SideMenu from './SideMenu';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const rect = (r) => ({ ...r, x: r.left, y: r.top, toJSON() {} });

// The ⋮ sits at right 700; the menu is 256 x 200.
const openAt = (btnTop) => {
  window.innerWidth = 800; window.innerHeight = 600;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
    return this.getAttribute('role') === 'menu'
      ? rect({ left: 0, top: 0, right: 256, bottom: 200, width: 256, height: 200 })
      : rect({ left: 668, top: btnTop, right: 700, bottom: btnTop + 32, width: 32, height: 32 });
  });
  render(<SideMenu label="Actions">{() => <button type="button">Do</button>}</SideMenu>);
  fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
  return screen.getByRole('menu').style;
};

describe('SideMenu: a standard dropdown under the ⋮', () => {
  it('opens below, right edges aligned', () => {
    const st = openAt(100);
    expect(st.top).toBe('136px'); expect(st.left).toBe('444px'); expect(st.visibility).toBe('');
  });
  it('flips above when there is no room below', () => {
    expect(openAt(500).top).toBe('296px');
  });
});
