import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BottomSheet, { SheetRow, useMediaQuery } from '../../../../components/ui/BottomSheet';
import Icon from '../../../../components/AppIcon';
import Button from '../../../../components/ui/Button';
import ConfirmDialog from '../../../../components/ui/ConfirmDialog';
import { useFlashRow, rowTone, rowBar } from '../../../../components/ui/PanelFormKit';
import { friendlyError } from '../../../../utils/friendlyError';
import FilterBar from '../../../../components/ui/FilterBar';
import {
  fetchServicesForManagement,
  fetchServiceStaffIndex,
  fetchActiveCategories,
  toggleServiceActive,
  deleteService,
  fetchTierPricesByService,
  fetchServiceComboPrices,
  fetchClassesOnCalendar,
} from '../../../../services/api';
import { useIndustry } from '../../../../hooks/useIndustry';
import { formatNPR } from '../../../../services/bookingTransformers';
import { comboPriceText, comboOriginalText } from '../../../../utils/serviceCatalog';
import { useActiveBranchId, OVERALL_BRANCH_ID } from '../../../../contexts/BranchContext';
import Tooltip from 'components/ui/Tooltip';
import { useViewOnly } from '../../../../contexts/AuthContext';
import ClassTypePanel from '../calendar/ClassTypePanel';
import AddClassPanel from '../calendar/AddClassPanel';
import { WEEKDAYS } from '../calendar/classes';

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

