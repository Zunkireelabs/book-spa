import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

// Storage rule (migration 338): a write to service-images is accepted only when the FIRST folder is the uploader's org id.
describe('service-images upload paths', () => {
  const src = readFileSync(new URL('./api.js', import.meta.url), 'utf8');
  const uploads = [...src.matchAll(/\.from\('service-images'\)\s*\.upload\((\w+)/g)];

  it('every upload path starts with the org id', () => {
    expect(uploads.length).toBeGreaterThan(0);
    // every mention of an upload to the bucket must be in the shape checked below
    expect(uploads.length).toBe(src.match(/\.from\('service-images'\)\s*\.upload\(/g).length);
    for (const m of uploads) {
      const before = src.slice(0, m.index);
      const path = before.slice(before.lastIndexOf(`const ${m[1]} = `)).split('\n')[0];
      expect(path).toMatch(/^const \w+ = `\$\{profile\.org_id\}\//);
    }
  });
});
