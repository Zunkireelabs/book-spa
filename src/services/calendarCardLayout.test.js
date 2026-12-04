import { describe, it, expect } from 'vitest';
import {
  CARD_ICONS, TINY_BELOW, SHORT_BELOW, NARROW_BELOW, cardTier, paymentState, paidWithCredit, iconsForBooking, iconWord, alsoText, nameForms, pickFit,
  LANE_BELOW, iconGroupWidth, fitIcons, planLine1, tinyIconLimits, planTiny, planFullCard, statusTag, lockReason,
} from './calendarCardLayout';

describe('cardTier (ZNLY-487: one-line limit is 34 px)', () => {
  it('maps heights to tiers at the limits', () => {
    expect(TINY_BELOW).toBe(34);
    expect(SHORT_BELOW).toBe(46);
    expect(cardTier(18)).toBe('tiny');   // 15 min at 72 px/hour
    expect(cardTier(30)).toBe('tiny');   // 15 min at 120 px/hour (was a clipped two-line card)
    expect(cardTier(33.9)).toBe('tiny');
    expect(cardTier(34)).toBe('short');
    expect(cardTier(36)).toBe('short');  // 30 min at 72 px/hour stays two lines
    expect(cardTier(45.9)).toBe('short');
    expect(cardTier(46)).toBe('full');
    expect(cardTier(54)).toBe('full');
    expect(cardTier(0)).toBe('full');
  });
  it('a card under 140 px wide is "narrow"', () => { expect(NARROW_BELOW).toBe(140); });
});

describe('icon order', () => {
  const all = { status: 'Confirmed', paymentStatus: 'partial', specialRequests: 'x', customerNotes: 'allergy', isNewCustomer: true, isOnline: true, sharedCount: 3, payments: [{ paymentMode: 'SessionPackage', amount: 0 }] };
  const keys = (b, prefs, lock) => iconsForBooking(b, prefs, lock).map((i) => i.key);
  it('is alert, unpaid/partly paid, online, first, note, package, group, lock', () => {
    expect(keys(all, {}, 'Locked: paid')).toEqual(['alert', 'pay', 'online', 'first', 'note', 'pkg', 'group', 'lock']);
    expect(CARD_ICONS.map((i) => i.key)).toEqual(['alert', 'pay', 'online', 'first', 'note', 'pkg', 'group', 'lock']);
  });
  it('a fully PAID tag is quiet: it comes after the other flags, so a paid card leads with its next flag', () => {
    expect(keys({ ...all, paymentStatus: 'paid' }, {}, 'Locked: paid')).toEqual(['alert', 'online', 'first', 'note', 'pkg', 'group', 'pay', 'lock']);
    expect(keys({ status: 'Confirmed', paymentStatus: 'paid', isOnline: true })).toEqual(['online', 'pay']);
  });
  it('the lock is the last icon and obeys its switch', () => {
    expect(iconsForBooking({ status: 'Confirmed', paymentStatus: 'unpaid' }, {}, 'Locked: day closed').pop()).toEqual({ key: 'lock', reason: 'Locked: day closed' });
    expect(keys({ status: 'Confirmed', paymentStatus: 'unpaid' }, { lock: false }, 'Locked: paid')).toEqual(['pay']);
    expect(keys({ status: 'Confirmed', paymentStatus: 'unpaid' }, {}, null)).toEqual(['pay']);
  });
  it('respects the off switches', () => {
    expect(keys(all, { pay: false, online: false }, null)).toEqual(['alert', 'first', 'note', 'pkg', 'group']);
  });
  it('credit detection', () => {
    expect(paidWithCredit({ payments: [{ paymentMode: 'Cash', amount: 5 }] })).toBe(false);
    expect(paidWithCredit({ payments: [{ paymentMode: 'VoucherWallet', amount: 5 }] })).toBe(true);
    expect(paidWithCredit({})).toBe(false);
  });
});

describe('icon words and the "+N" tooltip', () => {
  it('names every icon', () => {
    expect(iconWord({ key: 'pay', state: 'partial' })).toBe('Partly paid');
    expect(iconWord({ key: 'pay', state: 'unpaid' })).toBe('Unpaid');
    expect(iconWord({ key: 'pay', state: 'paid' })).toBe('Paid');
    expect(iconWord({ key: 'alert' })).toBe('Customer alert');
    expect(iconWord({ key: 'alert' }, { customer: 'Client' })).toBe('Client alert');
    expect(iconWord({ key: 'group', count: 3 })).toBe('Group of 3');
    expect(iconWord({ key: 'lock', reason: 'Locked: paid' })).toBe('Locked: paid');
  });
  it('lists exactly what is hidden', () => {
    expect(alsoText([{ key: 'online' }, { key: 'first' }])).toBe('Also: Booked online · First visit');
  });
});

