// @vitest-environment jsdom
import React, { useState } from 'react';
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import SplitTenderEditor from './SplitTenderEditor';
import { resolveTenders } from '../../utils/splitTenders';

beforeEach(() => { window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }); });
afterEach(cleanup);

let latest;
const Harness = ({ total }) => {
  const [rows, setRows] = useState([{ amount: '', paymentMode: 'Cash' }]);
  latest = rows;
  return <SplitTenderEditor rows={rows} onChange={setRows} total={total} paymentMethods={[]} idPrefix="t" />;
};

describe('SplitTenderEditor', () => {
  it('starts as ONE row with no amount box: the single-method path needs no extra typing', () => {
    render(<Harness total={15000} />);
    expect(screen.queryByLabelText('Amount 1')).toBeNull();
    expect(resolveTenders(latest, 15000)).toEqual([{ amount: 15000, paymentMode: 'Cash' }]);
    expect(screen.queryByText(/left to collect/)).toBeNull();
  });
  it('+ Add method splits: first row takes the total, second is blank, and the shortfall is shown', () => {
    render(<Harness total={15000} />);
    fireEvent.click(screen.getByText('+ Add method'));
    expect(screen.getByLabelText('Amount 1').value).toBe('15000');
    expect(screen.getByLabelText('Amount 2').value).toBe('');
    fireEvent.change(screen.getByLabelText('Amount 1'), { target: { value: '5000' } });
    expect(screen.getByText(/NPR 10,000 left to collect/)).toBeTruthy();
    fireEvent.click(screen.getByText('Fill'));
    expect(screen.getByLabelText('Amount 2').value).toBe('10000');
    expect(screen.getByText('Fully collected')).toBeTruthy();
  });
  it('reports an overage, and removing back to one row makes the amount follow the total again', () => {
    render(<Harness total={15000} />);
    fireEvent.click(screen.getByText('+ Add method'));
    fireEvent.change(screen.getByLabelText('Amount 2'), { target: { value: '500' } });
    expect(screen.getByText(/NPR 500 over/)).toBeTruthy();
    fireEvent.click(screen.getAllByLabelText('Remove method')[1]);
    expect(screen.queryByLabelText('Amount 1')).toBeNull();
    expect(resolveTenders(latest, 15000)).toEqual([{ amount: 15000, paymentMode: 'Cash' }]);
  });
});
