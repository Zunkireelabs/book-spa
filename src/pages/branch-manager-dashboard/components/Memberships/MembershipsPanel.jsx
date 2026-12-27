import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { useSearchParams } from 'react-router-dom';
import Icon from '../../../../components/AppIcon';
import Button from 'components/ui/Button';
import { FilterChip, ToggleChip } from '../../../../components/ui/ListToolbarKit';
import { useOrg } from '../../../../contexts/OrgContext';
import {
  SEGMENTS, SORTS, DISPLAY_STATUS, BIRTHDAY_FILTER, segmentById, displayStatus, stripStats, needsItems, sortMembers, matchesMemberSearch, reminderText,
  isBirthdaySoon, birthdayTag, toActivate, tierDeposit, headlineDiscount, goldTierId, daysUntil, ENDS_SOON_DAYS,
} from '../../../../services/membershipsView';
import { buildWhatsAppUrl } from '../../../../utils/checkoutReceipt';
import { formatPhoneGrouped } from '../../../../utils/phone';
import NeedsYouNow from '../Bookings/NeedsYouNow';
import {
  useMinWidth, useSlashFocus, isTyping, useStickyBlock, stickyThClass, StatusSelect, SearchBox, SortMenu, ClearableChip, Avatar, StatusPill,
  longDate, shortDate, relativeUntil, npr, csvDownload, EmptyBlock, ErrorBlock, CARD_TOP, CARD_BODY, CardBottom, ListTotal, usePaged, ListFooter,
} from '../Area/listKit';
import { TierPill } from './memberBits';
import { wordBranch } from '../../../../utils/industryTerms';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { Skeleton } from 'components/base/skeleton/skeleton';

const uniqueOptions = (list, idOf, labelOf) => {
  const seen = new Map();
  list.forEach((m) => { const id = idOf(m); if (id && !seen.has(id)) seen.set(id, labelOf(m)); });
  return [...seen].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
};

// Wallet meter: green; gold when low; striped blue (paid of deposit) while pending; empty when used up.
const WalletMeter = ({ m, status, width }) => {
  const dep = tierDeposit(m);
  const cycle = Math.max(Number(m.cycleDeposited) || 0, dep);
  if (status === 'pending') {
    const paid = Math.min(1, (Number(m.cycleDeposited) || 0) / (dep || 1));
    return (
      <div className="h-[5px] rounded-xs bg-[#E4E4E1] overflow-hidden" style={{ width }} aria-hidden="true">
        <div className="h-full rounded-xs" style={{ width: `${paid * 100}%`, backgroundImage: 'repeating-linear-gradient(135deg,#60A5FA 0 5px,#BFDBFE 5px 9px)' }} />
      </div>
    );
  }
  const share = cycle > 0 ? Math.min(1, (Number(m.balance) || 0) / cycle) : 0;
  const color = status === 'lowBalance' ? '#E7B93E' : status === 'lapsed' ? '#9DBF96' : '#6E9A66';
  return (
    <div className="h-[5px] rounded-xs bg-[#E4E4E1] overflow-hidden" style={{ width }} aria-hidden="true">
      {share > 0 && <div className="h-full rounded-xs" style={{ width: `${Math.max(share * 100, 3)}%`, background: color }} />}
    </div>
  );
};

