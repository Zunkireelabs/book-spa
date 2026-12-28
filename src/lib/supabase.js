import { createClient } from '@supabase/supabase-js';
import { createRetryingFetch } from './supabaseRetry';
import { captureApiError } from './analytics';
import { withRestrictedReads, isReadingViaSafeViews } from './restrictedReads';
import { dedupeFetch } from './dedupeFetch';
import { emitWrite } from './writeBus';
import { rum } from './rum';
import { withFreshSession } from './withFreshSession';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY environment variables');
}

// One wrapper shared by all three clients. Retries the transient Postgres errors
// that a poisoned PostgREST pool connection produces, and reports every API error
// to PostHog. Placing it here rather than in services/api.js covers every call
// site in the app — including ones added later — with no per-call changes.
//
// Exported (not module-private) so the one raw-fetch PostgREST call outside the
// supabase-js clients — AuthContext.jsx's direct /rest/v1/users fetch, used right
// after signInWithPassword before the client's own session state is ready — can
// share this exact wrapper instead of a second, divergent one.
export const retryingFetch = createRetryingFetch({ onError: captureApiError });

// ZNLY-616: staff client only. The replay of an expired-token 401 sits INSIDE the retrying fetch, so a 401 the
// replay fixes is never reported as an api_error; one it cannot fix is reported once, as before.
const staffFetch = createRetryingFetch({
  fetchImpl: withFreshSession((...a) => fetch(...a), async () => (await supabase.auth.getSession()).data.session?.access_token),
  onError: captureApiError,
});

// No client consumes tokens out of a URL: staff use PIN login and platform uses password login, so
// detectSessionInUrl stays off as defense-in-depth.
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { detectSessionInUrl: false },
  // ZNLY-616: replay a request whose token expired while the phone slept, with a fresh one (lib/withFreshSession).
  // ZNLY-235: restricted logins read the masked *_safe views. ZNLY-454: identical concurrent GETs share one request (lib/dedupeFetch).
  // ZNLY-457: rum counts and times the REAL network requests (inside the sharing, so a shared GET counts once) for screen_ready / slow_request.
  global: { fetch: dedupeFetch(rum.trackFetch(withRestrictedReads(staffFetch)), { extraKey: () => String(isReadingViaSafeViews()), onWrite: emitWrite }) },
});

// Isolated client for the platform super-admin area (own storage key) so a
// platform login never triggers the staff AuthContext listener (which would
// look up a non-existent org profile and bounce to /login). No URL-token
// parsing, same as `supabase` above.
export const supabasePlatform = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { storageKey: 'zenly-platform-auth', detectSessionInUrl: false },
  global: { fetch: retryingFetch },
});

// Throwaway client used ONLY to provision a staff login from the Staff access
// screen (grantStaffAccess). public.users.id is a hard FK into auth.users, and
// an auth.users row can only be created by the service-role key — which must
// never reach the browser — or by signUp. signUp it is.
//
// The isolation matters more here than for the client above: signUp
// RETURNS A SESSION for the account it just created. On the shared `supabase`
// client that would silently replace the admin's own session mid-task, logging
// them out and in as the staff member they were creating. Its own storageKey
// plus persistSession:false keeps that session in memory and discards it.
//
// Depends on the project having public signup enabled (it is, and
// mailer_autoconfirm is on, so the account is usable immediately with no email
// round-trip). If signup is ever disabled for hardening, this stops working
// and provisioning has to move to a service-role Edge Function — see the
// comment on grantStaffAccess in services/api.js.
export const supabaseProvision = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storageKey: 'zenly-provision-auth',
    detectSessionInUrl: false,
    persistSession: false,
    autoRefreshToken: false,
  },
  global: { fetch: retryingFetch },
});
