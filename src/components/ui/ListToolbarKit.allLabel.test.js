import { expect, test } from 'vitest';
import { allLabel } from './ListToolbarKit';

test('filter "All …" wording uses the right plural', () => {
  expect(['Home branch', 'Category', 'Status', 'Business', 'Service', 'Staff', 'Counts as'].map(allLabel))
    .toEqual(['All home branches', 'All categories', 'All statuses', 'All businesses', 'All services', 'All staff', 'All counts as']);
});
