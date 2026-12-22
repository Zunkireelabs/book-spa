import { describe, it, expect } from 'vitest';
import { shouldShowFillFree, mostBooked, categoryGroups, showCategoryHeaders, priceLine, comboPriceText, comboOriginalText, comboSummaryFromSteps, comboOverrideFromInput, comboPriceFieldValue, applyOffer, searchServices, displayPrice } from './serviceCatalog';

const svc = (id, name, extra = {}) => ({ id, name, duration_minutes: 60, price_npr: 3499, category: 'Hair', ...extra });
const list = [svc('a', 'Alpha'), svc('b', 'Beta'), svc('c', 'Gamma'), svc('d', 'Delta'), svc('e', 'Eps')];
const c = (id, n, at = '2026-11-01T00:00:00Z') => ({ service_id: id, booking_count: n, last_booked_at: at });

describe('mostBooked', () => {
  it('returns [] when the branch total is under 20', () => {
    expect(mostBooked([c('a', 10), c('b', 9)], list)).toEqual([]);
  });
  it('needs 5 each, max 3, highest first', () => {
    expect(mostBooked([c('a', 8), c('b', 7), c('c', 6), c('d', 5), c('e', 4)], list)).toEqual(['a', 'b', 'c']);
    expect(mostBooked([c('a', 15), c('b', 4), c('c', 4)], list)).toEqual(['a']);
  });
  it('ties: later last_booked_at, then name', () => {
    expect(mostBooked([c('a', 6, '2026-10-01T00:00:00Z'), c('b', 6, '2026-11-01T00:00:00Z'), c('c', 6, '2026-11-01T00:00:00Z'), c('d', 6, '2026-09-01T00:00:00Z')], list)).toEqual(['b', 'c', 'a']);
  });
  it('only services in the bookable list; counts still feed the total', () => {
    expect(mostBooked([c('zz', 30), c('a', 5)], list)).toEqual(['a']);
    expect(mostBooked([c('a', 25)], [svc('b', 'Beta')])).toEqual([]);
  });
  it('bad input gives []', () => {
    expect(mostBooked(null, list)).toEqual([]);
    expect(mostBooked([c('a', 30)], [])).toEqual([]);
  });
});

describe('category headers rule', () => {
  const many = (cats, n) => Array.from({ length: n }, (_, i) => svc(`s${i}`, `S${i}`, { category: cats[i % cats.length] }));
  it('needs 2+ categories and more than 8 services', () => {
    expect(showCategoryHeaders(many(['A', 'B'], 9))).toBe(true);
    expect(showCategoryHeaders(many(['A', 'B'], 8))).toBe(false);
    expect(showCategoryHeaders(many(['A'], 20))).toBe(false);
  });
  it('ordered categories first, unordered A–Z after', () => {
    const s = [svc('1', 'x', { category: 'Zed' }), svc('2', 'y', { category: 'Nails' }), svc('3', 'z', { category: 'Apple' }), svc('4', 'w', { category: 'Hair' })];
    expect(categoryGroups(s, { Nails: 2, Hair: 1 }).map((g) => g.name)).toEqual(['Hair', 'Nails', 'Apple', 'Zed']);
  });
});

describe('priceLine', () => {
  it('plain price', () => expect(priceLine(svc('a', 'A'), undefined)).toBe('60 min · NPR 3,499'));
  it('"- From" fixed-price names show the real price, no "from"', () => expect(priceLine(svc('a', 'Cut - From', { price_type: 'fixed' }), [100])).toBe('60 min · NPR 3,499'));
  it('tiered with tier rows: from the lowest of base and tiers', () => expect(priceLine(svc('a', 'A', { price_type: 'tiered' }), [4000, 2500])).toBe('60 min · from NPR 2,500'));
  it('tiered without tier rows: plain', () => expect(priceLine(svc('a', 'A', { price_type: 'tiered' }), [])).toBe('60 min · NPR 3,499'));
  it('hidden prices: duration only', () => expect(priceLine(svc('a', 'A'), undefined, false)).toBe('60 min'));
  it('uses the offer price when present', () => expect(priceLine(svc('a', 'A', { effective_price_npr: 2999 }), undefined)).toBe('60 min · NPR 2,999'));
});

