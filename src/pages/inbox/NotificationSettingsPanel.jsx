import React from 'react';
import { Checkbox } from 'components/base/checkbox/checkbox';
import { Switch as BoardSwitch } from 'components/base/switch/switch';
import Icon from '../../components/AppIcon';
import { Menu, usePhone } from '../../components/ui/ListToolbarKit';
import { useNotifications } from '../../contexts/NotificationsContext';
import { categoriesForRole, prefFor } from '../../lib/notificationRules';
import CustomSelect from '../../components/ui/CustomSelect';
import { playSound, SOUND_CHOICES, normalizeSound } from '../../lib/notificationSound';
import { useIndustry } from '../../hooks/useIndustry';
import { bookingWords } from '../../components/ui/NotificationBell';
import { wordBranch, wordBranches, wordBranchesCap } from '../../utils/industryTerms';
import Tooltip from 'components/ui/Tooltip';
import Button from 'components/ui/Button';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

export const CATEGORY_META = {
  bookings: { label: 'Bookings', icon: 'CalendarDays', desc: (w) => `New online ${w.many}, guest cancels or reschedules` },
  approvals: { label: 'Approvals', icon: 'Percent', desc: () => 'Discount requests and their answers' },
  team: { label: 'Team', icon: 'Users', desc: () => 'Missed check-outs, transfers starting, left-behind bookings' },
  stock: { label: 'Stock', icon: 'Package', desc: () => 'Products running low' },
  guests: { label: 'Guests', icon: 'Heart', desc: () => 'Package/membership renewals, messages to review' },
};

const Switch = ({ on, onChange, label, disabled }) => (
  <BoardSwitch aria-label={label} isDisabled={disabled} isSelected={!!on} onChange={onChange} />
);

// One settings row. Desktop: icon | text | controls on one line. Phone (< md): row 1 = icon + title + description at full width, with `toggle`
// at the right of the title line; row 2 (only when there are `children`: a picker, a button) = the controls full width, indented to the text start.
// `toggle` also shows at the end of the desktop controls cluster, so desktop is unchanged.
const Row = ({ icon, title, desc, toggle, children, last }) => (
  <div className={`py-3.5 md:flex md:items-start md:gap-3 ${last ? '' : 'border-b border-border'}`}>
    <div className="flex items-start gap-3 md:flex-1 min-w-0">
      <Icon name={icon} size={16} className="text-text-secondary mt-0.5 shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-body-2-medium text-text-primary">{title}</p>
        <div className="text-caption-1-regular text-text-secondary mt-0.5">{desc}</div>
      </div>
      {toggle && <span className="md:hidden shrink-0 min-h-11 -my-3 flex items-center">{toggle}</span>}
    </div>
    {(children || toggle) && (
      <div className={`${children ? 'mt-2 pl-7' : 'hidden'} md:mt-0 md:pl-0 md:flex md:items-center md:gap-2 md:shrink-0`}>
        {children}
        {toggle && <span className="hidden md:inline-flex">{toggle}</span>}
      </div>
    )}
  </div>
);

const Label = ({ children }) => <p className="mt-6 first:mt-0 mb-2 text-caption-2-medium uppercase tracking-wide text-text-tertiary">{children}</p>;
const Card = ({ children }) => <div className="border border-border rounded-spa-lg bg-surface px-4">{children}</div>;

// CustomSelect-style trigger + menu with checkboxes (CustomSelect itself is single-value).
const BranchMulti = ({ branches, selected, onToggle }) => {
  const n = branches.length;
  const label = selected.size === n ? `All ${wordBranches()} (${n})` : selected.size === 1 ? branches.find((b) => selected.has(b.id))?.name : `${selected.size} of ${n} ${wordBranches()}`;
  return (
    <Menu
      title={`Choose ${wordBranches()}`}
      trigger={(open, toggle) => (
        <Button variant="secondary" size="sm" onClick={toggle} aria-haspopup="true" aria-expanded={open} className="w-full md:w-auto min-w-[170px] justify-between"
          trailingIcon={<Icon name="ChevronDown" size={16} className={`transition-transform`} />}>
          <span className="truncate">{label}</span>
        </Button>
      )}
    >
      {() => (
        <div className="py-1">
          {branches.map((b) => (
            <Checkbox key={b.id} className="w-full px-3 py-1.5" isSelected={selected.has(b.id)} onChange={() => onToggle(b.id)}>
              <span className="truncate">{b.name}</span>
            </Checkbox>
          ))}
        </div>
      )}
    </Menu>
  );
};

