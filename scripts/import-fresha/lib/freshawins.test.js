import { describe, it, expect } from 'vitest';
import { fieldDiff, perDayDiff } from './freshawins.js';

describe('fieldDiff (Fresha wins on catalog fields)', () => {
  it('lists only the fields that differ, old and new', () => expect(fieldDiff({ full_name: 'Garishma', email: null, phone: '+977981' }, { full_name: 'Grishma', email: null, phone: '+977981' }))
    .toEqual([{ field: 'full_name', from: 'Garishma', to: 'Grishma' }]));
  it('null and empty are the same (no write)', () => expect(fieldDiff({ email: null }, { email: '' })).toEqual([]));
  it('compares numbers as text (pass 2-decimal strings for money)', () => expect(fieldDiff({ price_npr: '1299.00', duration_minutes: 60 }, { price_npr: '1299.00', duration_minutes: 45 }))
    .toEqual([{ field: 'duration_minutes', from: 60, to: 45 }]));
});

describe('perDayDiff (per day and status, Fresha = Zennly)', () => {
  const f = [{ date: '2026-12-06', status: 'Completed' }, { date: '2026-12-06', status: 'Completed' }, { date: '2026-12-06', status: 'Cancelled' }];
  it('equal counts: no diff', () => expect(perDayDiff(f, [{ date: '2026-12-06', status: 'Completed', n: 2 }, { date: '2026-12-06', status: 'Cancelled', n: 1 }])).toEqual([]));
  it('an extra Zennly booking and a missing one both show', () => expect(perDayDiff(f, [{ date: '2026-12-06', status: 'Completed', n: 2 }, { date: '2026-12-19', status: 'Confirmed', n: 1 }]))
    .toEqual([{ date: '2026-12-06', status: 'Cancelled', fresha: 1, zennly: 0 }, { date: '2026-12-19', status: 'Confirmed', fresha: 0, zennly: 1 }]));
});

import { guardCode } from './history.js';
describe('guardCode (the refused guard, for the AVAILABILITY_OVERRIDE audit row)', () => {
  it('reads the CODE: prefix of the guard message', () => expect(guardCode("OFF_SHIFT: Nilisha S.'s shift ends at 18:00")).toEqual('OFF_SHIFT'));
  it('a message without a code is GUARD', () => expect(guardCode('new row violates check constraint')).toEqual('GUARD'));
});
