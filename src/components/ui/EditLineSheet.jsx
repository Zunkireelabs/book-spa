import React, { useEffect, useMemo, useState } from 'react';
import Icon from '../AppIcon';
import ModalShell from './ModalShell';
import CustomSelect from './CustomSelect';
import Button from './Button';
import { useServiceEligibility } from './StaffPicker';
import { useOrg } from '../../contexts/OrgContext';
import { useDayAvailability } from '../../hooks/useDayAvailability';
import { editCheckoutLine, fetchLineEditContext, fetchServicePriceForTherapist, fetchTherapistUserId, fetchTherapists } from '../../services/api';
import { eligibleFor, overlapNote, clockToMin, rangeLabel } from '../../utils/staffFit';
import { bookedPriceOf, priceVerdict, needsReason, scaleShares, reasonChipsFor, keepReason, RAISE_REASONS, LOWER_REASONS } from '../../utils/lineEdit';

// ZNLY-615: "Edit <service>" at checkout. One sheet edits the team member and the price of ONE service line, for this bill only
// (the service's own price never changes). One Apply saves both together through edit_checkout_line (migration 492); the database
// re-checks every rule (limits, the paid floor, availability, who may), this screen only explains them before Apply.
// Desktop = centred dialog, phone = bottom sheet (ModalShell sheet).
const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
const REASONS = [...RAISE_REASONS, ...LOWER_REASONS];
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const FIELD = 'w-full h-11 px-3 rounded-[10px] border border-[#C9CAC7] bg-white text-[16px] focus:outline-hidden focus:border-primary focus:ring-[3px] focus:ring-primary/15';

const Chip = ({ on, children, onClick }) => (
  <button type="button" onClick={onClick} aria-pressed={on}
    className={`h-9 px-3 rounded-full border text-[13px] inline-flex items-center gap-1.5 ${on ? 'border-primary bg-[#EEF4ED] text-primary font-medium' : 'border-[#E7E8E6] bg-white text-[#515152]'}`}>
    {on && <Icon name="Check" size={12} />}{children}
  </button>
);

const Note = ({ tone = 'info', icon = 'Info', children }) => (
  <div className={`mt-2.5 flex gap-2 rounded-lg px-2.5 py-2 text-[12.5px] leading-snug ${tone === 'err' ? 'bg-[#FEF2F2] text-[#B91C1C]' : tone === 'warn' ? 'bg-[#FFF7ED] text-[#B45309]' : 'bg-[#F4F4F2] text-[#515152]'}`}>
    <Icon name={icon} size={14} className="mt-0.5 flex-none" /><span>{children}</span>
  </div>
);

/**
 * bookingId: the service line. branchId / date (optional): the line's branch and day when the host already has them, so the staff list and the free/busy read start with the sheet
 * instead of after the context arrives (the context's own values win once it is there). therapists: the branch's staff [{id, name}]. role: the caller's role. tipNote(oldId, newId) => string | null
 * ({fromUser, toUser, from, to}: the checkout's own tip, so the sheet can say it moves). onSaved({ oldIds, newIds }) runs after a successful save (the host reloads).
 * draft: a service still in the New booking form (no line saved yet): { name, serviceId, therapistId, tiered, listPrice, price, reason }. Nothing is saved here:
 * onDraft({ price, reason }) hands the choice back, and the form saves it through edit_checkout_line once the booking exists.
 */
