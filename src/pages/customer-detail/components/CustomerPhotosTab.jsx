import React, { useState, useEffect, useCallback } from 'react';
import Button from 'components/ui/Button';
import Icon from '../../../components/AppIcon';
import { useViewOnly } from '../../../contexts/AuthContext';
import ConfirmDialog from '../../../components/ui/ConfirmDialog';
import { fetchCustomerPhotos, uploadCustomerPhoto, deleteCustomerPhoto } from '../../../services/api';
import Tooltip from 'components/ui/Tooltip';
import { FileUpload } from 'components/base/file-upload/file-upload';

const PHOTO_TYPES = ['jpg', 'jpeg', 'png', 'webp', 'gif'];

// `compact` is used inside CustomerEditModal's Photo sub-tab (small space,
// keeps the dashed-tile-in-grid pattern). The default (full Photos tab)
// shows Timely's bigger "Let's add some photos" empty state instead.
const CustomerPhotosTab = ({ customerId, branchId, compact = false }) => {
  const viewOnly = useViewOnly();
  const [photos, setPhotos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await fetchCustomerPhotos(customerId);
    if (!result.error) setPhotos(result.data || []);
    setLoading(false);
  }, [customerId]);

  useEffect(() => { load(); }, [load]);

  const handleUpload = async (e) => {
    const file = e.target?.files?.[0] || e; // the hidden input passes an event, BoardUI's FileUpload passes the File
    if (!file) return;
    setUploading(true);
    setError(null);
    const result = await uploadCustomerPhoto(customerId, branchId, file);
    setUploading(false);
    if (result.error) {
      setError(result.error.message || 'Failed to upload photo.');
      return;
    }
    load();
  };

  const handleDelete = async (photoId) => {
    setDeletingId(photoId);
    const result = await deleteCustomerPhoto(photoId);
    setDeletingId(null);
    setConfirmId(null);
    if (result.error) {
      setError(result.error.message || 'Failed to delete photo.');
      return;
    }
    setPhotos(prev => prev.filter(p => p.id !== photoId));
  };

  if (loading) {
    return (
      <div className="py-6 text-center">
        <div className="animate-spin w-6 h-6 border-2 border-primary border-t-transparent rounded-full mx-auto" />
      </div>
    );
  }

  if (viewOnly && photos.length === 0) return <p className="py-8 text-center text-body-2-regular text-text-tertiary">No photos yet</p>;

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-body-2-regular">
          <Icon name="AlertCircle" size={16} />
          <span>{error}</span>
        </div>
      )}

      {!viewOnly && !compact && <FileUpload allowedExtensions={PHOTO_TYPES} maxBytes={2 * 1024 * 1024} onUploadComplete={handleUpload} />}
      {photos.length === 0 && !compact && !viewOnly && <p className="text-caption-1-regular text-text-tertiary">No photos yet. Keep a record of this customer's progress. JPEG, PNG, WebP or GIF, up to 2 MB.</p>}
      {(photos.length > 0 || (compact && !viewOnly)) && <div className="flex flex-wrap gap-3">
        {photos.map((p) => (
          <div key={p.id} className="relative group w-28 h-40 shrink-0 rounded-spa overflow-hidden border border-border">
            <img src={p.photo_url} alt="" className="w-full h-full object-cover" />
            {!viewOnly && <Tooltip label="Remove photo" className="contents"><Button variant="secondary" size="xs" iconOnly iconName="Trash2" aria-label="Remove photo"
              onClick={() => setConfirmId(p.id)}
              disabled={deletingId === p.id}
              className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100"
            /></Tooltip>}
          </div>
        ))}

        {!viewOnly && compact && (
          <label className="cursor-pointer flex flex-col items-center justify-center w-28 h-40 shrink-0 border-2 border-dashed border-border rounded-spa hover:border-primary/50 hover:bg-primary/5 spa-transition-fast text-center">
            <Icon name="Upload" size={20} className="text-text-tertiary mb-1" />
            <span className="text-caption-1-regular text-text-secondary px-2">{uploading ? 'Uploading...' : 'Add photo'}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={handleUpload} disabled={uploading} className="hidden" />
          </label>
        )}
      </div>}
      {confirmId && (
        <ConfirmDialog
          title="Delete this photo?"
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

export default CustomerPhotosTab;
