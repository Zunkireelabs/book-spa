import { friendlyError } from '../../../../utils/friendlyError';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../../../../components/AppIcon';
import Button from 'components/ui/Button';
import CustomSelect from '../../../../components/ui/CustomSelect';
import { useOrg } from '../../../../contexts/OrgContext';
import { sanitizeHtml } from '../../../../utils/sanitizeHtml';
import {
  fetchOutreachTemplates,
  upsertOutreachTemplate,
  deleteOutreachTemplate,
  fetchOutreachLayouts,
  createOutreachLayout,
  renderTemplatePreview,
} from '../../../../services/api';
import Tooltip from 'components/ui/Tooltip';

import { Textarea } from 'components/base/textarea/textarea';
const CHANNEL_OPTIONS = [
  { value: 'email', label: 'Email' },
  { value: 'sms', label: 'SMS (coming soon)', disabled: true },
  { value: 'whatsapp', label: 'WhatsApp (coming soon)', disabled: true },
];

const MERGE_FIELDS = [
  { token: '{{customer_name}}', label: 'Customer name' },
  { token: '{{org_name}}', label: 'Business name' },
];

const EMPTY_FORM = { id: null, key: '', channel: 'email', subject: '', body: '', layoutId: null, isActive: true };
const EMPTY_NEW_LAYOUT = { name: '', html: '' };