// The settings page body (Inbox -> Notification settings, and Settings -> Account -> Notifications). The caller supplies padding.
const NotificationSettingsContent = () => {
  const phone = usePhone();
  const {
    role, prefs, settings, branches, setPref, setSetting, desktopPerm, allowDesktop,
  } = useNotifications();
  const words = bookingWords(useIndustry());
  const cats = categoriesForRole(role);
  const isAdmin = role === 'admin';
  const heard = settings.heard_branch_ids; // null = every branch
  const heardSet = new Set(heard && heard.length ? heard : branches.map((b) => b.id));
  const toggleBranch = (id) => {
    const next = new Set(heardSet);
    if (next.has(id)) next.delete(id); else next.add(id);
    if (next.size === 0) return; // at least one branch must stay on
    setSetting({ heard_branch_ids: next.size === branches.length ? null : [...next] });
  };

  return (
    <div className="max-w-[720px]">
      <Label>What reaches me</Label>
      <Card>
        <div className="md:hidden">
          {cats.map((c, i) => {
            const p = prefFor(prefs, c);
            const m = CATEGORY_META[c];
            return (
              <div key={c} className={`py-3 ${i === cats.length - 1 ? '' : 'border-b border-border'}`}>
                <p className="text-body-2-medium text-text-primary">{m.label}</p>
                <p className="text-caption-1-regular text-text-secondary leading-snug">{m.desc(words)}</p>
                <div className="mt-1 flex items-center gap-6">
                  <span className="flex items-center gap-2 min-h-11 text-caption-1-regular text-text-secondary">Pop-up <Switch on={p.popup} label={`${m.label} pop-up`} onChange={(v) => setPref(c, { popup: v })} /></span>
                  <span className="flex items-center gap-2 min-h-11 text-caption-1-regular text-text-secondary">Sound <Switch on={p.sound} label={`${m.label} sound`} onChange={(v) => setPref(c, { sound: v })} disabled={!settings.sound_enabled} /></span>
                </div>
              </div>
            );
          })}
        </div>
        <div className="hidden md:block">
        <Table aria-label="Notification settings" size="sm">
          <TableHeader>
            <TableColumn id="cat" isRowHeader>Category</TableColumn>
            <TableColumn id="popup" className="text-center w-20">Pop-up</TableColumn>
            <TableColumn id="sound" className="text-center w-20">Sound</TableColumn>
          </TableHeader>
          <TableBody>
            {cats.map((c) => {
              const p = prefFor(prefs, c);
              const m = CATEGORY_META[c];
              return (
                <TableRow key={c} id={c}>
                  <TableCell>
                    <p className=" text-text-primary">{m.label}</p>
                    <p className="text-caption-1-regular text-text-secondary leading-snug">{m.desc(words)}</p>
                  </TableCell>
                  <TableCell className="text-center"><Switch on={p.popup} label={`${m.label} pop-up`} onChange={(v) => setPref(c, { popup: v })} /></TableCell>
                  <TableCell className="text-center"><Switch on={p.sound} label={`${m.label} sound`} onChange={(v) => setPref(c, { sound: v })} disabled={!settings.sound_enabled} /></TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        </div>
      </Card>

      <Label>How</Label>
      <Card>
        <Row icon="Volume2" title="Sound" desc="Played with pop-ups for the categories that have sound on"
          toggle={<Switch on={settings.sound_enabled} label="Sound" onChange={(v) => setSetting({ sound_enabled: v })} />}>
          <div className="flex items-center gap-2 w-full md:w-auto">
            <div className="flex-1 md:flex-none md:w-40">
              <CustomSelect size={phone ? 'lg' : 'sm'} value={normalizeSound(settings.sound_choice)} options={SOUND_CHOICES}
                disabled={!settings.sound_enabled} onChange={(v) => setSetting({ sound_choice: v })} />
            </div>
            <Tooltip label="Preview sound" className="contents"><Button variant="secondary" iconOnly iconName="Play" aria-label="Preview sound" onClick={() => playSound(settings.sound_choice, 'bookings')} /></Tooltip>
          </div>
        </Row>
        <Row icon="Moon" title="Quiet outside opening hours" desc={`No pop-ups or sound outside the opening hours set in Locations`}
          toggle={<Switch on={settings.quiet_outside_hours} label="Quiet outside opening hours" onChange={(v) => setSetting({ quiet_outside_hours: v })} />} />
        <Row
          icon="Monitor"
          title="Desktop alerts when Zennly is in the background"
          last={!(isAdmin && branches.length > 1)}
          desc={
            desktopPerm === 'granted' ? 'On. You will get a browser notification when this tab is hidden.'
              : desktopPerm === 'denied' ? 'Blocked in this browser. To allow it again, click the lock icon beside the address bar, set Notifications to Allow, then reload.'
                : desktopPerm === 'unsupported' ? "This browser doesn't support desktop alerts."
                  : 'Optional. Asked after your first pop-up, never on load.'
          }
        >
          {desktopPerm === 'granted' && <span className="text-caption-1-medium text-success">On</span>}
          {desktopPerm === 'default' && (
            <Button variant="secondary" size="sm" onClick={allowDesktop}>Allow</Button>
          )}
        </Row>
        {isAdmin && branches.length > 1 && (
          <Row icon="Building2" title={`${wordBranchesCap()} I hear from`} desc="Admins only. Pop-ups and sound only; the Inbox keeps everything." last>
            <BranchMulti branches={branches} selected={heardSet} onToggle={toggleBranch} />
          </Row>
        )}
      </Card>
    </div>
  );
};

export default NotificationSettingsContent;
