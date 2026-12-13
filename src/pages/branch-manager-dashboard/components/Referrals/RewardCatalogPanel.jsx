import { LinkButton } from 'components/base/buttons/link-button';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Icon from '../../../../components/AppIcon';
import Button from '../../../../components/ui/Button';
import ConfirmDialog from '../../../../components/ui/ConfirmDialog';
import { useFlashRow, rowTone, rowBar } from '../../../../components/ui/PanelFormKit';
import RewardFormPanel from './RewardFormPanel';
import { friendlyError } from '../../../../utils/friendlyError';
import {
  fetchRewardCatalogForManagement,
  createRewardCatalogItem,
  updateRewardCatalogItem,
  toggleRewardCatalogActive,
  deleteRewardCatalogItem,
} from '../../../../services/api';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

const RewardCatalogPanel = () => {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [panel, setPanel] = useState(null); // { item? } while the New / Edit panel is open
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [flashId, flash] = useFlashRow();

  const hasLoadedRef = useRef(false);
  const loadItems = useCallback(async () => {
    if (!hasLoadedRef.current) setLoading(true);
    setError(null);
    const result = await fetchRewardCatalogForManagement();
    if (result.error) {
      setError(friendlyError(result.error, 'Failed to load reward catalog.'));
    } else {
      setItems(result.data || []);
    }
    hasLoadedRef.current = true;
    setLoading(false);
  }, []);

  useEffect(() => { loadItems(); }, [loadItems]);

  const handleToggleActive = async (item) => {
    const result = await toggleRewardCatalogActive({ id: item.id, isActive: !item.is_active });
    if (result.error) {
      setError(friendlyError(result.error, 'Failed to update.'));
    } else {
      await loadItems();
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    setError(null);
    const result = await deleteRewardCatalogItem({ id: confirmDelete.id });
    if (result.error) {
      setError(friendlyError(result.error, 'Failed to delete.'));
    } else {
      await loadItems();
    }
    setConfirmDelete(null);
    setDeleting(false);
  };

  const sel = useRowSelection(useMemo(() => items.map((i) => String(i.id)), [items]));
  const tableRef = useRef(null);

  if (loading) {
    return (
      <div className="text-center py-12">
        <div className="animate-spin w-8 h-8 border-2 border-primary border-t-transparent rounded-full mx-auto mb-3" />
        <p className="text-sm text-text-secondary">Loading reward catalog...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="font-heading font-heading-semibold text-lg text-text-primary">Gift Voucher Catalog</h3>
          <p className="font-body text-sm text-text-secondary">
            Options staff can pick from when logging a customer referral as a Gift Voucher. Wallet rewards
            don't need a catalog entry — staff enter that amount directly.
          </p>
        </div>
        <Button variant="primary" size="sm" iconName="Plus" onClick={() => setPanel({})}>
          Add Gift Voucher
        </Button>
      </div>

      {error && (
        <div className="p-3 bg-error/10 border border-error/20 rounded-spa text-error text-sm flex items-center gap-2">
          <Icon name="AlertCircle" size={16} />
          <span>{error}</span>
          <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label="Dismiss" onClick={() => setError(null)} className="ml-auto" />
        </div>
      )}

      <div className="bg-surface border border-border rounded-spa overflow-hidden">
        <BulkBar sel={sel} tableRef={tableRef} name="gift-vouchers" />
        <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Gift vouchers" size="sm">
          <TableHeader>
            {selectColumn()}
            <TableColumn id="name" isRowHeader>Name</TableColumn>
            <TableColumn id="value">Value</TableColumn>
            <TableColumn id="status">Status</TableColumn>
            {actionColumn()}
          </TableHeader>
          <TableBody>
            {items.length === 0 ? (
              <TableRow id="empty" isDisabled>
                <TableCell />
                <TableCell colSpan={3} className="py-8 text-center text-text-secondary text-sm">
                  No gift vouchers yet. <LinkButton type="button" onClick={() => setPanel({})} variant="primary" size="small">Add the first gift voucher</LinkButton>
                </TableCell>
                <TableCell />
              </TableRow>
            ) : (
              items.map((item) => (
                <TableRow key={item.id} id={item.id} aria-selected={panel?.item?.id === item.id || undefined} className={rowTone(panel?.item?.id === item.id, flashId === item.id)}>
                  {selectCell(item.name)}
                  <TableCell className={`text-sm font-medium ${rowBar(panel?.item?.id === item.id || flashId === item.id)}`}>{item.name}</TableCell>
                  <TableCell className="text-sm text-text-secondary tabular-nums">
                    {item.value != null ? `NPR ${Number(item.value).toLocaleString('en-IN')}` : '—'}
                  </TableCell>
                  <TableCell className="text-sm text-text-secondary">{item.is_active ? 'Active' : 'Inactive'}</TableCell>
                  {actionCell(<RowMenu label={item.name} items={[
                    { label: 'Edit', icon: 'Pencil', onClick: () => setPanel({ item }) },
                    { label: item.is_active ? 'Make inactive' : 'Make active', icon: 'Power', onClick: () => handleToggleActive(item) },
                    { label: 'Delete', icon: 'Trash2', danger: true, onClick: () => setConfirmDelete(item) },
                  ]} />)}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {confirmDelete && (
        <ConfirmDialog
          title={`Delete "${confirmDelete.name}"?`}
          message="This can't be undone. Referrals that already used this reward keep their record."
          confirmLabel="Delete"
          requireReason={false}
          isSubmitting={deleting}
          onConfirm={handleDelete}
          onClose={() => !deleting && setConfirmDelete(null)}
        />
      )}

      {panel && (
        <RewardFormPanel
          item={panel.item}
          onClose={() => setPanel(null)}
          onSaved={(id, isNew) => { setPanel(null); loadItems(); if (isNew && id) flash(id); }}
        />
      )}
    </div>
  );
};

export default RewardCatalogPanel;
