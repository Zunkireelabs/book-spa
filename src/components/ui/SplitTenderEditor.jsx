import React from 'react';
import Icon from '../AppIcon';
import PaymentMethodSelector from './PaymentMethodSelector';
import { MoneyInput } from './PanelFormKit';
import { round2, tenderRemaining } from '../../utils/splitTenders';

const formatNPR = (amount) => `NPR ${Number(amount || 0).toLocaleString('en-IN')}`;

// Split-payment rows for a form that collects a known `total` (membership deposit / top-up / renewal, package paid amount).
// Controlled: `rows` is `{ amount, paymentMode }[]` (see utils/splitTenders). With ONE row only the method is shown and the amount
// follows `total`; "+ Add method" turns it into an explicit split. Wallet modes are never offered (PaymentMethodSelector has no
// `extraLeaf` here, and the database rejects them too).
const SplitTenderEditor = ({ rows, onChange, total, paymentMethods, defaultMode = 'Cash', idPrefix = 'tnd', label = 'Method', disabled = false }) => {
  const totalNum = round2(total);
  const multi = rows.length > 1;
  const remaining = tenderRemaining(rows, totalNum);

  const update = (i, patch) => onChange(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const add = () => {
    if (rows.length === 1) onChange([{ ...rows[0], amount: totalNum > 0 ? String(totalNum) : '' }, { amount: '', paymentMode: defaultMode }]);
    else onChange([...rows, { amount: '', paymentMode: defaultMode }]);
  };
  const remove = (i) => {
    const next = rows.filter((_, idx) => idx !== i);
    onChange(next.length === 1 ? [{ ...next[0], amount: '' }] : next); // back to one row: the amount follows the total again
  };
  const fill = () => {
    const last = rows.length - 1;
    const cur = round2(rows[last].amount);
    update(last, { amount: String(Math.max(0, round2(cur + remaining))) });
  };

  return (
    <div className="space-y-2" data-split-tenders>
      <p className="font-body font-body-medium text-[13px] text-text-primary">{multi ? 'Payment' : label}</p>
      {rows.map((t, i) => (
        <div key={i} className="flex items-start gap-2">
          <div className={multi ? 'w-36 flex-shrink-0' : 'flex-1 min-w-0'}>
            <PaymentMethodSelector paymentMethods={paymentMethods} value={t.paymentMode} onChange={(val) => update(i, { paymentMode: val })} size="md" disabled={disabled} />
          </div>
          {multi && (
            <>
              <div className="flex-1 min-w-0">
                <MoneyInput id={`${idPrefix}-amount-${i}`} aria-label={`Amount ${i + 1}`} value={t.amount} onChange={(val) => update(i, { amount: val })} disabled={disabled} />
              </div>
              <button type="button" onClick={() => remove(i)} aria-label="Remove method" disabled={disabled}
                className="h-10 w-8 max-md:h-11 max-md:w-11 flex items-center justify-center rounded-spa text-text-secondary hover:bg-black/[0.05]">
                <Icon name="X" size={14} />
              </button>
            </>
          )}
        </div>
      ))}
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={add} disabled={disabled} className="max-md:py-3 text-[13px] font-body-medium text-primary hover:underline">+ Add method</button>
        {multi && totalNum > 0 && (remaining === 0 ? (
          <p className="flex items-center gap-1.5 text-[13px] text-success" aria-live="polite"><Icon name="Check" size={13} />Fully collected</p>
        ) : (
          <p className="text-[13px] text-warning tabular-nums" aria-live="polite">
            {remaining > 0 ? `${formatNPR(remaining)} left to collect · ` : `${formatNPR(-remaining)} over · `}
            <button type="button" onClick={fill} className="font-body-medium text-primary hover:underline max-md:px-2 max-md:py-3">Fill</button>
          </p>
        ))}
      </div>
    </div>
  );
};

export default SplitTenderEditor;
