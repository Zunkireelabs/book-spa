// The BoardUI data table (components/application/data-table) as one reusable table for every platform admin list.
import React, { useRef, useState } from 'react';
import { Focusable } from 'react-aria-components';
import { RiMore2Fill, RiSearchLine } from '@remixicon/react';
import { Button } from 'components/base/buttons/button';
import { Dropdown, DropdownGroup, DropdownItem, DropdownPopover, DropdownTrigger } from 'components/base/dropdown/dropdown';
import { InputBase } from 'components/base/input/input';
import { Pagination } from 'components/base/pagination/pagination';
import { Select, SelectItem } from 'components/base/select/select';
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from 'components/base/table/table';
import { Tooltip, TooltipTrigger } from 'components/base/tooltip/tooltip';
import { useRowSelection, selectColumn, selectCell, exportSelectedRows } from 'components/ui/TableKit';
import { ChevronSortDown } from 'components/foundations/icons/chevrons';

// text(option): the words to show, when the option itself is a code.
export const Filter = ({ label, options, value, onChange, text = (o) => o }) => (
  <Select aria-label={label} className="shrink-0" popoverClassName="min-w-40" selectedKey={value} onSelectionChange={(k) => onChange(String(k))}>
    {options.map((o) => <SelectItem key={o} id={o} textValue={text(o)}>{text(o)}</SelectItem>)}
  </Select>
);
// A button inside a clickable row must not also open the row.
const stop = (e) => e.stopPropagation();
export const NoRow = ({ className, children }) => <div className={className} onPointerDown={stop} onPointerUp={stop} onMouseDown={stop} onClick={stop} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') stop(e); }}>{children}</div>;
const Action = ({ icon, label, onClick }) => (
  <TooltipTrigger delay={200}><Focusable><Button variant="secondary" iconOnly leadingIcon={icon} size="small" aria-label={label} onClick={onClick} /></Focusable><Tooltip size="md">{label}</Tooltip></TooltipTrigger>
);
function More({ name, items }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <Dropdown isOpen={isOpen} onOpenChange={setOpen}>
      <DropdownTrigger aria-label={`More actions for ${name}`} className={`relative inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border-button-default bg-background-primary-default text-foreground-icon-primary shadow-xs hover:border-border-button-hover hover:bg-background-primary-hover ${isOpen ? 'border-border-button-active bg-background-primary-active' : ''}`}><RiMore2Fill className="size-[18px] shrink-0" aria-hidden /></DropdownTrigger>
      <DropdownPopover aria-label={`More actions for ${name}`} placement="bottom end" className="w-[220px] p-2"><DropdownGroup>
        {items.map(({ icon: Icon, label, onClick }) => <DropdownItem key={label} onSelect={() => { setOpen(false); onClick?.(); }} className="px-2 py-1.5"><Icon className="size-[18px] shrink-0 text-foreground-icon-secondary" aria-hidden /><span className="truncate text-body-medium text-text-primary">{label}</span></DropdownItem>)}
      </DropdownGroup></DropdownPopover>
    </Dropdown>
  );
}

