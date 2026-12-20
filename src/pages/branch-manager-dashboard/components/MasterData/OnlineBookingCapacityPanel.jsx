import { SettingsError, settingsCard } from '../Settings/SettingsKit';
import { friendlyError } from '../../../../utils/friendlyError';
import Button from 'components/ui/Button';
import React, { useState, useEffect, useCallback } from 'react';
import Icon from '../../../../components/AppIcon';
import { useIndustry } from '../../../../hooks/useIndustry';
import { fetchBranchOnlineCapacity, updateBranchOnlineCapacity } from '../../../../services/api';
import { wordBranch } from '../../../../utils/industryTerms';

// Per-branch cap on how many bookings customers can place online without a specific staff
// member assigned (branches.online_booking_capacity, migration-138). The real enforcement is
// the check_branch_online_capacity() DB trigger — it holds an advisory lock, so it is
// race-safe. This panel only lets an admin see and change the number; the customer-facing
// date/time picker reads the same value (migration-301) to grey out slots already at the cap
// instead of letting a customer submit into a rejection.
//
// Only mounted for orgs with show_staff_selection off — when customers pick a specific person,
// every online booking carries a therapist_id and the trigger exempts it, so the cap is dead.
const OnlineBookingCapacityPanel = ({ branchId }) => {
  const { enableRooms, locationLabel } = useIndustry();
  const [branch, setBranch] = useState(null);
  const [value, setValue] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [savedAt, setSavedAt] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: fetchErr } = await fetchBranchOnlineCapacity(branchId);
    if (fetchErr) setError(friendlyError(fetchErr, 'Failed to load the online booking limit.'));
    else {
      setBranch(data);
      setValue(data?.online_booking_capacity == null ? '' : String(data.online_booking_capacity));
    }
    setLoading(false);
  }, [branchId]);

  useEffect(() => { load(); }, [load]);

  const currentCapacity = branch?.online_booking_capacity ?? null;
  const parsed = value.trim() === '' ? null : Number(value);
  const isDirty = parsed !== currentCapacity;
  const isInvalid = parsed !== null && (!Number.isInteger(parsed) || parsed < 1);

  const handleSave = async () => {
    if (isInvalid) { setError('Enter a whole number of 1 or more, or leave it blank for no limit.'); return; }
    setSaving(true);
    setError(null);
    setSavedAt(null);
    const { error: saveErr } = await updateBranchOnlineCapacity(branchId, parsed);
    if (saveErr) {
      setError(friendlyError(saveErr, 'Failed to save the online booking limit.'));
      setSaving(false);
      return;
    }
    setBranch((prev) => ({ ...prev, online_booking_capacity: parsed }));
    setSaving(false);
    setSavedAt(Date.now());
  };

  return (
    <div className="space-y-2">
      <div>
        <h3 className="text-body-medium text-text-primary">Online booking limit</h3>
        <p className="text-caption-1-medium text-text-secondary">
          Caps how many bookings customers can place online at the same time for{' '}
          {branch?.name ? <span className="font-body-semibold text-text-primary">{branch.name}</span> : `this ${wordBranch()}`},
          since they don't pick a staff member themselves. Leave it blank for no limit.
        </p>
        <p className="text-caption-1-medium text-text-secondary">Only counts bookings customers made themselves online. Bookings your team creates from the dashboard or calendar are never limited by this number, even when no staff member is assigned yet.</p>
      </div>

      {error && <SettingsError onDismiss={() => setError(null)}>{error}</SettingsError>}

      {loading ? (
        <div className="h-32 rounded-2xl bg-background-secondary-default animate-pulse" />
      ) : (
        <div className={`${settingsCard} p-4 space-y-3`}>
          <div className="space-y-1.5 max-w-xs">
            <label htmlFor="online-capacity" className="block text-body-medium text-text-primary">
              Bookings allowed at the same time
            </label>
            <input
              id="online-capacity"
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              value={value}
              onChange={(e) => { setValue(e.target.value); setSavedAt(null); }}
              placeholder="No limit"
              className={`w-full h-12 px-3.5 font-data text-base border rounded-spa bg-surface text-text-primary placeholder:text-text-secondary/50 focus:outline-hidden focus:ring-2 focus:ring-primary/30 ${
                isInvalid ? 'border-error focus:border-error' : 'border-border focus:border-primary'
              }`}
            />
            <p className="font-caption text-xs text-text-secondary">
              {currentCapacity == null
                ? `Currently no limit — customers can book online as long as a ${enableRooms ? locationLabel.toLowerCase() : 'slot'} is free.`
                : `Currently ${currentCapacity} at a time.`}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Button loading={saving} onClick={handleSave} disabled={saving || !isDirty || isInvalid}>{saving ? 'Saving…' : 'Save'}</Button>
            {isDirty && !saving && (
              <Button variant="secondary" onClick={() => { setValue(currentCapacity == null ? '' : String(currentCapacity)); setError(null); }}>Cancel</Button>
            )}
            {savedAt && !isDirty && (
              <span className="inline-flex items-center gap-1.5 text-success font-body text-sm animate-fade-in">
                <Icon name="Check" size={15} />
                Saved
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default OnlineBookingCapacityPanel;
