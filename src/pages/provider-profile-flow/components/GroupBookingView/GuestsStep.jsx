import React from 'react';
import Button from 'components/ui/Button';
import { RadioGroup } from 'components/base/radio/radio';
import { RadioCard } from 'components/base/radio/radio-card';
import ServicesSection from '../ServicesSection';
import { MAX_GROUP_SIZE } from '../../utils/groupBooking';

// Fresha's "Add guests and services" screen — one person active at a time; picking a
// service for the active person reuses the existing ServicesSection, but in
// single-select mode (a click always REPLACES the active person's service, never
// toggles it off) since this screen's job is "exactly one service per guest", not the
// solo flow's multi-service cart.
const GuestsStep = ({ people, services, activeGuestId, onSelectActiveGuest, onServiceChosenForActiveGuest, onAddGuest, onRemoveGuest, maxGroupSize = MAX_GROUP_SIZE }) => {
  const activePerson = people.find((p) => p.id === activeGuestId) || null;
  const atMax = people.length >= maxGroupSize;

  return (
    <div className="space-y-6">
      <RadioGroup aria-label="Guest" value={activeGuestId} onChange={onSelectActiveGuest}>
        {people.map((person) => (
          <div key={person.id} className="flex items-center gap-2">
            <div className="flex-1">
              <RadioCard
                value={person.id}
                className="data-selected:border-(--zn-primary)"
                title={person.label}
                description={person.service ? person.service.name : 'No services selected'}
              />
            </div>
            {!person.isLead && (
              <Button variant="secondary" iconOnly iconName="X" onClick={() => onRemoveGuest(person.id)} aria-label={`Remove ${person.label}`} className="shrink-0" />
            )}
          </div>
        ))}
      </RadioGroup>

      <div>
        <Button variant="secondary" fullWidth iconName="Plus" onClick={onAddGuest} disabled={atMax}>Add guest</Button>
        <p className="mt-2 text-xs text-center text-(--zn-muted-foreground)">
          Book a group appointment for up to {maxGroupSize} guest{maxGroupSize === 1 ? '' : 's'}
        </p>
      </div>

      {activePerson && (
        <div className="pt-4 border-t border-(--zn-border)">
          <h2 className="font-medium text-base text-(--zn-foreground) mb-3">
            Choose a service for {activePerson.label}
          </h2>
          {/* GroupBookingView now renders the same real, fixed CustomerHeader the
              profile page does -- so this is back to ServicesSection's own defaults
              (var(--customer-header-h,64px) / scrollSpyOffset 246), identical to its
              usual instance on the profile page. */}
          <ServicesSection
            services={services}
            selectedServices={activePerson.service ? [activePerson.service] : []}
            onServiceToggle={(service) => onServiceChosenForActiveGuest(service)}
          />
        </div>
      )}
    </div>
  );
};

export default GuestsStep;
