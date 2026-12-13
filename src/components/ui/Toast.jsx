import React from 'react';
import { Notification, NotificationViewport } from 'components/base/notification/notification';

// The app's one toast = the BoardUI Notification. A page keeps its own state and renders <Toast /> while it is set.
//   tone: 'success' | 'error' | 'info' | 'neutral'; title (+ optional description); action { label, onClick } (Undo, Open...);
//   onClose runs after the exit animation (the dismiss X, or autoDismiss).
// Every toast sits at the top right, under the bell, on every page: there is no position prop.
// toast-top / toast-bottom keep it clear of the header, the phone nav and the safe area; the zIndex token keeps it above panels and modals.
const STATUS = { success: 'success', error: 'error', info: 'information', neutral: 'neutral' };

const Toast = ({ tone = 'neutral', title, description, action, onClose, autoDismiss, className = '', ...rest }) => (
  <NotificationViewport
    position="top-end"
    className={`toast-top ${className}`}
    style={{ zIndex: 'var(--z-index-toast)' }}
  >
    <Notification
      key={`${title}`}
      status={STATUS[tone] || 'neutral'}
      title={title}
      description={description}
      actions={action ? [{ label: action.label, onClick: action.onClick }] : undefined}
      onDismiss={onClose}
      autoDismissDuration={autoDismiss}
      {...rest}
    />
  </NotificationViewport>
);

export default Toast;
