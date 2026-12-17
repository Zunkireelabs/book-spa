import { NEPAL_TZ } from '../../../utils/nepalTime';
import { Menu, MenuItem } from 'components/ui/ListToolbarKit';
import HeaderSlot from '../../../components/ui/HeaderSlot';
import Button from 'components/ui/Button';
import React, { useState, useEffect } from 'react';
import Icon from '../../../components/AppIcon';
import { useViewOnly } from '../../../contexts/AuthContext';
import { fetchCustomerPhotos } from '../../../services/api';
import { formatPhoneGrouped } from '../../../utils/phone';
import { initials, LIFECYCLE } from '../../../utils/customerDirectory';

// The house menu (same as every list's ⋮): Menu + MenuItem from ListToolbarKit.
const Item = ({ onClick, danger, phoneOnly, children, close }) => (
  <MenuItem danger={danger} className={phoneOnly ? 'sm:hidden' : ''} onClick={() => { close(); onClick(); }}>{children}</MenuItem>
);

// B9-1 header: back link + actions, then avatar / name / segment / contact / tags.
const CustomerHeader = ({ loading, data, readOnly, isAdmin, showMessages, onBack, onNewBooking, onEdit, onSendMessage, onSentMessages, onMerge, onBlock, onDelete }) => {
  const c = data?.customer;
  const viewOnly = useViewOnly(); // ZNLY-703: no customer write controls
  // The first photo on file becomes the round picture (B9-2 #5).
  const [photoUrl, setPhotoUrl] = useState(null);
  useEffect(() => {
    if (!c?.id) return undefined;
    let alive = true;
    fetchCustomerPhotos(c.id).then((r) => { if (alive) setPhotoUrl((r.data || [])[0]?.photo_url || null); });
    return () => { alive = false; };
  }, [c?.id]);
  const segment = data ? LIFECYCLE.find((x) => x.id === data.stats.segment) : null;
  return (
    <div className="space-y-4">
      <HeaderSlot><div className="flex items-center justify-between gap-3 w-full lg:pb-3 lg:border-b lg:border-border">
        <Button variant="ghost" size="sm" iconName="ArrowLeft" className="-ml-3" onClick={onBack}>Customers</Button>
        <div className="flex items-center gap-2">
          {!readOnly && <Button iconName="Plus" className="hidden sm:inline-flex" onClick={onNewBooking} disabled={!c}>New booking</Button>}
          {!viewOnly && <Button variant="secondary" className="hidden sm:inline-flex" onClick={onEdit} disabled={!c}>Edit</Button>}
          {showMessages && (
            <span className="hidden sm:block">
              <Menu title="Messages" trigger={(open, toggle) => <Button variant="secondary" trailingIcon={<Icon name="ChevronDown" size={14} />} aria-haspopup="menu" aria-expanded={open} onClick={toggle} disabled={!c}>Messages</Button>}>
                {(close) => <div role="menu" className="min-w-[200px] p-1">
                  {!viewOnly && <Item close={close} onClick={onSendMessage}>Send a message</Item>}
                  <Item close={close} onClick={onSentMessages}>View sent messages</Item>
                </div>}
              </Menu>
            </span>
          )}
          {/* On a phone, Edit and Messages move in here (B9-4). */}
          {(!viewOnly || showMessages) && <div className={viewOnly ? 'sm:hidden' : ''}>
            <Menu title="More" trigger={(open, toggle) => <Button variant="secondary" iconOnly iconName="MoreVertical" aria-haspopup="menu" aria-expanded={open} onClick={toggle} disabled={!c} aria-label="More" />}>
              {(close) => <div role="menu" className="min-w-[200px] p-1">
                {!viewOnly && <Item close={close} phoneOnly onClick={onEdit}>Edit</Item>}
                {showMessages && !viewOnly && <Item close={close} phoneOnly onClick={onSendMessage}>Send a message</Item>}
                {showMessages && <Item close={close} phoneOnly onClick={onSentMessages}>View sent messages</Item>}
                {!viewOnly && <Item close={close} onClick={onMerge}>Merge</Item>}
                {!viewOnly && <Item close={close} onClick={onBlock}>{c?.isActive === false ? 'Unblock' : 'Block'}</Item>}
                {isAdmin && !viewOnly && <Item close={close} danger onClick={onDelete}>Delete</Item>}
              </div>}
            </Menu>
          </div>}
        </div>
      </div></HeaderSlot>
      {!readOnly && <Button fullWidth iconName="Plus" className="sm:hidden" onClick={onNewBooking} disabled={!c}>New booking</Button>}

      {!c && loading && (
        <div className="flex gap-4 items-center animate-pulse" aria-hidden="true">
          <div className="w-16 h-16 rounded-full bg-border shrink-0" />
          <div className="flex flex-col gap-2"><div className="h-6 w-48 rounded-sm bg-border" /><div className="h-4 w-64 max-w-full rounded-sm bg-border" /></div>
        </div>
      )}
      {c && (
        <div className="flex gap-4 items-center">
          <div className="w-16 h-16 rounded-full bg-primary/10 text-primary text-title-2-medium grid place-items-center shrink-0 overflow-hidden">{photoUrl ? <img src={photoUrl} alt="" className="w-full h-full object-cover" /> : initials(c.fullName)}</div>
          <div className="min-w-0 flex flex-col gap-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-title-2-medium text-text-primary">{c.fullName}</h1>
              {segment && <span className="h-[22px] px-2.5 rounded-full text-caption-1-medium inline-flex items-center gap-1.5 bg-primary/10 text-primary"><span className="w-[7px] h-[7px] rounded-full" style={{ background: segment.color }} />{segment.label}</span>}
              {data.stats.vip && <span className="h-[22px] px-2.5 rounded-full text-caption-1-medium inline-flex items-center gap-1 bg-accent/15 text-secondary">★ VIP</span>}
              {c.isActive === false && <span className="h-[22px] px-2.5 rounded-full text-caption-1-medium inline-flex items-center bg-error/10 text-error">Blocked</span>}
            </div>
            <div className="flex gap-x-3.5 gap-y-1 text-body-2-regular text-text-secondary flex-wrap">
              {c.phone && <span className="tabular-nums">{formatPhoneGrouped(c.phone)}</span>}
              {c.email && <span className="break-all">{c.email}</span>}
              {c.createdAt && <span>Customer since {new Date(c.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: NEPAL_TZ })}</span>}
            </div>
            {c.tags?.length > 0 && <div className="flex gap-1.5 flex-wrap">{c.tags.map((t) => <span key={t} className="h-6 px-2.5 rounded-md text-caption-1-medium bg-background text-text-primary border border-border inline-flex items-center">{t}</span>)}</div>}
          </div>
        </div>
      )}
    </div>
  );
};

export default CustomerHeader;