// Members (V21): lifecycle strip → Needs you now → sticky toolbar + column headings → one row per membership. Row click opens the
// member in the right-hand panel (page-level, `?open=`). All list state lives in the URL.
const MembershipsPanel = ({ members, tiers, today, error, onRetry, readOnly, isOverall, stickyTop, registerExport, onOpen, openId }) => {
  const { orgName } = useOrg();
  const [sp, setSp] = useSearchParams();
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  const isLg = useMinWidth(1024);
  // Phone: every column shows (same as desktop) and the table scrolls sideways (BoardUI).
  const wSm = true;
  const wMd = isMd || !isSm;
  const wLg = isLg || !isSm;

  // ── URL state ────────────────────────────────────────────────────────────────────────────────────
  const segParam = sp.get('seg');
  const seg = segParam === 'all' ? null : (segmentById(segParam) ? segParam : 'active');
  const query = sp.get('q') || '';
  const sort = SORTS[sp.get('sort')] ? sp.get('sort') : 'attention';
  const filters = { tier: sp.get('tier') || '', home: sp.get('hb') || '' };
  const bday = sp.get('bday') === '1';
  const spRef = useRef(sp);
  spRef.current = sp;
  const patch = useCallback((obj, { push = false } = {}) => {
    const next = new URLSearchParams(spRef.current);
    Object.entries(obj).forEach(([k, v]) => { if (v == null || v === '') next.delete(k); else next.set(k, String(v)); });
    spRef.current = next;
    setSp(next, { replace: !push });
  }, [setSp]);

  const [searchText, setSearchText] = useState(query);
  const searchRef = useRef(null);
  useEffect(() => {
    const t = setTimeout(() => { if (searchText !== query) patch({ q: searchText }); }, 200);
    return () => clearTimeout(t);
  }, [searchText]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSearchText(query); }, [query]);
  useSlashFocus(searchRef);

  // ── Derived ──────────────────────────────────────────────────────────────────────────────────────
  const all = useMemo(() => members || [], [members]);
  const gold = useMemo(() => goldTierId(tiers), [tiers]);
  const stats = useMemo(() => stripStats(all, today), [all, today]);
  const options = useMemo(() => ({
    tier: uniqueOptions(all, (m) => m.tierId, (m) => m.tierName || '—'),
    home: uniqueOptions(all, (m) => m.customerBranchId, (m) => m.customerBranchName || '—'),
  }), [all]);
  const filtered = useMemo(() => {
    const segment = seg ? segmentById(seg) : null;
    const list = all.filter((m) => {
      if (segment && !segment.test(m, today)) return false;
      if (bday && !BIRTHDAY_FILTER.test(m, today)) return false;
      if (filters.tier && m.tierId !== filters.tier) return false;
      if (filters.home && m.customerBranchId !== filters.home) return false;
      return matchesMemberSearch(m, query);
    });
    return sortMembers(list, sort, today);
  }, [all, seg, bday, filters.tier, filters.home, query, sort, today]);

  const { page, setPage, pageCount, pageRows } = usePaged(filtered, `${seg}|${bday}|${query}|${sort}|${filters.tier}|${filters.home}`);

  // ── Actions ──────────────────────────────────────────────────────────────────────────────────────
  const remindUrl = (m) => (readOnly ? null : buildWhatsAppUrl(m.customerPhone, reminderText(m, today, orgName)));
  const rowAction = (m, status) => {
    if (readOnly) return null;
    if (status === 'pending') return { label: 'Collect', primary: true, run: () => onOpen(m.id, 'topup') };
    if (status === 'endsSoon') { const url = remindUrl(m); return url ? { label: 'Remind', icon: 'MessageSquare', href: url } : null; }
    if (status === 'lowBalance' || status === 'usedUp') return { label: 'Top up', primary: true, run: () => onOpen(m.id, 'topup') };
    if (status === 'lapsed') return Number(m.balance) > 0 ? { label: 'Extend', primary: true, run: () => onOpen(m.id, 'extend') } : { label: 'Renew', primary: true, run: () => onOpen(m.id, 'renew') };
    return null;
  };

  // Read-only viewers can't collect or message, so those items just narrow the list ("View").
  const needs = useMemo(() => needsItems(all, today).map((it) => {
    if (readOnly) return { ...it, action: 'View' };
    if (it.id === 'ending' && it.member) { const href = remindUrl(it.member); return href ? { ...it, href } : it; }
    return it;
  }), [all, today, readOnly, orgName]); // eslint-disable-line react-hooks/exhaustive-deps
  const needActive = bday ? 'birthday' : seg === 'pending' ? 'pending' : seg === 'ending' ? 'ending' : '';
  const onNeed = (id) => {
    if (!id) { patch({ seg: '', bday: '' }, { push: true }); return; }
    const it = needs.find((n) => n.id === id);
    if (id === 'pending' && it?.member && !readOnly) { onOpen(it.member.id, 'topup'); return; }
    if (id === 'birthday' && it?.member) { onOpen(it.member.id); return; }
    if (id === 'birthday') patch({ bday: '1', seg: 'all' }, { push: true });
    else patch({ seg: id, bday: '' }, { push: true });
  };

  const exportCsv = useCallback(() => {
    csvDownload(`members-${seg || 'all'}-${today}.csv`,
      ['Member', 'Phone', 'Card', 'Tier', 'Status', 'Balance', 'Deposited this cycle', 'Tier deposit', 'Valid until', 'Joined', `Home ${wordBranch()}`],
      filtered.map((m) => [m.customerName, m.customerPhone, m.membershipNumber, m.tierName, DISPLAY_STATUS[displayStatus(m, today)].label, m.balance,
        m.cycleDeposited, tierDeposit(m), m.expiryDate || '', m.activationDate || '', m.customerBranchName || '']));
  }, [filtered, seg, today]);
  useEffect(() => { registerExport({ run: exportCsv, disabled: !members || filtered.length === 0 }); }, [exportCsv, members, filtered.length, registerExport]);
  useEffect(() => () => registerExport(null), [registerExport]);

  // ── Sticky + keyboard ────────────────────────────────────────────────────────────────────────────
  const { blockRef, sentinelRef, blockH, stuck, scrollToListTop } = useStickyBlock(stickyTop);
  const listKey = `${seg}|${bday}|${query}|${sort}|${filters.tier}|${filters.home}`;
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) { firstKey.current = false; return; }
    if (stuck) scrollToListTop();
  }, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!openId) return undefined;
    const onKey = (e) => {
      if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || isTyping(e.target)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], .z-modal-overlay')) return;
      const i = pageRows.findIndex((m) => m.id === openId);
      const nxt = i < 0 ? null : pageRows[i + (e.key === 'ArrowDown' ? 1 : -1)];
      if (!nxt) return;
      e.preventDefault();
      onOpen(nxt.id);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openId, pageRows, onOpen]);
  useEffect(() => {
    if (openId) document.querySelector(`tr[data-member-id="${openId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [openId]);

  // ── Render ───────────────────────────────────────────────────────────────────────────────────────
  const sel = useRowSelection(useMemo(() => pageRows.map((m) => String(m.id)), [pageRows]));
  const tableRef = useRef(null);
  const loading = !members && !error;
  const chipValue = (k) => options[k].find((o) => o.id === filters[k])?.label;
  const statusSelect = <StatusSelect segments={SEGMENTS} stats={stats} selected={seg} loading={loading} label="Membership status" onPick={(id, on) => patch({ seg: on ? 'all' : (id === 'active' ? '' : id), bday: '' }, { push: true })} />;
  const chips = (
    <>
      {statusSelect}
      <FilterChip label="Tier" value={filters.tier} options={options.tier} onChange={(v) => patch({ tier: v })} selectedLabel={chipValue('tier')} />
      <FilterChip label={`Home ${wordBranch()}`} value={filters.home} options={options.home} onChange={(v) => patch({ hb: v })} selectedLabel={chipValue('home')} />
      {bday
        ? <ClearableChip label={BIRTHDAY_FILTER.label} onClear={() => patch({ bday: '' })} />
        : (
          <ToggleChip label={BIRTHDAY_FILTER.label} onClick={() => patch({ bday: '1', seg: 'all' }, { push: true })} />
        )}
    </>
  );
  const sortMenu = <SortMenu sorts={SORTS} value={sort} onChange={(id) => patch({ sort: id === 'attention' ? '' : id })} />;
  const searchBox = <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Search name, phone or card no." ariaLabel="Search members" className="w-full sm:min-w-[200px] sm:max-w-[300px] sm:flex-1" />;
  const toolbar = isSm
    ? <div className="flex items-center gap-2 pt-3.5 pb-2 flex-wrap"><ListTotal count={loading ? null : filtered.length} noun={filtered.length === 1 ? 'member' : 'members'} /><div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end">{chips}{sortMenu}{searchBox}</div></div>
    : <div className="pt-3 pb-1"><ListTotal count={loading ? null : filtered.length} noun={filtered.length === 1 ? 'member' : 'members'} /></div>;

  const showTier = wLg;
  const showValid = wMd;
  const showHome = wLg && isOverall;
  const colCount = 3 + (showTier ? 1 : 0) + (showValid ? 1 : 0) + (showHome ? 1 : 0) + (wSm ? 1 : 0) + 1;
  const th = stickyThClass(stuck);
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling
  const anyFilter = !!(query || filters.tier || filters.home || bday);
  const clearAll = () => { setSearchText(''); patch({ q: '', tier: '', hb: '', bday: '', seg: 'all' }, { push: true }); };

  let body = null;
  if (loading) {
    body = Array.from({ length: 7 }).map((_, i) => (
      <TableRow key={i} id={`sk${i}`} isDisabled><TableCell /><TableCell colSpan={colCount - 2}><Skeleton className="h-8 w-full" /></TableCell><TableCell /></TableRow>
    ));
  } else if (!error) {
    body = pageRows.map((m) => {
      const status = displayStatus(m, today);
      const dim = status === 'usedUp' || status === 'lapsed';
      const fade = dim ? 'opacity-[.55]' : '';
      const selected = m.id === openId;
      const action = rowAction(m, status);
      const d = m.expiryDate ? daysUntil(m.expiryDate, today) : null;
      const warn = status === 'endsSoon' || (m.status === 'active' && d != null && d >= 0 && d <= ENDS_SOON_DAYS);
      const bdayTag = isBirthdaySoon(m, today) ? birthdayTag(m, today) : '';
      const dep = tierDeposit(m);
      const cycle = Math.max(Number(m.cycleDeposited) || 0, dep);
      const wallet = status === 'pending'
        ? <>{npr(m.cycleDeposited)} <span className="text-text-tertiary font-normal">paid of {npr(dep).replace('NPR ', '')}</span></>
        : status === 'lapsed' ? <>{npr(m.balance)} <span className="text-text-tertiary font-normal">unused</span></>
          : <>{npr(m.balance)} <span className="text-text-tertiary font-normal">of {npr(cycle).replace('NPR ', '')}</span></>;
      const validMain = status === 'pending' ? 'Starts when paid' : status === 'lapsed' ? `Ended ${shortDate(m.expiryDate, today)}` : longDate(m.expiryDate);
      const validSub = status === 'pending' ? `${npr(toActivate(m))} to activate`
        : status === 'lapsed' ? (Number(m.balance) > 0 ? 'extend to use it' : null)
          : status === 'usedUp' ? null : relativeUntil(m.expiryDate, today);
      const phone = m.customerPhone ? (formatPhoneGrouped(m.customerPhone) || m.customerPhone) : '';
      return (
        <TableRow key={m.id} id={m.id} data-member-id={m.id} data-status={status}
          onAction={() => onOpen(m.id)}
          style={{ scrollMarginTop: stickyTop + blockH + 40 }}
          className={`group cursor-pointer ${selected ? 'bg-primary/10' : 'hover:bg-background-secondary-hover'}`}>
          {selectCell(m.customerName || 'member')}
          <TableCell className={selected ? 'shadow-[inset_3px_0_0_0_var(--color-primary)]' : ''}>
            <div className={`flex items-center gap-3 pl-2 ${fade}`}>
              <Avatar name={m.customerName} />
              <div className="min-w-0">
                <div className=" tracking-[-0.1px] text-text-primary flex items-center gap-1.5 min-w-0">
                  <span className="truncate">{m.customerName || '—'}</span>
                  {bdayTag && <span className="h-5 rounded-full px-1.5 text-caption-2-medium inline-flex items-center gap-1 bg-[#FDF2F8] text-[#BE185D] shrink-0" data-bday>{<Icon name="Cake" size={11} />}{bdayTag}</span>}
                </div>
                <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate tabular-nums">
                  {showTier ? <><span className="font-data">{m.membershipNumber || '—'}</span>{phone ? ` · ${phone}` : ''}</> : <><span className="font-data">{m.membershipNumber || '—'}</span> · {m.tierName}</>}
                </div>
              </div>
            </div>
          </TableCell>
          {showTier && (
            <TableCell>
              <div className={fade}>
                <TierPill name={m.tierName} gold={m.tierId === gold} />
                {headlineDiscount(m.tierDiscountRules) && <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">{headlineDiscount(m.tierDiscountRules)}</div>}
              </div>
            </TableCell>
          )}
          <TableCell>
            <div className={`flex flex-col gap-1.5 ${fade}`}>
              <div className=" text-text-primary tabular-nums whitespace-nowrap truncate" data-wallet>{wallet}</div>
              <WalletMeter m={m} status={status} width={isSm ? 200 : 110} />
            </div>
          </TableCell>
          {showValid && (
            <TableCell>
              <div className={fade}>
                <div className=" text-text-primary tabular-nums whitespace-nowrap">{validMain}</div>
                {validSub && <div className={`text-caption-1-regular mt-0.5 whitespace-nowrap ${warn ? 'text-[#B45309] font-medium' : 'text-text-tertiary'}`} data-valid-hint>{validSub}</div>}
              </div>
            </TableCell>
          )}
          {showHome && <TableCell className="text-text-secondary  truncate"><span className={fade}>{m.customerBranchName || '—'}</span></TableCell>}
          {wSm && <TableCell><span className={fade}><StatusPill status={status} config={DISPLAY_STATUS} /></span></TableCell>}
          {actionCell(<RowMenu label={m.customerName || 'member'} items={[
            { label: 'Open', icon: 'ExternalLink', onClick: () => onOpen(m.id) },
            action && { label: action.label, icon: action.icon || 'Wallet',
              onClick: action.href ? () => window.open(action.href, '_blank', 'noopener,noreferrer') : action.run },
          ]} />)}
        </TableRow>
      );
    });
  }

  return (
    <div>
      
      {!loading && !error && needs.length > 0 && (
        <div className="mt-3"><NeedsYouNow items={needs} active={needActive} onPick={onNeed} quietTail /></div>
      )}
      <div ref={sentinelRef} aria-hidden="true" className="h-px mt-0.5" />
      <div ref={blockRef} className={`sticky z-sticky-filter bg-white ${CARD_TOP}`} style={{ top: stickyTop }}>{toolbar}</div>
      {!isSm && <ScrollRow className="pb-2 px-3" wrapperClassName="py-0 border-x border-border" search={searchBox}>{chips}{sortMenu}</ScrollRow>}

      <div className={CARD_BODY}>
      {error ? <ErrorBlock error={error} onRetry={onRetry} /> : (
        <><BulkBar sel={sel} tableRef={tableRef} name="memberships" />
        <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Memberships" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[720px]">
          <TableHeader>
              {selectColumn(th)}
              <TableColumn id="c1" isRowHeader className={`${th}`} style={thTop}>Member</TableColumn>
              {showTier && <TableColumn id="c2" className={`${th}`} style={thTop}>Tier</TableColumn>}
              <TableColumn id="c3" className={`${th} `} style={thTop}>Wallet</TableColumn>
              {showValid && <TableColumn id="c4" className={`${th}`} style={thTop}>Valid until</TableColumn>}
              {showHome && <TableColumn id="c5" className={`${th}`} style={thTop}>Home {wordBranch()}</TableColumn>}
              {wSm && <TableColumn id="c6" className={`${th}`} style={thTop}>Status</TableColumn>}
              {actionColumn(th)}
            </TableHeader>
          <TableBody>{body}</TableBody>
        </Table></>
      )}

      {!loading && !error && filtered.length === 0 && (all.length === 0
        ? <EmptyBlock icon="CreditCard" title="No members yet" hint="Members you enroll appear here." />
        : <EmptyBlock icon="CreditCard" title="No members match" hint={anyFilter ? 'Try a different search or clear a filter.' : `Nobody is in “${segmentById(seg)?.label}” right now.`} action={{ label: 'Clear filters', run: clearAll }} />)}
      </div>
      {!loading && !error && filtered.length > 0 ? (
        <ListFooter page={page} pageCount={pageCount} onPage={setPage}>{filtered.length} member{filtered.length === 1 ? '' : 's'}</ListFooter>
      ) : <CardBottom />}
    </div>
  );
};

export default MembershipsPanel;