describe('name ladder: full → First L. → First → initials (floor: two initials)', () => {
  it('shortens', () => { expect(nameForms('Akarsha Shrestha')).toEqual(['Akarsha Shrestha', 'Akarsha S.', 'Akarsha', 'A.S.']); });
  it('uses the last word as the surname', () => { expect(nameForms('Maya Devi Tamang')).toEqual(['Maya Devi Tamang', 'Maya T.', 'Maya', 'M.T.']); });
  it('one word stays whole (no single-letter name)', () => { expect(nameForms('Vidisha')).toEqual(['Vidisha', 'Vidisha', 'Vidisha', 'Vidisha']); });
  it('a name with no surname to shorten ("Room 2") stays whole', () => { expect(nameForms('Room 2')).toEqual(['Room 2', 'Room 2', 'Room 2', 'Room 2']); });
  it('masked names stay whole', () => { expect(nameForms('•••••')).toEqual(['•••••', '•••••', '•••••', '•••••']); });
  it('pickFit takes the widest candidate that fits, else the narrowest', () => {
    expect(pickFit([100, 64, 28], 120)).toBe(0);
    expect(pickFit([100, 64, 28], 70)).toBe(1);
    expect(pickFit([100, 64, 28], 30)).toBe(2);
    expect(pickFit([100, 64, 28], 10)).toBe(2);
  });
});

describe('icon group fit', () => {
  const widths = [13, 13, 13, 13, 12]; const chip = 14;
  it('width = icons + gaps (+ the +N chip when some are hidden)', () => {
    expect(iconGroupWidth(widths, chip, 5)).toBe(13 * 4 + 12 + 5 * 4);
    expect(iconGroupWidth(widths, chip, 1)).toBe(13 + 5 + 14);
    expect(iconGroupWidth(widths, chip, 0)).toBe(14);
  });
  it('shows as many as fit, never fewer than the top icon', () => {
    expect(fitIcons({ widths, chipWidth: chip, avail: 200 })).toBe(5);
    expect(fitIcons({ widths, chipWidth: chip, avail: 55 })).toBe(2);
    expect(fitIcons({ widths, chipWidth: chip, avail: 5 })).toBe(1);
  });
});

describe('planLine1 (short / full cards, phone full)', () => {
  const base = { lineWidth: 240, timeWidths: [84, 44, 28], nameWidth: 90, iconWidths: [13, 13, 13], chipWidth: 14, allowInline: true };
  it('keeps the name on line 1 when everything fits', () => {
    expect(planLine1(base)).toEqual({ timeIdx: 0, k: 3, inline: true, fits: true });
  });
  it('a narrow card always puts the name on its own line', () => {
    expect(planLine1({ ...base, allowInline: false })).toEqual({ timeIdx: 0, k: 3, inline: false, fits: true });
  });
  it('icons fold into "+N" before the time shrinks; the top icon stays', () => {
    expect(planLine1({ ...base, lineWidth: 130, allowInline: false })).toEqual({ timeIdx: 0, k: 1, inline: false, fits: true });
  });
  it('time ladder: range → start + am/pm → start only, never a partial time', () => {
    expect(planLine1({ ...base, lineWidth: 100, allowInline: false }).timeIdx).toBe(1);
    expect(planLine1({ ...base, lineWidth: 70, allowInline: false })).toEqual({ timeIdx: 2, k: 1, inline: false, fits: true });
  });
  it('no icons: the time stays whole', () => {
    expect(planLine1({ ...base, iconWidths: [], lineWidth: 60, allowInline: false })).toEqual({ timeIdx: 0, k: 0, inline: false, fits: true });
  });
  it('55-60 px lane (ZNLY-487): when time + top icon + "+N" cannot fit whole, fits=false so the card uses the lane form', () => {
    [55, 60, 20].forEach((lineWidth) => expect(planLine1({ ...base, lineWidth, allowInline: false })).toMatchObject({ timeIdx: 2, k: 1, fits: false }));
    expect(planLine1({ ...base, lineWidth: 55, iconWidths: [13], allowInline: false }).fits).toBe(true); // one icon, no chip needed
  });
});

describe('tinyIconLimits (cancelled / no-show one-line card)', () => {
  const icons = [{ key: 'alert' }, { key: 'pay' }, { key: 'online' }];
  it('a plain card may show any icons (at least the top one)', () => { expect(tinyIconLimits(icons, false)).toEqual({ kMin: 1, kCap: 3 }); });
  it('with a status word only a customer alert stays; the rest is "+N"', () => {
    expect(tinyIconLimits(icons, true)).toEqual({ kMin: 1, kCap: 1 });
    expect(tinyIconLimits([{ key: 'pay' }, { key: 'online' }], true)).toEqual({ kMin: 0, kCap: 0 });
  });
  it('no icons, no limits', () => { expect(tinyIconLimits([], true)).toEqual({ kMin: 0, kCap: 0 }); });
});

