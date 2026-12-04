// ZNLY-508 follow-up: the login page no longer carries the API module, PickerPreload or the dashboards (that kept login light), so they
// would all download AFTER sign-in. Once the login page has painted and the browser is idle, fetch them now. import() only warms the cache:
// the same specifiers the app uses resolve to the same hashed chunks. posthog-js already loads itself after load + idle (lib/analytics).
// Skipped when the visitor asked to save data.
export function warmPostLoginChunks() {
  if (typeof window === 'undefined' || navigator.connection?.saveData) return () => {};
  // import() fails asynchronously (offline, or a deploy swapped the hashes), so each promise needs its own catch.
  const warm = () => [
    import('../services/api'),
    import('../components/PickerPreload'),
    import('../pages/branch-manager-dashboard'),
    import('../pages/branch-staff-dashboard'),
  ].forEach((p) => p.catch(() => {}));
  if (window.requestIdleCallback) {
    const id = window.requestIdleCallback(warm, { timeout: 5000 });
    return () => window.cancelIdleCallback?.(id);
  }
  const id = setTimeout(warm, 2000);
  return () => clearTimeout(id);
}
