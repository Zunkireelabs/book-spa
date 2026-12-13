import React, { useRef } from 'react';
import Icon from '../../../../components/AppIcon';
import { RadioGroup } from 'components/base/radio/radio';
import { RadioCard } from 'components/base/radio/radio-card';
import ProfessionalStep from '../BookingView/ProfessionalStep';

// Fresha's two-tier professional step for a group: "Any professional" applies to the
// whole party in one tap; "Select professional per service" expands the existing
// solo ProfessionalStep once per person, reused unmodified — each instance is
// independent, bound to its own person's professional/onSelect.
const GroupProfessionalStep = ({ people, therapists, loading, error, onRetry, mode, onSelectAnyForAll, onSelectPerGuestMode, onPersonProfessionalSelect }) => {
  // Keyed by person.id so a selection can scroll the NEXT person's section into
  // view, rather than making the customer hunt for it below a long therapist list.
  const sectionRefs = useRef({});

  const handleSelect = (personId, selection) => {
    onPersonProfessionalSelect(personId, selection);
    const index = people.findIndex((p) => p.id === personId);
    const next = people[index + 1];
    if (next) {
      sectionRefs.current[next.id]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="space-y-6">
      <RadioGroup
        aria-label="Choose how to assign professionals"
        value={mode === 'any' || mode === 'per-guest' ? mode : null}
        onChange={(key) => (key === 'any' ? onSelectAnyForAll() : onSelectPerGuestMode())}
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
        <RadioCard
          value="per-guest"
          className="data-selected:border-(--zn-primary)"
          title={(
            <span className="flex items-center gap-3">
              <span className="w-12 h-12 rounded-full shrink-0 flex items-center justify-center bg-(--zn-primary-tint-strong) text-(--zn-primary)">
                <Icon name="UserCheck" size={20} />
              </span>
              <span className="min-w-0 flex flex-col">
                <span>Select professional per service</span>
                <span className="text-body-regular text-text-secondary">Choose for each person individually</span>
              </span>
            </span>
          )}
        />
      </RadioGroup>

      {mode === 'per-guest' && (
        <div className="space-y-6">
          {people.map((person) => (
            <div key={person.id} ref={(el) => { sectionRefs.current[person.id] = el; }}>
              <h3 className="font-medium text-sm text-(--zn-foreground) mb-2">
                {person.label} — {person.service?.name}
              </h3>
              <ProfessionalStep
                therapists={therapists}
                loading={loading}
                error={error}
                onRetry={onRetry}
                selectedProfessional={person.professional}
                onSelect={(selection) => handleSelect(person.id, selection)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default GroupProfessionalStep;
