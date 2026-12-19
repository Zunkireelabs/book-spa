import React, { useEffect, useMemo, useState } from 'react';
import Icon from '../../../../components/AppIcon';
import Button from 'components/ui/Button';
import { LinkButton } from 'components/base/buttons/link-button';
import { Drawer } from 'components/base/drawer/drawer';
import CollectPanel, { ClosedDayNote, COLLECT_LOCKED_DUE, collectableAmount } from '../../../../components/ui/CollectPanel';
import MembershipDetailPanel from '../Memberships/MembershipDetailPanel';
import PackageDetailPanel from '../Packages/PackageDetailPanel';
import VoucherDetailPanel from '../Vouchers/VoucherDetailPanel';
import UnclosedNudge from '../../../../components/ui/UnclosedNudge';
import { getCustomerPanelDetail } from '../../../../services/api';
import { formatPhoneGrouped } from '../../../../utils/phone';
import { initials, monthYear, dayBlock, relativeDayLabel, shortDate } from '../../../../utils/customerDirectory';
import { InSpaTag } from './customerBits';
import { useCustomerAvatars } from '../../../../lib/customerPhotos';
import { formatClockNow } from '../../../../utils/clockTime';

const npr = (n) => `NPR ${Number(n || 0).toLocaleString('en-IN')}`;
const clock = (t) => formatClockNow(t);
const range = (b) => (b.end ? `${clock(b.start)} – ${clock(b.end)}` : clock(b.start));

const Label = ({ children, action }) => (
  <div className="flex justify-between items-center mb-2 text-caption-2-medium uppercase tracking-wider text-text-tertiary"><span>{children}</span>{action}</div>
);
const DateBlock = ({ iso }) => {
  const d = dayBlock(iso);
  return (
    <div className="w-10 text-center rounded-md bg-background-secondary-default border border-border py-1 shrink-0">
      <span className="block text-caption-2-medium uppercase text-text-tertiary">{d.dow}</span>
      <b className="block text-body-medium text-text-primary">{d.day}</b>
    </div>
  );
};
const StatusPill = ({ status }) => (
  <span className={`h-5 px-2 rounded-full text-caption-2-medium inline-flex items-center ${status === 'Confirmed' ? 'bg-background-tertiary-default text-text-primary' : 'bg-background-tertiary-default text-text-secondary'}`}>{status}</span>
);
const SkeletonCard = () => <div className="h-[66px] rounded-lg border border-border animate-pulse bg-background-secondary-default" />;
const Stat = ({ label, value, amber, divider }) => (
  <div className={`px-3 py-3 min-w-0 ${divider ? 'border-l border-border' : ''}`}>
    <span className="text-caption-1-regular text-text-tertiary">{label}</span>
    <b className={`block whitespace-nowrap text-headline-medium mt-0.5 tabular-nums ${amber ? 'text-warning' : ''}`}>{value}</b>
  </div>
);
const PrepaidRow = ({ icon, title, sub, value, valueSub, onClick }) => (
  <button type="button" onClick={onClick} className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left hover:bg-background-secondary-default">
    <span className="w-7 h-7 rounded-md bg-background-secondary-default grid place-items-center text-text-secondary shrink-0"><Icon name={icon} size={14} /></span>
    <span className="min-w-0 flex-1"><span className="block text-body-medium truncate">{title}</span><span className="block text-caption-1-regular text-text-tertiary truncate">{sub}</span></span>
    <span className="text-right shrink-0"><span className="block text-body-medium tabular-nums">{value}</span><span className="block text-caption-1-regular text-text-tertiary">{valueSub}</span></span>
  </button>
);

