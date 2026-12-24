// Plan picker: one card per plan. The custom card holds its own price box.
import React from 'react';
import { NumberField } from 'components/base/number-field/number-field';

const card = (on) => `rounded-xl border ${on ? 'border-accent-600 bg-accent-600/10' : 'border-separator-border hover:bg-background-primary-hover'}`;

// options: [{ key, title, note, disabled }]. customKey is the option that asks for a price.
export default function PlanCards({ options, value, onChange, customKey, custom, onCustom }) {
  const choice = (o, className) => (
    <button key={o.key} type="button" aria-pressed={value === o.key} disabled={o.disabled} onClick={() => onChange(o.key)} className={`p-3 text-left ${o.disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'} ${className}`}>
      <p className="text-body-medium text-text-primary">{o.title}</p><p className="text-caption-1-medium text-text-tertiary">{o.note}</p>
    </button>
  );
  return (
    <div role="group" aria-label="Plan" className="grid grid-cols-2 gap-2">
      <div className="col-span-2"><h3 className="text-headline-medium text-text-primary">Plan</h3><p className="text-caption-1-medium text-text-tertiary">What the business pays Zennly.</p></div>
      {options.filter((o) => o.key !== customKey).map((o) => choice(o, card(value === o.key)))}
      {/* An input cannot sit inside a button, so the card is a box around both. */}
      {options.filter((o) => o.key === customKey).map((o) => (
        <div key={o.key} className={`col-span-2 ${card(value === o.key)}`}>
          {choice(o, 'w-full')}
          {value === o.key && <NumberField aria-label="Your price, NPR a month before VAT" placeholder="NPR a month, before VAT" minValue={0} value={custom || NaN} onChange={onCustom} hideSteppers className="px-3 pb-3" />}
        </div>
      ))}
    </div>
  );
}