describe('combo price (ZNLY-611)', () => {
  const sum = (o) => ({ step_count: 2, missing_steps: 0, min_total: 3000, max_total: 3000, ...o });
  const combo = svc('k', 'Combo', { is_combo: true, price_npr: 100 });
  it('all steps fixed: the exact sum, never the combo own price', () => expect(priceLine(combo, undefined, true, { k: sum({ min_total: 6200, max_total: 6200 }) })).toBe('60 min · NPR 6,200'));
  it('a tiered step: from the lowest sum', () => expect(comboPriceText(sum({ min_total: 5800, max_total: 6200 }))).toBe('from NPR 5,800'));
  it('a step with no price: says so', () => expect(comboPriceText(sum({ missing_steps: 1 }))).toBe('price needs setting'));
  it('no steps (no row): says so', () => { expect(comboPriceText(undefined)).toBe('no steps yet'); expect(comboPriceText(sum({ step_count: 0 }))).toBe('no steps yet'); });
  it('summaries not loaded yet: duration only, not the combo own 100', () => expect(priceLine(combo, undefined, true, null)).toBe('60 min'));
  it('hidden prices: duration only', () => expect(priceLine(combo, undefined, false, { k: sum() })).toBe('60 min'));
  it('a % offer: the price shown is after the offer, the original is the pre-offer sum', () => {
    const o = sum({ min_total: 6200, max_total: 6200, offer_percent: 20 });
    expect(comboPriceText(o)).toBe('NPR 4,960');
    expect(comboOriginalText(o)).toBe('NPR 6,200');
    expect(priceLine(combo, undefined, true, { k: o })).toBe('60 min · NPR 4,960');
  });
  it('a % offer on a tiered combo: "from" is the offer applied to the lowest sum', () => {
    const o = sum({ min_total: 5800, max_total: 6200, offer_percent: 10 });
    expect(comboPriceText(o)).toBe('from NPR 5,220');
    expect(comboOriginalText(o)).toBe('from NPR 5,800');
  });
  it('an odd total rounds to the paisa, the same rule as the server (ROUND(total*(1-pct/100),2))', () => {
    expect(applyOffer(1801, 12.5)).toBe(1575.88); // 1575.875 -> half up
    expect(applyOffer(1001, 33)).toBe(670.67);   // 670.67
    expect(applyOffer(1800, null)).toBe(1800);
  });
  it('a flat price is the whole price and never raises it (the same as combo_offer_price in SQL)', () => {
    expect(applyOffer(6200, null, 4500)).toBe(4500);
    expect(applyOffer(4000, null, 4500)).toBe(4000); // flat >= the sum: no offer
    expect(applyOffer(6200, null, null)).toBe(6200);
  });
  it('a flat price: exact "NPR F" even for a tiered combo, original = the lowest sum, struck through', () => {
    const o = sum({ min_total: 5800, max_total: 6500, offer_flat: 5000 });
    expect(comboPriceText(o)).toBe('NPR 5,000');
    expect(comboOriginalText(o)).toBe('from NPR 5,800');
  });
  it('a flat price on a combo with missing steps hides nothing it should show', () => { expect(comboPriceText(sum({ missing_steps: 1, offer_flat: 5000 }))).toBe('price needs setting'); expect(comboOriginalText(sum({ missing_steps: 1, offer_flat: 5000 }))).toBeNull(); });
  it('no offer: no original text', () => { expect(comboOriginalText(sum())).toBeNull(); expect(comboOriginalText(sum({ offer_percent: null }))).toBeNull(); });
  it('an offer never hides "price needs setting"', () => { expect(comboPriceText(sum({ missing_steps: 1, offer_percent: 20 }))).toBe('price needs setting'); expect(comboOriginalText(sum({ missing_steps: 1, offer_percent: 20 }))).toBeNull(); });
  it('a plain service ignores combos', () => expect(priceLine(svc('a', 'A'), undefined, true, { a: sum() })).toBe('60 min · NPR 3,499'));
});

