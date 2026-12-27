import { friendlyError } from '../../../../utils/friendlyError';
import React, { useState } from 'react';
import Icon from '../../../../components/AppIcon';
import { useOrg } from '../../../../contexts/OrgContext';
import Button from '../../../../components/ui/Button';
import Input from '../../../../components/ui/Input';
import ModalShell from '../../../../components/ui/ModalShell';
import { useIndustry } from '../../../../hooks/useIndustry';
import { DB_DOW_LABELS } from '../../../../utils/staffDay';
import { updateOrgBookingSetting, fetchAvailabilityRolloutCheck, setEnforceStaffAvailability, setAllowStaffOverlap, setRequireCustomerPhone, setMultiServiceBookings, setExtendByDrag, updateOrgProfileSetting, saveClassSettings } from '../../../../services/api';
import { localizeBranch } from '../../../../utils/industryTerms';
import SettingsSectionHeading from '../../../../components/ui/SettingsSectionHeading';

const TOGGLES = [
  {
    key: 'show_staff_selection',
    orgField: 'showStaffSelection',
    label: 'Show staff during booking',
    // The customer-facing staff-picker UI itself is a separate, future piece of work —
    // this toggle only plumbs the setting end-to-end (DB -> RPC -> context).
    description: 'Let customers pick their preferred staff member when booking instead of only a gender preference.',
  },
  {
    key: 'enable_staff_ratings',
    orgField: 'enableStaffRatings',
    label: 'Enable staff ratings',
    description: 'Show an admin-set rating on each staff member\'s profile.',
  },
  {
    key: 'enable_group_booking',
    orgField: 'enableGroupBooking',
    label: 'Enable group booking',
    description: 'Let customers book appointments for themselves and others together in one online booking. Turn off to only allow solo bookings.',
  },
];

const CODE_TEXT = {
  OFF_SHIFT: 'outside working hours',
  ON_BREAK: 'during a break',
  ON_LEAVE: 'on leave',
  BLOCKED: 'inside a block',
  OTHER_BRANCH: 'while at another branch',
};

