import { useEffect, useState } from 'react';
import { fetchCustomerDateOfBirth } from '../../services/api';
import { formatBirthdayShort, birthdaySoonLabel } from '../../utils/dobInput';
import { nepalNow } from '../../utils/customerDirectory';
import Tooltip from './Tooltip';

// Read-only birthday chip for a customer picked from search (New booking). Nothing to type here: a saved birthday is changed on the customer
// profile, never by a booking. Renders nothing while loading or when the customer has none.
// variant="icon": only a 🎂 button (beside the drawer), shown only when the birthday is near; the label shows on hover.
const ExistingBirthdayChip = ({ customerId, variant = 'chip' }) => {
  const [dob, setDob] = useState('');
  useEffect(() => {
    setDob('');
    if (!customerId) return undefined;
    let live = true;
    fetchCustomerDateOfBirth(customerId).then(({ data }) => { if (live && data) setDob(data); }).catch(() => {});
    return () => { live = false; };
  }, [customerId]);
  if (!dob) return null;
  const soon = birthdaySoonLabel(dob, nepalNow().today);
  if (variant === 'icon') return soon ? (
    <Tooltip label={`${soon} · ${formatBirthdayShort(dob)}`} className="contents">
      <span data-existing-birthday role="img" aria-label={`${soon} · ${formatBirthdayShort(dob)}`} className="inline-flex size-9 items-center justify-center rounded-full text-base">🎂</span>
    </Tooltip>
  ) : null;
  return (
    <span data-existing-birthday className={`inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-caption-1-medium ${soon ? 'bg-[#FBF1D4] text-[#8A5A00] border-[#EBD38A]' : 'bg-background text-text-secondary border-border'}`}>
      <span aria-hidden="true">🎂</span>{soon || formatBirthdayShort(dob)}
    </span>
  );
};

export default ExistingBirthdayChip;
