// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { CONVOS, Thread, Side } from './MessagesParts';
import { MessagesList } from './MessagesList';

// Customer messages renders on sample data: the list picks a chat, the thread and details follow it.
const Harness = () => {
  const [on, setOn] = React.useState(CONVOS[0].id);
  const c = CONVOS.find((x) => x.id === on);
  return <div><MessagesList on={on} setOn={setOn} /><Thread c={c} /><Side c={c} /></div>;
};

afterEach(cleanup);

describe('Customer messages', () => {
  it('shows the sample-data chip and follows the picked chat', () => {
    render(<Harness />);
    expect(screen.getByText('Sample data')).toBeTruthy();
    expect(screen.getAllByText(/Sabin Yadav/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Jamuna Silwal'));
    expect(screen.getAllByText(/Jamuna Silwal/).length).toBeGreaterThan(1);
    expect(screen.getByText('Private note · staff only')).toBeTruthy();
  });

  it('Open and Closed filter the list', () => {
    render(<MessagesList on="1" setOn={() => {}} />);
    expect(screen.queryByText('Vivan Roy')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Closed' }));
    expect(screen.getByText('Vivan Roy')).toBeTruthy();
    expect(screen.queryByText('Sabin Yadav')).toBeNull();
  });
});
