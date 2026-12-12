// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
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
});