describe('planTiny (one-line card)', () => {
  const base = { lineWidth: 170, timeWidths: [46, 30], tagWidth: 0, nameWidths: [96, 64, 48, 28], iconWidths: [13, 13, 13], chipWidth: 14, kMin: 1, kCap: 3 };
  it('roomy: full name and every icon', () => {
    expect(planTiny({ ...base, lineWidth: 300 })).toEqual({ timeIdx: 0, nameIdx: 0, k: 3, fits: true });
  });
  it('icons give way before the name: full name + top icon + "+N" beats "First L." + every icon', () => {
    expect(planTiny({ ...base, lineWidth: 185 })).toEqual({ timeIdx: 0, nameIdx: 0, k: 1, fits: true });
  });
  it('the name gives way first: "First L." with the top icon + "+N" rather than dropping the top icon', () => {
    expect(planTiny({ ...base, lineWidth: 150 })).toEqual({ timeIdx: 0, nameIdx: 1, k: 1, fits: true });
  });
  it('"First L." takes every icon that fits, then "First" with the top icon, before initials', () => {
    expect(planTiny({ ...base, lineWidth: 170 })).toEqual({ timeIdx: 0, nameIdx: 1, k: 3, fits: true });
    expect(planTiny({ ...base, lineWidth: 140 })).toEqual({ timeIdx: 0, nameIdx: 2, k: 1, fits: true }); // then "First", still with the top icon
  });
  it('then initials (floor), keeping the top icon', () => {
    const r = planTiny({ ...base, lineWidth: 100, kCap: 3 });
    expect(r.nameIdx).toBe(3);
    expect(r.k).toBeGreaterThanOrEqual(1);
  });
  it('then the time drops its am/pm, never a partial time', () => {
    const r = planTiny({ ...base, lineWidth: 78 });
    expect(r).toEqual({ timeIdx: 1, nameIdx: 3, k: 1, fits: false });
  });
  it('a 15-min overlap card 2-up keeps "time + First L. + top icon (or +N)"', () => {
    const r = planTiny({ ...base, lineWidth: 169, timeWidths: [46, 30], nameWidths: [96, 64, 48, 28], iconWidths: [13, 13], kCap: 2 });
    expect(r.nameIdx).toBeLessThanOrEqual(1);
    expect(r.k).toBeGreaterThanOrEqual(1);
  });
  it('with a status word the icons fold into "+N" (alert only) and the name gives way', () => {
    const r = planTiny({ ...base, lineWidth: 190, tagWidth: 56, kMin: 0, kCap: 0 });
    expect(r.k).toBe(0);
    expect(r.nameIdx).toBeGreaterThanOrEqual(0);
    const alertOnly = planTiny({ ...base, lineWidth: 190, tagWidth: 56, kMin: 1, kCap: 1 });
    expect(alertOnly.k).toBe(1);
  });
  it('"Bishwambhar" + 2:00pm + top icon + "+3" beats initials (first-name-only rung, 178 px line)', () => {
    // widths: 2:00pm 44, [Bishwambhar Pradhananga, Bishwambhar P., Bishwambhar, B.P.] = [150, 100, 72, 32], 4 icons
    const r = planTiny({ lineWidth: 170, timeWidths: [44], nameWidths: [150, 100, 72, 32], iconWidths: [13, 13, 13, 13], chipWidth: 14, kMin: 1, kCap: 4 });
    expect(r).toEqual({ timeIdx: 0, nameIdx: 2, k: 1, fits: true });
  });
  it('nothing to show but time and name', () => {
    expect(planTiny({ ...base, iconWidths: [], kMin: 0, kCap: 0, lineWidth: 300 })).toEqual({ timeIdx: 0, nameIdx: 0, k: 0, fits: true });
  });
  it('a short (30-min) card reads fits=false when initials + top icon do not fit: it falls back to the two-line layout', () => {
    expect(planTiny({ ...base, lineWidth: 60, timeWidths: [46] }).fits).toBe(false);
    expect(planTiny({ ...base, lineWidth: 120, timeWidths: [46] })).toMatchObject({ nameIdx: 3, fits: true });
  });
  it('cancelled / no-show: status word after the time, the alert alone stays and the name goes "First L." before it goes shorter', () => {
    expect(planTiny({ ...base, lineWidth: 220, timeWidths: [46], tagWidth: 56, kMin: 1, kCap: 1 })).toMatchObject({ nameIdx: 1, k: 1, fits: true });
  });
  it('never returns a ladder index out of range, even in a tiny column', () => {
    const r = planTiny({ ...base, lineWidth: 20 });
    expect(r.timeIdx).toBe(1); expect(r.nameIdx).toBe(3); expect(r.k).toBe(1);
  });
});

