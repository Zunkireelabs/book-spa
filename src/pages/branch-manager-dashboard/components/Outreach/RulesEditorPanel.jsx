import { friendlyError } from '../../../../utils/friendlyError';
import React, { useCallback, useEffect, useState } from 'react';
import Button from 'components/ui/Button';
import { Switch } from 'components/base/switch/switch';
import CustomSelect from '../../../../components/ui/CustomSelect';
import { Field, NumberInput, InlineError } from '../../../../components/ui/PanelFormKit';
import { Skeleton } from 'components/base/skeleton/skeleton';
import { ErrorBlock } from '../Area/listKit';
import { settingsCard } from '../Settings/SettingsKit';
import BillMessageCard from './BillMessageCard';
import MessageRow from './MessageRow';
import {
  fetchOutreachRules,
  fetchOutreachTemplates,
  createOutreachRule,
  updateOutreachRule,
  toggleOutreachRule,
} from '../../../../services/api';

// All 5 Phase-2-ready trigger types render generically — only win_back and
// review_request are actually meaningful in Phase 1 (their numeric params
// are the ones that matter), but the other three slot in without any UI
// change once their scan jobs ship.
const TRIGGER_TYPES = [
  { key: 'win_back', label: 'Win-back', description: 'Re-engage customers who haven’t booked in a while.' },
  { key: 'review_request', label: 'Review request', description: 'Ask for a review after a completed booking.' },
  { key: 'renewal_reminder', label: 'Renewal reminder', description: 'Remind customers before a membership/package renews.' },
  { key: 'birthday', label: 'Birthday', description: 'Send a birthday greeting/offer.' },
  { key: 'rebooking', label: 'Rebooking', description: 'Nudge customers to rebook after a regular interval.' },
];

const CHANNEL_OPTIONS = [
  { value: 'email', label: 'Email' },
  { value: 'sms', label: 'SMS (coming soon)', disabled: true },
  { value: 'whatsapp', label: 'WhatsApp (coming soon)', disabled: true },
];

const SEND_MODE_OPTIONS = [
  { value: 'review', label: 'Review before sending' },
  { value: 'auto', label: 'Send automatically' },
];

// Trigger-specific numeric params — each rule only shows the ones relevant
// to its trigger_type, but the field itself is generic so Phase 2 triggers
// don't need new UI.
const TRIGGER_PARAM_FIELDS = {
  win_back: [{ key: 'lapsedDays', dbKey: 'lapsed_days', label: 'Lapsed days', hint: 'Days since last booking before this fires.' }],
  review_request: [{ key: 'reviewDelayHours', dbKey: 'review_delay_hours', label: 'Delay (hours)', hint: 'Hours after completion before requesting a review.' }],
  renewal_reminder: [{ key: 'renewalDaysBefore', dbKey: 'renewal_days_before', label: 'Days before renewal', hint: 'How many days ahead of renewal to send.' }],
  birthday: [{ key: 'birthdayLeadDays', dbKey: 'birthday_lead_days', label: 'Lead days', hint: 'Days before the birthday to send.' }],
  rebooking: [{ key: 'rebookingIntervalDays', dbKey: 'rebooking_interval_days', label: 'Interval (days)', hint: 'Days between visits before nudging to rebook.' }],
};

function buildRuleRow(triggerType, existingRule, templates) {
  const compatibleTemplate = templates.find((t) => t.channel === (existingRule?.channel || 'email') && !t.key.startsWith('bill_ready'));
  return {
    id: existingRule?.id || null,
    triggerType,
    enabled: existingRule?.enabled ?? false,
    channel: existingRule?.channel || 'email',
    templateId: existingRule?.template_id || compatibleTemplate?.id || '',
    sendMode: existingRule?.send_mode || 'review',
    lapsedDays: existingRule?.lapsed_days ?? '',
    reviewDelayHours: existingRule?.review_delay_hours ?? 24,
    renewalDaysBefore: existingRule?.renewal_days_before ?? '',
    rebookingIntervalDays: existingRule?.rebooking_interval_days ?? '',
    birthdayLeadDays: existingRule?.birthday_lead_days ?? '',
  };
}

