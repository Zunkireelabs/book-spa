import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { seedAuthenticatedUser, getCachedAuthProfile, invalidateAuthenticatedUser, TTL_MS } from './authProfileCache';

const full = { id: 'u1', email: 'a@b.c', full_name: 'A', role: 'manager', branch_id: 'b1', org_id: 'o1', calendar_visibility: 'own', can_view_customer_details: false, can_view_prices: true, organizations: { id: 'o1' }, login_access: true };

describe('seedAuthenticatedUser (ZNLY-454)', () => {
  beforeEach(() => invalidateAuthenticatedUser());

  it('answers the lookup for the same user + token with ONLY the narrow columns, role and access flags from the same row', async () => {
    seedAuthenticatedUser({ id: 'u1' }, 'tok', full);
    const r = await getCachedAuthProfile('u1:tok');
    expect(r.error).toBe(null);
    expect(r.profile).toEqual({ id: 'u1', role: 'manager', branch_id: 'b1', org_id: 'o1', calendar_visibility: 'own', can_view_customer_details: false, can_view_prices: true });
  });
  it('misses for another token (refresh) or another user', () => {
    seedAuthenticatedUser({ id: 'u1' }, 'tok', full);
    expect(getCachedAuthProfile('u1:other')).toBe(null);
    expect(getCachedAuthProfile('u2:tok')).toBe(null);
  });
  it('ignores a profile that is not the session user, or a missing token', () => {
    seedAuthenticatedUser({ id: 'u2' }, 'tok', full);
    seedAuthenticatedUser({ id: 'u1' }, '', full);
    seedAuthenticatedUser({ id: 'u1' }, 'tok', null);
    expect(getCachedAuthProfile('u1:tok')).toBe(null);
    expect(getCachedAuthProfile('u2:tok')).toBe(null);
  });
  describe('keep time (ZNLY-526)', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    it('still answers at the next 60 s calendar tick, and expires after the TTL', () => {
      seedAuthenticatedUser({ id: 'u1' }, 'tok', full);
      vi.advanceTimersByTime(61000);
      expect(getCachedAuthProfile('u1:tok')).not.toBe(null);
      vi.advanceTimersByTime(TTL_MS);
      expect(getCachedAuthProfile('u1:tok')).toBe(null);
    });
  });
  it('invalidateAuthenticatedUser drops it', () => {
    seedAuthenticatedUser({ id: 'u1' }, 'tok', full);
    invalidateAuthenticatedUser();
    expect(getCachedAuthProfile('u1:tok')).toBe(null);
  });
});

import { setPendingProfile, getPendingProfile, narrowAuthProfile } from './authProfileCache';

describe('pending profile read (ZNLY-454)', () => {
  beforeEach(() => invalidateAuthenticatedUser());
  it('is visible to the same user only while the read is in flight, and cleared after (success or failure)', async () => {
    let done; const p = new Promise((res) => { done = res; });
    setPendingProfile('u1', p);
    expect(getPendingProfile('u1')).toBe(p);
    expect(getPendingProfile('u2')).toBe(null);
    done(full); await p;
    await Promise.resolve();
    expect(getPendingProfile('u1')).toBe(null);
    const bad = Promise.reject(new Error('x')); setPendingProfile('u1', bad); await bad.catch(() => {}); await Promise.resolve();
    expect(getPendingProfile('u1')).toBe(null);
  });
  it('narrowAuthProfile keeps exactly the columns the api lookup reads', () => {
    expect(Object.keys(narrowAuthProfile(full)).sort()).toEqual(['branch_id', 'calendar_visibility', 'can_view_customer_details', 'can_view_prices', 'id', 'org_id', 'role']);
  });
});