// What turning the availability rule ON would change today (availability_rollout_check). Shown before the switch flips.
const RolloutCheck = ({ check, staffLabel, staffLabelPlural, branchWord = 'branch', onCancel, onConfirm, confirming }) => {
  const byCode = Object.entries(check.outside_by_code || {});
  const partial = check.therapists_with_partial_hours || [];
  const without = check.therapists_without_hours || [];
  return (
    <ModalShell onClose={confirming ? undefined : onCancel} className="max-w-lg" data-testid="availability-rollout-check">
      <div>
        <div className="flex items-center gap-3 p-5 border-b border-border">
          <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-warning/10"><Icon name="AlertTriangle" size={20} className="text-warning" /></div>
          <h2 className="font-heading font-heading-semibold text-lg text-text-primary">Before you turn this on</h2>
        </div>
        <div className="p-5 space-y-4 max-h-[60vh] overflow-y-auto">
          <p className="font-body text-sm text-text-secondary">
            From then on, a booking can only be made inside a {staffLabel.toLowerCase()}'s shift, outside their breaks, leave and blocks. Staff and online booking get a hard stop; managers and admins can book anyway with a reason.
            Bookings that already exist are kept as they are.
          </p>
          <div>
            <p className="font-body font-body-medium text-sm text-text-primary">
              {check.total_outside === 0 ? 'No upcoming bookings fall outside the rule.' : `${check.total_outside} of ${check.upcoming_checked} upcoming bookings fall outside the rule`}
            </p>
            {byCode.length > 0 && (
              <ul className="mt-1.5 space-y-0.5">
                {byCode.map(([code, n]) => <li key={code} className="font-body text-sm text-text-secondary">{n} {localizeBranch(CODE_TEXT[code]) || code}</li>)}
              </ul>
            )}
          </div>
          {check.outside_branch_hours_no_shift_set > 0 && (
            <p className="font-body text-sm text-text-secondary" data-testid="rollout-branch-hours">
              {check.outside_branch_hours_no_shift_set} booking{check.outside_branch_hours_no_shift_set === 1 ? '' : 's'} are outside {branchWord} hours for {staffLabelPlural.toLowerCase()} with no hours set. Someone with no hours set can only be booked inside branch hours.
            </p>
          )}
          {partial.length > 0 && (
            <div data-testid="rollout-partial">
              <p className="font-body font-body-medium text-sm text-text-primary">Only some weekdays have hours</p>
              <p className="font-caption text-xs text-text-secondary mb-1">A weekday with no hours is bookable only inside {branchWord} hours.</p>
              <ul className="space-y-0.5">
                {partial.map((t) => (
                  <li key={t.id} className="font-body text-sm text-text-secondary">
                    {t.name} · missing {(t.days_missing || []).map((d) => DB_DOW_LABELS[d].slice(0, 3)).join(', ')}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {without.length > 0 && (
            <p className="font-body text-sm text-text-secondary" data-testid="rollout-without">
              No hours set at all: {without.slice(0, 6).map((t) => t.name).join(', ')}{without.length > 6 ? ` and ${without.length - 6} more` : ''}.
            </p>
          )}
        </div>
        <div className="flex items-center justify-end gap-3 p-5 border-t border-border">
          <Button variant="outline" onClick={onCancel} disabled={confirming}>Cancel</Button>
          <Button variant="primary" onClick={onConfirm} disabled={confirming}>Turn on</Button>
        </div>
      </div>
    </ModalShell>
  );
};

// ZNLY-779 / ZNLY-800: a customer self-service rule = a switch (<keyBase>_enabled, off until set) + hours (<keyBase>_cutoff_hours, 0..168, 2 until set).
// Used for Cancel and Reschedule: each has its own draft, and saving one never touches the other.
const OnlineRuleRows = ({ idBase, keyBase, title, description, hoursAriaLabel, settings, saving, onSave }) => {
  const enabledKey = `${keyBase}_enabled`;
  const hoursKey = `${keyBase}_cutoff_hours`;
  const on = settings?.[enabledKey] === true;
  const savedHours = Number.isInteger(settings?.[hoursKey]) ? settings[hoursKey] : 2;
  const [draft, setDraft] = useState(null);   // null = showing the saved value
  const text = draft ?? String(savedHours);
  const num = /^\d+$/.test(text.trim()) ? Number(text) : NaN;
  const valid = num >= 0 && num <= 168;
  return (
    <>
      <label className="flex items-center justify-between p-3 border border-border rounded-spa cursor-pointer hover:bg-background" data-testid={`${idBase}-row`}>
        <div className="pr-4">
          <span className="font-body font-body-medium text-sm text-text-primary">{title}</span>
          <p className="font-caption text-xs text-text-secondary">{description}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={title}
          disabled={saving === enabledKey}
          onClick={() => onSave(enabledKey, !on)}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full spa-transition-fast ${
            on ? 'bg-success' : 'bg-border'
          } ${saving === enabledKey ? 'opacity-50' : ''}`}
        >
          <span className={`inline-block h-4 w-4 rounded-full bg-white spa-transition-fast transform ${
            on ? 'translate-x-6' : 'translate-x-1'
          }`} />
        </button>
      </label>
      <div className="flex flex-col gap-3 p-3 border border-border rounded-spa sm:flex-row sm:items-center sm:justify-between" data-testid={`${idBase}-cutoff-row`}>
        <div className="pr-4">
          <div className="flex items-center gap-2 font-body font-body-medium text-sm text-text-primary">
            <label htmlFor={`${idBase}-cutoff`} className="shrink-0">Up to</label>
            <div className="w-20 shrink-0">
              <Input id={`${idBase}-cutoff`} type="number" inputMode="numeric" min={0} max={168} step={1} value={text} onChange={(e) => setDraft(e.target.value)} disabled={!on || saving === hoursKey} aria-invalid={on && !valid} aria-label={hoursAriaLabel} />
            </div>
            <span>hours before the appointment</span>
          </div>
          <p className="font-caption text-xs text-text-secondary mt-1">Changing this also changes the deadline for bookings already made.</p>
          {on && !valid && <p className="font-caption text-xs text-error mt-1" role="alert">Enter a whole number from 0 to 168.</p>}
        </div>
        <Button variant="primary" className="self-end sm:self-auto shrink-0" onClick={async () => { if (await onSave(hoursKey, num)) setDraft(null); }} disabled={!on || !valid || draft === null || num === savedHours || saving === hoursKey}>Save</Button>
      </div>
    </>
  );
};

// Fitness studios: how late a class spot can be cancelled for free, and whether single classes are sold.
const ClassRuleRows = ({ hours, dropIns, saving, onSave }) => {
  const [draft, setDraft] = useState(null);   // null = showing the saved value
  const text = draft ?? String(hours);
  const num = /^\d+$/.test(text.trim()) ? Number(text) : NaN;
  const valid = num >= 0 && num <= 168;
  return (
    <>
      <div className="flex flex-col gap-3 p-3 border border-border rounded-spa sm:flex-row sm:items-center sm:justify-between">
        <div className="pr-4">
          <div className="flex items-center gap-2 font-body font-body-medium text-sm text-text-primary">
            <label htmlFor="class-cancel-hours">Free cancellation until</label>
            <div className="w-20 shrink-0">
              <Input id="class-cancel-hours" type="number" inputMode="numeric" min={0} max={168} step={1} value={text} onChange={(e) => setDraft(e.target.value)} disabled={saving === 'class_cancel_hours'} aria-invalid={!valid} />
            </div>
            <span>hours before the class</span>
          </div>
          <p className="font-caption text-xs text-text-secondary mt-1">After that, staff choose to refund or keep the payment.</p>
          {!valid && <p className="font-caption text-xs text-error mt-1" role="alert">Enter a whole number from 0 to 168.</p>}
        </div>
        <Button variant="primary" className="self-end sm:self-auto shrink-0" disabled={!valid || draft === null || num === hours || saving === 'class_cancel_hours'}
          onClick={async () => { if (await onSave('class_cancel_hours', { cancelHours: num })) setDraft(null); }}>Save</Button>
      </div>
      <label className="flex items-center justify-between p-3 border border-border rounded-spa cursor-pointer hover:bg-background">
        <div className="pr-4">
          <span className="font-body font-body-medium text-sm text-text-primary">Sell drop-ins</span>
          <p className="font-caption text-xs text-text-secondary">Customers can book a single class and pay at the studio.</p>
        </div>
        <button type="button" role="switch" aria-checked={dropIns} aria-label="Sell drop-ins" disabled={saving === 'class_drop_ins'} onClick={() => onSave('class_drop_ins', { dropIns: !dropIns })}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full spa-transition-fast ${dropIns ? 'bg-success' : 'bg-border'} ${saving === 'class_drop_ins' ? 'opacity-50' : ''}`}>
          <span className={`inline-block h-4 w-4 rounded-full bg-white spa-transition-fast transform ${dropIns ? 'translate-x-6' : 'translate-x-1'}`} />
        </button>
      </label>
    </>
  );
};

const BookingSettingsPanel = () => {
  const org = useOrg();
  const { refreshOrg, orgId, orgSettings, enforceStaffAvailability, allowStaffOverlap, requireCustomerPhone, multiServiceBookings, canExtend } = org;
  const { staffLabel, staffLabelPlural, branchWord, isFitness } = useIndustry();
  const [saving, setSaving] = useState(null);
  const [error, setError] = useState(null);
  // ZNLY-748: how many services one online booking may hold (settings.max_online_services, 2..10, shown as 3 until set; the server clamps the same range).
  const savedMax = Number.isInteger(orgSettings?.max_online_services) ? orgSettings.max_online_services : 3;
  const [maxDraft, setMaxDraft] = useState(null);   // null = showing the saved value
  const maxText = maxDraft ?? String(savedMax);
  const maxNum = /^\d+$/.test(maxText.trim()) ? Number(maxText) : NaN;
  const maxValid = maxNum >= 2 && maxNum <= 10;
  const saveMax = async () => {
    setError(null);
    setSaving('max_online_services');
    const r = await updateOrgProfileSetting('max_online_services', maxNum);
    if (r.error) setError(friendlyError(r.error, 'Failed to update setting.')); else { await refreshOrg(); setMaxDraft(null); }
    setSaving(null);
  };
  // Saves one customer-rule key (Cancel or Reschedule, see OnlineRuleRows). True when it saved, so the row can drop its draft.
  const saveOnlineRule = async (key, value) => {
    setError(null);
    setSaving(key);
    const r = await updateOrgProfileSetting(key, value);
    if (r.error) setError(friendlyError(r.error, 'Failed to update setting.')); else await refreshOrg();
    setSaving(null);
    return !r.error;
  };
  const saveClassRule = async (key, values) => {
    setError(null);
    setSaving(key);
    const r = await saveClassSettings(values);
    if (r.error) setError(friendlyError(r.error, 'Failed to update setting.')); else await refreshOrg();
    setSaving(null);
    return !r.error;
  };
  const [rollout, setRollout] = useState(null);   // the rollout check shown before switching ON

  // OFF needs no check. ON shows what it would change first, then saves on confirm.
  const handleEnforce = async (next) => {
    setError(null);
    if (!next) {
      setSaving('enforce_staff_availability');
      const r = await setEnforceStaffAvailability({ enabled: false });
      if (r.error) setError(friendlyError(r.error, 'Failed to update setting.')); else await refreshOrg();
      setSaving(null);
      return;
    }
    setSaving('enforce_staff_availability');
    const { data, error: checkErr } = await fetchAvailabilityRolloutCheck(orgId);
    setSaving(null);
    if (checkErr || !data) { setError(friendlyError(checkErr, 'Could not check what turning this on would change.')); return; }
    setRollout(data);
  };

  // ZNLY-389 / ZNLY-390: two plain on/off rules, saved straight away (no rollout check: neither changes an existing booking).
  const saveRule = async (key, save, next) => {
    setError(null);
    setSaving(key);
    const r = await save({ enabled: next });
    if (r.error) setError(friendlyError(r.error, 'Failed to update setting.')); else await refreshOrg();
    setSaving(null);
  };

  const confirmEnforce = async () => {
    setSaving('enforce_staff_availability');
    const r = await setEnforceStaffAvailability({ enabled: true });
    if (r.error) setError(friendlyError(r.error, 'Failed to update setting.')); else { await refreshOrg(); setRollout(null); }
    setSaving(null);
  };

  const handleToggle = async (toggle, nextValue) => {
    setSaving(toggle.key);
    setError(null);
    const result = await updateOrgBookingSetting(toggle.key, nextValue);
    if (result.error) {
      setError(friendlyError(result.error, 'Failed to update setting.'));
    } else {
      await refreshOrg();
    }
    setSaving(null);
  };

  return (
    <div className="space-y-4">
      <div>
        <SettingsSectionHeading>Customer booking</SettingsSectionHeading>
        <p className="font-body text-sm text-text-secondary">Settings for the customer booking flow</p>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-sm">
          <Icon name="AlertCircle" size={16} />
          <span>{error}</span>
          <button onClick={() => setError(null)} className="ml-auto"><Icon name="X" size={14} /></button>
        </div>
      )}

      <div className="space-y-3">
        <label className="flex items-center justify-between p-3 border border-border rounded-spa cursor-pointer hover:bg-background" data-testid="enforce-availability-row">
          <div className="pr-4">
            <span className="font-body font-body-medium text-sm text-text-primary">Enforce staff availability</span>
            <p className="font-caption text-xs text-text-secondary">
              Bookings can only be made inside a {staffLabel.toLowerCase()}'s shift, outside breaks, leave and blocks, in the calendar and online. Managers and admins can book anyway with a reason. Existing bookings are never moved.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enforceStaffAvailability}
            aria-label="Enforce staff availability"
            disabled={saving === 'enforce_staff_availability'}
            onClick={() => handleEnforce(!enforceStaffAvailability)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full spa-transition-fast ${
              enforceStaffAvailability ? 'bg-success' : 'bg-border'
            } ${saving === 'enforce_staff_availability' ? 'opacity-50' : ''}`}
          >
            <span className={`inline-block h-4 w-4 rounded-full bg-white spa-transition-fast transform ${
              enforceStaffAvailability ? 'translate-x-6' : 'translate-x-1'
            }`} />
          </button>
        </label>
        <label className="flex items-center justify-between p-3 border border-border rounded-spa cursor-pointer hover:bg-background" data-testid="allow-overlap-row">
          <div className="pr-4">
            <span className="font-body font-body-medium text-sm text-text-primary">Allow overlapping bookings for one staff member</span>
            <p className="font-caption text-xs text-text-secondary">
              {'A ' + staffLabel.toLowerCase()} can hold two bookings at the same time. Overlapping bookings show side by side on the calendar. Turn this off to stop new overlaps; bookings already made stay as they are.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={allowStaffOverlap}
            aria-label="Allow overlapping bookings for one staff member"
            disabled={saving === 'allow_staff_overlap'}
            onClick={() => saveRule('allow_staff_overlap', setAllowStaffOverlap, !allowStaffOverlap)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full spa-transition-fast ${
              allowStaffOverlap ? 'bg-success' : 'bg-border'
            } ${saving === 'allow_staff_overlap' ? 'opacity-50' : ''}`}
          >
            <span className={`inline-block h-4 w-4 rounded-full bg-white spa-transition-fast transform ${
              allowStaffOverlap ? 'translate-x-6' : 'translate-x-1'
            }`} />
          </button>
        </label>
        <label className="flex items-center justify-between p-3 border border-border rounded-spa cursor-pointer hover:bg-background" data-testid="require-phone-row">
          <div className="pr-4">
            <span className="font-body font-body-medium text-sm text-text-primary">Require a customer phone number</span>
            <p className="font-caption text-xs text-text-secondary">
              A phone number is needed to create a customer or a booking. Turn this off if some customers have no mobile; those customers are saved without a phone.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={requireCustomerPhone}
            aria-label="Require a customer phone number"
            disabled={saving === 'require_customer_phone'}
            onClick={() => saveRule('require_customer_phone', setRequireCustomerPhone, !requireCustomerPhone)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full spa-transition-fast ${
              requireCustomerPhone ? 'bg-success' : 'bg-border'
            } ${saving === 'require_customer_phone' ? 'opacity-50' : ''}`}
          >
            <span className={`inline-block h-4 w-4 rounded-full bg-white spa-transition-fast transform ${
              requireCustomerPhone ? 'translate-x-6' : 'translate-x-1'
            }`} />
          </button>
        </label>
        <label className="flex items-center justify-between p-3 border border-border rounded-spa cursor-pointer hover:bg-background" data-testid="multi-service-row">
          <div className="pr-4">
            <span className="font-body font-body-medium text-sm text-text-primary">Several services in one booking</span>
            <p className="font-caption text-xs text-text-secondary">
              Services booked together for one person stay together as one booking: shown together on the calendar and paid and discounted together. Turn this off to keep working as before. Bookings already made stay as they are.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={multiServiceBookings}
            aria-label="Several services in one booking"
            disabled={saving === 'multi_service_bookings'}
            onClick={() => saveRule('multi_service_bookings', setMultiServiceBookings, !multiServiceBookings)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full spa-transition-fast ${
              multiServiceBookings ? 'bg-success' : 'bg-border'
            } ${saving === 'multi_service_bookings' ? 'opacity-50' : ''}`}
          >
            <span className={`inline-block h-4 w-4 rounded-full bg-white spa-transition-fast transform ${
              multiServiceBookings ? 'translate-x-6' : 'translate-x-1'
            }`} />
          </button>
        </label>
        {multiServiceBookings && (
          <div className="flex flex-col gap-3 p-3 border border-border rounded-spa sm:flex-row sm:items-center sm:justify-between" data-testid="max-online-services-row">
            <div className="pr-4">
              <label htmlFor="max-online-services" className="font-body font-body-medium text-sm text-text-primary">Max services per online booking</label>
              <p className="font-caption text-xs text-text-secondary">How many services a customer can book together online.</p>
              {!maxValid && <p className="font-caption text-xs text-error mt-1" role="alert">Enter a whole number from 2 to 10.</p>}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="w-20">
                <Input id="max-online-services" type="number" inputMode="numeric" min={2} max={10} step={1} value={maxText} onChange={(e) => setMaxDraft(e.target.value)} disabled={saving === 'max_online_services'} aria-invalid={!maxValid} />
              </div>
              <Button variant="primary" onClick={saveMax} disabled={!maxValid || maxDraft === null || maxNum === savedMax || saving === 'max_online_services'}>Save</Button>
            </div>
          </div>
        )}
        <label className="flex items-center justify-between p-3 border border-border rounded-spa cursor-pointer hover:bg-background" data-testid="extend-row">
          <div className="pr-4">
            <span className="font-body font-body-medium text-sm text-text-primary">Let staff make an appointment longer</span>
            <p className="font-caption text-xs text-text-secondary">
              Drag the end of a booking on the calendar. When you open a booking from a list, or on a phone, use +5 / −5 in the booking. The price stays the same. On by default for beauty businesses.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={canExtend}
            aria-label="Let staff make an appointment longer"
            disabled={saving === 'extend_by_drag'}
            onClick={() => saveRule('extend_by_drag', setExtendByDrag, !canExtend)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full spa-transition-fast ${
              canExtend ? 'bg-success' : 'bg-border'
            } ${saving === 'extend_by_drag' ? 'opacity-50' : ''}`}
          >
            <span className={`inline-block h-4 w-4 rounded-full bg-white spa-transition-fast transform ${
              canExtend ? 'translate-x-6' : 'translate-x-1'
            }`} />
          </button>
        </label>
        {TOGGLES.map((toggle) => {
          const enabled = org[toggle.orgField] === true;
          return (
            <label
              key={toggle.key}
              className="flex items-center justify-between p-3 border border-border rounded-spa cursor-pointer hover:bg-background"
            >
              <div className="pr-4">
                <span className="font-body font-body-medium text-sm text-text-primary">{toggle.label}</span>
                <p className="font-caption text-xs text-text-secondary">{toggle.description}</p>
              </div>
              <button
                type="button"
                disabled={saving === toggle.key}
                onClick={() => handleToggle(toggle, !enabled)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full spa-transition-fast ${
                  enabled ? 'bg-success' : 'bg-border'
                } ${saving === toggle.key ? 'opacity-50' : ''}`}
              >
                <span className={`inline-block h-4 w-4 rounded-full bg-white spa-transition-fast transform ${
                  enabled ? 'translate-x-6' : 'translate-x-1'
                }`} />
              </button>
            </label>
          );
        })}
        {isFitness && <ClassRuleRows hours={org.classCancelHours} dropIns={org.classDropIns} saving={saving} onSave={saveClassRule} />}
        <OnlineRuleRows idBase="customer-cancel" keyBase="customer_cancel" title="Customers can cancel online" description="Customers can cancel a booking they made on Zennly, if it isn't paid yet." settings={orgSettings} saving={saving} onSave={saveOnlineRule} />
        <OnlineRuleRows idBase="customer-reschedule" keyBase="customer_reschedule" title="Customers can reschedule online" hoursAriaLabel="Hours before the appointment customers can reschedule" description="Customers can move a booking they made on Zennly to another day or time, if it isn't paid yet. They can move it up to 2 times." settings={orgSettings} saving={saving} onSave={saveOnlineRule} />
      </div>
      {rollout && (
        <RolloutCheck check={rollout} staffLabel={staffLabel} staffLabelPlural={staffLabelPlural} branchWord={branchWord} onCancel={() => setRollout(null)} onConfirm={confirmEnforce} confirming={saving === 'enforce_staff_availability'} />
      )}
    </div>
  );
};

export default BookingSettingsPanel;
