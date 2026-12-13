import { describe, it, expect, vi, beforeEach } from 'vitest';

// A booking may only FILL an empty birthday; a saved one is changed on the customer profile, never by a booking.
const log = [];
vi.mock('../lib/supabase', () => {
  const chain = (entry) => new Proxy({}, {
    get: (_, m) => {
      if (m === 'then') return (res) => res({ data: null, error: null });
      return (...args) => { entry.push([m, ...args]); return chain(entry); };
    },
  });
  return { supabase: { from: (t) => { const e = [['from', t]]; log.push(e); return chain(e); } }, default: {} };
});
import { fillCustomerDateOfBirth } from './api';

beforeEach(() => { log.length = 0; });

describe('fillCustomerDateOfBirth', () => {
  it('updates only a row whose birthday is still null (existing birthdays are never overwritten)', async () => {
    await fillCustomerDateOfBirth('c1', '1994-03-12');
    expect(log[0]).toEqual([['from', 'customers'], ['update', { date_of_birth: '1994-03-12' }], ['eq', 'id', 'c1'], ['is', 'date_of_birth', null]]);
  });
  it('no customer or no date: no write', async () => {
    await fillCustomerDateOfBirth(null, '1994-03-12');
    await fillCustomerDateOfBirth('c1', '');
    expect(log).toHaveLength(0);
  });
});
