// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CONVOS, Thread, Side } from './MessagesParts';
import { MessagesList } from './MessagesList';

// Customer messages renders on sample data: the list picks a chat, the thread and details follow it.
const Harness = () => {
  const [on, setOn] = React.useState(CONVOS[0].id);
  const c = CONVOS.find((x) => x.id === on);
  return <div><MessagesList on={on} setOn={setOn} /><Thread c={c} /><Side c={c} /></div>;
};

describe('Customer messages', () => {
  it('shows the sample-data chip and follows the picked chat', () => {
    render(<Harness />);
    expect(screen.getByText('Sample data')).toBeTruthy();
    expect(screen.getAllByText(/Sabin Yadav/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Jamuna Silwal'));
    expect(screen.getAllByText(/Jamuna Silwal/).length).toBeGreaterThan(1);
    expect(screen.getByText('Private note · staff only')).toBeTruthy();
  });
});
