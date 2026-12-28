import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { PanelShell, FormBody, Field } from 'components/ui/PanelFormKit';
import { FilterChip } from 'components/ui/ListToolbarKit';
import { useAuth } from '../../../../contexts/AuthContext';
import { useBranch } from '../../../../contexts/BranchContext';
import { fetchPackages, fetchPackageTypes, updatePackageType } from '../../../../services/api';
import { matchesPackageSearch, sortPackages } from '../../../../services/packagesView';
import { friendlyError } from '../../../../utils/friendlyError';
import { nepalNow } from '../../../../utils/nepalTime';
import { ListPageShell, PrimaryButton, SearchBox, RowSwitch, StatusPill, EmptyBlock, ErrorBlock, useMinWidth, useSlashFocus, useToast } from '../Area/listKit';
import PackageDetailPanel from './PackageDetailPanel';
import PackPanel from './PackPanel';
import SellPackPanel from './SellPackPanel';
import { PackCheckout, PackPayments } from './packPayments';
import { Avatar, MiniButton, SessionMeter, longDate, npr, phoneLabel, phoneOf, timeLeft } from './packageBits';
import { PACK_STATUS, includesText, packKind, packStatus, worksFor } from './packText';

const TD = 'h-[58px] py-1.5 border-b border-[#F1F1EF] pr-3 text-[13px]';
const TH = 'h-[34px] text-[12px] font-medium whitespace-nowrap border-b border-border bg-white text-text-tertiary text-left pr-3';
const SUB = 'text-[12.5px] text-text-tertiary truncate';
const METER = { expired: 'expired', used: 'usedUp' };
const stop = (run) => (e) => { e.stopPropagation(); run(); };
const onEnter = (run) => (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) run(); };
const ROW = 'cursor-pointer hover:bg-[#FAFAF9] focus:outline-hidden focus-visible:bg-[#FAFAF9]';

// Who holds a pack: what is left on it, until when, and the one thing to do next.
const Customers = ({ packs, today, readOnly, onOpen, onPay, onSee, onRenew }) => {
  const sm = useMinWidth(640); const md = useMinWidth(900);
  return (
    <table className="w-full border-collapse table-fixed">
      <thead><tr>
        <th className={`${TH} pl-2`}>Customer</th>{md && <th className={TH}>Has</th>}<th className={TH} style={{ width: sm ? 190 : 100 }}>Classes left</th>
        {md && <th className={TH} style={{ width: 150 }}>Valid until</th>}{sm && <th className={TH} style={{ width: 130 }}>Status</th>}<th className={TH} style={{ width: 116 }}><span className="sr-only">Actions</span></th>
      </tr></thead>
      <tbody>{packs.map((p) => {
        const st = packStatus(p, today); const left = Number(p.sessionsRemaining) || 0;
        return (
          <tr key={p.id} data-package-id={p.id} tabIndex={0} onClick={() => onOpen(p)} onKeyDown={onEnter(() => onOpen(p))} className={ROW}>
            <td className={`${TD} pl-2`}>
              <div className="flex items-center gap-3">
                <Avatar name={p.guestName} />
                <div className="min-w-0">
                  <div className="font-medium truncate">{p.guestName}</div>
                  <div className={SUB}>{md ? phoneLabel(p) || p.customerEmail || '—' : p.packageTypeName}</div>
                  {p.dueAmount > 0 && <div className="text-[12.5px] font-medium text-[#92400e]">{npr(p.dueAmount)} to pay</div>}
                  <button type="button" aria-label={`Payments from ${p.guestName}`} onClick={stop(() => onSee(p))} className="text-[12.5px] font-medium text-primary hover:underline max-md:min-h-8">Payments</button>
                </div>
              </div>
            </td>
            {md && <td className={TD}><div className="font-medium truncate">{p.packageTypeName}</div><div className={SUB}>{packKind(p)}</div></td>}
            <td className={TD}><div className="font-medium tabular-nums mb-1">{left} of {p.sessionsTotal}</div>{sm && <SessionMeter total={p.sessionsTotal} remaining={left} status={METER[st] || (left === 1 ? 'lastSession' : 'active')} />}</td>
            {md && <td className={TD}><div className="font-medium">{longDate(p.expiryDate)}</div><div className={SUB}>{timeLeft(p.expiryDate, today) || 'Ended'}</div></td>}
            {sm && <td className={TD}><StatusPill status={st} config={PACK_STATUS} /></td>}
            <td className={`${TD} text-right pr-1`}>
              {readOnly ? null : p.dueAmount > 0 ? <MiniButton aria-label={`Take payment from ${p.guestName}`} onClick={stop(() => onPay(p))}>Take payment</MiniButton>
                : st !== 'active' && !p.courseId && <MiniButton primary aria-label={`Renew for ${p.guestName}`} onClick={stop(() => onRenew(p))}>Renew</MiniButton>}
            </td>
          </tr>
        );
      })}</tbody>
    </table>
  );
};

