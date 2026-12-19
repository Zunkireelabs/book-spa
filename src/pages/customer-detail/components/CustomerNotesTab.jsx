import React, { useState } from 'react';
import Icon from '../../../components/AppIcon';
import { useViewOnly } from '../../../contexts/AuthContext';
import Button from '../../../components/ui/Button';
import { updateCustomerProfileDetails } from '../../../services/api';

import { Textarea } from 'components/base/textarea/textarea';
const CustomerNotesTab = ({ customer, onSaved }) => {
  const viewOnly = useViewOnly();
  const [notes, setNotes] = useState(customer.notes || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  const dirty = notes !== (customer.notes || '');

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    const result = await updateCustomerProfileDetails(customer.id, { notes });
    setSaving(false);
    if (result.error) {
      setError(result.error.message || 'Failed to save notes.');
      return;
    }
    setSaved(true);
    onSaved?.();
  };

  return (
    <div className="space-y-3">
      {error && (
        <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-body-2-regular">
          <Icon name="AlertCircle" size={16} />
          <span>{error}</span>
        </div>
      )}
      <Textarea value={notes} onChange={(v) => { setNotes(v); setSaved(false); }} isReadOnly={viewOnly} placeholder={viewOnly ? 'No notes yet' : 'Add a note about this customer...'} rows={3} />
      {!viewOnly && (
        <div className="flex items-center justify-end gap-3">
          {saved && <span className="me-auto text-body-regular text-success">Saved</span>}
          <Button variant="secondary" size="sm" onClick={() => { setNotes(customer.notes || ''); setSaved(false); }} disabled={saving || !dirty}>Cancel</Button>
          <Button variant="primary" size="sm" onClick={handleSave} loading={saving} disabled={!dirty}>Save note</Button>
                  </div>
      )}
    </div>
  );
};

export default CustomerNotesTab;
