import { describe, it, expect } from 'vitest';
import { allLabel } from './ListToolbarKit';

describe('allLabel', () => {
  it('pluralises plain nouns', () => {
    expect(allLabel('Service')).toBe('All services');
    expect(allLabel('Category')).toBe('All categories');
    expect(allLabel('Status')).toBe('All statuses');
    expect(allLabel('Staff')).toBe('All staff');
  });
  it('keeps a label that is not a noun as it is', () => {
    ['Sold by', 'Sold at', 'Sold or free', 'Who', 'Counts as', 'What happened', 'Taken by'].forEach((l) => expect(allLabel(l)).toBe(l));
  });
});
