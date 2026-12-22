// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { labelTableCells } from './phoneTableLabels';

const table = (cols, row) => `<div class="bui-table-scroller"><table><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody><tr>${row.map((c) => `<td>${c}</td>`).join('')}</tr></tbody></table></div>`;

describe('labelTableCells', () => {
  it('labels the stacked cells from the header and flags empty ones', () => {
    document.body.innerHTML = table(['', 'Name', 'Floor', 'Capacity', 'Notes', ''], ['', 'Room 1', '—', '2', '', '<button>⋮</button>']);
    labelTableCells();
    const tds = [...document.querySelectorAll('td')];
    expect(tds[3].getAttribute('data-label')).toBe('Capacity');
    expect(tds[4].hasAttribute('data-empty')).toBe(true);
    expect(tds[2].hasAttribute('data-label')).toBe(false); // the first data columns stay on the first line
    expect(tds[5].hasAttribute('data-label')).toBe(false); // the actions column is never labelled
  });
  it('leaves tables with fewer than 5 columns alone', () => {
    document.body.innerHTML = table(['', 'Name', 'Value', ''], ['', 'A', '1', 'x']);
    labelTableCells();
    expect(document.querySelectorAll('[data-label]').length).toBe(0);
  });
});
