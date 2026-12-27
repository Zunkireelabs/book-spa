import { describe, it, expect } from 'vitest';
import { getNav } from './navRegistry';

describe('the packages menu item', () => {
  const label = (industryType) => getNav({ role: 'manager', isOverall: false, staffLabelPlural: 'x', productLabel: 'y', industryType }).sections.flatMap((s) => s.items).find((i) => i.id === 'packages').label;
  it('reads Packs for fitness only', () => { expect([label('fitness'), label('spa'), label(undefined)]).toEqual(['Packs', 'Packages', 'Packages']); });
});
