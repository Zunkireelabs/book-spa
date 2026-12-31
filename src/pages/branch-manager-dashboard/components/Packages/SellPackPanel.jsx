import React, { useEffect, useRef, useState } from 'react';
import { PanelShell, FormBody, Field, RadioCards, InfoRows, InlineError } from 'components/ui/PanelFormKit';
import { Checkbox } from 'components/ui/Checkbox';
import { EMPTY_CUSTOMER, customerFromInitial, customerIdentity, resolveCustomer } from 'components/ui/CustomerPick';
import { useBranch } from '../../../../contexts/BranchContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { useOrg } from '../../../../contexts/OrgContext';
import { fetchPackageTypes, findOrCreateCustomer, issuePackage } from '../../../../services/api';
import { viewerAccess } from '../../../../services/dataMasking';
import { friendlyError } from '../../../../utils/friendlyError';
import { wordBranch } from '../../../../utils/industryTerms';
import { addDays, nepalNow } from '../../../../utils/nepalTime';
import { ClassPersonField, useClassPerson } from '../calendar/classPeople';
import PackPanel from './PackPanel';
import { PackCheckout } from './packPayments';
import { MiniButton, longDate, npr } from './packageBits';
import { includesText, packKind, worksFor } from './packText';

// "Sell pack" of a fitness studio. A spa keeps NewPackagePanel. onIssued(pack, message, buyer): `buyer` is the customer as filled in here.
// `forService`: only the packs that work for this class or session. `initialCustomer`: a customer, or the person as already filled in on a booking. `initialPackageTypeId`: Renew and Sell.
const SellPackPanel = ({ forService = null, initialCustomer = null, initialPackageTypeId = null, onClose, onIssued, guardRef }) => {
  const { branchId, isOverall } = useBranch();
  const { orgId } = useOrg();
  const { profile } = useAuth();
  const person = useClassPerson(branchId, useState(() => (initialCustomer?.kind ? initialCustomer : initialCustomer ? customerFromInitial(initialCustomer) : EMPTY_CUSTOMER))[0]);
  const [types, setTypes] = useState(null);
  const [typeId, setTypeId] = useState(initialPackageTypeId);
  const [adding, setAdding] = useState(false);
  const [edited, setEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [payNow, setPayNow] = useState(true);
  const [sold, setSold] = useState(null); // the pack just sold, being paid
  const inFlight = useRef(false);

  const load = async (select) => {
    const { data, error: err } = await fetchPackageTypes();
    if (err) setError(friendlyError(err, "Couldn't load the packs."));
    setTypes((data || []).filter((t) => !forService || t.service_id === forService || t.service_ids?.includes(forService)));
    if (select) setTypeId(select);
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, as the form opens

  const pack = types?.find((t) => t.id === typeId) || types?.[0];
  const price = Number(pack?.standard_price) || 0;
  const until = pack ? addDays(nepalNow().today, pack.validity_days || 365) : '';
  const problem = types === null ? 'Loading packs' : !person.touched ? 'Pick a customer' : person.problem || (!pack ? 'Pick a pack' : '');

  const sell = async () => {
    if (inFlight.current || problem) return;
    inFlight.current = true;
    setSaving(true); setError('');
    const { value } = person;
    const who = await resolveCustomer(value, { orgId, branchId }, { gender: value.gender || undefined });
    // A gender just added for a known customer is kept too; the sale does not depend on it.
    if (!who.error && value.kind === 'existing' && person.askGender && value.gender && value.customer.phone && viewerAccess(profile).canViewCustomerDetails) {
      await findOrCreateCustomer({ orgId, branchId, fullName: value.customer.full_name, phone: value.customer.phone, gender: value.gender });
    }
    const ident = customerIdentity(value);
    const r = who.error ? who : await issuePackage({
      orgId, branchId, packageTypeId: pack.id, customerId: who.id, guestName: ident.name || null, guestInfo: ident.info || null,
      issuedDate: nepalNow().today, expiryDate: until, paidAmount: 0, sessionsTotal: pack.default_sessions, remarks: null,
      dueHolderName: price > 0 ? ident.name : null, // paid in the checkout, like any booking
    });
    inFlight.current = false;
    setSaving(false);
    if (r.error) { setError(friendlyError(r.error, "Couldn't sell the pack. Please try again.")); return; }
    const message = `${pack.name} sold to ${ident.name}`;
    if (payNow && price > 0) setSold({ pack: r.data, message }); else onIssued(r.data, message, value);
  };

  if (sold) return <PackCheckout packageId={sold.pack.id} onClose={() => onIssued(sold.pack, sold.message, person.value)} />;
  if (adding) return <PackPanel onClose={() => setAdding(false)} onSaved={(saved) => { setAdding(false); load(saved.id); }} />;
  if (isOverall) {
    return (
      <PanelShell title="Sell pack" onClose={onClose} guardRef={guardRef} cancelLabel="Close">
        <FormBody><p className="text-[13px] text-text-secondary">Packs are sold at one {wordBranch()}. Pick a {wordBranch()} at the top first.</p></FormBody>
      </PanelShell>
    );
  }
  return (
    <PanelShell title="Sell pack" onClose={onClose} guardRef={guardRef} dirty={edited || (person.touched && !initialCustomer)} busy={saving} reason={problem}
      primary={{ label: price > 0 ? `Sell · ${npr(price)}` : 'Sell', onClick: sell, disabled: !!problem, loading: saving }}>
      <FormBody>
        <InlineError message={error} />
        <ClassPersonField person={person} branchId={branchId} id="pkg-cust" allowWalkIn={false} />
        <Field label="Pack" required>
          {types === null ? <p className="text-[13px] text-text-secondary">Loading…</p> : !types.length ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] text-text-secondary">{forService ? 'No pack on sale works for this yet.' : 'No pack is on sale yet.'}</span>
              {profile?.role === 'admin' && <MiniButton onClick={() => setAdding(true)}>New pack</MiniButton>}
            </div>
          ) : (
            <RadioCards label="Pack" value={pack.id} onChange={(id) => { setTypeId(id); setEdited(true); }}
              options={types.map((t) => ({ value: t.id, title: `${t.name} · ${npr(t.standard_price)}`, detail: `${packKind(t)} · ${worksFor(t)} · ${t.validity_days} days` }))} />
          )}
        </Field>
        {pack && <InfoRows rows={[['Includes', includesText(pack)], ['Valid until', longDate(until)], ['Total', npr(price), 'total']]} />}
        {price > 0 && <Checkbox checked={payNow} onChange={(e) => setPayNow(e.target.checked)} label="Take payment now" />}
      </FormBody>
    </PanelShell>
  );
};

export default SellPackPanel;
