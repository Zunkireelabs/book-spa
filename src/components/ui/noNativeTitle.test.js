// ZNLY-471: every hover hint goes through the shared <Tooltip> (instant, keyboard-reachable), never the browser's slow native title=.
// A component PROP called title (Modal, SidePanel, Card...) is fine: only DOM elements, Link and the shared Button are checked.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// attendance-calendar builds an HTML string for the printed sheet (not React, no hover there): its <td title> is out of scope.
const PRINT_HTML = ['src/pages/attendance-calendar/index.jsx'];
const CHECKED = /^(?:[a-z][a-z0-9]*|Link|NavLink|Button|Tag)$/;

// Names of opening tags that carry a title= attribute at the tag's own level (not inside {...}).
export function nativeTitleTags(src) {
  const hits = [];
  const open = /<([A-Za-z][\w.]*)(?=[\s/>])/g;
  let m;
  while ((m = open.exec(src))) {
    if (!CHECKED.test(m[1])) continue;
    let i = open.lastIndex, depth = 0, quote = null;
    for (; i < src.length; i++) {
      const c = src[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
      if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
      else if (depth === 0 && /\s/.test(c) && /^title=/.test(src.slice(i + 1, i + 7))) {
        hits.push(`<${m[1]}> line ${src.slice(0, i).split('\n').length}`);
      }
    }
    open.lastIndex = i;
  }
  return hits;
}

const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : /\.jsx$/.test(f) && !/\.test\./.test(f) ? [p] : [];
});

describe('no native title= hover hints', () => {
  it('detects a DOM title and ignores component props', () => {
    expect(nativeTitleTags('<button type="button" title="Hi" onClick={() => {}}>x</button>')).toHaveLength(1);
    expect(nativeTitleTags('<span\n  className={`a ${b ? "c" : ""}`}\n  title={x ? "a" : undefined}\n/>')).toHaveLength(1);
    expect(nativeTitleTags('<Modal title="Leave?" onClose={() => {}}>x</Modal>')).toHaveLength(0);
    expect(nativeTitleTags('<div className="a" data-title="x">{t.title}</div>')).toHaveLength(0);
  });

  it('src has none (use <Tooltip label=...> from components/ui/Tooltip)', () => {
    const bad = walk(join(process.cwd(), 'src')).filter((f) => !PRINT_HTML.some((p) => f.endsWith(p))).flatMap((f) => nativeTitleTags(readFileSync(f, 'utf8')).map((h) => `${f.replace(process.cwd() + '/', '')}: ${h}`));
    expect(bad).toEqual([]);
  });
});
