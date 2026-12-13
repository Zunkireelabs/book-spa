import React, { useEffect, useState } from 'react';
import { LinkButton } from 'components/base/buttons/link-button';
import Icon from '../../../../components/AppIcon';
import Button from '../../../../components/ui/Button';
import { RadioGroup } from 'components/base/radio/radio';
import { RadioCard } from 'components/base/radio/radio-card';
import ProfessionalProfileModal from '../ProfessionalProfileModal';
import { RatedAvatar } from '../AvatarCard';

const SkeletonCard = () => (
  <div className="flex items-center gap-3 p-3 border border-(--zn-border) rounded-(--zn-radius-lg) animate-pulse">
    <div className="w-12 h-12 rounded-full bg-(--zn-muted) shrink-0" />
    <div className="flex-1 space-y-2">
      <div className="h-3.5 w-28 bg-(--zn-muted) rounded-sm" />
      <div className="h-3 w-20 bg-(--zn-muted) rounded-sm" />
    </div>
  </div>
);

// Fresha-style "Select professional" step: "Any professional" pinned first, then one
// card per staff member. Single round trip is owned by the parent BookingView
// (fetchBookableTherapists) so this step and DateTimeStep never double-fetch.
const ProfessionalStep = ({
  therapists,
  loading,
  error,
  onRetry,
  enableStaffRatings,
  selectedProfessional,
  onSelect,
}) => {
  const [profileTherapist, setProfileTherapist] = useState(null);

  // Empty roster is a legitimate state (org hasn't set up staff profiles) — auto-pick
  // "Any professional" so a customer is never dead-ended on an empty list.
  useEffect(() => {
    if (!loading && !error && therapists.length === 0 && !selectedProfessional) {
      onSelect({ mode: 'any' });
    }
  }, [loading, error, therapists.length, selectedProfessional, onSelect]);

  if (loading) {
    return (
      <div className="space-y-3" role="radiogroup" aria-label="Pick a professional">
        <SkeletonCard />
        <SkeletonCard />
        <SkeletonCard />
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-sm text-(--zn-muted-foreground)">
          <Icon name="AlertCircle" size={16} className="text-error" />
          Couldn't load our professionals — you can still continue with "Any professional".
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onRetry} className="flex-1">Retry</Button>
          <Button variant="primary" onClick={() => onSelect({ mode: 'any' })} className="flex-1">
            Any professional
          </Button>
        </div>
      </div>
    );
  }

  const selectedKey = selectedProfessional?.mode === 'any'
    ? 'any'
    : selectedProfessional?.mode === 'specific' ? `t:${selectedProfessional.therapist?.id}` : null;

  return (
    <div className="space-y-3">
      <RadioGroup
        aria-label="Pick a professional"
        value={selectedKey}
        onChange={(key) => onSelect(key === 'any' ? { mode: 'any' } : { mode: 'specific', therapist: therapists.find((t) => `t:${t.id}` === key) })}
        className="gap-3"
      >
        <RadioCard
          value="any"
          className="data-selected:border-(--zn-primary)"
          title={(
            <span className="flex items-center gap-3">
              <span className="w-12 h-12 rounded-full shrink-0 flex items-center justify-center bg-(--zn-primary-tint-strong) text-(--zn-primary)">
                <Icon name="Users" size={20} />
              </span>
              <span className="min-w-0 flex flex-col">
                <span>Any professional</span>
                <span className="text-body-regular text-text-secondary">Maximum availability</span>
              </span>
            </span>
          )}
        />

        {therapists.length === 0 ? (
          <p className="text-sm text-(--zn-muted-foreground) px-1">No professionals to choose from yet — "Any professional" still works.</p>
        ) : (
          therapists.map((t) => (
            // "View profile" is its own control, so it sits beside (not inside) the radio card.
            <div key={t.id}>
              <RadioCard
                value={`t:${t.id}`}
                className="data-selected:border-(--zn-primary)"
                title={(
                  <span className="flex items-center gap-3">
                    <RatedAvatar therapist={t} enableStaffRatings={enableStaffRatings} />
                    <span className="min-w-0 flex flex-col">
                      <span className="truncate">{t.name}</span>
                      <span className="truncate text-body-regular text-text-secondary">{t.position || 'Staff'}</span>
                    </span>
                  </span>
                )}
              />
              <LinkButton variant="primary" size="xs" onClick={() => setProfileTherapist(t)} className="ml-[60px] mt-1">View profile</LinkButton>
            </div>
          ))
        )}
      </RadioGroup>

      {profileTherapist && (
        <ProfessionalProfileModal
          therapist={profileTherapist}
          enableStaffRatings={enableStaffRatings}
          onClose={() => setProfileTherapist(null)}
        />
      )}
    </div>
  );
};

export default ProfessionalStep;
