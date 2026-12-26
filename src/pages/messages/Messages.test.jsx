// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ConvoList, Thread, CustomerDetails } from './MessagesParts';

const chat = (over) => ({ id: '1', channel: 'marketplace', name: 'Sabin Yadav', customer_id: null, status: 'open', unread_count: 0, last_message_at: '2026-12-20T10:00:00Z', last_body: 'Hi', came_from: null, assignee_name: null, ...over });
const thread = (over, onReply) => render(<Thread c={chat(over)} messages={[]} onReply={onReply} onToggleStatus={() => {}} onBack={() => {}} onDetails={() => {}} />);

afterEach(cleanup);

describe('Customer messages', () => {
  it('puts unread chats first and shows who handles each', () => {
    render(<ConvoList rows={[chat({ came_from: 'facebook' }), chat({ id: '2', name: 'Jamuna', unread_count: 2 })]} onPick={() => {}} />);
    expect(screen.getAllByRole('button')[0].textContent).toContain('Jamuna');
    expect(screen.getAllByText('Unassigned')).toBeTruthy();
  });

  it('keeps the typed reply when sending fails, clears it when it works', async () => {
    const onReply = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    thread({}, onReply);
    const box = screen.getByLabelText('Reply');
    fireEvent.change(box, { target: { value: 'Hello' } });
    fireEvent.submit(box.closest('form'));
    await waitFor(() => expect(onReply).toHaveBeenCalledTimes(1));
    expect(box.value).toBe('Hello');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' }).disabled).toBe(false));
    fireEvent.submit(box.closest('form'));
    await waitFor(() => expect(box.value).toBe(''));
  });


  it('shows the customer record only when the chat is matched', () => {
    render(<MemoryRouter><CustomerDetails c={chat()} customer={{ phone: '9800000000', notes: 'Quiet room' }} profileHref="/x/customers/1" onToggleStatus={() => {}} /></MemoryRouter>);
    expect(screen.getByText('Quiet room')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open customer profile/ })).toBeTruthy();
  });
});