const EditLineSheet = ({ priceOnly = false, draft = null, onDraft = null, bookingId, branchId: hostBranch = null, date: hostDate = null, therapists: hostStaff = [], role = 'staff', tipNote = null, onClose, onSaved, onOpenBooking = null }) => {
  const { allowStaffOverlap } = useOrg();
  const [ctx, setCtx] = useState(null);
  const [loadedStaff, setLoadedStaff] = useState([]); // hosts that have no staff list: read the booking's branch once the sheet is open
  const therapists = hostStaff.length ? hostStaff : loadedStaff;
  const [loadErr, setLoadErr] = useState('');
  const [ids, setIds] = useState([]);
  const [priceText, setPriceText] = useState('');
  const [touched, setTouched] = useState(false);
  const [tierQ, setTierQ] = useState(null); // { staffId, price }: the price fetched for that person (a quote for someone else is stale)
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  const [needOverride, setNeedOverride] = useState(null); // an off-shift / break / blocked message a manager may override with a reason
  const [userIds, setUserIds] = useState({}); // therapist id -> login id, for the tip note
  const [listOpen, setListOpen] = useState(false); // a staff list is open: the phone sheet leaves room for it (it scrolls inside the sheet)
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    if (draft) {
      const show = (list) => {
        if (!live) return;
        setCtx({ booking: { base_amount: list, discount_amount: 0, service: { name: draft.name } } });
        setPriceText(String(draft.price ?? list));
        setReason(draft.reason ? (REASONS.includes(draft.reason) ? draft.reason : 'Other…') : ''); setOther(draft.reason || '');
      };
      // A tiered service is measured against the picked person's own price, as the database will.
      const own = draft.tiered && draft.therapistId ? fetchServicePriceForTherapist(draft.serviceId, draft.therapistId) : Promise.resolve({});
      own.then(({ data }) => show(data ?? draft.listPrice));
      return () => { live = false; };
    }
    fetchLineEditContext(bookingId).then(({ data, error: e }) => {
      if (!live) return;
      if (e || !data) { setLoadErr(e?.message || 'Could not open this service. Try again.'); return; }
      const b = data.booking;
      const staff = (b.booking_therapists || []).map((x) => x.therapist_id);
      const start = [b.therapist_id, ...staff.filter((t) => t !== b.therapist_id)].filter(Boolean);
      const base = Number(b.base_amount);
      const cur = base - (b.discount_reason === 'Price edited' ? Number(b.discount_amount) : 0);
      setCtx(data); setIds(start); setPriceText(String(cur)); setUserIds(data.userIdOf || {});
    });
    return () => { live = false; };
  }, [bookingId]); // eslint-disable-line react-hooks/exhaustive-deps

  const b = ctx?.booking;
  const branchId = b?.branch_id || hostBranch; const dayDate = b?.date || hostDate;
  useEffect(() => {
    if (hostStaff.length || !branchId) return;
    fetchTherapists(branchId).then(({ data }) => setLoadedStaff((data || []).map((t) => ({ id: t.id, name: t.name }))));
  }, [hostStaff.length, branchId]);
  const oldIds = useMemo(() => {
    if (!b) return [];
    return [b.therapist_id, ...(b.booking_therapists || []).map((x) => x.therapist_id).filter((t) => t !== b.therapist_id)].filter(Boolean);
  }, [b]);
  const isCombo = (ctx?.comboItems || []).length > 0;
  const staffChanged = ids.join() !== oldIds.join();
  const mainChanged = ids[0] !== oldIds[0];
  const paid = b ? round2((b.payments || []).reduce((s, p) => s + Number(p.amount), 0)) : 0;
  const nameOf = (id) => therapists.find((t) => t.id === id)?.name || b?.therapist?.name || 'staff';

  // A tiered service re-prices by the new main person (same rule as the booking screen); fixed services keep their booked price.
  useEffect(() => {
    if (!ctx || !mainChanged || !ctx.tiered || isCombo || !ids[0]) { setTierQ(null); return undefined; }
    let live = true;
    fetchServicePriceForTherapist(b.service_id, ids[0]).then(({ data }) => { if (live) setTierQ({ staffId: ids[0], price: data }); });
    return () => { live = false; };
  }, [ctx, mainChanged, ids, b?.service_id, isCombo]);

  const tier = tierQ && tierQ.staffId === ids[0] ? tierQ.price : null;
  const tierLoading = !!ctx && mainChanged && !!ctx.tiered && !isCombo && !!ids[0] && tierQ?.staffId !== ids[0]; // the new person's price hasn't arrived yet
  const booked = !b ? 0 : (tier != null && mainChanged ? tier : bookedPriceOf(b.base_amount, ctx.lastEdit));
  const curPrice = !b ? 0 : Number(b.base_amount) - (b.discount_reason === 'Price edited' ? Number(b.discount_amount) : 0);
  const followsTier = tier != null && mainChanged && curPrice === bookedPriceOf(b.base_amount, ctx.lastEdit); // an edited price stays when the person changes
  const priceShown = touched ? priceText : String(followsTier ? tier : priceText);
  const verdict = priceVerdict({ booked, price: priceShown, role, paid });
  const priceNum = Number(priceShown);
  const priceChanged = b && (verdict.kind === 'up' || verdict.kind === 'down' || verdict.kind === 'blocked');

  // Who is free at that time (the same day data the Staff tab reads), only while the sheet is open.
  const day = useDayAvailability({ branchId, date: dayDate, enabled: !!(branchId && dayDate) });
  const eligibility = useServiceEligibility(true);
  // The database counts a Completed booking as taking that person's time (only Cancelled / No Show free it); the Staff tab's free/busy ignores Completed.
  const dayBookings = useMemo(() => day.bookings?.map((x) => (/^completed$/i.test(x.status || '') ? { ...x, status: 'Confirmed' } : x)), [day.bookings]);
  const s = clockToMin(b?.start_time); const e = clockToMin(b?.end_time);
  const optionFor = (t, slot) => {
    const note = day.ready && s != null && e != null ? overlapNote(t.id, s, e, dayBookings, [bookingId]) : null;
    const off = day.offById?.[t.id];
    const taken = ids.includes(t.id) && ids[slot] !== t.id; // already the other person on this booking
    const busy = !!note && !allowStaffOverlap;
    return { value: t.id, label: t.name, suffix: off ? off : note ? `Busy ${rangeLabel(note.start, note.end)}` : taken ? 'On this booking' : '', disabled: !!off || busy || taken };
  };
  const optionsFor = (slot) => {
    const keep = new Set([ids[slot]]);
    return therapists
      .filter((t) => keep.has(t.id) || eligibleFor(eligibility, { serviceId: b?.service_id, therapistId: t.id, branchId: b?.branch_id }).ok)
      .map((t) => optionFor(t, slot));
  };
  const setStaff = (slot, id) => { setIds((cur) => cur.map((x, i) => (i === slot ? id : x))); setNeedOverride(null); setError(''); };
  useEffect(() => {
    const id = ids[0];
    if (!id || id in userIds) return;
    fetchTherapistUserId(id).then((u) => setUserIds((m) => ({ ...m, [id]: u })));
  }, [ids, userIds]);
  const tip = tipNote && mainChanged ? tipNote({ fromUser: userIds[oldIds[0]], toUser: userIds[ids[0]], from: nameOf(oldIds[0]), to: nameOf(ids[0]) }) : null;

  // The saved price tag shown to staff: the item total, struck through when it changed.
  const total = verdict.kind === 'invalid' ? null : priceNum;
  const wasTotal = b ? Number(b.base_amount) - Number(b.discount_amount) : 0;
  const hadDiscount = b && Number(b.discount_amount) > 0 && b.discount_reason !== 'Price edited';
  const shares = isCombo && verdict.kind === 'up' ? scaleShares(ctx.comboItems.map((c) => c.base_share_amount), Number(b.base_amount), priceNum) : null;
  const reasonChips = reasonChipsFor({ kind: verdict.kind, priceChanged });
  useEffect(() => { setReason((cur) => keepReason(cur, reasonChips)); }, [reasonChips]);   // a stale raise reason can't ride on a lower price
  const reasonText = reason === 'Other…' ? other.trim() : reason;
  const nothing = !staffChanged && priceNum === (draft ? Number(draft.price ?? curPrice) : curPrice) && (!draft?.price || reasonText === draft.reason); // against the SAVED price: Reset to the booked price after a raise is a real change
  const reasonNeeded = (!!draft || !nothing) && needsReason({ kind: verdict.kind, override: needOverride });
  const reasonOk = !reasonNeeded || !!reasonText;
  const blocked = verdict.kind === 'invalid' || verdict.kind === 'blocked' || verdict.kind === 'below_paid';
  const canApply = !!b && !saving && !tierLoading && !nothing && !blocked && reasonOk;

  const apply = async () => {
    if (draft) { onDraft(verdict.kind === 'same' ? { price: '', reason: '' } : { price: String(priceNum), reason: reasonText }); return; }
    setSaving(true); setError('');
    const { data, error: err } = await editCheckoutLine({
      bookingId, therapistIds: staffChanged ? ids : null, price: touched || priceChanged ? priceNum : null,
      reason: reasonNeeded ? reasonText : null, overrideReason: needOverride ? reasonText : null,
    });
    setSaving(false);
    if (err) {
      if (err.overridable && !needOverride) {
        if (role === 'manager' || role === 'admin') { setNeedOverride(err.message); return; }
        setError(`${err.message.replace(/\.?\s*$/, '.')} Ask a manager.`); return;
      }
      setError(err.code ? err.message : `${(err.message || "Couldn't save.").replace(/\.?\s*$/, '.')} Nothing was changed.`); return; // a rule message stands alone; any other failure says nothing was saved
    }
    onSaved?.({ oldIds, newIds: ids, fromUser: userIds[oldIds[0]], toUser: userIds[ids[0]], result: data });
  };

  const verdictNote = () => {
    if (verdict.kind === 'up') return <div className="mt-2 text-[12.5px] text-[#515152]"><b className="tabular-nums text-text-primary">NPR {fmt(verdict.diff)}</b> price increase · <button type="button" className="text-primary font-medium underline underline-offset-2" onClick={() => { setTouched(true); setPriceText(String(booked)); }}>Reset</button></div>;
    if (verdict.kind === 'down' || verdict.kind === 'blocked') return <div className="mt-2 text-[12.5px] text-[#515152]"><b className="tabular-nums text-primary">NPR {fmt(verdict.diff)}</b> discount · <button type="button" className="text-primary font-medium underline underline-offset-2" onClick={() => { setTouched(true); setPriceText(String(booked)); }}>Reset</button></div>;
    return null;
  };

  return (
    <ModalShell sheet onClose={saving ? undefined : onClose} className="sm:max-w-[460px] max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-spa-lg" data-edit-line-sheet onKeyDown={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2 px-5 pt-4 pb-1">
        <h2 className="flex-1 min-w-0 truncate text-[16px] font-semibold">{priceOnly ? 'Change price · ' : 'Edit '}{b?.service?.name || 'service'}</h2>
        <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="w-8 h-8 grid place-items-center text-text-tertiary"><Icon name="X" size={16} /></button>
      </div>
      {!b ? (
        <div className="px-5 pb-6 pt-2 text-[13px] text-text-tertiary">{loadErr || 'Loading…'}</div>
      ) : (
        <>
          <div className={`px-5 min-h-0 overflow-y-auto sm:overflow-visible ${listOpen ? 'pb-64 sm:pb-4' : 'pb-4'}`}
            onClick={(ev) => { const root = ev.currentTarget; setTimeout(() => { const lb = root.querySelector('[role="listbox"]'); setListOpen(!!lb); lb?.scrollIntoView?.({ block: 'nearest' }); }, 0); }}>
            <p className="text-[12.5px] text-text-tertiary mb-3.5">For this bill only. The service's own price doesn't change.</p>

            {priceOnly ? null : isCombo ? (
              <div className="mb-3.5 flex flex-wrap items-center gap-2 rounded-[10px] border border-dashed border-[#C9CAC7] px-3 py-2.5 text-[13px] text-[#515152]">
                <Icon name="Info" size={14} className="flex-none" />
                <span>Staff: {ctx.comboItems.map((c) => `${c.service?.name || 'Step'} · ${c.therapist?.name || 'unassigned'}`).join(', ')}</span>
                {onOpenBooking && <button type="button" onClick={onOpenBooking} className="ml-auto text-primary font-medium whitespace-nowrap">Change staff in the booking →</button>}
              </div>
            ) : ids.map((id, slot) => (
              <div key={slot} className="mb-3.5">
                <label className="block text-[12.5px] font-medium text-[#515152] mb-1.5">{ids.length > 1 ? `Team member ${slot + 1}` : 'Team member'}</label>
                <CustomSelect value={id} onChange={(v) => setStaff(slot, v)} options={optionsFor(slot)} searchable openDown size="lg" placeholder="Choose someone" />
                {slot === 0 && staffChanged && mainChanged && <div className="mt-1 text-[12px] text-primary">was {nameOf(oldIds[0])}</div>}
              </div>
            ))}

            {needOverride && <Note tone="warn" icon="AlertTriangle">{needOverride.replace(/\.?\s*$/, '.')} Saving records that {nameOf(ids[0])} did this service. A reason is required.</Note>}
            {tip && <Note icon="Heart">{tip}</Note>}

            <div className="flex items-baseline justify-between gap-2 mt-1 mb-1.5">
              <label className="text-[12.5px] font-medium text-[#515152]" htmlFor="edit-line-price">Price</label>
              <span className={`text-[12px] ${tier != null && mainChanged ? 'text-primary font-medium' : 'text-text-tertiary'}`}>
                Booked price <span className="tabular-nums">NPR {fmt(booked)}</span>{tier != null && mainChanged ? ` · ${nameOf(ids[0])}'s price (was ${fmt(bookedPriceOf(b.base_amount, ctx.lastEdit))})` : ''}
              </span>
            </div>
            <div className={`flex items-center h-11 rounded-[10px] border px-3 gap-2 text-[16px] ${blocked && verdict.kind !== 'invalid' ? 'border-error ring-[3px] ring-error/10' : 'border-[#C9CAC7] focus-within:border-primary focus-within:ring-[3px] focus-within:ring-primary/15'}`}>
              <span className="text-[14px] text-text-tertiary">NPR</span>
              <input id="edit-line-price" type="text" inputMode="decimal" value={priceShown} data-edit-line-price
                onChange={(ev) => { setTouched(true); setPriceText(ev.target.value.replace(/[^0-9.]/g, '')); setError(''); }}
                onKeyDown={(ev) => { if (ev.key === 'Enter' && canApply) { ev.preventDefault(); apply(); } }}
                className="flex-1 min-w-0 h-full bg-transparent !border-0 !shadow-none !ring-0 !p-0 outline-hidden font-semibold tabular-nums" />
            </div>
            {verdictNote()}
            {verdict.kind === 'blocked' && <Note tone="err" icon="AlertCircle">{role === 'staff' ? `Staff can lower this by up to NPR ${fmt(verdict.maxLower)} (${verdict.pct}%). Ask a manager.` : `You can lower this by up to NPR ${fmt(verdict.maxLower)} (${verdict.pct}%).`}</Note>}
            {verdict.kind === 'below_paid' && <Note tone="err" icon="AlertCircle">NPR {fmt(verdict.paid)} is already paid for this service. The price can't go below NPR {fmt(verdict.paid)}.</Note>}
            {hadDiscount && priceChanged && <Note tone="warn">Replaces the {b.discount_reason ? `${b.discount_reason} ` : ''}discount (NPR {fmt(b.discount_amount)}). The guest pays NPR {fmt(verdict.kind === 'up' && b.member_discount === 'applied' ? priceNum - round2(Number(b.discount_amount) * priceNum / Number(b.base_amount)) : priceNum)}.</Note>}
            {b.member_discount === 'applied' && verdict.kind === 'up' && <Note icon="Star">The member discount applies to the new price.</Note>}
            {b.member_discount === 'applied' && (verdict.kind === 'down') && <Note icon="Star">This replaces the member discount. You can use the member discount again from the checkout.</Note>}

            {nothing && priceChanged && <Note>This price was already edited. Change the price{priceOnly ? '' : ' or the team member'} to edit it again.</Note>}

            {shares && (
              <div className="mt-3 rounded-[10px] border border-[#E7E8E6] overflow-hidden text-[13px]">
                <div className="flex justify-between px-3 py-1.5 bg-[#FAFAF9] text-[11.5px] font-semibold uppercase tracking-wide text-text-tertiary"><span>Staff share</span><span>was → now</span></div>
                {ctx.comboItems.map((c, i) => (
                  <div key={c.id} className="flex justify-between gap-2 px-3 py-2 border-t border-[#F1F1EF]"><span>{c.service?.name} · {c.therapist?.name || '—'}</span><span className="tabular-nums"><span className="text-text-tertiary">{fmt(c.base_share_amount)}</span> → <b>{fmt(shares[i])}</b></span></div>
                ))}
              </div>
            )}

            {reasonNeeded && (
              <div className="mt-4">
                <div className="text-[12.5px] font-medium text-[#515152] mb-1.5">Reason <span className="font-normal text-text-tertiary">· required</span></div>
                <div className="flex flex-wrap gap-2">{reasonChips.map((c) => <Chip key={c} on={reason === c} onClick={() => setReason(c)}>{c}</Chip>)}</div>
                {reason === 'Other…' && <input type="text" value={other} onChange={(ev) => setOther(ev.target.value.slice(0, 200))} placeholder="Short reason" autoFocus className={`${FIELD} mt-2 h-10 text-[13.5px]`} />}
              </div>
            )}

            {total != null && (
              <div className="mt-3.5 pt-3 border-t border-[#F1F1EF] flex justify-between items-baseline text-[13.5px]">
                <span>Item total</span>
                <span className="tabular-nums">{total !== wasTotal && <span className="text-text-tertiary line-through mr-1.5 text-[12.5px]">NPR {fmt(wasTotal)}</span>}<b className="text-[16px]">NPR {fmt(total)}</b></span>
              </div>
            )}
            {error && <Note tone="err" icon="AlertCircle"><b>{error}</b></Note>}
          </div>
          <div className="flex gap-2.5 justify-end px-5 py-3.5 border-t border-[#E7E8E6] max-sm:[&>button]:flex-1">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="button" onClick={apply} disabled={!canApply} loading={saving} data-edit-line-apply>Apply</Button>
          </div>
        </>
      )}
    </ModalShell>
  );
};

export default EditLineSheet;
