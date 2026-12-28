import { SettingsCard, SettingsRow, SettingsError } from '../Settings/SettingsKit';
import { friendlyError } from '../../../../utils/friendlyError';
import Button from 'components/ui/Button';
import TimeBoxInput from '../../../../components/ui/TimeBoxInput';
import { TimeGateContext, useTimeGate } from '../../../../hooks/useTimeGate';
import { Switch } from 'components/base/switch/switch';
import React, { useState } from 'react';
import { CONTROL } from '../../../../components/ui/control';
import { useOrg } from '../../../../contexts/OrgContext';
import { updateOrgProfileSetting } from '../../../../services/api';
import CustomSelect from '../../../../components/ui/CustomSelect';
import { CANCEL_REASON_OPTIONS } from '../../../../components/ui/ConfirmDialog';

const INTERVAL_OPTIONS = [15, 30, 60];

// Saves when focus leaves the field, not per keystroke: typing "30" would otherwise save :03 and lock the field.
const TimeSetting = ({ value, disabled, onCommit }) => {
  const [draft, setDraft] = useState(null);
  const [gap, report] = useTimeGate();
  const commit = async (e) => {
    if (e.currentTarget.contains(e.relatedTarget) || gap) return;
    if (draft && draft !== value) await onCommit(draft);
    setDraft(null);
  };
  return (
    <div onBlur={commit} onKeyDownCapture={(e) => { if (e.key === 'Enter') e.target.blur(); }}>
      <TimeGateContext.Provider value={report}>
        <TimeBoxInput className="w-36" value={draft ?? value} disabled={disabled} onChange={setDraft} />
      </TimeGateContext.Provider>
      {gap && <p role="alert" className="text-caption-1-medium text-error">Pick a time</p>}
    </div>
  );
};

const CalendarSettingsPanel = () => {
  const org = useOrg();
  const { refreshOrg, orgSettings } = org;
  const [saving, setSaving] = useState(null);
  const [error, setError] = useState(null);

  const startTime = orgSettings?.calendar_start_time || '09:00';
  const endTime = orgSettings?.calendar_end_time || '23:00';
  const intervalMinutes = [15, 30, 60].includes(orgSettings?.calendar_interval_minutes)
    ? orgSettings.calendar_interval_minutes
    : 30;
  const showFullDay = orgSettings?.calendar_show_full_day === true;
  const savedReasons = orgSettings?.cancellation_reasons?.length
    ? orgSettings.cancellation_reasons
    : CANCEL_REASON_OPTIONS;
  // Local draft so typing a label doesn't fire a save per keystroke — only
  // committed on blur/add/remove.
  const [draftReasons, setDraftReasons] = useState(savedReasons);
  const [lastSavedKey, setLastSavedKey] = useState(JSON.stringify(savedReasons));
  if (JSON.stringify(savedReasons) !== lastSavedKey) {
    setDraftReasons(savedReasons);
    setLastSavedKey(JSON.stringify(savedReasons));
  }

  const save = async (key, value) => {
    setSaving(key);
    setError(null);
    const result = await updateOrgProfileSetting(key, value);
    if (result.error) {
      setError(friendlyError(result.error, 'Failed to update setting.'));
    } else {
      await refreshOrg();
    }
    setSaving(null);
  };

  const [newReason, setNewReason] = useState('');

  const updateReasonDraft = (index, label) => {
    setDraftReasons((prev) => prev.map((r, i) => (i === index ? { ...r, label } : r)));
  };

  const commitReasons = (next) => save('cancellation_reasons', next);

  const removeReason = (index) => {
    const next = draftReasons.filter((_, i) => i !== index);
    setDraftReasons(next);
    commitReasons(next);
  };

  const addReason = () => {
    const next = [...draftReasons, { value: `reason-${Date.now()}`, label: newReason.trim() }];
    setNewReason('');
    setDraftReasons(next);
    commitReasons(next);
  };

  return (
    <div className="space-y-4">
      {error && <SettingsError onDismiss={() => setError(null)}>{error}</SettingsError>}

      <SettingsCard title="Display settings" help="How the operational calendar displays.">
        <SettingsRow title="Calendar start time" help="The first hour the Day/Week grid shows.">
          <TimeSetting value={startTime} disabled={saving === 'calendar_start_time'}
            onCommit={(v) => {
              if (parseInt(v.split(':')[0], 10) >= parseInt(endTime.split(':')[0], 10)) { setError('Start time must be before the end time.'); return undefined; }
              return save('calendar_start_time', v);
            }} />
        </SettingsRow>
        <SettingsRow title="Calendar end time" help="The last hour the Day/Week grid shows.">
          <TimeSetting value={endTime} disabled={saving === 'calendar_end_time'}
            onCommit={(v) => {
              if (parseInt(v.split(':')[0], 10) <= parseInt(startTime.split(':')[0], 10)) { setError('End time must be after the start time.'); return undefined; }
              return save('calendar_end_time', v);
            }} />
        </SettingsRow>
        <SettingsRow title="Calendar interval" help="Grid-line spacing on the hour grid.">
          <div className="w-36">
            <CustomSelect value={intervalMinutes} onChange={(v) => save('calendar_interval_minutes', Number(v))}
              options={INTERVAL_OPTIONS.map((m) => ({ value: m, label: `${m} minutes` }))} disabled={saving === 'calendar_interval_minutes'} />
          </div>
        </SettingsRow>
        <SettingsRow title="Show whole hours of a day" help={showFullDay
          ? 'The Day/Week grid shows every hour (midnight to midnight). Hours outside the start/end time above are shaded.'
          : 'The Day/Week grid only shows the hours between the start and end time above.'}>
          <Switch aria-label="Show whole hours of a day" isSelected={showFullDay} isDisabled={saving === 'calendar_show_full_day'} onChange={(v) => save('calendar_show_full_day', v)} />
        </SettingsRow>
      </SettingsCard>

      <SettingsCard title="Cancellation reasons" help="Shown when staff cancel a booking.">
        {draftReasons.map((r, i) => (
          <div key={r.value} className="flex items-center gap-2 p-3">
            <input type="text" aria-label={`Cancellation reason ${i + 1}`} value={r.label} onChange={(e) => updateReasonDraft(i, e.target.value)}
              onBlur={() => commitReasons(draftReasons)} disabled={saving === 'cancellation_reasons'} className="min-w-0 flex-1 rounded-lg bg-transparent px-2 py-1 text-body-medium text-text-primary hover:bg-background-secondary-default focus:bg-background-primary-default focus:outline-hidden focus:ring-2 focus:ring-border-button-active" />
            <Button variant="ghost" size="sm" iconOnly iconName="X" aria-label="Remove reason" onClick={() => removeReason(i)} disabled={saving === 'cancellation_reasons'} />
          </div>
        ))}
        {draftReasons.length === 0 && <p className="p-4 text-caption-1-medium text-text-secondary">No reasons configured: add at least one.</p>}
        <form className="flex gap-2 p-3" onSubmit={(e) => { e.preventDefault(); addReason(); }}>
          <input type="text" aria-label="Add reason" placeholder="Add reason" value={newReason} onChange={(e) => setNewReason(e.target.value)} className={`${CONTROL} flex-1`} />
          <Button type="submit" size="sm" disabled={!newReason.trim() || saving === 'cancellation_reasons'}>Add</Button>
        </form>
      </SettingsCard>
    </div>
  );
};

export default CalendarSettingsPanel;
