import { describe, it, expect, vi, beforeEach } from 'vitest';

// ZNLY-490: the staff-eligibility index for the picker preload reads ONE branch's list rows (+ the home branch of anyone transferred into it).
const calls = [];
let tables = {}; // table -> rows
vi.mock('../lib/supabase', () => {
  const chain = (entry) => new Proxy({}, {
    get: (_, m) => {
      if (m === 'then') {
        const t = entry[0][1];
        const inArg = entry.find((c) => c[0] === 'in');
        let data = tables[t] || [];
        for (const c of entry) if (c[0] === 'eq' && c[1] === 'reverted') data = data.filter((r) => r.reverted === c[2]);
        if (inArg) data = data.filter((r) => inArg[2].includes(r.therapist_id));
        return (res) => res({ data, error: null });
      }
      return (...args) => { entry.push([m, ...args]); return chain(entry); };
    },
  });
  return { supabase: { from: (t) => { const e = [['from', t]]; calls.push(e); return chain(e); } }, default: {} };
});

import { fetchServiceStaffIndex } from './api';

beforeEach(() => {
  calls.length = 0;
  tables = {
    therapists: [{ id: 'a1', branch_id: 'B1' }, { id: 'a2', branch_id: 'B1' }, { id: 'v1', branch_id: 'B2' }, { id: 'v2', branch_id: 'B2' }, { id: 'o1', branch_id: 'B3' }],
    services: [{ id: 's1', name: 'Brows' }],
    staff_transfers: [],
    service_therapists: [{ service_id: 's1', therapist_id: 'a1' }, { service_id: 's1', therapist_id: 'v1' }, { service_id: 's1', therapist_id: 'o1' }],
  };
});
const readIds = () => calls.filter((e) => e[0][1] === 'service_therapists').flatMap((e) => e.filter((c) => c[0] === 'in').flatMap((c) => c[2]));

describe('fetchServiceStaffIndex(branchId) (ZNLY-490)', () => {
  it("reads only that branch's staff rows with a plain IN on therapist_id (no embedded join)", async () => {
    const { data } = await fetchServiceStaffIndex('B1');
    expect(readIds().sort()).toEqual(['a1', 'a2']);
    expect(calls.filter((e) => e[0][1] === 'service_therapists').every((e) => e.every((c) => !/therapists!/.test(String(c[1]))))).toBe(true);
    expect(data.lists).toEqual({ s1: ['a1'] });
    expect(data.home).toMatchObject({ a1: 'B1', v1: 'B2' });
  });
  it("a visitor transferred INTO the branch brings their home branch's rows (so eligibleFor has the same data as before)", async () => {
    tables.staff_transfers = [{ therapist_id: 'v1', reverted: false }];
    const { data } = await fetchServiceStaffIndex('B1');
    expect(readIds().sort()).toEqual(['a1', 'a2', 'v1', 'v2']);
    expect(data.lists.s1.sort()).toEqual(['a1', 'v1']);
    expect(readIds()).not.toContain('o1'); // an unrelated branch is never read
  });
  it('a past, reverted transfer does not add its home branch; the read is limited to revert_at null or today and later', async () => {
    tables.staff_transfers = [{ therapist_id: 'v1', reverted: true }];
    await fetchServiceStaffIndex('B1');
    expect(readIds().sort()).toEqual(['a1', 'a2']);
    const or = calls.find((e) => e[0][1] === 'staff_transfers').find((c) => c[0] === 'or');
    expect(or[1]).toMatch(/^revert_at\.is\.null,revert_at\.gte\.\d{4}-\d{2}-\d{2}$/);
  });
  it('no branch (Overall / service management) keeps the whole-org read', async () => {
    const { data } = await fetchServiceStaffIndex(null);
    expect(data.lists.s1.sort()).toEqual(['a1', 'o1', 'v1']);
    expect(readIds()).toEqual([]);
  });
});
