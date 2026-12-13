import React, { useMemo, useState } from 'react';
import { LinkButton } from 'components/base/buttons/link-button';
import Button from 'components/ui/Button';
import { RatedAvatar } from './AvatarCard';
import ProfessionalProfileModal from './ProfessionalProfileModal';

const TEAM_PREVIEW = 4;

const SkeletonCard = () => (
  <div className="p-3 border border-(--zn-border) rounded-(--zn-radius-lg) animate-pulse flex flex-col items-center gap-2">
    <div className="w-12 h-12 rounded-full bg-(--zn-muted)" />
    <div className="h-3 w-16 bg-(--zn-muted) rounded-sm" />
    <div className="h-2.5 w-12 bg-(--zn-muted) rounded-sm" />
  </div>
);

// Fresha-style "pick your person before you even open the booking view" grid. Tapping
// a card preselects selectedProfessional so the summary card reads "with <name>" and
// Continue can skip straight to Time — same eligibility rules as the booking view's
// Professional step, just surfaced a layer earlier. Caller decides whether to render
// this at all (gated on showStaffSelection and a non-empty roster).
const TeamSection = ({ therapists, loading, enableStaffRatings, selectedProfessional, onSelect }) => {
  const [profileTherapist, setProfileTherapist] = useState(null);
  const [showAll, setShowAll] = useState(false);

  // A preselected person must not vanish from a collapsed grid — pin them in if
  // they fall outside the preview window, same rule ServicesSection applies.
  const visible = useMemo(() => {
    if (showAll) return therapists;
    const head = therapists.slice(0, TEAM_PREVIEW);
    if (selectedProfessional?.mode === 'specific' && !head.some((t) => t.id === selectedProfessional.therapist.id)) {
      const picked = therapists.find((t) => t.id === selectedProfessional.therapist.id);
      if (picked) return [...head, picked];
    }
    return head;
  }, [therapists, showAll, selectedProfessional]);

  return (
    <div className="py-8">
      <div className="flex items-baseline justify-between mb-4">
        <h2 className="font-normal text-[28px] tracking-[-0.01em] text-(--zn-foreground)">Team</h2>
        {therapists.length > TEAM_PREVIEW && !showAll && (
          <LinkButton variant="primary" size="small" onClick={() => setShowAll(true)}>See all</LinkButton>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3" role="radiogroup" aria-label="Pick a team member">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)
        ) : (
          visible.map((t) => {
            const selected = selectedProfessional?.mode === 'specific' && selectedProfessional.therapist?.id === t.id;
            return (
              <div key={t.id} className="flex flex-col items-center text-center gap-1">
                <Button
                  variant={selected ? 'ghost' : 'secondary'}
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onSelect(selected ? null : { mode: 'specific', therapist: t })}
                  className="h-auto w-full flex-col gap-2 py-3"
                >
                  <RatedAvatar therapist={t} enableStaffRatings={enableStaffRatings} />
                  <div className="min-w-0 max-w-full">
                    <p className="truncate">{t.name}</p>
                    <p className="truncate text-caption-1-regular text-text-secondary">{t.position || 'Staff'}</p>
                  </div>
                </Button>

                <LinkButton variant="primary" size="xs" onClick={() => setProfileTherapist(t)}>View profile</LinkButton>
              </div>
            );
          })
        )}
      </div>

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

export default TeamSection;
