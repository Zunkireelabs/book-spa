import React, { useState, useEffect } from 'react';
import Button from 'components/ui/Button';
import Icon from 'components/AppIcon';
import { fetchCustomerPhotos, fetchCustomerDocuments } from '../../../services/api';
import { VisitsAndSpend, VisitActivity } from './CustomerCharts';
import { nepalToday } from '../../../utils/nepalTime';
import { Card, Inner, Circle, EmptyRow, VisitRow, visitMoney, npr, dayDate, clock } from './CustomerVisitRow';
import { shortDate } from '../../../utils/customerDirectory';
import { useViewOnly } from '../../../contexts/AuthContext';
import { useIndustry } from '../../../hooks/useIndustry';
import { MEMBERSHIP_ENABLED, VOUCHER_ENABLED } from '../../../lib/featureFlags';

const CustomerOverviewTab = ({ data, detail, onOpenBooking, onNavigateTab, onEdit, onNewBooking, readOnly }) => {
  const { staffLabel } = useIndustry();
  const c = data.customer;
  const viewOnly = useViewOnly();
  const staffWord = String(staffLabel || 'therapist').toLowerCase();
  const [files, setFiles] = useState(null);
  useEffect(() => {
    let alive = true;
    Promise.all([fetchCustomerPhotos(c.id), fetchCustomerDocuments(c.id)]).then(([p, d]) => { if (alive) setFiles({ photos: (p.data || []).length, docs: (d.data || []).length }); });
    return () => { alive = false; };
  }, [c.id]);

  const owedById = Object.fromEntries((detail?.owed || []).map((o) => [o.bookingId, o]));
  const rendered = data.history.filter((h) => ['Completed', 'In-Progress'].includes(h.status) && h.date <= (detail?.today || '9999'));
  const recent = rendered.slice(0, 3);
  const next = detail?.upcoming ? { ...detail.upcoming, h: data.history.find((h) => h.bookingId === detail.upcoming.id) } : null;
  const m = detail?.membership; const pk = detail?.packages || []; const vc = detail?.vouchers || [];
  const hasPlans = (MEMBERSHIP_ENABLED && m) || pk.length > 0 || (VOUCHER_ENABLED && vc.length > 0);
  const about = [
    c.gender && ['Gender', c.gender, 'User'],
    c.dateOfBirth && ['Birthday', new Date(`${String(c.dateOfBirth).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), 'Gift'],
    c.clientSource && ['Came from', c.clientSource, 'MapPin'],
    c.referredBy && ['Referred by', c.referredBy, 'Share2'],
    c.preferredLanguage && ['Language', c.preferredLanguage, 'Globe'],
    data.stats.usualTherapist && [`Usual ${staffWord}`, `${data.stats.usualTherapist} (${data.stats.usualTherapistVisits} of ${data.stats.completedVisits} visits)`, 'Users'],
    data.stats.favouriteService && ['Favourite service', data.stats.favouriteService, 'Heart'],
  ].filter(Boolean);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
      <div className="flex flex-col gap-4 min-w-0">
        {c.notes && <Inner className="items-start"><Circle icon="History" /><div className="min-w-0"><p className="text-body-medium text-text-primary">Note</p><p className="text-body-2-regular text-text-secondary">{c.notes}</p></div></Inner>}

        {data.history.length === 0 ? (
          <div className="rounded-[20px] border border-separator-border bg-background-primary-default p-3 text-center">
            <p className="text-body-medium text-text-primary">No visits yet</p>
            <p className="text-body-2-regular text-text-secondary mt-1">Book {c.fullName.split(' ')[0]}'s first appointment to start their history.</p>
            {!readOnly && <Button className="mt-4" onClick={onNewBooking}>New booking</Button>}
          </div>
        ) : (<>
        <Card title="Next visit" headline={next ? dayDate(next.date) : undefined} sub={next ? clock(next.start) : undefined} link="All visits" onLink={() => onNavigateTab('visits')}>
          {next ? (() => { const dep = next.h ? Math.min(next.h.paidTotal || 0, next.h.finalAmount) : 0;
            return <VisitRow date={dayDate(next.date)} time={clock(next.start)} service={next.service} staff={next.therapist} status={next.status} amount={npr(next.h?.finalAmount ?? 0)} chip={dep > 0 ? `${npr(dep)} deposit` : ''} onOpen={() => onOpenBooking(next.id)} />; })()
            : <EmptyRow>No upcoming booking</EmptyRow>}
        </Card>

        <Card title="Recent visits" headline={recent.length ? String(recent.length) : undefined} sub={recent.length ? 'completed' : undefined} link="All visits" onLink={() => onNavigateTab('visits')}>
          {recent.length === 0 ? <EmptyRow>No visits yet</EmptyRow> : recent.map((h) => {
            const mo = visitMoney(h, owedById);
            return <VisitRow key={h.bookingId} date={shortDate(h.date)} time={h.startTime ? clock(String(h.startTime).slice(0, 5)) : ''} service={h.serviceName} staff={h.therapistName} status={h.status} amount={npr(h.finalAmount)} chip={mo.text} tone={mo.tone} onOpen={() => onOpenBooking(h.bookingId)} />;
          })}
        </Card>
        <section className="rounded-[20px] border border-separator-border bg-background-primary-default px-3 py-2.5"><VisitActivity history={data.history} today={detail?.today || nepalToday()} /></section>
        <VisitsAndSpend history={data.history} today={detail?.today || nepalToday()} />
        </>)}
      </div>

      <div className="flex flex-col gap-4 min-w-0">
        {/* BoardUI profile-card look: a soft panel, each fact a white inner row (icon + label left, value right). */}
        <Card title="About" link={viewOnly ? undefined : 'Edit'} onLink={onEdit}>
          {about.length === 0 ? <p className="px-2.5 py-2 text-body-2-regular text-text-secondary">Nothing added yet.</p> : about.map(([k, v, icon]) => (
            <div key={k} className="flex items-center justify-between gap-3 rounded-2lg border border-separator-border px-2.5 py-2">
              <span className="flex items-center gap-1.5 text-body-regular text-text-secondary whitespace-nowrap"><Icon name={icon} size={16} className="shrink-0" />{k}</span>
              <span className="text-body-medium text-text-primary text-right min-w-0">{v}</span>
            </div>
          ))}
        </Card>

        <Card title="Plans" link="Open Plans →" onLink={() => onNavigateTab('plans')}>
          {!hasPlans && <p className="px-2.5 py-2 text-body-2-regular text-text-secondary">No memberships, packages or vouchers.</p>}
          {MEMBERSHIP_ENABLED && m && <div className="flex items-center justify-between gap-3 rounded-2lg border border-separator-border px-2.5 py-2 text-body-2-regular"><span><b className="font-medium">{m.tierName} membership</b> · {m.status}{m.expiryDate ? ` · until ${longDate(m.expiryDate)}` : ''}</span><span className="tabular-nums whitespace-nowrap">{npr(m.balance)} left</span></div>}
          {pk.map((p) => <div key={p.id} className="flex items-center justify-between gap-3 rounded-2lg border border-separator-border px-2.5 py-2 text-body-2-regular"><span><b className="font-medium">{p.packageTypeName}</b>{p.expiryDate ? ` · until ${longDate(p.expiryDate)}` : ''}</span><span className="tabular-nums whitespace-nowrap">{p.sessionsRemaining} of {p.sessionsTotal} left</span></div>)}
          {VOUCHER_ENABLED && vc.map((v) => <div key={v.id} className="flex items-center justify-between gap-3 rounded-2lg border border-separator-border px-2.5 py-2 text-body-2-regular"><span><b className="font-medium">{v.voucherTypeName}</b>{v.expiryDate ? ` · until ${longDate(v.expiryDate)}` : ''}</span><span className="tabular-nums whitespace-nowrap">{npr(v.remainingBalance)} left</span></div>)}
        </Card>

        <Button variant="secondary" fullWidth className="justify-between" onClick={() => onNavigateTab('files')}>
          <span>Files</span>
          <span className="text-text-secondary">{files ? `${files.photos} photo${files.photos === 1 ? '' : 's'} · ${files.docs} document${files.docs === 1 ? '' : 's'}` : '…'}</span>
        </Button>
      </div>
    </div>
  );
};

export default CustomerOverviewTab;
