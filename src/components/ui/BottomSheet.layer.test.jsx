// @vitest-environment jsdom
// The phone booking panel lives in DetentSheet: Checkout and confirm dialogs (z-modal-overlay) must open above it.
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { DetentSheet } from './BottomSheet';

describe('DetentSheet stacking', () => {
  it('stays below the modal overlay', () => {
    render(<DetentSheet isOpen detent="half" onDetentChange={() => {}} onClose={() => {}} header="h">body</DetentSheet>);
    const el = document.querySelector('[data-detent-sheet]');
    expect(el.className).toContain('z-modal ');
    expect(el.className).not.toContain('z-popover');
    cleanup();
  });
});
