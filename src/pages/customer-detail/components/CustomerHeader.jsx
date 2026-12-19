import { Menu, MenuItem } from 'components/ui/ListToolbarKit';
import HeaderSlot from '../../../components/ui/HeaderSlot';
import PageCrumbs from '../../../components/ui/PageCrumbs';
import Button from 'components/ui/Button';
import React from 'react';
import Icon from '../../../components/AppIcon';
import { useViewOnly } from '../../../contexts/AuthContext';

// The house menu (same as every list's ⋮): Menu + MenuItem from ListToolbarKit.
const Item = ({ onClick, danger, children, close }) => (
  <MenuItem danger={danger} onClick={() => { close(); onClick(); }}>{children}</MenuItem>
);

// B9-1 header bar: back link, the customer's note, and the actions. Who they are lives in CustomerProfileCard.
const CustomerHeader = ({ data, readOnly, isAdmin, showMessages, onBack, onNewBooking, onEdit, onEditNote, onSendMessage, onSentMessages, onMerge, onBlock, onDelete }) => {
  const c = data?.customer;
  const viewOnly = useViewOnly(); // ZNLY-703: no customer write controls
  return (
    <div className="space-y-4">
      <HeaderSlot><div className="flex items-center justify-between gap-3 w-full lg:pb-3 lg:border-b lg:border-border">
        <PageCrumbs title={c?.fullName || '…'} />
        {c?.notes && <div className="ms-auto hidden min-w-0 items-center gap-3 rounded-2lg bg-status-yellow-background px-3 py-1.5 sm:flex"><Icon name="History" size={16} className="shrink-0 text-warning" /><p className="min-w-0 truncate text-body-2-regular text-text-secondary"><b className="text-body-medium text-text-primary">Note · </b>{c.notes}</p>{!viewOnly && <Button variant="secondary" size="sm" className="shrink-0" onClick={onEditNote}>Edit note</Button>}</div>}
        <div className="flex items-center gap-2">
          {!readOnly && <Button iconName="Plus" className="hidden sm:inline-flex" onClick={onNewBooking} disabled={!c}>New booking</Button>}
          {/* Edit lives on the profile card; messages and the rest of the actions are in this menu. */}
          {(!viewOnly || showMessages) && <div>
            <Menu title="More" trigger={(open, toggle) => <Button variant="secondary" iconOnly iconName="MoreVertical" aria-haspopup="menu" aria-expanded={open} onClick={toggle} disabled={!c} aria-label="More" />}>
              {(close) => <div role="menu" className="min-w-[200px] p-1">
                {!viewOnly && <Item close={close} onClick={onEdit}>Edit</Item>}
                {showMessages && !viewOnly && <Item close={close} onClick={onSendMessage}>Send a message</Item>}
                {showMessages && <Item close={close} onClick={onSentMessages}>View sent messages</Item>}
                {!viewOnly && <Item close={close} onClick={onMerge}>Merge</Item>}
                {!viewOnly && <Item close={close} onClick={onBlock}>{c?.isActive === false ? 'Unblock' : 'Block'}</Item>}
                {isAdmin && !viewOnly && <Item close={close} danger onClick={onDelete}>Delete</Item>}
              </div>}
            </Menu>
          </div>}
        </div>
      </div></HeaderSlot>
      {!readOnly && <Button fullWidth iconName="Plus" className="sm:hidden" onClick={onNewBooking} disabled={!c}>New booking</Button>}
    </div>
  );
};

export default CustomerHeader;