// Template list + edit form. body is plain text with {{customer_name}}
// mustache-style placeholders rendered server-side at send time (migration
// 108/109) — renderTemplatePreview() here is a client-side preview-only
// mirror of that same substitution, not what actually gets sent.
const TemplateEditorPanel = () => {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const bodyRef = useRef(null);
  const { orgId, orgName } = useOrg();
  const [layouts, setLayouts] = useState([]);
  const [showNewLayout, setShowNewLayout] = useState(false);
  const [newLayout, setNewLayout] = useState(EMPTY_NEW_LAYOUT);
  const [newLayoutSubmitting, setNewLayoutSubmitting] = useState(false);
  const [newLayoutError, setNewLayoutError] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [{ data, error: fetchError }, { data: layoutData }] = await Promise.all([
      fetchOutreachTemplates(),
      fetchOutreachLayouts(),
    ]);
    if (fetchError) {
      setError(friendlyError(fetchError, 'Failed to load templates.'));
      setLoading(false);
      return;
    }
    setTemplates((data || []).filter((t) => !t.key.startsWith('bill_ready'))); // edited in the Bill card on Rules
    setLayouts(layoutData || []);
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const selectTemplate = (template) => {
    setFormError(null);
    if (!template) {
      setForm(EMPTY_FORM);
      return;
    }
    setForm({
      id: template.id,
      key: template.key,
      channel: template.channel,
      subject: template.subject || '',
      body: template.body || '',
      layoutId: template.layout_id || null,
      isActive: template.is_active,
    });
  };

  const insertMergeField = (token) => {
    const el = bodyRef.current;
    if (!el) {
      setForm((prev) => ({ ...prev, body: `${prev.body}${token}` }));
      return;
    }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const nextBody = `${form.body.slice(0, start)}${token}${form.body.slice(end)}`;
    setForm((prev) => ({ ...prev, body: nextBody }));
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + token.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);

    if (!form.key.trim()) { setFormError('Template key is required.'); return; }
    if (!form.body.trim()) { setFormError('Template body is required.'); return; }

    setSaving(true);
    const { error: saveError } = await upsertOutreachTemplate({
      id: form.id || undefined,
      key: form.key,
      channel: form.channel,
      subject: form.subject || null,
      body: form.body,
      layoutId: form.layoutId || null,
      isActive: form.isActive,
    });
    setSaving(false);

    if (saveError) {
      setFormError(friendlyError(saveError, 'Failed to save template.'));
      return;
    }

    setForm(EMPTY_FORM);
    await loadData();
  };

  const handleDelete = async (id) => {
    setDeletingId(id);
    const { error: deleteError } = await deleteOutreachTemplate(id);
    setDeletingId(null);
    if (deleteError) {
      setError(friendlyError(deleteError, 'Failed to delete template.'));
      return;
    }
    if (form.id === id) setForm(EMPTY_FORM);
    await loadData();
  };

  const handleCreateLayout = async (e) => {
    e.preventDefault();
    setNewLayoutError(null);
    if (!newLayout.name.trim()) { setNewLayoutError('Layout name is required.'); return; }
    if (!newLayout.html.trim()) { setNewLayoutError('Layout HTML is required.'); return; }
    if (!newLayout.html.includes('{{content}}')) {
      setNewLayoutError('Layout HTML must contain a {{content}} slot.');
      return;
    }

    setNewLayoutSubmitting(true);
    const { data, error: createErr } = await createOutreachLayout({
      orgId,
      name: newLayout.name,
      html: newLayout.html,
    });
    setNewLayoutSubmitting(false);
    if (createErr) { setNewLayoutError(friendlyError(createErr, 'Failed to create layout.')); return; }

    setNewLayout(EMPTY_NEW_LAYOUT);
    setShowNewLayout(false);
    const { data: layoutData } = await fetchOutreachLayouts();
    setLayouts(layoutData || []);
    setForm((prev) => ({ ...prev, layoutId: data.id }));
  };

  const selectedLayout = layouts.find((l) => l.id === form.layoutId);
  const preview = renderTemplatePreview({ subject: form.subject, body: form.body }, 'Jane Doe', selectedLayout?.html || null, orgName);
  const layoutOptions = [
    { value: '', label: 'No layout (plain body)' },
    ...layouts
      .filter((l) => l.org_id === null)
      .map((l) => ({ value: l.id, label: `Built-in — ${l.name}` })),
    ...layouts
      .filter((l) => l.org_id !== null)
      .map((l) => ({ value: l.id, label: `Your org — ${l.name}` })),
  ];

  if (loading) {
    return (
      <div className="bg-surface rounded-spa-lg border border-border p-8 animate-pulse">
        <div className="h-4 bg-background rounded-sm w-48 mb-4" />
        <div className="space-y-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-10 bg-background rounded-sm" />)}
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
      {/* List */}
      <div className="lg:col-span-2 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="font-body font-body-semibold text-sm text-text-primary">Templates</h4>
          <Button variant="secondary" size="sm" iconName="Plus" onClick={() => selectTemplate(null)}>New</Button>
        </div>

        {error && (
          <div className="bg-error/5 border border-error/20 rounded-spa p-3 flex items-center space-x-2">
            <Icon name="AlertCircle" size={14} className="text-error shrink-0" />
            <p className="font-body text-xs text-error">{error}</p>
          </div>
        )}

        {templates.length === 0 ? (
          <div className="bg-surface rounded-spa-lg border border-border p-8 text-center">
            <Icon name="FileText" size={28} className="text-text-tertiary mx-auto mb-2" />
            <p className="font-body font-body-medium text-sm text-text-secondary">No templates yet</p>
          </div>
        ) : (
          <div className="bg-surface rounded-spa-lg border border-border overflow-hidden divide-y divide-border">
            {templates.map((t) => (
              <div
                key={t.id}
                onClick={() => selectTemplate(t)}
                className={`px-3 py-2.5 cursor-pointer spa-transition-fast flex items-center justify-between gap-2 ${
                  form.id === t.id ? 'bg-primary/5' : 'hover:bg-background/50'
                }`}
              >
                <div className="min-w-0">
                  <p className="font-body font-body-medium text-sm text-text-primary truncate">{t.key}</p>
                  <p className="font-caption text-xs text-text-tertiary">
                    {t.channel} {!t.is_active && '· inactive'}
                  </p>
                </div>
                <Button variant="ghost" size="sm" iconOnly iconName="Trash2" aria-label="Delete template" className="shrink-0" onClick={(e) => { e.stopPropagation(); handleDelete(t.id); }} disabled={deletingId === t.id} />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Editor + preview */}
      <div className="lg:col-span-3 space-y-4">
        <form onSubmit={handleSubmit} className="bg-surface rounded-spa-lg border border-border p-4 space-y-3">
          <h4 className="font-body font-body-semibold text-sm text-text-primary">
            {form.id ? 'Edit template' : 'New template'}
          </h4>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-body font-body-medium text-xs text-text-secondary mb-1.5">Key</label>
              <input
                type="text"
                value={form.key}
                onChange={(e) => setForm((prev) => ({ ...prev, key: e.target.value }))}
                placeholder="e.g. win_back_email"
                className="w-full h-10 px-3 text-sm border border-border rounded-spa bg-surface text-text-primary placeholder:text-text-secondary/50 focus:outline-hidden focus:ring-2 focus:ring-primary/30 focus:border-primary"
              />
            </div>
            <div>
              <label className="block font-body font-body-medium text-xs text-text-secondary mb-1.5">Channel</label>
              <CustomSelect
                value={form.channel}
                onChange={(v) => setForm((prev) => ({ ...prev, channel: v }))}
                options={CHANNEL_OPTIONS}
                placeholder="Select channel"
              />
            </div>
          </div>

          {form.channel === 'email' && (
            <div>
              <label className="block font-body font-body-medium text-xs text-text-secondary mb-1.5">Layout</label>
              <CustomSelect
                value={form.layoutId || ''}
                onChange={(v) => setForm((prev) => ({ ...prev, layoutId: v || null }))}
                options={layoutOptions}
                placeholder="Select layout"
              />
              <div className="mt-2">
                {!showNewLayout ? (
                  <Button variant="ghost" size="sm" iconName="Plus" onClick={() => setShowNewLayout(true)}>Can't find a style you like? Paste your own layout</Button>
                ) : (
                  <div className="bg-background border border-border rounded-spa p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h4 className="font-heading font-heading-semibold text-xs text-text-primary">New layout</h4>
                      <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label="Close" onClick={() => { setShowNewLayout(false); setNewLayout(EMPTY_NEW_LAYOUT); setNewLayoutError(null); }} />
                    </div>
                    <input
                      type="text"
                      value={newLayout.name}
                      onChange={(e) => setNewLayout((p) => ({ ...p, name: e.target.value }))}
                      placeholder="Layout name, e.g. Autumn Promo"
                      className="w-full h-9 px-2.5 text-xs border border-border rounded-spa bg-surface text-text-primary placeholder:text-text-secondary/50 focus:outline-hidden focus:ring-2 focus:ring-primary/30 focus:border-primary"
                    />
                    <Textarea value={newLayout.html ?? ''} onChange={(v) => setNewLayout((p) => ({ ...p, html: v }))} rows={6} placeholder="Paste your HTML here — must include a {{content}} placeholder where the template body goes." />
                    {newLayoutError && (
                      <p className="font-caption text-xs text-error">{newLayoutError}</p>
                    )}
                    <div className="flex justify-end">
                      <Button variant="primary" size="sm" onClick={handleCreateLayout} loading={newLayoutSubmitting}>Save layout</Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div>
            <label className="block font-body font-body-medium text-xs text-text-secondary mb-1.5">Subject (email only)</label>
            <input
              type="text"
              value={form.subject}
              onChange={(e) => setForm((prev) => ({ ...prev, subject: e.target.value }))}
              placeholder={`We miss you at ${orgName || 'our business'}!`}
              className="w-full h-10 px-3 text-sm border border-border rounded-spa bg-surface text-text-primary placeholder:text-text-secondary/50 focus:outline-hidden focus:ring-2 focus:ring-primary/30 focus:border-primary"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block font-body font-body-medium text-xs text-text-secondary">Body</label>
              <div className="flex items-center gap-1.5">
                {MERGE_FIELDS.map((f) => (
                  <Tooltip key={f.token} label={`Insert ${f.label}`} className="contents"><Button variant="secondary" size="xs" iconName="Plus" onClick={() => insertMergeField(f.token)}>{f.token}</Button></Tooltip>
                ))}
              </div>
            </div>
            <Textarea ref={bodyRef} value={form.body ?? ''} onChange={(v) => setForm((prev) => ({ ...prev, body: v }))} rows={6} placeholder="Hi {{customer_name}}, it's been a while..." />
          </div>

          <label className="inline-flex items-center space-x-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => setForm((prev) => ({ ...prev, isActive: e.target.checked }))}
              className="rounded-sm border-border text-primary focus:ring-primary/30"
            />
            <span className="font-body text-xs text-text-secondary">Active</span>
          </label>

          {formError && (
            <div className="bg-error/5 border border-error/20 rounded-spa px-3 py-2 flex items-start space-x-2">
              <Icon name="AlertCircle" size={14} className="text-error shrink-0 mt-0.5" />
              <p className="font-body text-xs text-error">{formError}</p>
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            {form.id && (
              <Button variant="secondary" onClick={() => selectTemplate(null)}>Cancel</Button>
            )}
            <Button type="submit" variant="primary" loading={saving}>{form.id ? 'Save changes' : 'Create template'}</Button>
          </div>
        </form>

        {/* Live preview */}
        <div className="bg-background rounded-spa-lg border border-border p-4">
          <h4 className="font-body font-body-medium text-xs text-text-secondary mb-2 uppercase tracking-wide">Preview</h4>
          <div className="bg-surface rounded-spa border border-border p-3 space-y-1.5">
            {form.channel === 'email' && preview.subject && (
              <p className="font-body font-body-semibold text-sm text-text-primary">{preview.subject}</p>
            )}
            {preview.body ? (
              <div
                className="text-sm text-text-secondary"
                dangerouslySetInnerHTML={{ __html: sanitizeHtml(preview.body) }}
              />
            ) : (
              <p className="font-body text-sm text-text-secondary">Preview will appear here as you type.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default TemplateEditorPanel;
