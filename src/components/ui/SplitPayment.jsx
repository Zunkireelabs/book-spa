import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, forwardRef } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../AppIcon';
import { getPaymentMethodQrs } from '../../services/api';
import { buildPaymentMethodTree, humanizePaymentMethod } from '../../services/paymentMethods';
import { isQrConfirmed, pendingQrRows, qrSignature } from '../../utils/paymentQr';
import { addSplitRow, dropSplitRow, leftToPay, resolveTenders, restIndex, round2, withRest } from '../../utils/splitTenders';
import Tooltip from 'components/ui/Tooltip';

// ONE split-payment control (ZNLY-460), shared by booking checkout's pieces and every form that collects money
// (membership enrol / top-up / renew, New package, New voucher). Checkout keeps its own tender state (wallet/credit rows,
// cash calculator, products-first) and imports only the parts below: methodIcon, AmountInput, MethodMenu, QrCard.

const METHOD_ICONS = [
  [/cash/i, 'Banknote'],
  [/qr|fonepay/i, 'QrCode'],
  [/card|visa|master/i, 'CreditCard'],
  [/esewa|khalti|ime|wallet|pay/i, 'Smartphone'],
  [/bank/i, 'Landmark'],
  [/cheque|check/i, 'FileText'],
];
export const methodIcon = (mode) => {
  if (mode === 'Membership' || mode === 'ReferralWallet') return 'Wallet';
  if (mode === 'VoucherWallet') return 'Ticket';
  if (mode === 'ReferralVoucher') return 'Gift';
  if (mode === 'SessionPackage') return 'PackageCheck';
  const hit = METHOD_ICONS.find(([re]) => re.test(String(mode)));
  return hit ? hit[1] : 'CircleDollarSign';
};

const fmt = (n) => Number(n || 0).toLocaleString('en-IN');

// Amount field: shows "1,800" while state keeps the raw "1800" (so every calculation downstream is untouched).
const sanitizeAmount = (s) => {
  const [a, ...rest] = String(s).replace(/[^0-9.]/g, '').split('.');
  return rest.length ? `${a}.${rest.join('')}` : a;
};
const formatAmountDisplay = (raw) => {
  if (raw == null || raw === '') return '';
  const [i, d] = String(raw).split('.');
  const intPart = i === '' ? '' : Number(i).toLocaleString('en-IN');
  return d === undefined ? intPart : `${intPart || '0'}.${d}`;
};
export const AmountInput = forwardRef(function AmountInput({ value, onChange, ...rest }, ref) {
  const innerRef = useRef(null);
  const caretRef = useRef(null); // count of digits/dots left of the caret after the last edit
  const display = formatAmountDisplay(value);
  useLayoutEffect(() => {
    const el = innerRef.current;
    if (caretRef.current == null || !el || document.activeElement !== el) { caretRef.current = null; return; }
    let seen = 0, pos = 0;
    while (pos < display.length && seen < caretRef.current) { if (/[0-9.]/.test(display[pos])) seen++; pos++; }
    el.setSelectionRange(pos, pos);
    caretRef.current = null;
  }, [display]);
  return (
    <input
      {...rest}
      ref={(el) => { innerRef.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el; }}
      type="text" inputMode="decimal" value={display}
      onChange={(e) => {
        const el = e.target;
        caretRef.current = (el.value.slice(0, el.selectionStart ?? el.value.length).match(/[0-9.]/g) || []).length;
        onChange(sanitizeAmount(el.value));
      }}
    />
  );
});

