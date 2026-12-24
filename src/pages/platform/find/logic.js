// Plain rules for "Find customers", with no React in them.
export const COUNTRIES = { NP: 'Nepal', GB: 'United Kingdom', US: 'United States', CA: 'Canada', IN: 'India' };
export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
export const typeName = (t) => (t ? t[0].toUpperCase() + t.slice(1) : 'Other');
export const brandOf = (r) => r.brand || r.name;
export const placeOf = (r) => r.place || r.area || r.city || 'Place not known';
export const branches = (n) => `${n} ${n === 1 ? 'branch' : 'branches'}`;
export const groupByBrand = (rows, nameOf = brandOf) => {
  const groups = new Map();
  rows.forEach((r) => { const k = nameOf(r).toLowerCase(); if (!groups.has(k)) groups.set(k, [nameOf(r), []]); groups.get(k)[1].push(r); });
  return [...groups.values()].sort((a, b) => a[0].localeCompare(b[0]));
};
// Only Nepal mobiles (98…, 97…) can get WhatsApp; a landline cannot.
export const whatsappUrl = (phone) => { const d = String(phone || '').replace(/\D/g, ''); return /^9779[78]\d{8}$/.test(d) ? `https://wa.me/${d}` : null; };
export const siteUrl = (site) => (site ? (/^https?:\/\//i.test(site) ? site : `https://${site}`) : null);
export const mapsUrl = (r) => (/^https:\/\/(www\.)?(google\.[a-z.]+\/maps|maps\.google\.)/.test(r.source_url || '') ? r.source_url
  : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([r.name, r.address || r.area, r.city, COUNTRIES[r.country]].filter(Boolean).join(', '))}`);

// One CSV line into cells; "quoted, cells" may hold commas and "" for a quote.
const cells = (line) => [...line.matchAll(/(?:^|,)(?:\s*"((?:[^"]|"")*)"\s*|([^,]*))/g)].map((m) => (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]).trim());
// business, branch, phone per line. ours: customers we already have.
export const readCustomersCsv = (text, ours) => {
  const key = (brand, area) => `${brand}|${area}`.toLowerCase();
  const seen = new Set(ours.map((r) => key(brandOf(r), r.area || ''))); const good = []; const skipped = [];
  text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || (i === 0 && /^\s*"?business"?\s*,/i.test(line))) return;
    const [brand, area, phone] = cells(line);
    if (!brand || !area) skipped.push(`Line ${i + 1}: business or branch is missing`);
    else if (seen.has(key(brand, area))) skipped.push(`Line ${i + 1}: ${brand}, ${area} is already in the list`);
    else { seen.add(key(brand, area)); good.push({ brand, area, phone: phone || null }); }
  });
  return { good, skipped };
};
