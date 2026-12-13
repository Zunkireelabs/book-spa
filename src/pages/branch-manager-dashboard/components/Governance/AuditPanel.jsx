import { friendlyError } from '../../../../utils/friendlyError';
import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import Icon from '../../../../components/AppIcon';
import Button from '../../../../components/ui/Button';
import CustomSelect from '../../../../components/ui/CustomSelect';
import { PageNav } from '../Area/listKit';
import { fetchAuditLogs } from '../../../../services/api';
import { useIndustry } from '../../../../hooks/useIndustry';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';

const TABLE_OPTIONS = [
  { value: '', label: 'All Tables' },
  { value: 'bookings', label: 'Bookings' },
  { value: 'payments', label: 'Payments' },
  { value: 'daily_reports', label: 'Daily Reports' },
  { value: 'services', label: 'Services' },
  { value: 'rooms', label: 'Rooms' },
  { value: 'therapists', label: 'Therapists' },
];

const ACTION_BADGES = {
  INSERT: 'bg-green-100 text-green-700',
  UPDATE: 'bg-purple-100 text-purple-700',
  AVAILABILITY_OVERRIDE: 'bg-amber-100 text-amber-700',
};

const PAGE_SIZE = 20;

function formatTimestamp(isoStr) {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  return d.toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

function JsonViewer({ data, label }) {
  if (!data) return <span className="text-text-tertiary italic text-xs">null</span>;

  return (
    <div>
      <p className="font-caption font-caption-normal text-xs text-text-secondary mb-1">{label}</p>
      <pre className="bg-background border border-border rounded-spa p-3 text-xs font-mono overflow-x-auto max-h-64 overflow-y-auto whitespace-pre-wrap wrap-break-word">
        {JSON.stringify(data, null, 2)}
      </pre>
    </div>
  );
}

// A plain function (not a component): react-aria collections need rows as direct children.
function auditRows(log, expanded, toggle) {
  const badgeClass = ACTION_BADGES[log.action_type] || 'bg-gray-100 text-gray-700';
  const rows = [
    <TableRow
      key={log.id}
      id={String(log.id)}
      onAction={() => toggle(log.id)}
      className="cursor-pointer hover:bg-background-secondary-hover"
    >
      {selectCell(`${log.table_name} ${log.action_type}`)}
      <TableCell>
        <div className="flex items-center space-x-1">
          <Icon
            name={expanded ? 'ChevronDown' : 'ChevronRight'}
            size={14}
            className="text-text-tertiary"
          />
          <span className="font-body text-xs text-text-secondary">
            {formatTimestamp(log.changed_at)}
          </span>
        </div>
      </TableCell>
      <TableCell>
        <span className="font-body font-body-medium text-sm text-text-primary">
          {log.table_name}
        </span>
      </TableCell>
      <TableCell>
        <span className={`inline-flex items-center px-2 py-0.5 rounded-sm text-xs font-caption font-caption-normal ${badgeClass}`}>
          {log.action_type}
        </span>
      </TableCell>
      <TableCell>
        <span className="font-body text-sm text-text-secondary">
          {log.changed_by_name}
        </span>
      </TableCell>
      <TableCell>
        <span className="font-mono text-xs text-text-tertiary truncate block max-w-[180px]">
          {log.record_id}
        </span>
      </TableCell>
      {actionCell(<RowMenu label={`${log.table_name} ${log.action_type}`} items={[
        { label: expanded ? 'Hide details' : 'Show details', icon: expanded ? 'ChevronUp' : 'ChevronDown', onClick: () => toggle(log.id) },
      ]} />)}
    </TableRow>,
  ];
  if (expanded) {
    rows.push(
      <TableRow key={`${log.id}::detail`} id={`${log.id}::detail`} isDisabled className="bg-background-secondary-default">
        <TableCell />
        <TableCell colSpan={5}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <JsonViewer data={log.old_data} label="Old Data" />
            <JsonViewer data={log.new_data} label="New Data" />
          </div>
        </TableCell>
        <TableCell />
      </TableRow>
    );
  }
  return rows;
}

const AuditPanel = ({ branchId, initialRecordId = '' }) => {
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const toggleExpanded = useCallback((id) => setExpandedIds((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), []);
  const { staffLabelPlural, enableRooms, locationLabelPlural } = useIndustry();
  const tableOptions = TABLE_OPTIONS.filter((o) => enableRooms || o.value !== 'rooms')
    .map((o) => o.value === 'therapists' ? { ...o, label: staffLabelPlural } : o.value === 'rooms' ? { ...o, label: locationLabelPlural } : o);
  const [logs, setLogs] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(0);
  const [hasSearched, setHasSearched] = useState(false);

  // Filter state
  const [tableName, setTableName] = useState('');
  const [recordId, setRecordId] = useState(initialRecordId);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [initialSearchDone, setInitialSearchDone] = useState(false);

  const totalPages = Math.ceil(totalCount / PAGE_SIZE);
  const sel = useRowSelection(useMemo(() => logs.map((l) => String(l.id)), [logs]));
  const tableRef = useRef(null);

  // Auto-search if initialRecordId is provided (deep-link from booking details)
  useEffect(() => {
    if (initialRecordId && !initialSearchDone) {
      setInitialSearchDone(true);
      setRecordId(initialRecordId);
      // Trigger search in next tick after state is set
      const doSearch = async () => {
        setLoading(true);
        setError(null);
        const result = await fetchAuditLogs({
          branchId,
          recordId: initialRecordId,
          limit: PAGE_SIZE,
          offset: 0,
        });
        if (result.error) {
          setError(friendlyError(result.error, 'Failed to load audit logs.'));
          setLogs([]);
          setTotalCount(0);
        } else {
          setLogs(result.data || []);
          setTotalCount(result.count);
        }
        setLoading(false);
        setHasSearched(true);
      };
      doSearch();
    }
  }, [initialRecordId, initialSearchDone, branchId]);

  const loadLogs = useCallback(async (pageNum = 0) => {
    setLoading(true);
    setError(null);

    const result = await fetchAuditLogs({
      branchId,
      tableName: tableName || undefined,
      recordId: recordId.trim() || undefined,
      fromDate: fromDate || undefined,
      toDate: toDate || undefined,
      limit: PAGE_SIZE,
      offset: pageNum * PAGE_SIZE,
    });

    if (result.error) {
      setError(friendlyError(result.error, 'Failed to load audit logs.'));
      setLogs([]);
      setTotalCount(0);
    } else {
      setLogs(result.data || []);
      setTotalCount(result.count);
    }

    setLoading(false);
    setHasSearched(true);
  }, [branchId, tableName, recordId, fromDate, toDate]);

  const handleSearch = (e) => {
    e.preventDefault();
    setPage(0);
    loadLogs(0);
  };

  const handlePageChange = (newPage) => {
    setPage(newPage);
    loadLogs(newPage);
  };

  const handleReset = () => {
    setTableName('');
    setRecordId('');
    setFromDate('');
    setToDate('');
    setLogs([]);
    setTotalCount(0);
    setPage(0);
    setHasSearched(false);
    setError(null);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h2 className="font-heading font-heading-semibold text-xl text-text-primary mb-1">
          Audit Log
        </h2>
        <p className="font-body text-sm text-text-secondary">
          Read-only governance view of all tracked changes. No data can be modified from this panel.
        </p>
      </div>

      {/* Filters */}
      <form onSubmit={handleSearch} className="bg-surface border border-border rounded-spa p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 items-end">
          {/* Table filter */}
          <div>
            <label htmlFor="audit-table-filter" className="block font-body font-body-medium text-xs text-text-secondary mb-1">
              Table
            </label>
            <CustomSelect
              value={tableName}
              onChange={(val) => setTableName(val)}
              options={tableOptions}
              size="md"
            />
          </div>

          {/* Date from */}
          <div>
            <label className="block font-body font-body-medium text-xs text-text-secondary mb-1">
              From Date
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full px-3 py-2 bg-background border border-border rounded-spa text-sm font-body text-text-primary focus:outline-hidden focus:ring-2 focus:ring-primary/30 focus:border-primary"
            />
          </div>

          {/* Date to */}
          <div>
            <label className="block font-body font-body-medium text-xs text-text-secondary mb-1">
              To Date
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full px-3 py-2 bg-background border border-border rounded-spa text-sm font-body text-text-primary focus:outline-hidden focus:ring-2 focus:ring-primary/30 focus:border-primary"
            />
          </div>

          {/* Record ID */}
          <div>
            <label className="block font-body font-body-medium text-xs text-text-secondary mb-1">
              Record ID
            </label>
            <input
              type="text"
              value={recordId}
              onChange={(e) => setRecordId(e.target.value)}
              placeholder="UUID..."
              className="w-full px-3 py-2 bg-background border border-border rounded-spa text-sm font-body text-text-primary placeholder:text-text-tertiary focus:outline-hidden focus:ring-2 focus:ring-primary/30 focus:border-primary"
            />
          </div>

          {/* Actions */}
          <div className="flex space-x-2">
            <Button type="submit" variant="primary" iconName="Search" disabled={loading}>
              {loading ? 'Loading...' : 'Search'}
            </Button>
            <Button type="button" variant="ghost" onClick={handleReset} disabled={loading}>
              Reset
            </Button>
          </div>
        </div>
      </form>

      {/* Error */}
      {error && (
        <div className="bg-error/10 border border-error/20 rounded-spa p-4 flex items-center space-x-3">
          <Icon name="AlertCircle" size={20} className="text-error shrink-0" />
          <p className="font-body text-sm text-error">{error}</p>
        </div>
      )}

      {/* Results */}
      {hasSearched && !error && (
        <div className="bg-surface border border-border rounded-spa overflow-hidden">
          {/* Count header */}
          <div className="px-4 py-3 border-b border-border flex items-center justify-between">
            <p className="font-body font-body-medium text-sm text-text-secondary">
              {totalCount} {totalCount === 1 ? 'entry' : 'entries'} found
            </p>
            {totalPages > 1 && (
              <p className="font-body text-xs text-text-tertiary">
                Page {page + 1} of {totalPages}
              </p>
            )}
          </div>

          {/* Table */}
          {logs.length > 0 ? (
            <>
              <BulkBar sel={sel} tableRef={tableRef} name="audit-log" />
              <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Audit log" size="sm">
                <TableHeader>
                    {selectColumn()}
                    <TableColumn id="c1" isRowHeader className="uppercase tracking-wide">
                      Timestamp
                    </TableColumn>
                    <TableColumn id="c2" className="uppercase tracking-wide">
                      Table
                    </TableColumn>
                    <TableColumn id="c3" className="uppercase tracking-wide">
                      Action
                    </TableColumn>
                    <TableColumn id="c4" className="uppercase tracking-wide">
                      Changed By
                    </TableColumn>
                    <TableColumn id="c5" className="uppercase tracking-wide">
                      Record ID
                    </TableColumn>
                    {actionColumn()}
                </TableHeader>
                <TableBody>
                  {logs.flatMap((log) => auditRows(log, expandedIds.has(log.id), toggleExpanded))}
                </TableBody>
              </Table>
            </>
          ) : (
            <div className="px-4 py-12 text-center">
              <Icon name="FileSearch" size={40} className="text-text-tertiary mx-auto mb-3" />
              <p className="font-body font-body-medium text-text-secondary">No audit entries found</p>
              <p className="font-body text-sm text-text-tertiary mt-1">
                Try adjusting your filters or date range.
              </p>
            </div>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="px-4 py-3 border-t border-border flex items-center justify-between">
              <span className="text-caption-1-regular text-text-tertiary tabular-nums">{page * PAGE_SIZE + 1}–{Math.min(totalCount, (page + 1) * PAGE_SIZE)} of {totalCount}</span>
              <div className={loading ? 'pointer-events-none opacity-60' : ''}><PageNav page={page + 1} pageCount={totalPages} onPage={(n) => handlePageChange(n - 1)} /></div>
            </div>
          )}
        </div>
      )}

      {/* Initial state — before first search */}
      {!hasSearched && !loading && (
        <div className="bg-surface border border-border rounded-spa px-4 py-12 text-center">
          <Icon name="Shield" size={40} className="text-text-tertiary mx-auto mb-3" />
          <p className="font-body font-body-medium text-text-secondary">Audit Log Viewer</p>
          <p className="font-body text-sm text-text-tertiary mt-1">
            Use the filters above and click Search to view audit trail entries.
          </p>
        </div>
      )}
    </div>
  );
};

export default AuditPanel;
