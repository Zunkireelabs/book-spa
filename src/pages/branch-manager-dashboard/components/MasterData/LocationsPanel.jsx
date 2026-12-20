import { SettingsAction, SettingsError, settingsCard } from '../Settings/SettingsKit';
import { Menu, MenuItem } from 'components/ui/ListToolbarKit';
import React, { useState, useEffect, useCallback } from 'react';
import Button from 'components/ui/Button';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import AddLocationDrawer from '../../../location-detail/components/AddLocationDrawer';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { actionColumn, actionCell } from 'components/ui/TableKit';
import { fetchBranchesForManagement, fetchBranchOpeningHours } from '../../../../services/api';
import { summarizeHours } from '../../../location-detail/components/BranchHoursEditor';


// Settings → Locations (board B7): one card per location with the one-line hours summary and an Active / Inactive chip.
// The whole card opens the edit page; the empty state points at the single action that fixes it.
const LocationsPanel = ({ orgId }) => {
  const navigate = useNavigate();
  const { orgSlug } = useParams();
  const [branches, setBranches] = useState([]);
  const [hoursById, setHoursById] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [params, setParams] = useSearchParams();
  const adding = params.get('add') === '1'; // /locations/new redirects here
  const setAdding = (o) => setParams((p) => { const n = new URLSearchParams(p); o ? n.set('add', '1') : n.delete('add'); return n; }, { replace: true });

  const loadBranches = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    setError(null);
    const result = await fetchBranchesForManagement(orgId);
    if (result.error) {
      setError(`Couldn't load your locations.`);
      setLoading(false);
      return;
    }
    const list = result.data || [];
    setBranches(list);
    setLoading(false);
    // Summaries load after the list is on screen; a failed one just reads "Hours not set".
    const entries = await Promise.all(list.map(async (b) => {
      const r = await fetchBranchOpeningHours(b.id);
      return [b.id, summarizeHours(r.data)];
    }));
    setHoursById(Object.fromEntries(entries));
  }, [orgId]);

  useEffect(() => { loadBranches(); }, [loadBranches]);

  const handleOpenCreate = () => setAdding(true);
  const handleOpenEdit = (branch) => navigate(`/${orgSlug}/locations/${branch.id}`);

  return (
    <div className="space-y-4">
      <AddLocationDrawer isOpen={adding} onOpenChange={setAdding} onCreated={loadBranches} />
      <SettingsAction><Button size="sm" iconName="Plus" onClick={handleOpenCreate}>Add location</Button></SettingsAction>

      {error && (
        <SettingsError>
          {error}
          <Button variant="ghost" size="sm" onClick={loadBranches}>Retry</Button>
        </SettingsError>
      )}

      {loading ? (
        <div className="space-y-2.5">{[0, 1].map(i => <div key={i} className="h-[84px] rounded-2xl bg-background-secondary-default animate-pulse" />)}</div>
      ) : branches.length === 0 && !error ? (
        <div className={`${settingsCard} p-8 text-center`}>
          <p className="text-body-2-regular font-body-semibold text-text-primary">No locations yet</p>
          <p className="mt-1 text-xs text-text-secondary">Add your first location so customers can book and your team can be placed.</p>
          <Button iconName="Plus" className="mt-4" onClick={handleOpenCreate}>Add location</Button>
        </div>
      ) : (
        <>
        <ul aria-label="Locations" className={`md:hidden ${settingsCard} divide-y divide-separator-border`}>
          {branches.map((branch) => (
            <li key={branch.id} className="flex items-start gap-2 p-3">
              <button type="button" onClick={() => handleOpenEdit(branch)} className="min-w-0 flex-1 text-start">
                <span className="block text-body-medium text-text-primary">{branch.name}{!branch.is_active && <span className="text-text-secondary"> · Inactive</span>}</span>
                <span className="block text-caption-1-medium text-text-secondary">{hoursById[branch.id] || 'Loading hours…'}</span>
                <span className="block text-caption-1-medium text-text-secondary">{[branch.address, branch.phone].filter(Boolean).join(' · ') || 'No address or phone yet'}</span>
              </button>
              <Menu title={`Actions for ${branch.name}`} trigger={(open, toggle) => <Button variant="ghost" size="sm" iconOnly iconName="MoreVertical" aria-label={`Actions for ${branch.name}`} aria-expanded={open} onClick={toggle} />}>
            {(close) => (
              <>
                <MenuItem onClick={() => { close(); handleOpenEdit(branch); }}>Edit</MenuItem>
              </>
            )}
          </Menu>
            </li>
          ))}
        </ul>
        <div className={`hidden md:block ${settingsCard} overflow-x-auto`}>
          <Table aria-label="Locations" size="sm">
            <TableHeader>
              <TableColumn id="name" isRowHeader>Branch</TableColumn>
              <TableColumn id="address">Address</TableColumn>
              <TableColumn id="phone">Phone</TableColumn>
              <TableColumn id="status">Status</TableColumn>
              {actionColumn()}
            </TableHeader>
            <TableBody>
              {branches.map((branch) => (
                <TableRow key={branch.id} id={String(branch.id)} onAction={() => handleOpenEdit(branch)} className="cursor-pointer">
                  <TableCell>
                    <span className="block whitespace-nowrap text-body-medium text-text-primary">{branch.name}</span>
                    <span className="block whitespace-nowrap text-caption-1-medium text-text-secondary">{hoursById[branch.id] || 'Loading hours…'}</span>
                  </TableCell>
                  <TableCell className="text-text-secondary">{branch.address || '—'}</TableCell>
                  <TableCell className="whitespace-nowrap text-text-secondary">{branch.phone || '—'}</TableCell>
                  <TableCell><span className={`rounded-md px-1.5 py-0.5 text-caption-1-medium ${branch.is_active ? 'bg-success/10 text-success' : 'bg-background-secondary-default text-text-secondary'}`}>{branch.is_active ? 'Active' : 'Inactive'}</span></TableCell>
                  {actionCell(<Menu title={`Actions for ${branch.name}`} trigger={(open, toggle) => <Button variant="ghost" size="sm" iconOnly iconName="MoreVertical" aria-label={`Actions for ${branch.name}`} aria-expanded={open} onClick={toggle} />}>
            {(close) => (
              <>
                <MenuItem onClick={() => { close(); handleOpenEdit(branch); }}>Edit</MenuItem>
              </>
            )}
          </Menu>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        </>
      )}
    </div>
  );
};

export default LocationsPanel;
