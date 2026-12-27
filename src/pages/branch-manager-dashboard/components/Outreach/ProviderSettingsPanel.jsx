import { friendlyError } from '../../../../utils/friendlyError';
import React, { useCallback, useEffect, useState } from 'react';
import Icon from '../../../../components/AppIcon';
import Button from 'components/ui/Button';
import { Field, TextInput, InlineError } from '../../../../components/ui/PanelFormKit';
import { Skeleton } from 'components/base/skeleton/skeleton';
import { ErrorBlock } from '../Area/listKit';
import { fetchOutreachProviderConfig, upsertOutreachProviderConfig } from '../../../../services/api';

// Admin-only. Email channel only for Phase 1 — outreach_provider_config has
// no columns for secrets (migration-106); the Resend API key lives in Edge
// Function environment variables and is never entered here.
const ProviderSettingsPanel = () => {
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [fromAddress, setFromAddress] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [saved, setSaved] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: fetchError } = await fetchOutreachProviderConfig();
    if (fetchError) {
      setError(friendlyError(fetchError, 'Failed to load provider configuration.'));
      setLoading(false);
      return;
    }
    const emailConfig = (data || []).find((c) => c.channel === 'email') || null;
    setConfig(emailConfig);
    setFromAddress(emailConfig?.from_address || '');
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaveError(null);
    setSaved(false);

    if (!fromAddress.trim()) {
      setSaveError('From address is required.');
      return;
    }

    setSaving(true);
    const { error: upsertError } = await upsertOutreachProviderConfig({
      id: config?.id,
      channel: 'email',
      provider: config?.provider || 'resend',
      fromAddress: fromAddress.trim(),
      settings: config?.settings || {},
    });
    setSaving(false);

    if (upsertError) {
      setSaveError(friendlyError(upsertError, 'Failed to save provider configuration.'));
      return;
    }

    setSaved(true);
    await loadData();
  };

  if (loading) {
    return (
      <div className="max-w-xl space-y-4">
        {[0, 1].map((i) => <Skeleton key={i} className="h-14 w-full" />)}
      </div>
    );
  }

  if (error) return <ErrorBlock error={error} onRetry={loadData} />;

  return (
    <form onSubmit={handleSubmit} className="max-w-xl space-y-4">
      <div>
        <h3 className="text-headline-medium text-text-primary">Email provider</h3>
        <p className="mt-0.5 text-body-regular text-text-secondary">Non-secret settings only — Resend via Edge Functions.</p>
      </div>

      <Field label="Provider" id="outreach-provider">
        <TextInput id="outreach-provider" value={config?.provider || 'resend'} disabled readOnly />
      </Field>

      <Field label="From address" id="outreach-from">
        <TextInput id="outreach-from" type="email" value={fromAddress} onChange={(e) => setFromAddress(e.target.value)} placeholder="noreply@yourspa.com" />
      </Field>

      <p className="flex items-start gap-2 text-caption-1-medium text-text-secondary">
        <Icon name="Lock" size={14} className="mt-px shrink-0 text-foreground-icon-secondary" />
        The provider API key is configured server-side in Edge Function secrets and is never entered or stored here.
      </p>

      <InlineError message={saveError} />

      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" loading={saving}>Save changes</Button>
        {saved && !saveError && <span role="status" className="text-caption-1-medium text-success">Saved.</span>}
      </div>
    </form>
  );
};

export default ProviderSettingsPanel;
