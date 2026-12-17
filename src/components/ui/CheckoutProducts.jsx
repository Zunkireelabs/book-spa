import { NEPAL_TZ } from '../../utils/nepalTime';
import { StaffIcon } from '../GenderAvatars';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../AppIcon';
import { fetchCheckoutProducts, fetchGuestProductHistory, fetchProductSellers } from '../../services/api';
import { buildRows, matchesProductSearch, sizeCount } from '../../services/productsView';
import { canAddOne, capQty, lineTotal, netLineTotal, productsTotalOf, round2, stockLeft } from '../../services/checkoutAllocation';
import { useIndustry } from '../../hooks/useIndustry';
import Tooltip from 'components/ui/Tooltip';
import Button from 'components/ui/Button';
import { Select, SelectItem } from 'components/base/select/select';
import NumberField from './NumberField';
import { Checkbox as BoardCheckbox } from 'components/base/checkbox/checkbox';

// The Products block of Checkout (V26): "Add a product" → picker (what this guest bought before, then matches; stock here; sizes as
// chips; scan a barcode / type a SKU; out-of-stock greyed; items for sale only; never cost) → cart lines with a stepper capped at the
// stock left, one "Sold by" for the whole sale and a tap-to-override name under each item. The money rules live in
// services/checkoutAllocation; prices and stock are re-checked by the server when staff press Collect.

const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
const first = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const shortName = (n) => { const w = String(n || '').trim().split(/\s+/); return w.length > 1 ? `${w[0]} ${w[w.length - 1][0]}.` : (w[0] || ''); };

/**
 * State for the products at checkout. `enabled` = a booking and a branch are known. Lines are one per size:
 *   { variantId, productId, name, size, price, qty, stock (null = not counted), image, soldBy (undefined = follows the section) }
 * `seller` = the section's seller (a therapist id, or null for "No one"); it starts as the booking's therapist.
 */
