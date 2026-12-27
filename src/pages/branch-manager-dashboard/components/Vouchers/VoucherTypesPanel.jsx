import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Button from 'components/ui/Button';
import { FilterChip } from '../../../../components/ui/ListToolbarKit';
import { setVoucherTypeActive } from '../../../../services/api';
import { typeStats, handedOutSub, npr } from '../../../../services/vouchersView';
import { categoryLabel } from '../../../../services/membershipsView';
import { friendlyError } from '../../../../utils/friendlyError';
import { useMinWidth, useSlashFocus, useStickyBlock, stickyThClass, SearchBox, ListTotal, RowSwitch, csvDownload, EmptyBlock, ErrorBlock, rowStop, CARD_TOP, CARD_BODY, CardBottom } from '../Area/listKit';
import { KindTag } from './voucherBits';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { Skeleton } from 'components/base/skeleton/skeleton';

const isCouponType = (t) => t.percent_off != null;
const KIND_OPTIONS = [{ id: 'value', label: 'Money or service value' }, { id: 'coupon', label: '% off coupon' }];

// Voucher types (V23): worth, "usually" sold or given free, what member discount it counts as, how many were handed out, what is
// still owed on them, and On sale. Admins edit a type in the side panel (row click) and switch it on/off in the row; everyone
// else reads. Sell / Give opens New voucher with that type.
const VoucherTypesPanel = ({ vouchers, types, today, error, onRetry, onChanged, readOnly, isAdmin, stickyTop, registerExport, notify, onIssue, onEditType }) => {
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  const isLg = useMinWidth(1024);
  // Phone: every column shows (same as desktop) and the table scrolls sideways (BoardUI).
  const wSm = true;
  const wMd = isMd || !isSm;
  const wLg = isLg || !isSm;
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [cat, setCat] = useState('');
  const [busy, setBusy] = useState(null);
  const searchRef = useRef(null);
  useSlashFocus(searchRef);
  const { blockRef, sentinelRef, blockH, stuck } = useStickyBlock(stickyTop);

  const stats = useMemo(() => typeStats(vouchers || [], today), [vouchers, today]);
  const cats = useMemo(() => [...new Set((types || []).map((t) => t.category))].map((id) => ({ id, label: categoryLabel(id) })), [types]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (types || []).filter((t) => (!kind || (kind === 'coupon') === isCouponType(t)) && (!cat || t.category === cat)
      && (!q || `${t.name} ${t.code_prefix}`.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.is_active) - Number(a.is_active) || (Number(a.display_order) || 0) - (Number(b.display_order) || 0) || a.name.localeCompare(b.name));
  }, [types, query, kind, cat]);

  const toggle = async (t, on) => {
    setBusy(t.id);
    const { error: err } = await setVoucherTypeActive({ id: t.id, isActive: on });
    setBusy(null);
    if (err) { notify(friendlyError(err, 'Could not change the type.'), 'error'); return; }
    notify(on ? `${t.name} is on sale` : `${t.name} is off sale`);
    onChanged();
  };

  const exportCsv = useCallback(() => {
    csvDownload(`voucher-types-${today}.csv`, ['Type', 'Code prefix', 'Worth', '% off', 'Usually', 'Counts as', 'Handed out', 'Sold', 'Given free', 'Still owed', 'Open coupons', 'On sale'],
      rows.map((t) => { const s = stats[t.id] || {}; return [t.name, t.code_prefix, isCouponType(t) ? '' : t.standard_price, isCouponType(t) ? t.percent_off : '', t.default_issue_kind === 'free' ? 'Given free' : 'Sold', categoryLabel(t.category), s.total || 0, s.sold || 0, s.free || 0, s.owed || 0, s.openCoupons || 0, t.is_active ? 'Yes' : 'No']; }));
  }, [rows, stats, today]);
  useEffect(() => { registerExport({ run: exportCsv, disabled: !types || rows.length === 0 }); }, [exportCsv, types, rows.length, registerExport]);
  useEffect(() => () => registerExport(null), [registerExport]);

  const sel = useRowSelection(useMemo(() => rows.map((t) => String(t.id)), [rows]));
  const tableRef = useRef(null);
  const loading = !types && !error;
  const th = stickyThClass(stuck);
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling
  const colCount = 3 + (wMd ? 1 : 0) + (wLg ? 2 : 0) + (wSm ? 1 : 0) + 1 + 1;

  return (
    <div>
      <div ref={sentinelRef} aria-hidden="true" className="h-px" />
      <div ref={blockRef} className={`sticky z-sticky-filter bg-white ${CARD_TOP}`} style={{ top: stickyTop }}>
        <div className="flex flex-wrap items-center gap-2.5 pt-[18px] pb-2">
          <ListTotal count={loading || error ? null : rows.length} noun={rows.length === 1 ? 'voucher type' : 'voucher types'} />
          <div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end">
            {isSm && <FilterChip label="Kind" value={kind} options={KIND_OPTIONS} onChange={setKind} selectedLabel={KIND_OPTIONS.find((o) => o.id === kind)?.label} />}
            {isSm && <FilterChip label="Counts as" value={cat} options={cats} onChange={setCat} selectedLabel={cats.find((o) => o.id === cat)?.label} />}
            <SearchBox ref={searchRef} value={query} onChange={setQuery} placeholder="Search voucher types" ariaLabel="Search voucher types" />
            {isAdmin && !readOnly && (
              <Button variant="secondary" size="sm" iconName="Plus" onClick={() => onEditType(null)} data-new-type>New voucher type</Button>
            )}
          </div>
        </div>
      </div>

      <div className={CARD_BODY}>
      {error ? <ErrorBlock error={error} onRetry={onRetry} /> : (
        <><BulkBar sel={sel} tableRef={tableRef} name="voucher-types" />
        <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Voucher types" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[720px]">
          <TableHeader>
              {selectColumn(th)}
              <TableColumn id="c1" isRowHeader className={`${th}`} style={thTop}>Voucher type</TableColumn>
              <TableColumn id="c2" className={`${th} `} style={thTop}>Worth</TableColumn>
              {wMd && <TableColumn id="c3" className={`${th}`} style={thTop}>Usually</TableColumn>}
              {wLg && <TableColumn id="c4" className={`${th}`} style={thTop}>Counts as</TableColumn>}
              <TableColumn id="c5" className={`${th} text-end  `} style={thTop}>Handed out</TableColumn>
              {wLg && <TableColumn id="c6" className={`${th} text-end `} style={thTop}>Still owed</TableColumn>}
              {wSm && <TableColumn id="c7" className={`${th}`} style={thTop}>On sale</TableColumn>}
              {actionColumn(th)}
            </TableHeader>
          <TableBody>
            {loading && Array.from({ length: 6 }).map((_, i) => (
              <TableRow key={i} id={`sk${i}`} isDisabled><TableCell /><TableCell colSpan={colCount - 2}><Skeleton className="h-8 w-full" /></TableCell><TableCell /></TableRow>
            ))}
            {!loading && rows.map((t) => {
              const s = stats[t.id];
              const coupon = isCouponType(t);
              const fade = t.is_active ? '' : 'opacity-[.55]';
              const usuallyFree = t.default_issue_kind === 'free';
              const canIssue = !readOnly && t.is_active; // this page is manager / admin (+ read-only viewer), who can sell and give
              const open = () => { if (isAdmin && !readOnly) onEditType(t); };
              return (
                <TableRow key={t.id} id={t.id} data-type-id={t.id} onAction={isAdmin && !readOnly ? open : undefined}
                  className={`group ${isAdmin && !readOnly ? 'cursor-pointer hover:bg-background-secondary-hover' : ''}`}>
                  {selectCell(t.name)}
                  <TableCell>
                    <div className={`pl-2 min-w-0 ${fade}`}>
                      <div className=" text-text-primary flex items-center gap-1.5 min-w-0"><span className="truncate">{t.name}</span>{coupon && <KindTag kind="coupon" />}</div>
                      <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">Codes <span className="font-data">{t.code_prefix}-0001…</span></div>
                    </div>
                  </TableCell>
                  <TableCell className={` tabular-nums whitespace-nowrap ${fade}`}>
                    {coupon ? <><span className="text-[#4338CA]">{Number(t.percent_off)}% off</span><div className="text-caption-1-regular text-text-tertiary">one visit</div></> : npr(t.standard_price)}
                  </TableCell>
                  {wMd && <TableCell className={`text-text-secondary ${fade}`}>{usuallyFree ? <KindTag kind="givenFree" /> : <span className="">Sold</span>}</TableCell>}
                  {wLg && <TableCell className={`text-text-secondary  ${fade}`}>{t.category === 'package' ? 'Package' : categoryLabel(t.category)}</TableCell>}
                  <TableCell className={`text-end ${fade}`}>
                    <div className=" tabular-nums">{s?.total || 0}</div>
                    <div className="text-caption-1-regular text-text-tertiary tabular-nums truncate">{handedOutSub(s)}</div>
                  </TableCell>
                  {isLg && (
                    <TableCell className={`text-end tabular-nums whitespace-nowrap ${fade}`} data-owed>
                      {coupon ? (s?.openCoupons ? `${s.openCoupons} coupon${s.openCoupons === 1 ? '' : 's'} open` : <span className="text-text-tertiary">—</span>)
                        : s?.owed ? npr(s.owed) : <span className="text-text-tertiary">—</span>}
                    </TableCell>
                  )}
                  {isSm && (
                    <TableCell>
                      {isAdmin && !readOnly
                        ? <span {...rowStop} className="inline-flex"><RowSwitch checked={!!t.is_active} onChange={(on) => toggle(t, on)} label={`${t.name} on sale`} busy={busy === t.id} /></span>
                        : <span className="">{t.is_active ? 'On sale' : 'Off'}</span>}
                    </TableCell>
                  )}
                  {actionCell(<RowMenu label={t.name} items={[
                    { label: usuallyFree ? 'Give' : 'Sell', icon: 'Ticket', hidden: !canIssue, onClick: () => onIssue(t.id, usuallyFree ? 'free' : 'sold') },
                    { label: 'Edit', icon: 'Pencil', hidden: !(isAdmin && !readOnly), onClick: open },
                  ]} />)}
                </TableRow>
              );
            })}
          </TableBody>
        </Table></>
      )}
      {!loading && !error && rows.length === 0 && ((types || []).length === 0
        ? <EmptyBlock icon="Ticket" title="No voucher types yet" hint={isAdmin ? 'Add one with New voucher type.' : 'An admin adds the vouchers you can sell.'} />
        : <EmptyBlock icon="Ticket" title="No types match" hint="Try a different search or clear a filter." action={{ label: 'Clear filters', run: () => { setQuery(''); setKind(''); setCat(''); } }} />)}
      </div>
      <CardBottom />
      <p className="text-caption-1-regular text-text-tertiary mt-4 leading-relaxed">
        &quot;Usually&quot; only sets the default on the voucher form; any voucher can still be sold or given free. &quot;Counts as&quot; decides which member discount applies when a member buys it.
        Changes apply to vouchers handed out from now on. Turning a type off stops new ones; vouchers already out can still be used until they expire.
      </p>
    </div>
  );
};

export default VoucherTypesPanel;
