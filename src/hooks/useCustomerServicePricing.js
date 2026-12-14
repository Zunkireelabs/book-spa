import { useEffect, useRef, useState } from 'react';
import { fetchServicePriceForTherapist, fetchServiceComboComponents } from '../services/api';
import { customerFacingServicePriceLabel, formatNPR } from '../services/bookingTransformers';

// A tiered service (migration-323/325) has no single price until a specific
// therapist is known — bookingTransformers.js's customerFacingServicePriceLabel
// returns the range in that case, same as the service list. This hook is what
// resolves it to an actual number once a therapist IS known
// (service_price_for_therapist, wrapped as fetchServicePriceForTherapist),
// for every cart/summary/confirmation screen that shows a total — so a
// tiered line only ever becomes one precise figure, never a guess.
//
// ZNLY-611: a combo is charged the SUM of its steps, each priced for the therapist doing it (the server's public_get_bookable_services already returns
// that sum as the combo's price / range). Its steps are read once (fetchServiceComboComponents) so the confirmation can show one line per step; with a
// therapist known a tiered combo resolves each step like any tiered service and sums them, never asking for a tier price of the combo itself.
// A perItem entry of a combo carries `steps: [{ key, name, amount }]` once they are known.
//
// items: Array<{ key, service, therapistId }> — one entry per priced line.
// therapistId is null/undefined for "any"/unassigned; group bookings pass a
// different therapistId per person.
export function useResolvedServicePricing(items) {
  const [resolved, setResolved] = useState({}); // `${serviceId}:${therapistId}` -> number
  const cacheRef = useRef(resolved);
  cacheRef.current = resolved;
  const [comboSteps, setComboSteps] = useState({}); // comboId -> components
  const comboKey = items.filter((i) => i.service?.is_combo).map((i) => i.service.id).join('|');
  useEffect(() => {
    const ids = [...new Set(comboKey.split('|').filter(Boolean))].filter((id) => !(id in comboSteps));
    if (ids.length === 0) return undefined;
    let cancelled = false;
    Promise.all(ids.map((id) => fetchServiceComboComponents(id).then(({ data }) => [id, data || []]))).then((pairs) => {
      if (!cancelled) setComboSteps((prev) => ({ ...prev, ...Object.fromEntries(pairs) }));
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comboKey]);

  // Primitive dependency key, not the `items` array itself — callers rebuild
  // that array literal every render, which would otherwise refire the fetch
  // effect every render even when nothing actually changed.
  const depKey = items.map((i) => `${i.service?.id ?? ''}:${i.service?.price_type ?? ''}:${i.therapistId ?? ''}`).join('|') + `#${Object.keys(comboSteps).join(',')}`;

  useEffect(() => {
    const toFetch = [];
    for (const { service, therapistId } of items) {
      if (service?.is_combo && service.price_type === 'tiered' && therapistId) {
        for (const c of comboSteps[service.id] || []) {
          const cacheKey = `${c.serviceId}:${therapistId}`;
          if (!(cacheKey in cacheRef.current) && !toFetch.some((f) => f.cacheKey === cacheKey)) toFetch.push({ serviceId: c.serviceId, therapistId, cacheKey });
        }
      } else if (service?.price_type === 'tiered' && therapistId) {
        const cacheKey = `${service.id}:${therapistId}`;
        if (!(cacheKey in cacheRef.current)) toFetch.push({ serviceId: service.id, therapistId, cacheKey });
      }
    }
    if (toFetch.length === 0) return;

    let cancelled = false;
    Promise.all(
      toFetch.map(({ serviceId, therapistId, cacheKey }) =>
        fetchServicePriceForTherapist(serviceId, therapistId).then(({ data }) => [cacheKey, data])
      )
    ).then((pairs) => {
      if (cancelled) return;
      setResolved((prev) => {
        const next = { ...prev };
        for (const [key, value] of pairs) next[key] = value;
        return next;
      });
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [depKey]);

  const perItem = items.map(({ key, service, therapistId }) => {
    if (!service) return { key, label: null, amount: null };

    if (service.is_combo) {
      const tiered = service.price_type === 'tiered';
      const comps = comboSteps[service.id] || [];
      const steps = comps.map((c) => ({ key: c.serviceId, name: c.service?.name || 'Service', amount: tiered ? (therapistId ? resolved[`${c.serviceId}:${therapistId}`] ?? null : null) : (c.service?.priceNpr ?? null) }));
      const stepsKnown = steps.length > 0 && steps.every((x) => x.amount != null);
      if (tiered) {
        if (stepsKnown) { const amount = steps.reduce((n, x) => n + x.amount, 0); return { key, label: formatNPR(amount), amount, steps }; }
        return { key, label: customerFacingServicePriceLabel(service), amount: null, steps: [] }; // staff not known yet: the range, never a guess
      }
      const amount = service.effective_price_npr ?? service.price_npr;
      if (amount == null) return { key, label: null, amount: null, steps: [] };
      return { key, label: formatNPR(Number(amount)), amount: Number(amount), steps: stepsKnown ? steps : [] };
    }

    if (service.price_type === 'tiered') {
      if (therapistId) {
        const amount = resolved[`${service.id}:${therapistId}`];
        if (amount != null) return { key, label: formatNPR(amount), amount };
      }
      // No therapist yet, or still resolving — same range the list showed,
      // never the Unassigned rate standing in for a real price.
      return { key, label: customerFacingServicePriceLabel(service), amount: null };
    }

    if (service.price_type === 'free') return { key, label: 'Free', amount: 0 };
    if (service.price_type === 'calendar_only' || service.price_type === 'no_default') {
      return { key, label: customerFacingServicePriceLabel(service), amount: null };
    }

    const amount = Number(service.effective_price_npr ?? service.price_npr ?? service.price ?? 0);
    return { key, label: formatNPR(amount), amount };
  });

  let sumKnown = 0;
  let rangeLow = 0;
  let rangeHigh = 0;
  let hasUnresolvedRange = false;
  for (const { key, amount } of perItem) {
    const item = items.find((i) => i.key === key);
    if (amount != null) {
      sumKnown += amount;
      rangeLow += amount;
      rangeHigh += amount;
    } else if (item?.service?.price_type === 'tiered') {
      hasUnresolvedRange = true;
      rangeLow += Number(item.service.min_price ?? 0);
      rangeHigh += Number(item.service.max_price ?? 0);
    }
    // calendar_only/no_default contribute nothing to the total, same as before.
  }

  const totalLabel = hasUnresolvedRange
    ? (rangeLow === rangeHigh
        ? formatNPR(rangeLow)
        : `NPR ${rangeLow.toLocaleString('en-IN')} - ${rangeHigh.toLocaleString('en-IN')}`)
    : formatNPR(sumKnown);

  return { perItem, totalLabel, totalIsRange: hasUnresolvedRange };
}
