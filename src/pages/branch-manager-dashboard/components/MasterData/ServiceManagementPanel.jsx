import Toast from 'components/ui/Toast';
import { SettingsAction } from '../Settings/SettingsKit';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Switch } from 'components/base/switch/switch';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import AddServiceDrawer from '../../../service-detail/components/AddServiceDrawer';
import BottomSheet, { SheetRow, useMediaQuery } from '../../../../components/ui/BottomSheet';
import Icon from '../../../../components/AppIcon';
import Button from '../../../../components/ui/Button';
import ConfirmDialog from '../../../../components/ui/ConfirmDialog';
import { useFlashRow, rowTone, rowBar } from '../../../../components/ui/PanelFormKit';
import { friendlyError } from '../../../../utils/friendlyError';
import { SearchField } from 'components/base/search-field/search-field';
import { Select, SelectItem } from 'components/base/select/select';
import { Input } from 'components/base/input/input';
import { Menu, MenuItem } from 'components/ui/ListToolbarKit';
import {
  fetchServicesForManagement,
  fetchServiceStaffIndex,
  fetchActiveCategories,
  toggleServiceActive,
  deleteService,
  fetchTierPricesByService,
  fetchServiceComboPrices,
  updateServicePricing,
} from '../../../../services/api';
import { usePaged, ListFooter } from '../Area/listKit';
import { useIndustry } from '../../../../hooks/useIndustry';
import { formatNPR } from '../../../../services/bookingTransformers';
import { comboPriceText, comboOriginalText } from '../../../../utils/serviceCatalog';
import { useActiveBranchId, OVERALL_BRANCH_ID } from '../../../../contexts/BranchContext';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

// "NPR 2,500 – NPR 4,000" for a tiered service: its standard price and every tier price (a blank tier charges the standard price).
const tierRangeLabel = (service, tiers) => {
  if (service.price_type !== 'tiered' || !tiers || tiers.length === 0) return null;
  const all = [Number(service.price_npr), ...tiers];
  const lo = Math.min(...all); const hi = Math.max(...all);
  return lo === hi ? formatNPR(lo) : `${formatNPR(lo)} \u2013 ${formatNPR(hi)}`;
};

// Phone row: the short offer badge (the campaign name and the crossed-out price stay in Edit).
const offerBadge = (s) => (s.offer_enabled
  ? (s.offer_type === 'percent' ? `-${s.offer_value}%` : 'Offer')
  : s.category_offer_percent ? `-${s.category_offer_percent}%` : 'Offer');

// Click a price to change it: Enter or leaving the box saves, Escape cancels.
const PriceEdit = ({ name, value, onSave }) => {
  const [draft, setDraft] = useState(null);
  const done = useRef(false); // Enter/Escape also blur the box: act once
  const finish = (save) => {
    if (done.current) return;
    done.current = true;
    const n = Number(draft);
    if (save && n > 0 && n !== Number(value)) onSave(n);
    setDraft(null);
  };
  const keep = (e) => e.stopPropagation(); // the table row must not react
  return (
    <span onClick={keep} onPointerDown={keep} onKeyDown={keep}>
      {draft === null ? (
        <Button variant="ghost" size="sm" className="-ml-2.5" aria-label={`Change price of ${name}, now ${formatNPR(value)}`} onClick={() => { done.current = false; setDraft(String(Math.round(value))); }}>{formatNPR(value)}</Button>
      ) : (
        <Input autoFocus onFocus={(e) => e.target.select()} aria-label={`New price for ${name} (NPR)`} size="small" className="w-28" inputMode="numeric" value={draft}
          onChange={(v) => setDraft(v.replace(/\D/g, ''))} onBlur={() => finish(true)}
          onKeyDown={(e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); }} />
      )}
    </span>
  );
};

