import { NEPAL_TZ, nepalToday } from '../../utils/nepalTime';
import { LinkButton } from 'components/base/buttons/link-button';
import { friendlyError } from '../../utils/friendlyError';
import React, { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { createPortal } from 'react-dom';
import Icon from '../AppIcon';
import { RiPercentLine } from '@remixicon/react';
import { RowMenu } from './TableKit';
import { useIndustry } from '../../hooks/useIndustry';
import { wordBranch } from '../../utils/industryTerms';
import Button from './Button';
import CustomSelect from './CustomSelect';
import EditLineSheet from './EditLineSheet';
import { methodIcon, AmountInput, MethodMenu, QrCard, QrPresent, MENU_CARD, menuLeft } from './SplitPayment';
import { CONTROL, CONTROL_ERROR } from './control';
import { editCheckoutLine, fetchBookedPrices,
  fetchMembershipForBooking,
  fetchReferralRewardForBooking,
  fetchPendingReferralRewardsForBooking,
  resolveCustomerReferralReward,
  searchVouchersForPayment,
  fetchVouchersForBooking,
  fetchBookingById,
  getActivePackagesForCustomer,
  fetchBranchStaffUsers,
  getPaymentMethodQrs,
  fetchMemberDiscountContext,
  applyMemberDiscount,
  prefetchLineEditContext,
  fetchPayMoney,
} from '../../services/api';
import { memberDiscountFor, effectOf, defaultOn } from '../../services/memberDiscount';
import { nepalNow } from '../../utils/customerDirectory';
import { buildPaymentMethodTree } from '../../services/paymentMethods';
import { addTenderRow, removeTenderRow, updateTenderRow } from '../../utils/tenderRows';
import { useOrg } from '../../contexts/OrgContext';
import { useBranch } from '../../contexts/BranchContext';
import { pendingQrRows, qrSignature, isQrConfirmed } from '../../utils/paymentQr';
import BillActions, { BillInDialog } from './Bill/BillActions';
import { computeChange, quickCashOptions, buildReceiptText, receiptStatus, buildWhatsAppUrl, withNotRecorded, fmtNum } from '../../utils/checkoutReceipt';
import { useAuth } from '../../contexts/AuthContext';
import { MEMBERSHIP_ENABLED, CUSTOMER_REFERRALS_ENABLED, VOUCHER_ENABLED, PRODUCTS_ENABLED } from '../../lib/featureFlags';
import {
  allocateProductsFirst, dueState, isTreatmentOnly, treatmentOnlyEntered, treatmentOnlyOverflow, splitAcrossLines, lineTotal, parseStockError, friendlyCheckoutError, splitReferralVoucherId, UPDATED_NOTE, REOPEN_NOTE,
} from '../../services/checkoutAllocation';
import { useCheckoutProducts, ProductsBlock, BusyNotice } from './CheckoutProducts';
import Tooltip from 'components/ui/Tooltip';

import { Textarea } from 'components/base/textarea/textarea';
// Each booking once, and never `skipId` (the main booking). Rows without a bookingId are kept as they were.
const uniqueBookings = (list, skipId) => {
  const seen = new Set(skipId ? [skipId] : []);
  return list.filter((b) => { const id = b?.bookingId; if (id == null) return true; if (seen.has(id)) return false; seen.add(id); return true; });
};

// First immediately-selectable leaf value in the tree — a plain method, or a
// group's first sub-method (the group name itself isn't selectable once it has
// sub-methods). Used to seed the default tender payment mode.
function firstLeafValue(tree) {
  for (const item of tree) {
    if (!item.subMethods || item.subMethods.length === 0) return item.value;
    if (item.subMethods.length > 0) return item.subMethods[0].value;
  }
  return undefined;
}

function formatNPR(amount) {
  return `NPR ${Number(amount).toLocaleString('en-IN')}`;
}

const round2 = (n) => Math.round(Number(n) * 100) / 100;
// ZNLY-691: entered money NO booking can take (the pool minus what the primary and the whole-or-nothing extra bookings were given). ONE formula: it gates Collect and corrects the partial-error receipt.
const sumAmt = (ts) => ts.reduce((n, t) => n + t.amount, 0);
const unallocatedOf = (pool, a) => Math.max(0, round2(sumAmt(pool) - sumAmt(a.primaryTenders) - a.additionalAllocations.reduce((n, x) => n + sumAmt(x.tenders), 0)));

// Credit-type tender modes: they draw on a wallet/voucher/package rather than being
// a payment method staff pick from the org's configured list.
const CREDIT_MODES = ['Membership', 'ReferralWallet', 'VoucherWallet', 'ReferralVoucher', 'SessionPackage'];
const isCreditMode = (m) => CREDIT_MODES.includes(m);

// Small presentational pieces (module scope so they keep a stable identity across renders).
const Check = ({ on, disabled }) => (
  <span className={`w-[14px] h-[14px] rounded-[4px] border grid place-items-center flex-none ${on ? 'bg-accent-500 border-accent-500 text-white' : 'bg-white border-border-checkbox-default'} ${disabled ? 'opacity-70' : ''}`}>
    {on && <Icon name="Check" size={10} strokeWidth={3} />}
  </span>
);
const SectionLabel = ({ children, hint }) => (
  <div className="flex items-baseline justify-between text-caption-1-medium font-medium text-text-tertiary tracking-[.04em] uppercase mb-2">
    <span>{children}</span>{hint && <span className="normal-case tracking-normal font-normal">{hint}</span>}
  </div>
);
// The REST row of a split: the first non-credit row that has a method, while staff haven't typed in it.
// Its amount is always "total minus every other row" (see the sync effect in PaymentModal).
const restIndexOf = (rows, restOn) => {
  if (!restOn || rows.length < 2) return -1;
  return rows.findIndex((t) => t.paymentMode && !isCreditMode(t.paymentMode));
};

// Member discount line under a service (V22): on (gold, "Remove"), removed ("Add back"), a better member rate than the
// booking's own discount ("Use N% instead"), or a quiet "no discount on these services" for an active member.
const fmtN = (n) => Number(n || 0).toLocaleString('en-IN');
const StarDot = ({ muted = false }) => (
  <span className={`w-[18px] h-[18px] rounded-full grid place-items-center flex-none ${muted ? 'bg-background-secondary-default text-text-tertiary' : 'bg-warning/10 text-warning'}`}>
    <Icon name="Star" size={9} className="fill-current" strokeWidth={0} />
  </span>
);
const MemberLine = ({ st, onToggle }) => {
  if (!st?.md) return null;
  const { md, on } = st;
  if (md.kind === 'noRule') {
    return (
      <div className="flex items-center gap-2 min-h-[30px] pl-6 text-caption-1-medium text-text-tertiary" data-member-line="none">
        <StarDot muted />No {md.tierName} discount on {md.label} services
      </div>
    );
  }
  if (on && st.memberAmount > 0) {
    return (
      <div className="flex items-start gap-2 pl-6 py-1.5" data-member-line="on">
        <span className="mt-0.5"><StarDot /></span>
        <div className="flex-1 min-w-0">
          <div className="text-body-medium text-warning truncate">{md.tierName} · {md.pct}% off {md.label.toLowerCase()}</div>
          <div className="text-caption-1-medium text-text-tertiary">{md.capped ? `Capped at NPR ${fmtN(md.amount)} (already paid NPR ${fmtN(md.paid)})` : 'Added automatically'}</div>
        </div>
        <span className="text-body-medium text-warning tabular-nums whitespace-nowrap">−{fmtN(st.memberAmount)}</span>
        <LinkButton variant="secondary" size="xs" onClick={() => onToggle(false)} data-member-remove>Remove</LinkButton>
      </div>
    );
  }
  if (md.kind === 'better') {
    return (
      <div className="ml-6 mt-1 mb-1.5 flex items-center gap-2.5 rounded-lg border border-dashed border-warning/30 bg-warning/5 px-3 py-2" data-member-line="better">
        <Icon name="Star" size={11} className="fill-current text-warning flex-none" strokeWidth={0} />
        <span className="flex-1 min-w-0 text-caption-1-medium text-warning">{md.tierName} gets <b className="font-semibold">{md.pct}%</b> on {md.label.toLowerCase()}. Save the guest NPR {fmtN(md.extra)} more.</span>
        <Button variant="secondary" size="sm" onClick={() => onToggle(true)} data-member-use>Use {md.pct}% instead</Button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 min-h-[30px] pl-6 text-caption-1-medium text-text-tertiary" data-member-line="off">
      <StarDot muted /><span className="flex-1">Member discount removed</span>
      <LinkButton variant="primary" size="xs" onClick={() => onToggle(true)} data-member-addback>Add back {md.pct}%</LinkButton>
    </div>
  );
};

const CreditRow = ({ icon, title, sub, applied, onApply, onRemove, disabledText }) => (
  <div className="flex items-center gap-2.5 min-h-touch border-b border-separator-border last:border-b-0 py-1.5">
    <span className="w-7 h-7 rounded-[7px] border border-border-button-default bg-white grid place-items-center text-text-secondary flex-none"><Icon name={icon} size={15} strokeWidth={1.6} /></span>
    <span className="flex-1 min-w-0">
      <span className="block font-medium text-body-medium text-text-primary truncate">{title}</span>
      <span className="block text-caption-1-medium text-text-tertiary tabular-nums truncate">{sub}</span>
    </span>
    {disabledText ? (
      <span className="text-caption-1-medium text-text-tertiary text-right max-w-[110px] leading-tight">{disabledText}</span>
    ) : (
      <Button variant={applied ? 'ghost' : 'secondary'} size="sm" iconName={applied ? 'Check' : undefined} onClick={applied ? onRemove : onApply} className="flex-none">{applied ? 'Applied' : 'Apply'}</Button>
    )}
  </div>
);


// Pencil on a service row + the inline field it opens: that one service's price only.
const PriceEditPencil = ({ id, name, priceEdit, open, setOpen }) => {
  const e = priceEdit?.(id);
  return e ? <Button variant="ghost" size="sm" iconOnly iconName={open === id ? 'X' : 'Pencil'} onClick={() => setOpen(open === id ? null : id)} aria-label={open === id ? `Stop editing the price of ${name}` : `Edit the price of ${name}`} aria-pressed={open === id} data-edit-service-price /> : null;
};
const PriceEditRow = ({ id, name, priceEdit }) => {
  const e = priceEdit(id);
  const [v, setV] = useState(String(e?.value ?? ''));
  if (!e) return null;
  return (
    <div className="ml-6 mb-2 flex flex-wrap items-center gap-2" data-checkout-price-edit>
      <span className="text-caption-1-medium text-text-secondary whitespace-nowrap">Price (NPR)</span>
      <input type="number" min="0" value={v} onChange={(x) => setV(x.target.value)} aria-label={`Price of ${name} in NPR`} className={`${CONTROL} w-28!`} />
      <Button variant="primary" size="sm" className="whitespace-nowrap shrink-0" loading={e.busy} disabled={e.busy || v === '' || Number(v) === Number(e.value)} onClick={() => e.save(v)}>Save price</Button>
      {e.error && <span role="alert" className="basis-full text-caption-1-medium text-error">{e.error}</span>}
    </div>
  );
};

const PaymentModal = ({
  showBill = true, // false for a login that may not see customer details: no bill actions
  booking: bookingProp,
  additionalBookings: initialAdditional = [],
  addOnCandidates = null, // optional: every bundle-able booking; `additionalBookings` is then just the initially ticked subset
  onConfirm,
  onClose,
  onDiscountAll = null, // the whole-booking discount link: the form goes back to ONE discount for every service
  priceUndoRef = null, // ref the host's "Remove" calls: puts every raised line back to its booked price
  onRaisedLines = null, // (count) => void: how many lines on this bill have a raised price
  discountRowField = null, // (id) => node | null: the per-service discount field drawn under that checkout row
  onDiscountRow = null, // a service row's own "Add a discount" was opened: the booking's form switches to "a different discount per service"
  discountCloseRef = null, // optional ref object: Checkout puts a function in .current that hides its discount form (the form's Cancel button)
  onTickedChange = null, // optional (Set of ticked booking ids): lets the booking's Discount form list every ticked row
  priceEdit = null, // optional (bookingId) => { value, busy, error, save(v) } | null: the pencil on a service row, to change that one service's price
  discountHostRef = null, // optional: the booking's Discount form (all discount rules live there) is shown inside this Checkout, in the div this ref callback gets
  isSubmitting,
  dueHolderSuggestions = [],
  onAddClient = undefined, // ZNLY-327: walk-in with no client: opens the booking's Add client list (the host closes this modal)
  // ZNLY-233: true ONLY when the host's onConfirm goes through services/checkoutSubmit (so products on the bill are saved). Without it the
  // "Add a product" block is not offered, so a bill can never say "paid" while the product sale, stock and commission were dropped.
  savesProducts = false,
  // ZNLY-402 piece 5 (screen B): a 2+ service booking shows ONE list "This booking · N services": every service the same row (service · duration · staff · price),
  // ticked by default (untick = pay later), services still waiting for confirmation greyed + unticked. `waitingRows` = [{ bookingId, name, minutes, staff, price }].
  visitList = false,
  waitingRows = [],
  visitOrder = null,      // ids of the payable services in display order (the opened one is not always first)
  mainTicked = true,      // false only when NO service is ticked: nothing to collect
  headerNumber = '',      // the booking's ONE reference number (the first service's), so the header never changes when the paying service does
  onVisitToggle = null,   // (bookingId) => the host keeps the ticks; unticking the paying (main) service makes another ticked one the main
  hostReading = false,    // ZNLY-668 part 6: the host's panel read is in flight (or its inputs just changed): Collect is off, the amounts shown may be the old ones
  hostReadSeq,            // ZNLY-668 part 4: counts the host's finished re-reads; after a refusal Collect stays off until it moves (the host's amounts are fresh)
  readFailed = false,     // ZNLY-668 part 3: the host's re-read failed, so its lists may be missing services: Collect stays off until a retry works
  onRetryRead = null,
  onStale = null,         // ZNLY-668: Collect was refused because what this screen shows is out of date; the host re-reads the booking and its lists (checkout updates in place)
  lineEdit = null,        // ZNLY-615: { therapists, onSaved, onOpenBooking } turns on the pencil per service line (edit team member + price); null = no pencil
}) => {
  const { paymentMethods, orgName, multiServiceBookings } = useOrg();
  const { treatmentWord, treatmentWordLower } = useIndustry();
  const { branchName } = useBranch();
  const { profile } = useAuth();
  const userRole = profile?.role || 'staff';
  const canResolveReferralReward = ['manager', 'admin'].includes(userRole);
  const PAYMENT_TREE = useMemo(
    () => buildPaymentMethodTree(paymentMethods),
    [paymentMethods]
  );

  // Bundle-able bookings (related group services / earlier balances). Without an explicit
  // candidate list, the passed `additionalBookings` are the candidates, all ticked (the
  // behaviour every caller had before the Checkout dialog made them individually optional).
  // ZNLY-615: after a line edit the checkout shows the saved amounts at once, whatever host opened it (each host builds `booking` from its own list).
  // An overlay entry is only valid while the host still passes the amounts it had at save time; once the host re-reads, its newer data wins.
  const [lineOverlay, setLineOverlay] = useState({});
  const withOverlay = (b) => {
    const o = b && lineOverlay[b.bookingId];
    if (!o) return b;
    const hostFinal = Number(b.final_amount ?? b.finalAmount ?? 0);
    return hostFinal === o.from ? { ...b, ...o.fields, ...(b.amountDue != null ? { amountDue: o.fields.amountDue } : {}) } : b;
  };
  const [bookingRowInfo, setBookingRowInfo] = useState(null); // guest name/phone/therapist for the header + receipt (and the seller default)
  // A host that passes only the final amount (customer / report collect panels) still shows gross + its Discount line: base and discount come from the booking row read for the header.
  const booking = useMemo(() => {
    const b = withOverlay(bookingProp);
    const r = bookingRowInfo;
    if (b && r && r.id === b.bookingId && b.base_amount == null && b.baseAmount == null) {
      return { ...b, base_amount: Number(r.base_amount), discount_amount: Number(r.discount_amount), discountReason: r.discount_reason || '' };
    }
    return b;
  }, [bookingProp, lineOverlay, bookingRowInfo]); // eslint-disable-line react-hooks/exhaustive-deps
  // ZNLY-668: one row per booking, never the main one again: a booking listed twice was charged twice (one allocation per row).
  const candidates = useMemo(() => uniqueBookings(addOnCandidates || initialAdditional, booking?.bookingId).map(withOverlay), [addOnCandidates, initialAdditional, lineOverlay, booking?.bookingId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [bookedPrices, setBookedPrices] = useState({});
  const bookedKey = [booking, ...candidates].filter((b) => b?.bookingId).map((b) => `${b.bookingId}:${b.base_amount ?? b.baseAmount ?? ''}`).join(',');
  useEffect(() => {
    if (!bookedKey) return undefined;
    let live = true;
    Promise.resolve().then(() => fetchBookedPrices(bookedKey.split(',').map((k) => k.split(':')[0])))
      .then((m) => { if (live && m) setBookedPrices(m); }).catch(() => {}); // display only: without it a raised price just shows plain
    return () => { live = false; };
  }, [bookedKey]);
  const [showDiscount, setShowDiscount] = useState(false);
  if (discountCloseRef) discountCloseRef.current = () => setShowDiscount(false);
  const [priceOpen, setPriceOpen] = useState(null); // booking id whose price field is open
  const [rowDiscMode, setRowDiscMode] = useState(false); // true once staff picked "a different discount per service": only then does each row show its own Discount line
  const [discountAt, setDiscountAt] = useState(null);   // which service row the Discount form is shown under (the one form, one place at a time)
  const [checkedAddOns, setCheckedAddOns] = useState(() => new Set(initialAdditional.map((b) => b.bookingId)));
  useEffect(() => { onTickedChange?.(checkedAddOns); }, [checkedAddOns]); // eslint-disable-line react-hooks/exhaustive-deps
  // Visit mode: the host (BookingActionModal) owns the ticks of THIS booking's services, so a service that loads after this dialog
  // mounted still opens ticked (a mount-time Set would miss it). Earlier-balance rows keep the local Set.
  // ZNLY-668 part 5: an earlier balance that arrives after mount (the host's first read failed, then Retry worked) opens ticked like a normal open when the host ticks it;
  // a row already seen keeps staff's choice through every later refresh.
  const seenCandidatesRef = useRef(null);
  if (seenCandidatesRef.current === null) seenCandidatesRef.current = new Set(candidates.map((b) => b.bookingId));
  useEffect(() => {
    const fresh = candidates.filter((b) => !seenCandidatesRef.current.has(b.bookingId));
    if (!fresh.length) return;
    fresh.forEach((b) => seenCandidatesRef.current.add(b.bookingId));
    const ticked = fresh.filter((b) => initialAdditional.some((x) => x.bookingId === b.bookingId)).map((b) => b.bookingId);
    if (ticked.length) setCheckedAddOns((prev) => new Set([...prev, ...ticked]));
  }, [candidates, initialAdditional]); // eslint-disable-line react-hooks/exhaustive-deps
  const isVisitRow = (b) => visitList && (b.amountDue === undefined || b.amountDue === null);
  const hostTicked = useMemo(() => new Set(initialAdditional.map((b) => b.bookingId)), [initialAdditional]);
  const isOn = (b) => (isVisitRow(b) ? hostTicked.has(b.bookingId) : checkedAddOns.has(b.bookingId));
  const additionalBookings = useMemo(
    () => candidates.filter((b) => (visitList && (b.amountDue === undefined || b.amountDue === null) ? hostTicked.has(b.bookingId) : checkedAddOns.has(b.bookingId))),
    [candidates, checkedAddOns, hostTicked, visitList]
  );
  const hasPreviousDue = additionalBookings.length > 0;
  // Visit mode: the other services of THIS booking sit in the first list; only earlier balances stay under "Add to this payment".
  const visitCandidates = visitList ? candidates.filter((b) => b.amountDue === undefined || b.amountDue === null) : [];
  const otherCandidates = visitList ? candidates.filter((b) => !(b.amountDue === undefined || b.amountDue === null)) : candidates;
  const headerMenu = !!discountHostRef && (visitCandidates.length > 0 || otherCandidates.length > 0); // the table-header ⋮ (discount on all) when there is more than the one service

  // Remaining balance for any booking-like object — prefers a precomputed amountDue
  // (e.g. from getCustomerOutstandingBalance) and otherwise derives it from
  // final_amount minus whatever's already been paid, so a partially-paid bundled
  // booking is charged its true remainder, not its full original amount.
  const bookingRemaining = (b) => {
    if (b.amountDue !== undefined && b.amountDue !== null) return Number(b.amountDue);
    const already = Number(b.amountPaid ?? b.amount_paid ?? 0);
    const final = Number(b.final_amount ?? b.finalAmount ?? b.base_amount ?? b.baseAmount ?? 0);
    return Math.max(round2(final - already), 0);
  };

  // ── Member discount (V22) ─────────────────────────────────────────────────────────────────────
  // The tier's rate is previewed here for the main booking and every add-on (read fresh from the DB), and saved by
  // apply_member_discount() only when staff press Collect. `memberOn` is the staff choice per booking (Remove / Add back /
  // Use N% instead); `memberState[id].delta` is how much less that booking costs than its saved amounts.
  const mainBookingId = booking.bookingId || booking.id;
  const mainOff = visitList && mainTicked === false;
  const memberIds = useMemo(() => [mainBookingId, ...candidates.map((b) => b.bookingId)].filter(Boolean), [mainBookingId, candidates]);
  const memberIdsKey = memberIds.join(',');
  const [memberCtx, setMemberCtx] = useState(null);
  const [memberOn, setMemberOn] = useState({});
  const [memberTick, setMemberTick] = useState(0); // bumped after a line edit: the member context is read again (ZNLY-615)
  const memberSavedRef = useRef(new Set()); // bookings whose member change was already saved in this checkout
  const [staleSeq, setStaleSeq] = useState(null); // hostReadSeq at the last refusal for out-of-date data
  // ZNLY-691: only the booking panel passes hostReadSeq. Every other host re-reads inside onStale (an async function), so for them the modal counts that read
  // itself: it moves when onStale settles. Same behaviour for every host: Collect waits for the re-read, and a saved line-edit overlay is dropped after it.
  const [ownReadSeq, setOwnReadSeq] = useState(0);
  const [ownReadFailed, setOwnReadFailed] = useState(false); // the host's own re-read rejected: its amounts are NOT fresh, so the counter does not move and Collect stays off (Retry)
  const readSeq = hostReadSeq !== undefined ? hostReadSeq : (onStale ? ownReadSeq : undefined);
  const hostReadSeqRef = useRef(readSeq);
  hostReadSeqRef.current = readSeq;
  const hostBehind = staleSeq !== null && readSeq === staleSeq;
  // ZNLY-691: once the host has finished its re-read after a refusal, its amounts win: a saved line-edit overlay must not bring the old price back.
  useEffect(() => { if (staleSeq !== null && readSeq !== staleSeq) setLineOverlay({}); }, [readSeq, staleSeq]);
  const [memberStale, setMemberStale] = useState(null); // ZNLY-668 part 4: 'loading' / 'failed' after a refusal for out-of-date data, until the member context is read again
  const memberToday = useMemo(() => nepalNow().today, []);
  useEffect(() => {
    if (!MEMBERSHIP_ENABLED || !memberIds.length) return undefined;
    let cancelled = false;
    fetchMemberDiscountContext(memberIds).then(({ data }) => {
      if (cancelled) return;
      if (data) { setMemberCtx(data); setMemberStale(null); } else setMemberStale((v) => (v ? 'failed' : v));
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberIdsKey, memberTick]);
  const memberState = useMemo(() => {
    const out = {};
    memberIds.forEach((id) => {
      const ctx = memberCtx?.[id];
      const md = ctx ? memberDiscountFor({ booking: ctx.booking, membership: ctx.membership, today: memberToday }) : null;
      const on = memberOn[id] ?? defaultOn(md);
      out[id] = { md, on, ...effectOf(md, on) };
    });
    return out;
  }, [memberIds, memberCtx, memberOn, memberToday]);
  const memberDelta = (id) => memberState[id]?.delta || 0;
  const setMemberChoice = (id, on) => setMemberOn((m) => ({ ...m, [id]: on }));
  // What an add-on still owes after its member line.
  const bookingDue = (b) => Math.max(0, round2(bookingRemaining(b) - memberDelta(b.bookingId)));

  const finalAmount = Number(booking.final_amount ?? booking.finalAmount ?? 0);
  const alreadyPaid = round2(booking.amountPaid || booking.amount_paid || 0);
  const remaining = mainOff ? 0 : round2(Math.max(finalAmount - alreadyPaid - memberDelta(mainBookingId), 0));

  const additionalRemaining = round2(additionalBookings.reduce((s, b) => s + bookingDue(b), 0));
  // "Member saves NPR X" and the struck-through amount: only the bookings in this payment.
  const includedMemberIds = [...(mainOff ? [] : [mainBookingId]), ...additionalBookings.map((b) => b.bookingId)];
  const memberSavings = round2(includedMemberIds.reduce((s, id) => s + (memberState[id]?.memberAmount || 0), 0));
  const memberDeltaIncluded = round2(includedMemberIds.reduce((s, id) => s + (memberState[id]?.on ? Math.max(0, memberDelta(id)) : 0), 0));
  // Products at checkout (V26): paid first, in full; only the treatment can stay due. `treatmentDue` is what the bookings still owe.
  const productBranchId = booking.branchId || booking.branch_id;
  // ZNLY-234: products cannot be added to a closed-day booking or once today is closed at the branch (the server refuses both), so the button is not offered.
  // null = still checking: nothing is offered until we know.
  const [productsBlocked, setProductsBlocked] = useState(null);
  useEffect(() => {
    let live = true;
    if (!savesProducts || !mainBookingId || !productBranchId) { setProductsBlocked(null); return undefined; }
    (async () => {
      try {
        const today = nepalToday();
        const [{ data: b }, { data: r }] = await Promise.all([
          supabase.from('bookings').select('is_locked').eq('id', mainBookingId).maybeSingle(),
          supabase.from('daily_reports').select('id').eq('branch_id', productBranchId).eq('report_date', today).maybeSingle(),
        ]);
        if (live) setProductsBlocked(!!b?.is_locked || !!r);
      } catch (e) { if (live) setProductsBlocked(true); }
    })();
    return () => { live = false; };
  }, [savesProducts, mainBookingId, productBranchId]);
  const cp = useCheckoutProducts({
    enabled: PRODUCTS_ENABLED && savesProducts && productsBlocked === false && !!mainBookingId && !!productBranchId,
    branchId: productBranchId,
    customerId: bookingRowInfo?.customer_id || null,
    defaultSellerId: bookingRowInfo?.therapist?.id || bookingRowInfo?.therapist_id || null,
  });
  const productsTotal = cp.total;
  const treatmentDue = round2(remaining + additionalRemaining);
  const grandTotal = round2(treatmentDue + productsTotal);

  const [notes, setNotes] = useState('');
  // Customer gratuity — NOT part of the amount-due math at all (deliberately kept
  // out of tenders/entered/leftover/grandTotal), so it never interacts with the
  // OVERPAYMENT guard below. Logged as a separate, independent write
  // (booking_tips, migration-240) regardless of whether this payment goes through
  // the plain recordPayment() path or the atomic bundled recordGroupPayment RPC —
  // see BookingActionModal's handlePaymentConfirm.
  const [tip, setTip] = useState('');
  const [showTip, setShowTip] = useState(false);
  // Who actually received the tip — not necessarily the assigned therapist, a
  // guest may hand it to whichever staff member (service or support) they
  // interacted with (migration-242). Any active branch staff user, not just
  // therapists. Multiple staff can split one tip, each with their own
  // manually-entered amount — tipRecipients holds one row per recipient.
  const tipRecipientKeyRef = useRef(0);
  const nextTipRecipientKey = () => (tipRecipientKeyRef.current += 1);
  const [tipRecipients, setTipRecipients] = useState([{ key: 0, receivedBy: '', amount: '' }]);
  const [branchStaffOptions, setBranchStaffOptions] = useState([]);
  const [editLineId, setEditLineId] = useState(null); // ZNLY-615: the service line whose edit sheet is open
  // Re-read ONE saved line and show it at once (amounts, discount reason, who does it); see lineOverlay above.
  // `saved` = the amounts the edit RPC committed (shown at once, so a failed re-read can never leave the old amounts on screen);
  // a line whose re-read failed stays in lineStale and blocks Collect until a retry succeeds.
  const [lineStale, setLineStale] = useState({});
  const putOverlay = (id, f) => {
    const hostRow = [bookingProp, ...(addOnCandidates || initialAdditional)].find((x) => x?.bookingId === id) || {};
    setLineOverlay((m) => ({ ...m, [id]: {
      from: m[id]?.from ?? Number(hostRow.final_amount ?? hostRow.finalAmount ?? 0),
      fields: { base_amount: f.base, baseAmount: f.base, discount_amount: f.discount, discountAmount: f.discount,
        final_amount: f.final, finalAmount: f.final, discountReason: f.reason, amountPaid: f.paid, amountDue: Math.max(round2(f.final - f.paid), 0) },
    } }));
  };
  const refreshLine = async (id, saved = null) => {
    if (saved && saved.final_amount != null) {
      const paid = round2(Number(saved.already_paid || 0));
      putOverlay(id, { base: Number(saved.base_amount), discount: Number(saved.discount_amount), final: Number(saved.final_amount), paid, reason: Number(saved.discount_amount) > 0 ? 'Price edited' : '' });
    }
    setMemberOn((m) => { const { [id]: _drop, ...rest } = m; return rest; });
    setMemberCtx((c) => (c ? { ...c, [id]: undefined } : c)); // the old member saving must not show against the new price
    setMemberTick((n) => n + 1);
    setLineStale((m) => ({ ...m, [id]: 'loading' }));
    const { data: row } = await fetchBookingById(id).catch(() => ({ data: null }));
    if (!row) { setLineStale((m) => ({ ...m, [id]: 'failed' })); return; }
    const final = Number(row.final_amount); const paid = round2((row.payments || []).reduce((n, p) => n + Number(p.amount), 0));
    putOverlay(id, { base: Number(row.base_amount), discount: Number(row.discount_amount), final, paid, reason: row.discount_reason || '' });
    setLineStale((m) => { const { [id]: _d, ...rest } = m; return rest; });
    if (id === bookingProp.bookingId || id === bookingProp.id) setBookingRowInfo(row);
  };
  // A line can be edited until it is paid (a Completed one too, only through the sheet's own save): never paid, closed-day or cancelled.
  const canEditLine = (v) => !!lineEdit && userRole !== 'admin_viewer' && v?.paymentStatus !== 'paid' && !v?.isLocked && !['Cancelled', 'No Show'].includes(v?.status);
  // ZNLY-637: the sheet's one read (get_line_edit_context) is warmed in idle time for each line that shows a pencil, one request per line, so a tap reads it from memory.
  // A write (the save, a payment) drops it again, so the sheet never opens on old money. Changed lines cancel the pending warm-ups (last one wins).
  const lineRow = (id) => (id === mainBookingId ? booking : visitCandidates.find((x) => x.bookingId === id));
  const warmIds = [mainBookingId, ...visitCandidates.map((x) => x.bookingId)].filter((id) => canEditLine(lineRow(id))).join(',');
  useEffect(() => {
    if (!warmIds) return undefined;
    let live = true;
    const idle = (fn) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 300));
    (async () => { for (const id of warmIds.split(',')) { await new Promise(idle); if (!live) return; await prefetchLineEditContext(id); } })();
    return () => { live = false; };
  }, [warmIds]);
  const linePencil = (v) => (canEditLine(v) ? (
    <button type="button" aria-label={`Edit ${svcName(v)}`} data-edit-line-pencil
      onClick={(e) => { e.stopPropagation(); setEditLineId(v.bookingId); }} onKeyDown={(e) => e.stopPropagation()}
      className="w-7 h-7 max-md:w-9 max-md:h-9 grid place-items-center rounded-[7px] text-[#515152] hover:bg-[#F1F6F0] hover:text-primary flex-none"><Icon name="Pencil" size={14} /></button>
  ) : <span className="w-7 max-md:w-9 flex-none" aria-hidden="true" />);
  const [error, setError] = useState(null);
  const [paidElsewhere, setPaidElsewhere] = useState(false); // someone else collected this booking first: Collect is replaced by Close

  // Split payment — one or more tenders, always available (even when a previous
  // due is bundled in) so staff can pay across multiple methods or leave part
  // unpaid, rather than being forced into a single payment mode for everything.
  const [tenders, setTenders] = useState([{ amount: String(grandTotal || ''), paymentMode: firstLeafValue(PAYMENT_TREE) }]);
  const [dueHolderName, setDueHolderName] = useState(booking.dueHolderName || booking.due_holder_name || '');
  const [showSuggestions, setShowSuggestions] = useState(false);

  // --- membership wallet (Phase 3) ---
  // `memberships` SELECT RLS covers manager/admin/admin_viewer/staff
  // (migration-080, reopened to staff by migration-088) — every role sees the
  // exact same balance/status at checkout, no role branching needed here.
  const [membership, setMembership] = useState(null);
  const bookingId = booking.bookingId || booking.id;
  useEffect(() => {
    if (!MEMBERSHIP_ENABLED || !bookingId) return;
    let cancelled = false;
    (async () => {
      const { data } = await fetchMembershipForBooking(bookingId);
      if (!cancelled) setMembership(data || null);
    })();
    return () => { cancelled = true; };
  }, [bookingId]);

  // Branch staff roster for the "who received this tip" picker (migration-242) —
  // fetched lazily, only once the Tip field is actually opened.
  const branchId = booking.branchId || booking.branch_id;
  useEffect(() => {
    if (!showTip || !branchId || branchStaffOptions.length > 0) return;
    let cancelled = false;
    (async () => {
      const { data } = await fetchBranchStaffUsers(branchId);
      if (!cancelled) setBranchStaffOptions(data || []);
    })();
    return () => { cancelled = true; };
  }, [showTip, branchId, branchStaffOptions.length]);

  // Single-recipient case (the common path) keeps its one row's amount in sync
  // with the entered tip total automatically, so staff never has to re-type it
  // — matches pre-multi-recipient behavior exactly. Once a second row exists,
  // staff is entering manual per-recipient amounts, so auto-sync stops.
  useEffect(() => {
    if (tipRecipients.length !== 1) return;
    setTipRecipients(([row]) => [{ ...row, amount: tip }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tip]);

  const updateTipRecipient = (key, patch) =>
    setTipRecipients(prev => prev.map(r => (r.key === key ? { ...r, ...patch } : r)));
  const addTipRecipient = () =>
    setTipRecipients(prev => [...prev, { key: nextTipRecipientKey(), receivedBy: '', amount: '' }]);
  const removeTipRecipient = (key) =>
    setTipRecipients(prev => {
      const next = prev.filter(r => r.key !== key);
      return next.length === 1 ? [{ ...next[0], amount: tip }] : next;
    });

  const tipRecipientsTotal = useMemo(
    () => round2(tipRecipients.reduce((s, r) => s + (Number(r.amount) > 0 ? Number(r.amount) : 0), 0)),
    [tipRecipients]
  );

  // The Membership option is added to the mode selector only when there's a
  // wallet attached to this booking's customer AND the wallet still has balance.
  const membershipUsable = !!(membership && membership.balance > 0 && membership.status !== 'depleted');
  const membershipLeaf = membershipUsable
    ? { value: 'Membership', label: 'Membership' }
    : null;

  // Once the membership wallet loads, default the tender to it when the balance
  // fully covers the total due — otherwise staff have to notice the wallet card
  // and manually switch off Cash. Only fires while the tender is still untouched
  // (pristine), so it never overwrites a choice staff already made.
  useEffect(() => {
    if (!membershipUsable || membership.balance < grandTotal) return;
    const pristine = tenders.length === 1
      && tenders[0].paymentMode === firstLeafValue(PAYMENT_TREE)
      && tenders[0].amount === String(grandTotal || '');
    if (pristine) {
      setTenders([{ amount: String(grandTotal || ''), paymentMode: 'Membership' }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [membershipUsable, membership?.balance, grandTotal]);

  // How much of the Membership wallet is already committed by other tenders in
  // this submission. Used to cap each Membership tender input.
  const membershipCommitted = useMemo(() => {
    if (!membershipUsable) return 0;
    return round2(
      tenders.reduce((s, t) => s + (t.paymentMode === 'Membership' && Number(t.amount) > 0 ? Number(t.amount) : 0), 0)
    );
  }, [tenders, membershipUsable]);
  const walletRemaining = membershipUsable ? Math.max(0, round2(membership.balance - membershipCommitted)) : 0;

  // --- referral reward wallet + voucher (migration-070) ---
  const [referralReward, setReferralReward] = useState(null);
  useEffect(() => {
    if (!CUSTOMER_REFERRALS_ENABLED || !bookingId) return;
    let cancelled = false;
    (async () => {
      const { data } = await fetchReferralRewardForBooking(bookingId);
      if (!cancelled) setReferralReward(data || null);
    })();
    return () => { cancelled = true; };
  }, [bookingId]);

  const referralWalletUsable = referralReward && referralReward.walletBalance > 0;
  const referralWalletLeaf = referralWalletUsable
    ? { value: 'ReferralWallet', label: 'Referral Wallet' }
    : null;

  // Referral rewards are a bonus on top of normal payment — unlike Membership,
  // there's no auto-select default here; staff opt in explicitly (or leave the
  // reward untouched for the customer's next visit).
  const referralWalletCommitted = useMemo(() => {
    if (!referralWalletUsable) return 0;
    return round2(
      tenders.reduce((s, t) => s + (t.paymentMode === 'ReferralWallet' && Number(t.amount) > 0 ? Number(t.amount) : 0), 0)
    );
  }, [tenders, referralWalletUsable]);
  const referralWalletRemaining = referralWalletUsable
    ? Math.max(0, round2(referralReward.walletBalance - referralWalletCommitted))
    : 0;

  const appliedVoucherReferralIds = useMemo(
    () => tenders.filter(t => t.paymentMode === 'ReferralVoucher').map(t => t.referralId),
    [tenders]
  );
  const availableVouchers = useMemo(
    () => (referralReward?.vouchers || []).filter(v => !appliedVoucherReferralIds.includes(v.referralId)),
    [referralReward, appliedVoucherReferralIds]
  );

  const applyReferralVoucher = (voucher) => {
    setTenders(prev => [
      ...prev,
      { amount: String(voucher.value), paymentMode: 'ReferralVoucher', referralId: voucher.referralId, voucherLabel: voucher.label },
    ]);
  };

  // --- voucher wallet (migration-075/084/090) ---
  // A single "Voucher" payment method — no separate "search" entry, to avoid
  // two confusingly-similar dropdown options. This booking's own customer's
  // linked, non-expired vouchers (migration-082's optional p_customer_id at
  // issuance) are pooled into ONE combined balance — same UX as Membership/
  // Referral Wallet: staff picks "Voucher", types an amount, done
  // (record_voucher_wallet_payment_pooled draws it from those vouchers
  // server-side). A VoucherWallet tender with no voucherId is always treated
  // as this pooled draw at submit time. Picking a *specific* voucher (a
  // walk-in/gift voucher not linked to this customer) is still possible via
  // the "Use a specific voucher code" link inside the row, which reveals the
  // manual search box (t.manualSearch, a local UI-only flag) — once a voucher
  // is picked there, that tender carries a voucherId and is redeemed
  // individually via record_voucher_wallet_payment, same as before.
  const [customerVouchers, setCustomerVouchers] = useState([]);
  useEffect(() => {
    if (!VOUCHER_ENABLED || !bookingId) return;
    let cancelled = false;
    (async () => {
      const { data } = await fetchVouchersForBooking(bookingId);
      if (!cancelled) setCustomerVouchers(data || []);
    })();
    return () => { cancelled = true; };
  }, [bookingId]);

  const voucherPoolBalance = useMemo(
    () => round2(customerVouchers.reduce((s, v) => s + Number(v.remaining_balance || 0), 0)),
    [customerVouchers]
  );
  const voucherPoolUsable = voucherPoolBalance > 0;
  const voucherLeaf = VOUCHER_ENABLED ? { value: 'VoucherWallet', label: 'Voucher' } : null;

  const voucherPoolCommitted = useMemo(() => {
    if (!voucherPoolUsable) return 0;
    return round2(
      tenders.reduce((s, t) => s + (t.paymentMode === 'VoucherWallet' && !t.voucherId && Number(t.amount) > 0 ? Number(t.amount) : 0), 0)
    );
  }, [tenders, voucherPoolUsable]);

  const voucherWalletCommittedByVoucher = useMemo(() => {
    const map = new Map();
    tenders.forEach((t) => {
      if (t.paymentMode === 'VoucherWallet' && t.voucherId && Number(t.amount) > 0) {
        map.set(t.voucherId, round2((map.get(t.voucherId) || 0) + Number(t.amount)));
      }
    });
    return map;
  }, [tenders]);

  // One entry per distinct voucher referenced by any tender (all tenders for
  // the same voucherId carry the same voucherRemainingBalance, set when it
  // was picked) — used to validate committed amounts against each voucher's
  // own balance in handleSubmit.
  const appliedVoucherBalances = useMemo(() => {
    const map = new Map();
    tenders.forEach((t) => {
      if (t.paymentMode === 'VoucherWallet' && t.voucherId && !map.has(t.voucherId)) {
        map.set(t.voucherId, { code: t.voucherLabel, remainingBalance: t.voucherRemainingBalance });
      }
    });
    return Array.from(map.entries()).map(([voucherId, v]) => ({ voucherId, ...v }));
  }, [tenders]);

  // --- session packages (migration-141) ---
  // Prepaid session bundles for a specific service — "Redeem 1 Session" always
  // settles this booking's ENTIRE own remaining balance (never a partial or a
  // bundled additional booking): the session's value was already collected when
  // the package was purchased, so recordPayment computes the redemption's
  // payments.amount server-side as this bookingId's own `remaining` minus any
  // other NPR tenders. To keep that invariant intact through the client-side
  // waterfall allocator below (which otherwise could spill a partial tender's
  // dollar value onto a bundled additional booking), redeeming a package always
  // REPLACES the entire tenders array with a single full-covering tender — same
  // "replace, don't append" approach as the Membership auto-fill effect above —
  // rather than being added alongside other tenders.
  const [customerPackages, setCustomerPackages] = useState([]);
  useEffect(() => {
    if (!bookingId) return;
    let cancelled = false;
    (async () => {
      const { data: bookingRow } = await fetchBookingById(bookingId);
      if (cancelled || !bookingRow) return;
      setBookingRowInfo(bookingRow);
      const { data } = await getActivePackagesForCustomer(
        bookingRow.customer_id,
        bookingRow.customer_phone,
        bookingRow.service_id
      );
      if (!cancelled) setCustomerPackages(data || []);
    })();
    return () => { cancelled = true; };
  }, [bookingId]);

  const packagesUsable = customerPackages.length > 0;

  // Deliberately NOT in any extraLeaf array — a SessionPackage tender always
  // needs a specific packageId, and picking it from the raw payment-method
  // dropdown proved confusing to staff (buried among Cash/Card/etc.). The
  // package card's own "Claim" button is the single entry point instead —
  // same reasoning as ReferralVoucher (also never in extraLeaf): the only
  // way to create either tender type is its own card's action button
  // (applyReferralVoucher / redeemPackage below), which sets every required
  // field at once.
  const selectedPackageTender = tenders.find((t) => t.paymentMode === 'SessionPackage') || null;

  const redeemPackage = (pkg) => {
    setTenders([{
      amount: String(remaining),
      paymentMode: 'SessionPackage',
      packageId: pkg.packageId,
      packageLabel: pkg.packageName,
    }]);
  };

  const undoPackage = () => {
    setTenders([{ amount: String(grandTotal || ''), paymentMode: firstLeafValue(PAYMENT_TREE) }]);
  };

  // --- pending self-service referral reward this customer earned as a referrer
  // (migration-072's "requires_manual_reward" — the customer flow never
  // auto-credits a self-service referral, so we prompt staff here at their
  // next checkout instead of relying on someone reopening the referred
  // customer's own booking). Always credited as wallet — see migration-076. ---
  const [pendingReferralRewards, setPendingReferralRewards] = useState([]);
  const [rewardAmount, setRewardAmount] = useState('');
  const [rewardSubmitting, setRewardSubmitting] = useState(false);
  const [rewardError, setRewardError] = useState(null);

  useEffect(() => {
    if (!CUSTOMER_REFERRALS_ENABLED || !bookingId) return;
    let cancelled = false;
    (async () => {
      const { data } = await fetchPendingReferralRewardsForBooking(bookingId);
      if (!cancelled) setPendingReferralRewards(data || []);
    })();
    return () => { cancelled = true; };
  }, [bookingId]);

  const activePendingReward = pendingReferralRewards[0] || null;

  useEffect(() => {
    setRewardAmount('');
    setRewardError(null);
  }, [activePendingReward?.referralId]);

  const handleResolveReferralReward = async () => {
    if (!activePendingReward?.referralId) return;
    setRewardSubmitting(true);
    setRewardError(null);
    try {
      const { error } = await resolveCustomerReferralReward({
        referralId: activePendingReward.referralId,
        rewardType: 'wallet',
        rewardAmount: rewardAmount ? Number(rewardAmount) : null,
        rewardCatalogId: null,
      });
      if (error) {
        setRewardError(friendlyError(error, 'Failed to save reward. Please try again.'));
        return;
      }
      setPendingReferralRewards(prev => prev.filter(r => r.referralId !== activePendingReward.referralId));
    } catch (err) {
      setRewardError(friendlyError(err, 'Failed to save reward. Please try again.'));
    } finally {
      setRewardSubmitting(false);
    }
  };

  // Blocks final payment only when the reward is actually resolvable here (staff
  // without manager/admin rights can't call resolve_customer_referral_reward at
  // all, so they aren't blocked — the reward just waits for a manager/admin).
  const referralRewardBlocksPayment = !!activePendingReward && canResolveReferralReward;

  const entered = useMemo(
    () => round2(tenders.reduce((s, t) => s + (Number(t.amount) > 0 ? Number(t.amount) : 0), 0)),
    [tenders]
  );
  const leftover = round2(Math.max(grandTotal - entered, 0));

  const filteredSuggestions = useMemo(() => {
    const q = dueHolderName.trim().toLowerCase();
    return dueHolderSuggestions
      .filter(n => n && n.toLowerCase().includes(q) && n.toLowerCase() !== q)
      .slice(0, 6);
  }, [dueHolderName, dueHolderSuggestions]);

  const updateTender = (i, patch) => updateTenderRow(setTenders, i, patch);
  const addTender = () => addTenderRow(setTenders, { amount: '', paymentMode: firstLeafValue(PAYMENT_TREE) });
  const removeTender = (i) => removeTenderRow(setTenders, i);

  // Waterfall-allocate the entered tenders: the primary booking first (up to its
  // own remaining — this is the only place a partial "leave as due" applies), then
  // each additional/previous-due booking in listed order, fully or not at all —
  // an additional booking is never left partially paid, it's either fully covered
  // by what's left in the pool or skipped (stays untouched, still fully due).
  const allocateTenders = (cleanedTenders) => {
    const pool = cleanedTenders.map(t => ({ ...t }));
    let idx = 0;
    const poolRemaining = () => round2(pool.slice(idx).reduce((s, t) => s + t.amount, 0));
    const take = (target) => {
      const consumed = [];
      let needed = target;
      while (needed > 0.001 && idx < pool.length) {
        const t = pool[idx];
        const amt = Math.min(t.amount, needed);
        if (amt > 0) {
          consumed.push({
            amount: round2(amt),
            paymentMode: t.paymentMode,
            ...(t.paymentMode === 'ReferralVoucher' ? { referralId: t.referralId } : {}),
            ...(t.paymentMode === 'VoucherWallet' ? { voucherId: t.voucherId } : {}),
            ...(t.paymentMode === 'SessionPackage' ? { packageId: t.packageId } : {}),
          });
          t.amount = round2(t.amount - amt);
          needed = round2(needed - amt);
        }
        if (t.amount <= 0.001) idx++;
      }
      return consumed;
    };

    const primaryTenders = take(remaining);
    const additionalAllocations = [];
    // Bundled bookings the pool couldn't cover — either the staff deliberately
    // under-tendered (leftover > 0, expected) or, if leftover is 0, the pool
    // still fell short of covering everything (an inconsistency that must
    // block submission rather than silently drop the booking — see
    // BK-20260913-0037, where a bundled Jacuzzi payment vanished unnoticed).
    const skippedBookings = [];
    for (const pb of additionalBookings) {
      const need = bookingDue(pb);
      if (poolRemaining() + 0.001 >= need) {
        additionalAllocations.push({ bookingId: pb.bookingId, bookingNumber: pb.bookingNumber, tenders: take(need) });
      } else {
        skippedBookings.push({ bookingId: pb.bookingId, bookingNumber: pb.bookingNumber, need });
      }
    }
    return { primaryTenders, additionalAllocations, skippedBookings };
  };

  const cleanedTendersPreview = useMemo(() => tenders
    .filter(t => Number(t.amount) > 0)
    .filter(t => t.paymentMode !== 'SessionPackage' || !!t.packageId)
    .map(t => ({ amount: round2(t.amount), paymentMode: t.paymentMode })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tenders]);

  // Live preview so staff see which bundled bookings would be left unpaid
  // BEFORE submitting, instead of finding out after the fact.
  const allocationPreview = useMemo(
    () => { const a = allocateTenders(allocateProductsFirst(cleanedTendersPreview, productsTotal).treatment); return { skipped: a.skippedBookings, unallocated: unallocatedOf(allocateProductsFirst(cleanedTendersPreview, productsTotal).treatment, a) }; },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cleanedTendersPreview, remaining, additionalBookings, productsTotal]
  );
  const skippedBookingsPreview = allocationPreview.skipped;
  const unallocatedPreview = allocationPreview.unallocated;
  const unallocatedNote = unallocatedPreview > 0.001
    ? `NPR ${fmtNum(unallocatedPreview)} can't go on ${skippedBookingsPreview.length ? skippedBookingsPreview.map((x) => x.bookingNumber || x.bookingId).join(', ') : 'any booking'} (a bundled booking can't be part-paid). Lower the amounts by NPR ${fmtNum(unallocatedPreview)}, or enter the full NPR ${fmtNum(grandTotal)}.`
    : '';

  // Member discount (V22): the changes still to save at Collect, and saving them (then re-checking the amounts against what
  // this screen shows). Returns an error message, or null when everything matches.
  const memberPendingChanges = includedMemberIds
    .map((id) => ({ id, action: memberState[id]?.action }))
    .filter((c) => c.action && !memberSavedRef.current.has(c.id));
  const memberOnly = grandTotal <= 0.001 && memberPendingChanges.length > 0; // the member discount leaves nothing to collect
  const staleNote = onStale ? UPDATED_NOTE : REOPEN_NOTE; // ZNLY-668: say what really happens next after a refusal for out-of-date data
  // ZNLY-668 part 4: THE one path for every refusal for out-of-date data (the amounts after a member save, a service listed twice, a payment the server refused).
  // The member saving shown here was worked out against old amounts, so forget it (and which bookings were saved), read it again, and ask the host to re-read;
  // Collect stays off until both are fresh.
  const refreshStale = () => {
    attemptKeyRef.current = null; // ZNLY-691: the price moved, so the next Pay is a NEW attempt (new keys) against the stored balance, which already holds whatever was saved; an old key would be a replay of an old price
    memberSavedRef.current.clear();
    if (hostReadSeqRef.current !== undefined) setStaleSeq(hostReadSeqRef.current); // the latest value, not this render's (a read may have finished while the submit ran)
    if (MEMBERSHIP_ENABLED && memberIds.length) {
      setMemberCtx((c) => (c ? Object.fromEntries(memberIds.map((id) => [id, undefined])) : c));
      setMemberStale('loading');
      setMemberTick((n) => n + 1);
    }
    // The service line shows base/discount from the booking row read once for the header: read it again so the line shows the new price too (one read, the main booking).
    if (bookingId) fetchBookingById(bookingId).then(({ data }) => { if (data) setBookingRowInfo(data); }).catch(() => {});
    if (hostReadSeq !== undefined) onStale?.();
    else if (onStale) { // a host re-read counts only when it SUCCEEDED (it rejects when the read failed or a booking is missing): never advance on stale data or drop the saved line edit
      Promise.resolve().then(() => onStale()).then(() => { setOwnReadFailed(false); setOwnReadSeq((n) => n + 1); }, () => setOwnReadFailed(true));
    }
  };
  // Returns { error, finals }: `error` is a message or null; `finals` = the server's final_amount, ONLY for the bookings whose member discount was saved
  // in this call (ZNLY-691). Every other booking keeps the price staff SAW as its expected_final: a re-read price is not one they saw. Returned (not kept
  // in a ref), so no early return can leave a snapshot behind for the next attempt.
  const saveMemberChanges = async () => {
    if (!memberPendingChanges.length) return { error: null, finals: {} };
    const savedNow = new Set(memberPendingChanges.map((c) => c.id));
    for (const c of memberPendingChanges) {
      const { error: mdError } = await applyMemberDiscount({ bookingId: c.id, remove: c.action === 'remove' });
      if (mdError) return { error: `Member discount not saved: ${mdError.message}. Nothing was paid.`, finals: {} };
      memberSavedRef.current.add(c.id);
    }
    const { data: fresh, error: freshError } = await fetchMemberDiscountContext(includedMemberIds);
    if (freshError || !fresh) return { error: 'Could not re-check the amounts after the member discount. Nothing was paid; close checkout and open it again.', finals: {} };
    const finals = Object.fromEntries(Object.entries(fresh).filter(([id, v]) => savedNow.has(id) && v?.booking?.finalAmount != null).map(([id, v]) => [id, round2(Number(v.booking.finalAmount))]));
    const expected = [[mainBookingId, remaining], ...additionalBookings.map((b) => [b.bookingId, bookingDue(b)])];
    const off = expected.filter(([id, due]) => {
      const f = fresh[id]?.booking;
      return !f || Math.abs(Math.max(0, round2(f.finalAmount - f.amountPaid)) - due) > 0.01;
    });
    if (off.length) {
      refreshStale(); // the amounts below re-read now
    }
    return { error: off.length ? `The amount due changed while saving the member discount. Nothing was paid. ${staleNote}` : null, finals };
  };

  const handleSubmit = async () => {
    if (memberOnly) {
      const { error: memberError } = await saveMemberChanges();
      if (memberError) { setError(memberError); return; }
      setReceipt({ ...buildReceipt([], 0, []), tenders: [], total: 0, leftover: 0, walletAfter: [], memberOnly: true });
      return;
    }
    if (referralRewardBlocksPayment) {
      setError('Apply this customer\'s referral wallet reward before completing payment.');
      return;
    }
    if (tenders.some((t) => !t.paymentMode)) {
      setError('Choose a payment method for every row.');
      return;
    }
    if (entered <= 0 && leftover <= 0) {
      setError('Enter a payment amount.');
      return;
    }
    if (entered > grandTotal) {
      setError(`Entered amount (${formatNPR(entered)}) exceeds the total due (${formatNPR(grandTotal)}).`);
      return;
    }
    if (walkInNoClient && leftover > 0) {
      setError('A walk-in with no client has to pay in full. Collect the whole amount, or add a client to leave a balance.');
      return;
    }
    if (leftover > 0 && !dueHolderName.trim()) {
      setError('Enter who the remaining due is under before leaving a balance unpaid.');
      return;
    }
    if (membershipUsable && membershipCommitted > membership.balance) {
      setError(`Membership tenders total ${formatNPR(membershipCommitted)} but the wallet balance is only ${formatNPR(membership.balance)}.`);
      return;
    }
    if (referralWalletUsable && referralWalletCommitted > referralReward.walletBalance) {
      setError(`Referral wallet tenders total ${formatNPR(referralWalletCommitted)} but the balance is only ${formatNPR(referralReward.walletBalance)}.`);
      return;
    }
    if (voucherPoolUsable && voucherPoolCommitted > voucherPoolBalance) {
      setError(`Voucher tenders total ${formatNPR(voucherPoolCommitted)} but the voucher balance is only ${formatNPR(voucherPoolBalance)}.`);
      return;
    }
    for (const v of appliedVoucherBalances) {
      const committed = voucherWalletCommittedByVoucher.get(v.voucherId) || 0;
      if (committed > v.remainingBalance) {
        setError(`Voucher ${v.code} tenders total ${formatNPR(committed)} but its remaining balance is only ${formatNPR(v.remainingBalance)}.`);
        return;
      }
    }
    if (showTip && Number(tip) > 0) {
      if (tipRecipients.some(r => !r.receivedBy || !(Number(r.amount) > 0))) {
        setError('Select who received the tip and enter an amount for every recipient.');
        return;
      }
      if (Math.abs(tipRecipientsTotal - round2(Number(tip))) > 0.001) {
        setError(`Tip recipient amounts (${formatNPR(tipRecipientsTotal)}) must add up to the tip total (${formatNPR(tip)}).`);
        return;
      }
    }
    setError(null);
    const cleanedTenders = tenders
      .filter(t => Number(t.amount) > 0)
      .filter(t => t.paymentMode !== 'SessionPackage' || !!t.packageId)
      .map(t => ({
        amount: round2(t.amount),
        paymentMode: t.paymentMode,
        ...(t.paymentMode === 'ReferralVoucher' ? { referralId: t.referralId } : {}),
        ...(t.paymentMode === 'VoucherWallet' ? { voucherId: t.voucherId } : {}),
        ...(t.paymentMode === 'SessionPackage' ? { packageId: t.packageId } : {}),
      }));
    // Products are paid first, in full, by money methods; vouchers and packages pay the treatment only (the server enforces the same).
    const productSplit = allocateProductsFirst(cleanedTenders, productsTotal);
    if (productSplit.shortfall > 0.001) {
      setError(`Products come to ${formatNPR(productsTotal)} and are paid in full today. Cash, card, wallets and the membership wallet cover ${formatNPR(round2(productsTotal - productSplit.shortfall))}; vouchers and packages pay the ${treatmentWordLower} only.`);
      return;
    }
    if (treatmentOnlyOverflow(cleanedTenders, treatmentDue) > 0.001) {
      setError(`Vouchers and packages pay the treatment only (${formatNPR(treatmentDue)}); reduce them or use another method for the rest.`);
      return;
    }
    const { primaryTenders, additionalAllocations, skippedBookings } = allocateTenders(productSplit.treatment);
    const paidIds = [...(mainOff ? [] : [mainBookingId]), ...additionalAllocations.map((x) => x.bookingId)];
    if (new Set(paidIds).size !== paidIds.length) { // ZNLY-668: never two payments to one booking in one Collect
      setError(`This payment listed a service twice. Nothing was paid. ${staleNote}`);
      refreshStale();
      return;
    }
    if (splitReferralVoucherId([primaryTenders, ...additionalAllocations.map((a) => a.tenders)])) { // ZNLY-691: a voucher is redeemed whole on one booking; never start a payment that would only half go through
      setError('A referral voucher pays one booking in full and cannot be split across two. Pay the other booking with another method. Nothing was paid.');
      return;
    }
    // Safety net: nothing should be left unallocated when the staff entered
    // the full amount due. If it happens anyway (stale balance, rounding),
    // block rather than silently drop a bundled booking's payment.
    if (unallocatedOf(productSplit.treatment, { primaryTenders, additionalAllocations }) > 0.001) { // the same gate as Collect's: money no booking can take is never collected
      setError(unallocatedNote || 'Part of the entered amount cannot go on any booking. Lower the amounts and try again.');
      return;
    }
    if (skippedBookings.length > 0 && leftover <= 0.001) {
      setError(`Could not allocate payment to: ${skippedBookings.map(s => s.bookingNumber || s.bookingId).join(', ')}. Please re-check the entered amounts and try again.`);
      return;
    }
    const tipAmount = Number(tip) > 0 ? round2(Number(tip)) : 0;
    const tipSplits = tipAmount > 0
      ? tipRecipients.map(r => ({ receivedBy: r.receivedBy, amount: round2(Number(r.amount)) }))
      : [];

    // Member discount (V22): save each booking's member change first, then re-read the amounts and make sure they are what
    // this screen shows. If either step fails, nothing is paid.
    const { error: memberError, finals: memberFinals } = await saveMemberChanges();
    if (memberError) { setError(memberError); return; }

    // ZNLY-691: the price this screen last had from the server (the member save's answer, else the host's read / the line edit's answer), per booking
    // being paid. The server refuses the payment if the booking's final_amount is now different (PRICE_CHANGED, nothing written).
    const shownFinal = (b) => { const f = b?.final_amount ?? b?.finalAmount; return f == null || f === '' || !Number.isFinite(Number(f)) ? undefined : round2(Number(f)); };
    const expectedFinals = {};
    paidIds.forEach((id) => { const f = memberFinals[id] ?? shownFinal(id === mainBookingId ? booking : additionalBookings.find((b) => b.bookingId === id)); if (f !== undefined) expectedFinals[id] = f; });
    if (!attemptKeyRef.current) attemptKeyRef.current = crypto.randomUUID();
    // what the receipt's `leftover` already counts as still to pay on the main booking, so a booking that was NOT saved is not counted twice (its current balance replaces it)
    const shortfalls = { [mainBookingId]: Math.max(0, round2(remaining - primaryTenders.reduce((n, t) => n + t.amount, 0))) };
    const result = await onConfirm({
      idempotencyKey: attemptKeyRef.current,
      expectedFinals,
      tenders: primaryTenders,
      additionalAllocations,
      dueHolderName: leftover > 0 ? dueHolderName.trim() : '',
      notes,
      tipAmount,
      tipSplits,
      // V26: with products the whole checkout is ONE database call (products + treatment); `productTenders` is what the screen
      // allocated to the products, and the server re-derives it from the tender order.
      products: cp.count > 0 ? cp.payloadLines : [],
      productTenders: productSplit.product.map((x) => ({ amount: x.amount, paymentMode: x.paymentMode })),
    });
    if (result?.error) {
      const stock = parseStockError(result.error);
      if (stock) { cp.markBusy(stock.variantId, stock.left, stock.message); setError(null); return; }
      console.error('[Checkout] payment failed:', result.error);
      const savedPart = Number(result.error.saved) || 0;
      const unconfirmedPart = Number(result.error.unconfirmed) || 0; // ZNLY-691: a membership debit whose answer was lost: shown as unconfirmed, never as "not recorded"
      if (savedPart > 0 || unconfirmedPart > 0) { // ZNLY-691: some tenders were recorded before one was refused: say so, with what was NOT recorded and the balance now
        const asked = round2(primaryTenders.reduce((n, t) => n + t.amount, 0));
        const notRecorded = [
          ...(round2(asked - savedPart - unconfirmedPart) > 0 ? [{ bookingId: mainBookingId, bookingNumber, reason: friendlyCheckoutError(result.error, { refreshes: !!onStale }).message, amount: round2(asked - savedPart - unconfirmedPart) }] : []),
          ...(unconfirmedPart > 0 ? [{ bookingId: mainBookingId, bookingNumber, unconfirmed: true, amount: unconfirmedPart }] : []),
          ...additionalAllocations.map((a) => ({ bookingId: a.bookingId, bookingNumber: a.bookingNumber || a.bookingId, reason: 'not attempted', amount: round2(a.tenders.reduce((n, t) => n + t.amount, 0)) })),
        ];
        let dues = null;
        try { const m = await fetchPayMoney(notRecorded.map((f) => f.bookingId), { strict: true }); dues = Object.fromEntries(Object.entries(m).map(([id, v]) => [id, v.amountDue])); } catch { dues = null; }
        const unallocated = unallocatedOf(productSplit.treatment, { primaryTenders, additionalAllocations }); // never counted as paid, still to pay
        // the tip was NOT written (the payment failed before it): say so instead of "recorded separately"
        setReceipt(withNotRecorded({ ...buildReceipt(cleanedTenders, tipAmount, tipSplits, { split: productSplit }), tipNote: tipAmount > 0 ? 'Tip not recorded. Add it again once the payment is complete.' : null }, notRecorded, dues, shortfalls, unallocated));
        refreshStale();
        return;
      }
      const friendly = friendlyCheckoutError(result.error, { refreshes: !!onStale });
      setError(friendly.message);
      if (friendly.alreadyPaid) setPaidElsewhere(true);
      if (friendly.stale) refreshStale(); // ZNLY-668: the panel re-reads, so this checkout shows the live services and amounts
      return;
    }
    // The receipt is built from what the SERVER saved (sales, stock, tenders), never from the cart on screen.
    const notRecorded = Array.isArray(result?.notRecorded) ? result.notRecorded : []; // ZNLY-691: bundled bookings that were NOT saved; the screen must say so
    const built = { ...buildReceipt(cleanedTenders, tipAmount, tipSplits, { split: productSplit, sales: result?.data?.sales || null, productsTotal: result?.data?.productsTotal, productPayments: result?.data?.productPayments || null }), tipNote: result?.tipNote || null };
    // The balance quoted for the bookings NOT saved is read now (their price may have moved: the refused amount is not the balance). A failed read says so.
    let dues = null;
    if (notRecorded.length) { try { const m = await fetchPayMoney(notRecorded.map((f) => f.bookingId), { strict: true }); dues = Object.fromEntries(Object.entries(m).map(([id, v]) => [id, v.amountDue])); } catch { dues = null; } }
    setReceipt(notRecorded.length ? withNotRecorded(built, notRecorded, dues, shortfalls) : built);
  };

  // ───────────────────────── Checkout UI state (no money logic below this line) ─────────────────────────
  const [viewingBill, setViewingBill] = useState(false); // the success screen shows the bill inside this dialog (Back returns)
  const [receipt, setReceipt] = useState(null); // snapshot shown by the success state
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (cp.count > 0) setTouched(true); }, [cp.count]);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmPay, setConfirmPay] = useState(false); // "Collect NPR X by <method>?" check before the payment is saved
  const [showNotes, setShowNotes] = useState(false);
  const [showVoucherSearch, setShowVoucherSearch] = useState(false);
  const [restOn, setRestOn] = useState(true); // false once staff type into the REST row themselves
  const [leaveDue, setLeaveDue] = useState(false); // the "Leave as due" choice for an uncovered gap
  const [menu, setMenu] = useState(null); // { idx, rect } — the open per-row method menu
  const [pendingOpen, setPendingOpen] = useState(null); // row index whose menu should open once it has rendered
  const methodBtnRefs = useRef({});
  const listRef = useRef(null);
  const [fade, setFade] = useState({ top: false, bottom: false });
  // The last fade we pushed into state. measureFade runs after EVERY commit (layout effect, no deps), so it must not
  // call setFade when nothing changed: even a same-value setState is queued as a sync update whenever the fiber has
  // other pending work, and while a lower-priority update (the REST-row sync below) is pending it is never eagerly
  // bailed out. Each such sync render re-runs this effect, the pending update never gets its turn, and React throws
  // "Maximum update depth exceeded" (ZNLY-228: typing quickly into a split row).
  const fadeRef = useRef(fade);
  const measureFade = () => {
    const el = listRef.current;
    if (!el) return;
    const top = el.scrollTop > 2;
    const bottom = el.scrollHeight - el.clientHeight - el.scrollTop > 2;
    if (fadeRef.current.top === top && fadeRef.current.bottom === bottom) return;
    fadeRef.current = { top, bottom };
    setFade(fadeRef.current);
  };
  useLayoutEffect(measureFade);
  useEffect(() => { window.addEventListener('resize', measureFade); return () => window.removeEventListener('resize', measureFade); }, []);
  const [activeIdx, setActiveIdx] = useState(null);
  const [popover, setPopover] = useState(null); // { kind: 'sub' | 'more', value?, rect }
  const dialogRef = useRef(null);
  const firstAmountRef = useRef(null);
  const submittingRef = useRef(false);
  const attemptKeyRef = useRef(null); // ZNLY-206: one key per checkout attempt, so a retry after a dropped connection cannot pay twice

  const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
  // { was, now } when this service's own price moved (price edit, or a discount on it alone): drawn as a crossed-out price on its row.
  // A discount on all services stays as the one "Discount (all services)" line below.
  const reasonOf = (b) => b.discountReason || b.discount_reason || '';
  const discountOnAll = () => {
    if (rowDiscMode || !visitList) return false;
    const lines = [...(mainOff ? [] : [booking]), ...visitCandidates.filter(isOn)].filter((b) => reasonOf(b) !== 'Price edited');
    return lines.length > 1 && lines.every((b) => Number(b.discount_amount ?? b.discountAmount ?? 0) > 0);
  };
  const priceMove = (b, id) => {
    const base = Number(b.base_amount ?? b.baseAmount ?? 0);
    const disc = Number(b.discount_amount ?? b.discountAmount ?? 0);
    if (!(base > 0) || memberDelta(id) !== 0 || memberState[id]?.md?.kind === 'saved') return null;
    // `discounted`: the discount is inside this crossed-out price, so it stays out of the discount lines. A raise under a discount on all is still shown.
    if (disc > 0 && (reasonOf(b) === 'Price edited' || !discountOnAll())) return { was: base, now: round2(base - disc), discounted: true };
    const e = bookedPrices[id];
    return e && e.base === base && e.booked !== base ? { was: e.booked, now: base } : null;
  };
  // A raise is not a discount (the base itself went up), so "Remove" has to set the booked price back. A lowered price is a discount and goes with it.
  const raisedLines = [...(mainOff ? [] : [[mainBookingId, booking]]), ...visitCandidates.filter(isOn).map((b) => [b.bookingId, b])]
    .filter(([id, b]) => { const e = bookedPrices[id]; const base = Number(b.base_amount ?? b.baseAmount ?? 0); return e && e.base === base && e.booked < base && canEditLine(lineRow(id)); });
  if (priceUndoRef) priceUndoRef.current = async () => {
    for (const [id] of raisedLines) {
      const { data, error } = await editCheckoutLine({ bookingId: id, price: bookedPrices[id].booked });
      if (error) throw error;
      refreshLine(id, data);
    }
    if (raisedLines.length) lineEdit.onSaved?.();
  };
  const raisedCount = raisedLines.length;
  useEffect(() => { onRaisedLines?.(raisedCount); }, [raisedCount, onRaisedLines]);
  const movedPrice = (p) => <><s className="text-text-tertiary font-normal mr-1.5" data-price-was>{fmt(p.was)}</s>{fmt(p.now)}</>;
  const svcName = (b) => (typeof b.service === 'string' ? b.service : b.service?.name) || b.serviceName || b.service_name_snapshot || 'Service';
  const guestName = bookingRowInfo?.customer_name || booking.customerName || '';
  const guestPhone = bookingRowInfo?.customer_phone || booking.customerPhone || '';
  const tierName = membership?.tierName || null;
  const bookingNumber = headerNumber || booking.booking_number || booking.id;
  const [localBusy, setLocalBusy] = useState(false); // ZNLY-206: Pay is off from the click until the answer, whatever the parent does
  const busy = !!isSubmitting || localBusy;

  const leafLabel = (value) => {
    for (const item of PAYMENT_TREE) {
      if (String(item.value) === String(value)) return item.label;
      const sub = (item.subMethods || []).find((s) => String(s.value) === String(value));
      if (sub) return sub.label;
    }
    return String(value);
  };
  const tenderLabel = (t) => {
    switch (t.paymentMode) {
      case 'Membership': return 'Membership wallet';
      case 'ReferralWallet': return 'Referral wallet';
      case 'VoucherWallet': return t.voucherLabel ? `Voucher ${t.voucherLabel}` : 'Vouchers';
      case 'ReferralVoucher': return t.voucherLabel || 'Referral voucher';
      case 'SessionPackage': return t.packageLabel || 'Package';
      default: return leafLabel(t.paymentMode);
    }
  };
  const isCash = (t) => /^cash$/i.test(String(t.paymentMode));

  // Change helper: at most one Cash row exists, and its calc/received state lives on that row (the receipt
  // reads it from there). While the Cash amount is 0/empty the helper is only hidden, so retyping the amount
  // keeps it; once the row stops being Cash it is cleared (a removed row takes its state with it).
  const cashIdx = tenders.findIndex(isCash);
  const cashAmount = cashIdx >= 0 ? Number(tenders[cashIdx].amount) || 0 : 0;
  // Focus "Guest handed over" only when the helper is opened from its link, not when it reappears after the
  // Cash amount is retyped (that would steal the keystrokes still going into the Cash box).
  const focusReceivedRef = useRef(false);
  useEffect(() => {
    const stale = (t) => (t.calc || t.received) && !isCash(t);
    if (tenders.some(stale)) setTenders((cur) => cur.map((t) => (stale(t) ? { ...t, calc: false, received: '' } : t)));
  }, [tenders]);

  // The tender the method picker edits: the one last touched, else the last non-credit row.
  const lastNonCreditIdx = (() => {
    for (let i = tenders.length - 1; i >= 0; i--) if (!isCreditMode(tenders[i].paymentMode)) return i;
    return -1;
  })();
  const activeTenderIdx = activeIdx != null && tenders[activeIdx] && !isCreditMode(tenders[activeIdx].paymentMode) ? activeIdx : lastNonCreditIdx;

  // When a bundled booking (earlier balance / group service) is ticked or unticked, the total moves and the
  // "rest of the bill" row — the last non-credit row — absorbs the change. Never adds a second row for it
  // (a new row appears only when there is no cash/card row at all, e.g. a wallet covered everything).
  // Ticking only grows the bill when the rows fully covered it before, so a deliberately part-paid
  // bill keeps its leftover; unticking only trims when the rows would now exceed the total.
  const prevTotalRef = useRef(grandTotal);
  useEffect(() => {
    const prev = prevTotalRef.current;
    prevTotalRef.current = grandTotal;
    if (prev === grandTotal) return;
    setTenders((cur) => {
      if (restIndexOf(cur, restOn) >= 0) return cur; // the REST row absorbs any change in the total
      const enteredNow = sumTenders(cur);
      if (grandTotal > prev) {
        if (enteredNow + 0.001 < prev) return cur;
        const delta = round2(grandTotal - prev);
        // V22: a lone wallet row that covered the old total keeps covering it (e.g. the member discount was removed),
        // as long as the wallet has enough.
        if (cur.length === 1 && cur[0].paymentMode === 'Membership' && membershipUsable && membership.balance + 0.001 >= grandTotal) {
          return [{ ...cur[0], amount: String(grandTotal) }];
        }
        let idx = -1;
        for (let i = cur.length - 1; i >= 0; i--) if (!isCreditMode(cur[i].paymentMode)) { idx = i; break; }
        if (idx < 0) return [...cur, defaultRow(delta)];
        return cur.map((t, i) => (i === idx ? { ...t, amount: String(round2((Number(t.amount) || 0) + delta)) } : t));
      }
      let over = round2(enteredNow - grandTotal);
      if (over <= 0.001) return cur;
      const next = cur.map((t) => ({ ...t }));
      const trim = (credit) => {
        for (let i = next.length - 1; i >= 0 && over > 0.001; i--) {
          if (isCreditMode(next[i].paymentMode) !== credit) continue;
          if (credit && (next[i].paymentMode === 'SessionPackage' || next[i].paymentMode === 'ReferralVoucher')) continue;
          const have = Number(next[i].amount) || 0;
          const cut = Math.min(have, over);
          next[i].amount = cut >= have ? '' : String(round2(have - cut));
          over = round2(over - cut);
        }
      };
      trim(false); trim(true);
      return next.filter((t) => Number(t.amount) > 0);
    });
  }, [grandTotal]);

  const defaultRow = (amount = '') => ({ amount: amount === '' ? '' : String(amount), paymentMode: firstLeafValue(PAYMENT_TREE) });
  const sumTenders = (list) => round2(list.reduce((s, t) => s + (Number(t.amount) > 0 ? Number(t.amount) : 0), 0));

  // Apply a wallet/voucher: adds a credit tender (first in the list) sized to what it can cover and
  // shrinks the cash/card rows by the same amount so the total stays exactly covered.
  const applyCredit = (mode, available, extra = {}) => {
    setTouched(true);
    setTenders((prev) => {
      const credit = sumTenders(prev.filter((t) => isCreditMode(t.paymentMode)));
      // Vouchers, packages and the referral wallet pay the treatment only; the membership wallet can pay anything.
      const cap = isTreatmentOnly(mode) ? Math.max(0, treatmentDue - treatmentOnlyEntered(prev)) : grandTotal - credit;
      const a = round2(Math.max(0, Math.min(available, cap)));
      if (a <= 0) return prev;
      let next = prev.map((t) => ({ ...t }));
      const ri = restIndexOf(next, restOn); // the REST row re-balances itself; only the other rows are trimmed here
      let overflow = round2(sumTenders(next) - (ri >= 0 ? Number(next[ri].amount) || 0 : 0) + a - grandTotal);
      for (let i = next.length - 1; i >= 0 && overflow > 0.001; i--) {
        if (isCreditMode(next[i].paymentMode) || i === ri) continue;
        const cur = Number(next[i].amount) || 0;
        const cut = Math.min(cur, overflow);
        next[i].amount = cut >= cur ? '' : String(round2(cur - cut));
        overflow = round2(overflow - cut);
      }
      next = next.filter((t, i) => isCreditMode(t.paymentMode) || Number(t.amount) > 0 || !t.paymentMode || i === ri);
      next.unshift({ amount: String(a), paymentMode: mode, ...extra });
      const rest = round2(grandTotal - sumTenders(next));
      if (rest > 0.001 && !next.some((t) => !isCreditMode(t.paymentMode))) next.push(defaultRow(rest));
      return next;
    });
  };

  // Un-apply: drop the matching credit rows and give the freed amount back to the cash/card row.
  const removeCredit = (pred) => {
    setTouched(true);
    setTenders((prev) => {
      const next = prev.filter((t) => !pred(t)).map((t) => ({ ...t }));
      const need = round2(grandTotal - sumTenders(next));
      if (need > 0.001 && restIndexOf(next, restOn) < 0) {
        let idx = -1;
        for (let i = next.length - 1; i >= 0; i--) if (!isCreditMode(next[i].paymentMode)) { idx = i; break; }
        if (idx >= 0) next[idx].amount = String(round2((Number(next[idx].amount) || 0) + need));
        else next.push(defaultRow(need));
      }
      return next;
    });
  };

  const amountRefs = useRef({});
  const focusRow = (i) => {
    setActiveIdx(i);
    requestAnimationFrame(() => { const el = amountRefs.current[i]; if (el) { el.focus(); el.select?.(); } });
  };
  // Single-payment mode: the segmented picker changes THAT row's method.
  const pickMethod = (value) => {
    setTouched(true);
    setPopover(null);
    if (tenders.length === 1 && !isCreditMode(tenders[0].paymentMode)) updateTender(0, { paymentMode: value });
  };

  // ── split mode ──
  const restIdx = restIndexOf(tenders, restOn);
  // REST = total minus every other row, never below 0. Kept in state so everything downstream (entered, leftover,
  // submit, receipt) keeps reading plain tender amounts.
  // A LAYOUT effect on purpose (ZNLY-228): as a passive effect this setState ran after paint, so when staff typed
  // fast the next keystroke's event flushed it first, re-rendered the row and reset the input's DOM value to the
  // state it still held ("75"), which also made React swallow that keystroke's onChange (the last digit was lost,
  // and the split got collected wrong). Run inside the commit, the REST row is settled before any further input.
  useLayoutEffect(() => {
    if (restIdx < 0 || !tenders[restIdx]) return;
    const others = round2(tenders.reduce((sum, t, i) => (i === restIdx ? sum : sum + (Number(t.amount) > 0 ? Number(t.amount) : 0)), 0));
    const want = Math.max(0, round2(grandTotal - others));
    if ((Number(tenders[restIdx].amount) || 0) !== want) updateTender(restIdx, { amount: String(want) });
  }, [tenders, grandTotal, restIdx]);

  const openMenu = (idx) => {
    const el = methodBtnRefs.current[idx];
    if (el) setMenu({ idx, rect: el.getBoundingClientRect(), bounds: el.closest('[role="dialog"]')?.getBoundingClientRect() });
  };
  // Closing the menu without choosing drops a new row that still has no method.
  const closeMenu = () => {
    setMenu(null);
    setTenders((prev) => (prev.some((t) => !t.paymentMode) ? prev.filter((t) => t.paymentMode) : prev));
  };
  useEffect(() => {
    if (pendingOpen == null) return;
    openMenu(pendingOpen);
    setPendingOpen(null);
  }, [pendingOpen, tenders.length]);
  const chooseMethod = (value) => {
    const idx = menu?.idx;
    if (idx == null) return;
    setTouched(true);
    updateTender(idx, { paymentMode: value });
    closeMenu();
    focusRow(idx);
  };
  // "Split across methods" / "Add another method": always available. The new row has NO method (staff choose it),
  // its menu opens straight away, and it is prefilled with what's still uncovered (empty when fully covered).
  const addSplit = () => {
    setTouched(true);
    if (tenders.length <= 1) setRestOn(true);
    addTenderRow(setTenders, { amount: leftover > 0 ? String(leftover) : '', paymentMode: '' });
    setPendingOpen(tenders.length);
  };
  const dropRow = (i) => {
    setTouched(true);
    removeTender(i);
    if (tenders.length - 1 <= 1) setRestOn(true);
  };
  const overrideRest = (i) => { setRestOn(false); focusRow(i); };
  // ZNLY-327: a walk-in with no client belongs to nobody: collect in full; no balance, package, membership or wallet until a client is added.
  const walkInNoClient = !!(bookingRowInfo ? (bookingRowInfo.is_walk_in && !bookingRowInfo.customer_id) : (booking.isWalkIn && !booking.customerId));
  const startLeaveDue = () => {
    if (walkInNoClient) return;
    setTouched(true);
    setLeaveDue(true);
    if (!dueHolderName.trim() && guestName) setDueHolderName(guestName);
  };
  useEffect(() => { if (leaveDue && leftover <= 0.001) setLeaveDue(false); }, [leaveDue, leftover]);

  // A specific voucher chosen through "Redeem a voucher code": one compact credit row, sized to what it can
  // cover, with the cash/card rows shrinking by the same amount (same mechanics as the wallet).
  const applyVoucherCode = (v) => {
    if (tenders.some((t) => t.paymentMode === 'VoucherWallet' && t.voucherId === v.voucher_id)) { setShowVoucherSearch(false); return; }
    applyCredit('VoucherWallet', Number(v.remaining_balance), {
      voucherId: v.voucher_id,
      voucherLabel: v.voucher_code,
      voucherRemainingBalance: Number(v.remaining_balance),
    });
    setShowVoucherSearch(false);
  };
  const toggleAddOn = (id) => {
    setTouched(true);
    setCheckedAddOns((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  };

  // ── Payment QR (migration-337): a static merchant QR per method. Optional and UI-only: a fetch or image failure
  // just means the row behaves like any other method, and confirmation is a gate, never part of the payload. ──
  const [qrMap, setQrMap] = useState({});
  const [qrBroken, setQrBroken] = useState(() => new Set()); // methods whose QR image failed to load
  const [qrOpenIdx, setQrOpenIdx] = useState(null); // split: the row whose QR card is open
  const [presentIdx, setPresentIdx] = useState(null); // the row shown full screen to the guest
  const presentConfirmRef = useRef(null);
  useEffect(() => {
    let cancelled = false;
    getPaymentMethodQrs().then(({ data }) => { if (!cancelled) setQrMap(data || {}); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const qrFor = (t) => (t && t.paymentMode && Number(t.amount) > 0 ? qrMap[t.paymentMode] || null : null);
  const qrUsable = (t) => !!qrFor(t)?.url && !qrBroken.has(t.paymentMode);
  const usableQrMap = useMemo(
    () => Object.fromEntries(Object.entries(qrMap).filter(([m, q]) => q?.url && !qrBroken.has(m))),
    [qrMap, qrBroken]
  );
  const pendingQr = pendingQrRows(tenders, usableQrMap);
  // A lone QR row needs no separate confirm step: the primary itself reads "Confirm NPR X received".
  const qrSingle = tenders.length === 1 && !isCreditMode(tenders[0].paymentMode) && qrUsable(tenders[0]);
  const markQrBroken = (method) => setQrBroken((prev) => (prev.has(method) ? prev : new Set(prev).add(method)));
  const confirmQrRow = (i) => {
    setTouched(true);
    updateTender(i, { qrConfirmed: qrSignature(tenders[i]) });
    setQrOpenIdx(null);
    setPresentIdx(null);
  };
  useEffect(() => { if (presentIdx != null) requestAnimationFrame(() => presentConfirmRef.current?.focus()); }, [presentIdx]);
  // Row indexes shift when a row is added or removed, so close any open QR card / overlay rather than re-point it.
  useEffect(() => { setQrOpenIdx(null); setPresentIdx(null); }, [tenders.length]);

  // ── validation shown as the primary button's reason (handleSubmit keeps its own guards as a safety net) ──
  const walletOver = (membershipUsable && membershipCommitted > membership.balance)
    || (referralWalletUsable && referralWalletCommitted > referralReward.walletBalance)
    || (voucherPoolUsable && voucherPoolCommitted > voucherPoolBalance)
    || appliedVoucherBalances.some((v) => (voucherWalletCommittedByVoucher.get(v.voucherId) || 0) > v.remainingBalance);
  const tipActive = showTip && Number(tip) > 0;
  const productDue = dueState({ treatmentDue, productsTotal, tenders: tenders.filter((t) => t.paymentMode && Number(t.amount) > 0) });
  const busyFirst = Object.keys(cp.busy)[0];
  const blockReason = (() => {
    if (paidElsewhere) return ''; // ZNLY-668: Close is the only action; no "Enter an amount" under it
    if (readFailed || ownReadFailed) return 'Could not read the latest amounts'; // ZNLY-668 part 3 (before memberOnly: nothing is saved on a list that may be missing services)
    if (hostReading) return 'Reading the latest amounts…';
    if (memberStale || hostBehind) return memberStale === 'failed' ? 'Could not read the latest amounts' : 'Reading the latest amounts…';
    if (memberOnly) return '';
    if (Object.keys(lineStale).length) return 'Saved. Reading the new amount…';
    if (mainOff && additionalBookings.length === 0) return 'Pick at least one service';
    if (busyFirst) return `Fix ${cp.lines.find((l) => l.variantId === busyFirst)?.name || 'the product'} first`;
    if (referralRewardBlocksPayment) return 'Apply the referral reward first';
    if (tenders.some((t) => !t.paymentMode)) return 'Choose a method for the new row';
    if (entered <= 0 && leftover <= 0) return 'Enter an amount';
    if (entered > grandTotal) return `Over the total by NPR ${fmt(round2(entered - grandTotal))}`;
    if (unallocatedPreview > 0.001) return `Lower the amounts by NPR ${fmt(unallocatedPreview)}`;
    if (walletOver) return 'A wallet or voucher amount exceeds its balance';
    if (productDue.belowProducts) return `Products need NPR ${fmt(productDue.shortBy)} more from a money method`;
    if (treatmentOnlyOverflow(tenders.filter((t) => t.paymentMode && Number(t.amount) > 0), treatmentDue) > 0.001) return `Vouchers and packages pay the ${treatmentWordLower} only`;
    if (leftover > 0 && !leaveDue) return `${fmt(leftover)} not covered yet`;
    if (leftover > 0 && !dueHolderName.trim()) return 'Add who the remaining due is under';
    if (!qrSingle && pendingQr.length === 1) return `Confirm the ${tenderLabel(tenders[pendingQr[0]])} payment`;
    if (!qrSingle && pendingQr.length > 1) return `Confirm ${pendingQr.length} QR payments`;
    if (tipActive && tipRecipients.some((r) => !r.receivedBy || !(Number(r.amount) > 0))) return 'Choose who received the tip';
    if (tipActive && Math.abs(tipRecipientsTotal - round2(Number(tip))) > 0.001) return 'Tip split must add up to the tip';
    return '';
  })();
  const canSubmit = !blockReason && !busy && !paidElsewhere;
  const primaryLabel = mainOff && additionalBookings.length === 0 ? 'Collect payment' : memberOnly ? 'Save member discount' : qrSingle
    ? `Confirm NPR ${fmt(entered)} received${leftover > 0 ? ` · ${fmt(leftover)} due` : ''}`
    : entered > 0 ? (leftover > 0 ? `Collect ${fmt(entered)} · ${fmt(leftover)} due` : `Collect NPR ${fmt(entered)}`) : `Leave NPR ${fmt(leftover)} due`;

  const doSubmit = async () => {
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true; setLocalBusy(true);
    try { await handleSubmit(); } finally { submittingRef.current = false; setLocalBusy(false); }
  };

  // Money going in is confirmed once, naming the method, so a wrong tap (Card for Cash) is caught while nothing is recorded yet.
  // Skipped when nothing is taken (leave due / member-only) and for a lone QR row (its primary already reads "Confirm … received").
  const askCollect = () => {
    if (!canSubmit || submittingRef.current) return;
    if (entered > 0 && !qrSingle && !memberOnly) setConfirmPay(true); else doSubmit();
  };
  const payMethods = tenders.filter((t) => Number(t.amount) > 0).map((t) => tenderLabel(t)).join(' + ');

  const requestClose = () => {
    if (busy) return;
    if (receipt) { onClose?.({ paid: true }); return; }
    if (paidElsewhere) { onClose?.({ alreadyPaid: true }); return; }
    if (touched) { setConfirmDiscard(true); return; }
    onClose?.();
  };

  // Snapshot for the success state / receipt (taken at submit, so the booking refreshing underneath can't change it).
  // Payable services of THIS booking left unticked ("pay later") still owe their balance; a waiting-for-confirmation one is not payable yet, so it is not counted.
  const untickedDue = visitList
    ? round2(visitCandidates.filter((b) => !isOn(b)).reduce((sum, b) => sum + bookingDue(b), 0) + (mainOff ? Math.max(round2(finalAmount - alreadyPaid), 0) : 0))
    : 0;
  const buildReceipt = (cleaned, tipAmount, tipSplits, extra = null) => {
    const staffName = (id) => branchStaffOptions.find((s) => s.id === id)?.name || 'staff';
    const gross = Number(booking.base_amount ?? booking.baseAmount ?? 0) > 0 ? Number(booking.base_amount ?? booking.baseAmount) : finalAmount;
    const mainMember = memberState[mainBookingId];
    const memberLine = (st) => ({ label: `★ ${st.md.tierName} ${st.md.pct}% off`, amount: -st.memberAmount, sub: true, member: true });
    const discount = mainMember?.memberAmount > 0 ? 0 : round2(Number(booking.discount_amount ?? booking.discountAmount ?? 0) - (mainMember?.action === 'remove' ? mainMember.md.amount : 0));
    const lines = [{ label: svcName(booking), amount: gross }];
    if (mainMember?.memberAmount > 0) lines.push(memberLine(mainMember));
    if (discount > 0) lines.push({ label: booking.discountReason === 'Price edited' ? 'Discount · Price edited' : 'Discount', amount: -discount, sub: true });
    if (alreadyPaid > 0) lines.push({ label: 'Already paid', amount: -alreadyPaid, sub: true });
    additionalBookings.forEach((b) => {
      const st = memberState[b.bookingId];
      const memberHere = st?.md?.kind === 'apply' && st.on; // add-on lines show what is still due, so only a fresh member discount gets its own line
      const lineDisc = Number(b.discount_amount ?? 0) > 0 && !memberHere && memberDelta(b.bookingId) === 0 && Number(b.base_amount ?? 0) > 0 && !(b.amountDue != null);   // ZNLY-615: a Discount line under every service
      lines.push({ label: `${svcName(b)} · ${b.bookingNumber || ''}`.replace(/ · $/, ''), amount: lineDisc ? Number(b.base_amount) : round2(bookingDue(b) + (memberHere ? st.delta : 0)) });
      if (lineDisc) lines.push({ label: b.discountReason === 'Price edited' ? 'Discount · Price edited' : 'Discount', amount: -Number(b.discount_amount), sub: true });
      if (memberHere) lines.push({ ...memberLine(st), amount: -st.delta });
    });
    const tenderRows = tenders
      .filter((t) => t.paymentMode && Number(t.amount) > 0 && (t.paymentMode !== 'SessionPackage' || t.packageId))
      .map((t) => {
        const change = isCash(t) ? computeChange(t.received, t.amount) : null;
        return {
          label: tenderLabel(t),
          amount: round2(t.amount),
          detail: change ? `received ${fmt(Number(t.received))}, change ${fmt(change)}` : '',
        };
      });
    const walletAfter = [];
    if (membershipUsable && membershipCommitted > 0) walletAfter.push({ label: 'Wallet balance now', amount: round2(membership.balance - membershipCommitted) });
    if (referralWalletUsable && referralWalletCommitted > 0) walletAfter.push({ label: 'Referral wallet now', amount: round2(referralReward.walletBalance - referralWalletCommitted) });
    if (voucherPoolUsable && voucherPoolCommitted > 0) walletAfter.push({ label: 'Voucher balance now', amount: round2(voucherPoolBalance - voucherPoolCommitted) });
    // Products (V26): the receipt is one document in two parts; the treatment keeps its methods, the products get theirs.
    let productPart = null;
    if (cp.count > 0 && extra?.split && (extra.sales || []).length > 0) {
      const sales = extra.sales;
      const shortSeller = (id) => { const w = String(cp.sellerName(id) || '').trim().split(/\s+/); return w.length > 1 ? `${w[0]} ${w[w.length - 1][0]}.` : (w[0] || ''); };
      const sums = (list, labelOf) => {
        const m = new Map();
        list.forEach((e) => { const k = labelOf(e); m.set(k, round2((m.get(k) || 0) + e.amount)); });
        return [...m].map(([label, amount]) => ({ label, amount }));
      };
      const labelFor = (e) => tenderLabel(tenders.find((t) => t.paymentMode === e.paymentMode && (e.paymentMode !== 'VoucherWallet' || t.voucherId === e.voucherId)) || e);
      const name = (x) => `${x.productName}${x.variantName ? ` ${x.variantName}` : ''}`;
      const stockBits = sales.map((x) => `${name(x)} ${x.stockBefore} → ${x.stockAfter}`);
      const sellerIds = [...new Set(sales.map((x) => x.soldByTherapistId).filter(Boolean))];
      const lineAmounts = sales.map((x) => round2(x.total));
      productPart = {
        lines: sales.map((x) => ({ label: `${x.productName}${x.variantName ? ` · ${x.variantName}` : ''}`, qty: x.quantity, amount: round2(x.total) })),
        tenders: sums(extra.productPayments?.length ? extra.productPayments : extra.split.product, (e) => labelFor(e)),
        treatmentTenders: sums(extra.split.treatment, (e) => labelFor(e)),
        total: extra.productsTotal ?? productsTotal,
        stockLine: stockBits.length ? `Stock updated at ${branchName || `this ${wordBranch()}`}: ${stockBits.join(', ')}.` : '',
        creditLine: sellerIds.length ? (() => { const names = sellerIds.map(shortSeller).join(' and '); return `The sale is credited to ${names}${names.endsWith('.') ? '' : '.'}`; })() : 'No commission on this sale.',
        perLine: splitAcrossLines(lineAmounts, extra.split.product),
      };
    }
    return {
      orgName, branchName, guestName, guestPhone, bookingNumber,
      dateLabel: new Date().toLocaleString('en-GB', { timeZone: NEPAL_TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
      lines, tenders: productPart ? productPart.treatmentTenders : tenderRows, total: entered, leftover: round2(leftover + untickedDue), extraCount: additionalBookings.length, waiting: visitList ? round2(waitingRows.reduce((n, w) => n + Number(w.price || 0), 0)) : 0,
      products: productPart,
      billIds: includedMemberIds, // exactly the bookings paid in this checkout (the printed bill covers all of them)
      hasMember: lines.some((l) => l.member), lineTotal: round2(grandTotal - (extra?.productsTotal ?? productsTotal)),
      tipTotal: tipAmount,
      tipLabel: tipAmount > 0 ? `Tip to ${tipSplits.map((s) => staffName(s.receivedBy)).join(', ')}` : '',
      walletAfter,
    };
  };

  // ── keyboard: Esc = dirty guard, Enter = primary, Tab trapped inside the dialog ──
  // Registered on window (capture) so it keeps working when focus has left the dialog (e.g. after a
  // stray click on the backdrop) and so a page behind us never sees the same Esc/Enter.
  const onKeyDown = (e) => {
    if (viewingBill) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setViewingBill(false); } return; } // the bill shown in this dialog: Esc = Back
    if (presentIdx != null) {
      // The guest-facing QR overlay owns the keyboard: Esc closes only it; Enter activates its focused button natively.
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPresentIdx(null); }
      return;
    }
    if (editLineId) return; // the edit sheet is open: it owns every key (its own Esc closes only it)
    if ((e.key === 'Escape' || e.key === 'Enter') && (dialogRef.current?.querySelector('[role="listbox"]') || document.querySelector('[data-checkout-menu]'))) return; // an open CustomSelect / method menu owns the key
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (popover) { setPopover(null); return; }
      if (confirmDiscard) { setConfirmDiscard(false); return; }
      if (confirmPay) { setConfirmPay(false); return; }
      requestClose();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      const tag = e.target.tagName;
      if (tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A' || e.defaultPrevented || confirmDiscard || confirmPay || popover) return;
      e.preventDefault();
      e.stopPropagation();
      if (receipt) onClose?.({ paid: true });
      else askCollect();
      return;
    }
    if (e.key === 'Tab' && dialogRef.current && (dialogRef.current.contains(e.target) || e.target === document.body)) {
      const items = Array.from(dialogRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'))
        .filter((el) => el.offsetParent !== null);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.target === document.body) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && (e.target === first || e.target === dialogRef.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
    }
  };

  const keyHandlerRef = useRef(onKeyDown);
  keyHandlerRef.current = onKeyDown;
  useEffect(() => {
    const h = (e) => keyHandlerRef.current(e);
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, []);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      // Phone: don't auto-focus (it opens the keyboard and scrolls the sheet past Paying for); the dialog itself takes focus.
      if (firstAmountRef.current && window.innerWidth >= 768) { firstAmountRef.current.focus(); firstAmountRef.current.select?.(); }
      else dialogRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, []);
  useEffect(() => { if (receipt) dialogRef.current?.focus(); }, [receipt]);

  const whatsappUrl = receipt ? buildWhatsAppUrl(receipt.guestPhone, buildReceiptText(receipt)) : null;

  // ───────────────────────── render helpers ─────────────────────────
  const openPopover = (kind, value, el) => setPopover({ kind, value, rect: el.getBoundingClientRect(), bounds: el.closest('[role="dialog"]')?.getBoundingClientRect() });

  const topItems = PAYMENT_TREE.slice(0, 4);
  const moreItems = PAYMENT_TREE.slice(4);
  const activeTender = activeTenderIdx >= 0 ? tenders[activeTenderIdx] : null;
  const itemIsActive = (item) => !!activeTender && (String(activeTender.paymentMode) === String(item.value)
    || (item.subMethods || []).some((s) => String(s.value) === String(activeTender.paymentMode)));
  const onSegClick = (item, el) => {
    if (item.subMethods && item.subMethods.length > 0) openPopover('sub', item.value, el);
    else pickMethod(item.value);
  };

  const inputBase = `${CONTROL} w-[120px]! text-right font-medium tabular-nums`;

  // ───────────────────────── render ─────────────────────────
  const dueFraction = grandTotal > 0 ? Math.min(entered / grandTotal, 1) : 0;
  const fullyCovered = grandTotal > 0 && leftover <= 0.001 && entered > 0;

  const singleMode = tenders.length === 1 && !isCreditMode(tenders[0].paymentMode);

  // The QR card under a row: the code, what to collect, and (in a split) the row's own confirm button.
  const qrWhere = [orgName, branchName].filter(Boolean).join(', ');
  const renderQrCard = (t, i) => (
    <QrCard label={tenderLabel(t)} amount={t.amount} where={qrWhere} url={qrFor(t)?.url} usable={qrUsable(t)} single={singleMode}
      onBroken={() => markQrBroken(t.paymentMode)} onPresent={() => setPresentIdx(i)} onConfirm={() => confirmQrRow(i)} />
  );

  // "Present to guest": the QR full screen over Checkout. Only what the guest needs (QR, amount, method, who is
  // being paid); no booking or guest details. Esc / ✕ / a click outside close only this overlay.
  const presentT = presentIdx != null ? tenders[presentIdx] : null;
  const confirmFromOverlay = () => {
    if (qrSingle) { setPresentIdx(null); doSubmit(); }
    else confirmQrRow(presentIdx);
  };
  const presentEl = presentT && qrUsable(presentT) && (
    <QrPresent label={tenderLabel(presentT)} where={qrWhere} url={qrFor(presentT).url} amount={presentT.amount}
      onBroken={() => { markQrBroken(presentT.paymentMode); setPresentIdx(null); }} onClose={() => setPresentIdx(null)}
      onConfirm={confirmFromOverlay} confirmDisabled={qrSingle && !canSubmit} reason={qrSingle && !canSubmit && blockReason ? blockReason : ''} confirmRef={presentConfirmRef} />
  );
  const menuEl = menu && tenders[menu.idx] && createPortal(
    <MethodMenu rect={menu.rect} bounds={menu.bounds} tree={PAYMENT_TREE}
      usedValues={new Set(tenders.filter((x, xi) => xi !== menu.idx && x.paymentMode).map((x) => String(x.paymentMode)))}
      activeValue={tenders[menu.idx].paymentMode} onPick={chooseMethod} onClose={closeMenu} />,
    document.body
  );
  const popoverEl = popover && createPortal(
    <PopoverList
      rect={popover.rect}
      bounds={popover.bounds}
      onClose={() => setPopover(null)}
      groups={popover.kind === 'sub'
        ? [{ title: null, items: (PAYMENT_TREE.find((i) => i.value === popover.value)?.subMethods || []) }]
        : moreItems.map((i) => (i.subMethods && i.subMethods.length ? { title: i.label, items: i.subMethods } : { title: null, items: [i] }))}
      activeValue={activeTender?.paymentMode}
      onPick={pickMethod}
    />,
    document.body
  );

  const dialog = receipt ? (
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={receipt.notRecorded?.length ? 'Payment only partly collected' : 'Payment collected'}
      className={`checkout-dialog bg-white rounded-[14px] w-[560px] max-w-[calc(100vw-24px)] min-[960px]:max-w-[calc(100vw-32px)] ${viewingBill // the bill needs the full height; the receipt alone fits its content
        ? 'h-[min(640px,calc(100dvh-24px))] min-[960px]:h-[min(640px,calc(100dvh-64px))] max-md:h-[92dvh]'
        : 'max-h-[min(640px,calc(100dvh-24px))] min-[960px]:max-h-[min(640px,calc(100dvh-64px))] max-md:max-h-[92dvh]'} max-md:w-full max-md:max-w-none max-md:rounded-t-[16px] max-md:rounded-b-none flex flex-col outline-hidden shadow-[0_0_0_1px_rgba(14,13,12,.06),0_2px_4px_rgba(14,13,12,.04),0_24px_64px_-12px_rgba(14,13,12,.28)] animate-fade-in`}>
      {viewingBill ? (<>
        <div className="h-14 px-3 border-b border-border-button-default flex items-center gap-2 flex-none">
          <Button variant="ghost" iconName="ChevronLeft" onClick={() => setViewingBill(false)} data-bill-back>Back</Button>
          <span className="text-body-medium font-medium">Bill</span>
        </div>
        <div className="overflow-y-auto flex-1 min-h-0"><BillInDialog bookingId={multiServiceBookings ? mainBookingId : (receipt.billIds?.[0] || mainBookingId)} extraIds={multiServiceBookings ? [] : (receipt.billIds || []).slice(1)} /></div>
      </>) : (
      <div className="text-center overflow-y-auto flex-1 min-h-0"><div className="min-h-full flex flex-col">
        <div className={`relative pt-9 pb-7 px-7 rounded-t-[14px] max-md:rounded-t-[16px] bg-linear-to-b ${receipt.notRecorded?.length ? 'from-warning/10' : 'from-accent-50'} to-white`}>
          {/* Same exit as Done: the payment is already recorded, so the caller still gets { paid: true } and refreshes. */}
          <Tooltip label="Close" className="contents"><Button variant="ghost" size="sm" iconOnly iconName="X" aria-label="Close" onClick={() => onClose?.({ paid: true })} className="absolute top-3 right-3" /></Tooltip>
          {receipt.notRecorded?.length
            ? <div className="w-14 h-14 rounded-full bg-warning/10 grid place-items-center mx-auto"><div className="w-10 h-10 rounded-full bg-warning text-white grid place-items-center"><Icon name="AlertTriangle" size={20} strokeWidth={2.4} /></div></div>
            : <div className="w-14 h-14 rounded-full bg-accent-100/60 grid place-items-center mx-auto"><div className="w-10 h-10 rounded-full bg-primary text-white grid place-items-center shadow-[0_4px_12px_-2px_rgba(45,90,39,.45)]"><Icon name="Check" size={20} strokeWidth={2.6} /></div></div>}
          <div className="mt-4 text-caption-1-medium font-semibold uppercase tracking-[.08em] text-accent-600">{receipt.memberOnly ? 'Member discount saved · nothing left to pay' : receipt.notRecorded?.length ? 'Payment only partly collected' : 'Payment collected'}</div>
          <div className="text-[40px] leading-none font-semibold tracking-[-1.5px] mt-2 tabular-nums"><span className="text-[16px] font-medium text-text-tertiary mr-1.5 tracking-normal">NPR</span>{fmt(receipt.total)}</div>
          <div className="text-body-medium text-text-secondary mt-3 flex items-center justify-center flex-wrap gap-x-2 gap-y-1">
            {receipt.guestName && <b className="font-medium text-text-primary">{receipt.guestName}</b>}
            {receiptStatus(receipt).due
              ? <span className="text-warning">{receiptStatus(receipt).text}</span>
              : <span>{receiptStatus(receipt).text}</span>}
          </div>
        </div>
        <div className="px-7 pb-6">
        <div className="rounded-xl border border-border-button-default bg-background px-4 overflow-hidden text-left text-body-medium"><div className="-mb-px">
          {receipt.products && <div className="pt-3 pb-1 text-caption-1-medium font-medium text-text-tertiary tracking-[.04em] uppercase">{treatmentWord}</div>}
          {(receipt.hasMember || receipt.products) && (
            <div data-receipt-lines>
              {receipt.lines.map((l, i) => (
                <div key={`l${i}`} className={`flex justify-between items-center h-9 border-b border-separator-border ${l.member ? 'text-warning' : l.sub ? 'text-text-tertiary' : 'text-text-secondary'}`}>
                  <span className="inline-flex items-center gap-1.5">{l.member && <Icon name="Star" size={11} className="fill-current" strokeWidth={0} />}{l.member ? l.label.replace(/^★ /, '') : l.label}</span>
                  <span className="tabular-nums">{l.amount < 0 ? `−${fmt(-l.amount)}` : fmt(l.amount)}</span>
                </div>
              ))}
              {!receipt.products && <div className="flex justify-between items-center h-9 border-b border-separator-border font-semibold"><span>Total</span><span className="tabular-nums">{fmt(receipt.lineTotal)}</span></div>}
            </div>
          )}
          {receipt.tenders.map((t, i) => (
            <div key={i} className="flex justify-between items-center h-9 border-b border-separator-border">
              <span className="text-text-secondary">{t.label}{t.detail && <span className="text-text-tertiary"> · {t.detail}</span>}</span>
              <span className="tabular-nums">{fmt(t.amount)}</span>
            </div>
          ))}
          {receipt.products && (
            <div data-receipt-products>
              <div className="pt-4 pb-1 text-caption-1-medium font-medium text-text-tertiary tracking-[.04em] uppercase">Products</div>
              {receipt.products.lines.map((l, i) => (
                <div key={`p${i}`} className="flex justify-between items-center h-9 border-b border-separator-border text-text-secondary">
                  <span>{l.label} <span className="text-text-tertiary">× {l.qty}</span></span><span className="tabular-nums">{fmt(l.amount)}</span>
                </div>
              ))}
              {receipt.products.tenders.map((t, i) => (
                <div key={`pt${i}`} className="flex justify-between items-center h-9 border-b border-separator-border text-text-tertiary"><span>{t.label}</span><span className="tabular-nums">{fmt(t.amount)}</span></div>
              ))}
              {(receipt.products.stockLine || receipt.products.creditLine) && (
                <div className="mt-3 flex items-start gap-2 rounded-lg bg-background px-3 py-2.5 text-caption-1-medium text-text-secondary" data-receipt-stock>
                  <Icon name="Package" size={13} className="mt-0.5 flex-none text-text-tertiary" />
                  <span>{receipt.products.stockLine} {receipt.products.creditLine}</span>
                </div>
              )}
            </div>
          )}
          {receipt.tipTotal > 0 && (
            receipt.tipNote
              ? <div role="alert" className="py-2 text-warning text-body-medium">{receipt.tipNote}</div>
              : <div className="flex justify-between items-center h-9 border-b border-separator-border text-text-tertiary"><span>{receipt.tipLabel}, recorded separately</span><span className="tabular-nums">{fmt(receipt.tipTotal)}</span></div>
          )}
          {receipt.walletAfter.map((w, i) => (
            <div key={i} className="flex justify-between items-center h-9 border-b border-separator-border last:border-b-0 text-text-tertiary"><span>{w.label}</span><span className="tabular-nums">{fmt(w.amount)}</span></div>
          ))}
        </div></div>
        </div>
      </div></div>)}
      <div className="min-h-16 py-2 px-5 border-t border-border-button-default flex items-center gap-2 flex-none max-md:flex-wrap">
        {receipt && showBill && <BillActions bookingId={multiServiceBookings ? mainBookingId : (receipt.billIds?.[0] || mainBookingId)} extraIds={multiServiceBookings ? [] : (receipt.billIds || []).slice(1)} up hideView={viewingBill} onView={() => setViewingBill(true)} className="md:flex-nowrap" />}
        {whatsappUrl && !viewingBill && (
          <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="h-9 max-md:h-11 px-3.5 rounded-[7px] border border-border-button-default bg-white text-body-medium font-medium inline-flex items-center gap-2 hover:bg-background"><Icon name="MessageCircle" size={15} strokeWidth={1.6} />WhatsApp</a>
        )}
        <Button autoFocus onClick={() => onClose?.({ paid: true })} className="ml-auto max-md:h-11 max-md:px-6">Done<kbd className="max-md:hidden text-[10.5px] px-1.5 rounded-sm border border-white/25 bg-white/10 font-sans">↵</kbd></Button>
      </div>
    </div>
  ) : (
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Checkout"
      className={`checkout-dialog relative bg-white rounded-[14px] ${cp.available ? 'w-[1020px]' : 'w-[980px]'} max-w-[calc(100vw-24px)] min-[960px]:max-w-[calc(100vw-32px)] h-[min(640px,calc(100dvh-24px))] min-[960px]:h-[min(640px,calc(100dvh-64px))] max-md:w-full max-md:max-w-none max-md:h-[92dvh] max-md:rounded-t-[16px] max-md:rounded-b-none flex flex-col outline-hidden shadow-[0_0_0_1px_rgba(14,13,12,.06),0_2px_4px_rgba(14,13,12,.04),0_24px_64px_-12px_rgba(14,13,12,.28)] animate-fade-in text-body-medium text-text-primary`}>
      {/* Header */}
      <div className="h-[60px] max-md:h-auto max-md:min-h-[60px] max-md:py-2 pl-6 pr-5 max-md:pl-4 max-md:pr-2 flex items-center gap-3 border-b border-border-button-default flex-none">
        <h2 className="text-[15px] font-semibold tracking-[-.2px]">Checkout</h2>
        <span className="flex items-center gap-2 text-text-tertiary min-w-0 max-md:flex-wrap max-md:gap-x-2 max-md:gap-y-0">
          {guestName && <b className="font-medium text-text-secondary truncate max-md:whitespace-normal max-md:wrap-break-word">{guestName}</b>}
          <span className="whitespace-nowrap">· {bookingNumber}</span>
          {tierName && (
            <span className="inline-flex items-center gap-1 h-5 px-[7px] rounded-full bg-warning/10 text-warning text-caption-1-medium font-semibold">
              <Icon name="Star" size={10} className="fill-current" strokeWidth={0} />{tierName}
            </span>
          )}
        </span>
        <kbd className="ml-auto max-[959px]:hidden text-[10.5px] font-medium text-text-tertiary border border-border-button-default rounded-sm px-[5px] py-px bg-white font-sans">Esc</kbd>
        <Button variant="ghost" size="sm" iconOnly iconName="X" aria-label="Close" onClick={requestClose} disabled={busy} className="max-[959px]:ml-auto" />
      </div>

      <div className="flex-none px-4 pt-2 border-b border-border-button-default"><Button variant="ghost" size="sm" iconName="ChevronLeft" onClick={requestClose} disabled={busy} aria-label="Back" className="-ms-2 mb-2" data-panel-back>Back</Button></div>

      {/* Phone: the number stays visible while the body scrolls */}
      <div className="md:hidden flex-none flex items-center justify-between gap-3 px-4 h-10 border-b border-border-button-default bg-white text-body-medium tabular-nums" data-testid="due-compact">
        <span className="text-text-tertiary">Amount due <b className="font-semibold text-text-primary text-body-medium">NPR {fmt(grandTotal)}</b></span>
        <span className="text-text-tertiary">Left <b className={`font-semibold ${leftover > 0.001 ? 'text-warning' : 'text-text-primary'}`}>{fmt(leftover)}</b></span>
      </div>

      {/* Body */}
      <div className={`grid grid-cols-1 ${cp.available ? 'min-[960px]:grid-cols-[520px_minmax(0,1fr)]' : 'min-[960px]:grid-cols-[480px_minmax(0,1fr)]'} min-[960px]:grid-rows-[minmax(0,1fr)] flex-1 overflow-y-auto min-[960px]:overflow-hidden min-h-0`}
        onFocusCapture={(e) => { const t = e.target; if (window.innerWidth < 960 && t && t.matches && t.matches('input, textarea, select')) setTimeout(() => t.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }), 300); }}
        onInputCapture={() => setTouched(true)}
        onClickCapture={(e) => { if (e.target.closest && e.target.closest('button, input, label')) setTouched(true); }}>
        {/* Left: paying for */}
        <div className={`px-6 max-md:px-4 pt-5 ${Number(tip) > 0 ? 'pb-44' : 'pb-5'} min-[960px]:border-r border-b min-[960px]:border-b-0 border-border-button-default bg-background min-[960px]:overflow-y-auto min-[960px]:min-h-0`}>
          {editLineId && lineEdit && (
            <EditLineSheet bookingId={editLineId} therapists={lineEdit.therapists || []} role={userRole}
              branchId={lineRow(editLineId)?.branchId || lineRow(editLineId)?.branch_id} date={lineRow(editLineId)?.date}
              onClose={() => setEditLineId(null)} onOpenBooking={lineEdit.onOpenBooking ? () => { setEditLineId(null); lineEdit.onOpenBooking(editLineId); } : null}
              tipNote={({ fromUser, toUser, from, to }) => {
                const r = fromUser && toUser && tipRecipients.find((x) => x.receivedBy === fromUser && Number(x.amount) > 0);
                return r ? `Tip of NPR ${fmt(round2(Number(r.amount)))} moves from ${from} to ${to}${String(to).endsWith('.') ? '' : '.'}` : null;
              }}
              onSaved={({ fromUser, toUser, result }) => {
                if (fromUser && toUser && fromUser !== toUser) setTipRecipients((rs) => rs.map((x) => (x.receivedBy === fromUser ? { ...x, receivedBy: toUser } : x)));
                const id = editLineId;
                setEditLineId(null);
                refreshLine(id, result);
                prefetchLineEditContext(id); // the save dropped the old read: warm the new one
                lineEdit.onSaved?.();
              }} />
          )}
          {(readFailed || ownReadFailed || memberStale === 'failed') && !editLineId && (
            <div role="alert" data-testid="read-failed" className="mb-2 flex items-center gap-2 rounded-lg bg-warning/10 px-2.5 py-2 text-caption-1-medium text-warning">
              <span className="flex-1">Could not read the latest services and amounts. Collect stays off until they are read.</span>
              <button type="button" className="font-medium underline underline-offset-2" onClick={() => { if (memberStale === 'failed') { setMemberStale('loading'); setMemberTick((n) => n + 1); } if (readFailed) onRetryRead?.(); if (ownReadFailed) refreshStale(); }}>Retry</button>
            </div>
          )}
          {Object.values(lineStale).includes('failed') && !editLineId && (
            <div role="alert" data-testid="line-refresh-failed" className="mb-2 flex items-center gap-2 rounded-lg bg-warning/10 px-2.5 py-2 text-caption-1-medium text-warning">
              <span className="flex-1">Saved; refresh failed. Collect stays off until the new amount is read.</span>
              <button type="button" className="font-medium underline underline-offset-2" onClick={() => Object.keys(lineStale).filter((id) => lineStale[id] === 'failed').forEach((id) => refreshLine(id))}>Retry</button>
            </div>
          )}
          <SectionLabel>{visitList ? `This booking · ${1 + visitCandidates.length + waitingRows.length} services` : 'Paying for'}</SectionLabel>
          <div className="rounded-xl border border-border-button-default bg-background-primary-default px-3 pb-1" data-checkout-lines>
          <div className="-mx-3 px-3 h-9 flex items-center rounded-t-xl bg-background-secondary-default border-b border-separator-border text-caption-1-medium text-text-tertiary">
            <span className="flex-1">Service</span><span>Price</span>
            {headerMenu // one service alone has its own ⋮ on the row
              ? <span className="ml-1 -mr-1"><RowMenu label="all services" items={[
                { label: showDiscount && (discountAt === 'all' || discountAt === mainBookingId) ? 'Hide discount' : 'Add a discount to all', icon: 'Percent', onClick: () => { const open = !(showDiscount && discountAt === 'all'); setDiscountAt('all'); setShowDiscount(open); if (open) { setRowDiscMode(false); onDiscountAll?.(); } } },
              ]} /></span>
              : <span className="w-[44px]" aria-hidden />}
          </div>
          {(() => {
            const mainBlock = (<>
          <div className="flex items-center gap-1">
          <div className={`flex items-center gap-2.5 h-[44px] flex-1 min-w-0 ${visitList ? 'cursor-pointer' : ''}`} {...(visitList ? { role: 'checkbox', 'aria-checked': !mainOff, tabIndex: 0, onClick: () => onVisitToggle?.(mainBookingId), onKeyDown: (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onVisitToggle?.(mainBookingId); } }, 'data-visit-line': true } : {})}>
            <Check on={!mainOff} disabled={!visitList} />
            <span className="flex-1 min-w-0 truncate">{svcName(booking)}{bookingRowInfo?.service?.duration_minutes ? (visitList ? <small className="text-text-tertiary text-caption-1-medium">{` · ${bookingRowInfo.service.duration_minutes} min`}</small> : ` · ${bookingRowInfo.service.duration_minutes} min`) : ''}{bookingRowInfo?.therapist?.name && <small className="text-text-tertiary text-caption-1-medium"> · {bookingRowInfo.therapist.name}</small>}</span>
            <span className="font-medium tabular-nums">{priceMove(booking, mainBookingId) ? movedPrice(priceMove(booking, mainBookingId)) : fmt(Number(booking.base_amount ?? booking.baseAmount ?? 0) > 0 ? Number(booking.base_amount ?? booking.baseAmount) : finalAmount)}</span>
            {lineEdit && linePencil(booking)}
          </div>
          {priceEdit && !(lineEdit && canEditLine(booking)) && <PriceEditPencil id={mainBookingId} name={svcName(booking)} priceEdit={priceEdit} open={priceOpen} setOpen={setPriceOpen} />}
          {discountHostRef && !headerMenu && <RowMenu label={svcName(booking)} items={[
            { label: showDiscount && (discountAt === mainBookingId || discountAt === 'all') ? 'Hide discount' : Number(booking.discount_amount ?? booking.discountAmount ?? 0) > 0 ? 'Change discount' : 'Add a discount', icon: 'Percent', onClick: () => { const to = visitList && visitCandidates.length > 0 ? 'all' : mainBookingId; const open = !(showDiscount && discountAt === to); setDiscountAt(to); setShowDiscount(open); if (open) { if (to === 'all') { setRowDiscMode(false); onDiscountAll?.(); } else { setRowDiscMode(true); onDiscountRow?.(mainBookingId); } } } },
            visitList && visitCandidates.length + waitingRows.length > 0 && { label: mainOff ? 'Include in this payment' : 'Pay this one later', icon: mainOff ? 'Plus' : 'Clock', onClick: () => onVisitToggle?.(mainBookingId) },
          ]} />}
          </div>
          {Number(booking.discount_amount ?? booking.discountAmount ?? 0) > 0
            && (rowDiscMode || (visitCandidates.length === 0 && otherCandidates.length === 0))
            && !priceMove(booking, mainBookingId)?.discounted
            && memberState[mainBookingId]?.md?.kind !== 'saved'
            && !(memberState[mainBookingId]?.md?.kind === 'better' && memberState[mainBookingId]?.on) && (
            <div className="flex items-center h-[30px] text-text-tertiary">
              <span className="flex-1 pl-6 truncate">Discount{(memberCtx?.[mainBookingId]?.booking?.discountReason || booking.discountReason) ? ` · ${memberCtx?.[mainBookingId]?.booking?.discountReason || booking.discountReason}` : ''}</span>
              <span className="tabular-nums">−{fmt(Number(booking.discount_amount ?? booking.discountAmount))}</span>
              {lineEdit && <span className="w-7 flex-none" aria-hidden="true" />}
            </div>
          )}
          {showDiscount && discountAt === 'all' && !mainOff && discountRowField?.(mainBookingId)}
          {priceEdit && priceOpen === mainBookingId && <PriceEditRow key={mainBookingId} id={mainBookingId} name={svcName(booking)} priceEdit={priceEdit} />}
          {discountHostRef && showDiscount && discountAt === mainBookingId && <div ref={discountHostRef} className="ml-6 mt-1 mb-3" />}
          <MemberLine st={memberState[mainBookingId]} onToggle={(v) => setMemberChoice(mainBookingId, v)} />
          {alreadyPaid > 0 && (
            <div className="flex items-center h-[30px] text-text-tertiary"><span className="flex-1 pl-6">Already paid</span><span className="tabular-nums">−{fmt(alreadyPaid)}</span>{lineEdit && <span className="w-7 flex-none" aria-hidden="true" />}</div>
          )}

            </>);
            if (!visitList) return mainBlock;
            const byId = new Map(visitCandidates.map((b) => [b.bookingId, b]));
            return (visitOrder && visitOrder.length ? visitOrder : [mainBookingId, ...visitCandidates.map((b) => b.bookingId)]).map((id) => {
              if (id === mainBookingId) return <React.Fragment key={id}>{mainBlock}</React.Fragment>;
              const b = byId.get(id);
              if (!b) return null;
              const on = isOn(b);
              const lineDisc = Number(b.discount_amount ?? 0) > 0 && memberDelta(b.bookingId) === 0 && Number(b.base_amount ?? 0) > 0; // gross price; its Discount line only in per-service mode, otherwise one total line below
              const moved = priceMove(b, b.bookingId);
              const lineDiscShown = lineDisc && rowDiscMode && !moved?.discounted;
              return (
                <React.Fragment key={b.bookingId}>
                  <div className="flex items-center gap-1 border-t border-separator-border">
                  <button type="button" role="checkbox" aria-checked={on} onClick={() => { toggleAddOn(b.bookingId); onVisitToggle?.(b.bookingId); }}
                    className="flex-1 min-w-0 flex items-center gap-2.5 h-[44px] text-left" data-visit-line>
                    <Check on={on} />
                    <span className="flex-1 min-w-0 truncate">{svcName(b)}<small className="text-text-tertiary text-caption-1-medium">{[b.minutes ? ` · ${b.minutes} min` : '', b.staff ? ` · ${b.staff}` : ''].join('')}</small></span>
                    <span className={`tabular-nums font-medium ${on ? '' : 'text-text-secondary'}`}>{moved ? movedPrice(moved) : fmt(lineDisc ? Number(b.base_amount) : bookingDue(b))}</span>
                  </button>
                  {lineEdit && linePencil(b)}
                  {on && priceEdit && !(lineEdit && canEditLine(b)) && <PriceEditPencil id={b.bookingId} name={svcName(b)} priceEdit={priceEdit} open={priceOpen} setOpen={setPriceOpen} />}
                  {on && discountHostRef && !headerMenu && <RowMenu label={svcName(b)} items={[
                    { label: showDiscount && discountAt === 'all' ? 'Hide discount' : 'Add a discount', icon: 'Percent', onClick: () => { const open = !(showDiscount && discountAt === 'all'); setDiscountAt('all'); setShowDiscount(open); if (open) { setRowDiscMode(false); onDiscountAll?.(); } } },
                    { label: 'Pay this one later', icon: 'Clock', onClick: () => { toggleAddOn(b.bookingId); onVisitToggle?.(b.bookingId); } },
                  ]} />}
                  </div>
                  {lineDiscShown && (
                    <div className="flex items-center h-[30px] text-text-tertiary" data-line-discount>
                      <span className="flex-1 pl-6 truncate">Discount{b.discountReason ? ` · ${b.discountReason}` : ''}</span>
                      <span className="tabular-nums">−{fmt(Number(b.discount_amount))}</span>
                      {lineEdit && <span className="w-7 flex-none" aria-hidden="true" />}
                    </div>
                  )}
                  {on && showDiscount && discountAt === 'all' && discountRowField?.(b.bookingId)}
                  {on && priceEdit && priceOpen === b.bookingId && <PriceEditRow key={b.bookingId} id={b.bookingId} name={svcName(b)} priceEdit={priceEdit} />}
                  {on && discountHostRef && showDiscount && discountAt === b.bookingId && <div ref={discountHostRef} className="ml-6 mt-1 mb-3" />}
                  {on && <MemberLine st={memberState[b.bookingId]} onToggle={(v) => setMemberChoice(b.bookingId, v)} />}
                </React.Fragment>
              );
            });
          })()}
          {visitList && waitingRows.map((w) => (
            <React.Fragment key={w.bookingId}>
            <div className="flex items-center gap-2.5 min-h-[38px] py-1 border-t border-separator-border opacity-60" data-visit-line data-waiting>
              <Check on={false} disabled />
              <span className="flex-1 min-w-0">
                <span className="block truncate">{w.name}<small className="text-text-tertiary text-caption-1-medium">{[w.minutes ? ` · ${w.minutes} min` : '', w.staff ? ` · ${w.staff}` : ''].join('')}</small></span>
                <small className="block text-caption-1-medium text-text-tertiary">Waiting for confirmation – confirm it to pay</small>
              </span>
              <span className="tabular-nums font-medium text-text-secondary">{fmt(w.price)}</span>
              {priceEdit && <PriceEditPencil id={w.bookingId} name={w.name} priceEdit={priceEdit} open={priceOpen} setOpen={setPriceOpen} />}
            </div>
            {priceEdit && priceOpen === w.bookingId && <PriceEditRow key={w.bookingId} id={w.bookingId} name={w.name} priceEdit={priceEdit} />}
            </React.Fragment>
          ))}
          {otherCandidates.length > 0 && (
            <div className="border-t border-separator-border">
              {otherCandidates.map((b) => {
                const on = checkedAddOns.has(b.bookingId);
                const earlier = b.amountDue !== undefined && b.amountDue !== null;
                const d = b.date ? new Date(`${b.date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
                return (
                  <React.Fragment key={b.bookingId}>
                  <div className="flex items-center gap-1 border-b border-separator-border last:border-b-0">
                  <button type="button" role="checkbox" aria-checked={on} onClick={() => toggleAddOn(b.bookingId)}
                    className="flex-1 min-w-0 flex items-center gap-2.5 h-[38px] text-left">
                    <Check on={on} />
                    <span className="flex-1 min-w-0 truncate">
                      {earlier ? 'Earlier balance' : svcName(b)}
                      <small className="text-text-tertiary text-caption-1-medium"> · {earlier ? `${svcName(b)} · ${b.bookingNumber || ''}${d ? `, ${d}` : ''}` : `${b.bookingNumber || ''} · same group`}</small>
                    </span>
                    <span className={`tabular-nums font-medium ${on ? '' : 'text-text-secondary'}`}>{fmt(bookingDue(b) + (!rowDiscMode && earlier && memberDelta(b.bookingId) === 0 ? Number(b.discountAmount ?? 0) : 0))}</span>
                  </button>
                  {priceEdit && !(lineEdit && canEditLine(b)) && <PriceEditPencil id={b.bookingId} name={svcName(b)} priceEdit={priceEdit} open={priceOpen} setOpen={setPriceOpen} />}
                  {lineEdit && linePencil(b)}
                  </div>
                  {on && showDiscount && discountAt === 'all' && discountRowField?.(b.bookingId)}
                  {priceEdit && priceOpen === b.bookingId && <PriceEditRow key={b.bookingId} id={b.bookingId} name={svcName(b)} priceEdit={priceEdit} />}
                  {on && <MemberLine st={memberState[b.bookingId]} onToggle={(v) => setMemberChoice(b.bookingId, v)} />}
                  </React.Fragment>
                );
              })}
            </div>
          )}
          {!rowDiscMode && !(showDiscount && discountAt === 'all') && (visitCandidates.length > 0 || otherCandidates.length > 0) && (() => { // the open discount form shows the total itself
            const total = round2((Number(booking.discount_amount ?? booking.discountAmount ?? 0) > 0 && !mainOff && !priceMove(booking, mainBookingId)?.discounted ? Number(booking.discount_amount ?? booking.discountAmount) : 0)
              + [...visitCandidates.filter((b) => !priceMove(b, b.bookingId)?.discounted), ...otherCandidates].filter((b) => isOn(b) && memberDelta(b.bookingId) === 0).reduce((sum, b) => sum + Number(b.discount_amount ?? b.discountAmount ?? 0), 0));
            return total > 0 ? (
              <div className="flex items-center h-[34px] border-t border-separator-border text-text-tertiary" data-total-discount>
                <span className="flex-1">Discount (all services)</span><span className="tabular-nums">−{fmt(total)}</span>{lineEdit && <span className="w-7 flex-none" aria-hidden="true" />}
              </div>
            ) : null;
          })()}
          {discountHostRef && headerMenu && showDiscount && discountAt === 'all' && (
            <div className="border-t border-separator-border"><div ref={discountHostRef} className="mt-1 mb-3" /></div>
          )}

          </div>


          {(skippedBookingsPreview.length > 0 || unallocatedNote) && (
            <div className="mt-3 flex items-start gap-2 px-3 py-2 rounded-lg bg-warning/10 border border-warning/30 text-caption-1-medium text-warning" data-testid="checkout-unallocated">
              <Icon name="AlertTriangle" size={13} className="mt-0.5 flex-none" />
              <span>{unallocatedNote || <>Entered amount won't cover {skippedBookingsPreview.map((s) => s.bookingNumber || s.bookingId).join(', ')}. {skippedBookingsPreview.length > 1 ? 'These stay' : 'This stays'} unpaid.</>}</span>
            </div>
          )}

          {activePendingReward && (
            <div className="mt-5 rounded-lg border border-warning/30 bg-warning/10 p-3 space-y-2">
              <div className="flex items-start gap-2 text-caption-1-medium text-warning">
                <Icon name="Gift" size={14} className="mt-0.5 flex-none" />
                <p>{activePendingReward.referredName} they referred has completed a visit. This customer has earned a referral reward.</p>
              </div>
              {canResolveReferralReward ? (
                <>
                  <input type="text" inputMode="decimal" value={rewardAmount} onChange={(e) => setRewardAmount(e.target.value.replace(/[^0-9.]/g, ''))}
                    placeholder="Wallet credit, e.g. 500 (blank = org default)"
                    className={CONTROL} />
                  <Button type="button" variant="outline" size="sm" onClick={handleResolveReferralReward} loading={rewardSubmitting} disabled={rewardSubmitting}>Apply as wallet credit</Button>
                  {rewardError && <p className="text-caption-1-medium text-error">{rewardError}</p>}
                </>
              ) : (
                <p className="text-caption-1-medium text-warning">Ask a manager or admin to apply this referral's wallet reward.</p>
              )}
            </div>
          )}

          {cp.available && <ProductsBlock cp={cp} guestName={guestName} disabled={busy} />}

          {(membershipUsable || referralWalletUsable || (referralReward?.vouchers || []).length > 0 || voucherPoolUsable || VOUCHER_ENABLED || packagesUsable) && (
            <div className="mt-5">
              <SectionLabel>Guest credit</SectionLabel>
              {membershipUsable && (
                <CreditRow icon="Wallet" title="Membership wallet"
                  applied={membershipCommitted > 0}
                  sub={membershipCommitted > 0 ? `${fmt(membershipCommitted)} applied · ${fmt(walletRemaining)} remains` : `${fmt(membership.balance)} available`}
                  onApply={() => applyCredit('Membership', membership.balance)}
                  onRemove={() => removeCredit((t) => t.paymentMode === 'Membership')} />
              )}
              {referralWalletUsable && (
                <CreditRow icon="Wallet" title="Referral wallet"
                  applied={referralWalletCommitted > 0}
                  sub={referralWalletCommitted > 0 ? `${fmt(referralWalletCommitted)} applied · ${fmt(referralWalletRemaining)} remains` : `${fmt(referralReward.walletBalance)} available`}
                  onApply={() => applyCredit('ReferralWallet', referralReward.walletBalance)}
                  onRemove={() => removeCredit((t) => t.paymentMode === 'ReferralWallet')} />
              )}
              {(referralReward?.vouchers || []).map((v) => {
                const applied = appliedVoucherReferralIds.includes(v.referralId);
                return (
                  <CreditRow key={v.referralId} icon="Gift" title={v.label || 'Referral voucher'} sub={`${fmt(v.value)} voucher`}
                    applied={applied}
                    onApply={() => { setTouched(true); applyReferralVoucher(v); }}
                    onRemove={() => removeCredit((t) => t.paymentMode === 'ReferralVoucher' && t.referralId === v.referralId)} />
                );
              })}
              {voucherPoolUsable && (
                <CreditRow icon="Ticket" title="Vouchers"
                  applied={voucherPoolCommitted > 0}
                  sub={voucherPoolCommitted > 0 ? `${fmt(voucherPoolCommitted)} applied · ${fmt(round2(voucherPoolBalance - voucherPoolCommitted))} remains` : `${fmt(voucherPoolBalance)} available`}
                  onApply={() => applyCredit('VoucherWallet', voucherPoolBalance)}
                  onRemove={() => removeCredit((t) => t.paymentMode === 'VoucherWallet' && !t.voucherId)} />
              )}
              {customerPackages.map((p) => {
                const selected = selectedPackageTender?.packageId === p.packageId;
                return (
                  <CreditRow key={p.packageId} icon="PackageCheck" title={p.packageName}
                    sub={`${p.sessionsRemaining} of ${p.sessionsTotal} sessions left`}
                    applied={selected}
                    disabledText={!selected && remaining <= 0 ? 'Booking already settled' : (!selected && tenders.length > 1 ? 'Clear other payments first' : null)}
                    onApply={() => { setTouched(true); redeemPackage(p); }}
                    onRemove={() => { setTouched(true); undoPackage(); }} />
                );
              })}
              {appliedVoucherBalances.map((v) => {
                const committed = voucherWalletCommittedByVoucher.get(v.voucherId) || 0;
                return (
                  <CreditRow key={v.voucherId} icon="Ticket" title={`Voucher ${v.code}`} applied
                    sub={`${fmt(committed)} applied · ${fmt(Math.max(0, round2(v.remainingBalance - committed)))} remains`}
                    onRemove={() => removeCredit((t) => t.paymentMode === 'VoucherWallet' && t.voucherId === v.voucherId)} />
                );
              })}
              {VOUCHER_ENABLED && (showVoucherSearch ? (
                <div className="mt-2">
                  <div className="flex items-center justify-between text-caption-1-medium text-text-tertiary mb-1.5">
                    <span>Redeem a voucher code</span>
                    <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label="Close voucher search" onClick={() => setShowVoucherSearch(false)} />
                  </div>
                  <VoucherSearchInline onSelect={applyVoucherCode} />
                </div>
              ) : (
                <LinkButton variant="primary" size="small" onClick={() => { setTouched(true); setShowVoucherSearch(true); }} className="mt-2">
                  <Icon name="Ticket" size={16} />Redeem a voucher code
                </LinkButton>
              ))}
            </div>
          )}

          {/* Tip: separate booking_tips write, never part of the total */}
          <div className="mt-5">
            <SectionLabel hint="Given to staff · not in the total">Tip</SectionLabel>
            {showTip ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-text-tertiary"><Icon name="Heart" size={14} strokeWidth={1.6} /></span>
                  <div className="relative flex-1">
                    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-caption-1-medium text-text-tertiary">NPR</span>
                    <AmountInput value={tip} onChange={setTip} placeholder="e.g. 200" aria-label="Tip amount"
                      className={`${CONTROL} pl-10! text-right font-medium tabular-nums`} />
                  </div>
                  <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label="Remove tip" onClick={() => { setShowTip(false); setTip(''); setTipRecipients([{ key: nextTipRecipientKey(), receivedBy: '', amount: '' }]); }} />
                </div>
                {Number(tip) > 0 && (
                  <div className="space-y-2 pl-6">
                    <div className="flex items-center justify-between text-caption-1-medium text-text-tertiary">
                      <span>Received by</span>
                      {tipRecipients.length > 1 && <span className="tabular-nums">{fmt(tipRecipientsTotal)} / {fmt(round2(Number(tip)))}</span>}
                    </div>
                    {tipRecipients.map((r) => (
                      <div key={r.key} className="flex items-center gap-2">
                        <div className="flex-1 min-w-0">
                          <CustomSelect value={r.receivedBy} onChange={(v) => updateTipRecipient(r.key, { receivedBy: v })}
                            options={branchStaffOptions.map((s) => ({ value: s.id, label: s.name }))} placeholder="Who got this tip?" searchable size="sm" />
                        </div>
                        {tipRecipients.length > 1 && (
                          <AmountInput value={r.amount} onChange={(v) => updateTipRecipient(r.key, { amount: v })} placeholder="0" aria-label="Recipient amount"
                            className={`${CONTROL} w-24! text-right tabular-nums`} />
                        )}
                        {tipRecipients.length > 1 && (
                          <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label="Remove recipient" onClick={() => removeTipRecipient(r.key)} />
                        )}
                      </div>
                    ))}
                    <LinkButton variant="primary" size="xs" onClick={addTipRecipient} leadingIcon={(p) => <Icon name="Plus" size={12} {...p} />}>Split with another person</LinkButton>
                  </div>
                )}
              </div>
            ) : (
              <LinkButton variant="primary" size="small" onClick={() => setShowTip(true)}>
                <Icon name="Heart" size={16} />Add a tip
              </LinkButton>
            )}
          </div>
        </div>

        {/* Right: amount due + tenders */}
        <div className="min-w-0 min-[960px]:min-h-0 flex flex-col">
         <div className="px-6 max-md:px-4 pt-5 flex-none">
          <div className="flex items-center justify-between gap-3 text-caption-1-medium text-text-tertiary">
            <span>Amount due</span>
            {memberSavings > 0 && <span className="inline-flex items-center gap-1.5 text-warning" data-member-saves><Icon name="Star" size={11} className="fill-current" strokeWidth={0} />Member saves NPR {fmt(memberSavings)}</span>}
          </div>
          <div className="text-[34px] leading-[1.1] font-semibold tracking-[-1.1px] mt-0.5 tabular-nums">
            {memberDeltaIncluded > 0 && <s className="text-body-medium font-normal text-text-tertiary tracking-normal mr-2 align-middle" data-was>{fmt(round2(grandTotal + memberDeltaIncluded))}</s>}
            <span className="text-[16px] font-medium text-text-tertiary tracking-normal mr-1.5">NPR</span>{fmt(grandTotal)}
          </div>
          {productsTotal > 0 && (
            <div className="text-caption-1-medium text-text-tertiary tabular-nums mt-0.5" data-due-split>{treatmentWord} <b className="font-medium text-text-secondary">{fmt(treatmentDue)}</b> · Products <b className="font-medium text-text-secondary">{fmt(productsTotal)}</b></div>
          )}
          <span className="sr-only" role="status" aria-live="polite">{productsTotal > 0 ? `Amount due NPR ${fmt(grandTotal)}: treatment ${fmt(treatmentDue)}, products ${fmt(productsTotal)}.` : ''}{busyFirst ? ` ${cp.busy[busyFirst].message}` : ''}</span>
          <div className="h-[3px] rounded-xs bg-background-secondary-default mt-3.5 mb-1.5 overflow-hidden"><i className={`block h-full transition-all ${leftover > 0.001 && entered > 0 ? 'bg-warning' : 'bg-accent-500'}`} style={{ width: `${dueFraction * 100}%` }} /></div>
          <div className="flex justify-between text-caption-1-medium text-text-tertiary">
            <span className="tabular-nums">{entered > 0 ? `${fmt(Math.min(entered, grandTotal))} of ${fmt(grandTotal)} covered` : 'Nothing entered yet'}</span>
            {leftover > 0.001
              ? <span className="text-warning tabular-nums">{fmt(leftover)} left</span>
              : fullyCovered && pendingQr.length > 0
                ? <span className="text-warning inline-flex items-center gap-1.5" data-testid="qr-status"><i className="w-1.5 h-1.5 rounded-full bg-warning" />Not confirmed yet</span>
                : fullyCovered && <span className="text-accent-600 inline-flex items-center gap-1"><Icon name="Check" size={12} strokeWidth={2.4} />Fully covered</span>}
          </div>

          {singleMode ? (
            <>
              <div className="mt-5 mb-2 text-caption-1-medium text-text-secondary">How is the guest paying?</div>
              {/* Method picker: the org's configured methods. In single-payment mode it changes the one row's method. */}
              <div className="flex gap-2 max-[959px]:overflow-x-auto max-[959px]:snap-x scrollbar-none [&::-webkit-scrollbar]:hidden" role="group" aria-label="Payment method">
                {topItems.map((item) => {
                  const on = itemIsActive(item);
                  const sub = on && item.subMethods?.length ? leafLabel(activeTender.paymentMode) : item.label;
                  return (
                    <Button key={item.value} variant={on ? 'primary' : 'secondary'} size="sm" aria-pressed={on} onClick={(e) => onSegClick(item, e.currentTarget)}
                      className="flex-auto min-w-0 max-[959px]:flex-none max-[959px]:snap-start max-[959px]:min-w-fit">
                      {on && <Icon name={methodIcon(item.value)} size={15} strokeWidth={1.6} className="flex-none" />}
                      <span className="min-[960px]:truncate whitespace-nowrap">{sub}</span>
                      {on && item.subMethods?.length > 0 && <Icon name="ChevronDown" size={12} className="flex-none opacity-60" />}
                    </Button>
                  );
                })}
                {moreItems.length > 0 && (
                  <Button variant={activeTender && moreItems.some(itemIsActive) ? 'primary' : 'secondary'} size="sm" aria-pressed={!!activeTender && moreItems.some(itemIsActive)} onClick={(e) => openPopover('more', null, e.currentTarget)}
                    className="flex-auto min-w-0 max-[959px]:flex-none max-[959px]:snap-start max-[959px]:min-w-fit">
                    <span className="min-[960px]:truncate">{activeTender && moreItems.some(itemIsActive) ? leafLabel(activeTender.paymentMode) : 'More'}</span>
                    <Icon name="ChevronDown" size={14} className={`flex-none text-text-secondary transition-transform`} />
                  </Button>
                )}
              </div>
            </>
          ) : (
            <div className="mt-5 flex items-baseline justify-between text-caption-1-medium">
              <span className="text-body-medium font-medium text-text-secondary">Payments</span>
              <span className="text-text-tertiary">Each row is one method</span>
            </div>
          )}
         </div>

         {error && (
           <div role="alert" className="mx-6 max-md:mx-4 mt-3 flex-none flex items-start gap-2 px-3 py-2.5 rounded-lg bg-error/5 border border-error/20 text-caption-1-medium text-error">
             <Icon name="AlertCircle" size={14} className="mt-0.5 flex-none" /><span>{friendlyCheckoutError(error).message}</span>
           </div>
         )}

         {/* Only this area scrolls: the payments list, split link, gap box, note */}
         <div className="relative flex-1 min-h-0">
          <div ref={listRef} onScroll={measureFade} className="min-[960px]:h-full min-[960px]:overflow-y-auto px-6 max-md:px-4 pt-3 pb-5" data-testid="checkout-scroll">
          {/* Tender list */}
          {tenders.length > 0 && (
            <div className="border border-border-button-default rounded-[10px]">
              {tenders.map((t, i) => {
                const credit = isCreditMode(t.paymentMode);
                const isMembership = t.paymentMode === 'Membership';
                const isReferralWallet = t.paymentMode === 'ReferralWallet';
                const isVoucherWallet = t.paymentMode === 'VoucherWallet';
                const isSessionPackage = t.paymentMode === 'SessionPackage';
                const isVoucherPoolRow = isVoucherWallet && !t.voucherId && voucherPoolUsable;
                const overWallet = isMembership && Number(t.amount) > Number(membership?.balance || 0);
                const overReferralWallet = isReferralWallet && Number(t.amount) > Number(referralReward?.walletBalance || 0);
                const overVoucherPool = isVoucherPoolRow && voucherPoolCommitted > voucherPoolBalance;
                const overVoucherWallet = isVoucherWallet && t.voucherId && (voucherWalletCommittedByVoucher.get(t.voucherId) || 0) > t.voucherRemainingBalance;
                const over = overWallet || overReferralWallet || overVoucherPool || overVoucherWallet;
                let hint = '';
                if (isMembership) hint = overWallet ? `Exceeds wallet balance (${fmt(membership?.balance || 0)})` : `${fmt(walletRemaining)} remains after this`;
                else if (isReferralWallet) hint = overReferralWallet ? `Exceeds balance (${fmt(referralReward?.walletBalance || 0)})` : `${fmt(referralWalletRemaining)} remains after this`;
                else if (isVoucherPoolRow) hint = overVoucherPool ? `Exceeds voucher balance (${fmt(voucherPoolBalance)})` : `${fmt(Math.max(0, round2(voucherPoolBalance - voucherPoolCommitted)))} voucher balance left`;
                else if (isVoucherWallet && t.voucherId) hint = overVoucherWallet ? `Exceeds this voucher (${fmt(t.voucherRemainingBalance)})` : `${fmt(Math.max(0, round2(t.voucherRemainingBalance - (voucherWalletCommittedByVoucher.get(t.voucherId) || 0))))} remains on voucher`;
                else if (isSessionPackage) hint = 'One session, covers this booking';
                else if (t.paymentMode === 'ReferralVoucher') hint = 'Referral voucher';
                if (productsTotal > 0 && isTreatmentOnly(t.paymentMode)) hint = `Covers the ${treatmentWordLower} only`;
                const isActive = i === activeTenderIdx && !credit;
                const isRest = i === restIdx;
                const label = tenderLabel(t);
                const usedElsewhere = new Set(tenders.filter((x, xi) => xi !== i && x.paymentMode).map((x) => String(x.paymentMode)));
                return (
                  <div key={i} data-row={i} className={i > 0 ? 'border-t border-separator-border' : ''}>
                    <div className="flex items-center gap-2.5 px-3 py-2.5" onFocusCapture={() => !credit && setActiveIdx(i)}>
                      {credit || singleMode ? (
                        <>
                          <span className="text-text-secondary flex-none"><Icon name={methodIcon(t.paymentMode)} size={16} strokeWidth={1.6} /></span>
                          <span className="flex-1 min-w-0">
                            <span className="block font-medium truncate">{label}</span>
                            {hint && <span className={`block text-caption-1-medium truncate tabular-nums ${over ? 'text-error' : 'text-text-tertiary'}`}>{hint}</span>}
                          </span>
                        </>
                      ) : (
                        <>
                          <Button variant="secondary" size="sm" data-method-trigger aria-haspopup="listbox" aria-expanded={menu?.idx === i} aria-label={`Method for row ${i + 1}: ${t.paymentMode ? label : 'not chosen'}`}
                            ref={(el) => { methodBtnRefs.current[i] = el; }}
                            onClick={() => (menu?.idx === i ? closeMenu() : openMenu(i))}
                            className="w-[168px] flex-none justify-start">
                            <span className="text-text-secondary flex-none"><Icon name={t.paymentMode ? methodIcon(t.paymentMode) : 'CircleDollarSign'} size={15} strokeWidth={1.6} /></span>
                            <span className={`flex-1 min-w-0 truncate whitespace-nowrap ${t.paymentMode ? 'font-medium' : 'text-text-tertiary'}`}>{t.paymentMode ? label : 'Choose method'}</span>
                            <Icon name="ChevronDown" size={13} className="flex-none opacity-60" />
                          </Button>
                          <span className="flex-1" />
                          {qrFor(t) && (isQrConfirmed(t) && qrUsable(t) ? (
                            <span className="inline-flex items-center gap-1 flex-none text-caption-1-medium" data-testid="qr-received">
                              <span className="inline-flex items-center gap-1 text-accent-600 font-medium"><Icon name="CheckCircle2" size={13} strokeWidth={2} />Received</span>
                              <Tooltip label="Undo" className="contents"><Button variant="ghost" size="xs" iconOnly iconName="Undo2" aria-label={`Undo: ${label} not received yet`} onClick={() => updateTender(i, { qrConfirmed: null })} /></Tooltip>
                            </span>
                          ) : (
                            <Button variant={qrOpenIdx === i ? 'ghost' : 'secondary'} size="xs" aria-label={`Show ${label} QR`} aria-expanded={qrOpenIdx === i} onClick={() => setQrOpenIdx(qrOpenIdx === i ? null : i)} className="flex-none">
                              <Icon name="QrCode" size={14} strokeWidth={1.6} />QR
                            </Button>
                          ))}
                        </>
                      )}
                      {(isSessionPackage || t.paymentMode === 'ReferralVoucher' ? (
                        <span className="w-[120px] text-right font-medium tabular-nums pr-2.5">{fmt(t.amount)}</span>
                      ) : isRest ? (
                        <Button variant="ghost" size="sm" aria-label={`${label} amount, rest of the bill: ${fmt(t.amount)}. Click to set it yourself`} onClick={() => overrideRest(i)} onFocus={() => overrideRest(i)}
                          className="w-[120px] flex-none">
                          <span className="flex w-full items-center justify-between">
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold tracking-[.04em]"><Icon name="Link2" size={11} strokeWidth={2.2} />REST</span>
                            <span className="text-body-medium font-medium tabular-nums">{fmt(t.amount)}</span>
                          </span>
                        </Button>
                      ) : (
                        <AmountInput
                          ref={(el) => { amountRefs.current[i] = el; if (i === 0) firstAmountRef.current = el; }}
                          value={t.amount} aria-label={`${label} amount`} disabled={!t.paymentMode}
                          onChange={(v) => updateTender(i, { amount: v })}
                          onBlur={(e) => { if (tenders.length > 1 && !(Number(t.amount) > 0) && !e.currentTarget.closest('[data-row]')?.contains(e.relatedTarget)) removeTender(i); }}
                          className={`${inputBase} ${over ? CONTROL_ERROR : isActive && tenders.length > 1 ? 'border-border-button-active' : ''}`} />
                      ))}
                      {(tenders.length > 1 || isSessionPackage) && (
                        <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label={`Remove ${label}`} onClick={() => { if (isSessionPackage) { setTouched(true); undoPackage(); } else if (credit) { setTouched(true); removeCredit((x) => x === t); if (tenders.length - 1 <= 1) setRestOn(true); } else dropRow(i); }} className="flex-none" />
                      )}
                    </div>
                    {qrFor(t) && (singleMode || (qrOpenIdx === i && !(isQrConfirmed(t) && qrUsable(t)))) && renderQrCard(t, i)}
                  </div>
                );
              })}
            </div>
          )}

          {restIdx >= 0 && (
            <p className="mt-2 text-caption-1-medium text-text-tertiary inline-flex items-start gap-1.5"><Icon name="Link2" size={12} className="mt-0.5 flex-none text-accent-600" /><span><b className="font-medium text-accent-600">Rest</b> = whatever the other rows don't cover. Type in it to set it yourself.</span></p>
          )}

          <div>
            <LinkButton variant="primary" size="xs" onClick={addSplit} className="mt-2.5 max-[959px]:min-h-11" leadingIcon={(p) => <Icon name={singleMode ? 'Split' : 'Plus'} size={13} strokeWidth={2} {...p} />}>
              {singleMode ? 'Split across methods' : 'Add another method'}
            </LinkButton>
          </div>

          <BusyNotice cp={cp} />

          {productsTotal > 0 && tenders.some((t) => isTreatmentOnly(t.paymentMode)) && (
            <div className="mt-3 flex items-start gap-2 rounded-lg bg-background px-3 py-2.5 text-caption-1-medium text-text-secondary" data-testid="treatment-only-note">
              <Icon name="Ticket" size={13} className="mt-0.5 flex-none text-text-tertiary" />
              <span>Service vouchers and packages pay for {treatmentWordLower}s, never products. Cash, card, wallets and the membership wallet can pay for anything.</span>
            </div>
          )}

          {walkInNoClient && (
            <div className="mt-3 rounded-[10px] border border-border-button-default bg-background px-3 py-2.5 text-caption-1-medium text-text-secondary" data-testid="walkin-pay-note">
              <div className="flex items-start gap-2"><Icon name="Info" size={14} className="flex-none mt-0.5" /><span>Walk-in: collect in full today, or add a client to use pay later, packages, memberships or wallet.</span></div>
              {onAddClient && <Button variant="secondary" size="sm" iconName="Plus" onClick={onAddClient} className="mt-2">Add client</Button>}
            </div>
          )}

          {leftover > 0.001 && productDue.belowProducts && (
            <div className="mt-3 relative rounded-[10px] border border-dashed border-warning/30 bg-warning/10 px-3 py-2.5" data-testid="checkout-gap" data-products-short>
              <div className="flex items-center gap-2 text-warning"><Icon name="AlertCircle" size={14} className="flex-none" /><span><b className="font-semibold tabular-nums">NPR {fmt(productDue.shortBy)}</b> short of the products</span></div>
              <p className="mt-1 text-caption-1-medium text-text-secondary">Products are always paid in full today. Only the {treatmentWordLower} can stay due, so you can't enter less than <b className="font-medium tabular-nums">{fmt(productsTotal)}</b> in cash, card or wallets.</p>
              <div className="mt-2"><Button variant="secondary" size="sm" iconName="Plus" onClick={addSplit}>Pay it with another method</Button></div>
            </div>
          )}

          {leftover > 0.001 && !productDue.belowProducts && (
            <div className="mt-3 relative rounded-[10px] border border-dashed border-warning/30 bg-warning/10 px-3 py-2.5" data-testid="checkout-gap">
              {!leaveDue ? (
                <>
                  <div className="flex items-center gap-2 text-warning"><Icon name="AlertCircle" size={14} className="flex-none" /><span><b className="font-semibold tabular-nums">NPR {fmt(leftover)}</b> not covered yet</span></div>
                  <div className="mt-2 flex items-center gap-2">
                    <Button variant="secondary" size="sm" iconName="Plus" onClick={addSplit}>Pay it with another method</Button>
                    {walkInNoClient
                      ? <span className="text-caption-1-medium text-warning" data-walkin-no-due>Add a client to leave a balance</span>
                      : <Button variant="ghost" size="sm" onClick={startLeaveDue}>Leave as due</Button>}
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between text-warning">
                    <span className="inline-flex items-center gap-2"><Icon name="AlertCircle" size={14} className="flex-none" /><span><b className="font-semibold tabular-nums">NPR {fmt(leftover)}</b> stays due</span></span>
                    <LinkButton variant="secondary" size="xs" onClick={() => setLeaveDue(false)}>Undo</LinkButton>
                  </div>
                  {productsTotal > 0 && <p className="mt-1 text-caption-1-medium text-warning" data-due-note>The products are paid in full; this is the treatment only.</p>}
                  <label htmlFor="due-holder" className="block text-caption-1-medium text-text-secondary mt-2 mb-1">Who is responsible for it? <span className="text-error">*</span></label>
                  <input id="due-holder" type="text" value={dueHolderName} autoComplete="off"
                    onChange={(e) => { setDueHolderName(e.target.value); setShowSuggestions(true); }}
                    onFocus={() => setShowSuggestions(true)}
                    onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
                    placeholder="Responsible person's name"
                    className={CONTROL} />
                  {showSuggestions && filteredSuggestions.length > 0 && (
                    <div className={`absolute z-dropdown left-3 right-3 mt-1 ${MENU_CARD} max-h-44 overflow-y-auto`}>
                      {filteredSuggestions.map((name) => (
                        <Button key={name} variant="ghost" size="sm" onMouseDown={() => { setDueHolderName(name); setShowSuggestions(false); }}
                          className="w-full justify-start">{name}</Button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <div className="mt-4">
            {showNotes ? (
              <Textarea value={notes} onChange={(v) => setNotes(v)} rows={2} placeholder="Note about this payment" aria-label="Payment note" autoFocus />
            ) : (
              <LinkButton variant="secondary" size="xs" onClick={() => setShowNotes(true)} className="max-[959px]:min-h-11" leadingIcon={(p) => <Icon name="StickyNote" size={13} strokeWidth={1.6} {...p} />}>Add a note</LinkButton>
            )}
          </div>

          {cashAmount > 0 && (() => {
            const cash = tenders[cashIdx];
            if (!cash.calc) {
              return (
                <div className="mt-2.5">
                  <LinkButton variant="secondary" size="xs" onClick={() => { focusReceivedRef.current = true; updateTender(cashIdx, { calc: true }); }} className="max-[959px]:min-h-11" leadingIcon={(p) => <Icon name="Calculator" size={13} strokeWidth={1.6} {...p} />}>Work out change</LinkButton>
                </div>
              );
            }
            const received = Number(cash.received) || 0;
            const diff = round2(received - cashAmount);
            return (
              <div className="mt-2.5 relative rounded-[10px] border border-border-button-default bg-background px-3 py-2.5" data-testid="change-calc">
                <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label="Close change calculator" onClick={() => updateTender(cashIdx, { calc: false, received: '' })} className="absolute top-2 right-2" />
                <div className="text-caption-1-medium text-text-tertiary pr-7">Cash to collect <b className="font-medium text-text-primary tabular-nums">NPR {fmt(cashAmount)}</b></div>
                <div className="mt-2 flex items-center gap-2 flex-wrap">
                  <span className="text-text-secondary">Guest handed over</span>
                  <div className="relative">
                    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-caption-1-medium text-text-tertiary">NPR</span>
                    <AmountInput value={cash.received || ''} aria-label="Cash received"
                      ref={(el) => { if (el && focusReceivedRef.current) { focusReceivedRef.current = false; el.focus(); } }}
                      onChange={(v) => updateTender(cashIdx, { received: v })}
                      className={`${CONTROL} w-[120px]! pl-9! text-right font-medium tabular-nums`} />
                  </div>
                  {quickCashOptions(cashAmount).map((v) => (
                    <Button key={v} variant={received === v ? 'ghost' : 'secondary'} size="xs" onClick={() => updateTender(cashIdx, { received: String(v) })} aria-pressed={received === v} className="tabular-nums">
                      {fmt(v)}
                    </Button>
                  ))}
                </div>
                <div className="mt-2 min-h-[22px] flex items-center" aria-live="polite" data-testid="change-result">
                  {!(received > 0) ? (
                    <span className="text-caption-1-medium text-text-tertiary">Tap a note or type what the guest handed over</span>
                  ) : diff > 0.001 ? (
                    <span className="text-text-secondary max-md:flex max-md:w-full max-md:justify-between max-md:rounded-lg max-md:bg-success/10 max-md:px-3 max-md:py-2 max-md:text-success">Give back <b className="text-[15px] font-semibold text-accent-600 tabular-nums">NPR {fmt(diff)}</b></span>
                  ) : diff < -0.001 ? (
                    <span className="text-warning tabular-nums">NPR {fmt(-diff)} short of the cash amount</span>
                  ) : (
                    <span className="text-text-secondary">Exact amount · no change</span>
                  )}
                </div>
              </div>
            );
          })()}

          </div>
          {fade.top && <div aria-hidden className="pointer-events-none absolute left-0 right-0 top-0 h-6 bg-linear-to-b from-white to-transparent" />}
          {fade.bottom && <div aria-hidden className="pointer-events-none absolute left-0 right-0 bottom-0 h-8 bg-linear-to-t from-white to-transparent" />}
         </div>
        </div>
      </div>

      {/* Footer */}
      <div className="min-h-[64px] pl-6 pr-5 py-2 flex items-center gap-3 border-t border-border-button-default flex-none flex-wrap max-md:flex-col max-md:items-stretch max-md:gap-2 max-md:px-4 max-md:pt-3 max-md:pb-[calc(12px+env(safe-area-inset-bottom))] max-md:shadow-[0_-6px_16px_rgba(14,13,12,.04)]">
        <span className="text-text-tertiary flex gap-4 tabular-nums max-md:justify-between max-md:order-1">
          <span>Total <b className="font-medium text-text-primary">{fmt(grandTotal)}</b></span>
          <span>Entered <b className="font-medium text-text-primary">{fmt(entered)}</b></span>
          <span>Left <b className="font-medium text-text-primary">{fmt(leftover)}</b></span>
        </span>
        {blockReason && <span className="ml-auto max-md:ml-0 max-md:order-3 max-md:text-center text-caption-1-medium text-warning text-right" data-testid="checkout-reason">{blockReason}</span>}
        <div className={`${blockReason ? '' : 'ml-auto'} flex items-center gap-2.5 max-md:order-2 max-md:ml-0`}>
          {!paidElsewhere && <Button variant="outline" onClick={requestClose} disabled={busy} className="max-md:hidden max-[959px]:h-11">Cancel</Button>}
          {paidElsewhere ? (
            <Button autoFocus onClick={requestClose} className="max-[959px]:h-11 max-md:flex-1 max-md:h-[52px]">Close</Button>
          ) : (
          <Tooltip label={blockReason || undefined} className="contents"><Button onClick={askCollect} disabled={!canSubmit} className="max-[959px]:h-11 max-md:flex-1 max-md:h-[52px] max-md:text-[16px]">
            {busy ? 'Recording…' : primaryLabel}
            {!busy && <kbd className="max-[959px]:hidden text-[10.5px] px-1.5 rounded-sm border border-white/25 bg-white/10 font-sans">↵</kbd>}
          </Button></Tooltip>
          )}
        </div>
      </div>

      {confirmPay && (
        <div className="absolute inset-0 z-10 rounded-[14px] bg-white/70 backdrop-blur-[2px] grid place-items-center">
          <div role="alertdialog" aria-label="Confirm payment" className="bg-white rounded-xl border border-border-button-default shadow-[0_12px_32px_-8px_rgba(14,13,12,.25)] p-5 w-[340px]">
            <div className="font-semibold text-body-medium">Collect NPR {fmt(entered)} by {payMethods}?</div>
            <p className="text-text-secondary mt-1">Check the method is right. Nothing is recorded until you confirm.</p>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmPay(false)}>Cancel</Button>
              <Button autoFocus onClick={() => { setConfirmPay(false); doSubmit(); }}>Yes, collect</Button>
            </div>
          </div>
        </div>
      )}
      {confirmDiscard && (
        <div className="absolute inset-0 z-10 rounded-[14px] bg-white/70 backdrop-blur-[2px] grid place-items-center">
          <div role="alertdialog" aria-label="Discard payment" className="bg-white rounded-xl border border-border-button-default shadow-[0_12px_32px_-8px_rgba(14,13,12,.25)] p-5 w-[340px]">
            <div className="font-semibold text-body-medium">Discard this payment?</div>
            <p className="text-text-secondary mt-1">What you entered here hasn't been recorded.</p>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" autoFocus onClick={() => setConfirmDiscard(false)}>Keep editing</Button>
              <Button variant="danger" onClick={() => onClose?.()}>Discard</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  // Backdrop: frosted, and a click outside does NOT close (a half-entered payment is too easy to lose).
  return createPortal(
    <div className="fixed inset-0 z-modal-overlay modal-backdrop-frost flex items-center justify-center p-4 max-md:p-0 max-md:items-end"
      onMouseDown={(e) => { if (e.target === e.currentTarget) e.preventDefault(); /* a click outside neither closes nor steals focus */ }}>
      {dialog}
      {popoverEl}
      {menuEl}
      {presentEl}
    </div>,
    document.body
  );
};

// Popover list used by the method picker (sub-methods of a group, or the "More" overflow).
// Portalled to <body> with fixed positioning so the dialog's scroll areas can't clip it.
const PopoverList = ({ rect, bounds, groups, activeValue, onPick, onClose }) => {
  const ref = useRef(null);
  useEffect(() => {
    const first = ref.current?.querySelector('button');
    first?.focus();
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [onClose]);
  const width = Math.max(rect.width, 200);
  const left = menuLeft(rect, width, bounds); // the "More" segment is the last one: its menu ends at its right edge, inside the dialog
  const flipUp = rect.bottom + 260 > window.innerHeight;
  return (
    <div ref={ref} role="menu"
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const btns = Array.from(ref.current.querySelectorAll('button'));
          const i = btns.indexOf(document.activeElement);
          btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]?.focus();
        }
      }}
      style={{ position: 'fixed', left, width, ...(flipUp ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }) }}
      className={`z-popover ${MENU_CARD} max-h-64 overflow-y-auto`}>
      {groups.map((g, gi) => (
        <div key={gi}>
          {g.title && <div className="px-2 pt-2 pb-1 text-caption-1-medium uppercase tracking-wide text-text-tertiary">{g.title}</div>}
          {g.items.map((it) => (
            <Button key={it.value} variant="ghost" size="sm" role="menuitem" onClick={() => onPick(it.value)}
              className={`w-full justify-start ${String(activeValue) === String(it.value) ? 'text-accent-600' : ''}`}>
              <Icon name={methodIcon(it.value)} size={18} strokeWidth={1.6} className="text-foreground-icon-secondary" />
              <span className="flex-1 truncate text-left">{it.label}</span>
              {String(activeValue) === String(it.value) && <Icon name="Check" size={16} strokeWidth={2.4} />}
            </Button>
          ))}
        </div>
      ))}
    </div>
  );
};

// Inline search box used inside a tender row once "Voucher" is picked from the
// Payment Method dropdown, before a specific voucher has been selected yet.
// Self-contained (owns its own debounced search state) so it can be dropped
// into any tender row without threading per-row search state through the
// parent's tenders array.
const VoucherSearchInline = ({ onSelect }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      const { data } = await searchVouchersForPayment(query.trim());
      if (cancelled) return;
      setResults(data || []);
      setSearching(false);
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query]);

  return (
    <div className="space-y-1">
      <div className="relative">
        <Icon name="Search" size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by voucher code, guest name, or phone..."
          className={`${CONTROL} ps-9!`}
        />
      </div>
      {searching && (
        <p className="font-caption text-caption-1-medium text-text-tertiary">Searching...</p>
      )}
      {results.length > 0 && (
        <div className="rounded-xl border border-border divide-y divide-border overflow-hidden">
          {results.map((v) => (
            <button
              key={v.voucher_id}
              type="button"
              onClick={() => onSelect(v)}
              className="w-full flex items-center justify-between px-3 py-2 text-left hover:bg-background spa-transition-fast"
            >
              <span className="min-w-0">
                <span className="block font-data font-data-medium text-caption-1-medium text-text-primary truncate">{v.voucher_code}</span>
                <span className="block font-caption text-caption-1-medium text-text-tertiary truncate">{v.guest_name}</span>
              </span>
              <span className="font-data font-data-medium text-body-medium text-accent-600 shrink-0 ml-2">
                {formatNPR(v.remaining_balance)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default PaymentModal;
