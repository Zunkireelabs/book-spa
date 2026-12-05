// G1 (ZNLY-495 audit §9): no NEW fetch-on-open. A useEffect whose deps include isOpen/open/activeTab/show* and whose body reads data
// (fetch*( / supabase.from / .rpc( ) is a request on every open or tab switch. Shared lists come from lib/pickerData, panels from one RPC.
// Existing offenders live in fetchOnOpen.allow (file:line-free, one `path#n` per offender; n = Nth offender in that file). The list may only shrink.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '..');
const OPEN_DEP = /^(isOpen|open|activeTab|show[A-Z]\w*)$/;
const READ = /\bfetch[A-Z]\w*\(|supabase\s*\.\s*from\(|\.rpc\(/;
const PICKERISH = /(Picker|Select|Menu|Dropdown)/;

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const f = path.join(d, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(f);
  return /\.(jsx?|tsx?)$/.test(e.name) && !/\.test\./.test(e.name) ? [f] : [];
});

// body of the balanced (...) that starts at the "(" index
const balanced = (s, i) => { let d = 0; for (let k = i; k < s.length; k++) { if (s[k] === '(') d++; else if (s[k] === ')' && --d === 0) return s.slice(i + 1, k); } return ''; };

export function findOffenders(src) {
  const out = []; const re = /\buseEffect\(/g; let m;
  while ((m = re.exec(src))) {
    const call = balanced(src, m.index + 'useEffect'.length);
    const dm = call.match(/,\s*\[([^\]]*)\]\s*$/);
    if (!dm) continue;
    const deps = dm[1].split(',').map((x) => x.trim().replace(/[?.].*$/, '')).filter(Boolean);
    if (deps.some((x) => OPEN_DEP.test(x)) && READ.test(call.slice(0, dm.index))) out.push(deps.join(','));
  }
  return out;
}

const found = [];
for (const f of walk(SRC)) {
  const rel = path.relative(SRC, f).split(path.sep).join('/');
  findOffenders(fs.readFileSync(f, 'utf8')).forEach((_, i) => found.push(`${rel}#${i + 1}`));
}
const allow = fs.readFileSync(path.join(__dirname, 'fetchOnOpen.allow'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

describe('G1 fetch-on-open ratchet', () => {
  it('finds the pattern (self-check)', () => {
    expect(findOffenders('useEffect(() => { if (isOpen) fetchX(); }, [isOpen]);')).toHaveLength(1);
    expect(findOffenders('useEffect(() => { fetchX(); }, [id]);')).toHaveLength(0);
  });
  it('has no new fetch-on-open effect', () => {
    expect(found.filter((x) => !allow.includes(x)), 'new fetch-on-open: use lib/pickerData or one panel RPC (audit P1/P3), do not add to the allowlist').toEqual([]);
  });
  it('allowlist only shrinks: remove lines that no longer match', () => {
    expect(allow.filter((x) => !found.includes(x))).toEqual([]);
  });
  it('pickers, selects, menus and dropdowns have no allowlist (P1)', () => {
    expect(allow.filter((x) => PICKERISH.test(x.split('#')[0].split('/').pop()))).toEqual([]);
  });
});
