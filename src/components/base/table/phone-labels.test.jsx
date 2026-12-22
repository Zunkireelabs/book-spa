// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { labelTableCells } from './phone-labels';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from './table';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const html = (cols, row) => `<table><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody><tr>${row.map((c) => `<td>${c}</td>`).join('')}</tr></tbody></table>`;

describe('labelTableCells', () => {
  it('labels the stacked cells from the header and flags empty ones', () => {
    document.body.innerHTML = html(['', 'Name', 'Floor', 'Capacity', 'Notes', ''], ['', 'Room 1', '—', '2', '', '<button>⋮</button>']);
    labelTableCells(document.querySelector('table'));
    const tds = [...document.querySelectorAll('td')];
    expect(tds[3].getAttribute('data-label')).toBe('Capacity');
    expect(tds[4].hasAttribute('data-empty')).toBe(true);
    expect(tds[2].hasAttribute('data-label')).toBe(false); // the first data columns stay on the first line
    expect(tds[5].hasAttribute('data-label')).toBe(false); // the actions column is never labelled
  });
  it('leaves tables with fewer than 5 columns alone', () => {
    document.body.innerHTML = html(['', 'Name', 'Value', ''], ['', 'A', '1', 'x']);
    labelTableCells(document.querySelector('table'));
    expect(document.querySelectorAll('[data-label]').length).toBe(0);
  });
});

const sample = () => (
  <Table aria-label="Rooms">
    <TableHeader>
      <TableColumn id="s" />
      <TableColumn id="n" isRowHeader>Name</TableColumn>
      <TableColumn id="f">Floor</TableColumn>
      <TableColumn id="c">Capacity</TableColumn>
      <TableColumn id="a" />
    </TableHeader>
    <TableBody>
      <TableRow id="r1"><TableCell>x</TableCell><TableCell>Room 1</TableCell><TableCell>3</TableCell><TableCell>2</TableCell><TableCell>⋮</TableCell></TableRow>
    </TableBody>
  </Table>
);

describe('shared Table', () => {
  const media = (matches) => vi.stubGlobal('matchMedia', (q) => ({ matches, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));

  it('labels its stacked cells on a phone', async () => {
    media(true);
    const { container } = render(sample());
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('td[data-label="Capacity"]')).not.toBeNull();
  });
  it('does nothing on a wider screen', async () => {
    media(false);
    const { container } = render(sample());
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('[data-label]')).toBeNull();
  });
});
