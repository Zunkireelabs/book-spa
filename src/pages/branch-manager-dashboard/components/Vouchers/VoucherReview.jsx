import React, { useMemo, useRef, useState } from 'react';
import Icon from '../../../../components/AppIcon';
import Button from 'components/ui/Button';
import { FilterChip } from '../../../../components/ui/ListToolbarKit';
import { checkLegacyVoucher, undoLegacyCheck } from '../../../../services/api';
import { isCoupon, valueOf, longDate, shortName, matchesVoucherSearch, forPhone } from '../../../../services/vouchersView';
import { formatPhoneGrouped } from '../../../../utils/phone';
import { friendlyError } from '../../../../utils/friendlyError';
import { useMinWidth, useSlashFocus, useStickyBlock, stickyThClass, SearchBox, shortDate, npr, EmptyBlock, CARD_TOP, CARD_BODY, CardBottom } from '../Area/listKit';
import { KindTag } from './voucherBits';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

// Review mode (V23, `?view=vouchers&review=1`): the one-off check of free vouchers and coupons given before values were kept
// (migration-344 flagged the ones still in date with needs_check). Each row: Already used (closes it with a legacy claim for the
// full value, never counted as redeemed) or Still valid (clears the flag). Both can be undone the same day. Rows checked in this
// visit stay listed so they can be undone; "X of N checked" counts them.
const VoucherReview = ({ vouchers, today, stickyTop, onDone, onChanged, notify, onOpen }) => {
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  // Phone: every column shows (same as desktop) and the table scrolls sideways (BoardUI).
  const wSm = true;
  const wMd = isMd || !isSm;
  const [done, setDone] = useState(() => new Map()); // voucherId → 'used' | 'valid' (checked in this visit)
  const [busy, setBusy] = useState(null);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState('');
  const searchRef = useRef(null);
  useSlashFocus(searchRef);
  const { blockRef, sentinelRef, blockH, stuck } = useStickyBlock(stickyTop);

  const rows = useMemo(() => (vouchers || []).filter((v) => v.needsCheck || done.has(v.id)).sort((a, b) => String(a.issuedDate).localeCompare(String(b.issuedDate))), [vouchers, done]);
  const branches = useMemo(() => {
    const m = new Map();
    rows.forEach((v) => v.branchId && m.set(v.branchId, v.branchName));
    return [...m].map(([id, label]) => ({ id, label }));
  }, [rows]);
  const shown = useMemo(() => rows.filter((v) => (!at || v.branchId === at) && matchesVoucherSearch(v, query)), [rows, at, query]);
  const checked = rows.filter((v) => done.has(v.id)).length;
  const total = rows.length;

  const mark = async (v, used) => {
    setBusy(v.id);
    const { error } = await checkLegacyVoucher({ voucherId: v.id, used });
    setBusy(null);
    if (error) { notify(friendlyError(error, 'Could not save the check.'), 'error'); return; }
    setDone((m) => new Map(m).set(v.id, used ? 'used' : 'valid'));
    onChanged();
  };
  const undo = async (v) => {
    setBusy(v.id);
    const { error } = await undoLegacyCheck({ voucherId: v.id });
    setBusy(null);
    if (error) { notify(friendlyError(error, 'Could not undo the check.'), 'error'); return; }
    setDone((m) => { const n = new Map(m); n.delete(v.id); return n; });
    onChanged();
  };

  const sel = useRowSelection(useMemo(() => shown.map((v) => String(v.id)), [shown]));
  const tableRef = useRef(null);
  const th = stickyThClass(stuck);
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling
  return (
    <div>
      <div className="mt-4 rounded-[10px] border border-[#C7D2FE] bg-[#EEF2FF]/70 px-4 py-3 flex items-start gap-3 flex-wrap" role="region" aria-label="Check old free vouchers" data-review-banner>
        <Icon name="AlertTriangle" size={16} className="text-[#4338CA] mt-0.5 shrink-0" />
        <div className="flex-1 min-w-[240px]">
          <p className="text-body-2-semibold text-text-primary">Check {total} free voucher{total === 1 ? '' : 's'} given before the update</p>
          <p className="text-caption-1-regular text-[#515152] mt-0.5">
            These were saved as worth NPR 0, so the app couldn&apos;t redeem them and staff may have honoured them by hand. They&apos;re still in date.
            Mark each one: <b className="font-semibold">Already used</b> closes it, <b className="font-semibold">Still valid</b> keeps its value so the guest can use it.
          </p>
        </div>
        <div className="w-full sm:w-[160px] shrink-0 sm:text-right">
          <b className="text-body-2-semibold tabular-nums" data-review-progress>{checked} of {total} checked</b>
          <div className="h-[5px] rounded-full bg-white mt-1.5 overflow-hidden"><div className="h-full rounded-full bg-primary" style={{ width: `${total ? (checked / total) * 100 : 0}%` }} /></div>
        </div>
      </div>

      <div ref={sentinelRef} aria-hidden="true" className="h-px mt-0.5" />
      <div ref={blockRef} className={`sticky z-sticky-filter bg-white ${CARD_TOP}`} style={{ top: stickyTop }}>
        <div className="flex items-center gap-2 pt-3.5 pb-2 flex-wrap">
          <SearchBox ref={searchRef} value={query} onChange={setQuery} placeholder="Search guest or voucher code" ariaLabel="Search vouchers to check" />
          {branches.length > 1 && <FilterChip label="Given at" value={at} options={branches} onChange={setAt} selectedLabel={branches.find((b) => b.id === at)?.label} />}
          <Button variant="secondary" size="sm" iconName="X" className="ml-auto" onClick={onDone} data-done-checking>Done checking</Button>
        </div>
      </div>

      <div className={CARD_BODY}>
      <BulkBar sel={sel} tableRef={tableRef} name="vouchers-to-check" />
      <Table ref={tableRef} {...sel.props} aria-label="Vouchers to check" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[720px]">
          <TableHeader>
            {selectColumn(th)}
            <TableColumn id="c1" isRowHeader className={`${th}`} style={thTop}>Voucher</TableColumn>
            {wMd && <TableColumn id="c2" className={`${th}`} style={thTop}>For</TableColumn>}
            <TableColumn id="c3" className={`${th}`} style={thTop}>Worth</TableColumn>
            {wMd && <TableColumn id="c4" className={`${th}`} style={thTop}>Given</TableColumn>}
            {wSm && <TableColumn id="c5" className={`${th}`} style={thTop}>Valid until</TableColumn>}
            <TableColumn id="c6" className={`${th} text-end `} style={thTop}>Was it used?</TableColumn>
            {actionColumn(th)}
          </TableHeader>
        <TableBody>
          {shown.map((v) => {
            const state = done.get(v.id);
            const coupon = isCoupon(v);
            const phone = forPhone(v);
            return (
              <TableRow key={v.id} id={v.id} data-review-id={v.id} data-review-state={state || 'open'} className="hover:bg-background-secondary-hover">
                {selectCell(v.voucherCode)}
                <TableCell>
                  <button type="button" onClick={() => onOpen(v.id)} className={`pl-2 min-w-0  w-full ${state ? 'opacity-[.55]' : ''}`}>
                    <div className=" text-text-primary flex items-center gap-1.5 min-w-0"><span className="truncate">{v.voucherTypeName}</span><KindTag kind={coupon ? 'coupon' : 'free'} /></div>
                    <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate"><span className="font-data">{v.voucherCode}</span>{!isMd && <> · {v.guestName}</>}</div>
                  </button>
                </TableCell>
                {isMd && (
                  <TableCell className={state ? 'opacity-[.55]' : ''}>
                    <div className=" text-text-primary truncate">{v.guestName}</div>
                    <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate tabular-nums">{phone ? (formatPhoneGrouped(phone) || phone) : (v.guestInfo || '—')}</div>
                  </TableCell>
                )}
                <TableCell className=" tabular-nums whitespace-nowrap">{coupon ? `${Number(v.percentOff)}% off` : npr(valueOf(v))}</TableCell>
                {isMd && (
                  <TableCell>
                    <div className=" text-text-primary">{shortDate(v.issuedDate, today)}</div>
                    <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">{[v.issuedByName && v.issuedByName !== '—' ? shortName(v.issuedByName) : null, v.branchName].filter(Boolean).join(' · ')}</div>
                  </TableCell>
                )}
                {wSm && <TableCell className=" tabular-nums whitespace-nowrap">{longDate(v.expiryDate)}</TableCell>}
                <TableCell>
                  <div className="flex justify-end items-center">
                    {state && (
                      <span className={`h-[22px] rounded-full pl-[7px] pr-2 text-caption-2-medium inline-flex items-center gap-1.5 whitespace-nowrap ${state === 'used' ? 'bg-[#F3F4F6] text-[#4B5563]' : 'bg-[#EEF3EC] text-primary'}`}>
                        <i className="w-1.5 h-1.5 rounded-full" style={{ background: state === 'used' ? '#9CA3AF' : '#3E7A35' }} />{state === 'used' ? 'Marked used' : 'Still valid'}
                      </span>
                    )}
                  </div>
                </TableCell>
                {actionCell(<RowMenu label={v.voucherCode} items={[
                  { label: 'Open', icon: 'ExternalLink', onClick: () => onOpen(v.id) },
                  { label: 'Already used', icon: 'Check', hidden: !!state, onClick: () => { if (busy !== v.id) mark(v, true); } },
                  { label: 'Still valid', icon: 'CheckCircle2', hidden: !!state, onClick: () => { if (busy !== v.id) mark(v, false); } },
                  { label: 'Undo', icon: 'Undo2', hidden: !state, onClick: () => { if (busy !== v.id) undo(v); } },
                ]} />)}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {rows.length === 0 && <EmptyBlock icon="CheckCircle2" title="Nothing left to check" hint="Every old free voucher has been checked." action={{ label: 'Back to vouchers', run: onDone }} />}
      {rows.length > 0 && shown.length === 0 && <EmptyBlock icon="Ticket" title="No vouchers match" hint="Try a different search." action={{ label: 'Clear', run: () => { setQuery(''); setAt(''); } }} />}
      </div>
      <CardBottom />
      <p className="text-caption-1-regular text-text-tertiary mt-4 leading-relaxed">
        &quot;Already used&quot; closes the voucher with a redemption for its full value, dated today and labelled &quot;used before the app tracked it&quot;.
        It doesn&apos;t touch cash or the daily closing. Both choices can be undone the same day and are saved in the voucher&apos;s history.
      </p>
    </div>
  );
};

export default VoucherReview;
