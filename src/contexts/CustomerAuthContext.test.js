import { describe, it, expect } from 'vitest';
import { profileForOrg } from './CustomerAuthContext';

const p = { id: 'a1', org_id: 'org-a' };
describe('profileForOrg', () => {
  it('returns the profile only for its own org', () => {
    expect(profileForOrg(p, 'org-a')).toBe(p);
    expect(profileForOrg(p, 'org-b')).toBeNull();
  });
  it('is null without a profile or org id', () => {
    expect(profileForOrg(null, 'org-a')).toBeNull();
    expect(profileForOrg(p, undefined)).toBeNull();
  });
});
