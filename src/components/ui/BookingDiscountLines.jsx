import NumberField from './NumberField';
import React from 'react';
import Button from './Button';
import { formatClockTime } from '../../pages/branch-manager-dashboard/components/calendar/timeFormat';
import { useUse24h } from '../../hooks/useUse24h';
import { CONTROL } from './control';
import { Checkbox as BoardCheckbox } from 'components/base/checkbox/checkbox';

// ZNLY-402 piece 4 (v3): the Discount tab of a booking with several services. Every service is a line (time order, same as Details) with
// its price and a live preview: "Discount - NPR x" and "New price", then the booking's new total. Whole rupees only.
// "Set a different discount per service" turns each line into its own field (same % / NPR choice as the whole-booking one).
const npr = (n) => `NPR ${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

// A line planned at 0 while another line has a discount, and that already carries one: Apply CLEARS it (ZNLY-402 A2), the preview says so.
const planOn = (plan) => (plan?.total || 0) > 0;
const BookingDiscountLines = ({ rows, plan, perService, onTogglePer, type, values, onChange, use24h: use24hProp, canEdit, raised = 0, existingTotal, onRemove, removing, off, onToggle, hosted }) => {
  const [use24hPref] = useUse24h();
  const use24h = use24hProp ?? use24hPref;
  const cleared = (r, l) => planOn(plan) && l.amount === 0 && r.discount > 0;
  const byId = Object.fromEntries((plan?.lines || []).map((l) => [l.id, l]));
  const newTotal = rows.reduce((s, r) => {
    const l = byId[r.id];
    return s + (l && l.amount > 0 ? l.base - l.amount : l && cleared(r, l) ? r.base : r.final);
  }, 0);
  // One service: the row above already shows it, so only the live result is drawn (one line), not a second card.
  if (rows.length === 1) {
    const r = rows[0]; const l = byId[r.id];
    const live = l && l.amount > 0;
    return (
      <div className="space-y-2" data-discount-lines>
        <div className="flex items-center justify-between rounded-2lg bg-background px-3 py-2 text-body-medium" data-discount-line={r.id} data-discount-compact>
          <span className="text-text-secondary">{live ? `Discount − ${npr(l.amount)}` : r.discount > 0 ? `Discount − ${npr(r.discount)}` : 'No discount yet'}</span>
          <span className="flex items-center gap-1">
            <span className={`tabular-nums font-medium ${live ? 'text-warning' : 'text-text-primary'}`} data-discount-total>{npr(newTotal)}</span>
          </span>
        </div>
        {existingTotal > 0 && canEdit && <Button variant="secondary" size="small" onClick={onRemove} disabled={removing}>Remove the discount</Button>}
      </div>
    );
  }
  // Inside Checkout the services are already listed above (each with its own price and pencil): no second list, only the total discount.
  // "Different discount per service" puts a field on each of those rows (PaymentModal discountRowField).
  if (hosted) {
    const total = planOn(plan) ? plan.total : existingTotal || 0;
    // A discount on some services is already shown on their own rows: only the new total here, or it reads as a discount on all.
    const forAll = planOn(plan) ? !perService : rows.every((r) => r.discount > 0);
    return (
      <div className="space-y-2" data-discount-lines data-discount-hosted>
        {forAll && total > 0 && <div className="flex items-center justify-between rounded-2lg bg-background px-3 py-2 text-body-medium">
          <span className="text-text-secondary">{total > 0 ? 'Total discount' : 'No discount yet'}</span>
          <span className={`tabular-nums font-medium ${planOn(plan) ? 'text-warning' : 'text-text-primary'}`} data-discount-total>{total > 0 ? `− ${npr(total)}` : npr(newTotal)}</span>
        </div>}
        {<div className="flex justify-between px-3 text-body-medium font-semibold text-text-primary"><span>New total</span><span className="tabular-nums" data-discount-new-total>{npr(newTotal)}</span></div>}
        {/* Two columns, same as the % / NPR switch and the amount field below. */}
        {canEdit && <div className="grid grid-cols-2 gap-2 pt-2">
          <Button variant="secondary" size="small" className="min-w-0" onClick={onTogglePer}>{perService ? 'One for all services' : 'Discount per service'}</Button>
          <Button variant="secondary" size="small" className="min-w-0" onClick={onRemove} disabled={removing || !(existingTotal > 0 || raised > 0)}>{raised > 0 && !(existingTotal > 0) ? 'Remove price increase' : 'Remove the discount'}</Button>
        </div>}
      </div>
    );
  }
  return (
    <div className="space-y-3" data-discount-lines>
      <div className="rounded-2lg border border-border-button-default bg-background-primary-default divide-y divide-separator-border">
        {rows.map((r) => {
          const l = byId[r.id];
          const editable = canEdit && !!l; // paid services are not in the plan: they cannot be discounted
          const clearing = !!l && cleared(r, l);
          const preview = (l && l.amount > 0) || clearing;
          const disc = clearing ? 0 : preview ? l.amount : r.discount;
          const showDisc = disc > 0 || clearing;
          return (
            <div key={r.id} className="px-3 py-2.5" data-discount-line={r.id}>
              <div className="flex items-start justify-between gap-3">
                {onToggle && rows.length > 1 && <BoardCheckbox size="md" aria-label={`Give ${r.name} the discount`} isSelected={!off?.has(r.id)} isDisabled={r.paymentStatus === 'paid'} onChange={() => onToggle(r.id)} />}
                <div className="min-w-0 flex-1">
                  <p className="text-body-medium text-text-primary">{r.name}</p>
                  <p className="text-caption-1-medium text-text-secondary">{[r.start ? formatClockTime(r.start, use24h) : '', r.minutes ? `${r.minutes} min` : ''].filter(Boolean).join(' · ')}</p>
                </div>
                <span className="flex items-center gap-1 shrink-0">
                  <span className="text-body-regular tabular-nums text-text-primary">{npr(r.base)}</span>
                </span>
              </div>
              {perService && editable && (
                <div className="mt-2 flex items-center gap-2">
                  <NumberField
                    min="0" value={values[r.id] ?? ''}
                    onChange={(e) => onChange(r.id, e.target.value)}
                    placeholder="0" aria-label={`Discount for ${r.name}`}
                    className="w-32!"
                  />
                  <span className="text-caption-1-medium text-text-secondary">{type === 'percentage' ? '%' : 'NPR'}</span>
                </div>
              )}
              {!l && r.paymentStatus === 'paid' && <p className="mt-1 text-caption-1-medium text-text-secondary">Paid, so its price cannot change.</p>}
              {showDisc && (
                <div className="mt-1.5 space-y-0.5 text-caption-1-medium">
                  <div className="flex justify-between"><span className="text-text-secondary">{clearing ? 'Discount removed' : 'Discount'}</span><span className={`tabular-nums ${preview ? 'text-warning' : 'text-error'}`}>{clearing ? `was − ${npr(r.discount)}` : `− ${npr(disc)}`}</span></div>
                  <div className="flex justify-between"><span className="text-text-secondary">New price</span><span className={`tabular-nums ${preview ? 'text-warning' : 'text-text-primary'}`}>{npr(preview ? l.base - l.amount : r.final)}</span></div>
                </div>
              )}
            </div>
          );
        })}
        <div className="px-3 py-2.5 flex justify-between items-center">
          <span className="text-body-medium text-text-primary">Total for the booking</span>
          <span className="text-body-medium tabular-nums text-text-primary" data-discount-total>{npr(newTotal)}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canEdit && rows.length > 1 && <Button variant="secondary" size="small" onClick={onTogglePer}>{perService ? 'Use one discount for the whole booking' : 'Set a different discount per service'}</Button>}
        {existingTotal > 0 && canEdit && <Button variant="secondary" size="small" onClick={onRemove} disabled={removing}>Remove the discount</Button>}
      </div>
    </div>
  );
};

export default BookingDiscountLines;