describe('planFullCard (never overlap, never half-clip)', () => {
  const base = { nameDown: false, hasLead: true, serviceLines: 2, hasRoom: true };
  it('60-min card: both service lines and the room line', () => {
    expect(planFullCard({ ...base, height: 72 })).toEqual({ serviceLines: 2, showRoom: true });
  });
  it('the service wraps onto as many lines as the height allows', () => {
    expect(planFullCard({ ...base, height: 144 })).toEqual({ serviceLines: 2, showRoom: true });
    expect(planFullCard({ ...base, serviceLines: 5, height: 96 })).toEqual({ serviceLines: 4, showRoom: false });
    expect(planFullCard({ ...base, serviceLines: 1, height: 54 })).toEqual({ serviceLines: 1, showRoom: true });
  });
  it('a name on its own line costs a line', () => {
    expect(planFullCard({ ...base, serviceLines: 1, height: 54, nameDown: true })).toEqual({ serviceLines: 0, showRoom: false });
  });
  it('the room line shows only with its service line', () => {
    expect(planFullCard({ ...base, height: 46, nameDown: true })).toEqual({ serviceLines: 0, showRoom: false });
    expect(planFullCard({ ...base, hasLead: false, height: 60 })).toEqual({ serviceLines: 0, showRoom: true });
  });
});

describe('paymentState', () => {
  it('reads paid / partial / unpaid', () => {
    expect(paymentState({ status: 'Confirmed', paymentStatus: 'paid' })).toBe('paid');
    expect(paymentState({ status: 'Confirmed', paymentStatus: 'partial' })).toBe('partial');
    expect(paymentState({ status: 'Confirmed', paymentStatus: 'unpaid' })).toBe('unpaid');
  });
  it('hides on cancelled / no-show unless money was taken', () => {
    expect(paymentState({ status: 'Cancelled', paymentStatus: 'unpaid' })).toBe(null);
    expect(paymentState({ status: 'No Show', paymentStatus: 'unpaid' })).toBe(null);
    expect(paymentState({ status: 'No Show', paymentStatus: 'unpaid', amountPaid: 500 })).toBe('unpaid');
    expect(paymentState({ status: 'Cancelled', paymentStatus: 'partial' })).toBe('partial');
  });
});

describe('statusTag', () => {
  it('tags no-show and cancelled', () => {
    expect(statusTag({ status: 'No Show' })).toBe('No-show');
    expect(statusTag({ status: 'Cancelled' })).toBe('Cancelled');
    expect(statusTag({ status: 'Cancelled', cancellationReason: 'No Show' })).toBe('No-show');
    expect(statusTag({ status: 'Confirmed' })).toBe(null);
  });
});

describe('lockReason', () => {
  const now = new Date('2026-11-19T12:00:00');
  const base = { status: 'Confirmed', paymentStatus: 'unpaid', date: '2026-11-19', startTime: '15:00:00' };
  it('is null for a movable booking', () => { expect(lockReason(base, now)).toBe(null); });
  it('paid wins over everything', () => { expect(lockReason({ ...base, paymentStatus: 'paid', status: 'In-Progress', isLocked: true }, now)).toBe('Locked: paid'); });
  it('finished, in progress, started, day closed in that order', () => {
    expect(lockReason({ ...base, status: 'Completed' }, now)).toBe('Locked: completed');
    expect(lockReason({ ...base, status: 'In-Progress', isLocked: true }, now)).toBe('Locked: in progress');
    expect(lockReason({ ...base, startTime: '10:00:00', isLocked: true }, now)).toBe('Locked: already started');
    expect(lockReason({ ...base, isLocked: true }, now)).toBe('Locked: day closed');
  });
  it('a Pending booking stays movable even if overdue', () => { expect(lockReason({ ...base, status: 'Pending', startTime: '10:00:00' }, now)).toBe(null); });
});

describe('cardTier at the drawn height (ZNLY-487: a card is drawn 2 px shorter than its time span)', () => {
  const drawn = (min, pxPerHour) => Math.max(min / 60 * pxPerHour, 24) - 2;
  it('15 min stays one line, 30 min stays two lines at 72 px/hour', () => {
    expect(cardTier(drawn(15, 72))).toBe('tiny');   // 22
    expect(cardTier(drawn(30, 72))).toBe('short');  // 34: the limit is "< 34", so 34 is still two lines
  });
  it('30 min is a full card at 120 px/hour; 45 min is full at 72 px/hour', () => {
    expect(cardTier(drawn(30, 120))).toBe('full');
    expect(cardTier(drawn(45, 72))).toBe('full');   // 52
  });
});
