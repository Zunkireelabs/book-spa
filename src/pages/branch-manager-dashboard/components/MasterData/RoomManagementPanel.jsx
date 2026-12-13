import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Icon from '../../../../components/AppIcon';
import Button from '../../../../components/ui/Button';
import ConfirmDialog from '../../../../components/ui/ConfirmDialog';
import { useFlashRow, rowTone, rowBar } from '../../../../components/ui/PanelFormKit';
import RoomFormPanel from './RoomFormPanel';
import { friendlyError } from '../../../../utils/friendlyError';
import { useIndustry } from '../../../../hooks/useIndustry';
import {
  fetchRoomsForManagement,
  createRoom,
  updateRoom,
  deleteRoom,
} from '../../../../services/api';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { StatusPill, ACTIVE_STATUS } from '../Area/listKit';

const RoomManagementPanel = ({ branchId }) => {
  const { enableRooms, locationLabel, locationLabelPlural } = useIndustry();
  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedAmenity, setSelectedAmenity] = useState('All');
  const [panel, setPanel] = useState(null); // { room? } while the New / Edit panel is open
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [flashId, flash] = useFlashRow();

  const allUniqueAmenities = useMemo(() => {
    const amenities = new Set();
    rooms.forEach(r => {
      if (r.amenities) {
        r.amenities.forEach(a => amenities.add(a));
      }
    });
    return ['All', ...Array.from(amenities).sort()];
  }, [rooms]);

  const filteredRooms = useMemo(() => {
    const filtered = rooms.filter(room => {
      const matchesSearch = room.name.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesAmenity = selectedAmenity === 'All' || (room.amenities && room.amenities.includes(selectedAmenity));
      return matchesSearch && matchesAmenity;
    });
    return filtered;
  }, [rooms, searchQuery, selectedAmenity]);

  const sel = useRowSelection(useMemo(() => filteredRooms.map((r) => String(r.id)), [filteredRooms]));
  const tableRef = useRef(null);
  const hasLoadedRef = useRef(false);
  const loadRooms = useCallback(async () => {
    if (!branchId) return;
    if (!hasLoadedRef.current) setLoading(true);
    setError(null);
    const result = await fetchRoomsForManagement(branchId);
    
    if (result.error) {
      setError(friendlyError(result.error, 'Failed to load rooms.'));
    } else {
      setRooms(result.data || []);
    }
    hasLoadedRef.current = true;
    setLoading(false);
  }, [branchId]);

  useEffect(() => { loadRooms(); }, [loadRooms, branchId]);

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    setError(null);
    const result = await deleteRoom({ roomId: confirmDelete.id });
    if (result.error) {
      setError(result.error.code === 'HAS_BOOKINGS' || /foreign key|23503/i.test(`${result.error.code || ''} ${result.error.message || ''}`)
        ? `"${confirmDelete.name}" has booking history, so it can't be deleted.`
        : friendlyError(result.error, 'Could not delete.'));
    } else {
      await loadRooms();
    }
    setConfirmDelete(null);
    setDeleting(false);
  };

  if (!enableRooms) return null;

  if (loading) {
    return (
      <div className="text-center py-12">
        <div className="animate-spin w-8 h-8 border-2 border-primary border-t-transparent rounded-full mx-auto mb-3" />
        <p className="text-sm text-text-secondary">Loading {locationLabelPlural}...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="font-heading font-heading-semibold text-lg text-text-primary">{locationLabel} Management</h3>
          <p className="font-body text-sm text-text-secondary">{rooms.length} {locationLabelPlural} configured</p>
        </div>
        <Button variant="primary" iconName="Plus" onClick={() => setPanel({})}>
          Add {locationLabel}
        </Button>
      </div>

      <div className="bg-surface border border-border rounded-spa p-3 space-y-3">
        <div className="relative">
          <Icon name="Search" size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={"Search " + locationLabelPlural + "..."}
            className="w-full pl-9 pr-4 py-2 bg-background border border-border rounded-spa font-body text-sm focus:outline-hidden focus:ring-1 focus:ring-primary focus:border-primary"
          />
        </div>
        {allUniqueAmenities.length > 1 && (
          <div className="flex flex-wrap gap-2 items-center">
            <span className="text-[10px] text-text-secondary uppercase font-bold mr-1">Filter by Feature:</span>
            {allUniqueAmenities.map(amenity => (
              <Button key={amenity} size="xs" variant={selectedAmenity === amenity ? 'ghost' : 'secondary'} aria-pressed={selectedAmenity === amenity} onClick={() => setSelectedAmenity(amenity)}>{amenity}</Button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 bg-error/10 border border-error/20 rounded-spa text-error text-sm flex items-center gap-2">
          <Icon name="AlertCircle" size={16} />
          <span>{error}</span>
          <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label="Dismiss" onClick={() => setError(null)} className="ml-auto" />
        </div>
      )}

      <div className="bg-surface border border-border rounded-spa overflow-hidden">
        <BulkBar sel={sel} tableRef={tableRef} name="rooms" />
        <Table ref={tableRef} {...sel.props} aria-label="Rooms" size="sm">
          <TableHeader>
              {selectColumn()}
              <TableColumn id="c1" isRowHeader>{locationLabel} Name</TableColumn>
              <TableColumn id="c2">Floor</TableColumn>
              <TableColumn id="c3">Amenities</TableColumn>
              <TableColumn id="c4">Capacity</TableColumn>
              <TableColumn id="c5">Status</TableColumn>
              {actionColumn('', 3)}
          </TableHeader>
          <TableBody
            renderEmptyState={() => (
              <div className="px-4 py-8 text-center text-text-secondary text-sm">
                  {rooms.length === 0 ? (
                    <>No {locationLabelPlural} yet. <Button variant="ghost" size="sm" onClick={() => setPanel({})}>Add the first {locationLabel.toLowerCase()}</Button></>
                  ) : `No ${locationLabelPlural} match your search.`}
              </div>
            )}
          >
            {filteredRooms.map((room) => (
                <TableRow key={room.id} id={String(room.id)} aria-selected={panel?.room?.id === room.id || undefined} className={`${rowTone(panel?.room?.id === room.id, flashId === room.id)}`}>
                  {selectCell(room.name)}
                  <TableCell className={`font-medium text-sm ${rowBar(panel?.room?.id === room.id || flashId === room.id)}`}>{room.name}</TableCell>
                  <TableCell className="text-sm text-text-secondary">{room.floor || '—'}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {room.amenities?.map((a, i) => (
                        <span key={i} className="px-2 py-0.5 rounded-sm bg-primary/5 text-primary text-[10px] uppercase font-bold">{a}</span>
                      )) || <span className="text-text-tertiary italic text-[10px]">No features added</span>}
                    </div>
                  </TableCell>
                  <TableCell className="text-sm text-text-secondary">{room.capacity ?? 1}</TableCell>
                  <TableCell>
                    <StatusPill status={room.is_active ? 'active' : 'inactive'} config={ACTIVE_STATUS} />
                  </TableCell>
                  {actionCell(<RowMenu label={room.name} items={[
                    { label: 'Edit', icon: 'Pencil', onClick: () => setPanel({ room }) },
                    { label: 'Delete', icon: 'Trash2', danger: true, onClick: () => setConfirmDelete(room) },
                  ]} />, 3)}
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </div>

      {confirmDelete && (
        <ConfirmDialog
          title={`Delete ${locationLabel.toLowerCase()}?`}
          message={`"${confirmDelete.name}" will be permanently deleted. This action cannot be undone.`}
          confirmLabel="Delete"
          requireReason={false}
          isSubmitting={deleting}
          onConfirm={handleDelete}
          onClose={() => !deleting && setConfirmDelete(null)}
        />
      )}

      {panel && (
        <RoomFormPanel
          room={panel.room}
          branchId={branchId}
          label={locationLabel}
          onClose={() => setPanel(null)}
          onSaved={(id, isNew) => { setPanel(null); loadRooms(); if (isNew && id) flash(id); }}
        />
      )}
    </div>
  );
};

export default RoomManagementPanel;