// cols: { label, cell(row), sort?(row), w? }. Every row needs an id. actions(row): two icon buttons, the rest go in the ⋮ menu.
// server: { total, page, setPage, sort: { by, desc } | null, setSort } when the database filters, sorts and pages; `rows` is then one page and
// a column's `sort` is the name the database sorts by.
export default function DataTable({ title = 'Total Results', noun, plural = `${noun}s`, cols, rows, filters, search, onOpen, actions, button, pageSize = 8, min = 'min-w-[1000px]', server }) {
  const [ownSort, setOwnSort] = useState(null);
  const [ownPage, setOwnPage] = useState(1);
  const page = server ? server.page : ownPage; const setPage = server ? server.setPage : setOwnPage;
  const at0 = server?.sort ? cols.findIndex((c) => c.sort === server.sort.by) : -1;
  const sort = server ? (at0 < 0 ? null : { i: at0, dir: server.sort.desc ? -1 : 1 }) : ownSort;
  const setSort = (next) => { if (!server) { setOwnSort(next); return; } const s = next(sort); server.setSort(s && { by: cols[s.i].sort, desc: s.dir === -1 }); };
  const [q, setQ] = useState('');
  const hits = search ? rows.filter((r) => search(r).toLowerCase().includes(q.trim().toLowerCase())) : rows;
  const by = !server && sort && cols[sort.i].sort;
  const sorted = by ? [...hits].sort((a, b) => { const x = by(a); const y = by(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; }) : hits;
  const pages = Math.max(1, Math.ceil((server ? server.total : sorted.length) / pageSize)); const at = Math.min(page, pages);
  const count = server ? server.total : sorted.length;
  const shown = server ? rows : sorted.slice((at - 1) * pageSize, at * pageSize);
  const sel = useRowSelection(shown.map((r) => r.id));
  const table = useRef(null);
  // A short list with no actions: equal columns and the last one right-aligned, so no empty strip is left at the end.
  const even = !actions && cols.length <= 5;
  const end = (i) => even && i === cols.length - 1;
  const Head = ({ c, i }) => (c.sort ? (
    <button type="button" onClick={() => setSort((s) => (s?.i !== i ? { i, dir: 1 } : s.dir === 1 ? { i, dir: -1 } : null))} className={`flex cursor-pointer items-center gap-0.5 whitespace-nowrap ${end(i) ? 'ms-auto' : ''}`}>{c.label}
      <ChevronSortDown className={`size-6 shrink-0 transition-transform duration-150 ${sort?.i === i ? `text-text-secondary ${sort.dir === 1 ? 'rotate-180' : ''}` : 'text-text-tertiary'}`} /></button>
  ) : <span className={`whitespace-nowrap ${end(i) ? 'block text-end' : ''}`}>{c.label}</span>);
  return (
    <div className="flex w-full flex-col items-center gap-5">
      <section className={`flex w-full min-w-0 flex-col rounded-2xl border border-separator-border pt-2 ${pages > 1 ? 'pb-3' : 'overflow-hidden'}`}>
        <div className="flex w-full flex-col items-start gap-3 px-3 py-1 sm:flex-row sm:items-center sm:justify-between">
          {sel.count > 0 ? (
            <div className="flex h-10 items-center gap-2"><span className="text-body-medium whitespace-nowrap text-text-primary">{sel.count} selected</span><Button variant="secondary" size="small" onClick={() => exportSelectedRows(table.current, plural)}>Export</Button><Button variant="ghost" size="small" onClick={sel.clear}>Clear</Button></div>
          ) : <div className="flex flex-col justify-center"><p className="text-body-medium whitespace-nowrap text-text-tertiary">{title}</p><p className="text-body-medium whitespace-nowrap text-text-primary">{count} {count === 1 ? noun : plural}</p></div>}
          <div className="-mx-3 flex w-[calc(100%+1.5rem)] items-center gap-2.5 overflow-x-auto px-3 py-0.5 sm:mx-0 sm:w-auto sm:flex-wrap sm:justify-end sm:overflow-visible sm:px-0">
            {filters}
            {search && <InputBase aria-label={`Search ${plural}`} placeholder="Search" leadingIcon={RiSearchLine} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} fieldClassName="min-w-[153px] flex-1 rounded-full bg-background-secondary-default sm:w-[153px] sm:min-w-0 sm:flex-none" className="text-body-medium" />}
            {button}
          </div>
        </div>
        <div className="mt-2">
          <Table ref={table} {...sel.props} aria-label={plural} size="sm" className={even ? `table-fixed ${min}` : min} onRowAction={onOpen ? (id) => onOpen(rows.find((r) => String(r.id) === String(id))) : undefined}>
            <TableHeader>
              {[selectColumn(), ...cols.map((c, i) => (
                <TableColumn key={c.label} id={c.label} isRowHeader={i === 0} className={even ? undefined : c.w}>
                  <Head c={c} i={i} />
                </TableColumn>)),
              ...(actions ? [<TableColumn key="actions" id="actions" className="w-[132px] bui-col-skip">Actions</TableColumn>] : [])]}
            </TableHeader>
            <TableBody renderEmptyState={() => <div className="flex h-40 items-center justify-center text-body-medium text-text-tertiary">No {plural} match your filters.</div>}>
              {shown.map((r) => { const acts = actions?.(r) || []; return (
                <TableRow key={r.id} id={r.id} className={onOpen ? 'cursor-pointer' : undefined}>
                  {[React.cloneElement(selectCell(String(r.id)), { key: '__select' }), ...cols.map((c, i) => (
                    <TableCell key={c.label} className={even ? undefined : c.w}>{i === 0 ? <div className="min-w-0 text-body-medium text-text-primary">{c.cell(r)}</div> : <div className={`whitespace-nowrap text-body-medium tabular-nums text-text-primary ${end(i) ? 'text-end' : ''}`}>{c.cell(r)}</div>}</TableCell>)),
                  ...(actions ? [<TableCell key="actions" className="w-[132px]"><NoRow className="flex items-center gap-2.5">{acts.slice(0, 2).map((a) => <Action key={a.label} {...a} />)}{acts.length > 2 && <More name={String(r.id)} items={acts.slice(2)} />}</NoRow></TableCell>] : [])]}
                </TableRow>); })}
            </TableBody>
          </Table>
        </div>
        {pages > 1 && <div className="border-t border-separator-border px-3 pt-3"><Pagination page={at} totalPages={pages} onChange={setPage} /></div>}
      </section>
    </div>
  );
}
