// ZNLY-508 follow-up: the login page no longer carries the API module, PickerPreload or the dashboards (that kept login light), so they
// would all download AFTER sign-in. Warming them at idle fought the login LCP for bandwidth (PE: 3,306 -> 3,800 ms), so now nothing is
// fetched until the visitor shows intent:
//   - first focus or input inside the login form (one-shot): the API module + PickerPreload;
//   - submit (sign-in starts): both dashboards too. The role is not known before sign-in, so both are warmed.
// import() only warms the cache: the same specifiers the app uses resolve to the same hashed chunks. posthog-js loads itself after load + idle
// (lib/analytics). Skipped when the visitor asked to save data.
const catchAll = (promises) => promises.forEach((p) => p.catch(() => {})); // import() fails asynchronously (offline, or a deploy swapped the hashes)
const warmApi = () => catchAll([import('../services/api'), import('../components/PickerPreload')]);
const warmDashboards = () => catchAll([import('../pages/branch-manager-dashboard'), import('../pages/branch-staff-dashboard')]);

export function warmPostLoginChunks() {
  if (typeof document === 'undefined' || navigator.connection?.saveData) return () => {};
  const inForm = (e) => !!e.target?.closest?.('form');
  const onIntent = (e) => { if (!inForm(e)) return; stop(); warmApi(); };
  const onSubmit = () => { stop(); warmApi(); warmDashboards(); };
  const stop = () => { document.removeEventListener('focusin', onIntent, true); document.removeEventListener('input', onIntent, true); };
  document.addEventListener('focusin', onIntent, true);
  document.addEventListener('input', onIntent, true);
  document.addEventListener('submit', onSubmit, true);
  return () => { stop(); document.removeEventListener('submit', onSubmit, true); };
}
