import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from 'contexts/AuthContext';
import Icon from 'components/AppIcon';
import PinBoxes from 'components/ui/PinBoxes';
import { fetchReportsPinStatus, checkReportsPin } from 'services/api';
import { markReportsUnlocked, unlockedUntil } from 'lib/reportsUnlock';

// ZNLY-411: when the owner asked for a PIN, Reports open only after it is entered (everyone who can open Reports, admins too).
// The PIN is checked on the server (check_reports_pin, counted per person); the 30-minute window is remembered per browser tab
// (lib/reportsUnlock.js). While the status is loading nothing of Reports is shown, so there is no flash of the data.
const OFFLINE = "Can't check the PIN right now. Check your connection and try again.";

const ReportsPinGate = ({ children }) => {
  const { profile } = useAuth();
  const { orgSlug } = useParams();
  const orgId = profile?.org_id;
  const userId = profile?.id;
  const [state, setState] = useState('loading'); // loading | open | locked-screen
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const [lockedOut, setLockedOut] = useState(false);
  const [busy, setBusy] = useState(false);
  const [focusKey, setFocusKey] = useState(0);

  const decide = useCallback(async () => {
    if (unlockedUntil(orgId, userId)) { setState('open'); return; }
    const { data, error } = await fetchReportsPinStatus();
    if (error) { setMsg(OFFLINE); setState('prompt'); return; } // can't tell: keep Reports closed rather than guess
    setState(data?.required ? 'prompt' : 'open');
  }, [orgId, userId]);
  useEffect(() => { if (orgId && userId) decide(); }, [orgId, userId, decide]);

  // Re-lock when the 30 minutes end while the page stays open.
  useEffect(() => {
    if (state !== 'open') return undefined;
    const until = unlockedUntil(orgId, userId);
    if (!until) return undefined; // the PIN is off: nothing to expire
    const t = setTimeout(() => { setPin(''); setMsg(''); setState('prompt'); }, Math.max(1000, until - Date.now()));
    return () => clearTimeout(t);
  }, [state, orgId, userId]);

  const submit = async (value) => {
    setBusy(true); setMsg('');
    const { data, error } = await checkReportsPin(value);
    setBusy(false);
    if (error || !data) { setMsg(OFFLINE); setPin(''); setFocusKey((k) => k + 1); return; } // not a wrong PIN, so no count is lost: boxes clear, type it again
    if (data.ok) { markReportsUnlocked(orgId, userId); setPin(''); setState('open'); return; }
    setPin('');
    if (data.locked_minutes > 0) {
      setLockedOut(true);
      setTimeout(() => { setLockedOut(false); setMsg(''); setFocusKey((k) => k + 1); }, data.locked_minutes * 60000); // the lock ends: boxes open again
      setMsg(`Too many attempts, try again in ${data.locked_minutes} ${data.locked_minutes === 1 ? 'minute' : 'minutes'}.`);
      return;
    }
    setMsg(`Wrong PIN. ${data.tries_left} ${data.tries_left === 1 ? 'try' : 'tries'} left.`);
    setFocusKey((k) => k + 1); // boxes cleared, focus back in box 1
  };

  // The house pattern for phone sheets: hide the floating nav pill + new-booking button while the sheet is up (tailwind.css).
  const prompting = state === 'prompt';
  useEffect(() => {
    if (!prompting) return undefined;
    document.body.classList.add('mobile-panel-open');
    return () => document.body.classList.remove('mobile-panel-open');
  }, [prompting]);

  const onChange = (v) => { setPin(v); if (v.length === 4 && !busy) submit(v); };

  if (state === 'open') return children;
  if (state === 'loading') return <div className="p-8 text-sm text-text-secondary">Loading…</div>;

  const isAdmin = profile?.role === 'admin';
  const err = !!msg;
  return (
    <div className="relative h-full">
      <div className="fixed inset-0 z-modal modal-backdrop-frost md:hidden" aria-hidden="true" />
      <div className="flex min-h-full items-center justify-center p-6 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-modal-overlay max-md:p-0 max-md:min-h-0">
        <div className="w-full max-w-[380px] bg-surface border border-border rounded-spa-lg shadow-spa-elevated text-center px-6 py-7 max-md:max-w-none max-md:rounded-b-none max-md:shadow-spa-modal" role="dialog" aria-labelledby="reports-locked-title">
          <Icon name="Lock" size={24} className="mx-auto text-text-secondary mb-1" />
          <h2 id="reports-locked-title" className="text-lg font-semibold">Reports are locked</h2>
          <p className="text-sm text-text-secondary mt-1">Enter the Reports PIN</p>
          <div className="mt-5">
            <PinBoxes value={pin} onChange={onChange} disabled={lockedOut || busy} error={err} autoFocus focusKey={focusKey} label="Reports PIN" idPrefix="rpin" />
          </div>
          <p role="alert" className={`text-sm text-error mt-3 ${msg ? '' : 'hidden'}`}>{msg}</p>
          <p className="text-xs text-text-secondary mt-5">
            {isAdmin
              ? <>Forgot it? Set a new one in <Link to={`/${orgSlug}/dashboard?view=roles-access`} className="text-primary underline">Settings → Roles &amp; access</Link>.</>
              : 'Forgot it? Ask the owner.'}
          </p>
        </div>
      </div>
    </div>
  );
};

export default ReportsPinGate;
