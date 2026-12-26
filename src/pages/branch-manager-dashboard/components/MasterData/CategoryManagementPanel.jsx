import { SettingsAction, SettingsRow, SettingsError, settingsCard } from '../Settings/SettingsKit';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Switch } from 'components/base/switch/switch';
import Button from '../../../../components/ui/Button';
import ConfirmDialog from '../../../../components/ui/ConfirmDialog';
import { useFlashRow, rowTone, rowBar } from '../../../../components/ui/PanelFormKit';
import CategoryFormPanel from './CategoryFormPanel';
import { friendlyError } from '../../../../utils/friendlyError';
import { SearchField } from 'components/base/search-field/search-field';
import { Select, SelectItem } from 'components/base/select/select';
import { useAuth } from '../../../../contexts/AuthContext';
import { useOrg } from '../../../../contexts/OrgContext';
import { categoryFill, CATEGORY_PALETTE } from '../../../../utils/calendarCategoryColors';
import { invalidateCategoryColors } from '../calendar/categoryColors';
import {
  setCalendarColorByCategory,
  fetchCategoriesForManagement,
  toggleCategoryActive,
  deleteCategory,
} from '../../../../services/api';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { StatusPill, ACTIVE_STATUS } from '../Area/listKit';

const CategoryManagementPanel = () => {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [panel, setPanel] = useState(null); // { category? } while the New / Edit panel is open
  const [confirmToggle, setConfirmToggle] = useState(null);
  const [toggling, setToggling] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [flashId, flash] = useFlashRow();
  // ZNLY-414: one switch per business. Managers and admins only (this whole screen is), saved through the same path as the other org rules.
  const { calendarColorByCategory, refreshOrg } = useOrg();
  const canSetColours = ['manager', 'admin'].includes(useAuth().profile?.role);
  const [savingSwitch, setSavingSwitch] = useState(false);
  const toggleColourSwitch = async () => {
    setSavingSwitch(true);
    setError(null);
    const r = await setCalendarColorByCategory({ enabled: !calendarColorByCategory });
    if (r.error) setError(friendlyError(r.error, 'Could not change this setting. Please try again.')); else { invalidateCategoryColors(); await refreshOrg(); }
    setSavingSwitch(false);
  };

  // Filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Filtered categories
  const filteredCategories = categories.filter((category) => {
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      if (!category.name.toLowerCase().includes(query) &&
          !(category.description || '').toLowerCase().includes(query)) {
        return false;
      }
    }
    if (statusFilter === 'active' && !category.is_active) return false;
    if (statusFilter === 'inactive' && category.is_active) return false;
    return true;
  });
  const sel = useRowSelection(useMemo(() => filteredCategories.map((c) => String(c.id)), [filteredCategories]));
  const tableRef = useRef(null);

  const hasLoadedRef = useRef(false);
  const loadCategories = useCallback(async () => {
    if (!hasLoadedRef.current) setLoading(true);
    setError(null);
    const result = await fetchCategoriesForManagement();
    if (result.error) {
      setError(friendlyError(result.error, 'Failed to load categories.'));
    } else {
      setCategories(result.data || []);
    }
    hasLoadedRef.current = true;
    setLoading(false);
  }, []);

  useEffect(() => { loadCategories(); }, [loadCategories]);

  const handleToggle = async (category) => {
    if (category.is_active) {
      setConfirmToggle(category);
      return;
    }
    await executeToggle(category, true);
  };

  const executeToggle = async (category, newState) => {
    setError(null);
    setToggling(true);
    const result = await toggleCategoryActive({ categoryId: category.id, isActive: newState });
    setToggling(false);
    if (result.error) {
      setError(friendlyError(result.error, 'Toggle failed.'));
    } else {
      await loadCategories();
    }
    setConfirmToggle(null);
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    setError(null);

    const result = await deleteCategory({ categoryId: confirmDelete.id });

    if (result.error) {
      if (result.error.code === 'HAS_SERVICES') {
        setError(friendlyError(result.error));
      } else {
        setError(friendlyError(result.error, 'Delete failed.'));
      }
    } else {
      invalidateCategoryColors();
      await loadCategories();
    }

    setConfirmDelete(null);
    setDeleting(false);
  };

  if (loading) {
    return (
      <div className="text-center py-12">
        <div className="animate-spin w-8 h-8 border-2 border-primary border-t-transparent rounded-full mx-auto mb-3" />
        <p className="font-body text-sm text-text-secondary">Loading categories...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && <SettingsError onDismiss={() => setError(null)}>{error}</SettingsError>}

      {/* ZNLY-414: colour calendar cards by category (default off) */}
      {canSetColours && (
        <div className={settingsCard}>
          <SettingsRow data-testid="colour-by-category-row" title="Colour calendar cards by category" help="Off: cards show the booking status colour. On: cards show the category colour below, and the status stays as the card's left border.">
            <Switch aria-label="Colour calendar cards by category" isSelected={calendarColorByCategory} isDisabled={savingSwitch} onChange={toggleColourSwitch} />
          </SettingsRow>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <SearchField className="w-full sm:w-72" size="small" aria-label="Search by category name" placeholder="Search by category name" value={searchQuery} onChange={setSearchQuery} />
        <Select aria-label="Status" selectedKey={statusFilter} onSelectionChange={(k) => setStatusFilter(String(k))}>
          <SelectItem id="all">All status</SelectItem><SelectItem id="active">Active</SelectItem><SelectItem id="inactive">Inactive</SelectItem>
        </Select>
        {(searchQuery || statusFilter !== 'all') && (
          <Button variant="ghost" size="sm" onClick={() => { setSearchQuery(''); setStatusFilter('all'); }}>Clear · {filteredCategories.length} of {categories.length}</Button>
        )}
        <SettingsAction><Button variant="primary" size="sm" iconName="Plus" onClick={() => setPanel({})}>Add Category</Button></SettingsAction>
      </div>

      {/* Table. Empty is a plain card: a table's empty row is as wide as its columns and gets cut off on a phone. */}
      {filteredCategories.length === 0 ? (
        <div className={`${settingsCard} px-4 py-8 text-center text-body-regular text-text-secondary`}>
          {categories.length === 0 ? (
            <>No categories yet. <Button variant="ghost" size="sm" onClick={() => setPanel({})}>Add the first category</Button></>
          ) : 'No categories match your filters.'}
        </div>
      ) : (
      <div className={`${settingsCard} overflow-hidden`}>
        <BulkBar sel={sel} tableRef={tableRef} name="categories" />
        <Table ref={tableRef} {...sel.props} aria-label="Categories" size="sm">
          <TableHeader>
              {selectColumn()}
              <TableColumn id="c1" isRowHeader>Category Name</TableColumn>
              <TableColumn id="c2" className="hidden md:table-cell">Description</TableColumn>
              <TableColumn id="c3">Calendar colour</TableColumn>
              <TableColumn id="c4">Services</TableColumn>
              <TableColumn id="c5">Status</TableColumn>
              {actionColumn('', 3)}
          </TableHeader>
          <TableBody>
            {filteredCategories.map((c) => (
                <TableRow key={c.id} id={String(c.id)} aria-selected={panel?.category?.id === c.id || undefined} className={`${rowTone(panel?.category?.id === c.id, flashId === c.id)}`}>
                  {selectCell(c.name)}
                  <TableCell className={`font-body font-body-medium text-sm text-text-primary ${rowBar(panel?.category?.id === c.id || flashId === c.id)}`}>{c.name}</TableCell>
                  <TableCell className="font-body text-sm text-text-secondary hidden md:table-cell max-w-[250px] truncate">
                    {c.description || '—'}
                  </TableCell>
                  <TableCell className="font-body text-sm text-text-primary">
                    {categoryFill(c.color)
                      ? <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="inline-block w-3 h-3 rounded-full border border-black/20" style={{ backgroundColor: categoryFill(c.color) }} />{CATEGORY_PALETTE.find((p) => p.key === c.color)?.name}</span>
                      : <span className="text-text-secondary">—</span>}
                  </TableCell>
                  <TableCell className=" text-sm text-text-primary">{c.service_count}</TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-1 items-start">
                      <StatusPill status={c.is_active ? 'active' : 'inactive'} config={ACTIVE_STATUS} />
                      {c.offer_enabled && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-sm text-xs font-caption bg-warning/10 text-warning">
                          −{c.offer_percent}% (category)
                        </span>
                      )}
                    </div>
                  </TableCell>
                  {actionCell(<RowMenu label={c.name} items={[
                    { label: 'Edit', icon: 'Pencil', onClick: () => setPanel({ category: c }) },
                    { label: c.is_active ? 'Deactivate' : 'Activate', icon: c.is_active ? 'EyeOff' : 'Eye', onClick: () => handleToggle(c) },
                    // A category used by services can't be deleted: the old button was disabled, so the item is hidden.
                    { label: 'Delete', icon: 'Trash2', danger: true, hidden: c.service_count > 0, onClick: () => setConfirmDelete(c) },
                  ]} />, 3)}
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </div>
      )}

      {confirmToggle && (
        <ConfirmDialog
          title="Deactivate category?"
          message={`"${confirmToggle.name}" will be hidden from service dropdowns.`}
          confirmLabel="Deactivate"
          requireReason={false}
          isSubmitting={toggling}
          onConfirm={() => executeToggle(confirmToggle, false)}
          onClose={() => !toggling && setConfirmToggle(null)}
        />
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="Delete category?"
          message={confirmDelete.service_count > 0
            ? `"${confirmDelete.name}" has ${confirmDelete.service_count} service${confirmDelete.service_count === 1 ? '' : 's'} and can't be deleted. Reassign the services first or deactivate the category.`
            : `"${confirmDelete.name}" will be permanently deleted.`}
          confirmLabel="Delete"
          requireReason={false}
          isSubmitting={deleting}
          onConfirm={handleDelete}
          onClose={() => !deleting && setConfirmDelete(null)}
        />
      )}

      {panel && (
        <CategoryFormPanel
          category={panel.category}
          onClose={() => setPanel(null)}
          categories={categories}
          onSaved={(id, isNew) => { setPanel(null); invalidateCategoryColors(); loadCategories(); if (isNew && id) flash(id); }}
        />
      )}
    </div>
  );
};

export default CategoryManagementPanel;