const ServiceManagementPanel = () => {
  const navigate = useNavigate();
  const { orgSlug } = useParams();
  const { isSpa } = useIndustry();
  const [services, setServices] = useState([]);
  const [tierPrices, setTierPrices] = useState({});
  const [comboSums, setComboSums] = useState(null); // ZNLY-611: a combo's price = the sum of its steps (null until loaded: no number shown, never the combo's own)
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [confirmToggle, setConfirmToggle] = useState(null);
  const [toggling, setToggling] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [flashId, flash] = useFlashRow();
  const phone = useMediaQuery('(max-width: 767.98px)'); // below md: a card list instead of the table
  const [menuFor, setMenuFor] = useState(null);          // the service whose ⋮ sheet is open
  const [undoToast, setUndoToast] = useState(null);      // { msg, undo } shown above the phone nav, same pattern as the calendar's Assign toast
  const undoTimer = useRef(null);
  useEffect(() => () => clearTimeout(undoTimer.current), []);
  const showUndo = (toast) => {
    clearTimeout(undoTimer.current);
    setUndoToast(toast);
    undoTimer.current = setTimeout(() => setUndoToast(null), 6000);
  };

  // Filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  // Filtered services
  const filteredServices = services.filter((service) => {
    // Search filter
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      if (!service.name.toLowerCase().includes(query)) {
        return false;
      }
    }
    // Category filter
    if (categoryFilter !== 'all' && service.category !== categoryFilter) {
      return false;
    }
    // Status filter
    if (statusFilter === 'active' && !service.is_active) {
      return false;
    }
    if (statusFilter === 'inactive' && service.is_active) {
      return false;
    }
    return true;
  });
  const paged = usePaged(filteredServices, `${searchQuery}|${categoryFilter}|${statusFilter}`);
  const sel = useRowSelection(useMemo(() => paged.pageRows.map((s) => String(s.id)), [paged.pageRows]));
  const tableRef = useRef(null);

  const loadCategories = useCallback(async () => {
    const result = await fetchActiveCategories();
    if (!result.error) {
      setCategories(result.data || []);
    }
  }, []);

  // ZNLY-418: "All staff" / "N staff" chip: how many people at the active location are on the service's staff list (none = open to everyone)
  const [staffIndex, setStaffIndex] = useState(null);
  const activeBranchId = useActiveBranchId();
  const staffChip = (s) => {
    if (!staffIndex || !activeBranchId || activeBranchId === OVERALL_BRANCH_ID || s.requires_therapist === false) return null;
    const n = (staffIndex.lists[s.id] || []).filter((t) => staffIndex.home[t] === activeBranchId).length;
    return n === 0 ? 'All staff' : `${n} staff`;
  };
  // The price text of a row that has no offer: a combo = its steps' sum, a tiered service = its range, else its own price.
  const priceText = (s) => (s.is_combo ? (comboSums ? comboPriceText(comboSums[s.id]) : '') : (tierRangeLabel(s, tierPrices[s.id]) || formatNPR(s.price_npr)));
  // A combo is on offer when its % offer is set (migration 491; the summary's offer_percent, struck-through original = the sum of its steps).
  const onOffer = (s) => (s.is_combo ? !!comboOriginalText(comboSums?.[s.id]) : s.is_on_offer);
  const offerPrice = (s) => (s.is_combo ? comboPriceText(comboSums?.[s.id]) : formatNPR(s.effective_price_npr));
  const offerOriginal = (s) => (s.is_combo ? comboOriginalText(comboSums?.[s.id]) : formatNPR(s.original_price_npr ?? s.price_npr));
  const hasLoadedRef = useRef(false);
  const loadServices = useCallback(async () => {
    if (!hasLoadedRef.current) setLoading(true);
    setError(null);
    const [result, staffIdx, combos] = await Promise.all([fetchServicesForManagement(), fetchServiceStaffIndex(), fetchServiceComboPrices()]);
    if (result.error) {
      setError(friendlyError(result.error, 'Failed to load services.'));
    } else {
      setServices(result.data || []);
      setStaffIndex(staffIdx.data || null);
      setComboSums(combos.data || null);
      // A tiered service charges by who does it, so the list shows its range, as the online page does.
      if ((result.data || []).some((x) => x.price_type === 'tiered')) {
        const tiers = await fetchTierPricesByService();
        if (!tiers.error) setTierPrices(tiers.data || {});
      }
    }
    hasLoadedRef.current = true;
    setLoading(false);
  }, []);

  useEffect(() => {
    loadCategories();
    loadServices();
  }, [loadCategories, loadServices]);

  const [params, setParams] = useSearchParams();
  const adding = params.get('add') === '1'; // /services/new redirects here
  const setAdding = (o) => setParams((p) => { const n = new URLSearchParams(p); o ? n.set('add', '1') : n.delete('add'); return n; }, { replace: true });
  const handleOpenCreate = () => setAdding(true);
  const handleOpenEdit = (service) => navigate(`/${orgSlug}/services/${service.id}`);

  const savePrice = async (service, price, isUndo = false) => {
    setError(null);
    const result = await updateServicePricing({ serviceId: service.id, priceNpr: price });
    if (result.error) { setError(friendlyError(result.error, 'Price change failed.')); return; }
    await loadServices();
    flash(service.id);
    if (!isUndo) showUndo({ msg: `${service.name} is now ${formatNPR(price)}`, undo: async () => { clearTimeout(undoTimer.current); setUndoToast(null); await savePrice(service, Number(service.price_npr), true); } });
  };

  const handleToggle = async (service) => {
    if (service.is_active) {
      setConfirmToggle(service);
      return;
    }
    await executeToggle(service, true);
  };

  const executeToggle = async (service, newState, isUndo = false) => {
    setError(null);
    setToggling(true);
    const result = await toggleServiceActive({ serviceId: service.id, isActive: newState });
    setToggling(false);
    if (result.error) {
      setError(friendlyError(result.error, 'Toggle failed.'));
    } else {
      await loadServices();
      // Undo flips it straight back (no second "Deactivate?" confirm: the person just undid their own action).
      if (!isUndo) showUndo({ msg: `${service.name} turned ${newState ? 'on' : 'off'}`, undo: async () => { clearTimeout(undoTimer.current); setUndoToast(null); await executeToggle(service, !newState, true); } });
    }
    setConfirmToggle(null);
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    setError(null);

    const result = await deleteService({ serviceId: confirmDelete.id });

    if (result.error) {
      if (result.error.code === 'HAS_BOOKINGS' || /foreign key|23503/i.test(`${result.error.code || ''} ${result.error.message || ''}`)) {
        setError(`"${confirmDelete.name}" has booking history, so it can't be deleted. Deactivate it instead to hide it from new bookings.`);
      } else {
        setError(friendlyError(result.error, 'Delete failed.'));
      }
    } else {
      await loadServices();
    }

    setConfirmDelete(null);
    setDeleting(false);
  };


  if (loading) {
    return (
      <div className="text-center py-12">
        <div className="animate-spin w-8 h-8 border-2 border-primary border-t-transparent rounded-full mx-auto mb-3" />
        <p className="font-body text-sm text-text-secondary">Loading services...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Error Banner */}
      {error && (
        <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-sm">
          <Icon name="AlertCircle" size={16} />
          <span>{error}</span>
          <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label="Dismiss" onClick={() => setError(null)} className="ml-auto" />
        </div>
      )}

      <div className="min-w-0">
        <p className="text-body-regular text-text-secondary">
          {services.length} service{services.length !== 1 ? 's' : ''} configured — price changes affect future bookings only
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SearchField className="w-full sm:w-72" size="small" placeholder="Search by service name" value={searchQuery} onChange={setSearchQuery} />
        <Select aria-label="Category" selectedKey={categoryFilter} onSelectionChange={(k) => setCategoryFilter(String(k))}>
          <SelectItem id="all">All categories</SelectItem>
          {categories.map((c) => <SelectItem key={c.name} id={c.name}>{c.name}</SelectItem>)}
        </Select>
        <Select aria-label="Status" selectedKey={statusFilter} onSelectionChange={(k) => setStatusFilter(String(k))}>
          <SelectItem id="all">All status</SelectItem><SelectItem id="active">Active</SelectItem><SelectItem id="inactive">Inactive</SelectItem>
        </Select>
        {(searchQuery || categoryFilter !== 'all' || statusFilter !== 'all') && (
          <Button variant="ghost" size="sm" onClick={() => { setSearchQuery(''); setCategoryFilter('all'); setStatusFilter('all'); }}>Clear · {filteredServices.length} of {services.length}</Button>
        )}
        <AddServiceDrawer isOpen={adding} onOpenChange={setAdding} onCreated={loadServices} />
        <SettingsAction><Button variant="primary" size="sm" iconName="Plus" onClick={() => handleOpenCreate()}>Add Service</Button></SettingsAction>
      </div>

      {phone && (
        <div className="bg-surface border border-border spa-border-radius-lg overflow-hidden" data-testid="services-cards">
          {filteredServices.length === 0 ? (
            <p className="px-4 py-8 text-center text-text-secondary font-body text-sm">
              {services.length === 0 ? (
                <>No services yet. <Button variant="ghost" size="sm" onClick={() => handleOpenCreate()}>Add the first service</Button></>
              ) : 'No services match your filters.'}
            </p>
          ) : paged.pageRows.map((s) => {
            const price = onOffer(s) ? offerPrice(s) : priceText(s);
            return (
              <div key={s.id} role="button" tabIndex={0} onClick={() => handleOpenEdit(s)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) handleOpenEdit(s); }}
                className={`flex items-center gap-2.5 pl-3.5 pr-1 py-[11px] min-h-[64px] border-b border-[#EEF0F1] last:border-b-0 cursor-pointer ${rowTone(false, flashId === s.id)} ${s.is_active ? '' : 'opacity-60'}`}>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-text-primary line-clamp-2">{s.name}</div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-xs text-text-secondary whitespace-nowrap overflow-hidden">
                    {!s.is_active && <span className="shrink-0 px-1.5 py-px rounded-[5px] bg-[#F1F3F4] text-[10px] font-medium">Inactive</span>}
                    <span className="min-w-0 truncate">{s.category || (isSpa ? 'Spa' : '—')}</span>
                    <span className="shrink-0">· {s.duration_minutes} min ·</span>
                    <span className="shrink-0 font-data text-text-primary">{price}</span>
                    {onOffer(s) && <span className="shrink-0 px-1.5 py-px rounded-[5px] bg-warning/10 text-warning text-[10px] font-medium">{offerBadge(s)}</span>}
                    {staffChip(s) && <span data-staff-chip className="shrink-0 px-1.5 py-px rounded-[5px] bg-[#F1F3F4] text-[10px] font-medium">{staffChip(s)}</span>}
                  </div>
                </div>
                <div onClick={(e) => e.stopPropagation()} className="shrink-0 w-11 h-11 grid place-items-center">
                  <Switch aria-label={s.is_active ? `Deactivate ${s.name}` : `Activate ${s.name}`} isSelected={!!s.is_active} onChange={() => handleToggle(s)} />
                </div>
                <Button variant="ghost" iconOnly iconName="MoreVertical" className="shrink-0" onClick={(e) => { e.stopPropagation(); setMenuFor(s); }} aria-label={`More actions for ${s.name}`} />
              </div>
            );
          })}
          {paged.pageCount > 1 && <ListFooter page={paged.page} pageCount={paged.pageCount} onPage={paged.setPage}>{filteredServices.length.toLocaleString('en-US')} {filteredServices.length === 1 ? 'service' : 'services'}</ListFooter>}
        </div>
      )}

      {/* Table */}
      {!phone && <div className="bg-surface border border-border rounded-spa overflow-hidden">
        <BulkBar sel={sel} tableRef={tableRef} name="services" />
        <Table ref={tableRef} {...sel.props} aria-label="Services" size="sm">
          <TableHeader>
              {selectColumn()}
              <TableColumn id="c1" isRowHeader>Service Name</TableColumn>
              <TableColumn id="c2" className="hidden lg:table-cell">Category</TableColumn>
              <TableColumn id="c3">Duration</TableColumn>
              <TableColumn id="c4">Price</TableColumn>
              <TableColumn id="c6">Active</TableColumn>
              {actionColumn()}
          </TableHeader>
          <TableBody
            renderEmptyState={() => (
              <div className="px-4 py-8 text-center text-text-secondary font-body text-sm">
                  {services.length === 0 ? (
                    <>No services yet. <Button variant="ghost" size="sm" onClick={() => handleOpenCreate()}>Add the first service</Button></>
                  ) : 'No services match your filters.'}
              </div>
            )}
          >
            {paged.pageRows.map((s) => (
                <TableRow key={s.id} id={String(s.id)} className={`${rowTone(false, flashId === s.id)}`}>
                  {selectCell(s.name)}
                  <TableCell className={rowBar(flashId === s.id)}>
                    <span className="text-body-medium text-text-primary">{s.name}</span>
                    {staffChip(s) && staffChip(s) !== 'All staff' && <span data-staff-chip className="ml-2 align-middle px-1.5 py-0.5 rounded-sm bg-background-secondary-default text-caption-2-medium text-text-secondary">{staffChip(s)}</span>}
                    {s.description && <span className="block max-w-64 truncate text-body-2-regular text-text-tertiary">{s.description}</span>}
                  </TableCell>
                  <TableCell className="font-body text-sm text-text-secondary hidden lg:table-cell">{s.category || (isSpa ? 'Spa' : '—')}</TableCell>
                  <TableCell className="font-body text-sm text-text-secondary">{s.duration_minutes} min</TableCell>
                  <TableCell className=" text-sm text-text-primary">
                    {onOffer(s) ? (
                      <div className="flex flex-col gap-0.5">
                        <span className="text-xs text-text-tertiary line-through">{offerOriginal(s)}</span>
                        <span className="flex items-center gap-1.5">
                          {offerPrice(s)}
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded-sm text-[10px] font-caption bg-warning/10 text-warning">
                            {s.active_campaign_name
                              ? s.active_campaign_name
                              : s.offer_enabled
                              ? (s.offer_type === 'percent' ? `-${s.offer_value}%` : 'Offer')
                              : `-${s.category_offer_percent}%`}
                          </span>
                        </span>
                      </div>
                    ) : s.is_combo || s.price_type === 'tiered' || !(Number(s.price_npr) > 0) ? (
                      priceText(s) // several numbers or none: changed on the service page
                    ) : (
                      <span className="whitespace-nowrap">{priceText(s)}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Switch aria-label={s.is_active ? `Deactivate ${s.name}` : `Activate ${s.name}`} isSelected={!!s.is_active} onChange={() => handleToggle(s)} />
                  </TableCell>
                  {actionCell(
                    <div className="flex justify-end" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                      <Menu title={`Actions for ${s.name}`} trigger={(open, toggle) => <Button variant="ghost" size="sm" iconOnly iconName="MoreVertical" aria-label={`Actions for ${s.name}`} aria-expanded={open} onClick={toggle} />}>
                        {(close) => (
                          <>
                            <MenuItem icon="Pencil" onClick={() => { close(); handleOpenEdit(s); }}>Edit service</MenuItem>
                            <MenuItem icon="Trash2" danger onClick={() => { close(); setConfirmDelete(s); }}>Delete</MenuItem>
                          </>
                        )}
                      </Menu>
                    </div>
                  )}
                </TableRow>
              ))}
          </TableBody>
        </Table>
        {paged.pageCount > 1 && <ListFooter page={paged.page} pageCount={paged.pageCount} onPage={paged.setPage}>{filteredServices.length.toLocaleString('en-US')} {filteredServices.length === 1 ? 'service' : 'services'}</ListFooter>}
      </div>}

      {menuFor && (
        <BottomSheet isOpen onClose={() => setMenuFor(null)} title={(
          <>
            <span className="block truncate leading-tight">{menuFor.name}</span>
            <span className="block truncate text-xs font-body font-normal text-text-secondary leading-tight mt-0.5">
              {[menuFor.category || (isSpa ? 'Spa' : null), `${menuFor.duration_minutes} min`, onOffer(menuFor) ? offerPrice(menuFor) : priceText(menuFor), menuFor.is_active ? 'Active' : 'Inactive'].filter(Boolean).join(' · ')}
            </span>
          </>
        )}>
          <div className="px-4 pb-3">
            <SheetRow icon="Pencil" label="Edit service" className="min-h-[52px]" onClick={() => { const s = menuFor; setMenuFor(null); handleOpenEdit(s); }} trailing={<span />} />
            <SheetRow icon="Trash2" label="Delete…" danger className="min-h-[52px]" onClick={() => { const s = menuFor; setMenuFor(null); setConfirmDelete(s); }} trailing={<span />} />
          </div>
        </BottomSheet>
      )}

      {undoToast && (
        <Toast title={undoToast.msg} action={{ label: 'Undo', onClick: undoToast.undo }} onClose={() => setUndoToast(null)} />
      )}

      {/* Deactivate / delete: small centred confirms (create / edit open the service detail page) */}
      {confirmToggle && (
        <ConfirmDialog
          title="Deactivate service?"
          message={`"${confirmToggle.name}" will be hidden from new bookings but remain in historical records.`}
          confirmLabel="Deactivate"
          requireReason={false}
          isSubmitting={toggling}
          onConfirm={() => executeToggle(confirmToggle, false)}
          onClose={() => !toggling && setConfirmToggle(null)}
        />
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="Delete service?"
          message={`"${confirmDelete.name}" will be permanently deleted. This action cannot be undone. Services with booking history cannot be deleted; deactivate them instead to hide them from new bookings.`}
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

export default ServiceManagementPanel;
