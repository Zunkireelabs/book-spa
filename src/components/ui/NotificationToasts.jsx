import React, { useEffect, useRef, useState } from 'react';
import { LinkButton } from 'components/base/buttons/link-button';
import { Link, useNavigate } from 'react-router-dom';
import Icon from '../AppIcon';
import { useNotifications } from '../../contexts/NotificationsContext';
import { useIndustry } from '../../hooks/useIndustry';
import { bookingWords } from './NotificationBell';
import { Notification, NotificationViewport } from 'components/base/notification/notification';

const VISIBLE_MS = 8000;

// One popup = the BoardUI Notification (title, body, the booking's action, the branch as the small grey text).
export const Card = ({ p, onOpen, onClose, branchName, words, desktop }) => {
  const navigate = useNavigate();
  const n = p.item;
  const isBurst = !!p.burst;
  const isApproval = p.category === 'approvals';
  const iconName = isApproval ? 'Percent' : n?.type === 'attendance_gaps' ? 'Clock' : 'Globe';
  const cta = isBurst ? null : (n.bookingId ? (isApproval ? 'Review' : `Open ${words.one}`) : 'Open');
  const actions = [
    ...(cta ? [{ label: cta, onClick: () => onOpen(n), variant: 'primary' }] : []),
    ...(isBurst ? [{ label: 'Open Inbox', onClick: () => { onClose(); navigate(p.inboxPath); }, variant: 'secondary' }] : []),
  ];
  return (
    <Notification
      status={isApproval ? 'information' : 'success'}
      icon={({ className }) => <Icon name={iconName} size={20} className={className} />}
      title={isBurst ? `${p.burst} new online ${words.many}` : n.title}
      timestamp={branchName}
      description={desktop ? (
        <>
          {!isBurst && n.body}
          <span className="mt-1 flex items-center gap-1.5 flex-wrap text-text-tertiary">
            Get these when Zennly is in another tab?
            <LinkButton variant="primary" size="xs" onClick={desktop.allow}>Allow</LinkButton>
            <LinkButton variant="secondary" size="xs" onClick={desktop.decline}>No thanks</LinkButton>
          </span>
        </>
      ) : (!isBurst && n.body) || undefined}
      actions={actions.length ? actions : undefined}
      autoDismissDuration={p.sticky ? undefined : VISIBLE_MS}
      onDismiss={onClose}
    />
  );
};

const ToastStack = () => {
  const { popups, soundPill, visibleCount, openItem, closePopup, inboxPath, branches, askDesktop, allowDesktop, declineDesktop } = useNotifications();
  const industry = useIndustry();
  const words = bookingWords(industry);
  const [pillDismissed, setPillDismissed] = useState(false);
  const shown = popups.slice(0, visibleCount);
  const extra = popups.length - shown.length;
  const multi = branches.length > 1;
  const nameOf = (id) => (multi ? branches.find((b) => b.id === id)?.name : null);

  return (
    <>
      <NotificationViewport position="top-end" className="toast-top" style={{ zIndex: 'var(--z-index-toast)' }}>
        {extra > 0 && (
          <Link to={inboxPath} className="self-end bg-text-primary text-white rounded-full px-3 py-1 text-xs font-body-medium shadow-spa-elevated">
            +{extra} more · Open Inbox
          </Link>
        )}
        {shown.map((p, i) => (
          <ToastBoundary key={p.key} onError={() => closePopup(p.key)}>
          <Card
            p={{ ...p, inboxPath }}
            desktop={i === 0 && askDesktop ? { allow: allowDesktop, decline: declineDesktop } : null}
            words={words}
            branchName={p.item ? nameOf(p.item.branchId) : null}
            onOpen={(n) => openItem(n)}
            onClose={() => closePopup(p.key)}
          />
          </ToastBoundary>
        ))}
      </NotificationViewport>
      {soundPill && !pillDismissed && (
        <div className="fixed left-5 toast-bottom [--toast-lg:1.25rem] z-toast bg-white border border-gray-200 rounded-full px-3 py-1.5 shadow-spa-elevated flex items-center gap-2 text-xs text-text-secondary">
          <Icon name="VolumeX" size={13} /> Sound is off until you click anywhere on the page ·
          <LinkButton variant="primary" size="xs" onClick={() => setPillDismissed(true)}>Turn on</LinkButton>
        </div>
      )}
    </>
  );
};

// A pop-up must never take the staff app down. Around one card: only that card goes, and onError removes it from the list (its own
// auto-close timer died with it). Around the whole stack: the last resort (the inbox still has every item).
export class ToastBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error, info) { window.__COMPONENT_ERROR__?.(error, info); this.props.onError?.(); }
  render() { return this.state.failed ? null : this.props.children; }
}

const NotificationToasts = () => <ToastBoundary><ToastStack /></ToastBoundary>;

export default NotificationToasts;
