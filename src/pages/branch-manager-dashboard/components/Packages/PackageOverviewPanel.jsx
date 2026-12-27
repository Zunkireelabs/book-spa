import { LinkButton } from 'components/base/buttons/link-button';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Icon from '../../../../components/AppIcon';
import { FilterChip, Menu } from '../../../../components/ui/ListToolbarKit';
import ScrollRow from '../../../../components/ui/ScrollRow';
import { useMinWidth, useSlashFocus, SearchBox, ListTotal, RowSwitch, npr, csvDownload, ErrorBlock, rowStop, CARD_TOP, CARD_BODY, CardBottom } from '../Area/listKit';
import { updatePackageType } from '../../../../services/api';
import { perSession, typeUsage, validityLabel } from '../../../../services/packagesView';
import { friendlyError } from '../../../../utils/friendlyError';
import PackageTypePanel from './PackageTypePanel';
import Button from 'components/ui/Button';
import { useRowSelection, selectColumn, selectCell, actionColumn, actionCell, RowMenu, BulkBar } from 'components/ui/TableKit';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';
import { Skeleton } from 'components/base/skeleton/skeleton';

const SHOW = { all: 'All', on: 'On sale', hidden: 'Hidden' };
const typeTitle = (t) => t.name;
const serviceLine = (t) => [t.service?.name, t.service?.duration_minutes ? `${t.service.duration_minutes} min` : null].filter(Boolean).join(' · ');

