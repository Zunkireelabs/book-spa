import React from 'react';
import { NEPAL_TZ } from '../../../../utils/nepalTime';
import { npr } from './listKit';

const paidAt = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: NEPAL_TZ, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });

// Every payment (and refund) of one class spot or pack, then what is left. `lines`: [{ id, title, amount, at, by, who, back }].
export const PaymentLines = ({ label, lines, left = 0, done = 'Nothing left to pay', holder, children }) => (
  <section aria-label={label} className="w-full border border-border rounded-spa px-3 pt-1 pb-3 text-[13px]">
    <ul className="divide-y divide-[#F1F1EF]">
      {lines.map((x) => (
        <li key={x.id} className="flex items-start justify-between gap-3 py-2">
          <span className="min-w-0">
            <span className={`block font-medium ${x.back ? 'text-error' : 'text-text-primary'}`}>{x.title}</span>
            <span className="block text-[12.5px] text-text-tertiary">{paidAt(x.at)}{x.by ? ` · ${x.who} by ${x.by}` : ''}</span>
          </span>
          <span className={`tabular-nums whitespace-nowrap font-medium ${x.back ? 'text-error' : 'text-text-primary'}`}>{x.back ? '− ' : ''}{npr(x.amount)}</span>
        </li>
      ))}
    </ul>
    <p className="flex justify-between gap-3 border-t border-border py-2 font-medium">
      {left > 0 ? <><span>Left to pay</span><span className="tabular-nums text-[#92400e]">{npr(left)}</span></> : <span>{done}</span>}
    </p>
    {left > 0 && holder && <p className="text-[12.5px] text-text-tertiary pb-2">Responsible: {holder}</p>}
    {children}
  </section>
);
