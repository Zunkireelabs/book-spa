// Staff photos for screens whose data has no photo_url (the calendar columns): ONE small shared read (id + photo_url of the rows that have one),
// dropped on any real write (a new photo shows after the save). RLS limits it to the signed-in user's staff.
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { createSharedRead } from './sharedRead';

const read = createSharedRead(async () => {
  const { data, error } = await supabase.from('therapists').select('id, photo_url').not('photo_url', 'is', null);
  if (error) throw error;
  return Object.fromEntries((data || []).map((t) => [t.id, t.photo_url]));
}, 60000);

/** { [therapistId]: photoUrl }. Empty until the read lands, so a column shows initials first, then the photo. */
export function useStaffPhotos() {
  const [map, setMap] = useState({});
  useEffect(() => {
    let live = true;
    read().then((m) => { if (live) setMap(m); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return map;
}