export function useCheckoutProducts({ enabled, branchId, customerId, defaultSellerId }) {
  const { productsSoldByDefault } = useIndustry();
  const [rows, setRows] = useState(null);
  const [history, setHistory] = useState([]);
  const [sellers, setSellers] = useState([]);
  const [lines, setLines] = useState([]);
  const [seller, setSeller] = useState(defaultSellerId || null);
  const [sellerTouched, setSellerTouched] = useState(false);
  const [busy, setBusy] = useState({}); // variantId -> { left, message }

  useEffect(() => {
    if (!enabled || !branchId) return undefined;
    let live = true;
    fetchCheckoutProducts({ branchId }).then(({ data }) => { if (live && data) setRows(buildRows(data, branchId)); });
    fetchProductSellers({ branchId }).then(({ data }) => { if (live && data) setSellers(data); });
    return () => { live = false; };
  }, [enabled, branchId]);
  useEffect(() => {
    if (!enabled || !customerId) { setHistory([]); return undefined; }
    let live = true;
    fetchGuestProductHistory({ customerId }).then(({ data }) => { if (live && data) setHistory(data); });
    return () => { live = false; };
  }, [enabled, customerId]);
  // The booking's therapist arrives with the booking row; follow it until staff pick someone.
  useEffect(() => { if (!sellerTouched) setSeller(defaultSellerId || null); }, [defaultSellerId, sellerTouched]);

  const sellable = useMemo(() => (rows || []).filter((p) => p.isActive && p.sellAtCheckout && p.variants.some((v) => v.active && v.price > 0)), [rows]);
  // Shown when the industry sells products, or at least one item is marked for sale.
  const available = enabled && (productsSoldByDefault || sellable.length > 0);

  const variantIndex = useMemo(() => {
    const m = new Map();
    sellable.forEach((p) => p.variants.forEach((v) => m.set(v.id, { p, v })));
    return m;
  }, [sellable]);

  const add = useCallback((productRow, variant) => {
    setLines((cur) => {
      const stock = productRow.trackStock ? variant.qty : null;
      const at = cur.findIndex((l) => l.variantId === variant.id);
      if (at >= 0) return cur.map((l, i) => (i === at ? { ...l, qty: canAddOne(l.qty, l.stock) ? l.qty + 1 : l.qty } : l));
      if (stock != null && stock <= 0) return cur;
      return [...cur, { variantId: variant.id, productId: productRow.id, name: productRow.name, size: variant.name, price: variant.price, qty: 1, stock, image: productRow.imageUrl }];
    });
  }, []);
  const setQty = useCallback((variantId, qty) => {
    setBusy((b) => { if (!b[variantId]) return b; const n = { ...b }; delete n[variantId]; return n; });
    setLines((cur) => cur.map((l) => (l.variantId === variantId ? { ...l, qty: capQty(qty, l.stock), discount: 0 } : l))); // a new quantity restarts the discount
  }, []);
  // Discount in NPR for one whole line, kept under the line's list total (the server refuses a free line and anything over the role limit).
  const setDiscount = useCallback((variantId, value) => {
    setLines((cur) => cur.map((l) => {
      if (l.variantId !== variantId) return l;
      const gross = lineTotal(l.price, l.qty);
      const n = Math.max(0, Math.min(round2(Number(value) || 0), round2(gross - 1)));
      return { ...l, discount: n };
    }));
  }, []);
  // One % for every line at once ("whole discount"); each line can still be changed afterwards.
  const setAllDiscountPercent = useCallback((pct) => {
    const p = Math.max(0, Math.min(Number(pct) || 0, 100));
    setLines((cur) => cur.map((l) => {
      if (l.picked === false) return l; // only the ticked lines
      const gross = lineTotal(l.price, l.qty);
      return { ...l, discount: Math.max(0, Math.min(round2(gross * p / 100), round2(gross - 1))) };
    }));
  }, []);
  const togglePick = useCallback((variantId) => {
    setLines((cur) => cur.map((l) => (l.variantId === variantId ? { ...l, picked: l.picked === false } : l)));
  }, []);
  const remove = useCallback((variantId) => {
    setLines((cur) => cur.filter((l) => l.variantId !== variantId));
    setBusy((b) => { if (!b[variantId]) return b; const n = { ...b }; delete n[variantId]; return n; });
  }, []);
  const setItemSeller = useCallback((variantId, id) => {
    setLines((cur) => cur.map((l) => {
      if (l.variantId !== variantId) return l;
      const next = { ...l };
      if (id === 'section') delete next.soldBy; else next.soldBy = id;
      return next;
    }));
  }, []);
  const chooseSeller = useCallback((id) => { setSellerTouched(true); setSeller(id); }, []);

  /** The server said "<product>: only N left": mark the line, remember the stock it now has. */
  const markBusy = useCallback((variantId, left, message) => {
    setBusy((b) => ({ ...b, [variantId]: { left, message } }));
    setLines((cur) => cur.map((l) => (l.variantId === variantId ? { ...l, stock: left } : l)));
  }, []);
  const resolveBusy = useCallback((variantId, mode) => {
    const b = busy[variantId];
    if (!b) return;
    if (mode === 'remove' || b.left <= 0) remove(variantId);
    else setQty(variantId, b.left);
  }, [busy, remove, setQty]);

  const total = productsTotalOf(lines);
  const sellerOf = (l) => (l.soldBy !== undefined ? l.soldBy : seller);
  const payloadLines = lines.map((l) => ({ variantId: l.variantId, qty: l.qty, soldByTherapistId: sellerOf(l) || null, discount: Number(l.discount) || 0 }));
  return {
    available, rows, sellable, variantIndex, history, sellers, lines, seller, total, count: lines.length, busy, hasBusy: Object.keys(busy).length > 0,
    add, setQty, setDiscount, setAllDiscountPercent, togglePick, remove, setItemSeller, chooseSeller, markBusy, resolveBusy, sellerOf, payloadLines,
    sellerName: (id) => sellers.find((s) => s.id === id)?.name || '',
    reset: () => { setLines([]); setBusy({}); },
  };
}

