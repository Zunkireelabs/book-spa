import React, { useEffect, useState } from 'react';
import { Field, InlineError, RadioCards, formatShortDate } from 'components/ui/PanelFormKit';
import { fetchClassPayOptions } from '../../../../services/api';
import { useOrg } from '../../../../contexts/OrgContext';
import { npr } from '../Area/listKit';

const STUDIO = 'studio';

// How one customer pays for one class. The database lists the packs that class_book would accept, soonest to end first; the first is preselected.
// customerId null = a walk-in or a new customer: they have no packs. firstPick = a pack just sold to them.
export function useClassPay(sessionId, customerId, firstPick = null) {
  const { classDropIns } = useOrg();
  const keyOf = (id) => `${sessionId}|${id || ''}`;
  const key = keyOf(customerId);
  const [got, setGot] = useState(null);   // the answer, for `key`
  const [pick, setPick] = useState(firstPick && { key, value: firstPick }); // a choice counts only for the customer it was made for
  const [round, setRound] = useState(0);
  useEffect(() => {
    setGot(null);
    if (!sessionId || !customerId) return undefined;
    let live = true;
    fetchClassPayOptions(sessionId, customerId).then((r) => { if (live) setGot({ key, error: r.error?.message || '', packs: r.data?.packs || [], dropIns: r.data?.drop_ins }); });
    return () => { live = false; };
  }, [sessionId, customerId, round]); // eslint-disable-line react-hooks/exhaustive-deps -- key is made of the first two

  const answer = got?.key === key ? got : null;
  const loading = !!sessionId && !!customerId && !answer;
  const error = answer?.error || '';
  const packs = answer?.packs || [];
  const dropIns = answer?.dropIns ?? classDropIns;
  const values = [...packs.map((p) => p.id), ...(dropIns ? [STUDIO] : [])];
  const value = pick?.key === key && values.includes(pick.value) ? pick.value : values[0] || '';
  return {
    loading, error, packs, dropIns, value,
    packageId: value === STUDIO || !value ? null : value,
    atStudio: value === STUDIO,
    problem: loading ? 'Loading how they can pay' : error ? 'Could not load how they can pay' : !value ? 'They need a pack for this class. Drop-ins are switched off.' : '',
    choose: (v, forCustomer = customerId) => setPick({ key: keyOf(forCustomer), value: v }),
    reload: () => setRound((n) => n + 1),
  };
}

// "Pays with". `price` is null for a login that may not see prices. onSell: given to those who may sell packs.
export const PayPicker = ({ pay, price, onChange, onSell }) => (
  <Field label="Pays with">
    {pay.loading ? <p className="text-[13px] text-text-secondary">Loading…</p> : pay.error ? (
      <>
        <InlineError message={pay.error} />
        <button type="button" onClick={pay.reload} className="text-[13px] font-body-medium text-primary hover:underline max-md:min-h-11">Try again</button>
      </>
    ) : (
      <div className="space-y-2">
        {pay.value ? (
          <RadioCards label="Pays with" value={pay.value} onChange={(v) => { pay.choose(v); onChange?.(); }} options={[
            ...pay.packs.map((p) => ({ value: p.id, title: p.name, detail: `${p.left} of ${p.total} classes left · until ${formatShortDate(p.ends_on)}` })),
            ...(pay.dropIns ? [{ value: STUDIO, title: 'Pay at studio', detail: price != null ? npr(price) : '' }] : []),
          ]} />
        ) : <p className="text-[13px] text-text-secondary">No pack for this class, and drop-ins are switched off.</p>}
        {!pay.packs.length && onSell && <button type="button" onClick={onSell} className="text-[13px] font-body-medium text-primary hover:underline max-md:min-h-11">Sell a pack</button>}
      </div>
    )}
  </Field>
);
