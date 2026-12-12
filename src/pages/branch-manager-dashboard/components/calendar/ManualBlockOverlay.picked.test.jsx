// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import ManualBlockOverlay from './ManualBlockOverlay';
import { MoveModeContext } from './moveMode';

afterEach(cleanup);
const range = { blockId: 'b1', day: '2026-12-13', colId: 'c1', fromTime: '10:00', toTime: '11:00', description: 'Lunch' };
const renderBlock = (pickedKey) => render(
  <MoveModeContext.Provider value={{ pickedKey, heldKey: null, ghost: null, hasDraft: false, notify: null }}>
    <DndContext><ManualBlockOverlay range={range} blockTop={0} blockHeight={60} onDeleteClick={() => {}} onResizeStart={() => {}} /></DndContext>
  </MoveModeContext.Provider>,
);

describe('a time block while a card move is pending (ZNLY-666, QE warning 2)', () => {
  it('can be held and dragged when nothing is picked', () => {
    const { container } = renderBlock(null);
    expect(container.querySelector('[data-block-overlay]').getAttribute('aria-disabled')).toBe('false');
  });
  it('cannot start a drag while a card is picked / in draft: it would save at once, under the pending move', () => {
    const { container } = renderBlock('bk__t1');
    expect(container.querySelector('[data-block-overlay]').getAttribute('aria-disabled')).toBe('true');
  });
  it('a finger hold on the delete button or the resize handle does not reach the block\'s drag listener (CodeRabbit #603)', () => {
    const seen = [];
    const { container } = render(
      <MoveModeContext.Provider value={{ pickedKey: null, heldKey: null, ghost: null, hasDraft: false, notify: null }}>
        <DndContext><div onTouchStart={(e) => seen.push(e.target.getAttribute('aria-label') || 'handle')}><ManualBlockOverlay range={range} blockTop={0} blockHeight={60} onDeleteClick={() => {}} onResizeStart={() => {}} /></div></DndContext>
      </MoveModeContext.Provider>,
    );
    fireEvent.touchStart(container.querySelector('button[aria-label="Remove block"]'));
    fireEvent.touchStart(container.querySelector('.cursor-row-resize'));
    expect(seen).toEqual([]);
    fireEvent.touchStart(container.querySelector('[data-block-overlay]'));
    expect(seen.length).toBe(1); // the body still takes the hold
  });
});