// A floating list anchored to a button (portalled so the dialog's scroll areas cannot clip it). Esc closes only this list.
const Floating = ({ rect, width = 320, onClose, children, label, flip = true }) => {
  const ref = useRef(null);
  useEffect(() => {
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target) && !e.target.closest?.('[data-floating-trigger]')) onClose(); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [onClose]);
  const w = Math.min(width, window.innerWidth - 24);
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - w - 12));
  const up = flip && rect.bottom + 320 > window.innerHeight && rect.top > 320;
  return createPortal(
    <div ref={ref} aria-label={label} data-checkout-menu style={{ position: 'fixed', left, width: w, ...(up ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }) }}
      className="z-popover bg-background-primary-default border border-separator-border rounded-[10px] shadow-[0_12px_32px_-8px_rgba(14,13,12,.25)] text-body-2-regular">
      {children}
    </div>,
    document.body
  );
};

const Thumb = ({ image, name, size = 28, faded }) => (
  image
    ? <img src={image} alt="" className={`rounded-md object-cover flex-none border border-separator-border ${faded ? 'opacity-50' : ''}`} style={{ width: size, height: size }} />
    : <Tooltip label={name} className="contents"><span className={`rounded-md grid place-items-center flex-none bg-background-secondary-default text-text-tertiary ${faded ? 'opacity-60' : ''}`} style={{ width: size, height: size }} aria-hidden="true"><Icon name="Package" size={Math.round(size * .5)} /></span></Tooltip>
);

// "Sold by" listbox: the team, then "No one". Focus returns to the trigger on close. `current` is an id, null (No one) or 'section'.
// Who sold it (they earn the commission): BoardUI's Select. On a line, "Same as the sale" hands it back to the section's seller.
const SELLER_NONE = '__none';
const SellerSelect = ({ cp, variantId = null, sectionName, disabled, size, className }) => {
  const isLine = variantId != null;
  const line = isLine ? cp.lines.find((x) => x.variantId === variantId) : null;
  const current = isLine ? (line?.soldBy ?? 'section') : cp.seller;
  const selectedKey = current === 'section' ? 'section' : current == null ? SELLER_NONE : String(current);
  const items = [
    ...(isLine ? [{ id: 'section', label: `Same as the sale${sectionName ? ` (${shortName(sectionName)})` : ''}` }] : []),
    ...cp.sellers.map((x) => ({ id: String(x.id), label: x.name })),
    { id: SELLER_NONE, label: 'No one' },
  ];
  const credited = isLine ? cp.sellerOf(line) : cp.seller;
  const name = credited ? shortName(cp.sellerName(credited)) : null;
  const onPick = (k) => {
    const id = k === SELLER_NONE ? null : k === 'section' ? 'section' : cp.sellers.find((x) => String(x.id) === k)?.id;
    if (isLine) cp.setItemSeller(variantId, id); else cp.chooseSeller(id);
  };
  return (
    <Select size={size} className={className} popoverClassName="z-popover min-w-56" isDisabled={disabled} items={items} selectedKey={selectedKey} onSelectionChange={onPick}
      aria-label={isLine ? `${line?.name}: credited to ${name || 'no one'}. Change` : `Sold by ${name || 'no one'}. Change who sold these`}
      renderValue={() => <><StaffIcon size={12} /><span className="truncate">{isLine ? (name || 'No one') : `Sold by ${name || 'no one'}`}</span></>}>
      {(o) => <SelectItem id={o.id} textValue={o.label}>{o.label}</SelectItem>}
    </Select>
  );
};

