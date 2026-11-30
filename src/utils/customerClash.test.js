import { describe, it, expect } from 'vitest';
import { customerClash } from './customerClash';

const anita = { id: 'a', full_name: 'Anita Sharma', phone: '+9779841234523', email: 'anita@x.com' };
const ram = { id: 'r', full_name: 'Ram Thapa', phone: '+9779805550101', email: 'ANITA@x.com' };

describe('customerClash', () => {
  it('finds the owner of a phone, whatever the formatting', () => {
    const c = customerClash([anita, ram], { phone: '+9779841234523' });
    expect(c.kind).toBe('phone');
    expect(c.message).toBe('This phone belongs to Anita Sharma.');
    expect(c.customers).toEqual([anita]);
  });
  it('finds an email case-insensitively', () => {
    expect(customerClash([{ ...anita, phone: null }], { email: ' Anita@X.com ' }).kind).toBe('email');
  });
  it('lists every customer when an email is on more than one, never the first only', () => {
    const c = customerClash([{ ...anita, phone: null }, ram], { email: 'anita@x.com' });
    expect(c.customers).toHaveLength(2);
    expect(c.message).toBe('This email is on 2 customers. Pick one.');
  });
  it('phone wins over email; nothing typed or no match is no clash', () => {
    expect(customerClash([anita, ram], { phone: '+9779805550101', email: 'anita@x.com' }).customers).toEqual([ram]);
    expect(customerClash([anita], {})).toBeNull();
    expect(customerClash([anita], { phone: '+9779800000000', email: 'new@x.com' })).toBeNull();
    expect(customerClash([anita], { phone: '+977984' })).toBeNull(); // too short to be a number yet
  });
});