// Per-row method dropdown menu: grouped listbox (design-system pattern, never a native <select>), portalled so the
// scroll areas can't clip it. Methods already used on another row are shown disabled with "in use".
export const MethodMenu = ({ rect, tree, usedValues, activeValue, onPick, onClose }) => {
  const ref = useRef(null);
  const groups = useMemo(() => tree.map((item) => (item.subMethods && item.subMethods.length
    ? { title: item.label, items: item.subMethods }
    : { title: null, items: [item] })), [tree]);
  const flat = useMemo(() => groups.flatMap((g) => g.items.map((it) => ({ ...it, disabled: usedValues.has(String(it.value)) }))), [groups, usedValues]);
  const [hi, setHi] = useState(() => {
    const a = flat.findIndex((o) => !o.disabled && String(o.value) === String(activeValue));
    return a >= 0 ? a : flat.findIndex((o) => !o.disabled);
  });
  useEffect(() => {
    ref.current?.focus();
    const onDown = (e) => {
      if (ref.current?.contains(e.target) || e.target.closest?.('[data-method-trigger]')) return;
      onClose();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [onClose]);
  const move = (dir) => {
    if (!flat.some((o) => !o.disabled)) return;
    let i = hi;
    for (let n = 0; n < flat.length; n++) { i = (i + dir + flat.length) % flat.length; if (!flat[i].disabled) break; }
    setHi(i);
    requestAnimationFrame(() => ref.current?.querySelector(`#mm-opt-${i}`)?.scrollIntoView({ block: 'nearest' }));
  };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Home') { e.preventDefault(); setHi(flat.findIndex((o) => !o.disabled)); }
    else if (e.key === 'End') { e.preventDefault(); for (let i = flat.length - 1; i >= 0; i--) if (!flat[i].disabled) { setHi(i); break; } }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (hi >= 0 && !flat[hi].disabled) onPick(flat[hi].value); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === 'Tab') { e.preventDefault(); onClose(); }
  };
  const width = Math.max(rect.width, 224);
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
  const flipUp = rect.bottom + 330 > window.innerHeight && rect.top > 330;
  let idx = -1;
  return (
    <div ref={ref} role="listbox" tabIndex={-1} aria-label="Payment method" data-checkout-menu aria-activedescendant={hi >= 0 ? `mm-opt-${hi}` : undefined}
      onKeyDown={onKeyDown}
      style={{ position: 'fixed', left, width, ...(flipUp ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }) }}
      className="z-popover bg-white border border-[#E7E8E6] rounded-[10px] p-1 shadow-[0_12px_32px_-8px_rgba(14,13,12,.25)] max-h-[320px] overflow-y-auto text-[13px] outline-none">
      {groups.map((g, gi) => (
        <div key={gi}>
          {g.title && <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium uppercase tracking-[.04em] text-[#8A8A90]">{g.title}</div>}
          {g.items.map((it) => {
            idx += 1;
            const i = idx;
            const o = flat[i];
            const selected = String(activeValue) === String(it.value);
            return (
              <div key={it.value} id={`mm-opt-${i}`} role="option" aria-selected={selected} aria-disabled={o.disabled || undefined}
                onMouseEnter={() => !o.disabled && setHi(i)} onClick={() => !o.disabled && onPick(it.value)}
                className={`flex items-center gap-2 px-2.5 h-9 rounded-md select-none ${o.disabled ? 'text-[#B4B4BA] cursor-not-allowed' : 'cursor-pointer text-[#0E0D0C]'} ${hi === i && !o.disabled ? 'bg-[#F4F4F2]' : ''} ${selected ? 'font-medium text-primary' : ''}`}>
                <Icon name={methodIcon(it.value)} size={14} strokeWidth={1.6} className={o.disabled ? 'text-[#CFD0CC]' : 'text-[#515152]'} />
                <span className="flex-1 truncate">{it.label}</span>
                {o.disabled ? <span className="text-[11px] text-[#B4B4BA]">in use</span> : selected && <Icon name="Check" size={13} strokeWidth={2.4} />}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
};

// The QR card (ZNLY-337): the code, the method, what to collect, and (in a split) the row's own "Confirm … received". ONE card for
// booking checkout and every form. `single` = the lone method (the primary button confirms it, so no separate confirm here).
// `usable` false = the image failed, so staff take the payment as usual.
export const QrCard = ({ label, amount, where = '', url, usable, onBroken, single = false, onConfirm, onPresent }) => (
  <div className="border-t border-[#F1F1EF] px-3 py-3 flex gap-4" data-testid="qr-card">
    <div className="w-[140px] h-[140px] flex-none rounded-[8px] border border-[#E7E8E6] bg-white p-2 grid place-items-center">
      {usable
        ? <img src={url} alt={`${label} QR code`} onError={onBroken} className="w-full h-full object-contain" />
        : <Icon name="QrCode" size={28} strokeWidth={1.4} className="text-[#B4B4BA]" />}
    </div>
    <div className="min-w-0 flex-1 pt-1">
      <div className="text-[14px] font-semibold">{label}</div>
      <div className="text-[12.5px] text-[#515152] tabular-nums mt-0.5">NPR {fmt(amount)}{where ? ` · ${where}` : ''}</div>
      {usable ? (
        <>
          <p className="text-[12.5px] text-[#8A8A90] mt-2 leading-[1.5]">Ask the guest to scan and pay. Once the payment shows in your {label} app, confirm it {single ? 'below' : 'here'}.</p>
          <div className="mt-2.5 flex items-center gap-3 flex-wrap">
            {!single && (
              <button type="button" onClick={onConfirm}
                className="h-8 px-3 rounded-[7px] border border-[#E7E8E6] bg-white text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:bg-[#F7F7F5]">
                <Icon name="Check" size={13} strokeWidth={2.2} className="text-primary" />Confirm NPR {fmt(amount)} received
              </button>
            )}
            <button type="button" onClick={onPresent} className="text-primary font-medium text-[12.5px] inline-flex items-center gap-1.5 hover:underline">
              <Icon name="Maximize2" size={13} strokeWidth={2} />Present to guest
            </button>
          </div>
        </>
      ) : (
        <p className="text-[12.5px] text-[#8A8A90] mt-2 inline-flex items-center gap-1.5"><Icon name="AlertCircle" size={13} className="flex-none" />QR couldn&apos;t load. Take the payment as usual.</p>
      )}
    </div>
  </div>
);

// "Present to guest": the QR full screen. Only what the guest needs (QR, amount, method, who is being paid). Esc / ✕ / a click outside close
// only this overlay.
export const QrPresent = ({ label, where = '', url, amount, onBroken, onClose, onConfirm, confirmDisabled = false, reason = '', confirmRef = null }) => (
  <div className="fixed inset-0 z-notification flex items-center justify-center p-4 bg-[rgba(24,22,20,.86)] backdrop-blur-xl" data-testid="qr-present"
    role="dialog" aria-modal="true" aria-label={`${label} QR for the guest`}
    onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); onClose(); } }}>
    <div className="relative bg-white rounded-[16px] px-8 pt-7 pb-6 flex flex-col items-center text-center max-w-[calc(100vw-32px)] shadow-[0_24px_64px_-12px_rgba(14,13,12,.45)]">
      <button type="button" aria-label="Close QR" onClick={onClose}
        className="absolute top-3 right-3 w-8 h-8 rounded-md grid place-items-center text-[#8A8A90] hover:bg-[#F4F4F2]"><Icon name="X" size={18} /></button>
      {where && <div className="text-[13px] text-[#8A8A90]">{where}</div>}
      <div className="mt-0.5 text-[15px] font-semibold">{label}</div>
      <img src={url} alt={`${label} QR code`} onError={onBroken}
        className="mt-5 object-contain w-[min(calc(100vh-280px),480px)] h-[min(calc(100vh-280px),480px)] max-w-full" />
      <div className="mt-4 text-[30px] leading-none font-semibold tabular-nums"><span className="text-[15px] font-medium text-[#8A8A90] tracking-normal mr-1.5">NPR</span>{fmt(amount)}</div>
      <p className="text-[13px] text-[#8A8A90] mt-2">Scan with your banking or wallet app to pay</p>
      <button ref={confirmRef} type="button" onClick={onConfirm} disabled={confirmDisabled}
        className="mt-5 h-10 px-5 rounded-[9px] bg-primary text-white text-[13.5px] font-medium inline-flex items-center gap-2 hover:bg-primary/90 disabled:opacity-50 focus:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/25">
        <Icon name="Check" size={15} strokeWidth={2.2} />Confirm NPR {fmt(amount)} received
      </button>
      {reason && <p className="mt-2 text-[12px] text-[#B45309]">{reason}</p>}
    </div>
  </div>
);

// The org's static merchant QRs, loaded once. `map` holds only QRs that can be shown, so a failed one never gates a payment.
export function usePaymentQrs() {
  const [raw, setRaw] = useState({});
  const [broken, setBroken] = useState(() => new Set());
  useEffect(() => {
    let cancelled = false;
    getPaymentMethodQrs().then(({ data }) => { if (!cancelled) setRaw(data || {}); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const map = useMemo(() => Object.fromEntries(Object.entries(raw).filter(([m, q]) => q?.url && !broken.has(m))), [raw, broken]);
  return { map, raw, markBroken: (m) => setBroken((p) => (p.has(m) ? p : new Set(p).add(m))) };
}

const labelOf = (v, extraLeaves) => (extraLeaves.find((l) => l.value === v)?.label) || humanizePaymentMethod(v);

// Controlled: `rows` = { paymentMode, amount, qrConfirmed? }[]. ONE row: the amount follows `total` (no amount box) and
// "Split across methods" splits it. A new row starts with no method and its list open; the REST row auto-balances (type in it
// to set it yourself); methods already used show "in use"; "Left to pay" says what is missing. Wallet modes are only offered
// when the caller passes them as `extraLeaf` (New voucher's membership wallet); `rowHint(row)` adds a line under a row.
// `qrs` = usePaymentQrs(): a row whose method has a QR gets the QR card and a "Received" step the footer reason waits for.
const SplitPayment = ({ rows, onChange, total, paymentMethods, extraLeaf = null, rowHint = null, qrs = null, where = '', idPrefix = 'tnd', disabled = false, onSingleConfirm = null, submitDisabled = false, submitReason = '' }) => {
  const totalNum = round2(total);
  const extraLeaves = useMemo(() => (Array.isArray(extraLeaf) ? extraLeaf : extraLeaf ? [extraLeaf] : []).filter(Boolean), [extraLeaf]);
  const tree = useMemo(() => [...buildPaymentMethodTree(paymentMethods), ...extraLeaves], [paymentMethods, extraLeaves]);
  const single = rows.length === 1;
  const [restOn, setRestOn] = useState(true);
  const [menu, setMenu] = useState(null); // { idx, rect }
  const [pendingOpen, setPendingOpen] = useState(null);
  const [qrOpen, setQrOpen] = useState(null);
  const [presentIdx, setPresentIdx] = useState(null); // the row shown full screen to the guest
  const btnRefs = useRef([]);
  const rIdx = restIndex(rows, restOn);

  // REST = total minus every other row. A layout effect, so the row settles before the next keystroke (see ZNLY-228 in checkout).
  useLayoutEffect(() => {
    const next = withRest(rows, totalNum, restOn);
    if (next !== rows) onChange(next);
  }, [rows, totalNum, restOn]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (i, patch) => onChange(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const openMenu = (idx) => { const el = btnRefs.current[idx]; if (el) setMenu({ idx, rect: el.getBoundingClientRect() }); };
  // Closing the list without choosing drops a new row that still has no method.
  const closeMenu = () => { setMenu(null); if (rows.length > 1 && rows.some((r) => !r.paymentMode)) { const keep = rows.filter((r) => r.paymentMode); onChange(keep.length === 1 ? [{ ...keep[0], amount: '' }] : keep); } };
  useEffect(() => { if (pendingOpen != null) { openMenu(pendingOpen); setPendingOpen(null); } }, [pendingOpen, rows.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setQrOpen(null); setPresentIdx(null); }, [rows.length]);
  const choose = (value) => {
    const idx = menu?.idx; if (idx == null) return;
    setMenu(null); update(idx, { paymentMode: value, qrConfirmed: null });
    // A row added by "Split across methods" is typed in: its amount box takes focus once the method is chosen.
    if (rows.length > 1 && idx !== rIdx) requestAnimationFrame(() => document.getElementById(`${idPrefix}-amount-${idx}`)?.focus());
  };
  const addSplit = () => { if (rows.length === 1) setRestOn(true); onChange(addSplitRow(rows, totalNum)); setPendingOpen(rows.length); };
  const drop = (i) => { if (rows.length - 1 <= 1) setRestOn(true); onChange(dropSplitRow(rows, i)); };

  const qrMap = qrs?.map || {};
  const qrFor = (t) => (t.paymentMode && (single ? totalNum : Number(t.amount)) > 0 ? qrMap[t.paymentMode] || (qrs?.raw?.[t.paymentMode] ? { url: null } : null) : null);
  const usable = (t) => !!qrMap[t.paymentMode];
  const remaining = leftToPay(rows, totalNum);
  const entered = resolveTenders(rows, totalNum).reduce((s, t) => s + t.amount, 0);
  const pendingCount = splitPendingQr(rows, qrs, totalNum).length;
  const confirmRow = (i) => { update(i, { qrConfirmed: qrSignature({ ...rows[i], amount: rows.length === 1 ? totalNum : rows[i].amount }) }); setQrOpen(null); setPresentIdx(null); };
  const single0 = single ? rows[0] : null;

  return (
    <div data-split-payment id={idPrefix}>
      <p className="font-body font-body-medium text-[13px] text-text-primary mb-1.5">Payment</p>
      <div className="border border-[#E7E8E6] rounded-[10px]">
        {rows.map((t, i) => {
          const label = t.paymentMode ? labelOf(t.paymentMode, extraLeaves) : '';
          const hint = rowHint ? rowHint(t) : null;
          const isRest = i === rIdx;
          const qr = qrFor(t);
          const received = qr && isQrConfirmed(t);
          return (
            <div key={i} data-row={i} className={i > 0 ? 'border-t border-[#F1F1EF]' : ''}>
              <div className="flex items-center gap-2.5 px-3 py-2.5 max-md:flex-wrap">
                <button type="button" data-method-trigger aria-haspopup="listbox" aria-expanded={menu?.idx === i} disabled={disabled}
                  aria-label={`Method for row ${i + 1}: ${t.paymentMode ? label : 'not chosen'}`} ref={(el) => { btnRefs.current[i] = el; }}
                  onClick={() => (menu?.idx === i ? closeMenu() : openMenu(i))}
                  className={`h-8 max-md:h-11 ${single ? 'flex-1 min-w-0' : 'w-[168px] max-md:w-full max-md:flex-none'} rounded-[7px] border bg-white px-2.5 inline-flex items-center gap-2 text-left ${menu?.idx === i ? 'border-[#B9C7B6] ring-[3px] ring-primary/10' : 'border-[#E7E8E6] hover:bg-[#F7F7F5]'}`}>
                  <span className="text-[#515152] flex-none"><Icon name={t.paymentMode ? methodIcon(t.paymentMode) : 'CircleDollarSign'} size={15} strokeWidth={1.6} /></span>
                  <span className={`flex-1 min-w-0 truncate whitespace-nowrap ${t.paymentMode ? 'font-medium' : 'text-[#8A8A90]'}`}>{t.paymentMode ? label : 'Choose method'}</span>
                  <Icon name="ChevronDown" size={13} className="flex-none opacity-60" />
                </button>
                {single ? (
                  <span className="font-medium tabular-nums flex-none" data-testid="single-total">NPR {fmt(totalNum)}</span>
                ) : (
                  <>
                    <span className="flex-1 max-md:hidden" />
                    {qr && (received ? (
                      <span className="inline-flex items-center gap-1 flex-none text-[12px]" data-testid="qr-received">
                        <span className="inline-flex items-center gap-1 text-primary font-medium"><Icon name="CheckCircle2" size={13} strokeWidth={2} />Received</span>
                        <Tooltip label="Undo" className="contents"><button type="button" aria-label={`Undo: ${label} not received yet`} onClick={() => update(i, { qrConfirmed: null })}
                          className="w-[22px] h-[22px] max-md:w-11 max-md:h-11 rounded-md grid place-items-center text-[#8A8A90] hover:bg-[#F4F4F2]"><Icon name="Undo2" size={13} strokeWidth={1.8} /></button></Tooltip>
                      </span>
                    ) : (
                      <button type="button" aria-label={`Show ${label} QR`} aria-expanded={qrOpen === i} onClick={() => setQrOpen(qrOpen === i ? null : i)}
                        className={`h-8 max-md:h-11 px-2 rounded-[7px] border inline-flex items-center gap-1.5 text-[12px] font-medium flex-none ${qrOpen === i ? 'border-[#B9C7B6] bg-[#EEF3EC] text-primary' : 'border-[#E7E8E6] text-[#515152] hover:bg-[#F7F7F5]'}`}>
                        <Icon name="QrCode" size={14} strokeWidth={1.6} />QR
                      </button>
                    ))}
                    {isRest ? (
                      <button type="button" aria-label={`${label} amount, rest: ${fmt(t.amount)}. Click to set it yourself`} onClick={() => setRestOn(false)} onFocus={() => setRestOn(false)}
                        className="h-8 max-md:h-11 w-[120px] max-md:flex-1 flex-none rounded-[7px] bg-[#EEF3EC] px-2.5 inline-flex items-center justify-between text-primary">
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold tracking-[.04em]"><Icon name="Link2" size={11} strokeWidth={2.2} />REST</span>
                        <span className="text-[13px] font-medium tabular-nums">{fmt(t.amount)}</span>
                      </button>
                    ) : (
                      <AmountInput id={`${idPrefix}-amount-${i}`} aria-label={`Amount ${i + 1}`} value={t.amount} disabled={disabled || !t.paymentMode}
                        onChange={(v) => update(i, { amount: v })}
                        className={`h-8 max-md:h-11 w-[120px] max-md:flex-1 rounded-[7px] border bg-white px-2.5 text-right text-[13px] font-medium tabular-nums focus:outline-none focus:border-[#B9C7B6] focus:ring-[3px] focus:ring-primary/10 disabled:bg-[#FAFAF9] ${remaining < 0 && round2(t.amount) > 0 ? 'border-error' : 'border-[#E7E8E6]'}`} />
                    )}
                    <button type="button" aria-label={`Remove ${label || 'row'}`} onClick={() => drop(i)} disabled={disabled}
                      className="w-[22px] h-[22px] max-md:w-11 max-md:h-11 rounded-md grid place-items-center text-[#8A8A90] hover:bg-[#F4F4F2] flex-none"><Icon name="X" size={14} /></button>
                  </>
                )}
              </div>
              {hint && <p className={`px-3 pb-2 -mt-1 text-xs ${hint.error ? 'text-error' : 'text-[#8A8A90]'}`}>{hint.text}</p>}
              {qr && (single || (qrOpen === i && !received)) && (
                <QrCard label={label} amount={single ? totalNum : t.amount} where={where} url={qr.url} usable={usable(t)} single={single}
                  onBroken={() => qrs.markBroken(t.paymentMode)} onPresent={() => setPresentIdx(i)} onConfirm={() => confirmRow(i)} />
              )}
            </div>
          );
        })}
      </div>
      {rIdx >= 0 && (
        <p className="mt-2 text-[12px] text-[#8A8A90] inline-flex items-start gap-1.5"><Icon name="Link2" size={12} className="mt-0.5 flex-none text-primary" /><span><b className="font-medium text-primary">Rest</b> = whatever the other rows don&apos;t cover. Type in it to set it yourself.</span></p>
      )}
      <div>
        <button type="button" onClick={addSplit} disabled={disabled} className="mt-2.5 max-md:min-h-11 text-primary font-medium text-[12.5px] inline-flex items-center gap-1.5 hover:underline">
          <Icon name={single ? 'Split' : 'Plus'} size={13} strokeWidth={2} />{single ? 'Split across methods' : 'Add another method'}
        </button>
      </div>
      {!single && totalNum > 0 && (
        <div className="mt-3" data-testid="left-to-pay" aria-live="polite">
          <div className="h-[3px] rounded-sm bg-[#F1F1EF] mb-1.5 overflow-hidden"><i className={`block h-full transition-all ${remaining > 0.001 && entered > 0 ? 'bg-[#C99A2E]' : 'bg-primary'}`} style={{ width: `${Math.min(1, entered / totalNum) * 100}%` }} /></div>
          <div className="flex justify-between text-[12px] text-[#8A8A90]">
            <span className="tabular-nums">{entered > 0 ? `${fmt(Math.min(entered, totalNum))} of ${fmt(totalNum)} covered` : 'Nothing entered yet'}</span>
            {remaining > 0.001
              ? <span className="text-[#B45309] tabular-nums">{fmt(remaining)} left</span>
              : remaining < -0.001
                ? <span className="text-error tabular-nums">Over by NPR {fmt(-remaining)}</span>
                : pendingCount > 0
                  ? <span className="text-[#B45309] inline-flex items-center gap-1.5" data-testid="qr-status"><i className="w-1.5 h-1.5 rounded-full bg-warning" />Not confirmed yet</span>
                  : <span className="text-primary inline-flex items-center gap-1"><Icon name="Check" size={12} strokeWidth={2.4} />Fully covered</span>}
          </div>
        </div>
      )}
      {presentIdx != null && rows[presentIdx] && usable(rows[presentIdx]) && (
        <QrPresent label={labelOf(rows[presentIdx].paymentMode, extraLeaves)} where={where} url={qrMap[rows[presentIdx].paymentMode].url}
          amount={single ? totalNum : rows[presentIdx].amount} onBroken={() => { qrs.markBroken(rows[presentIdx].paymentMode); setPresentIdx(null); }}
          onClose={() => setPresentIdx(null)} onConfirm={() => { if (single) { setPresentIdx(null); onSingleConfirm?.(); } else confirmRow(presentIdx); }}
          confirmDisabled={single && submitDisabled} reason={single && submitDisabled ? submitReason : ''} />
      )}
      {menu && rows[menu.idx] && createPortal(
        <MethodMenu rect={menu.rect} tree={tree} usedValues={new Set(rows.filter((x, xi) => xi !== menu.idx && x.paymentMode).map((x) => String(x.paymentMode)))}
          activeValue={rows[menu.idx].paymentMode} onPick={choose} onClose={closeMenu} />,
        document.body
      )}
    </div>
  );
};

// Row indexes still waiting for "Confirm … received" (feed to splitReason). A lone QR method is confirmed by the primary button itself
// ("Confirm NPR X received", as in checkout), so it never gates.
export const splitPendingQr = (rows, qrs, total) => (rows.length === 1 ? [] : pendingQrRows(rows, qrs?.map || {}));

// The form's primary label: with ONE QR method it reads "Confirm NPR X received" (checkout's wording); otherwise `fallback`.
export const splitPrimaryLabel = (rows, qrs, total, fallback) => (
  rows.length === 1 && round2(total) > 0 && qrs?.map?.[rows[0].paymentMode] ? `Confirm NPR ${fmt(round2(total))} received` : fallback);

export default SplitPayment;
