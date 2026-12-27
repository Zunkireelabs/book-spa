import { friendlyError } from '../../../../utils/friendlyError';
import React, { useCallback, useEffect, useState } from 'react';
import Button from 'components/ui/Button';
import {
  fetchOutreachReviewQueue,
  approveOutreachMessage,
  cancelOutreachMessage,
  bulkApproveOutreach,
} from '../../../../services/api';
import { htmlToText } from '../../../../utils/htmlToText';
import { formatStampNow } from '../../../../utils/clockTime';

import { Textarea } from 'components/base/textarea/textarea';
import { Checkbox } from 'components/base/checkbox/checkbox';
import { TextInput, InlineError } from '../../../../components/ui/PanelFormKit';
import { Skeleton } from 'components/base/skeleton/skeleton';
import { ListTotal, StatusPill, EmptyBlock, ErrorBlock } from '../Area/listKit';

const ROW_STATUS = {
  review: { label: 'Review', dot: 'var(--color-warning)', pill: 'bg-warning/10 text-warning' },
  edited: { label: 'Edited', dot: 'var(--color-primary)', pill: 'bg-primary/10 text-primary' },
};

function formatDateTime(d) {
  if (!d) return '—';
  return formatStampNow(d);
}

// Edits made with "Done editing" are kept client-side (the API only takes edits as part of an approval:
// approveOutreachMessage(id, { subject, body })), in sessionStorage so they survive switching tabs, and are sent with the approval.
const DRAFTS_KEY = 'zennly.outreach.reviewDrafts';
const readDrafts = () => { try { return JSON.parse(sessionStorage.getItem(DRAFTS_KEY)) || {}; } catch { return {}; } };
const writeDrafts = (d) => { try { sessionStorage.setItem(DRAFTS_KEY, JSON.stringify(d)); } catch { /* storage unavailable */ } };

