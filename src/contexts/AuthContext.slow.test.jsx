// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';

// A signed-in page load: the stored session is restored, the first profile request stalls, the retry answers after 1 s.
let reads = 0;
vi.mock('../lib/supabase', () => {
  const session = { user: { id: 'u1' }, access_token: 't' };
  const chain = {
    select: () => chain,
    eq: () => chain,
    abortSignal: () => chain,
    single: () => (++reads === 1
      ? new Promise(() => {})
      : new Promise((r) => setTimeout(() => r({ data: { id: 'u1', role: 'staff' }, error: null }), 1000))),
  };
  return {
    retryingFetch: vi.fn(),
    supabase: {
      from: () => chain,
      auth: {
        onAuthStateChange: (cb) => { setTimeout(() => cb('INITIAL_SESSION', session), 0); return { data: { subscription: { unsubscribe() {} } } }; },
        getSession: async () => ({ data: { session } }),
        signOut: async () => ({ error: null }),
      },
    },
  };
});
import { AuthProvider, useAuth } from './AuthContext';

const Probe = () => {
  const { loading, profileSlow, profile } = useAuth();
  return <p>{`loading=${loading} slow=${profileSlow} profile=${!!profile}`}</p>;
};

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('AuthProvider profileSlow (ZNLY-565)', () => {
  it('is set when the first request is given up at 4 s and cleared when the retry answers', async () => {
    vi.useFakeTimers();
    render(<AuthProvider><Probe /></AuthProvider>);
    await act(() => vi.advanceTimersByTimeAsync(0)); // the stored session is restored and the first profile request starts
    expect(reads).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(3990));
    expect(screen.getByText('loading=true slow=false profile=false')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(screen.getByText('loading=true slow=true profile=false')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByText('loading=false slow=false profile=true')).toBeTruthy();
    expect(reads).toBe(2);
  });
});
