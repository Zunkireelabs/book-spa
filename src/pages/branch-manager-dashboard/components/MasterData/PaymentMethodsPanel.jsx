import Toast from 'components/ui/Toast';
import { SettingsAction } from '../Settings/SettingsKit';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../../../../components/AppIcon';
import Button from '../../../../components/ui/Button';
import ConfirmDialog from '../../../../components/ui/ConfirmDialog';
import { useFlashRow } from '../../../../components/ui/PanelFormKit';
import PaymentMethodFormPanel from './PaymentMethodFormPanel';
import { friendlyError } from '../../../../utils/friendlyError';
import { useOrg } from '../../../../contexts/OrgContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { updateOrgPaymentMethods, getPaymentMethodQrs, uploadPaymentMethodQr, removePaymentMethodQr, syncPaymentMethodQrs } from '../../../../services/api';
import { humanizePaymentMethod } from '../../../../services/paymentMethods';
import { isQrCapableMethod, validateQrFile, QR_MIME_TYPES } from '../../../../utils/paymentQr';
import Tooltip from 'components/ui/Tooltip';
import { RowMenu } from 'components/ui/TableKit';

const METHOD_ICONS = {
  Cash: 'Banknote',
  Card: 'CreditCard',
  MobileBanking: 'Smartphone',
  Cheque: 'FileText',
  Esewa: 'Wallet',
  Khalti: 'Wallet',
  'Digital Wallet': 'Wallet',
};

// A method entry is either a plain string (leaf) or { name, subMethods } (a group).
const entryName = (m) => (typeof m === 'string' ? m : m.name);
const entrySubMethods = (m) => (typeof m === 'string' ? [] : m.subMethods || []);

// One QR-capable method (admin only): the image and Replace / Remove, or a dashed tile with "Add QR".
const QrTile = ({ method, qr, busy, onPick, onRemove }) => {
  const inputRef = useRef(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [qr?.url]);
  const pick = () => inputRef.current?.click();
  return (
    <div className={`flex items-center gap-3 rounded-xl border border-border-button-default p-2.5 ${qr ? '' : 'border-dashed'}`} data-qr-slot={method}>
      <input ref={inputRef} type="file" accept={QR_MIME_TYPES.join(',')} className="hidden" aria-label={`QR image for ${method}`}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPick(method, f); }} />
      <span className="size-12 shrink-0 rounded-lg border border-border-button-default grid place-items-center text-text-secondary overflow-hidden">
        {qr?.url && !broken ? <img src={qr.url} alt={`${method} QR`} onError={() => setBroken(true)} className="size-full object-contain" /> : <Icon name="QrCode" size={22} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body-medium text-text-primary">{humanizePaymentMethod(method)}</span>
        {busy ? (
          <span className="inline-flex items-center gap-1.5 text-caption-1-medium text-text-secondary"><Icon name="Loader2" size={13} className="animate-spin" />Uploading…</span>
        ) : qr ? (
          <span className="flex gap-1">
            <Button variant="ghost" size="xs" onClick={pick}>Replace</Button>
            <Button variant="ghost" size="xs" onClick={() => onRemove(method)}>Remove</Button>
          </span>
        ) : (
          <Button variant="ghost" size="xs" onClick={pick}>Add QR</Button>
        )}
      </span>
    </div>
  );
};

// What the desk sees when taking a payment: pick a method, see its QR (or that there is none yet).
const CheckoutPreview = ({ methods, qrs }) => {
  const [method, setMethod] = useState(null);
  const [sub, setSub] = useState(null);
  const names = methods.map(entryName);
  const current = names.includes(method) ? method : entryName(methods.find((m) => entrySubMethods(m).length) || methods[0]);
  const subs = entrySubMethods(methods[names.indexOf(current)]);
  const leaf = subs.length ? (subs.includes(sub) ? sub : subs[0]) : current;
  const pill = (on) => `rounded-full border px-3 py-1 text-caption-1-medium ${on ? 'border-accent-600 bg-accent-50 text-accent-700' : 'border-border-button-default text-text-primary'}`;
  return (
    <aside aria-label="Checkout preview" className="rounded-2xl border border-border-button-default p-3 flex flex-col gap-3 xl:sticky xl:top-0">
      <p className="text-caption-1-medium text-text-secondary">What staff see at checkout</p>
      <div className="flex flex-wrap gap-1.5">{names.map((n) => <button key={n} type="button" aria-pressed={n === current} onClick={() => setMethod(n)} className={pill(n === current)}>{humanizePaymentMethod(n)}</button>)}</div>
      {subs.length > 0 && <div className="flex flex-wrap gap-1.5 border-t border-separator-border pt-3">{subs.map((n) => <button key={n} type="button" aria-pressed={n === leaf} onClick={() => setSub(n)} className={pill(n === leaf)}>{n}</button>)}</div>}
      {isQrCapableMethod(leaf) && (qrs[leaf]?.url
        ? <img src={qrs[leaf].url} alt={`${leaf} QR preview`} className="mx-auto w-full max-w-60 aspect-square object-contain" />
        : <p className="py-6 text-center text-caption-1-medium text-text-secondary">No QR for {humanizePaymentMethod(leaf)} yet</p>)}
    </aside>
  );
};