// One row per trigger type (Phase 1 enforces at most one rule per trigger
// type per org via a DB unique constraint) — rows without a saved rule yet
// render as an editable draft that calls createOutreachRule() on first save.
const RulesEditorPanel = () => {
  const [rules, setRules] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [savingKey, setSavingKey] = useState(null);
  const [rowErrors, setRowErrors] = useState({});
  const [drafts, setDrafts] = useState({});
  const [openKey, setOpenKey] = useState(null); // one form open at a time
  const toggleOpen = (key) => setOpenKey((k) => (k === key ? null : key));

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [rulesRes, templatesRes] = await Promise.all([fetchOutreachRules(), fetchOutreachTemplates()]);
    if (rulesRes.error) {
      setError(friendlyError(rulesRes.error, 'Failed to load outreach rules.'));
      setLoading(false);
      return;
    }
    setRules(rulesRes.data || []);
    setTemplates((templatesRes.data || []).filter((t) => t.is_active));
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const getRow = (triggerType) => {
    if (drafts[triggerType]) return drafts[triggerType];
    const existing = rules.find((r) => r.trigger_type === triggerType);
    return buildRuleRow(triggerType, existing, templates);
  };

  const setRow = (triggerType, patch) => {
    setDrafts((prev) => ({ ...prev, [triggerType]: { ...getRow(triggerType), ...patch } }));
  };

  // bill_ready* wording belongs to the Bill card, not to a rule
  const templatesForChannel = (channel) => templates.filter((t) => t.channel === channel && !t.key.startsWith('bill_ready'));

  const handleSave = async (triggerType) => {
    const row = getRow(triggerType);
    setRowErrors((prev) => ({ ...prev, [triggerType]: null }));

    if (!row.templateId) {
      setRowErrors((prev) => ({ ...prev, [triggerType]: 'Select a template before saving.' }));
      return;
    }

    setSavingKey(triggerType);
    const paramFields = TRIGGER_PARAM_FIELDS[triggerType] || [];
    const payload = {
      channel: row.channel,
      templateId: row.templateId,
      sendMode: row.sendMode,
      enabled: row.enabled,
    };
    paramFields.forEach((f) => {
      payload[f.key] = row[f.key] === '' ? null : Number(row[f.key]);
    });

    const existing = rules.find((r) => r.trigger_type === triggerType);
    const { data, error: saveError } = existing
      ? await updateOutreachRule(existing.id, payload)
      : await createOutreachRule({ triggerType, ...payload });

    setSavingKey(null);

    if (saveError) {
      setRowErrors((prev) => ({ ...prev, [triggerType]: friendlyError(saveError, 'Failed to save rule.') }));
      return;
    }

    setDrafts((prev) => {
      const next = { ...prev };
      delete next[triggerType];
      return next;
    });
    void data;
    await loadData();
  };

  const handleToggle = async (triggerType) => {
    const existing = rules.find((r) => r.trigger_type === triggerType);
    if (!existing) {
      // No saved rule yet — just flip the draft's enabled flag locally.
      setRow(triggerType, { enabled: !getRow(triggerType).enabled });
      setOpenKey(triggerType); // it only counts once created, so show the form
      return;
    }
    setSavingKey(`toggle-${triggerType}`);
    const { error: toggleError } = await toggleOutreachRule(existing.id, !existing.enabled);
    setSavingKey(null);
    if (toggleError) {
      setRowErrors((prev) => ({ ...prev, [triggerType]: friendlyError(toggleError, 'Failed to toggle rule.') }));
      return;
    }
    await loadData();
  };

  if (loading) return <Skeleton className="h-96 w-full max-w-4xl" />;

  if (error) return <ErrorBlock error={error} onRetry={loadData} />;

  return (
    <div className={`max-w-4xl ${settingsCard} divide-y divide-separator-border`}>
      <BillMessageCard open={openKey === 'bill'} onToggleOpen={() => toggleOpen('bill')} />
      {TRIGGER_TYPES.map((trigger) => {
        const row = getRow(trigger.key);
        const paramFields = TRIGGER_PARAM_FIELDS[trigger.key] || [];
        const isSaving = savingKey === trigger.key || savingKey === `toggle-${trigger.key}`;
        const hasSavedRule = rules.some((r) => r.trigger_type === trigger.key);
        const channelTemplates = templatesForChannel(row.channel);
        const status = drafts[trigger.key] ? 'Not saved yet' : !hasSavedRule ? 'Not set up' : SEND_MODE_OPTIONS.find((o) => o.value === row.sendMode)?.label;

        return (
          <MessageRow
            key={trigger.key}
            title={trigger.label}
            help={trigger.description}
            status={status}
            open={openKey === trigger.key || !!rowErrors[trigger.key]}
            onToggleOpen={() => { setRowErrors((prev) => ({ ...prev, [trigger.key]: null })); toggleOpen(trigger.key); }}
            control={(
              <Switch
                aria-label={`${trigger.label} on or off`}
                isSelected={!!row.enabled}
                onChange={() => handleToggle(trigger.key)}
                isDisabled={isSaving}
                className="shrink-0"
              />
            )}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Channel">
                <CustomSelect
                  value={row.channel}
                  onChange={(v) => setRow(trigger.key, { channel: v, templateId: '' })}
                  options={CHANNEL_OPTIONS}
                  placeholder="Select channel"
                />
              </Field>
              <Field label="Template" hint={channelTemplates.length === 0 ? 'Create one in the Templates tab first.' : undefined}>
                <CustomSelect
                  value={row.templateId}
                  onChange={(v) => setRow(trigger.key, { templateId: v })}
                  options={channelTemplates.map((t) => ({ value: t.id, label: t.key }))}
                  placeholder={channelTemplates.length === 0 ? 'No templates yet' : 'Select template'}
                  disabled={channelTemplates.length === 0}
                />
              </Field>
              <Field label="Send mode">
                <CustomSelect
                  value={row.sendMode}
                  onChange={(v) => setRow(trigger.key, { sendMode: v })}
                  options={SEND_MODE_OPTIONS}
                  placeholder="Select send mode"
                />
              </Field>
              {paramFields.map((f) => (
                <Field key={f.key} label={f.label} hint={f.hint}>
                  <NumberInput
                    aria-label={f.label}
                    min="0"
                    value={row[f.key]}
                    onChange={(e) => setRow(trigger.key, { [f.key]: e.target.value })}
                  />
                </Field>
              ))}
            </div>

            <InlineError message={rowErrors[trigger.key]} />

            <Button variant="primary" onClick={() => handleSave(trigger.key)} disabled={isSaving} loading={savingKey === trigger.key}>{hasSavedRule ? 'Save changes' : 'Create rule'}</Button>
          </MessageRow>
        );
      })}
    </div>
  );
};

export default RulesEditorPanel;