describe('comboSummaryFromSteps (the editor, unsaved steps)', () => {
  it('fixed steps: exact sum', () => expect(comboPriceText(comboSummaryFromSteps([{ price_npr: 3000 }, { price_npr: 3200 }]))).toBe('NPR 6,200'));
  it('a tiered step: from the lowest sum', () => expect(comboPriceText(comboSummaryFromSteps([{ price_npr: 3000 }, { price_npr: 3200, tiers: [2800, 3500] }]))).toBe('from NPR 5,800'));
  it('a step with no price set is flagged', () => expect(comboPriceText(comboSummaryFromSteps([{ price_npr: 3000 }, { price_npr: 0, price_type: 'no_default' }]))).toBe('price needs setting'));
  it('no steps', () => expect(comboPriceText(comboSummaryFromSteps([]))).toBe('no steps yet'));
  it('with the offer being edited: after-offer price, original kept', () => {
    const sm = comboSummaryFromSteps([{ price_npr: 3000 }, { price_npr: 3200 }], 25);
    expect(comboPriceText(sm)).toBe('NPR 4,650');
    expect(comboOriginalText(sm)).toBe('NPR 6,200');
  });
  it('with a flat price being edited: it is the price, original kept', () => {
    const sm = comboSummaryFromSteps([{ price_npr: 3000 }, { price_npr: 3200 }], null, 5000);
    expect(comboPriceText(sm)).toBe('NPR 5,000');
    expect(comboOriginalText(sm)).toBe('NPR 6,200');
  });
  it('an override is the price, above or below the sum, exact "NPR X" and no original (not an offer)', () => {
    const steps = [{ price_npr: 3000 }, { price_npr: 3200, tiers: [2800, 3500] }]; // sum "from 5,800"
    [4000, 7500].forEach((o) => {
      const sm = comboSummaryFromSteps(steps, null, null, o);
      expect(comboPriceText(sm)).toBe(`NPR ${o.toLocaleString('en-IN')}`);
      expect(comboOriginalText(sm)).toBeNull();
      expect(sm.steps_min_total).toBe(5800);
    });
  });
  it('an override with a % offer: the percent comes off the override, the original is the override', () => {
    const sm = comboSummaryFromSteps([{ price_npr: 3000 }, { price_npr: 3200 }], 10, null, 4000);
    expect(comboPriceText(sm)).toBe('NPR 3,600');
    expect(comboOriginalText(sm)).toBe('NPR 4,000');
  });
  it('an override with a flat offer: the flat price must be below the OVERRIDE, not the sum', () => {
    const steps = [{ price_npr: 3000 }, { price_npr: 3200 }]; // sum 6200
    expect(comboSummaryFromSteps(steps, null, 3500, 4000).offer_flat).toBe(3500);
    expect(comboSummaryFromSteps(steps, null, 4500, 4000).offer_flat).toBeNull(); // 4500 < the sum 6200 but not below the override
    expect(comboPriceText(comboSummaryFromSteps(steps, null, 4500, 4000))).toBe('NPR 4,000');
  });
  it('an empty or 0 override is no override', () => { [null, 0, ''].forEach((o) => expect(comboPriceText(comboSummaryFromSteps([{ price_npr: 3000 }], null, null, o))).toBe('NPR 3,000')); });
  it('a flat price at or above the lowest sum, or 0, is not an offer (the server rule)', () => {
    [6200, 7000, 0].forEach((f) => {
      const sm = comboSummaryFromSteps([{ price_npr: 3000 }, { price_npr: 3200 }], null, f);
      expect(sm.offer_flat).toBeNull();
      expect(comboOriginalText(sm)).toBeNull();
      expect(comboPriceText(sm)).toBe('NPR 6,200');
    });
  });
});