const PaymentMethodsPanel = () => {
  const { paymentMethods, refreshOrg, orgId } = useOrg();
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'admin';
  const [panel, setPanel] = useState(null); // { index? } while the New / Edit panel is open
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);
  const [expanded, setExpanded] = useState(new Set());
  const [flashName, flash] = useFlashRow();
  const [qrs, setQrs] = useState({});
  const [qrBusy, setQrBusy] = useState(null); // method being uploaded
  const [confirmQrRemove, setConfirmQrRemove] = useState(null);
  const [qrRemoving, setQrRemoving] = useState(false);
  const [toast, setToast] = useState(null);

  const loadQrs = useCallback(async () => {
    if (!isAdmin) return;
    const { data } = await getPaymentMethodQrs();
    setQrs(data || {});
  }, [isAdmin]);
  useEffect(() => { loadQrs(); }, [loadQrs]);

  const showToast = (msg, type = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3000);
  };

  const handleQrPick = async (method, file) => {
    const invalid = validateQrFile(file);
    if (invalid) { showToast(invalid, 'error'); return; }
    const replacing = !!qrs[method];
    setQrBusy(method);
    const result = await uploadPaymentMethodQr(orgId, method, file);
    setQrBusy(null);
    if (result.error) { showToast(friendlyError(result.error, 'Could not upload the QR.'), 'error'); return; }
    await loadQrs();
    showToast(replacing ? `${humanizePaymentMethod(method)} QR replaced` : `${humanizePaymentMethod(method)} QR added`);
  };

  const handleQrRemove = async () => {
    if (!confirmQrRemove) return;
    setQrRemoving(true);
    const result = await removePaymentMethodQr(confirmQrRemove);
    setQrRemoving(false);
    if (result.error) showToast(friendlyError(result.error, 'Could not remove the QR.'), 'error');
    else { showToast(`${humanizePaymentMethod(confirmQrRemove)} QR removed`); await loadQrs(); }
    setConfirmQrRemove(null);
  };

  const toggleExpanded = (index) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const handleDelete = async () => {
    if (confirmDelete === null) return;
    setDeleting(true);
    setError(null);

    const nextMethods = paymentMethods.filter((_, i) => i !== confirmDelete);
    const result = await updateOrgPaymentMethods(nextMethods);
    if (result.error) {
      setError(friendlyError(result.error, 'Delete failed.'));
    } else {
      await syncPaymentMethodQrs(paymentMethods, nextMethods);
      await refreshOrg();
      await loadQrs();
    }

    setConfirmDelete(null);
    setDeleting(false);
  };

  return (
    <div className="space-y-3">
      <SettingsAction><Button variant="primary" size="sm" iconName="Plus" onClick={() => setPanel({})}>Add Payment Method</Button></SettingsAction>

      {error && (
        <div className="flex items-center gap-2 p-3 bg-error/10 border border-error/20 rounded-spa text-error text-sm">
          <Icon name="AlertCircle" size={16} />
          <span>{error}</span>
          <Button variant="ghost" size="xs" iconOnly iconName="X" aria-label="Dismiss" onClick={() => setError(null)} className="ml-auto" />
        </div>
      )}

      {paymentMethods.length === 0 ? (
        <div className="rounded-2xl border border-border-button-default py-10 text-center text-sm text-text-secondary">
          No payment methods yet. <Button variant="ghost" size="sm" onClick={() => setPanel({})}>Add the first payment method</Button>
        </div>
      ) : (
        <div className={`grid items-start gap-4 ${isAdmin ? 'xl:grid-cols-[minmax(0,1fr)_260px]' : ''}`}>
          <ul className="flex flex-col gap-2 min-w-0">
            {paymentMethods.map((method, index) => {
              const label = entryName(method);
              const subs = entrySubMethods(method);
              const leaves = subs.length ? subs : [label];
              const capable = isAdmin ? leaves.filter(isQrCapableMethod) : [];
              const missing = capable.filter((l) => !qrs[l]).length;
              // Groups open by default for admins (their sub-methods carry the QR tiles); `expanded` holds the toggled ones.
              const isExpanded = expanded.has(index) !== isAdmin;
              const selected = panel?.index === index;
              const flashing = flashName === label;
              return (
                <li key={`${label}-${index}`} aria-selected={selected || undefined}
                  className={`border rounded-2xl transition-colors duration-700 ${flashing ? 'bg-primary/12 border-primary/40' : selected ? 'bg-primary/4 border-primary/40' : 'border-border-button-default'}`}>
                  <div className="flex items-center gap-3 p-3">
                    <span className="size-9 shrink-0 rounded-xl bg-accent-50 grid place-items-center text-accent-700"><Icon name={METHOD_ICONS[label] || 'CreditCard'} size={18} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2 text-body-medium text-text-primary">
                        {humanizePaymentMethod(label)}
                        {missing > 0 && missing < capable.length && <span className="rounded-md bg-warning/10 px-1.5 text-caption-1-medium text-warning">{missing} QR missing</span>}
                      </span>
                      {subs.length > 0 && <span className="block text-caption-1-medium text-text-secondary">{subs.length} option{subs.length !== 1 ? 's' : ''}</span>}
                    </span>
                    {subs.length > 0 && (
                      <Tooltip label={isExpanded ? 'Collapse sub-options' : 'Show sub-options'} className="contents"><Button variant="ghost" size="sm" iconOnly iconName={isExpanded ? 'ChevronUp' : 'ChevronDown'} aria-label={isExpanded ? 'Collapse sub-options' : 'Show sub-options'} onClick={() => toggleExpanded(index)} /></Tooltip>
                    )}
                    <RowMenu label={humanizePaymentMethod(label)} items={[
                      { label: 'Edit', onClick: () => setPanel({ index }) },
                      { label: 'Delete', danger: true, hidden: paymentMethods.length <= 1, onClick: () => setConfirmDelete(index) },
                    ]} />
                  </div>
                  {subs.length > 0 && isExpanded && (isAdmin ? (
                    <ul className="grid gap-2 border-t border-separator-border p-3 sm:grid-cols-2">
                      {subs.map((sub) => (
                        <li key={sub} className="min-w-0">
                          {isQrCapableMethod(sub)
                            ? <QrTile method={sub} qr={qrs[sub]} busy={qrBusy === sub} onPick={handleQrPick} onRemove={setConfirmQrRemove} />
                            : <span className="block rounded-xl border border-border-button-default p-3 text-body-regular text-text-primary truncate">{sub}</span>}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="flex flex-wrap gap-1.5 border-t border-separator-border p-3">
                      {subs.map((sub) => <span key={sub} className="rounded-md border border-border-button-default px-2 py-1 text-caption-1-medium text-text-primary">{sub}</span>)}
                    </div>
                  ))}
                  {subs.length === 0 && capable.length > 0 && (
                    <div className="border-t border-separator-border p-3">
                      <div className="sm:max-w-sm"><QrTile method={label} qr={qrs[label]} busy={qrBusy === label} onPick={handleQrPick} onRemove={setConfirmQrRemove} /></div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {isAdmin && <CheckoutPreview methods={paymentMethods} qrs={qrs} />}
        </div>
      )}

      {paymentMethods.length === 1 && (
        <p className="text-caption-1-medium text-text-secondary">At least one payment method must remain configured.</p>
      )}

      {confirmDelete !== null && paymentMethods[confirmDelete] !== undefined && (
        <ConfirmDialog
          title="Delete payment method?"
          message={`"${humanizePaymentMethod(entryName(paymentMethods[confirmDelete]))}"${entrySubMethods(paymentMethods[confirmDelete]).length > 0 ? ' and its sub-options' : ''} will no longer be offered when recording payments. Past payments already recorded with this method are unaffected.`}
          confirmLabel="Delete"
          requireReason={false}
          isSubmitting={deleting}
          onConfirm={handleDelete}
          onClose={() => !deleting && setConfirmDelete(null)}
        />
      )}

      {panel && (
        <PaymentMethodFormPanel
          methods={paymentMethods}
          index={panel.index ?? null}
          onClose={() => setPanel(null)}
          onSaved={async (name, isNew) => { setPanel(null); await refreshOrg(); await loadQrs(); if (isNew) flash(name); }}
        />
      )}

      {confirmQrRemove && (
        <ConfirmDialog
          title="Remove QR code?"
          message={`Staff will no longer see a QR for ${humanizePaymentMethod(confirmQrRemove)} at checkout. The method itself stays.`}
          confirmLabel="Remove"
          requireReason={false}
          isSubmitting={qrRemoving}
          onConfirm={handleQrRemove}
          onClose={() => !qrRemoving && setConfirmQrRemove(null)}
        />
      )}

      {toast && (
        <Toast tone={toast.type === 'error' ? 'error' : 'success'} title={toast.msg} onClose={() => setToast(null)} />
      )}
    </div>
  );
};

export default PaymentMethodsPanel;
