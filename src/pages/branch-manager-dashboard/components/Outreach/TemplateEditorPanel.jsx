import { friendlyError } from '../../../../utils/friendlyError';
import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { Checkbox } from 'components/base/checkbox/checkbox';
import { Field, TextInput, InlineError } from '../../../../components/ui/PanelFormKit';
import { Skeleton } from 'components/base/skeleton/skeleton';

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
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Skeleton className="h-96 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return (
    <div className={`grid grid-cols-1 items-start gap-6 ${templates.length > 0 ? 'lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)_minmax(0,1fr)]' : 'lg:grid-cols-2'}`}>
      {error && <div className="col-span-full"><InlineError message={error} /></div>}

      {/* List: only once there is something in it */}
      {templates.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-headline-medium text-text-primary">Your templates</h3>
          <ul className="space-y-1">
            {templates.map((t) => (
              <li
                key={t.id}
                className={`flex items-center gap-2 rounded-2lg pr-2 spa-transition-fast ${
                  form.id === t.id ? 'bg-accent-50' : 'hover:bg-dropdown-item-hover-background'
                }`}
              >
                <button type="button" aria-pressed={form.id === t.id} onClick={() => selectTemplate(t)} className="flex-1 min-w-0 rounded-2lg px-3 py-2.5 text-left">
                  <span className="block truncate text-body-medium text-text-primary">{t.key}</span>
                  <span className="block text-caption-1-regular text-text-secondary">{t.channel}{!t.is_active && ' · Inactive'}</span>
                </button>
                <Button variant="ghost" size="sm" iconOnly iconName="Trash2" aria-label={`Delete template ${t.key}`} className="shrink-0" onClick={() => handleDelete(t.id)} disabled={deletingId === t.id} />
              </li>
            ))}
          </ul>
          {/* While editing, this is the way back to an empty form; otherwise the form is already a new one. */}
          {form.id && <Button variant="secondary" iconName="Plus" onClick={() => selectTemplate(null)}>New template</Button>}
        </div>
      )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <h3 className="text-headline-medium text-text-primary">{form.id ? 'Edit template' : 'New template'}</h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Key" id="tpl-key">
              <TextInput id="tpl-key" value={form.key} onChange={(e) => setForm((prev) => ({ ...prev, key: e.target.value }))} placeholder="e.g. win_back_email" />
            </Field>
            <Field label="Channel">
              <CustomSelect
                value={form.channel}
                onChange={(v) => setForm((prev) => ({ ...prev, channel: v }))}
                options={CHANNEL_OPTIONS}
                placeholder="Select channel"
              />
            </Field>
          </div>

          {form.channel === 'email' && (
            <Field label="Layout" labelExtra={!showNewLayout && <Button variant="ghost" size="xs" iconName="Plus" onClick={() => setShowNewLayout(true)}>Paste your own</Button>}>
              <CustomSelect
                value={form.layoutId || ''}
                onChange={(v) => setForm((prev) => ({ ...prev, layoutId: v || null }))}
                options={layoutOptions}
                placeholder="Select layout"
              />
              {showNewLayout && (
                  <div className="mt-2 rounded-2xl bg-background-secondary-default p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-body-medium text-text-primary">New layout</h4>
                      <Button variant="ghost" size="sm" iconOnly iconName="X" aria-label="Close" onClick={() => { setShowNewLayout(false); setNewLayout(EMPTY_NEW_LAYOUT); setNewLayoutError(null); }} />
                    </div>
                    <TextInput aria-label="Layout name" value={newLayout.name} onChange={(e) => setNewLayout((p) => ({ ...p, name: e.target.value }))} placeholder="Layout name, e.g. Autumn Promo" />
                    <Textarea aria-label="Layout HTML" value={newLayout.html ?? ''} onChange={(v) => setNewLayout((p) => ({ ...p, html: v }))} rows={6} placeholder="Paste your HTML here — must include a {{content}} placeholder where the template body goes." />
                    <InlineError message={newLayoutError} />
                    <div className="flex justify-end">
                      <Button variant="secondary" onClick={handleCreateLayout} loading={newLayoutSubmitting}>Save layout</Button>
                    </div>
                  </div>
              )}
            </Field>
          )}

          <Field label="Subject (email only)" id="tpl-subject">
            <TextInput id="tpl-subject" value={form.subject} onChange={(e) => setForm((prev) => ({ ...prev, subject: e.target.value }))} placeholder={`We miss you at ${orgName || 'our business'}!`} />
          </Field>

          <Field label="Body">
            <Textarea ref={bodyRef} aria-label="Body" value={form.body ?? ''} onChange={(v) => setForm((prev) => ({ ...prev, body: v }))} rows={6} placeholder="Hi {{customer_name}}, it's been a while..." />
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-caption-1-medium text-text-secondary">
              <span>Insert:</span>
              {MERGE_FIELDS.map((f) => (
                <Tooltip key={f.token} label={`Insert ${f.token}`} className="contents"><Button variant="secondary" size="xs" onClick={() => insertMergeField(f.token)}>{f.label}</Button></Tooltip>
              ))}
            </div>
          </Field>

          <InlineError message={formError} />

          <div className="flex flex-wrap items-center gap-2">
            <Checkbox className="mr-auto" isSelected={form.isActive} onChange={(v) => setForm((prev) => ({ ...prev, isActive: v }))}>Active</Checkbox>
            {form.id && (
              <Button variant="secondary" onClick={() => selectTemplate(null)}>Cancel</Button>
            )}
            <Button type="submit" variant="primary" loading={saving}>{form.id ? 'Save changes' : 'Create template'}</Button>
          </div>
        </form>

        {/* Live preview */}
        <section aria-label="Preview" className="min-w-0 lg:last:col-start-2 xl:last:col-start-auto rounded-2xl bg-background-secondary-default p-4 space-y-2">
          <h3 className="text-body-medium text-text-secondary">Preview</h3>
          {form.channel === 'email' && preview.subject && (
            <p className="text-body-medium text-text-primary">{preview.subject}</p>
          )}
          {preview.body ? (
            <div
              className="text-body-regular text-text-secondary"
              dangerouslySetInnerHTML={{ __html: sanitizeHtml(preview.body) }}
            />
          ) : (
            <p className="text-body-regular text-text-tertiary">Preview will appear here as you type.</p>
          )}
        </section>
    </div>
  );
};

export default TemplateEditorPanel;