const ServiceManagementPanel = () => {
  const navigate = useNavigate();
  const { orgSlug } = useParams();
  const { isSpa, isFitness } = useIndustry();
  const viewOnly = useViewOnly();
  // Fitness studios: group classes are listed beside private sessions, under their own words.
  const word = isFitness ? 'class or session' : 'service';
  const [onCalendar, setOnCalendar] = useState(null); // { [serviceId]: { weekdays, oneOff } }
  const [typeFilter, setTypeFilter] = useState('all');
  const [chooseType, setChooseType] = useState(false);
  const [panel, setPanel] = useState(null); // { type: 'classType', service } | { type: 'add', typeId }
  const [justSaved, setJustSaved] = useState(null); // the class type just created: offer "Add to calendar"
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
    if (typeFilter === 'class' && !service.is_class) return false;
    if (typeFilter === 'private' && service.is_class) return false;
    return true;
  });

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
    if (!staffIndex || !activeBranchId || activeBranchId === OVERALL_BRANCH_ID || s.requires_therapist === false || s.is_class) return null;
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
    const [result, staffIdx, combos] = await Promise.all([fetchServicesForManagement(...(isFitness ? [{ includeClasses: true }] : [])), fetchServiceStaffIndex(), fetchServiceComboPrices()]);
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
  }, [isFitness]);

  useEffect(() => {
    loadCategories();
    loadServices();
  }, [loadCategories, loadServices]);

  const loadOnCalendar = useCallback(async () => {
    if (!isFitness || !activeBranchId) return;
    const r = await fetchClassesOnCalendar(activeBranchId);
    if (r.error) setError(r.error.message);
    setOnCalendar(r.data);
  }, [isFitness, activeBranchId]);
  useEffect(() => { loadOnCalendar(); }, [loadOnCalendar]);

  const oneBranch = !!activeBranchId && activeBranchId !== OVERALL_BRANCH_ID;
  const calendarText = (s) => {
    if (!s.is_class || !onCalendar) return '—';
    const e = onCalendar[s.id];
    if (!e) return 'Not on the calendar';
    return e.weekdays.length ? e.weekdays.map((d) => WEEKDAYS[d].slice(0, 3)).join(', ') : 'One time';
  };
  const needsCalendar = (s) => !!s.is_class && s.is_active && !!onCalendar && !onCalendar[s.id] && oneBranch && !viewOnly;
  const typeLabel = (s) => (s.is_class ? 'Group class' : 'Private session');
  const addToCalendar = (id) => (
    <button type="button" onClick={(e) => { e.stopPropagation(); setJustSaved(null); setPanel({ type: 'add', typeId: id }); }}
      className="text-primary font-body-medium text-xs hover:underline whitespace-nowrap min-h-[28px]">
      Add to calendar
    </button>
  );

  const openSessionForm = () => navigate(`/${orgSlug}/services/new`);
  const handleOpenCreate = () => (isFitness ? setChooseType(true) : openSessionForm());
  const handleOpenEdit = (service) => (service.is_class ? setPanel({ type: 'classType', service }) : navigate(`/${orgSlug}/services/${service.id}`));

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
        setError(confirmDelete.is_class
          ? `"${confirmDelete.name}" has been on the calendar, so it can't be deleted. Turn it off instead.`
          : `"${confirmDelete.name}" has booking history, so it can't be deleted. Deactivate it instead to hide it from new bookings.`);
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
        <p className="font-body text-sm text-text-secondary">Loading {isFitness ? 'classes and sessions' : 'services'}...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          {/* Phone: no heading (the page title is already "Services"); desktop keeps it. */}
          <h3 className="hidden md:block font-heading font-heading-semibold text-lg text-text-primary">{isFitness ? 'Classes & sessions' : 'Service Management'}</h3>
          <p className="font-body text-sm text-text-secondary">
            {isFitness ? `${services.length} ${services.length === 1 ? 'class or session' : 'classes and sessions'}` : `${services.length} service${services.length !== 1 ? 's' : ''}`} configured — price changes affect future bookings only
          </p>
        </div>
        <Button variant="primary" size="sm" iconName="Plus" iconSize={16} onClick={() => handleOpenCreate()} className="whitespace-nowrap shrink-0">
          <span className="md:hidden">Add</span><span className="hidden md:inline">{isFitness ? 'Add class or session' : 'Add Service'}</span>
        </Button>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-sm">
          <Icon name="AlertCircle" size={16} />
          <span>{error}</span>
          <button onClick={() => setError(null)} className="ml-auto"><Icon name="X" size={14} /></button>
        </div>
      )}

      {justSaved && (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3 bg-success/10 border border-success/20 rounded-spa text-sm text-text-primary">
          <span>{justSaved.name} is saved. Next, choose when it runs.</span>
          {oneBranch ? addToCalendar(justSaved.id) : <span className="text-text-secondary">Choose a location to add it to the calendar.</span>}
          <button type="button" aria-label="Dismiss" onClick={() => setJustSaved(null)} className="ml-auto text-text-secondary"><Icon name="X" size={14} /></button>
        </div>
      )}

      {/* Filter Bar */}
      <FilterBar
        search={{
          value: searchQuery,
          onChange: setSearchQuery,
          placeholder: isFitness ? 'Search by name...' : 'Search by service name...',
        }}
        filters={[
          ...(isFitness ? [{
            value: typeFilter,
            onChange: setTypeFilter,
            options: [
              { value: 'all', label: 'All Types' },
              { value: 'class', label: 'Group class' },
              { value: 'private', label: 'Private session' },
            ],
          }] : []),
          {
            value: categoryFilter,
            onChange: setCategoryFilter,
            options: [
              { value: 'all', label: 'All Categories' },
              ...categories.map((cat) => ({ value: cat.name, label: cat.name })),
            ],
          },
          {
            value: statusFilter,
            onChange: setStatusFilter,
            options: [
              { value: 'all', label: 'All Status' },
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ],
          },
        ]}
        resultCount={{ filtered: filteredServices.length, total: services.length }}
        hasActiveFilters={searchQuery || categoryFilter !== 'all' || statusFilter !== 'all' || typeFilter !== 'all'}
        onClear={() => {
          setSearchQuery('');
          setCategoryFilter('all');
          setStatusFilter('all');
          setTypeFilter('all');
        }}
      />

      {phone && (
        <div className="bg-surface border border-border spa-border-radius-lg overflow-hidden" data-testid="services-cards">
          {filteredServices.length === 0 ? (
            <p className="px-4 py-8 text-center text-text-secondary font-body text-sm">
              {services.length === 0 ? (
                <>No {isFitness ? 'classes or sessions' : 'services'} yet. <button type="button" onClick={() => handleOpenCreate()} className="text-primary font-body-medium hover:underline">Add the first {isFitness ? 'one' : 'service'}</button></>
              ) : `No ${isFitness ? 'classes or sessions' : 'services'} match your filters.`}
            </p>
          ) : filteredServices.map((s) => {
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
                  {isFitness && (
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-text-secondary">
                      <span className="truncate">{typeLabel(s)}{s.is_class && onCalendar ? ` · ${calendarText(s)}` : ''}</span>
                      {needsCalendar(s) && addToCalendar(s.id)}
                    </div>
                  )}
                </div>
                <button type="button" onClick={(e) => { e.stopPropagation(); handleToggle(s); }} aria-label={s.is_active ? `Deactivate ${s.name}` : `Activate ${s.name}`}
                  className="shrink-0 w-11 h-11 grid place-items-center">
                  <span className={`relative inline-flex h-6 w-10 items-center rounded-full spa-transition-fast ${s.is_active ? 'bg-success' : 'bg-border'}`}>
                    <span className={`inline-block h-[18px] w-[18px] rounded-full bg-white spa-transition-fast transform ${s.is_active ? 'translate-x-[19px]' : 'translate-x-[3px]'}`} />
                  </span>
                </button>
                <button type="button" onClick={(e) => { e.stopPropagation(); setMenuFor(s); }} aria-label={`More actions for ${s.name}`}
                  className="shrink-0 w-11 h-11 grid place-items-center text-text-secondary">
                  <Icon name="MoreVertical" size={18} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Table */}
      {!phone && <div className="bg-surface border border-border rounded-spa overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="bg-background border-b border-border">
              <th className="text-left px-4 py-3 font-body font-body-medium text-sm text-text-secondary">{isFitness ? 'Name' : 'Service Name'}</th>
              {isFitness && <th className="text-left px-4 py-3 font-body font-body-medium text-sm text-text-secondary">Type</th>}
              {isFitness && <th className="text-left px-4 py-3 font-body font-body-medium text-sm text-text-secondary">On the calendar</th>}
              <th className="text-left px-4 py-3 font-body font-body-medium text-sm text-text-secondary hidden lg:table-cell">Category</th>
              <th className="text-left px-4 py-3 font-body font-body-medium text-sm text-text-secondary">Duration</th>
              <th className="text-left px-4 py-3 font-body font-body-medium text-sm text-text-secondary">Price</th>
              <th className="text-left px-4 py-3 font-body font-body-medium text-sm text-text-secondary hidden md:table-cell">Description</th>
              <th className="text-left px-4 py-3 font-body font-body-medium text-sm text-text-secondary">Status</th>
              <th className="text-right px-4 py-3 font-body font-body-medium text-sm text-text-secondary">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredServices.length === 0 ? (
              <tr>
                <td colSpan={isFitness ? 9 : 7} className="px-4 py-8 text-center text-text-secondary font-body text-sm">
                  {services.length === 0 ? (
                    <>No {isFitness ? 'classes or sessions' : 'services'} yet. <button type="button" onClick={() => handleOpenCreate()} className="text-primary font-body-medium hover:underline">Add the first {isFitness ? 'one' : 'service'}</button></>
                  ) : `No ${isFitness ? 'classes or sessions' : 'services'} match your filters.`}
                </td>
              </tr>
            ) : (
              filteredServices.map((s) => (
                <tr key={s.id} className={`border-b border-border last:border-b-0 ${rowTone(false, flashId === s.id)}`}>
                  <td className={`px-4 py-3 font-body font-body-medium text-sm text-text-primary ${rowBar(flashId === s.id)}`}>{s.name}{staffChip(s) && <span data-staff-chip className="ml-2 align-middle px-1.5 py-0.5 rounded-sm bg-background text-[10px] font-medium text-text-secondary">{staffChip(s)}</span>}</td>
                  {isFitness && <td className="px-4 py-3 font-body text-sm text-text-secondary whitespace-nowrap">{typeLabel(s)}</td>}
                  {isFitness && (
                    <td className="px-4 py-3 font-body text-sm text-text-secondary">
                      {calendarText(s)}{needsCalendar(s) && <div>{addToCalendar(s.id)}</div>}
                    </td>
                  )}
                  <td className="px-4 py-3 font-body text-sm text-text-secondary hidden lg:table-cell">{s.category || (isSpa ? 'Spa' : '—')}</td>
                  <td className="px-4 py-3 font-body text-sm text-text-secondary">{s.duration_minutes} min</td>
                  <td className="px-4 py-3 font-data text-sm text-text-primary">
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
                    ) : (
                      priceText(s)
                    )}
                  </td>
                  <td className="px-4 py-3 font-body text-sm text-text-secondary hidden md:table-cell max-w-[200px] truncate">
                    {s.description || '—'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-caption ${
                      s.is_active
                        ? 'bg-success/10 text-success'
                        : 'bg-text-secondary/10 text-text-secondary'
                    }`}>
                      {s.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-2">
                      <Tooltip label="Edit" className="contents"><button aria-label="Edit"
                        onClick={() => handleOpenEdit(s)}
                        className="p-1.5 rounded-sm hover:bg-background spa-transition-fast text-text-secondary hover:text-text-primary"
                      >
                        <Icon name="Pencil" size={16} />
                      </button></Tooltip>
                      <Tooltip label="Delete" className="contents"><button aria-label="Delete"
                        onClick={() => setConfirmDelete(s)}
                        className="p-1.5 rounded-sm hover:bg-error/10 spa-transition-fast text-text-secondary hover:text-error"
                      >
                        <Icon name="Trash2" size={16} />
                      </button></Tooltip>
                      <Tooltip label={s.is_active ? 'Deactivate' : 'Activate'} className="contents"><button aria-label={s.is_active ? 'Deactivate' : 'Activate'}
                        onClick={() => handleToggle(s)}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full spa-transition-fast ${
                          s.is_active ? 'bg-success' : 'bg-border'
                        }`}
                      >
                        <span className={`inline-block h-4 w-4 rounded-full bg-white spa-transition-fast transform ${
                          s.is_active ? 'translate-x-6' : 'translate-x-1'
                        }`} />
                      </button></Tooltip>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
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
            <SheetRow icon="Pencil" label={menuFor.is_class ? 'Edit class' : 'Edit service'} className="min-h-[52px]" onClick={() => { const s = menuFor; setMenuFor(null); handleOpenEdit(s); }} trailing={<span />} />
            <SheetRow icon={menuFor.is_active ? 'EyeOff' : 'Eye'} label={menuFor.is_active ? 'Deactivate' : 'Activate'} className="min-h-[52px]" onClick={() => { const s = menuFor; setMenuFor(null); handleToggle(s); }} trailing={<span />} />
            <SheetRow icon="Trash2" label="Delete…" danger className="min-h-[52px]" onClick={() => { const s = menuFor; setMenuFor(null); setConfirmDelete(s); }} trailing={<span />} />
          </div>
        </BottomSheet>
      )}

      {undoToast && (
        <div role="status" className="fixed toast-bottom left-4 right-4 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:max-w-[420px] z-toast px-4 py-3 rounded-spa-lg spa-shadow-elevated animate-fade-in flex items-center gap-4 bg-text-primary text-white">
          <span className="flex-1 min-w-0 truncate font-body text-sm">{undoToast.msg}</span>
          {undoToast.undo && <button type="button" onClick={undoToast.undo} className="shrink-0 min-h-touch -my-2 px-2 text-sm font-semibold text-[#9BD48F]">Undo</button>}
        </div>
      )}

      {/* Deactivate / delete: small centred confirms (create / edit open the service detail page) */}
      {confirmToggle && (
        <ConfirmDialog
          title={confirmToggle.is_class ? 'Deactivate class?' : 'Deactivate service?'}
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
          title={confirmDelete.is_class ? 'Delete class?' : 'Delete service?'}
          message={`"${confirmDelete.name}" will be permanently deleted. This action cannot be undone. ${confirmDelete.is_class ? 'A class that was ever on the calendar cannot be deleted; turn it off instead.' : 'Services with booking history cannot be deleted; deactivate them instead to hide them from new bookings.'}`}
          confirmLabel="Delete"
          requireReason={false}
          isSubmitting={deleting}
          onConfirm={handleDelete}
          onClose={() => !deleting && setConfirmDelete(null)}
        />
      )}

      <BottomSheet isOpen={chooseType} title="Add class or session" onClose={() => setChooseType(false)}>
        <div className="px-4 pb-3">
          <SheetRow icon="Users" label="Group class" className="min-h-[52px]" onClick={() => { setChooseType(false); setPanel({ type: 'classType', service: null }); }} trailing={<span />} />
          <SheetRow icon="User" label="Private session" className="min-h-[52px]" onClick={() => { setChooseType(false); openSessionForm(); }} trailing={<span />} />
        </div>
      </BottomSheet>

      {panel?.type === 'classType' && (
        <ClassTypePanel
          key={panel.service?.id || 'new'}
          type={panel.service}
          onClose={() => setPanel(null)}
          onSaved={({ id, name, created }) => { setPanel(null); if (created) setJustSaved({ id, name }); loadServices(); }}
        />
      )}
      {panel?.type === 'add' && (
        <AddClassPanel
          branchId={activeBranchId}
          initial={{ typeId: panel.typeId }}
          onClose={() => setPanel(null)}
          onSaved={(message) => { setPanel(null); showUndo({ msg: message }); loadOnCalendar(); }}
        />
      )}
    </div>
  );
};

export default ServiceManagementPanel;
