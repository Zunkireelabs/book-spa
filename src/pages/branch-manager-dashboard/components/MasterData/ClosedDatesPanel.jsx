import { nepalToday } from '../../../../utils/nepalTime';
import Button from 'components/ui/Button';
import { friendlyError } from '../../../../utils/friendlyError';
import React, { useState, useEffect, useCallback } from 'react';
import Icon from '../../../../components/AppIcon';
import { useOrg } from '../../../../contexts/OrgContext';
import {
  fetchClosedDateRanges,
  createClosedDateRange,
  deleteClosedDateRange,
} from '../../../../services/api';
import Tooltip from 'components/ui/Tooltip';
import ModalShell from '../../../../components/ui/ModalShell';

import { Textarea } from 'components/base/textarea/textarea';
function toLocalISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatRangeLabel(startDate, endDate) {
  const start = new Date(startDate + 'T00:00:00');
  const startLabel = start.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  if (startDate === endDate) return startLabel;
  const end = new Date(endDate + 'T00:00:00');
  const endLabel = end.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  return `${startLabel} – ${endLabel}`;
}

// "Closed dates" — a dedicated per-branch business-closure list (public holidays,
// maintenance days, etc.), built on top of the Calendar's existing whole-location
// manual-block primitive. See fetchClosedDateRanges/createClosedDateRange in api.js
// for how a range maps onto manual_blocks' recurrence columns — no new table.
const ClosedDatesPanel = ({ branchId }) => {
  const { orgId } = useOrg();

  const [ranges, setRanges] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);
  const [removingId, setRemovingId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: fetchErr } = await fetchClosedDateRanges(branchId);
    if (fetchErr) setError(friendlyError(fetchErr, 'Failed to load closed dates.'));
    else setRanges(data || []);
    setLoading(false);
  }, [branchId]);

  useEffect(() => { load(); }, [load]);

  const openAddModal = () => {
    const today = nepalToday();
    setEditingId(null);
    setStartDate(today);
    setEndDate(today);
    setDescription('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (range) => {
    setEditingId(range.blockId);
    setStartDate(range.startDate);
    setEndDate(range.endDate);
    setDescription(range.description || '');
    setFormError(null);
    setModalOpen(true);
  };

  const closeModal = () => { if (!saving) setModalOpen(false); };

  const handleSave = async () => {
    if (!startDate) { setFormError('Start date is required.'); return; }
    if (endDate < startDate) { setFormError('End date must be on or after the start date.'); return; }
    if (!description.trim()) { setFormError('Description is required.'); return; }

    setSaving(true);
    setFormError(null);

    // No in-place edit for a block's recurrence span — editing a range deletes the old
    // entry and creates a fresh one with the new dates (see api.js's deleteClosedDateRange
    // comment for why).
    if (editingId) {
      const { error: delErr } = await deleteClosedDateRange(editingId);
      if (delErr) { setFormError(friendlyError(delErr, 'Failed to update closed date.')); setSaving(false); return; }
    }

    const { error: createErr } = await createClosedDateRange({
      orgId, branchId, startDate, endDate, description: description.trim(),
    });
    if (createErr) {
      setFormError(friendlyError(createErr, 'Failed to save closed date.'));
      setSaving(false);
      return;
    }

    setSaving(false);
    setModalOpen(false);
    load();
  };

  const handleDelete = async (range) => {
    if (!window.confirm(`Remove the closed date for ${formatRangeLabel(range.startDate, range.endDate)}?`)) return;
    setRemovingId(range.blockId);
    // Let the fade-out play before the row actually leaves the list.
    setTimeout(async () => {
      const { error: delErr } = await deleteClosedDateRange(range.blockId);
      if (delErr) {
        setError(friendlyError(delErr, 'Failed to remove closed date.'));
        setRemovingId(null);
        return;
      }
      setRanges(prev => prev.filter(r => r.blockId !== range.blockId));
      setRemovingId(null);
    }, 180);
  };

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          {/* No heading: the AreaPage title is already "Closed Dates". */}
          <p className="font-body text-sm text-text-secondary max-w-xl">
            List the dates your business is closed for public holidays, maintenance, or any other reason.
            Customers won't be able to place online bookings during these dates.
          </p>
        </div>
        <Button iconName="Plus" onClick={openAddModal}>Add closed date</Button>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-sm animate-fade-in">
          <Icon name="AlertCircle" size={16} className="shrink-0" />
          <span>{error}</span>
          <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label="Dismiss" onClick={() => setError(null)} className="ml-auto shrink-0" />
        </div>
      )}

      <div className="flex items-start gap-2.5 p-3 bg-background border border-border rounded-spa">
        <Icon name="Info" size={15} className="text-text-secondary shrink-0 mt-0.5" />
        <p className="font-body text-xs text-text-secondary">Online bookings can't be placed during closed dates.</p>
      </div>

      <div className="space-y-2">
        {loading ? (
          Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-16 rounded-spa-lg border border-border bg-background animate-pulse" />
          ))
        ) : ranges.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 text-center border border-dashed border-border rounded-spa-lg animate-fade-in">
            <div className="w-12 h-12 rounded-full bg-background flex items-center justify-center mb-3">
              <Icon name="CalendarX2" size={22} className="text-text-tertiary" />
            </div>
            <p className="font-body font-body-medium text-sm text-text-primary">No closed dates yet</p>
            <p className="font-caption text-xs text-text-secondary mt-1">Add one for your next holiday or maintenance day.</p>
          </div>
        ) : (
          ranges.map((range, i) => (
            <div
              key={range.blockId}
              className={`flex items-center gap-4 p-5 border border-border rounded-spa-lg bg-surface shadow-spa-resting hover:shadow-spa-elevated spa-transition-fast animate-slide-in ${
                removingId === range.blockId ? 'opacity-0 scale-95' : 'opacity-100 scale-100'
              }`}
              style={{ animationDelay: `${Math.min(i, 8) * 40}ms`, transition: 'opacity 180ms ease, transform 180ms ease, box-shadow 150ms ease' }}
            >
              <div className="shrink-0 w-12 h-12 rounded-full bg-slate-700 text-white flex items-center justify-center">
                <Icon name="Lock" size={18} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-body font-body-semibold text-lg text-text-primary">
                  {formatRangeLabel(range.startDate, range.endDate)}
                </div>
                <div className="font-caption text-xs text-text-secondary mt-0.5">
                  {range.days} day{range.days === 1 ? '' : 's'} · Business closed
                  {range.description && <span className="text-text-tertiary"> — {range.description}</span>}
                </div>
              </div>
              <Button variant="secondary" size="sm" onClick={() => openEditModal(range)}>Edit</Button>
              <Tooltip label="Remove" className="contents"><Button variant="ghost" size="sm" iconOnly iconName="Trash2" aria-label="Remove" onClick={() => handleDelete(range)} /></Tooltip>
            </div>
          ))
        )}
      </div>

      {modalOpen && (
        <ModalShell closeOnEscape={false} onClose={closeModal} className="max-w-xl" onClick={(e) => { if (e.target === e.currentTarget) closeModal(); }}>
            <div className="flex items-center justify-between px-7 py-5 border-b border-border">
              <h4 className="font-accent text-2xl text-text-primary">
                {editingId ? 'Edit closed date' : 'Add closed date'}
              </h4>
              <Button variant="ghost" iconOnly iconName="X" aria-label="Close" onClick={closeModal} />
            </div>

            <div className="px-7 py-6 space-y-5">
              <div className="flex items-start gap-3 p-3.5 bg-background border border-border rounded-spa">
                <Icon name="Info" size={17} className="text-text-secondary shrink-0 mt-0.5" />
                <p className="font-body text-sm text-text-secondary">Online bookings can't be placed during closed dates.</p>
              </div>

              {formError && (
                <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-sm">
                  <Icon name="AlertCircle" size={16} className="shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block font-body font-body-medium text-base text-text-primary">
                    Start date <span className="text-error">*</span>
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => { setStartDate(e.target.value); if (endDate < e.target.value) setEndDate(e.target.value); }}
                    className="w-full h-12 px-3.5 text-base border border-border rounded-spa bg-surface text-text-primary focus:outline-hidden focus:ring-2 focus:ring-primary/30 focus:border-primary"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block font-body font-body-medium text-base text-text-primary">
                    End date <span className="text-error">*</span>
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    min={startDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full h-12 px-3.5 text-base border border-border rounded-spa bg-surface text-text-primary focus:outline-hidden focus:ring-2 focus:ring-primary/30 focus:border-primary"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-body font-body-medium text-base text-text-primary">
                  Description <span className="text-error">*</span>
                </label>
                <Textarea value={description} onChange={(v) => setDescription(v)} rows={4} placeholder="e.g. Dashain holiday, deep cleaning..." />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 px-7 py-5 border-t border-border">
              <Button variant="secondary" onClick={closeModal} disabled={saving}>Cancel</Button>
              <Button loading={saving} onClick={handleSave} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
            </div>
        </ModalShell>
      )}
    </div>
  );
};

export default ClosedDatesPanel;