const ReviewQueuePanel = () => {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [editDraft, setEditDraft] = useState({ subject: '', body: '' });
  const [drafts, setDrafts] = useState(readDrafts);
  const [actionId, setActionId] = useState(null);
  const [bulkActing, setBulkActing] = useState(false);
  const [actionError, setActionError] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: fetchError } = await fetchOutreachReviewQueue();
    if (fetchError) {
      setError(friendlyError(fetchError, 'Failed to load the review queue.'));
      setLoading(false);
      return;
    }
    setMessages(data || []);
    setSelectedIds([]);
    // Drop drafts for messages that have left the queue.
    setDrafts((prev) => {
      const ids = new Set((data || []).map((m) => m.id));
      const next = Object.fromEntries(Object.entries(prev).filter(([id]) => ids.has(id)));
      writeDrafts(next);
      return next;
    });
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const toggleSelect = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    setSelectedIds((prev) => (prev.length === messages.length ? [] : messages.map((m) => m.id)));
  };

  // What the row currently says: the saved draft if there is one, else the queued message.
  const contentOf = (m) => drafts[m.id] || { subject: m.subject || '', body: m.body || '' };

  const startEdit = (message) => {
    setEditingId(message.id);
    setEditDraft(contentOf(message));
  };

  // "Done editing": keep the edit as a draft (or drop it if it is back to the original).
  const finishEdit = (message) => {
    const changed = editDraft.subject !== (message.subject || '') || editDraft.body !== (message.body || '');
    setDrafts((prev) => {
      const next = { ...prev };
      if (changed) next[message.id] = { subject: editDraft.subject, body: editDraft.body };
      else delete next[message.id];
      writeDrafts(next);
      return next;
    });
    setEditingId(null);
  };

  const discardDraft = (id) => {
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      writeDrafts(next);
      return next;
    });
  };

  const handleApprove = async (id) => {
    setActionError(null);
    setActionId(id);
    // If this row is currently being edited, pass the draft subject/body
    // through so the edited content is what actually gets sent, not the
    // original queued content.
    const overrides = editingId === id ? { subject: editDraft.subject, body: editDraft.body } : (drafts[id] || {});
    const { error: approveError } = await approveOutreachMessage(id, overrides);
    setActionId(null);
    if (approveError) {
      setActionError(friendlyError(approveError, 'Failed to approve message.'));
      return;
    }
    if (editingId === id) setEditingId(null);
    discardDraft(id);
    await loadData();
  };

  const handleCancel = async (id) => {
    setActionError(null);
    setActionId(id);
    const { error: cancelError } = await cancelOutreachMessage(id);
    setActionId(null);
    if (cancelError) {
      setActionError(friendlyError(cancelError, 'Failed to cancel message.'));
      return;
    }
    if (editingId === id) setEditingId(null);
    discardDraft(id);
    await loadData();
  };

  const handleBulkApprove = async () => {
    if (selectedIds.length === 0) return;
    setActionError(null);
    setBulkActing(true);
    // The bulk RPC takes no edits, so selected messages that have a saved draft are approved one by one with their edits.
    const edited = selectedIds.filter((id) => drafts[id]);
    const plain = selectedIds.filter((id) => !drafts[id]);
    let bulkError = null;
    for (const id of edited) {
      const { error: e } = await approveOutreachMessage(id, drafts[id]);
      if (e) { bulkError = e; break; }
      discardDraft(id);
    }
    if (!bulkError && plain.length > 0) ({ error: bulkError } = await bulkApproveOutreach(plain));
    setBulkActing(false);
    if (bulkError) {
      setActionError(friendlyError(bulkError, 'Failed to bulk-approve messages.'));
      return;
    }
    await loadData();
  };

  if (loading) {
    return (
      <div className="space-y-4">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full" />)}
      </div>
    );
  }

  if (error) return <ErrorBlock error={error} onRetry={loadData} />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2.5">
        <ListTotal count={messages.length} noun="awaiting review" />
        {messages.length > 0 && (
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={toggleSelectAll}>{selectedIds.length === messages.length ? 'Deselect all' : 'Select all'}</Button>
            <Button variant="primary" onClick={handleBulkApprove} loading={bulkActing} disabled={selectedIds.length === 0}>Approve selected ({selectedIds.length})</Button>
          </div>
        )}
      </div>

      <InlineError message={actionError} />

      {messages.length === 0 ? (
        <EmptyBlock icon="ClipboardCheck" title="Nothing waiting for review" hint="Messages queued in review mode will show up here." />
      ) : (
        <ul className="divide-y divide-separator-border border-t border-separator-border">
          {messages.map((m) => {
            const isEditing = editingId === m.id;
            const isActing = actionId === m.id;
            const name = m.customer?.full_name || 'Unknown customer';
            return (
              <li key={m.id} className="flex items-start gap-3 py-4">
                <Checkbox className="mt-0.5" aria-label={`Select message to ${name}`} isSelected={selectedIds.includes(m.id)} onChange={() => toggleSelect(m.id)} />
                <div className="flex-1 min-w-0 space-y-3">
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div>
                      <p className="text-body-medium text-text-primary">{name}</p>
                      <p className="text-caption-1-regular text-text-secondary">
                        {m.rule?.trigger_type || 'manual'} · {m.channel} · {formatDateTime(m.created_at)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {drafts[m.id] && <StatusPill status="edited" config={ROW_STATUS} />}
                      <StatusPill status="review" config={ROW_STATUS} />
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="space-y-2">
                      {m.channel === 'email' && (
                        <TextInput aria-label="Subject" value={editDraft.subject} onChange={(e) => setEditDraft((prev) => ({ ...prev, subject: e.target.value }))} />
                      )}
                      <Textarea aria-label="Message body" value={editDraft.body ?? ''} onChange={(v) => setEditDraft((prev) => ({ ...prev, body: v }))} rows={4} />
                      <Button variant="ghost" size="sm" onClick={() => setEditingId(null)}>Close without saving changes</Button>
                    </div>
                  ) : (
                    <div>
                      {contentOf(m).subject && <p className="text-body-medium text-text-primary mb-1">{contentOf(m).subject}</p>}
                      <p className="text-body-regular text-text-secondary whitespace-pre-wrap">{htmlToText(contentOf(m).body)}</p>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" size="sm" iconName="Pencil" onClick={() => (isEditing ? finishEdit(m) : startEdit(m))}>{isEditing ? 'Done editing' : 'Edit'}</Button>
                    <Button variant="secondary" size="sm" iconName="Check" onClick={() => handleApprove(m.id)} disabled={isActing}>Approve</Button>
                    <Button variant="secondary" size="sm" iconName="X" onClick={() => handleCancel(m.id)} disabled={isActing}>Cancel</Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default ReviewQueuePanel;
