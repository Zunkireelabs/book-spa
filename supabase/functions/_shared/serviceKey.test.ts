import { describe, it, expect, vi, beforeEach } from 'vitest';
let getServiceKey: typeof import('./serviceKey').getServiceKey;
beforeEach(async () => { vi.resetModules(); ({ getServiceKey } = await import('./serviceKey')); });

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

  it('logs the source once per cold start, never the key value', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    getServiceKey(env({ SUPABASE_SECRET_KEYS: '{"default":"sb_new_secret"}' }));
    getServiceKey(env({ SUPABASE_SECRET_KEYS: '{"default":"sb_new_secret"}' }));
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('service key source: secret_keys');
    log.mockClear();
    vi.resetModules();
    return import('./serviceKey').then((m) => {
      m.getServiceKey(env({ SUPABASE_SERVICE_ROLE_KEY: 'legacy_secret' }));
      expect(log).toHaveBeenCalledWith('service key source: legacy');
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/sb_new_secret|legacy_secret/);
      log.mockRestore();
    });
  });
});