describe('combo price field (save rule)', () => {
  const sum = (steps) => comboSummaryFromSteps(steps).min_total;
  it('untouched (null) or cleared: no override, the combo follows its steps', () => { [null, undefined, '', '  '].forEach((v) => expect(comboOverrideFromInput(v, 4000)).toBeNull()); });
  it('a value equal to the sum is NOT stored as an override (even typed, or "4000.00")', () => { expect(comboOverrideFromInput('4000', 4000)).toBeNull(); expect(comboOverrideFromInput('4000.00', 4000)).toBeNull(); expect(comboOverrideFromInput(4000, 4000)).toBeNull(); });
  it('a different value is the override, above or below the sum', () => { expect(comboOverrideFromInput('5000', 4000)).toBe(5000); expect(comboOverrideFromInput('2500.5', 4000)).toBe(2500.5); });
  it('zero, negative or text is no override (the form blocks it before saving)', () => { ['0', '-5', 'abc'].forEach((v) => expect(comboOverrideFromInput(v, 4000)).toBeNull()); });
  it('tiered steps: the sum to compare with is the lowest-tier sum', () => {
    const lo = sum([{ price_npr: 3000 }, { price_npr: 3200, tiers: [2800, 3500] }]); // 5800
    expect(lo).toBe(5800);
    expect(comboOverrideFromInput('5800', lo)).toBeNull();
    expect(comboOverrideFromInput('6200', lo)).toBe(6200); // the highest-tier sum is still an override
  });
  it('if the steps change so the sum equals the old override, it is no longer an override', () => { expect(comboOverrideFromInput('5000', sum([{ price_npr: 3000 }, { price_npr: 2000 }]))).toBeNull(); });
  it('the field shows what was typed, else the sum, else empty', () => { expect(comboPriceFieldValue(null, 4000)).toBe('4000'); expect(comboPriceFieldValue('5000', 4000)).toBe('5000'); expect(comboPriceFieldValue('', 4000)).toBe(''); expect(comboPriceFieldValue(null, 0)).toBe(''); });
});

describe('searchServices', () => {
  it('flat, case-insensitive, keeps order', () => expect(searchServices(list, 'LT').map((s) => s.id)).toEqual(['d']));
});

describe('category order, mixed', () => {
  it('a category missing from the order map is not treated as ordered', () => {
    const s = [svc('1', 'x', { category: 'Beta' }), svc('2', 'y', { category: 'Alpha' }), svc('3', 'z', { category: 'Zero' })];
    expect(categoryGroups(s, { Zero: 0 }).map((g) => g.name)).toEqual(['Zero', 'Alpha', 'Beta']);
  });
});

describe('shouldShowFillFree (ZNLY-322)', () => {
  it('Same: only once the group service is set', () => {
    expect(shouldShowFillFree({ serviceMode: 'same', groupServiceId: '', people: [{ serviceId: 'a' }] })).toBe(false);
    expect(shouldShowFillFree({ serviceMode: 'same', groupServiceId: 'a', people: [{}] })).toBe(true);
  });
  it('Different: once at least one guest has a service', () => {
    expect(shouldShowFillFree({ serviceMode: 'different', groupServiceId: 'a', people: [{ serviceId: '' }, { serviceId: '' }] })).toBe(false);
    expect(shouldShowFillFree({ serviceMode: 'different', groupServiceId: '', people: [{ serviceId: '' }, { serviceId: 'b' }] })).toBe(true);
  });
});

describe('displayPrice: one price rule for list, Next, Review and totals', () => {
  const lash = { id: 'l', price_npr: 3000, price_type: 'tiered' };
  it('tiered with tier rows: lowest of base and tiers, marked from', () => {
    expect(displayPrice(lash, [3500, 2500])).toEqual({ amount: 2500, from: true });
  });
  it('tiered without tier rows, and fixed: the base price', () => {
    expect(displayPrice(lash, [])).toEqual({ amount: 3000, from: false });
    expect(displayPrice({ price_npr: 500 }, undefined)).toEqual({ amount: 500, from: false });
  });
  it('no price: null', () => { expect(displayPrice({}, [])).toBeNull(); });
});
