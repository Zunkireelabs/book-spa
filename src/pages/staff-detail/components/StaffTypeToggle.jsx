import React from 'react';
import { RadioGroup } from 'components/base/radio/radio';
import { RadioCard } from 'components/base/radio/radio-card';

// Relabels the existing is_service_staff boolean as an explicit two-option
// choice. Drives which fields StaffDetailsFields/PositionSpecialtiesFields
// show elsewhere on the page.
const StaffTypeToggle = ({ isServiceStaff, onChange }) => (
  <RadioGroup aria-label="Staff type" className="grid grid-cols-2 gap-2 max-w-xl" value={String(isServiceStaff)} onChange={(v) => onChange(v === 'true')}>
    <RadioCard value="true" title="Service Staff" description="Delivers bookable services" />
    <RadioCard value="false" title="Support Staff" description="Not assigned to bookings" />
  </RadioGroup>
);

export default StaffTypeToggle;
