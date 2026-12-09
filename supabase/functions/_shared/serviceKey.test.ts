import { describe, it, expect, vi } from 'vitest';
import { getServiceKey } from './serviceKey';

const env = (o: Record<string, string>) => (n: string) => o[n];

describe('getServiceKey', () => {
  it('uses SUPABASE_SECRET_KEYS default', () =>
    expect(getServiceKey(env({ SUPABASE_SECRET_KEYS: '{"default":"sb_new"}', SUPABASE_SERVICE_ROLE_KEY: 'old' }))).toBe('sb_new'));
  it('falls back to the legacy key', () => expect(getServiceKey(env({ SUPABASE_SERVICE_ROLE_KEY: 'old' }))).toBe('old'));
  it('malformed JSON: legacy + one log line, never the value', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(getServiceKey(env({ SUPABASE_SECRET_KEYS: 'not{json', SUPABASE_SERVICE_ROLE_KEY: 'old' }))).toBe('old');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0][0])).not.toContain('not{json');
    spy.mockRestore();
  });
  it('neither set: undefined', () => expect(getServiceKey(env({}))).toBeUndefined());
});
