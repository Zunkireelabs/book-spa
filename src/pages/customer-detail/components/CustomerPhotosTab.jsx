import React, { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import Icon from '../../../components/AppIcon';
import { useAuth, useViewOnly } from '../../../contexts/AuthContext';
import { useViewportWidth } from '../../../hooks/useViewportWidth';
import PhotoViewer from './PhotoViewer';
import ConfirmDialog from '../../../components/ui/ConfirmDialog';
import { fetchCustomerPhotos, uploadCustomerPhoto, deleteCustomerPhoto } from '../../../services/api';
import Tooltip from 'components/ui/Tooltip';

// `compact` is used inside CustomerEditModal's Photo sub-tab (small space,
// keeps the dashed-tile-in-grid pattern). The default (full Photos tab)
// shows Timely's bigger "Let's add some photos" empty state instead.
// Tiles: phones show 3 per row and at most 6; wider screens show one row of as many as fit at TILE_MIN px or more
// (the CSS grid below lays out the same number), and the last one counts the rest.
const TILE_MIN = 112;
const TILE_GAP = 12;
const PHONE_PLACES = 6;

const CustomerPhotosTab = ({ customerId, branchId, compact = false }) => {
  const viewOnly = useViewOnly();
  const { profile } = useAuth();
  const canEdit = !viewOnly && ['manager', 'admin'].includes(profile?.role); // the insert and delete policies (migration-280)
  const wide = useViewportWidth() >= 640;
  const [grid, setGrid] = useState(null);
  const [columns, setColumns] = useState(0);
  const [viewId, setViewId] = useState(null); // the photo in the large view; an id, so an upload landing meanwhile cannot shift it
  const [photos, setPhotos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [deleteError, setDeleteError] = useState(null);
  const [error, setError] = useState(null);
  const fileInputRef = useRef(null);
  const photosRef = useRef(photos);
  photosRef.current = photos;

  const load = useCallback(async () => {
    setLoading(true);
    const result = await fetchCustomerPhotos(customerId);
    if (!result.error) setPhotos(result.data || []);
    setLoading(false);
  }, [customerId]);

  useEffect(() => { load(); }, [load]);

  useLayoutEffect(() => { // measured before paint, so the row never jumps on first load
    if (!grid) return undefined;
    const measure = () => setColumns(Math.max(1, Math.floor((grid.clientWidth + TILE_GAP) / (TILE_MIN + TILE_GAP))));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [grid]);

  // Try again in the large view: fresh signed links for every photo, without the spinner.
  const refresh = async () => {
    const result = await fetchCustomerPhotos(customerId);
    if (!result.error) setPhotos(result.data || []);
  };

  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // so picking the same file again fires onChange
    if (!file) return;
    setUploading(true);
    setError(null);
    const result = await uploadCustomerPhoto(customerId, branchId, file);
    setUploading(false);
    if (result.error) {
      setError(result.error.message || 'Failed to upload photo.');
      return;
    }
    setPhotos(prev => [result.data, ...prev]); // no reload: the other tiles stay as they are
  };

  const closeConfirm = () => { setConfirmId(null); setDeleteError(null); };

  const handleDelete = async (photoId) => {
    setDeletingId(photoId);
    setDeleteError(null);
    const result = await deleteCustomerPhoto(photoId);
    setDeletingId(null);
    if (result.error) {
      setDeleteError(result.error.message || 'Failed to delete photo.'); // shown in the dialog, which may sit over the large view
      return;
    }
    closeConfirm();
    const list = photosRef.current; // as it is now, not as it was when Delete was pressed
    const at = list.findIndex(p => p.id === photoId);
    const left = list.filter(p => p.id !== photoId);
    setPhotos(prev => prev.filter(p => p.id !== photoId));
    if (viewId === photoId) setViewId(left[Math.min(at, left.length - 1)]?.id ?? null);
  };

  const heading = <h2 className="text-sm font-semibold text-text-primary">Photos</h2>;

  if (loading) {
    return (
      <div className="space-y-3">
        {heading}
        <div className="py-6 text-center">
          <div className="animate-spin w-6 h-6 border-2 border-primary border-t-transparent rounded-full mx-auto" />
        </div>
      </div>
    );
  }

  const hiddenInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept="image/jpeg,image/png,image/webp,image/gif"
      onChange={handleUpload}
      disabled={uploading}
      className="hidden"
    />
  );

  if (!canEdit && photos.length === 0) {
    return <div>{heading}<p className="py-8 text-center font-body text-sm text-text-tertiary">No photos yet</p></div>;
  }

  if (!compact && photos.length === 0) {
    return (
      <div className="space-y-3">
        {heading}
        {error && (
          <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-sm">
            <Icon name="AlertCircle" size={16} />
            <span>{error}</span>
          </div>
        )}
        <div className="flex flex-col items-center text-center py-16">
          <Icon name="Camera" size={48} className="text-text-tertiary mb-5" />
          <h3 className="font-accent text-2xl text-text-primary mb-2">Let's add some photos</h3>
          <p className="font-body text-sm text-text-secondary max-w-sm mb-5">
            Keep a record of this customer's progress to help you provide a consistent service and evidence of your great work.
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="px-4 py-2 rounded-spa bg-primary text-white text-sm font-body font-body-medium hover:bg-primary/90 disabled:opacity-50 spa-transition-fast"
          >
            {uploading ? 'Uploading...' : 'Add photo'}
          </button>
          <p className="font-caption text-xs text-text-tertiary mt-3">JPEG, PNG, WebP, GIF</p>
          {hiddenInput}
        </div>
      </div>
    );
  }

  const places = wide ? columns : PHONE_PLACES;
  const hidden = Math.max(0, photos.length - places);
  const viewIndex = photos.findIndex(p => p.id === viewId);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        {heading}
        {canEdit && photos.length > 0 && (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-spa border border-border bg-background hover:bg-background/80 disabled:opacity-50 spa-transition-fast text-sm text-text-secondary"
          >
            <Icon name="Upload" size={14} />
            {uploading ? 'Uploading...' : 'Add photo'}
          </button>
        )}
      </div>
      {canEdit && hiddenInput}

      {error && (
        <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-sm">
          <Icon name="AlertCircle" size={16} />
          <span>{error}</span>
        </div>
      )}

      {photos.length === 0 ? ( // only an editor in the edit window gets here
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="flex flex-col items-center justify-center w-28 h-40 border-2 border-dashed border-border rounded-spa hover:border-primary/50 hover:bg-primary/5 spa-transition-fast text-center"
          >
            <Icon name="Upload" size={20} className="text-text-tertiary mb-1" />
            <span className="font-caption text-xs text-text-secondary px-2">{uploading ? 'Uploading...' : 'Add photo'}</span>
          </button>
      ) : (
        <div ref={setGrid} className="grid grid-cols-3 gap-2 sm:gap-3 sm:grid-cols-[repeat(auto-fill,minmax(112px,1fr))]">
          {photos.slice(0, places).map((p, i) => {
            const more = hidden > 0 && i === places - 1;
            return (
              <div key={p.id} className="relative aspect-[7/10] rounded-spa overflow-hidden border border-border">
                <button
                  type="button"
                  aria-label={more ? `Show all ${photos.length} photos` : `Open photo ${i + 1}`}
                  onClick={() => setViewId(p.id)}
                  className="absolute inset-0 w-full h-full rounded-spa focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                >
                  <img src={p.thumb_url || p.photo_url} alt="" loading="lazy" className="w-full h-full object-cover" />
                  {more && (
                    <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-white text-[22px] font-semibold">
                      +{hidden}
                    </span>
                  )}
                </button>
                {canEdit && !more && (
                  <Tooltip label="Delete photo" className="contents">
                    <button
                      type="button"
                      aria-label={`Delete photo ${i + 1}`}
                      onClick={() => setConfirmId(p.id)}
                      className="group absolute top-0 right-0 w-10 h-10 flex items-center justify-center"
                    >
                      <span className="w-7 h-7 rounded-full bg-black/55 group-hover:bg-error text-white flex items-center justify-center spa-transition-fast">
                        <Icon name="Trash2" size={14} />
                      </span>
                    </button>
                  </Tooltip>
                )}
              </div>
            );
          })}
        </div>
      )}

      {viewIndex >= 0 && (
        <PhotoViewer
          photos={photos}
          index={viewIndex}
          onIndex={(i) => setViewId(photos[i].id)}
          onClose={() => setViewId(null)}
          onDelete={canEdit ? () => setConfirmId(viewId) : null}
          onRetry={refresh}
          paused={Boolean(confirmId)}
        />
      )}
      {confirmId && (
        <ConfirmDialog
          title="Delete this photo?"
          message="It can't be undone."
          confirmLabel="Delete"
          requireReason={false}
          error={deleteError}
          onConfirm={() => handleDelete(confirmId)}
          onClose={closeConfirm}
          isSubmitting={deletingId === confirmId}
        />
      )}
    </div>
  );
};

export default CustomerPhotosTab;
