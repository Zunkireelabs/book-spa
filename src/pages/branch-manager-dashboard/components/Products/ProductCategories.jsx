import React, { useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../../../../components/AppIcon';
import Button from 'components/ui/Button';
import { LinkButton } from 'components/base/buttons/link-button';
import { Switch } from 'components/base/switch/switch';
import ConfirmDialog from '../../../../components/ui/ConfirmDialog';
import { InlineError, CONTROL, CONTROL_ERROR } from '../../../../components/ui/PanelFormKit';
import {
  fetchProductCategoriesForManagement, createProductCategory, updateProductCategory, toggleProductCategoryActive, deleteProductCategory,
} from '../../../../services/api';
import { friendlyError } from '../../../../utils/friendlyError';
import Tooltip from 'components/ui/Tooltip';

// The body of the "Product categories" panel: an add row on top, then one row per category with inline rename (Enter saves,
// Esc cancels), an active switch and delete (through a ConfirmDialog; a category that still has products can't be deleted).
// Used standalone and stacked inside the product form (the form's draft stays mounted underneath).
const ProductCategories = ({ onCategoriesChanged, readOnly = false, starters = [] }) => {
  const [categories, setCategories] = useState(null);
  const [error, setError] = useState(null);
  const [newName, setNewName] = useState('');
  const [addError, setAddError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editError, setEditError] = useState(null);
  const [savingId, setSavingId] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const addRef = useRef(null);
  const editRef = useRef(null);

  const load = useCallback(async () => {
    const result = await fetchProductCategoriesForManagement();
    if (result.error) { setError(friendlyError(result.error, 'Failed to load categories.')); setCategories([]); return; }
    setCategories(result.data || []);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setTimeout(() => addRef.current?.focus({ preventScroll: true }), 260); return () => clearTimeout(t); }, []);
  useEffect(() => { if (editingId) editRef.current?.focus(); }, [editingId]);

  const changed = async () => { await load(); onCategoriesChanged?.(); };

  const handleAdd = async () => {
    const name = newName.trim();
    if (!name) { setAddError('Enter a category name.'); return; }
    setAdding(true);
    const result = await createProductCategory({ name, description: null });
    setAdding(false);
    if (result.error) { setAddError(friendlyError(result.error, 'Could not add the category.')); return; }
    setNewName(''); setAddError(null);
    await changed();
    addRef.current?.focus({ preventScroll: true });
  };

  const addStarters = async () => {
    setAdding(true);
    for (const name of starters) { // eslint-disable-line no-restricted-syntax
      // eslint-disable-next-line no-await-in-loop
      await createProductCategory({ name, description: null });
    }
    setAdding(false);
    await changed();
  };

  const startEdit = (c) => { setEditingId(c.id); setEditName(c.name); setEditError(null); };
  const cancelEdit = () => { setEditingId(null); setEditError(null); };
  const saveEdit = async (c) => {
    const name = editName.trim();
    if (!name) { setEditError('Enter a category name.'); return; }
    if (name === c.name) { cancelEdit(); return; }
    setSavingId(c.id);
    const result = await updateProductCategory({ categoryId: c.id, name, description: c.description || null });
    setSavingId(null);
    if (result.error) { setEditError(friendlyError(result.error, 'Could not rename the category.')); return; }
    cancelEdit();
    await changed();
  };

  const handleToggle = async (c) => {
    setError(null);
    const result = await toggleProductCategoryActive({ categoryId: c.id, isActive: !c.is_active });
    if (result.error) { setError(friendlyError(result.error, 'Could not update the category.')); return; }
    await changed();
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    const result = await deleteProductCategory({ categoryId: confirmDelete.id });
    setDeleting(false);
    setConfirmDelete(null);
    if (result.error) { setError(friendlyError(result.error, 'Could not delete the category.')); return; }
    await changed();
  };

  return (
    <div className="px-5 pt-0 pb-5 space-y-4">
      <InlineError message={error} />

      {!readOnly && <div>
        <div className="flex gap-2">
          <input
            ref={addRef}
            type="text"
            aria-label="New category name"
            aria-invalid={addError ? true : undefined}
            value={newName}
            onChange={(e) => { setNewName(e.target.value); setAddError(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAdd(); } }}
            placeholder="New category name"
            className={`${CONTROL} ${addError ? CONTROL_ERROR : ''}`}
          />
          <Button variant="primary" onClick={handleAdd} loading={adding} disabled={!newName.trim()}>Add</Button>
        </div>
        {addError && <p role="alert" className="mt-1.5 text-xs text-error">{addError}</p>}
      </div>}

      {categories === null ? (
        <div className="space-y-2" aria-busy="true" aria-label="Loading categories">
          {[0, 1, 2].map((i) => <div key={i} className="h-11 rounded-spa border border-border bg-background animate-pulse" />)}
        </div>
      ) : categories.length === 0 ? (
        <div className="py-10 text-center">
          <Icon name="Tags" size={26} className="text-text-tertiary mx-auto mb-2" />
          <p className="text-body-2-regular text-text-secondary">{readOnly ? 'No categories yet.' : 'No categories yet. Add the first one above.'}</p>
          {!readOnly && starters.length > 0 && (
            <Button variant="ghost" size="sm" className="mt-3" onClick={addStarters} disabled={adding} data-add-starters>Add the usual ones: {starters.slice(0, 3).join(', ')}{starters.length > 3 ? '…' : ''}</Button>
          )}
        </div>
      ) : (
        <ul className="border border-border rounded-spa divide-y divide-border">
          {categories.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-3 py-2 min-h-touch">
              <div className="flex-1 min-w-0">
                {editingId === c.id ? (
                  <>
                    <input
                      ref={editRef}
                      type="text"
                      aria-label={`Rename ${c.name}`}
                      value={editName}
                      onChange={(e) => { setEditName(e.target.value); setEditError(null); }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); saveEdit(c); }
                        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelEdit(); }
                      }}
                      onBlur={() => { if (!savingId) cancelEdit(); }}
                      disabled={savingId === c.id}
                      className={`${CONTROL} h-9 ${editError ? CONTROL_ERROR : ''}`}
                    />
                    {editError && <p role="alert" className="mt-1 text-xs text-error">{editError}</p>}
                  </>
                ) : (
                  <Tooltip label={readOnly ? undefined : 'Click to rename'} className="contents"><LinkButton type="button" variant="secondary" size="small" onClick={() => !readOnly && startEdit(c)} disabled={readOnly} className="max-w-full min-w-0 truncate justify-start">{c.name}</LinkButton></Tooltip>
                )}
              </div>
              <span className="text-xs text-text-tertiary tabular-nums whitespace-nowrap">{c.product_count} product{c.product_count === 1 ? '' : 's'}</span>
              <Switch size="sm" isSelected={!!c.is_active} isDisabled={readOnly} aria-label={`${c.is_active ? 'Deactivate' : 'Activate'} ${c.name}`} onChange={() => handleToggle(c)} />
              <Tooltip label={c.product_count > 0 ? 'Move its products to another category first' : 'Delete'} className="contents"><Button variant="ghost" size="sm" iconOnly iconName="Trash2" aria-label={`Delete ${c.name}`} disabled={c.product_count > 0} hidden={readOnly} onClick={() => setConfirmDelete(c)} /></Tooltip>
            </li>
          ))}
        </ul>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="Delete category?"
          message={`"${confirmDelete.name}" will be permanently deleted.`}
          confirmLabel="Delete"
          requireReason={false}
          isSubmitting={deleting}
          onConfirm={handleDelete}
          onClose={() => !deleting && setConfirmDelete(null)}
        />
      )}
    </div>
  );
};

export default ProductCategories;
