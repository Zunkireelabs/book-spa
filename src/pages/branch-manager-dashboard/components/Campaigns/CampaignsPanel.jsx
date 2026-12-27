import { LinkButton } from 'components/base/buttons/link-button';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Icon from '../../../../components/AppIcon';
import Button from '../../../../components/ui/Button';
import ConfirmDialog from '../../../../components/ui/ConfirmDialog';
import { useFlashRow, rowTone, rowBar } from '../../../../components/ui/PanelFormKit';
import CampaignFormPanel from './CampaignFormPanel';
import { friendlyError } from '../../../../utils/friendlyError';
import {
  fetchCampaignsForManagement,
  fetchServicesForManagement,
  fetchCategoriesForManagement,
  toggleCampaignActive,
  deleteCampaign,
} from '../../../../services/api';
import { toDateInputValue } from '../../../../utils/date';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { StatusPill } from '../Area/listKit';
import HeaderSlot from 'components/ui/HeaderSlot';

function formatDate(d) {
  return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// A campaign's real-world status is derived from is_active + today vs. its
// date window — not a stored column, so it can never drift out of sync.
function campaignStatus(campaign) {
  if (!campaign.is_active) return 'disabled';
  const today = toDateInputValue(new Date());
  if (today < campaign.start_date) return 'scheduled';
  if (today > campaign.end_date) return 'ended';
  return 'live';
}
const CAMPAIGN_STATUS = {
  live: { label: 'Live', dot: '#10B981', pill: 'bg-[#ECFDF5] text-[#065F46]' },
  scheduled: { label: 'Scheduled', dot: '#F59E0B', pill: 'bg-[#FEF3C7] text-[#92400E]' },
  ended: { label: 'Ended', dot: '#9CA3AF', pill: 'bg-[#F3F4F6] text-[#4B5563]' },
  disabled: { label: 'Disabled', dot: '#9CA3AF', pill: 'bg-[#F3F4F6] text-[#4B5563]' },
};

const CampaignsPanel = () => {
  const [campaigns, setCampaigns] = useState([]);
  const [services, setServices] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [panel, setPanel] = useState(null); // { campaign? } while the New / Edit panel is open
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [flashId, flash] = useFlashRow();

  const hasLoadedRef = useRef(false);
  const loadAll = useCallback(async () => {
    if (!hasLoadedRef.current) setLoading(true);
    setError(null);
    const [campaignsResult, servicesResult, categoriesResult] = await Promise.all([
      fetchCampaignsForManagement(),
      fetchServicesForManagement(),
      fetchCategoriesForManagement(),
    ]);
    if (campaignsResult.error) {
      setError(friendlyError(campaignsResult.error, 'Failed to load campaigns.'));
    } else {
      setCampaigns(campaignsResult.data || []);
    }
    setServices(servicesResult.data || []);
    setCategories(categoriesResult.data || []);
    hasLoadedRef.current = true;
    setLoading(false);
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);
  const sel = useRowSelection(useMemo(() => campaigns.map((c) => String(c.id)), [campaigns]));
  const tableRef = useRef(null);

  const handleToggle = async (campaign) => {
    setError(null);
    const result = await toggleCampaignActive({ campaignId: campaign.id, isActive: !campaign.is_active });
    if (result.error) {
      setError(friendlyError(result.error, 'Toggle failed.'));
    } else {
      await loadAll();
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    setError(null);
    const result = await deleteCampaign({ campaignId: confirmDelete.id });
    if (result.error) {
      setError(friendlyError(result.error, 'Delete failed.'));
    } else {
      await loadAll();
    }
    setConfirmDelete(null);
    setDeleting(false);
  };

  if (loading) {
    return (
      <div className="text-center py-12">
        <div className="animate-spin w-8 h-8 border-2 border-primary border-t-transparent rounded-full mx-auto mb-3" />
        <p className="font-body text-sm text-text-secondary">Loading campaigns...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 xl:-mt-3">
      <HeaderSlot>
        <div className="flex items-center max-md:items-start gap-3 min-w-0">
          <h1 className="text-title-2-medium text-text-primary shrink-0">Campaigns</h1>
          <span className="hidden xl:block truncate text-body-regular text-text-tertiary">
            {campaigns.length} campaign{campaigns.length !== 1 ? 's' : ''} — named promotions for specific services/categories on specific days
          </span>
          <Button variant="primary" iconName="Plus" onClick={() => setPanel({})} className="ml-auto shrink-0 lg:-my-1.5">
            Add Campaign
          </Button>
        </div>
      </HeaderSlot>
      <p className="text-body-regular text-text-tertiary xl:hidden">
        {campaigns.length} campaign{campaigns.length !== 1 ? 's' : ''} — named promotions for specific services/categories on specific days
      </p>

      {error && (
        <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-sm">
          <Icon name="AlertCircle" size={16} />
          <span>{error}</span>
          <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label="Dismiss" onClick={() => setError(null)} className="ml-auto" />
        </div>
      )}

      <div className="bg-surface border border-border rounded-2xl overflow-hidden">
        <BulkBar sel={sel} tableRef={tableRef} name="campaigns" />
        <Table ref={tableRef} {...sel.props} aria-label="Campaigns" size="sm" className={campaigns.length ? "min-w-[560px]" : ""}>
          <TableHeader>
              {selectColumn()}
              <TableColumn id="c1" isRowHeader>Name</TableColumn>
              <TableColumn id="c2">Dates</TableColumn>
              <TableColumn id="c3">Discount</TableColumn>
              <TableColumn id="c4" className="hidden md:table-cell">Applies to</TableColumn>
              <TableColumn id="c5">Status</TableColumn>
              {actionColumn('', 3)}
          </TableHeader>
          <TableBody
            renderEmptyState={() => (
              <div className="px-4 py-8 text-center text-text-secondary font-body text-sm">
                No campaigns yet. <LinkButton type="button" onClick={() => setPanel({})} variant="primary" size="small">Add the first campaign</LinkButton>
              </div>
            )}
          >
            {
              campaigns.map((c) => {
                const status = campaignStatus(c);
                const linkedCount = (c.service_ids?.length || 0) + (c.category_ids?.length || 0);
                return (
                  <TableRow key={c.id} id={String(c.id)} aria-selected={panel?.campaign?.id === c.id || undefined} className={`${rowTone(panel?.campaign?.id === c.id, flashId === c.id)}`}>
                    {selectCell(c.name)}
                    <TableCell className={`font-body font-body-medium text-sm text-text-primary ${rowBar(panel?.campaign?.id === c.id || flashId === c.id)}`}>{c.name}</TableCell>
                    <TableCell className="font-body text-sm text-text-secondary">{formatDate(c.start_date)} – {formatDate(c.end_date)}</TableCell>
                    <TableCell className=" text-sm text-text-primary">{c.discount_percent}%</TableCell>
                    <TableCell className="font-body text-sm text-text-secondary hidden md:table-cell">
                      {c.category_ids?.length > 0 && `${c.category_ids.length} categor${c.category_ids.length !== 1 ? 'ies' : 'y'}`}
                      {c.category_ids?.length > 0 && c.service_ids?.length > 0 && ', '}
                      {c.service_ids?.length > 0 && `${c.service_ids.length} service${c.service_ids.length !== 1 ? 's' : ''}`}
                      {linkedCount === 0 && '—'}
                    </TableCell>
                    <TableCell>
                      <StatusPill status={status} config={CAMPAIGN_STATUS} />
                    </TableCell>
                    {actionCell(<RowMenu label={c.name} items={[
                      { label: 'Edit', icon: 'Pencil', onClick: () => setPanel({ campaign: c }) },
                      { label: c.is_active ? 'Disable' : 'Enable', icon: c.is_active ? 'EyeOff' : 'Eye', onClick: () => handleToggle(c) },
                      { label: 'Delete', icon: 'Trash2', danger: true, onClick: () => setConfirmDelete(c) },
                    ]} />, 3)}
                  </TableRow>
                );
              })
            }
          </TableBody>
        </Table>
      </div>

      {confirmDelete && (
        <ConfirmDialog
          title="Delete campaign?"
          message={`"${confirmDelete.name}" will be permanently deleted. This action cannot be undone.`}
          confirmLabel="Delete"
          requireReason={false}
          isSubmitting={deleting}
          onConfirm={handleDelete}
          onClose={() => !deleting && setConfirmDelete(null)}
        />
      )}

      {panel && (
        <CampaignFormPanel
          campaign={panel.campaign}
          services={services}
          categories={categories}
          onClose={() => setPanel(null)}
          onSaved={(id, isNew) => { setPanel(null); loadAll(); if (isNew && id) flash(id); }}
        />
      )}
    </div>
  );
};

export default CampaignsPanel;
