import { expect, test } from 'vitest';
import { planFee } from './planFee';

const prices = { Solo: 999, Team: 5999, Business: 14999 };

test('Scale takes 10% off branches 2 to 4, not the first or a fifth', () => {
  expect([1, 2, 4, 5].map((b) => planFee('Business', 1, b, false, prices))).toEqual([14999, 28498, 55496, 70495]);
});
test('other plans have no branch discount', () => {
  expect(planFee('Team', 1, 3, false, prices)).toBe(17997);
  expect(planFee('Solo', 8, 1, true, prices)).toBe(49950);
  expect(planFee('No plan', 3, 2, false, prices)).toBe(0);
});
