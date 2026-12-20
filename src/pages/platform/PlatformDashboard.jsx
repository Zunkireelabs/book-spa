import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { RiShoppingBag3Line, RiPercentLine, RiBankCardLine, RiReceiptLine, RiSearchLine } from '@remixicon/react';
import { Input } from 'components/base/input/input';
import ListCard from 'components/ui/ListCard';
import PeriodPicker, { usePeriod } from 'components/ui/PeriodPicker';
import PlatformShell from './components/PlatformShell';
import { Stats, stat, Grid, Section, Bold } from './components/kit';
import { getRevenueRollup, formatNPR } from 'services/platformApi';

const money = (v) => (v == null ? '—' : formatNPR(v));
const pct = (v) => (v == null ? 'Not configured' : `${Number(v)}%`);
const SALES_NOTE = 'Sales are counted once (non-wallet bookings + voucher & membership top-ups). Post-hoc voucher voids and membership-deposit refunds are not netted out.';

// One component, two pages: /platform/dashboard (overview) and /platform/businesses (the full list).
const PlatformDashboard = () => {
  const navigate = useNavigate();
  const overview = useLocation().pathname === '/platform/dashboard';
  const period = usePeriod('monthly');
  const { from, to } = period;
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true); setError('');
    getRevenueRollup(from, to)
      .then((data) => { if (alive) setRows(data || []); })
      .catch((e) => { if (alive) setError(e.message || 'Failed to load'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [from, to]);

  const sum = (k) => rows.reduce((t, r) => t + Number(r[k] || 0), 0);
  const open = (r) => r && navigate(`/platform/dashboard/${r.org_id}`);
  const owing = rows.filter((r) => Number(r.net_owed) > 0).sort((a, b) => b.net_owed - a.net_owed);
  const shown = rows.filter((r) => r.org_name.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <PlatformShell title={overview ? 'Overview' : 'Businesses'}>
      <PeriodPicker period={period} />
      {error && <p role="alert" className="text-body-regular text-status-rose-text">{error}</p>}
      {!rows.length && (loading || error) ? loading && <p className="text-body-regular text-text-secondary">Loading…</p> : overview ? <>
        <Stats stats={[stat(RiShoppingBag3Line, 'Total sales', money(sum('gross_total')), 'Period'), stat(RiPercentLine, 'Our commission', money(sum('commission_for_range')), 'Period'),
          stat(RiBankCardLine, 'Collected', money(sum('collected_to_date')), 'All time', 'lime'), stat(RiReceiptLine, 'Still owed', money(sum('net_owed')), 'Today', 'rose')]} />
        <Section title="Needs attention" note={owing.length ? `${owing.length} ${owing.length === 1 ? 'business owes' : 'businesses owe'} commission, largest first.` : 'Nobody owes commission.'}>
          <Grid label="Owing" num={[1, 2, 3]} cols={['Business', 'Owed to date', 'Collected', 'Still owed']} empty="Nobody owes commission." onRow={(i) => open(owing[Number(i)])}
            rows={owing.map((r) => [r.org_name, money(r.commission_owed_to_date), money(r.collected_to_date), <Bold>{money(r.net_owed)}</Bold>])} />
        </Section>
      </> : <ListCard count={shown.length} noun="business" plural="businesses" filters={<Input aria-label="Search businesses" placeholder="Search" leadingIcon={RiSearchLine} className="w-56" value={q} onChange={setQ} />}>
        <Grid label="Businesses" num={[1, 2, 3, 4, 5, 6]} empty="No business matches." onRow={(i) => open(shown[Number(i)])}
          cols={['Business', 'Sales', 'Rate', 'Commission', 'Owed to date', 'Collected', 'Still owed']}
          rows={shown.map((r) => [r.org_name, money(r.gross_total), pct(r.active_rate_percent), money(r.commission_for_range), money(r.commission_owed_to_date), money(r.collected_to_date), money(r.net_owed)])} />
      </ListCard>}
      <p className="text-caption-1-medium text-text-tertiary">{SALES_NOTE}</p>
    </PlatformShell>
  );
};

export default PlatformDashboard;
