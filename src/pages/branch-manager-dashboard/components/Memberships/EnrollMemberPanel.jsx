import { LinkButton } from 'components/base/buttons/link-button';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import Icon from '../../../../components/AppIcon';
import CustomerPick, { EMPTY_CUSTOMER, customerProblem, resolveCustomer } from '../../../../components/ui/CustomerPick';
import { useCollectConfirm, methodsWords } from '../../../../components/ui/CollectConfirm';
import SplitPayment, { usePaymentQrs, splitPendingQr, splitPrimaryLabel } from '../../../../components/ui/SplitPayment';
import {
  PanelShell, FormBody, Field, SelectField, Segmented, DateField, MoneyInput, RadioCards,
  InlineError, InlineWarning, CONTROL, CONTROL_ERROR, controlA11y,
} from '../../../../components/ui/PanelFormKit';
import { useAuth } from '../../../../contexts/AuthContext';
import { useBranch } from '../../../../contexts/BranchContext';
import { useOrg } from '../../../../contexts/OrgContext';
import { buildPaymentMethodTree } from '../../../../services/paymentMethods';
import { fetchMembershipTiers, fetchCustomersLightweight, enrollMember } from '../../../../services/api';
import { toDateInputValue } from '../../../../utils/date';
import { friendlyError } from '../../../../utils/friendlyError';
import { maskDob, parseDob } from '../../../../utils/dobInput';
import { firstLeafValue, resolveTenders, splitReason } from '../../../../utils/splitTenders';

import { Textarea } from 'components/base/textarea/textarea';
const formatNPR = (amount) => `NPR ${Number(amount || 0).toLocaleString('en-IN')}`;
const MAX_RADIO_TIERS = 4;

// "15 Oct 2027" for the validity line.
const longDate = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const addDays = (ymd, days) => { const d = new Date(`${ymd}T00:00:00`); d.setDate(d.getDate() + Number(days || 0)); return d; };

const MEMBERSHIP_STATE_COPY = {
  active: 'is already a member',
  pending: 'already has a pending membership',
};