// The picker: a combobox + listbox. Arrow keys move, Enter adds, an exact SKU / barcode adds at once, Esc closes only the picker.
const Picker = ({ rect, cp, guestName, onClose, returnFocus }) => {
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  const ql = q.trim().toLowerCase();
  const exact = useMemo(() => {
    if (!ql) return null;
    const hits = [];
    cp.sellable.forEach((p) => p.variants.forEach((v) => { if (v.active && (String(v.sku).toLowerCase() === ql || String(v.barcode).toLowerCase() === ql)) hits.push({ p, v }); }));
    return hits.length === 1 ? hits[0] : null;
  }, [ql, cp.sellable]);

  const boughtIds = cp.history.map((h) => cp.variantIndex.get(h.variantId)?.p.id).filter(Boolean);
  const bought = useMemo(() => {
    if (ql) return [];
    const seen = new Set();
    return boughtIds.filter((id) => !seen.has(id) && seen.add(id)).map((id) => cp.sellable.find((p) => p.id === id)).filter(Boolean);
  }, [ql, boughtIds.join(','), cp.sellable]); // eslint-disable-line react-hooks/exhaustive-deps
  const matches = useMemo(() => {
    const list = ql ? cp.sellable.filter((p) => matchesProductSearch(p, ql)) : cp.sellable.filter((p) => !bought.some((b) => b.id === p.id));
    return list.slice(0, 30);
  }, [ql, cp.sellable, bought]);
  const flat = [...bought, ...matches];

  const addPick = (p, v) => { cp.add(p, v); onClose(); setTimeout(() => returnFocus?.focus?.(), 0); };
  // The size Enter adds for a product: the first one in stock (a single size = that size).
  const defaultSize = (p) => p.variants.filter((v) => v.active && v.price > 0).find((v) => !p.trackStock || v.qty > 0) || null;
  const lastBought = (p) => cp.history.find((h) => cp.variantIndex.get(h.variantId)?.p.id === p.id);

  useEffect(() => { if (exact) addPick(exact.p, exact.v); }, [exact]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setHi(0); }, [ql]);

  const Row = ({ p, i, sub }) => {
    const sizes = p.variants.filter((v) => v.active && v.price > 0);
    const multi = sizeCount(p) > 1;
    const def = defaultSize(p);
    const out = p.trackStock && !def;
    const others = p.othersTotal > 0 ? `${p.others[0].qty} at ${p.others[0].name}` : '';
    const price = p.priceVaries ? `from ${fmt(p.priceFrom)}` : fmt(p.priceFrom);
    return (
      <div id={`prod-opt-${i}`} role="option" aria-selected={i === hi} aria-disabled={out || undefined}
        onMouseEnter={() => setHi(i)} onClick={() => { if (!multi && def) addPick(p, def); }}
        className={`px-3 py-2 flex items-start gap-3 ${out ? 'opacity-55 cursor-not-allowed' : multi ? '' : 'cursor-pointer'} ${i === hi ? 'bg-background-primary-hover' : ''}`}>
        <Thumb image={p.imageUrl} name={p.name} size={32} faded={out} />
        <div className="min-w-0 flex-1">
          <div className="font-medium truncate">{p.name}</div>
          {multi ? (
            <div className="flex flex-wrap gap-1.5 mt-1">
              {sizes.map((v) => {
                const empty = p.trackStock && v.qty <= 0;
                return (
                  <Button key={v.id} variant="secondary" size="xs" disabled={empty} onClick={(e) => { e.stopPropagation(); addPick(p, v); }}>
                    <b className="font-medium">{v.name || 'Standard'}</b> <span className={empty ? '' : 'text-text-tertiary'}>{p.trackStock ? (empty ? '0 left' : `${v.qty} left`) : ''}</span>
                  </Button>
                );
              })}
            </div>
          ) : (
            <div className="text-caption-1-regular text-text-tertiary truncate">{out ? `Out of stock here${others ? ` · ${others}` : ''}` : sub || [p.brand, sizes[0]?.name, p.category].filter(Boolean).join(' · ') || '—'}</div>
          )}
        </div>
        <div className="text-right flex-none tabular-nums">
          <div className="font-medium">{price}</div>
          {!multi && <div className="text-caption-1-regular text-text-tertiary">{p.trackStock ? (out ? '' : `${def.qty} left`) : 'Not counted'}</div>}
        </div>
      </div>
    );
  };

  const empty = flat.length === 0;
  return (
    <Floating rect={rect} width={400} onClose={onClose} label="Add a product" flip={false}>
      <div className="px-3 h-11 flex items-center gap-2 border-b border-separator-border">
        <Icon name="Search" size={14} className="text-text-tertiary flex-none" />
        <input ref={inputRef} role="combobox" aria-expanded="true" aria-controls="prod-listbox" aria-autocomplete="list" aria-activedescendant={flat[hi] ? `prod-opt-${hi}` : undefined}
          aria-label="Search products by name, brand, SKU or barcode" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search, or scan a barcode"
          className="flex-1 min-w-0 h-full bg-transparent border-0 shadow-none outline-none focus:outline-none focus:ring-0 focus:shadow-none focus-visible:outline-none focus-visible:shadow-none text-body-2-regular placeholder:text-text-tertiary"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setHi((i) => Math.min(flat.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((i) => Math.max(0, i - 1)); }
            else if (e.key === 'Enter') {
              e.preventDefault(); e.stopPropagation();
              if (exact) { addPick(exact.p, exact.v); return; }
              const p = flat[hi]; const v = p && defaultSize(p);
              if (p && v) addPick(p, v);
            } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); setTimeout(() => returnFocus?.focus?.(), 0); }
          }} />
        <span className="text-[10.5px] font-medium text-text-tertiary border border-separator-border rounded-sm px-1.5 py-px flex-none inline-flex items-center gap-1"><Icon name="ScanLine" size={11} />SCAN</span>
      </div>
      <div id="prod-listbox" role="listbox" aria-label="Products" className="max-h-[300px] overflow-y-auto py-1">
        {bought.length > 0 && <div className="px-3 pt-2 pb-1 text-caption-2-medium uppercase tracking-[.04em] text-text-tertiary">{first(guestName) || 'Guest'} bought before</div>}
        {bought.map((p, i) => <Row key={`b${p.id}`} p={p} i={i} sub={(() => { const h = lastBought(p); const v = h && cp.variantIndex.get(h.variantId)?.v; return h ? `${v?.name ? `${v.name} · ` : ''}last bought ${new Date(h.lastBoughtAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: NEPAL_TZ })}` : ''; })()} />)}
        {matches.length > 0 && <div className="px-3 pt-2 pb-1 text-caption-2-medium uppercase tracking-[.04em] text-text-tertiary">{ql ? `Matches “${q.trim()}”` : (bought.length ? 'More products' : 'Products')}</div>}
        {matches.map((p, j) => <Row key={p.id} p={p} i={bought.length + j} />)}
        {empty && <div className="px-3 py-6 text-center text-text-tertiary" role="status">{cp.rows ? (ql ? `Nothing for “${q.trim()}”` : 'No products are for sale here yet') : 'Loading…'}</div>}
      </div>
      <div className="px-3 h-11 flex items-center justify-between text-caption-2-regular text-text-tertiary border-t border-separator-border">
        <span>↑↓ move · ↵ add · scan or type a SKU</span>
        <Button variant="secondary" size="xs" onClick={() => { onClose(); setTimeout(() => returnFocus?.focus?.(), 0); }} data-picker-cancel>Cancel</Button>
      </div>
    </Floating>
  );
};

