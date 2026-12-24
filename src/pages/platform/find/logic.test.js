import { describe, expect, it } from 'vitest';
import { groupByBrand, mapsUrl, readCustomersCsv, whatsappUrl } from './logic';

describe('find customers rules', () => {
  it('reads quoted cells, skips bad, repeated and existing lines', () => {
    const r = readCustomersCsv('\uFEFFbusiness,branch,phone\r\n"Glow, Salon & ""Spa""",Thamel,01-5551234\nFit Gym,Patan,\nfit gym,patan,1\n,Boudha,2\nNuad,Sanepa,3\n\n', [{ brand: 'Nuad', name: 'x', area: 'Sanepa' }]);
    expect(r.good).toEqual([{ brand: 'Glow, Salon & "Spa"', area: 'Thamel', phone: '01-5551234' }, { brand: 'Fit Gym', area: 'Patan', phone: null }]);
    expect(r.skipped).toHaveLength(3);
  });
  it('offers WhatsApp only for Nepal mobiles', () => {
    expect(whatsappUrl('+9779849000000')).toBe('https://wa.me/9779849000000');
    expect(whatsappUrl('+97714400000')).toBeNull();
    expect(whatsappUrl(null)).toBeNull();
  });
  it('never opens a stored link that is not Google Maps', () => {
    expect(mapsUrl({ name: 'A', source_url: 'https://evil.example/google.com/maps', country: 'NP' })).toMatch(/^https:\/\/www\.google\.com\/maps\/search/);
  });
  it('groups branches whatever the capitals', () => {
    expect(groupByBrand([{ brand: 'Nuad Thai', name: 'a' }, { brand: 'nuad thai', name: 'b' }])).toHaveLength(1);
  });
});
