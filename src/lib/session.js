// Is a staff session stored in this browser? Read before supabase has restored it, to decide what may be fetched early.
export const hasStoredSession = () => {
  try { return Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k)); } catch { return false; }
};
