import { describe, it, expect, vi, beforeEach } from 'vitest';

// Customer pictures are 32 px: ask storage for the small copy, and fall back to the full photo when there is none.
let rows = [];
vi.mock('../lib/supabase', () => {
  const query = new Proxy({}, { get: (_, m) => (m === 'then' ? (res) => res({ data: rows, error: null }) : () => query) });
  const createSignedUrls = async (paths) => ({
    data: paths.map((path) => (path.startsWith('old') && path.endsWith('.thumb.jpg') ? { path, error: 'Object not found' } : { path, signedUrl: `signed:${path}` })),
    error: null,
  });
  return { supabase: { from: () => query, storage: { from: () => ({ createSignedUrls }) } }, default: {} };
});
import { fetchCustomerAvatarUrls } from './api';

beforeEach(() => { rows = []; });

describe('fetchCustomerAvatarUrls', () => {
  it('returns the small copy of the newest photo, the full photo when there is no small copy', async () => {
    rows = [
      { customer_id: 'a', storage_path: 'new/a.png' },
      { customer_id: 'a', storage_path: 'older/a.png' },
      { customer_id: 'b', storage_path: 'old/b.jpg' },
    ];
    const { data } = await fetchCustomerAvatarUrls(['a', 'b', 'c']);
    expect(data).toEqual({ a: 'signed:new/a.thumb.jpg', b: 'signed:old/b.jpg' });
  });
});
