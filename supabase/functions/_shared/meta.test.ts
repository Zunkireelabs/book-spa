import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import { verifySignature, signState, checkState, parseEvents, failedSends } from './meta.ts';

describe('meta helpers', () => {
  it('accepts only a correct webhook signature', async () => {
    const body = '{"a":1}';
    const good = `sha256=${createHmac('sha256', 's').update(body).digest('hex')}`;
    expect(await verifySignature(body, good, 's')).toBe(true);
    expect(await verifySignature(body + ' ', good, 's')).toBe(false);
    expect(await verifySignature(body, good, 'other')).toBe(false);
    expect(await verifySignature(body, null, 's')).toBe(false);
  });
  it('binds the login state to one user for ten minutes', async () => {
    const s = await signState('u1', 's', 1000);
    expect(await checkState(s, 'u1', 's', 2000)).toBe(true);
    expect(await checkState(s, 'u2', 's', 2000)).toBe(false);
    expect(await checkState(s, 'u1', 's', 700_000)).toBe(false);
    expect(await checkState(s + '0', 'u1', 's', 2000)).toBe(false);
  });
  it('reads messages and echoes, and drops other events', () => {
    const msg = (over: object) => ({ sender: { id: 'c1' }, message: { mid: 'm1', text: 'Hi' }, ...over });
    const out = parseEvents({ object: 'page', entry: [{ id: 'p1', messaging: [
      msg({}),
      msg({ message: { mid: 'm2', attachments: [{ type: 'image', payload: { url: 'u' } }] } }),
      msg({ sender: { id: 'p1' }, recipient: { id: 'c1' }, message: { mid: 'm3', text: 'x', is_echo: true } }),
      msg({ message: undefined, delivery: {} }),
    ] }] });
    expect(out.map((m) => [m.direction, m.accountId, m.threadId, m.messageId, m.body])).toEqual([
      ['in', 'p1', 'c1', 'm1', 'Hi'], ['in', 'p1', 'c1', 'm2', '[Attachment]'], ['out', 'p1', 'c1', 'm3', 'x'],
    ]);
  });
  it('reads WhatsApp messages and refused sends', () => {
    const payload = { object: 'whatsapp_business_account', entry: [{ changes: [{ value: {
      metadata: { phone_number_id: 'n1' }, contacts: [{ wa_id: '977', profile: { name: 'Asha' } }],
      messages: [{ id: 'w1', from: '977', text: { body: 'Hi' } }],
      statuses: [{ id: 'w0', status: 'failed', errors: [{ title: 'Outside window' }] }, { id: 'w9', status: 'read' }],
    } }] }] };
    expect(parseEvents(payload)[0]).toMatchObject({ channel: 'whatsapp', accountId: 'n1', threadId: '977', body: 'Hi', name: 'Asha' });
    expect(failedSends(payload)).toEqual([{ messageId: 'w0', error: 'Outside window' }]);
  });
});
