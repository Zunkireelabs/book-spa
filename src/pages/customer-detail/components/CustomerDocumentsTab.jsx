import React, { useState, useEffect, useCallback } from 'react';
import Button from 'components/ui/Button';
import Icon from '../../../components/AppIcon';
import { useViewOnly } from '../../../contexts/AuthContext';
import ConfirmDialog from '../../../components/ui/ConfirmDialog';
import { fetchCustomerDocuments, uploadCustomerDocument, deleteCustomerDocument } from '../../../services/api';
import Tooltip from 'components/ui/Tooltip';
import { FileUpload } from 'components/base/file-upload/file-upload';

const DOC_TYPES = ['pdf', 'doc', 'docx', 'jpg', 'jpeg', 'png', 'webp'];

function formatDate(d) {
  return d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
}

const CustomerDocumentsTab = ({ customerId, branchId }) => {
  const viewOnly = useViewOnly();
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await fetchCustomerDocuments(customerId);
    if (!result.error) setDocuments(result.data || []);
    setLoading(false);
  }, [customerId]);

  useEffect(() => { load(); }, [load]);

  const handleUpload = async (e) => {
    const file = e.target?.files?.[0] || e; // BoardUI's FileUpload passes the File
    if (!file) return;
    setUploading(true);
    setError(null);
    const result = await uploadCustomerDocument(customerId, branchId, file);
    setUploading(false);
    if (result.error) {
      setError(result.error.message || 'Failed to upload document.');
      return;
    }
    load();
  };

  const handleDelete = async (documentId) => {
    setDeletingId(documentId);
    const result = await deleteCustomerDocument(documentId);
    setDeletingId(null);
    setConfirmId(null);
    if (result.error) {
      setError(result.error.message || 'Failed to delete document.');
      return;
    }
    setDocuments(prev => prev.filter(d => d.id !== documentId));
  };

  if (loading) {
    return (
      <div className="py-6 text-center">
        <div className="animate-spin w-6 h-6 border-2 border-primary border-t-transparent rounded-full mx-auto" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-body-2-regular">
          <Icon name="AlertCircle" size={16} />
          <span>{error}</span>
        </div>
      )}

      {!viewOnly && <FileUpload allowedExtensions={DOC_TYPES} onUploadComplete={handleUpload} />}

      {documents.length === 0 ? (
        <div>
          <p className="text-caption-1-regular text-text-tertiary">No documents yet. PDF, Word or image files, up to 8 MB.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {documents.map((d) => (
            <div key={d.id} className="flex items-center justify-between gap-3 rounded-2lg border border-separator-border p-3">
              <a
                href={d.file_url}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 min-w-0 hover:underline"
              >
                <Icon name="FileText" size={16} className="text-text-tertiary shrink-0" />
                <span className="text-body-2-regular text-text-primary truncate">{d.file_name}</span>
              </a>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-caption-1-regular text-text-tertiary">{formatDate(d.created_at)}</span>
                {!viewOnly && <Tooltip label="Remove document" className="contents"><Button variant="ghost" size="xs" iconOnly iconName="Trash2" aria-label="Remove document" onClick={() => setConfirmId(d.id)} disabled={deletingId === d.id} /></Tooltip>}
              </div>
            </div>
          ))}
        </div>
      )}
      {confirmId && (
        <ConfirmDialog
          title="Delete this document?"
          message="It can't be undone."
          confirmLabel="Delete"
          requireReason={false}
          onConfirm={() => handleDelete(confirmId)}
          onClose={() => setConfirmId(null)}
          isSubmitting={deletingId === confirmId}
        />
      )}
    </div>
  );
};

export default CustomerDocumentsTab;
