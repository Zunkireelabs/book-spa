import { readFileSync } from 'fs';
import { describe, it, expect } from 'vitest';
import { LIST_URL_KEYS } from './useRangeList';

describe('list panels do not reuse useListUrl keys', () => {
  for (const f of ['SalesListPanel.jsx', 'PaymentsListPanel.jsx']) {
    it(f, () => {
      const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
      const used = [...src.matchAll(/sp\.get\('(\w+)'\)/g), ...src.matchAll(/patch\(\{([^}]*)\}/g)]
        .flatMap((m) => (m[0].startsWith('sp.get') ? [m[1]] : [...m[1].matchAll(/(\w+):/g)].map((x) => x[1])));
      // q and p are the shared search / page keys the panels may write through patch; the rest are reserved.
      const clash = used.filter((k) => LIST_URL_KEYS.includes(k) && !['q', 'p'].includes(k));
      expect(clash).toEqual([]);
    });
  }
});
