import React, { useCallback, useMemo, useRef, useState } from 'react';
import { TableColumn, TableCell } from 'components/base/table/table';
import { Checkbox } from 'components/base/checkbox/checkbox';
import Button from 'components/ui/Button';
import { Menu, MenuItem } from 'components/ui/ListToolbarKit';
import { csvDownload } from 'pages/branch-manager-dashboard/components/Area/listKit';
import { useMediaQuery } from 'components/ui/BottomSheet';

// Every list table outside the Calendar: a leading checkbox column (header = select all), a selected-row highlight (tailwind.css),
// a bar with the bulk actions, and one ⋯ menu per row. Built on react-aria's own row selection, so a row click still runs the row's
// onAction (opens its panel) and only the checkbox selects.
//
//   const sel = useRowSelection(rows.map((r) => r.id));
//   <BulkBar sel={sel} tableRef={tableRef} name="customers" />
//   <Table ref={tableRef} aria-label="…" {...sel.props}>
//     <TableHeader>{selectColumn()} …other columns… {actionColumn()}</TableHeader>
//     <TableBody>{rows.map((r) => <TableRow id={r.id}>{selectCell(r.name)} …cells… {actionCell(<RowMenu label={r.name} items={[…]} />)}</TableRow>)}</TableBody>
//   </Table>
// selectColumn / selectCell / actionColumn / actionCell are plain functions (not components): react-aria needs Column / Cell as direct children.

export const SELECT_ID = '__select';
export const ACTIONS_ID = '__actions';

export function useRowSelection(allIds = []) {
  const [keys, setKeys] = useState(() => new Set());
  const ids = useMemo(() => new Set(allIds.map(String)), [allIds]);
  const onChange = useCallback((next) => setKeys(next === 'all' ? new Set(ids) : new Set([...next].map(String))), [ids]);
  const clear = useCallback(() => setKeys(new Set()), []);
  // Only ids still on screen count: a filter or page change must not leave hidden rows selected.
  const selected = useMemo(() => new Set([...keys].filter((k) => ids.has(k))), [keys, ids]);
  return { selected, count: selected.size, clear, props: { selectionMode: 'multiple', selectedKeys: selected, onSelectionChange: onChange } };
}

export const selectColumn = (className = '') => (
  <TableColumn id={SELECT_ID} className={`w-12 bui-col-skip ${className}`}><Checkbox slot="selection" aria-label="Select all rows" /></TableColumn>
);
export const selectCell = (label = 'row', className = '') => (
  <TableCell className={`w-12 ${className}`}><Checkbox slot="selection" aria-label={`Select ${label}`} /></TableCell>
);
// n = how many buttons the row shows (1: the ⋮ only; 2: one quick action + ⋮; 3: delete, edit and ⋮). The header and its cells must pass the same n.
const ACTION_W = { 1: 'w-14', 2: 'w-24 max-sm:w-14', 3: 'w-32 max-sm:w-14', 4: 'w-52 max-sm:w-14' }; // phone: the quick buttons fold into the ⋮ (RowMenu), so one button wide
export const actionColumn = (className = '', n = 1) => (
  <TableColumn id={ACTIONS_ID} className={`${ACTION_W[n] || 'w-14'} bui-col-skip ${className}`}><span className="block text-end">Actions</span></TableColumn>
);
export const actionCell = (node, n = 1) => <TableCell className={`${ACTION_W[n] || 'w-14'} text-end`}>{node}</TableCell>;

const stop = { onPointerDown: (e) => e.stopPropagation(), onKeyDown: (e) => e.stopPropagation() };

// The one ⋯ menu at the end of a row. items: [{ label, icon?, onClick, danger?, hidden? }]. Empty → renders nothing.
export const RowMenu = ({ label, items }) => {
  const shown = items.filter((i) => i && !i.hidden);
  if (!shown.length) return null;
  // BoardUI row actions: Delete and Edit come out as their own bordered icon buttons, everything else stays in the ⋮ menu.
  // An item can also ask for a button with `quick: true` (its own icon).
  // Phone: a row is tapped to open and the width is short, so the quick buttons fold into the ⋮ menu (nothing is lost, nothing runs off the edge).
  const phone = useMediaQuery('(max-width: 639px)');
  const del = phone ? null : shown.find((i) => /^delete\b/i.test(i.label));
  const edit = phone ? null : shown.find((i) => i !== del && (i.quick || /^edit\b/i.test(i.label)));
  const rest = shown.filter((i) => i !== del && i !== edit);
  const quickBtn = (i, icon) => (
    <Button key={i.label} variant="secondary" size="sm" iconOnly className="size-7! min-h-0!" iconName={icon} aria-label={`${i.label} ${label || 'row'}`} onClick={i.onClick} />
  );
  return (
    <div className="flex justify-end gap-1.5 -my-[5px]" onClick={(e) => e.stopPropagation()} {...stop}>
      {del && quickBtn(del, 'Trash2')}
      {edit && quickBtn(edit, edit.icon && edit.icon !== 'ExternalLink' ? edit.icon : 'Pencil')}
      {rest.length > 0 && (
        <Menu title={label ? `Actions for ${label}` : 'Actions'} trigger={(open, toggle) => (
          <Button variant="secondary" size="sm" iconOnly className="size-7! min-h-0!" iconName="MoreVertical" aria-label={`Actions for ${label || 'row'}`} aria-haspopup="menu" aria-expanded={open} onClick={toggle} />)}>
          {(close) => rest.map((i) => (
            <MenuItem key={i.label} icon={i.icon} danger={i.danger} onClick={() => { close(); i.onClick(); }}>{i.label}</MenuItem>
          ))}
        </Menu>
      )}
    </div>
  );
};


// Reads what the user sees: header text + the selected rows' cells, minus the checkbox and action columns.
// shortcut: exports the rendered text, not the raw data. Fine for "what's on screen"; upgrade to per-table exporters if a report needs raw numbers.
export function exportSelectedRows(tableEl, name) {
  if (!tableEl) return;
  const heads = [...tableEl.querySelectorAll('thead th')];
  const keep = heads.map((th, i) => (th.classList.contains('bui-col-skip') || !th.innerText.trim() ? -1 : i)).filter((i) => i >= 0);
  const txt = (el) => (el?.innerText || '').replace(/\s*\n\s*/g, ' · ').trim();
  const rows = [...tableEl.querySelectorAll('tbody tr[data-selected="true"]')].map((tr) => keep.map((i) => txt(tr.children[i])));
  csvDownload(name, keep.map((i) => txt(heads[i])), rows);
}

// Appears above the table while rows are selected.
export const BulkBar = ({ sel, tableRef, name = 'selected', actions = null }) => {
  if (!sel.count) return null;
  return (
    <div role="region" aria-label="Bulk actions" data-bulk-bar className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-separator-border bg-background-secondary-default">
      <span className="text-body-medium text-text-primary tabular-nums">{sel.count} selected</span>
      <span className="flex-1" />
      {actions}
      <Button variant="secondary" size="sm" iconName="Download" onClick={() => exportSelectedRows(tableRef.current, name)}>Export selected</Button>
      <Button variant="ghost" size="sm" onClick={sel.clear}>Clear</Button>
    </div>
  );
};

export const useTableRef = () => useRef(null);
