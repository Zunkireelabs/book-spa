// Customer pictures for the list and the side panel: the newest gallery photo per customer, asked for in ONE batch for the ids on screen.
// Kept per session for 30 minutes (the signed links last an hour); an upload refreshes after a reload or the next ask once the entry is old.
import { useEffect, useMemo, useState } from 'react';
import { fetchCustomerAvatarUrls } from '../services/api';

const TTL = 30 * 60 * 1000;
const cache = new Map(); // id -> { url, at }  (url null = asked, none on file)

/** { [customerId]: url } for the given ids. Initials show first; the photo appears when the batch lands. */
export function useCustomerAvatars(ids) {
  const key = useMemo(() => [...new Set(ids || [])].filter(Boolean).sort().join(','), [ids]);
  const [, bump] = useState(0);
  useEffect(() => {
    const want = key ? key.split(',').filter((id) => !(cache.get(id) && Date.now() - cache.get(id).at < TTL)) : [];
    if (!want.length) return undefined;
    let live = true;
    fetchCustomerAvatarUrls(want).then(({ data, error }) => {
      if (error) return; // not cached: the next render asks again
      const at = Date.now();
      want.forEach((id) => cache.set(id, { url: data[id] || null, at }));
      if (live) bump((n) => n + 1);
    });
    return () => { live = false; };
  }, [key]);
  const out = {};
  if (key) key.split(',').forEach((id) => { const e = cache.get(id); if (e?.url) out[id] = e.url; });
  return out;
}