/** The "Products" section of the left column. */
export const ProductsBlock = ({ cp, guestName, disabled }) => {
  const [picker, setPicker] = useState(null); // rect
  const addRef = useRef(null);

  const openPicker = useCallback(() => { if (addRef.current) setPicker(addRef.current.getBoundingClientRect()); }, []);
  // "P" opens the picker anywhere in the dialog when nothing is being typed.
  useEffect(() => {
    if (disabled) return undefined;
    const onKey = (e) => {
      if (e.key.toLowerCase() !== 'p' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || t.getAttribute?.('role') === 'combobox')) return;
      if (document.querySelector('[data-checkout-menu], [data-testid="qr-present"]')) return;
      e.preventDefault();
      openPicker();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [disabled, openPicker]);

  const sectionSeller = cp.sellerName(cp.seller);
  const hasLines = cp.lines.length > 0;
  return (
    <div className="mt-5" data-products-block>
      <div className="flex items-center justify-between mb-2">
        <span className="text-caption-2-medium text-text-tertiary tracking-[.04em] uppercase">Products</span>
        {hasLines ? (
          <SellerSelect cp={cp} sectionName={sectionSeller} disabled={disabled} size="sm" className="max-w-[190px]" />
        ) : <span className="text-caption-2-regular text-text-tertiary">Optional</span>}
      </div>

      {cp.lines.map((l) => {
        const busy = cp.busy[l.variantId];
        const left = stockLeft(l.stock, 0);
        const seller = cp.sellerOf(l);
        const overridden = l.soldBy !== undefined && l.soldBy !== cp.seller;
        return (
          <div key={l.variantId} data-line={l.variantId} className={`flex items-center gap-2 py-2 border-b border-separator-border last:border-b-0 ${busy ? 'bg-warning/10 -mx-2 px-2 rounded-lg border-b-0' : ''}`}>
            <span className="flex-none"><BoardCheckbox size="md" aria-label={`Include ${l.name} in the discount`} isSelected={l.picked !== false} isDisabled={disabled} onChange={() => cp.togglePick(l.variantId)} /></span>
            <Thumb image={l.image} name={l.name} />
            <div className="min-w-0 flex-1">
              <Tooltip label={`${l.name}${l.size ? ` · ${l.size}` : ''}`} className="contents"><div className="font-medium truncate">{l.name}{l.size ? ` · ${l.size}` : ''}</div></Tooltip>
              <div className="text-caption-1-regular text-text-tertiary flex items-center gap-1 min-w-0">
                {busy
                  ? <span className="text-warning truncate inline-flex items-center gap-1" role="status"><Icon name="AlertCircle" size={11} />Only {busy.left} left now</span>
                  : <span className="whitespace-nowrap">{l.stock == null ? 'Not counted' : `${left} left`}</span>}
                <span aria-hidden="true">·</span>
                <SellerSelect cp={cp} variantId={l.variantId} sectionName={sectionSeller} disabled={disabled} size="sm" className="min-w-0" />
              </div>
            </div>
            <div className="flex items-center h-8 border border-separator-border rounded-[7px] bg-background-primary-default flex-none" role="group" aria-label={`Quantity of ${l.name}`}>
              <Button variant="ghost" size="xs" iconOnly iconName="Minus" aria-label="One fewer" className="disabled:bg-transparent!" disabled={disabled || l.qty <= 1} onClick={() => cp.setQty(l.variantId, l.qty - 1)} />
              <span className="w-5 text-center tabular-nums font-medium" aria-live="polite">{l.qty}</span>
              <Button variant="ghost" size="xs" iconOnly iconName="Plus" className="disabled:bg-transparent!" aria-label={canAddOne(l.qty, l.stock) ? 'One more' : `No more in stock (${l.stock} left)`} disabled={disabled || !canAddOne(l.qty, l.stock)} onClick={() => cp.setQty(l.variantId, l.qty + 1)} />
            </div>
            <div className="w-[58px] text-right flex-none">
              <div className="font-medium tabular-nums">{fmt(netLineTotal(l))}</div>
              {l.discount > 0 && <div className="text-caption-2-regular text-text-tertiary tabular-nums line-through">{fmt(lineTotal(l.price, l.qty))}</div>}
              {!(l.discount > 0) && l.qty > 1 && <div className="text-caption-2-regular text-text-tertiary tabular-nums">{fmt(l.price)} each</div>}
            </div>
            <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label={`Remove ${l.name}`} disabled={disabled} onClick={() => cp.remove(l.variantId)} />
          </div>
        );
      })}
      {cp.lines.length > 0 && <AllDiscount cp={cp} disabled={disabled} />}

      <Button ref={addRef} variant={hasLines ? 'ghost' : 'secondary'} size="sm" iconName="Plus" data-floating-trigger data-add-product aria-haspopup="listbox" aria-expanded={!!picker} disabled={disabled} onClick={openPicker} className={hasLines ? 'mt-2' : undefined}>Add a product{!hasLines && <kbd className="ml-1 max-[959px]:hidden text-[10.5px] font-medium text-text-tertiary border border-separator-border rounded-sm px-1.5 py-px bg-white font-sans">P</kbd>}</Button>

      {picker && <Picker rect={picker} cp={cp} guestName={guestName} onClose={() => setPicker(null)} returnFocus={addRef.current} />}
    </div>
  );
};

/** "Discount all": one % applied to every product line (each line can be changed after). */
const AllDiscount = ({ cp, disabled }) => {
  const [pct, setPct] = useState('');
  const [open, setOpen] = useState(false);
  // Once a ticked product carries a discount the field is replaced by one button that takes it off again.
  if (cp.lines.some((l) => l.picked !== false && l.discount > 0)) return (
    <div className="flex items-center gap-2 py-2 border-b border-separator-border text-caption-1-regular text-text-secondary" data-all-discount>
      <span className="flex-1 min-w-0 truncate">Discount on ticked products</span>
      <Button variant="secondary" disabled={disabled} onClick={() => cp.setAllDiscountPercent(0)}>Remove discount</Button>
    </div>
  );
  if (!open) return (
    <div className="flex items-center gap-2 py-2 border-b border-separator-border text-caption-1-regular text-text-secondary" data-all-discount>
      <span className="flex-1 min-w-0 truncate">Discount on ticked products</span>
      <Button variant="secondary" disabled={disabled} onClick={() => setOpen(true)}>Add discount</Button>
    </div>
  );
  return (
    <div className="flex items-center gap-2 py-2 border-b border-separator-border text-caption-1-regular text-text-secondary" data-all-discount>
      <span className="flex-1 min-w-0 truncate">Discount on ticked products</span>
      <span className="w-16"><NumberField hideSteppers min="0" max="100" value={pct} placeholder="0" disabled={disabled} aria-label="Discount for the ticked products in percent" onChange={(e) => setPct(e.target.value)} /></span>
      <span>%</span>
      <Button variant="secondary" onClick={() => { setPct(''); setOpen(false); }} disabled={disabled}>Cancel</Button>
      <Button disabled={disabled} onClick={() => { if (Number(pct) > 0) { cp.setAllDiscountPercent(pct); setPct(''); setOpen(false); } }}>Apply</Button>
    </div>
  );
};

/** Right column, under the payments: the line the server could not fill, with the two one-click fixes. */
export const BusyNotice = ({ cp }) => {
  const entries = Object.entries(cp.busy);
  if (entries.length === 0) return null;
  return (
    <div role="alert" className="mt-3 rounded-[10px] border border-dashed border-warning/40 bg-warning/10 px-3 py-2.5 space-y-2.5" data-testid="checkout-busy">
      {entries.map(([variantId, b]) => {
        const l = cp.lines.find((x) => x.variantId === variantId);
        return (
          <div key={variantId}>
            <div className="flex items-start gap-2 text-warning font-medium"><Icon name="AlertCircle" size={14} className="mt-0.5 flex-none" /><span>{b.message}</span></div>
            <div className="mt-2 flex gap-2">
              {b.left > 0 && l && <Button variant="secondary" size="sm" onClick={() => cp.resolveBusy(variantId, 'change')} data-busy-change>Change to {b.left}</Button>}
              <Button variant="secondary" size="sm" onClick={() => cp.resolveBusy(variantId, 'remove')} data-busy-remove>Remove it</Button>
            </div>
          </div>
        );
      })}
    </div>
  );
};
