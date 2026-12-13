import React, { useEffect } from 'react';
import Button from 'components/ui/Button';
import { createPortal } from 'react-dom';
import Icon from '../../../../components/AppIcon';

const OptionCard = ({ icon, title, subtitle, onClick }) => (
  <Button
    variant="secondary"
    onClick={onClick}
    className="h-auto w-full justify-start gap-4 p-5 text-left whitespace-normal [&>span]:min-w-0 [&>span]:shrink [&>span]:justify-start"
  >
    <span className="w-12 h-12 rounded-full shrink-0 flex items-center justify-center bg-(--zn-primary-tint-strong) text-(--zn-primary)">
      <Icon name={icon} size={22} />
    </span>
    <span className="min-w-0 flex flex-col">
      <span className="text-headline-medium text-text-primary">{title}</span>
      <span className="text-body-regular text-text-secondary">{subtitle}</span>
    </span>
  </Button>
);

// Fresha-style entry fork, shown only when GROUP_BOOKING_ENABLED is on — solo
// booking stays the one-tap default everywhere else; this screen only exists
// to offer the second path without touching the solo flow's own entry point.
//
// Renders as a modal (portal + scrim), same pattern as ProfessionalProfileModal —
// a quick either/or prompt doesn't need to swap out the whole page the way
// BookingView/GroupBookingView's multi-step flows do.
const GroupEntryChoice = ({ onChooseSolo, onChooseGroup, onClose }) => {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    // .zn-scope (zennly-theme.css) carries its own opaque `background-color:
    // var(--zn-background)` -- needed so real page roots never show through to
    // plain white, but applied here (for the --zn-* custom properties the dialog
    // card below needs) it paints a solid layer over the FULL viewport, hiding
    // whatever's actually behind the modal regardless of any scrim/blur on top of
    // it. Same latent defect exists in ProfessionalProfileModal/DiscardDialog's
    // identical wrapper -- never surfaced there since neither needed to show real
    // content through its scrim. Inline style beats the class rule outright
    // (highest specificity), no dependency on stylesheet/layer import order.
    <div className="zn-scope fixed inset-0 z-modal-overlay flex items-center justify-center p-4" style={{ backgroundColor: 'transparent' }}>
      <div className="absolute inset-0 bg-white/20 backdrop-blur-md" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Select an option"
        className="relative w-full max-w-md bg-(--zn-card) rounded-(--zn-radius-lg) shadow-[0_4px_24px_rgba(35,33,29,0.18)] p-6"
      >
        <div className="flex items-center justify-between mb-6">
          <h1 className="font-normal text-2xl text-(--zn-foreground)">Select an option</h1>
          <Button variant="secondary" iconOnly iconName="X" aria-label="Close" onClick={onClose} />
        </div>

        <div className="space-y-3">
          <OptionCard
            icon="User"
            title="Book an appointment"
            subtitle="Just for you"
            onClick={onChooseSolo}
          />
          <OptionCard
            icon="Users"
            title="Book group appointment"
            subtitle="For yourself and others"
            onClick={onChooseGroup}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default GroupEntryChoice;