const Products = ({ types, isAdmin, readOnly, onEdit, onSell, onToggle, busyId }) => {
  const sm = useMinWidth(640); const md = useMinWidth(900);
  return (
    <table className="w-full border-collapse table-fixed">
      <thead><tr>
        <th className={`${TH} pl-2`}>Name</th>{md && <th className={TH}>Works for</th>}{sm && <th className={TH} style={{ width: 110 }}>Includes</th>}{sm && <th className={TH} style={{ width: 100 }}>Valid for</th>}
        <th className={`${TH} text-right`} style={{ width: 110 }}>Price</th><th className={`${TH} pl-4`} style={{ width: 80 }}>On sale</th>{sm && <th className={TH} style={{ width: 80 }}><span className="sr-only">Actions</span></th>}
      </tr></thead>
      <tbody>{types.map((t) => {
        const fade = t.is_active ? '' : 'opacity-[.55]';
        const edit = isAdmin ? { tabIndex: 0, onClick: () => onEdit(t), onKeyDown: onEnter(() => onEdit(t)), className: ROW } : {};
        return (
          <tr key={t.id} data-type-id={t.id} {...edit}>
            <td className={`${TD} pl-2`}><div className={fade}><div className="font-medium truncate">{t.name}</div><div className={SUB}>{packKind(t)}</div></div></td>
            {md && <td className={TD}><span className={fade}>{worksFor(t)}</span></td>}
            {sm && <td className={TD}><span className={fade}>{includesText(t)}</span></td>}
            {sm && <td className={TD}><span className={fade}>{t.validity_days} days</span></td>}
            <td className={`${TD} text-right font-medium tabular-nums whitespace-nowrap`}><span className={fade}>{npr(t.standard_price)}</span></td>
            <td className={`${TD} pl-4`}>{isAdmin ? <RowSwitch checked={!!t.is_active} busy={busyId === t.id} label={`${t.name} on sale`} onChange={(on) => onToggle(t, on)} /> : t.is_active ? 'Yes' : 'No'}</td>
            {sm && <td className={`${TD} text-right pr-1`}>{t.is_active && !readOnly && <MiniButton primary aria-label={`Sell ${t.name}`} onClick={stop(() => onSell(t))}>Sell</MiniButton>}</td>}
          </tr>
        );
      })}</tbody>
    </table>
  );
};

