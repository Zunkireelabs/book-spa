import { describe, it, expect } from 'vitest';
import { allOptionText } from './ListToolbarKit';

describe('allOptionText', () => {
  it('pluralises plain nouns', () => {
    expect(allOptionText('Service')).toBe('All services');
    expect(allOptionText('Category')).toBe('All categories');
    expect(allOptionText('Status')).toBe('All statuses');
    expect(allOptionText('Staff')).toBe('All staff');
  });
  it('keeps a label that is not a noun as it is', () => {
    ['Sold by', 'Sold at', 'Sold or free', 'Who', 'Counts as', 'What happened', 'Taken by'].forEach((l) => expect(allOptionText(l)).toBe(l));
  });
});