// Package types (V20): the packages on offer, what one session costs against a single visit, how many guests hold each, and an
// admin On sale switch. Turning a type off only hides it from Sell package; packages already sold are untouched.
const PackageOverviewPanel = ({ packages, types, today, error, onRetry, onChanged, readOnly, role, stickyTop, onSell, notify, registerExport }) => {
  const isAdmin = role === 'admin' && !readOnly;
  const [sp, setSp] = useSearchParams();
  const isSm = useMinWidth(640);
  const isMd = useMinWidth(768);
  const isLg = useMinWidth(1024);

  const query = sp.get('q') || '';
  const service = sp.get('sv') || '';
  const show = SHOW[sp.get('show')] ? sp.get('show') : 'all';
  const spRef = useRef(sp);
  spRef.current = sp;
  const patch = useCallback((obj) => {
    const next = new URLSearchParams(spRef.current);
    Object.entries(obj).forEach(([k, v]) => { if (v == null || v === '') next.delete(k); else next.set(k, String(v)); });
    spRef.current = next;
    setSp(next, { replace: true });
  }, [setSp]);
  const [searchText, setSearchText] = useState(query);
  const searchRef = useRef(null);
  useEffect(() => {
    const t = setTimeout(() => { if (searchText !== query) patch({ q: searchText }); }, 200);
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
    const { error: err } = await updatePackageType({ id: t.id, isActive: next });
    setBusyId(null);
    if (err) {
      setOverrides((o) => ({ ...o, [t.id]: !next }));
      notify(friendlyError(err, 'Could not change the package type.'), 'error');
      return;
    }
    notify(next ? `${t.name} is on sale` : `${t.name} is hidden from Sell package`);
    await onChanged();
    setOverrides((o) => { const { [t.id]: _drop, ...rest } = o; return rest; });
  };

  const [editing, setEditing] = useState(null); // null | 'new' | type
  const usage = useMemo(() => typeUsage(packages || [], today), [packages, today]);
  const serviceOptions = useMemo(() => {
    const seen = new Map();
    (types || []).forEach((t) => { if (t.service?.id && !seen.has(t.service.id)) seen.set(t.service.id, t.service.name); });
    return [...seen].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [types]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (types || []).filter((t) => {
      if (service && t.service?.id !== service) return false;
      const on = overrides[t.id] !== undefined ? overrides[t.id] : !!t.is_active;
      if (show === 'on' && !on) return false;
      if (show === 'hidden' && on) return false;
      return !q || `${t.name} ${t.service?.name || ''}`.toLowerCase().includes(q);
    });
  }, [types, query, service, show, overrides]);

  const exportCsv = useCallback(() => {
    csvDownload(`package-types-${today}.csv`,
      ['Package', 'Service', 'Minutes', 'Sessions', 'Price', 'Per session', 'Single visit', 'Valid for (days)', 'Active guests', 'Sold', 'On sale'],
      visible.map((t) => {
        const ps = perSession(t);
        return [t.name, t.service?.name || '', t.service?.duration_minutes || '', t.default_sessions ?? 'Open', t.standard_price ?? 'Set at sale',
          ps.per != null ? Math.round(ps.per) : '', ps.single ?? '', t.validity_days, usage[t.id]?.active || 0, usage[t.id]?.sold || 0, t.is_active ? 'Yes' : 'No'];
      }));
  }, [visible, usage, today]);
  useEffect(() => { registerExport({ run: exportCsv, disabled: !types || visible.length === 0 }); }, [exportCsv, types, visible.length, registerExport]);
  useEffect(() => () => registerExport(null), [registerExport]);

  // Sticky toolbar; the column headings stick under it.
  const blockRef = useRef(null);
  const [blockH, setBlockH] = useState(60);
  useEffect(() => {
    const el = blockRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setBlockH(Math.ceil(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const sel = useRowSelection(useMemo(() => visible.map((t) => String(t.id)), [visible]));
  const tableRef = useRef(null);
  const loading = !types && !error;
  const scrollCols = !isSm; // phone: the same columns as desktop, the table scrolls sideways (BoardUI)
  const showSessions = isMd || scrollCols;
  const showPer = isLg || scrollCols;
  const showValid = isMd || scrollCols;
  const showGuests = isLg || scrollCols;
  const showPrice = isSm || scrollCols;
  const searchBox = <SearchBox ref={searchRef} value={searchText} onChange={setSearchText} placeholder="Search package or service" ariaLabel="Search package types" className="w-full sm:min-w-[200px] sm:max-w-[300px] sm:flex-1" />;
  const colCount = 3 + (showSessions ? 1 : 0) + (showPrice ? 1 : 0) + (showPer ? 1 : 0) + (showValid ? 1 : 0) + (showGuests ? 1 : 0) + 1;
  const th = 'sticky z-5';
  const thTop = { top: stickyTop + blockH - 6 }; // 6px under the sticky block: no see-through seam while scrolling
  const anyFilter = !!(query || service || show !== 'all');

  const serviceChip = <FilterChip label="Service" value={service} options={serviceOptions} onChange={(v) => patch({ sv: v })} selectedLabel={serviceOptions.find((o) => o.id === service)?.label} />;
  const showMenu = (
    <Menu title="Show" trigger={(open, toggleMenu) => (
      <Button variant="ghost" size="sm" onClick={toggleMenu} aria-haspopup="menu" aria-expanded={open} iconName="ChevronDown" iconPosition="right" className="whitespace-nowrap">Show {SHOW[show]}</Button>)}>
      {(close) => Object.entries(SHOW).map(([id, label]) => (
        <Button key={id} variant="ghost" size="sm" onClick={() => { patch({ show: id === 'all' ? '' : id }); close(); }} className="w-full justify-start" {...(show === id ? { iconName: 'Check', iconPosition: 'right' } : {})}>{label}</Button>))}
    </Menu>
  );

  let body = null;
  if (loading) {
    body = Array.from({ length: 5 }).map((_, i) => (
      <TableRow key={i} id={`sk${i}`} isDisabled><TableCell /><TableCell colSpan={colCount - 2}><Skeleton className="h-8 w-full" /></TableCell><TableCell /></TableRow>
    ));
  } else if (!error) {
    body = visible.map((t) => {
      const on = activeOf(t);
      const ps = perSession(t);
      const u = usage[t.id] || { active: 0, sold: 0 };
      const fade = on ? '' : 'opacity-[.55]';
      return (
        <TableRow key={t.id} id={t.id} data-type-id={t.id} data-on-sale={on ? '1' : '0'}
          onAction={isAdmin ? () => setEditing(t) : undefined}
          className={`group ${isAdmin ? 'cursor-pointer hover:bg-background-secondary-hover' : ''}`}>
          {selectCell(t.name)}
          <TableCell>
            <div className={`pl-2 min-w-0 ${fade}`}>
              <div className=" text-text-primary truncate">{typeTitle(t)}</div>
              <div className="text-caption-1-regular text-text-tertiary mt-0.5 truncate">
                {isSm ? serviceLine(t) || '—' : [t.default_sessions != null ? `${t.default_sessions} sessions` : 'Open sessions', t.standard_price != null ? npr(t.standard_price) : 'Price set at sale'].join(' · ')}
              </div>
            </div>
          </TableCell>
          {showSessions && <TableCell className="text-end tabular-nums"><span className={fade}>{t.default_sessions ?? <span className="text-text-tertiary font-normal">Open</span>}</span></TableCell>}
          {showPrice && <TableCell className="text-end tabular-nums whitespace-nowrap"><span className={fade}>{t.standard_price != null ? npr(t.standard_price) : <span className="text-text-tertiary font-normal">Set at sale</span>}</span></TableCell>}
          {showPer && (
            <TableCell className="text-end">
              <div className={fade}>
                <div className=" tabular-nums whitespace-nowrap inline-flex items-center justify-end gap-2">
                  {ps.per != null ? npr(ps.per) : <span className="text-text-tertiary font-normal">—</span>}
                  {ps.saves != null && <span className="h-5 px-[7px] rounded-full bg-[#EEF3EC] text-primary text-caption-2-medium inline-flex items-center" data-saves>saves {ps.saves}%</span>}
                </div>
                {ps.per != null && ps.single != null && <div className="text-caption-1-regular text-text-tertiary mt-0.5 tabular-nums whitespace-nowrap">single visit {npr(ps.single)}</div>}
              </div>
            </TableCell>
          )}
          {showValid && <TableCell className=" whitespace-nowrap"><span className={fade}>{validityLabel(t.validity_days)}</span></TableCell>}
          {showGuests && (
            <TableCell>
              <div className={fade} data-guests>
                <div className=" tabular-nums">{u.active} active</div>
                <div className="text-caption-1-regular text-text-tertiary mt-0.5 tabular-nums">{u.sold} sold</div>
              </div>
            </TableCell>
          )}
          <TableCell>
            <div {...rowStop}>{isAdmin
              ? <RowSwitch checked={on} busy={busyId === t.id} label={`${t.name} on sale`} onChange={(next) => toggle(t, next)} />
              : <span className={`text-caption-1-regular ${on ? 'text-text-primary' : 'text-text-tertiary'}`}>{on ? 'On sale' : 'Hidden'}</span>}</div>
          </TableCell>
          {actionCell(<RowMenu label={t.name} items={[
            { label: 'Sell', icon: 'Wallet', hidden: !on || readOnly, onClick: () => onSell({ typeId: t.id }) },
            { label: 'Edit', icon: 'Pencil', hidden: !isAdmin, onClick: () => setEditing(t) },
          ]} />)}
        </TableRow>
      );
    });
  }

  return (
    <div>
      {/* Phone: search in the card, Service + Show in one scrolling row under it (same as Products). */}
      <div ref={blockRef} className={`sticky z-sticky-filter bg-white ${CARD_TOP}`} style={{ top: stickyTop }}>
        <div className="flex flex-wrap items-center gap-2.5 pt-2.5 sm:pt-[18px] pb-2">
          <ListTotal count={loading || error ? null : visible.length} noun={visible.length === 1 ? 'package type' : 'package types'} />
          <div className="flex flex-wrap items-center gap-2.5 sm:flex-1 sm:min-w-0 sm:justify-end max-sm:w-full">
            {isSm && serviceChip}
            {isSm && showMenu}
            {isSm && searchBox}
            {isAdmin && isSm && (
              <Button variant="secondary" iconName="Plus" onClick={() => setEditing('new')}>New package type</Button>
            )}
          </div>
        </div>
      </div>
      {!isSm && <ScrollRow className="pb-2 px-3" wrapperClassName="py-0 border-x border-border" search={searchBox}>{serviceChip}{showMenu}{isAdmin && <Button variant="secondary" iconName="Plus" onClick={() => setEditing('new')}>New package type</Button>}</ScrollRow>}

      <div className={CARD_BODY}>
      {error ? (
        <ErrorBlock error={error} onRetry={onRetry} />
      ) : (
        <><BulkBar sel={sel} tableRef={tableRef} name="package-types" />
        <Table ref={tableRef} {...sel.props} disabledBehavior="selection" aria-label="Package types" size="sm" containerClassName="overflow-visible max-sm:overflow-x-auto" className="max-sm:min-w-[720px]">
          <TableHeader>
              {selectColumn(th)}
              <TableColumn id="c1" isRowHeader className={`${th}`} style={thTop}>Package</TableColumn>
              {showSessions && <TableColumn id="c2" className={`${th} text-end `} style={thTop}>Sessions</TableColumn>}
              {showPrice && <TableColumn id="c3" className={`${th} text-end `} style={thTop}>Price</TableColumn>}
              {showPer && <TableColumn id="c4" className={`${th} text-end `} style={thTop}>Per session</TableColumn>}
              {showValid && <TableColumn id="c5" className={`${th}`} style={thTop}>Valid for</TableColumn>}
              {showGuests && <TableColumn id="c6" className={`${th}`} style={thTop}>Guests</TableColumn>}
              <TableColumn id="c7" className={`${th} `} style={thTop}>On sale</TableColumn>
              {actionColumn(th)}
            </TableHeader>
          <TableBody>{body}</TableBody>
        </Table></>
      )}

      {!loading && !error && visible.length === 0 && (
        <div className="text-center py-16">
          <Icon name="Layers" size={28} className="text-[#B4B4BA] mx-auto mb-3" />
          {(types || []).length === 0 ? (
            <>
              <p className="text-body-medium text-text-primary">No package types yet</p>
              <p className="text-body-2-regular text-text-tertiary mt-1">{isAdmin ? 'Create the packages you offer, then sell them to guests.' : 'An admin can add the packages you offer.'}</p>
              {isAdmin && <LinkButton type="button" onClick={() => setEditing('new')} className="mt-3" variant="primary" size="small">New package type</LinkButton>}
            </>
          ) : (
            <>
              <p className="text-body-medium text-text-primary">No package types match</p>
              <p className="text-body-2-regular text-text-tertiary mt-1">Try a different search or clear a filter.</p>
              {anyFilter && <LinkButton type="button" onClick={() => { setSearchText(''); patch({ q: '', sv: '', show: '' }); }} className="mt-3" variant="primary" size="small">Clear filters</LinkButton>}
            </>
          )}
        </div>
      )}
      </div>
      <CardBottom />
      {!loading && !error && visible.length > 0 && (
        <p className="text-caption-1-regular text-text-tertiary mt-3.5">Turning a package off hides it from &ldquo;Sell package&rdquo;. Guests who already bought it keep their sessions.</p>
      )}

      {isAdmin && editing && (
        <PackageTypePanel
          type={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async (saved, created) => { setEditing(null); notify(created ? `${saved.name} added` : `${saved.name} saved`); await onChanged(); }}
        />
      )}
    </div>
  );
};

export default PackageOverviewPanel;
