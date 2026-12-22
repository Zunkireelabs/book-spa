// ZNLY-791: saving the per-step picks of a combo booking from the panel's Assign tab.
// picks = { [itemId]: { therapistId, roomId, start } }; a step not in `picks` shows what is saved. start is "HH:MM".

const hhmm = (t) => (t ? String(t).slice(0, 5) : '');

export const stepStaff = (s, picks) => (picks[s.id] && 'therapistId' in picks[s.id] ? picks[s.id].therapistId : s.therapist_id) || '';
export const stepRoom = (s, picks) => (picks[s.id] && 'roomId' in picks[s.id] ? picks[s.id].roomId : s.room_id) || '';
export const stepStart = (s, picks) => (picks[s.id]?.start ?? hhmm(s.start_time));

// The steps whose pick differs from what is saved, each with only the keys that changed (an unset key is not sent).
export function changedSteps(steps, picks) {
  const out = [];
  for (const s of steps) {
    if (!picks[s.id]) continue;
    const change = { itemId: s.id, name: s.service?.name || 'a step' };
    if (stepStaff(s, picks) !== (s.therapist_id || '')) change.therapistId = stepStaff(s, picks) || null;
    if (stepRoom(s, picks) !== (s.room_id || '')) change.roomId = stepRoom(s, picks) || null;
    if (stepStart(s, picks) !== hhmm(s.start_time)) change.startTime = stepStart(s, picks);
    if (Object.keys(change).length > 2) out.push(change);
  }
  return out;
}

// Save each changed step with save(step) -> { error }. Why not just in order: a person cannot hold two overlapping steps, even of the same
// booking, so a step that clashes is retried after the others (a chain then saves). A pass with no progress (a swap, a cycle) stops.
// Returns { saved: [itemId], error, failed } where failed is the step that stopped us.
export async function saveSteps(changed, save) {
  const saved = [];
  let pending = changed;
  let error = null;
  let failed = null;
  while (pending.length) {
    const deferred = [];
    let progress = false;
    for (const step of pending) {
      const res = await save(step);
      if (!res?.error) { saved.push(step.itemId); progress = true; continue; }
      const err = res.error;
      if (err.code === 'THERAPIST_CONFLICT' && !err.overridable && !err.cancelled) { deferred.push(step); error = err; failed = step; continue; }
      return { saved, error: err, failed: step };
    }
    if (!deferred.length) return { saved, error: null, failed: null };
    if (!progress) {
      // The database's clash also covers another booking, so only name the swap when two of THIS booking's changed steps are stuck.
      const message = deferred.length > 1 ? `${error.message} Two steps are waiting on each other: move one of them by dragging.` : error.message;
      return { saved, error: { ...error, message }, failed };
    }
    pending = deferred;
  }
  return { saved, error: null, failed: null };
}