// "New membership": the right-hand panel (same shell, fields and footer as New booking). Callbacks are unchanged:
// onEnrolled(newMembershipId, { message }), onRenewExisting(membershipId), onClose().
// `initialTierId` (Memberships > Tiers > Enroll) preselects that tier when it is on sale.
const EnrollMemberPanel = ({ onClose, onEnrolled, onRenewExisting, initialTierId = null }) => {
  const { profile } = useAuth();
  const { branchId } = useBranch();
  const { paymentMethods, requireCustomerPhone } = useOrg();
  const qrs = usePaymentQrs();
  const orgId = profile?.org_id;
  const isAdmin = profile?.role === 'admin';
  const paymentTree = useMemo(() => buildPaymentMethodTree(paymentMethods), [paymentMethods]);

  const [tiers, setTiers] = useState(null); // null while loading
  const [tierId, setTierId] = useState('');
  const [customers, setCustomers] = useState(null); // the org's lightweight list (with each customer's membership status)

  // ZNLY-463: the customer is picked (Existing) or typed (New: name + phone or email); a new one is saved with the enrollment.
  const [cust, setCust] = useState(EMPTY_CUSTOMER);
  const [gender, setGender] = useState('');
  const [dobText, setDobText] = useState('');
  const picked = cust.kind === 'existing' ? cust.customer : null; // the customer whose membership state we show (only a deliberate pick)
  const name = cust.name;
  const [deposit, setDeposit] = useState('');
  // Split payment: one row = the single method (amount follows the deposit); 2+ rows = an explicit split that must sum to it.
  const [tenderRows, setTenderRows] = useState(() => [{ amount: '', paymentMode: firstLeafValue(paymentTree) }]);
  const [notes, setNotes] = useState('');
  const [showNotes, setShowNotes] = useState(false);
  const [showBackdate, setShowBackdate] = useState(false);
  const [activationDate, setActivationDate] = useState('');

  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  // ── Data ───────────────────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [tRes, cRes] = await Promise.all([
        fetchMembershipTiers(orgId),
        branchId ? fetchCustomersLightweight(branchId) : Promise.resolve({ data: [] }),
      ]);
      if (cancelled) return;
      if (tRes.error) { setServerError(friendlyError(tRes.error, 'Failed to load membership plans.')); setTiers([]); }
      else {
        setTiers(tRes.data || []);
        if (tRes.data?.length) setTierId((tRes.data.find((t) => t.id === initialTierId) || tRes.data[0]).id);
      }
      setCustomers(cRes.error ? [] : (cRes.data || []));
    })();
    return () => { cancelled = true; };
  }, [orgId, branchId]);

  // Methods can arrive after mount: give a lone method-less row its default. A no-op (same state, no re-render) when there is nothing to set.
  useEffect(() => {
    const leaf = firstLeafValue(paymentTree);
    if (!leaf) return;
    setTenderRows((rows) => (rows.length === 1 && !rows[0].paymentMode ? [{ ...rows[0], paymentMode: leaf }] : rows));
  }, [paymentTree]);

  // ── Derived ────────────────────────────────────────────────────────────────────────────────────
  const subject = picked || null; // the customer whose membership state we show (only a deliberate pick)
  const pm = subject?.primaryMembership || null;
  const blockingMembership = pm && (pm.status === 'active' || pm.status === 'pending') ? pm : null;
  const endedMembership = pm && (pm.status === 'lapsed' || pm.status === 'depleted') ? pm : null;

  const selectedTier = (tiers || []).find((t) => t.id === tierId) || null;
  const depositNum = Number(deposit) || 0;
  const advance = Number(selectedTier?.advance_amount || 0);
  const meetsThreshold = !!selectedTier && depositNum > 0 && depositNum >= advance;
  const today = toDateInputValue(new Date());
  const activatesOn = activationDate || today;
  const validUntil = selectedTier ? addDays(activatesOn, selectedTier.validity_days) : null;

  const dirty = !!(cust.kind || gender || dobText || deposit || notes || activationDate);

  const customerReason = customers === null ? 'Loading customers…' : customerProblem(cust, customers, requireCustomerPhone);
  const reason = customerReason ? customerReason
    : blockingMembership ? 'Already a member'
    : !selectedTier ? 'Pick a plan'
    : depositNum <= 0 ? 'Enter the deposit'
    : splitReason(tenderRows, depositNum, splitPendingQr(tenderRows, qrs, depositNum))
    || '';

  // ── Handlers ───────────────────────────────────────────────────────────────────────────────────
  const clearError = (key) => { setErrors((e) => (e[key] ? { ...e, [key]: undefined } : e)); setServerError(null); };

  const onCustomerChange = (v) => { setCust(v); setErrors({}); setServerError(null); };

  // Fill the deposit with the plan's advance; in a split the REST row takes whatever the other rows do not cover.
  const fillAdvance = () => {
    setDeposit(String(advance));
    clearError('deposit');
  };

  const submit = async () => {
    if (submittingRef.current || reason) return;
    // Field-level validation: show every problem, then focus the first invalid field.
    const next = {};
    const dob = picked ? { iso: '', error: null } : parseDob(dobText);
    if (dob.error) next.dob = dob.error;
    if (!(depositNum > 0)) next.deposit = 'Enter the deposit.';
    setErrors(next);
    const order = ['dob', 'deposit'];
    const first = order.find((k) => next[k]);
    if (first) {
      const el = document.getElementById(`enr-${first}`);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setServerError(null);

    const who = await resolveCustomer(cust, { orgId, branchId }, { gender: gender || null, dateOfBirth: dob.iso || null });
    if (who.error) {
      submittingRef.current = false;
      setSubmitting(false);
      setServerError(friendlyError(who.error, 'Failed to find or create the customer.'));
      return;
    }
    const customerId = who.id;

    const tenders = resolveTenders(tenderRows, depositNum);
    const { data, error: rpcError } = await enrollMember({
      customerId,
      tierId,
      initialDeposit: depositNum,
      paymentMode: tenders[0]?.paymentMode,
      tenders,
      notes: notes.trim() || null,
      branchId,
      activationDate: activationDate || null,
    });
    submittingRef.current = false;
    setSubmitting(false);

    if (rpcError) {
      setServerError(/uniq_active_membership_per_customer/.test(rpcError.message || '')
        ? 'This customer already has an active membership. Open it from Memberships to top up or renew.'
        : friendlyError(rpcError, 'Failed to enroll member.'));
      return;
    }
    const nameShown = name.trim();
    onEnrolled(data?.membershipId || null, {
      message: meetsThreshold
        ? `${nameShown} is now a member.`
        : `Membership created for ${nameShown} — pending until ${formatNPR(Math.max(0, advance - depositNum))} more is paid.`,
    });
  };

  // ⌘/Ctrl+Enter submits when the primary is enabled. (Enter in a single-line field never submits: this is not a <form>.)
  // "Collect NPR x by <method>?" before money is recorded: the same shared part as Checkout. A lone QR method confirms itself (its button reads "Confirm NPR x received").
  const collect = useCollectConfirm({ amount: depositNum, methods: methodsWords(resolveTenders(tenderRows, depositNum), paymentMethods), skip: tenderRows.length === 1 && !!qrs?.map?.[tenderRows[0].paymentMode], blocked: !!reason || tiers === null, run: submit });
  const submitRef = useRef(collect.ask);
  submitRef.current = collect.ask;
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submitRef.current(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // ── Render ─────────────────────────────────────────────────────────────────────────────────────
  const primaryLabel = submitting ? 'Enrolling…' : splitPrimaryLabel(tenderRows, qrs, depositNum, depositNum > 0 ? `Enroll · ${formatNPR(depositNum)}` : 'Enroll');
  const tierOptions = (tiers || []).map((t) => ({
    value: t.id,
    title: t.name,
    detail: `${formatNPR(t.advance_amount)} advance · ${t.validity_days} days`,
  }));
  const lockedContact = !!picked;

  return (
    <PanelShell
      variant="panel"
      title="New membership"
      onClose={onClose}
      dirty={dirty}
      busy={submitting}
      reason={reason}
      primary={{ label: primaryLabel, onClick: collect.ask, disabled: !!reason || tiers === null, loading: submitting }}
    >
      {collect.node}
      <FormBody>
        <InlineError message={serverError} />

        <CustomerPick value={cust} onChange={onCustomerChange} customers={customers} branchId={branchId} requirePhone={requireCustomerPhone}
          title="Customer" idPrefix="enr-cust" />

        {blockingMembership && (
          <div className="space-y-2">
            <InlineWarning message={`${subject.full_name} ${MEMBERSHIP_STATE_COPY[blockingMembership.status]} (${blockingMembership.membershipNumber || 'no card number yet'}).`} />
            {onRenewExisting && (
              <LinkButton type="button" onClick={() => onRenewExisting(blockingMembership.id)} variant="primary" size="small">Open membership</LinkButton>
            )}
          </div>
        )}
        {endedMembership && (
          <div className="flex items-center gap-3 px-3 py-2 rounded-spa border border-border text-body-2-regular">
            <span className="flex-1 min-w-0 text-text-secondary">
              {endedMembership.membershipNumber || 'Their last membership'} {endedMembership.status === 'lapsed' ? 'has lapsed' : 'is used up'}.
            </span>
            {onRenewExisting && (
              <LinkButton type="button" onClick={() => onRenewExisting(endedMembership.id)} variant="primary" size="small">Renew instead</LinkButton>
            )}
          </div>
        )}

        <Field label="Gender" hint={lockedContact ? "Edit contact details from the customer's profile." : undefined}>
          <Segmented
            options={[['male', 'Male', 'Male'], ['female', 'Female', 'Female']]}
            value={lockedContact ? String(picked.gender || '').toLowerCase() : gender}
            onChange={(v) => setGender(gender === v ? '' : v)}
            disabled={lockedContact}
          />
        </Field>

        {!lockedContact && (
          <Field label="Date of birth" id="enr-dob" error={errors.dob} hint="Used for the birthday perk. Leave blank if not given.">
            <input
              {...controlA11y('enr-dob', errors.dob)}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={dobText}
              onChange={(e) => { setDobText(maskDob(e.target.value)); clearError('dob'); }}
              placeholder="DD/MM/YYYY"
              className={`${CONTROL} font-data tabular-nums ${errors.dob ? CONTROL_ERROR : ''}`}
            />
          </Field>
        )}

        <Field label="Plan" required>
          {tiers === null ? (
            <div className="space-y-2" aria-busy="true" aria-label="Loading plans">
              {[0, 1].map((i) => <div key={i} className="h-[52px] rounded-spa border border-border bg-background animate-pulse" />)}
            </div>
          ) : tiers.length === 0 ? (
            <p className="text-body-2-regular text-text-secondary">No membership plans yet.</p>
          ) : tiers.length > MAX_RADIO_TIERS ? (
            <SelectField value={tierId} onChange={setTierId} options={tierOptions.map((o) => ({ value: o.value, label: `${o.title} — ${o.detail}` }))} placeholder="Select a plan" />
          ) : (
            <RadioCards options={tierOptions} value={tierId} onChange={setTierId} label="Plan" id="enr-plan" />
          )}
        </Field>

        <Field label="Deposit" required id="enr-deposit" error={errors.deposit}>
          <MoneyInput
            {...controlA11y('enr-deposit', errors.deposit)}
            value={deposit}
            onChange={(v) => { setDeposit(v); clearError('deposit'); }}
            error={errors.deposit}
          />
        </Field>
        {selectedTier && advance > 0 && depositNum !== advance && (
          <LinkButton type="button" onClick={fillAdvance} className="-mt-2" variant="primary" size="small">Fill advance ({formatNPR(advance)})</LinkButton>
        )}
        <SplitPayment rows={tenderRows} onChange={setTenderRows} total={depositNum} paymentMethods={paymentMethods} qrs={qrs} idPrefix="enr-pay" onSingleConfirm={submit} submitDisabled={!!reason} submitReason={reason} />

        {selectedTier && depositNum > 0 && (
          meetsThreshold ? (
            <p className="flex items-start gap-2 text-body-2-regular text-success" aria-live="polite">
              <Icon name="Check" size={14} className="mt-0.5 shrink-0" />
              <span>{activationDate && activationDate < today ? `Activates ${longDate(new Date(`${activationDate}T00:00:00`))}` : 'Activates today'} · valid until {longDate(validUntil)}</span>
            </p>
          ) : (
            <p className="flex items-start gap-2 text-body-2-regular text-warning" aria-live="polite">
              <Icon name="Clock" size={14} className="mt-0.5 shrink-0" />
              <span>Starts as pending — {formatNPR(Math.max(0, advance - depositNum))} more to activate</span>
            </p>
          )
        )}

        {isAdmin && (showBackdate ? (
          <DateField
            label="Backdate activation"
            value={activationDate}
            onChange={setActivationDate}
            hint="Admin only. Leave blank to activate today. Only applies if this deposit meets the plan's advance."
          />
        ) : (
          <div><LinkButton type="button" onClick={() => { setShowBackdate(true); setActivationDate(today); }} variant="primary" size="small">Backdate activation</LinkButton></div>
        ))}
        {showBackdate && (
          <LinkButton type="button" onClick={() => { setShowBackdate(false); setActivationDate(''); }} className="-mt-2" variant="secondary" size="small">Don't backdate</LinkButton>
        )}

        {showNotes ? (
          <Field label="Notes">
            <Textarea value={notes} onChange={(v) => setNotes(v)} rows={3} placeholder="Anything to remember for this member…" />
          </Field>
        ) : (
          <div><LinkButton type="button" onClick={() => setShowNotes(true)} variant="primary" size="small">+ Add note</LinkButton></div>
        )}
      </FormBody>
    </PanelShell>
  );
};

export default EnrollMemberPanel;
