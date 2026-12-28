// @vitest-environment jsdom
// A half-typed time sends no onChange, so the form must be told it is incomplete.
import React, { useState } from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import TimeBoxInput from './TimeBoxInput';
import { PanelShell } from './PanelFormKit';
import { TimeGateContext, useTimeGate } from '../../hooks/useTimeGate';

afterEach(cleanup);

const Form = () => {
  const [time, setTime] = useState('18:00');
  const [gap, report] = useTimeGate();
  return (
    <TimeGateContext.Provider value={report}>
      <TimeBoxInput value={time} onChange={setTime} />
      <output>{gap ? 'gap' : 'ok'} {time}</output>
    </TimeGateContext.Provider>
  );
};

const minute = () => screen.getByRole('spinbutton', { name: /minute/i });
const out = () => screen.getByRole('status').textContent;

describe('TimeBoxInput gate', () => {
  it('an emptied segment opens the gap, stays empty over the re-render, and putting the same value back closes it', () => {
    render(<Form />);
    expect(out()).toBe('ok 18:00');
    fireEvent.keyDown(minute(), { key: 'Backspace' });
    expect(out()).toBe('gap 18:00'); // the form still holds a time: only the gap says it is not what is on screen
    expect(minute().textContent).toBe('––');
    fireEvent.keyDown(minute(), { key: 'ArrowUp' });
    expect(out()).toBe('ok 18:00');
  });
});

const Nested = ({ optional, timeless, start = '18:00' }) => {
  const [time, setTime] = useState(start);
  const [gap, report] = useTimeGate();
  return (
    <TimeGateContext.Provider value={report}>
      <PanelShell variant="modal" title="t" primary={{ label: 'Keep', onClick: () => {}, timeless }}>
        <TimeBoxInput value={time} onChange={setTime} optional={optional} />
      </PanelShell>
      <output>{gap ? 'gap' : 'ok'} {time}</output>
    </TimeGateContext.Provider>
  );
};
const keep = () => screen.getByRole('button', { name: 'Keep' });
const erase = () => screen.getAllByRole('spinbutton').forEach((seg) => { for (let i = 0; i < 3; i += 1) fireEvent.keyDown(seg, { key: 'Backspace' }); });

describe('PanelShell and outer gates', () => {
  it('turns the primary button off with "Pick a time", and the outer gate hears it too', () => {
    render(<Nested />);
    expect(keep().disabled).toBe(false);
    fireEvent.keyDown(minute(), { key: 'Backspace' });
    expect(keep().disabled).toBe(true);
    screen.getByText('Pick a time');
    expect(out()).toBe('gap 18:00');
  });
  it('an optional time may be wholly empty, but not half typed', () => {
    render(<Nested optional />);
    fireEvent.keyDown(minute(), { key: 'Backspace' });
    expect(out()).toBe('gap 18:00');
    erase();
    expect(out()).toBe('ok ');
    expect(keep().disabled).toBe(false);
  });
  it('a timeless action stays on', () => {
    render(<Nested timeless />);
    fireEvent.keyDown(minute(), { key: 'Backspace' });
    expect(keep().disabled).toBe(false);
  });
  it('a required time that is empty from the start keeps the button off', () => {
    render(<Nested start="" />);
    expect(keep().disabled).toBe(true);
  });
});
