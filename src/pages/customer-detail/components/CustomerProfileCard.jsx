import React, { useState, useEffect } from 'react';
import Tooltip from 'components/ui/Tooltip';
import Button from 'components/ui/Button';
import Icon from 'components/AppIcon';
import { NEPAL_TZ } from '../../../utils/nepalTime';
import { useViewOnly, useCanAddCustomerPhoto } from '../../../contexts/AuthContext';
import { fetchCustomerPhotos } from '../../../services/api';
import { formatPhoneGrouped } from '../../../utils/phone';
import { initials, LIFECYCLE } from '../../../utils/customerDirectory';
import { useIndustry } from '../../../hooks/useIndustry';
import { MEMBERSHIP_ENABLED, VOUCHER_ENABLED } from '../../../lib/featureFlags';
import { Card, npr, longDate } from './CustomerVisitRow';

const Chip = ({ className, children }) => <span className={`inline-flex h-[22px] items-center gap-1 rounded-full px-2.5 text-caption-1-medium ${className}`}>{children}</span>;

// The left column of the profile: who they are (cover band, round photo, name, tags) and About as one list.
export const CustomerProfileCard = ({ loading, data, readOnly, onEdit }) => {
  const c = data?.customer;
  const canPhoto = useCanAddCustomerPhoto();
  const viewOnly = useViewOnly(); // ZNLY-703: no customer write controls
  const { staffLabel } = useIndustry();
  // The first photo on file becomes the round picture (B9-2 #5).
  const [photoUrl, setPhotoUrl] = useState(null);
  useEffect(() => {
    if (!c?.id) return undefined;
    let alive = true;
    fetchCustomerPhotos(c.id, { limit: 1 }).then((r) => { if (alive) setPhotoUrl((r.data || [])[0]?.thumb_url || null); });
    return () => { alive = false; };
  }, [c?.id, data]); // data is replaced on every reload, so a photo added in the edit modal shows at once

  if (!c) return loading ? <div className="h-96 animate-pulse rounded-[20px] bg-border/60" aria-hidden="true" /> : null;

  const staffWord = String(staffLabel || 'therapist').toLowerCase();
  const segment = LIFECYCLE.find((x) => x.id === data.stats.segment);
  const since = c.createdAt && new Date(c.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: NEPAL_TZ });
  const about = [
    c.phone && ['Phone', formatPhoneGrouped(c.phone), 'Phone'],
    c.email && ['Email', c.email, 'Mail'],
    since && ['Customer since', since, 'CalendarCheck'],
    c.gender && ['Gender', c.gender, 'User'],
    data.stats.usualTherapist && [`Usual ${staffWord}`, `${data.stats.usualTherapist} · ${data.stats.usualTherapistVisits} of ${data.stats.completedVisits} visits`, 'Users'],
    c.dateOfBirth && ['Birthday', new Date(`${String(c.dateOfBirth).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), 'Gift'],
    c.clientSource && ['Came from', c.clientSource, 'MapPin'],
    c.referredBy && ['Referred by', c.referredBy, 'Share2'],
    c.preferredLanguage && ['Language', c.preferredLanguage, 'Globe'],
    data.stats.favouriteService && ['Favourite service', data.stats.favouriteService, 'Heart'],
  ].filter(Boolean);

  return (
    <section className="flex flex-col overflow-hidden rounded-[20px] border border-separator-border bg-background-primary-default">
      <div className="h-[72px] sm:h-[52px] bg-linear-to-r from-primary/10 to-primary/30" />
      <div className="flex flex-col px-5 pb-5">
        <div className="flex items-start justify-between">
          <div className="relative -mt-12 sm:-mt-9 shrink-0">
            <div className="grid size-[76px] place-items-center overflow-hidden rounded-full bg-background-tertiary-default text-title-2-medium text-text-secondary ring-4 ring-background-primary-default">{photoUrl ? <img src={photoUrl} alt="" className="size-full object-cover" /> : initials(c.fullName)}</div>
            {!readOnly && !viewOnly && canPhoto && !photoUrl && <button type="button" aria-label="Add a photo" onClick={onEdit} className="absolute -right-1 -top-1 grid size-6 place-items-center rounded-full border border-border-button-default bg-background-primary-default text-text-secondary shadow-xs"><Icon name="Plus" size={14} /></button>}
          </div>
          {!viewOnly && <Button variant="secondary" size="sm" iconName="Pencil" className="mt-3" onClick={onEdit}>Edit</Button>}
        </div>
        <h1 className="mt-2 text-title-2-medium text-text-primary">{c.fullName}</h1>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {segment && <Chip className="bg-primary/10 text-primary"><span className="size-[7px] rounded-full" style={{ background: segment.color }} />{segment.label}</Chip>}
          {data.stats.vip && <Chip className="bg-accent/15 text-secondary">★ VIP</Chip>}
          {c.isActive === false && <Chip className="bg-error/10 text-error">Blocked</Chip>}
          {c.tags?.map((t) => <span key={t} className="inline-flex h-6 items-center rounded-md bg-background-secondary-default px-2 text-caption-1-medium text-text-primary">{t}</span>)}
        </div>
        <p className="mt-5 text-body-medium text-text-primary">About</p>
        {about.length === 0 ? <p className="mt-1 py-2 text-body-2-regular text-text-secondary">Nothing added yet.</p> : (
          <ul className="mt-1 divide-y divide-separator-border">
            {about.map(([k, v, icon]) => (
              <li key={k} className="flex items-center gap-3 py-2.5">
                <Icon name={icon} size={16} className="shrink-0 text-text-tertiary" />
                <span className="whitespace-nowrap text-body-regular text-text-secondary">{k}</span>
                <Tooltip label={String(v)} className="contents"><span className={`ms-auto min-w-0 truncate text-body-medium text-text-primary ${k === 'Phone' ? 'tabular-nums' : ''}`}>{v}</span></Tooltip>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};

// Membership, packages and vouchers, under the profile card. Always shown (each says when there is none); membership and vouchers follow their flags.
export const CustomerPlansCard = ({ detail, onManage }) => {
  const m = MEMBERSHIP_ENABLED ? detail?.membership : null;
  const pk = detail?.packages || [];
  const vc = VOUCHER_ENABLED ? (detail?.vouchers || []) : [];
  const Row = ({ title, note, right }) => (
    <div className="flex items-center justify-between gap-3 rounded-2lg border border-separator-border px-2.5 py-2">
      <div className="min-w-0"><p className="text-body-medium text-text-primary">{title}</p>{note && <p className="truncate text-body-2-regular text-text-secondary">{note}</p>}</div>
      <span className="shrink-0 whitespace-nowrap text-body-medium tabular-nums text-text-primary">{right}</span>
    </div>
  );
  const Group = ({ label, empty, children }) => (
    <div className="flex flex-col gap-1.5">
      <p className="text-body-2-regular text-text-secondary">{label}</p>
      {children || <p className="rounded-2lg border border-separator-border px-2.5 py-2 text-body-regular text-text-tertiary">{empty}</p>}
    </div>
  );
  return (
    <Card title="Membership & vouchers" link="Manage" onLink={onManage}>
      {MEMBERSHIP_ENABLED && <Group label="Membership" empty="No active membership">{m && <Row title={`${m.tierName} membership`} note={`${m.status}${m.expiryDate ? ` · until ${longDate(m.expiryDate)}` : ''}`} right={`${npr(m.balance)} left`} />}</Group>}
      <Group label="Packages" empty="No packages">{pk.length > 0 && pk.map((p) => <Row key={p.id} title={p.packageTypeName} note={p.expiryDate ? `Until ${longDate(p.expiryDate)}` : null} right={`${p.sessionsRemaining} of ${p.sessionsTotal} left`} />)}</Group>
      {VOUCHER_ENABLED && <Group label="Gift vouchers" empty="No gift vouchers">{vc.length > 0 && vc.map((v) => <Row key={v.id} title={v.voucherTypeName} note={v.expiryDate ? `Until ${longDate(v.expiryDate)}` : null} right={`${npr(v.remainingBalance)} left`} />)}</Group>}
    </Card>
  );
};
