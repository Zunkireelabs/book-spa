import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { updateMembershipTier } from '../../../../services/api';
import { tierStats, goldTierId, discountChips } from '../../../../services/membershipsView';
import { validityLabel } from '../../../../services/packagesView';
import { friendlyError } from '../../../../utils/friendlyError';
import { useMinWidth, useSlashFocus, useStickyBlock, stickyThClass, SearchBox, RowSwitch, npr, csvDownload, EmptyBlock, ErrorBlock, rowStop, CARD_TOP, CARD_BODY, CardBottom, ListTotal } from '../Area/listKit';
import { TierPill, DiscountChips } from './memberBits';
import MembershipTierPanel from './MembershipTierPanel';
import Button from 'components/ui/Button';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { Skeleton } from 'components/base/skeleton/skeleton';

// Tiers (V21): what members pay up front, the discounts they get, how many hold each tier and what is still in their wallets
// (this absorbs the old Collection tab's per-tier numbers), plus an admin On sale switch. Turning a tier off only stops new
// enrolments; current members keep their wallet and discounts.
const MembershipCollectionPanel = ({ members, tiers, error, onRetry, onChanged, readOnly, role, stickyTop, notify, registerExport, onEnroll, today }) => {
  const isAdmin = role === 'admin' && !readOnly;
  const [sp, setSp] = useSearchParams();
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  const isLg = useMinWidth(1024);
  // Phone: every column shows (same as desktop) and the table scrolls sideways (BoardUI).
  const wSm = true;
  const wMd = isMd || !isSm;
  const wLg = isLg || !isSm;

  const query = sp.get('q') || '';
  const [searchText, setSearchText] = useState(query);
  const searchRef = useRef(null);
  useEffect(() => {
    const t = setTimeout(() => {
      if (searchText === query) return;
      const next = new URLSearchParams(sp);
      if (searchText) next.set('q', searchText); else next.delete('q');
      setSp(next, { replace: true });
    }, 200);
    return () => clearTimeout(t);
  }, [searchText]); // eslint-disable-line react-hooks/exhaustive-deps
  useSlashFocus(searchRef);

  // Optimistic On sale: the switch flips at once and reverts (with a toast) if the save fails.
  const [overrides, setOverrides] = useState({});
  const [busyId, setBusyId] = useState(null);
  const activeOf = (t) => (overrides[t.id] !== undefined ? overrides[t.id] : !!t.is_active);
  const toggle = async (t, next) => {
    setOverrides((o) => ({ ...o, [t.id]: next }));
    setBusyId(t.id);
    const { error: err } = await updateMembershipTier({ id: t.id, isActive: next });
    setBusyId(null);
    if (err) {
      setOverrides((o) => ({ ...o, [t.id]: !next }));
      notify(friendlyError(err, 'Could not change the tier.'), 'error');
      return;
    }
    notify(next ? `${t.name} is open for enrolment` : `${t.name} is closed to new members`);
    await onChanged();
    setOverrides((o) => { const { [t.id]: _drop, ...rest } = o; return rest; });
  };

  const [editing, setEditing] = useState(null); // null | 'new' | tier
  const stats = useMemo(() => tierStats(members || []), [members]);
  const gold = useMemo(() => goldTierId(tiers), [tiers]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (tiers || []).filter((t) => !q || `${t.name} ${t.code_prefix || ''}`.toLowerCase().includes(q));
  }, [tiers, query]);

  const exportCsv = useCallback(() => {
    csvDownload(`membership-tiers-${today}.csv`,
      ['Tier', 'Card prefix', 'Pays up front', 'Discounts', 'Valid for (days)', 'Active members', 'Members', 'Held in wallets', 'Collected', 'On sale'],
      visible.map((t) => {
        const s = stats[t.id] || { active: 0, total: 0, held: 0, collected: 0 };
        return [t.name, t.code_prefix, t.advance_amount, discountChips(t.discount_rules).map((c) => `${c.label} ${c.pct}%`).join('; '), t.validity_days, s.active, s.total, s.held, s.collected, t.is_active ? 'Yes' : 'No'];
      }));
  }, [visible, stats, today]);
  useEffect(() => { registerExport({ run: exportCsv, disabled: !tiers || visible.length === 0 }); }, [exportCsv, tiers, visible.length, registerExport]);
  useEffect(() => () => registerExport(null), [registerExport]);

  const { blockRef, blockH } = useStickyBlock(stickyTop);
  const sel = useRowSelection(useMemo(() => visible.map((t) => String(t.id)), [visible]));
  const tableRef = useRef(null);
  const loading = !tiers && !error;
  const showDiscounts = wLg;
  const showValid = wLg;
  const showMembers = wMd;
  const showHeld = wLg;
  const showPays = wSm;
  const colCount = 3 + (showPays ? 1 : 0) + (showDiscounts ? 1 : 0) + (showValid ? 1 : 0) + (showMembers ? 1 : 0) + (showHeld ? 1 : 0) + 1;
  const th = stickyThClass(false);
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling

  let body = null;
  if (loading) {
    body = Array.from({ length: 3 }).map((_, i) => (
      <TableRow key={i} id={`sk${i}`} isDisabled><TableCell /><TableCell colSpan={colCount - 2}><Skeleton className="h-8 w-full" /></TableCell><TableCell /></TableRow>
    ));
  } else if (!error) {
    body = visible.map((t) => {
      const on = activeOf(t);
      const s = stats[t.id] || { active: 0, total: 0, held: 0, collected: 0 };
      const fade = on ? '' : 'opacity-[.55]';
      return (
        <TableRow key={t.id} id={t.id} data-tier-id={t.id} data-on-sale={on ? '1' : '0'}
          onAction={isAdmin ? () => setEditing(t) : undefined}
          className={`group ${isAdmin ? 'cursor-pointer hover:bg-background-secondary-hover' : ''}`}>
          {selectCell(t.name)}
          <TableCell>
            <div className={`pl-2 min-w-0 ${fade}`}>
              <TierPill name={t.name} gold={t.id === gold} />
              <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">{isSm ? `Card numbers ${t.code_prefix || '—'}-0001…` : `${npr(t.advance_amount)} · ${validityLabel(t.validity_days)}`}</div>
            </div>
          </TableCell>
          {showPays && <TableCell className="text-end tabular-nums whitespace-nowrap"><span className={fade}>{npr(t.advance_amount)}</span></TableCell>}
          {showDiscounts && (
            <TableCell>
              <div className={fade}>
                {discountChips(t.discount_rules).length ? <DiscountChips rules={t.discount_rules} size="sm" /> : <span className="text-caption-1-regular text-text-tertiary">No discounts</span>}
                <div className="text-caption-1-regular text-text-tertiary mt-1">+ a birthday gift each year</div>
              </div>
            </TableCell>
          )}
          {showValid && <TableCell className=" whitespace-nowrap"><span className={fade}>{validityLabel(t.validity_days)}</span></TableCell>}
          {showMembers && (
            <TableCell>
              <div className={fade} data-members>
                <div className=" tabular-nums">{s.active} active</div>
                <div className="text-caption-1-regular text-text-tertiary mt-0.5 tabular-nums">{s.total} in total</div>
              </div>
            </TableCell>
          )}
          {showHeld && (
            <TableCell className="text-end">
              <div className={fade} data-held>
                <div className=" tabular-nums whitespace-nowrap">{npr(s.held)}</div>
                <div className="text-caption-1-regular text-text-tertiary mt-0.5 tabular-nums whitespace-nowrap">of {npr(s.collected)} collected</div>
              </div>
            </TableCell>
          )}
          <TableCell>
            <div {...rowStop}>{isAdmin
              ? <RowSwitch checked={on} busy={busyId === t.id} label={`${t.name} on sale`} onChange={(next) => toggle(t, next)} />
              : <span className={`text-caption-1-regular ${on ? 'text-text-primary' : 'text-text-tertiary'}`}>{on ? 'On sale' : 'Hidden'}</span>}</div>
          </TableCell>
          {actionCell(<RowMenu label={t.name} items={[
            { label: 'Enroll', icon: 'UserPlus', hidden: !on || readOnly, onClick: () => onEnroll(t.id) },
            { label: 'Edit', icon: 'Pencil', hidden: !isAdmin, onClick: () => setEditing(t) },
          ]} />)}
        </TableRow>
      );
    });
  }

  return (
    <div>
      <div ref={blockRef} className={`sticky z-sticky-filter bg-white ${CARD_TOP}`} style={{ top: stickyTop }}>
        <div className="flex items-center gap-2 pt-3 pb-2 flex-wrap">
          <ListTotal count={loading ? null : visible.length} noun={visible.length === 1 ? 'tier' : 'tiers'} />
          <div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end">
            <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Search tiers" ariaLabel="Search tiers" />
            {isAdmin && (
              <Button variant="secondary" iconName="Plus" onClick={() => setEditing('new')}>New tier</Button>
            )}
          </div>
        </div>
      </div>

      <div className={CARD_BODY}>
      {error ? <ErrorBlock error={error} onRetry={onRetry} /> : (
        <><BulkBar sel={sel} tableRef={tableRef} name="membership-tiers" />
        <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Membership tiers" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[720px]">
          <TableHeader>
              {selectColumn(th)}
              <TableColumn id="c1" isRowHeader className={`${th} `} style={thTop}>Tier</TableColumn>
              {showPays && <TableColumn id="c2" className={`${th} text-end `} style={thTop}>Pays up front</TableColumn>}
              {showDiscounts && <TableColumn id="c3" className={`${th}`} style={thTop}>Member discounts</TableColumn>}
              {showValid && <TableColumn id="c4" className={`${th}`} style={thTop}>Valid for</TableColumn>}
              {showMembers && <TableColumn id="c5" className={`${th}`} style={thTop}>Members</TableColumn>}
              {showHeld && <TableColumn id="c6" className={`${th} text-end `} style={thTop}>Held in wallets</TableColumn>}
              <TableColumn id="c7" className={`${th} `} style={thTop}>On sale</TableColumn>
              {actionColumn(th)}
            </TableHeader>
          <TableBody>{body}</TableBody>
        </Table></>
      )}

      {!loading && !error && visible.length === 0 && ((tiers || []).length === 0
        ? <EmptyBlock icon="CreditCard" title="No tiers yet" hint={isAdmin ? 'Create a tier, then enroll members on it.' : 'An admin can add membership tiers.'} action={isAdmin ? { label: 'New tier', run: () => setEditing('new') } : null} />
        : <EmptyBlock icon="CreditCard" title="No tiers match" hint="Try a different search." action={{ label: 'Clear search', run: () => setSearchText('') }} />)}
      </div>
      <CardBottom />
      {!loading && !error && visible.length > 0 && (
        <p className="text-caption-1-regular text-text-tertiary mt-3.5" data-footnote>
          Member discounts are applied automatically at checkout, and filled in when you sell a voucher. A change counts from the next checkout. Turning a tier off stops new enrolments; current members keep their wallet and discounts.
        </p>
      )}

      {isAdmin && editing && (
        <MembershipTierPanel
          tier={editing === 'new' ? null : editing}
          tiers={tiers || []}
          onClose={() => setEditing(null)}
          onSaved={async (saved, created) => { setEditing(null); notify(created ? `${saved.name} added` : `${saved.name} saved`); await onChanged(); }}
        />
      )}
    </div>
  );
};

export default MembershipCollectionPanel;