// Customer side panel (460px) over the list. `customer` is the directory row; the per-customer detail loads when it opens.
// readOnly (Overall / admin_viewer): no booking or collect actions; prepaid records still open their detail panels (which apply
// their own read-only rules).
const CustomerPanel = ({ customer, today, readOnly, branchId, isAdmin, onClose, onNewBooking, onOpenProfile, onChanged }) => {
  const [detail, setDetail] = useState(null);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [view, setView] = useState('main'); // main | collect
  const [notice, setNotice] = useState('');
  const [prepaid, setPrepaid] = useState(null); // { kind: 'membership'|'package'|'voucher', id }
  const id = customer?.id;

  useEffect(() => {
    if (!id) return undefined;
    let cancelled = false;
    setFailed(false);
    getCustomerPanelDetail({ customerId: id }).then(({ data, error }) => {
      if (cancelled) return;
      if (error) setFailed(true); else setDetail(data);
    });
    return () => { cancelled = true; };
  }, [id, reloadKey]);
  useEffect(() => { setDetail(null); setView('main'); setNotice(''); setPrepaid(null); }, [id]);
  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  // Keep the last customer rendered while the panel slides out.
  const [shown, setShown] = useState(customer);
  useEffect(() => { if (customer) setShown(customer); }, [customer]);
  const c = customer || shown;
  const photo = useCustomerAvatars(useMemo(() => (c?.id ? [c.id] : []), [c?.id]))[c?.id];

  const refresh = () => { setReloadKey((k) => k + 1); onChanged?.(); };

  // ── Collect: the one shared flow (components/ui/CollectPanel), also used by the customer page ──
  const owed = useMemo(() => detail?.owed || [], [detail]);   // ZNLY-234: closed-day balances are collectable too
  const lockedDue = COLLECT_LOCKED_DUE;
  const collectable = collectableAmount(c?.balance);

  if (view === 'collect' && c) {
    return <CollectPanel customer={c} owed={owed} branchId={branchId} onClose={onClose} onBack={() => setView('main')} onNotice={setNotice} onChanged={refresh} />;
  }

  const header = c && (
    <div className="px-5 pt-2 pb-3 border-b border-border">
      <div className="flex items-center justify-between text-body-regular text-text-tertiary mb-1">
        <span>Customer</span>
        <Button variant="ghost" size="sm" iconOnly iconName="X" onClick={onClose} aria-label="Close" />
      </div>
      <div className="flex gap-3.5 items-center">
        <div className="w-11 h-11 rounded-full bg-background-tertiary-default text-text-secondary text-body-medium grid place-items-center shrink-0 overflow-hidden">{photo ? <img src={photo} alt="" className="size-full object-cover" /> : initials(c.fullName)}</div>
        <div className="min-w-0">
          <h3 id="customer-panel-title" className="text-headline-medium text-text-primary flex items-center gap-2 flex-wrap">
            <span className="truncate">{c.fullName}</span>
            {c.inSpa && <InSpaTag />}
            {c.vip && <span className="h-5 rounded-full px-[7px] text-caption-2-medium inline-flex items-center gap-1 bg-warning/10 text-warning">★ VIP</span>}
          </h3>
          <p className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">{[formatPhoneGrouped(c.phone), c.createdAt && `Customer since ${monthYear(c.createdAt)}`].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      <div className="flex gap-2 mt-3">
        {!readOnly && (
          <Button variant="secondary" iconName="Plus" onClick={onNewBooking}>New booking</Button>
        )}
        <Button variant="primary" iconName="FileText" className="ml-auto" onClick={onOpenProfile}>Open profile</Button>
      </div>
    </div>
  );

  const m = detail?.membership;
  const hasPrepaid = !!m || (detail?.packages?.length > 0) || (detail?.vouchers?.length > 0);
  const prefs = detail?.preferences;
  const hasPrefs = !!(prefs?.therapist || prefs?.service || prefs?.note);

  return (
    <>
      {/* Hidden (not unmounted) while a membership / package / voucher panel is open on top, so that panel keeps focus. */}
      <Drawer overlayClassName="pointer-events-none [&>[aria-hidden]]:hidden" className="pointer-events-auto" isOpen={!!customer && !prepaid} onOpenChange={(open) => { if (!open) onClose(); }} aria-labelledby="customer-panel-title" aria-label="Customer">
        {c && header}
        {c && (
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-[18px] flex flex-col gap-[22px]">
            {notice && <p role="status" className="flex items-start gap-2 border border-success/30 bg-success/5 rounded-spa px-3 py-2 text-body-regular text-success"><Icon name="CheckCircle2" size={14} className="mt-0.5 shrink-0" /><span>{notice}</span></p>}
            {!readOnly && <UnclosedNudge key={c.id} unclosed={c.unclosed} stale={c.stale} readOnly={readOnly} onChanged={refresh} />}
            {failed && <p role="alert" className="text-body-regular text-warning">Couldn't load this customer's bookings. <LinkButton type="button" variant="secondary" size="xs" onClick={() => setReloadKey((k) => k + 1)}>Retry</LinkButton></p>}

            {detail?.now && (
              <section>
                <Label>Now</Label>
                <div className="border border-border bg-background-secondary-default rounded-lg px-3.5 py-3 flex items-center gap-3">
                  <DateBlock iso={detail.now.date} />
                  <div className="min-w-0 flex-1">
                    <p className="text-body-medium truncate">{detail.now.service} <span className="text-text-secondary font-normal">· in progress</span></p>
                    <p className="text-caption-1-regular text-text-tertiary truncate">{[range(detail.now), detail.now.therapist, detail.now.room && `Room ${detail.now.room}`].filter(Boolean).join(' · ')}</p>
                  </div>
                </div>
              </section>
            )}

            <section>
              <Label>Upcoming</Label>
              {!detail && !failed ? <SkeletonCard /> : detail?.upcoming ? (
                <div className="border border-border-button-default rounded-xl px-3.5 py-3 flex items-center gap-3">
                  <DateBlock iso={detail.upcoming.date} />
                  <div className="min-w-0 flex-1">
                    <p className="text-body-medium truncate">{detail.upcoming.service}</p>
                    <p className="text-caption-1-regular text-text-tertiary truncate">{[relativeDayLabel(detail.upcoming.date, today), range(detail.upcoming), detail.upcoming.therapist].filter(Boolean).join(' · ')}</p>
                  </div>
                  <StatusPill status={detail.upcoming.status} />
                </div>
              ) : !failed && <p className="rounded-xl border border-border-button-default px-3.5 py-3 text-body-regular text-text-tertiary">No upcoming booking</p>}
            </section>

            <div>
              <div className="grid grid-cols-3 border border-border-button-default rounded-xl">
                <Stat label="Visits" value={c.completedVisits} />
                <Stat label="Balance" value={c.balance > 0 ? npr(c.balance) : '—'} amber={c.balance > 0} divider />
                <Stat label="Spent" value={npr(c.spent)} divider />
              </div>
              {!readOnly && collectable > 0 && (
                <Button variant="secondary" fullWidth className="mt-2" onClick={() => setView('collect')}>Collect {npr(collectable)}</Button>
              )}
              <ClosedDayNote lockedDue={lockedDue} />
            </div>

            {hasPrepaid && (
              <section>
                <Label>Prepaid</Label>
                <div className="border border-border-button-default rounded-xl divide-y divide-separator-border overflow-hidden">
                  {m && <PrepaidRow icon="CreditCard" title={`${m.tierName} membership`} sub={`${m.membershipNumber}${m.expiryDate ? ` · valid until ${new Date(`${m.expiryDate}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ' · pending activation'}`} value={npr(m.balance)} valueSub="wallet" onClick={() => setPrepaid({ kind: 'membership', id: m.id })} />}
                  {(detail.packages || []).map((p) => <PrepaidRow key={p.id} icon="Layers" title={p.packageTypeName} sub={p.expiryDate ? `expires ${new Date(p.expiryDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : 'no expiry'} value={`${p.sessionsRemaining} of ${p.sessionsTotal}`} valueSub="left" onClick={() => setPrepaid({ kind: 'package', id: p.id })} />)}
                  {(detail.vouchers || []).map((v) => <PrepaidRow key={v.id} icon="Ticket" title={v.voucherTypeName} sub={`${v.voucherCode}${v.expiryDate ? ` · expires ${new Date(v.expiryDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}`} value={npr(v.remainingBalance)} valueSub="remaining" onClick={() => setPrepaid({ kind: 'voucher', id: v.id })} />)}
                </div>
              </section>
            )}

            {hasPrefs && (
              <section>
                <Label>Preferences</Label>
                <div className="flex flex-col gap-2 text-body-regular text-text-primary">
                  {(prefs.therapist || prefs.service) && (
                    <div className="flex gap-2 items-start"><Icon name="Heart" size={14} className="text-text-tertiary mt-0.5 shrink-0" /><span>{[prefs.therapist && `Usually books ${prefs.therapist}`, prefs.service && `favourite ${prefs.service}`].filter(Boolean).join(' · ').replace(/^./, (x) => x.toUpperCase())}</span></div>
                  )}
                  {prefs.note && <div className="flex gap-2 items-start"><Icon name="MessageSquare" size={14} className="text-text-tertiary mt-0.5 shrink-0" /><span>“{prefs.note.text}” <span className="text-text-tertiary">· booking note, {shortDate(prefs.note.date)}</span></span></div>}
                </div>
              </section>
            )}

            <section>
              <Label action={<Button variant="ghost" size="sm" onClick={onOpenProfile}>View all</Button>}>Recent visits</Label>
              {!detail && !failed ? <div className="space-y-2"><SkeletonCard /><SkeletonCard /></div> : detail?.recent.length ? (
                <div className="flex flex-col">
                  {detail.recent.map((v) => (
                    <div key={v.id} className="flex justify-between items-center py-[9px] border-b border-separator-border last:border-0 text-body-regular gap-3">
                      <span className="min-w-0 truncate"><span className="font-medium">{v.service}</span>{v.therapist && <span className="text-text-tertiary"> · {v.therapist}</span>}</span>
                      <span className="text-text-tertiary shrink-0">{relativeDayLabel(v.date, today)}</span>
                    </div>
                  ))}
                </div>
              ) : !failed && <p className="rounded-xl border border-border-button-default px-3.5 py-3 text-body-regular text-text-tertiary">No visits yet</p>}
            </section>

            <section>
              <Label>Contact</Label>
              <dl className="rounded-xl border border-border-button-default divide-y divide-separator-border text-body-regular">
                {[['Phone', formatPhoneGrouped(c.phone)], ['Email', c.email], ['Gender', c.gender]].map(([k, v]) => (
                  <div key={k} className="flex items-baseline justify-between gap-4 px-3.5 py-2.5">
                    <dt className="text-text-secondary">{k}</dt>
                    <dd className="min-w-0 break-all text-right text-text-primary">{v || '—'}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>
        )}
      </Drawer>

      {prepaid?.kind === 'membership' && <MembershipDetailPanel width="460px" membershipId={prepaid.id} isAdmin={isAdmin} readOnly={readOnly} branchId={branchId} onClose={() => setPrepaid(null)} onChanged={refresh} />}
      {prepaid?.kind === 'package' && <PackageDetailPanel width="460px" packageId={prepaid.id} readOnly={readOnly} onClose={() => setPrepaid(null)} onChanged={refresh} />}
      {prepaid?.kind === 'voucher' && <VoucherDetailPanel width="460px" voucherId={prepaid.id} readOnly={readOnly} onClose={() => setPrepaid(null)} onChanged={refresh} />}
    </>
  );
};

export default CustomerPanel;
