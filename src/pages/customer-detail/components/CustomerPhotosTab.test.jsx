// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';

let role = 'manager';
let count = 0;
const photo = (i) => ({ id: `p${i}`, photo_url: `full-${i}`, thumb_url: `thumb-${i}`, created_at: '2026-12-22T20:00:00Z' });
const fetchCustomerPhotos = vi.fn(async () => ({ data: Array.from({ length: count }, (_, i) => photo(i)) }));
const deleteCustomerPhoto = vi.fn(async () => ({ error: null }));
const uploadCustomerPhoto = vi.fn();
vi.mock('../../../contexts/AuthContext', () => ({
  useViewOnly: () => role === 'admin_viewer',
  useAuth: () => ({ profile: { role } }),
}));
vi.mock('../../../services/api', () => ({
  fetchCustomerPhotos: (...a) => fetchCustomerPhotos(...a),
  deleteCustomerPhoto: (...a) => deleteCustomerPhoto(...a),
  uploadCustomerPhoto: (...a) => uploadCustomerPhoto(...a),
}));

const { default: CustomerPhotosTab } = await import('./CustomerPhotosTab');

// jsdom has no layout: give the grid a width so the row holds 8 places, like the 1440 screen.
let width = 980;
beforeEach(() => {
  role = 'manager';
  width = 980;
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width });
  window.innerWidth = 1440;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); delete HTMLElement.prototype.clientWidth; });

const show = async (n) => {
  count = n;
  render(<CustomerPhotosTab customerId="c" branchId="b" />);
  await screen.findByRole('button', { name: n > 0 ? 'Open photo 1' : 'Add photo' });
};
const tiles = () => screen.queryAllByRole('button', { name: /^(Open photo|Show all)/ });
const images = () => [...document.querySelectorAll('img')].map((i) => i.getAttribute('src'));

describe('customer photo tiles', () => {
  it.each([[6, 6, null], [8, 8, null], [9, 8, '+1'], [50, 8, '+42']])('%i photos: %i tiles, more = %s', async (n, shown, more) => {
    await show(n);
    expect(tiles()).toHaveLength(shown);
    expect(screen.queryByText(/^\+\d+$/)?.textContent ?? null).toBe(more);
    expect(images()).toHaveLength(shown); // small copies only, nothing for the hidden ones
    expect(images().every((src) => src.startsWith('thumb-'))).toBe(true);
  });

  it('phones show at most 6', async () => {
    window.innerWidth = 390;
    await show(50);
    expect(tiles()).toHaveLength(6);
    expect(screen.getByText('+44')).toBeTruthy();
  });

  it('the count follows a delete, and the dimmed tile has no bin', async () => {
    await show(9);
    expect(screen.getAllByRole('button', { name: /^Delete photo/ })).toHaveLength(7);
    fireEvent.click(screen.getByRole('button', { name: 'Delete photo 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText(/^\+\d+$/)).toBeNull());
    expect(tiles()).toHaveLength(8);
  });

  it.each(['staff', 'admin_viewer'])('%s gets no delete, on the tile or in the large view', async (r) => {
    role = r;
    await show(3);
    fireEvent.click(screen.getByRole('button', { name: 'Open photo 2' }));
    expect(screen.queryByRole('button', { name: /^Delete photo/ })).toBeNull();
  });
});

describe('delete and swipe', () => {
  it('a photo whose upload finishes during a delete stays, and the large view shows the next one', async () => {
    let finishUpload, finishDelete;
    uploadCustomerPhoto.mockImplementationOnce(() => new Promise((r) => { finishUpload = r; }));
    deleteCustomerPhoto.mockImplementationOnce(() => new Promise((r) => { finishDelete = r; }));
    await show(3);
    fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File(['x'], 'x.jpg', { type: 'image/jpeg' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Open photo 2' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete photo' }).at(-1));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await act(async () => finishUpload({ data: photo('new'), error: null }));
    await act(async () => finishDelete({ error: null }));
    expect(tiles()).toHaveLength(3); // new, p0, p2
    expect(images()).toContain('thumb-new');
    expect(screen.getByText(/^3 \/ 3/)).toBeTruthy();
    expect(screen.getByAltText('Photo 3 of 3').getAttribute('src')).toBe('full-2');
  });

  it('one finger swipes; two fingers do not; zoom is allowed only while the view is open', async () => {
    const meta = document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'viewport', content: 'width=device-width, maximum-scale=1, viewport-fit=cover' }));
    await show(3);
    fireEvent.click(screen.getByRole('button', { name: 'Open photo 1' }));
    expect(meta.content).toBe('width=device-width, viewport-fit=cover');
    const stage = screen.getByAltText('Photo 1 of 3').parentElement;
    const at = (x) => ({ clientX: x });
    fireEvent.touchStart(stage, { touches: [at(200)] });
    fireEvent.touchStart(stage, { touches: [at(200), at(260)] });
    fireEvent.touchEnd(stage, { changedTouches: [at(40)] });
    expect(screen.getByText(/^1 \/ 3/)).toBeTruthy();
    fireEvent.touchStart(stage, { touches: [at(200)] });
    fireEvent.touchEnd(stage, { changedTouches: [at(40)] });
    expect(screen.getByText(/^2 \/ 3/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close photos' }));
    expect(meta.content).toContain('maximum-scale=1');
    meta.remove();
  });
});

describe('who can add', () => {
  it.each([false, true])('staff see no Add photo and no file input (compact: %s)', async (compact) => {
    role = 'staff';
    for (const n of [0, 3]) {
      count = n;
      render(<CustomerPhotosTab customerId="c" branchId="b" compact={compact} />);
      if (n) await screen.findByRole('button', { name: 'Open photo 1' });
      else await screen.findByText('No photos yet');
      expect(screen.queryByText('Add photo')).toBeNull();
      expect(document.querySelector('input[type="file"]')).toBeNull();
      cleanup();
    }
  });

  it.each([false, true])('a manager can add, with and without photos (compact: %s)', async (compact) => {
    for (const n of [0, 3]) {
      count = n;
      render(<CustomerPhotosTab customerId="c" branchId="b" compact={compact} />);
      expect(await screen.findByRole('button', { name: 'Add photo' })).toBeTruthy();
      expect(document.querySelector('input[type="file"]')).toBeTruthy();
      cleanup();
    }
  });
});

describe('large view', () => {
  it('opens at the dimmed tile, moves with the arrow keys, closes with Esc, and loads full files one step at a time', async () => {
    await show(50);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 50 photos' }));
    expect(screen.getByText('8 / 50 · 23 Dec 2026')).toBeTruthy(); // added date is the Nepal day
    expect(images().filter((src) => src.startsWith('full-'))).toEqual(['full-7']);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText(/^9 \/ 50/)).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a failed load offers Try again, which fetches fresh links', async () => {
    await show(3);
    fireEvent.click(screen.getByRole('button', { name: 'Open photo 1' }));
    fireEvent.error(screen.getByAltText('Photo 1 of 3'));
    expect(screen.getByText("Couldn't load this photo")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByAltText('Photo 1 of 3');
    expect(fetchCustomerPhotos).toHaveBeenCalledTimes(2);
  });

  it('Esc on the delete dialog leaves the large view open; one photo has no arrows', async () => {
    await show(1);
    fireEvent.click(screen.getByRole('button', { name: 'Open photo 1' }));
    expect(screen.queryByRole('button', { name: 'Next photo' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete photo' }).at(-1));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('Customer photos');
  });
});
