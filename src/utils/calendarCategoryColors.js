// ZNLY-414: colour calendar cards by service category. The one place the palette and the card-colour rule live.
import { getBookingStatusColors } from './bookingStatusColors';

// 12 soft colours (dark text stays readable on all of them). `key` is what service_categories.color stores (migration 441).
export const CATEGORY_PALETTE = [
  { key: 'sky', name: 'Sky', fill: '#D6ECFB' },
  { key: 'indigo', name: 'Indigo', fill: '#DCDDFB' },
  { key: 'lavender', name: 'Lavender', fill: '#E6DDFB' },
  { key: 'pink', name: 'Pink', fill: '#FBDDEE' },
  { key: 'coral', name: 'Coral', fill: '#FCDCD6' },
  { key: 'orange', name: 'Orange', fill: '#FDE3C8' },
  { key: 'amber', name: 'Amber', fill: '#FCEFC2' },
  { key: 'lime', name: 'Lime', fill: '#E8F5C8' },
  { key: 'green', name: 'Green', fill: '#D5F0DC' },
  { key: 'teal', name: 'Teal', fill: '#CDEFEA' },
  { key: 'cyan', name: 'Cyan', fill: '#CFF1F7' },
  { key: 'grey', name: 'Grey', fill: '#E9EAEC' },
];

export const NO_CATEGORY_FILL = '#FFFFFF';

const norm = (s) => String(s ?? '').trim().toLowerCase();
const paletteByKey = new Map(CATEGORY_PALETTE.map((p) => [p.key, p]));

export const categoryFill = (key) => paletteByKey.get(key)?.fill || null;

// The category row for a service's free-text category name (case-insensitive, as utils/serviceCategory.js).
export const findCategory = (categories, name) => {
  const n = norm(name);
  return n ? (categories || []).find((c) => norm(c.name) === n) || null : null;
};

// { fill, bar, text } for one card. Switch off: exactly today's status colours. Switch on: fill = the service's category colour
// (white when the service has no category, the category is unknown or it has no colour); bar = the status colour, always.
export const getCardColors = (status, serviceCategory, categories, flagOn) => {
  const status_ = getBookingStatusColors(status);
  if (!flagOn) return status_;
  return { ...status_, fill: categoryFill(findCategory(categories, serviceCategory)?.color) || NO_CATEGORY_FILL };
};

// The colour a new category should start with: the first palette colour no category uses yet; when all 12 are taken, the least used
// (first in palette order), so it wraps round.
export const nextUnusedColor = (categories) => {
  const counts = new Map(CATEGORY_PALETTE.map((p) => [p.key, 0]));
  (categories || []).forEach((c) => { if (counts.has(c.color)) counts.set(c.color, counts.get(c.color) + 1); });
  const least = Math.min(...counts.values());
  return CATEGORY_PALETTE.find((p) => counts.get(p.key) === least).key;
};
