import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import CustomSelect from 'components/ui/CustomSelect';
import PlatformNav from './components/PlatformNav';
import { getRevenueRollup, formatNPR } from 'services/platformApi';
import { PERIOD_PRESETS, getPeriodRange } from 'utils/periodPresets';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

const PlatformDashboard = () => {
  const navigate = useNavigate();
  const [preset, setPreset] = useState('monthly');
  const range = useMemo(() => getPeriodRange(preset), [preset]);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true); setError('');
    getRevenueRollup(range.startDate, range.endDate)
      .then((data) => { if (alive) setRows(data || []); })
      .catch((e) => { if (alive) setError(e.message || 'Failed to load'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [range.startDate, range.endDate]);

  const sel = useRowSelection(useMemo(() => rows.map((r) => String(r.org_id)), [rows]));
  const tableRef = useRef(null);
  const money = (v) => (v == null ? '—' : formatNPR(v));
  const pct = (v) => (v == null ? 'Not configured' : `${Number(v)}%`);

  return (
    <div className="min-h-screen bg-background">
      <PlatformNav />
      <main className="max-w-6xl mx-auto px-6 py-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-heading font-heading-semibold text-xl text-text-primary">Revenue & Commission</h2>
          <div className="w-48">
            <CustomSelect value={preset} onChange={setPreset}
              options={PERIOD_PRESETS.map((p) => ({ value: p.id, label: p.label }))} />
          </div>
        </div>
        <p className="font-body text-sm text-text-secondary">{range.startDate} → {range.endDate}</p>
        <p className="font-body text-xs text-text-secondary">
          Sales are counted once (non-wallet bookings + voucher &amp; membership top-ups). Post-hoc voucher
          voids and membership-deposit refunds are not netted out.
        </p>

        {error && <p className="font-body text-sm text-error">{error}</p>}
        {loading ? (
          <p className="font-body text-sm text-text-secondary">Loading…</p>
        ) : (
          <div className="bg-surface rounded-spa-lg shadow-spa-resting">
            <BulkBar sel={sel} tableRef={tableRef} name="clients" />
            <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Clients" size="sm" className="font-data">
              <TableHeader>
                {selectColumn()}
                <TableColumn id="client" isRowHeader>Client</TableColumn>
                <TableColumn id="sales" className="text-end">Sales (range)</TableColumn>
                <TableColumn id="rate" className="text-end">Rate</TableColumn>
                <TableColumn id="commission" className="text-end">Commission (range)</TableColumn>
                <TableColumn id="owed" className="text-end">Owed to date</TableColumn>
                <TableColumn id="collected" className="text-end">Collected</TableColumn>
                <TableColumn id="net" className="text-end">Net owed</TableColumn>
                {actionColumn()}
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.org_id} id={r.org_id}
                    onAction={() => navigate(`/platform/dashboard/${r.org_id}`)}
                    className="cursor-pointer hover:bg-background-secondary-hover">
                    {selectCell(r.org_name)}
                    <TableCell className="font-body text-text-primary">{r.org_name}</TableCell>
                    <TableCell className="text-end tabular-nums">{money(r.gross_total)}</TableCell>
                    <TableCell className="text-end tabular-nums">{pct(r.active_rate_percent)}</TableCell>
                    <TableCell className="text-end tabular-nums">{money(r.commission_for_range)}</TableCell>
                    <TableCell className="text-end tabular-nums">{money(r.commission_owed_to_date)}</TableCell>
                    <TableCell className="text-end tabular-nums">{money(r.collected_to_date)}</TableCell>
                    <TableCell className="text-end tabular-nums">{money(r.net_owed)}</TableCell>
                    {actionCell(<RowMenu label={r.org_name} items={[{ label: 'Open', icon: 'ExternalLink', onClick: () => navigate(`/platform/dashboard/${r.org_id}`) }]} />)}
                  </TableRow>
                ))}
                {rows.length === 0 && (
                  <TableRow id="empty" isDisabled><TableCell colSpan={9} className="py-6 text-center font-body text-text-secondary">No orgs.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        )}
      </main>
    </div>
  );
};

export default PlatformDashboard;
