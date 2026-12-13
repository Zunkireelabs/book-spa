// DEV ONLY (npm start), local browser only: ON by default so the category picker can be judged with lots of categories; to turn it off run
// `localStorage.demoServices = 0` in the console and reload (`localStorage.removeItem('demoServices')` turns it back on). Remove this file once real services have categories. Nothing is written anywhere. Your real services get a category by name, and ~14 fake ones
// (ids start with "demo-") are added so every category has rows; booking one of those fails on purpose (no such service in the database).
// The whole thing is dead code in a production build (import.meta.env.DEV is false there).
const on = () => import.meta.env.DEV && import.meta.env.MODE !== 'test' && typeof localStorage !== 'undefined' && localStorage.getItem('demoServices') !== '0';

const REAL = { 'Brow Threading': 'Brows', 'Brow Tint': 'Brows', 'Lash Extensions': 'Lashes' };
const FAKE = [
  ['Brows', 'Brow Lamination', 45, 2200, 6], ['Lashes', 'Lash Lift', 60, 1800, 9], ['Lashes', 'Lash Tint', 20, 600, 4],
  ['Nails', 'Manicure', 40, 900, 8], ['Nails', 'Pedicure', 50, 1200, 5], ['Nails', 'Gel Polish', 30, 800, 3],
  ['Hair', 'Haircut', 40, 700, 12], ['Hair', 'Blow Dry', 30, 600, 7], ['Facial', 'Hydrating Facial', 60, 2500, 7],
  ['Massage', 'Deep Tissue', 60, 3500, 5], ['Waxing', 'Full Leg Wax', 45, 1500, 8], ['Packages', 'Bridal Package', 180, 12000, 4], ['Bridal', 'Party Makeup', 60, 3500, 3],
];
const fakeServices = () => FAKE.map(([category, name, duration_minutes, price_npr], i) => ({ id: `demo-${i}`, name, category, duration_minutes, price_npr, effective_price_npr: price_npr, price_type: 'fixed', requires_therapist: true, is_active: true, bookable_online: true }));

export const demoServices = (list) => (on() ? [...(list || []).map((s) => (REAL[s.name] ? { ...s, category: REAL[s.name] } : s)), ...fakeServices()] : list);
export const demoCounts = (counts) => (on() ? [...(counts || []), ...FAKE.map(([, , , , n], i) => ({ service_id: `demo-${i}`, booking_count: n }))] : counts);