// Packs of a fitness studio: "Customers" and "What you sell". A spa keeps its Packages page.
const PacksPage = ({ view, branchId, readOnly = false }) => {
  const { profile } = useAuth();
  const { isOverall } = useBranch();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const isAdmin = profile?.role === 'admin' && !readOnly;
  const people = view === 'packages';
  const [packs, setPacks] = useState(null);
  const [types, setTypes] = useState(null);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [panel, setPanel] = useState(null); // { type: 'sell', customer?, typeId? } | { type: 'edit', pack? } | { type: 'pay' | 'see', pack }
  const [busyId, setBusyId] = useState(null);
  const searchRef = useRef(null);
  useSlashFocus(searchRef);
  const { notify, toastNode } = useToast();
  const { today } = nepalNow();
  const openId = sp.get('open'); // a link from a customer's page opens one pack
  const open = (id) => setSp((old) => { const next = new URLSearchParams(old); if (id) next.set('open', id); else next.delete('open'); return next; });

  const load = useCallback(async () => {
    setError(null);
    const [p, t] = await Promise.all([fetchPackages(), fetchPackageTypes({ includeInactive: true })]);
    if (p.error || t.error) { setError(friendlyError(p.error || t.error, "Couldn't load the packs.")); return; }
    setPacks(p.data || []); setTypes(t.data || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  const mine = useMemo(() => (packs || []).filter((p) => isOverall || p.branchId === branchId), [packs, isOverall, branchId]);
  const ofKind = (x) => !kind || packKind(x) === kind;
  const holders = sortPackages(mine.filter((p) => ofKind(p) && matchesPackageSearch(p, q)), 'ends', today);
  const products = (types || []).filter((t) => ofKind(t) && `${t.name} ${worksFor(t)}`.toLowerCase().includes(q.trim().toLowerCase()));
  const soon = mine.filter((p) => packStatus(p, today) === 'ending').length;
  const rows = people ? holders : products;
  const total = people ? mine.length : types?.length;
  const close = () => setPanel(null);
  const done = (message) => { close(); notify(message); load(); };
  const toggle = async (t, on) => {
    setBusyId(t.id);
    const r = await updatePackageType({ id: t.id, isActive: on });
    setBusyId(null);
    if (r.error) { notify(friendlyError(r.error, "Couldn't change the pack."), 'error'); return; }
    notify(on ? `${t.name} is on sale` : `${t.name} is hidden from sale`);
    load();
  };
  const book = (p) => navigate('?view=new-booking', { state: { prefill: { fullName: p.guestName, phone: phoneOf(p), email: p.customerEmail || '', gender: p.customerGender || '', serviceId: p.serviceId } } });
  const kinds = ['Class pack', 'Private session pack', ...(people ? ['Full course'] : [])].map((k) => ({ id: k, label: k }));

  return (
    <ListPageShell view={view} title="Packs" counts={{ packages: packs ? mine.length : undefined, 'package-overview': types?.length }}
      lead={people ? (packs ? `${soon} ${soon === 1 ? 'customer needs' : 'customers need'} to renew soon.` : ' ') : 'Choose what your studio sells. Drop-in prices are set on each class.'}
      actions={!readOnly && <PrimaryButton onClick={() => setPanel({ type: 'sell' })}>Sell pack</PrimaryButton>}>
      {() => (
        <>
          <div className="flex items-center gap-2 pt-[18px] pb-2 flex-wrap">
            <SearchBox ref={searchRef} value={q} onChange={setQ} placeholder={people ? 'Search customer or pack' : 'Search pack'} ariaLabel="Search" />
            <FilterChip label="Type" value={kind} onChange={setKind} options={kinds} selectedLabel={kind} />
            {!people && isAdmin && <button type="button" onClick={() => setPanel({ type: 'edit' })} className="ml-auto h-8 max-md:h-11 px-3 rounded-md border border-border bg-white text-[13px] font-medium hover:bg-[#FAFAF9] whitespace-nowrap">New pack</button>}
          </div>
          {error ? <ErrorBlock error={error} onRetry={load} />
            : !packs || !types ? <div aria-label="Loading packs" className="space-y-2 pt-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-12 rounded-sm bg-[#F1F1EF] animate-pulse" />)}</div>
            : people ? <Customers packs={holders} today={today} readOnly={readOnly} onOpen={(p) => open(p.id)} onPay={(pack) => setPanel({ type: 'pay', pack })} onSee={(pack) => setPanel({ type: 'see', pack })}
                onRenew={(p) => setPanel({ type: 'sell', typeId: p.packageTypeId, customer: { id: p.customerId || undefined, full_name: p.guestName, phone: phoneOf(p) } })} />
            : <Products types={products} isAdmin={isAdmin} readOnly={readOnly} busyId={busyId} onToggle={toggle} onEdit={(pack) => setPanel({ type: 'edit', pack })} onSell={(t) => setPanel({ type: 'sell', typeId: t.id })} />}
          {packs && types && !error && rows.length === 0 && (total === 0
            ? <EmptyBlock title={people ? 'No packs sold yet' : 'No packs yet'} hint={people ? 'Packs you sell to customers appear here.' : 'Add the packs you offer, then sell them to customers.'} />
            : <EmptyBlock title="Nothing matches" hint="Try a different search or clear the filter." action={{ label: 'Clear filters', run: () => { setQ(''); setKind(''); } }} />)}
          {!people && rows.length > 0 && <p className="text-[12.5px] text-text-tertiary mt-3.5">Turning one off hides it from sale. Customers who already bought it keep their classes.</p>}

          {people && openId && !panel && <PackageDetailPanel packageId={openId} today={today} readOnly={readOnly} canBook={!readOnly && !isOverall} onBook={book} onClose={() => open(null)} onChanged={load} />}
          {panel?.type === 'sell' && <SellPackPanel initialCustomer={panel.customer} initialPackageTypeId={panel.typeId} onClose={close} onIssued={(_, message) => done(message)} />}
          {panel?.type === 'pay' && <PackCheckout packageId={panel.pack.id} onNotice={notify} onClose={(changed) => { close(); if (changed) load(); }} />}
          {panel?.type === 'see' && (
            <PanelShell title={`${panel.pack.guestName} · ${panel.pack.packageTypeName}`} onClose={close} cancelLabel="Close"><FormBody><Field label="Payments"><PackPayments pkg={panel.pack} /></Field></FormBody></PanelShell>
          )}
          {panel?.type === 'edit' && <PackPanel type={panel.pack} onClose={close} onSaved={(saved) => done(`${saved.name} saved`)} />}
          {toastNode}
        </>
      )}
    </ListPageShell>
  );
};

export default PacksPage;
