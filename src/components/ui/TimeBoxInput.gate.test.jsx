// @vitest-environment jsdom
// A half-typed time sends no onChange, so the form must be told it is incomplete.
import React, { useState } from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import TimeBoxInput from './TimeBoxInput';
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
