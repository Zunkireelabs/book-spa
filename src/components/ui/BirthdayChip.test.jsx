// @vitest-environment jsdom
import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import BirthdayChip from './BirthdayChip';

const Host = () => { const [v, setV] = useState(''); return <><BirthdayChip inline value={v} onChange={setV} /><output data-testid="v">{v}</output></>; };

describe('BirthdayChip inline (BoardUI calendar)', () => {
  it('picks a day in the typed year and saves the ISO date', () => {
    render(<Host />);
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '1994' } });
    fireEvent.click(screen.getAllByRole('button', { name: /^(.*)15(.*)$/ }).find((b) => /1994/.test(b.getAttribute('aria-label') || '')) || screen.getAllByRole('button', { name: /15/ })[0]);
    fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
    expect(screen.getByTestId('v').textContent).toMatch(/^1994-\d\d-15$/);
  });
});
