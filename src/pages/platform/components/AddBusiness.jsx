// Add a business in two steps: business with plan and dates, then the admin login. Saved by the platform-create-business function.
import React, { useState } from 'react';
import { addDays, addMonths, addYears, parseISO } from 'date-fns';
import { RiCheckLine } from '@remixicon/react';
import { Button } from 'components/base/buttons/button';
import { CloseButton } from 'components/base/buttons/close-button';
import { Input } from 'components/base/input/input';
import { Drawer } from 'components/base/drawer/drawer';
import { NumberField } from 'components/base/number-field/number-field';
import { Select, SelectItem } from 'components/base/select/select';
import { Switch } from 'components/base/switch/switch';
import PlanCards from 'pages/platform/components/PlanCards';
import { createBusiness } from 'services/platformApi';
import { toISO } from 'utils/periodPresets';

const STEPS = ['Business and plan', 'Admin login'];
const TYPES = ['Spa', 'Salon', 'Beauty', 'Cleaning'];
const NONE = 'No plan';
const CUSTOM = 'Enterprise';
const n = (v) => `NPR ${Math.round(v).toLocaleString('en-IN')}`;
const day = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' });
const newPassword = () => `Zn-${Array.from(crypto.getRandomValues(new Uint32Array(2)), (v) => v.toString(36).slice(0, 4)).join('-')}`;
const Row = ({ k, v }) => <div className="flex justify-between gap-4 text-body-regular"><span className="text-text-secondary">{k}</span><span className="min-w-0 truncate text-text-primary">{v}</span></div>;
const Pick = ({ label, options, value, onChange }) => <Select label={label} className="w-full" selectedKey={value} onSelectionChange={(k) => onChange(String(k))}>{options.map((o) => <SelectItem key={o} id={o} textValue={o}>{o}</SelectItem>)}</Select>;

// planOptions(size, yearly) and fee(plan, people, branches) are the app's own money rules; planName gives the published name.
export default function AddBusiness({ lead, planOptions, planName, fee, onClose, onCreated }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [made, setMade] = useState(null);
  const [step, setStep] = useState(0);
  const [f, setF] = useState(() => ({ name: lead?.business || '', type: 'Spa', branches: ['Main Branch'], plan: 'Team', custom: 0, people: 1, cycle: 'Monthly', start: today(), trial: true, rate: 10, owner: lead?.name || '', email: lead?.email || '', phone: lead?.phone || '', password: newPassword() }));
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));
  const setCount = (c) => { if (c >= 1) setF((s) => ({ ...s, branches: Array.from({ length: c }, (_, i) => s.branches[i] ?? `Branch ${i + 1}`) })); };
  const paid = f.plan !== NONE;
  const monthly = f.plan === CUSTOM ? f.custom || 0 : fee(f.plan, f.people, f.branches.length);
  const price = monthly * (f.cycle === 'Yearly' ? 10 : 1);
  const billFrom = f.start && addDays(parseISO(f.start), paid && f.trial ? 14 : 0);
  const renews = billFrom && (f.cycle === 'Yearly' ? addYears : addMonths)(billFrom, 1);
  const ok = [f.name.trim() && f.branches.every((b) => b.trim()) && f.start && (f.plan !== CUSTOM || f.custom > 0), f.owner.trim() && /^\S+@\S+\.\S+$/.test(f.email) && f.password.length >= 8, true][step];
  const done = step === 2;
  const planLine = (p) => (p === NONE ? 'Commission only' : planName(p));
  const create = async () => {
    setBusy(true); setError('');
    try {
      setMade(await createBusiness({ name: f.name.trim(), industry: f.type.toLowerCase(), branches: f.branches.map((b) => b.trim()), plan: f.plan, yearly: f.cycle === 'Yearly', price: f.plan === CUSTOM ? f.custom : null,
        trial: f.trial, start: toISO(parseISO(f.start)), rate: f.rate || 0, ownerName: f.owner.trim(), email: f.email.trim(), password: f.password }));
      setStep(2); onCreated();
    } catch (e) { setError(e.message || 'Could not create the business.'); }
    setBusy(false);
  };
  const login = made && `${window.location.origin}/${made.slug}/login`;
  return (
    <Drawer isOpen isDismissable={false} aria-label="Add business" onOpenChange={(o) => !o && onClose()} className="gap-0! py-0!">
      <div className="flex items-center justify-between px-5 pt-4"><h2 className="text-title-2-medium text-text-primary">{done ? `${f.name} is ready` : 'Add business'}</h2><CloseButton aria-label="Close" onClick={onClose} /></div>
      {!done && <ol className="flex gap-2 px-5 pt-3">{STEPS.map((s, i) => (
        <li key={s} aria-current={i === step ? 'step' : undefined} className="flex-1 space-y-1.5"><div className={`h-1 rounded-full ${i <= step ? 'bg-accent-600' : 'bg-background-tertiary-default'}`} /><p className={`text-caption-1-medium ${i === step ? 'text-text-primary' : 'text-text-tertiary'}`}>{i + 1}. {s}</p></li>))}</ol>}
      <form id="add-business" className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4" onSubmit={(e) => { e.preventDefault(); if (!ok || busy) return; if (step === 1) create(); else setStep(1); }}>
        {step === 0 && <>
          <h3 className="text-headline-medium text-text-primary">Business</h3>
          <div className="grid grid-cols-2 gap-3"><Input autoFocus isRequired label="Business name" value={f.name} onChange={set('name')} /><Pick label="Type" options={TYPES} value={f.type} onChange={set('type')} /></div>
          <div className="grid grid-cols-2 gap-3"><NumberField label="Branches" minValue={1} maxValue={20} value={f.branches.length} onChange={setCount} />{f.branches.map((b, i) => <Input key={i} isRequired label={`Branch ${i + 1} name`} value={b} onChange={(v) => set('branches')(f.branches.map((x, j) => (j === i ? v : x)))} />)}</div>
          <PlanCards options={planOptions({ staff: f.people, branches: f.branches.length }, f.cycle === 'Yearly')} customKey={CUSTOM} value={f.plan} onChange={set('plan')} custom={f.custom} onCustom={set('custom')} />
          {f.plan === 'Solo' && <NumberField label="People on this plan (up to 5)" minValue={1} maxValue={5} value={f.people} onChange={set('people')} />}
          <div><h3 className="text-headline-medium text-text-primary">Billing</h3><p className="text-caption-1-medium text-text-tertiary">When it starts and how often they pay.</p></div>
          <div className="grid grid-cols-2 gap-3">
            <Input isRequired type="date" label="Start date" value={f.start} onChange={set('start')} />
            <NumberField label="Commission %" minValue={0} maxValue={100} value={f.rate} onChange={set('rate')} />
            {paid && <><Pick label="Paid" options={['Monthly', 'Yearly']} value={f.cycle} onChange={set('cycle')} /><div className="flex items-end pb-2"><Switch isSelected={f.trial} onChange={set('trial')}>14 day free trial</Switch></div></>}
          </div>
          {paid && renews && <div className="space-y-1 rounded-xl bg-background-secondary-default p-3"><Row k={f.trial ? 'First bill, after the trial' : 'First bill'} v={day(billFrom)} /><Row k="Amount with 13% VAT" v={n(price * 1.13)} /><Row k="Renews" v={day(renews)} /></div>}
        </>}
        {step === 1 && <>
          <div className="grid gap-3"><Input autoFocus isRequired label="Admin name" value={f.owner} onChange={set('owner')} /><Input label="Phone" type="tel" value={f.phone} onChange={set('phone')} /></div>
          <Input isRequired type="email" label="Email (they sign in with this)" value={f.email} onChange={set('email')} />
          <div className="flex items-end gap-2"><Input isRequired className="flex-1" label="Temporary password" minLength={8} value={f.password} onChange={set('password')} /><Button type="button" variant="secondary" onClick={() => set('password')(newPassword())}>New one</Button></div>
          <div className="space-y-1 rounded-xl border border-separator-border p-3"><Row k="Business" v={`${f.name} · ${f.type}`} /><Row k="Branches" v={f.branches.join(', ')} /><Row k="Plan" v={paid ? `${planLine(f.plan)}, ${f.cycle.toLowerCase()}` : planLine(f.plan)} /><Row k="Starts" v={f.start && day(f.start)} /><Row k="Commission" v={`${f.rate}%`} /></div>
        </>}
        {done && <>
          <p className="flex items-center gap-2 text-body-regular text-text-secondary"><RiCheckLine className="size-5 text-accent-600" aria-hidden />{f.branches.length} {f.branches.length === 1 ? 'branch' : 'branches'} and the admin login are set up. Send these to {f.owner}.</p>
          <div className="space-y-1 rounded-xl bg-background-secondary-default p-3"><Row k="Sign in at" v={login} /><Row k="Email" v={f.email} /><Row k="Temporary password" v={f.password} /></div>
        </>}
        {error && <p role="alert" className="text-body-medium text-text-primary">{error}</p>}
      </form>
      <div className="flex justify-between gap-2 border-t border-separator-border px-5 py-3">
        {done ? <><Button variant="secondary" onClick={() => navigator.clipboard.writeText(`Sign in at: ${login}\nEmail: ${f.email}\nTemporary password: ${f.password}`)}>Copy login</Button><Button onClick={onClose}>Done</Button></>
          : <><Button variant="secondary" onClick={step ? () => setStep(step - 1) : onClose}>{step ? 'Back' : 'Cancel'}</Button><Button type="submit" form="add-business" isDisabled={!ok || busy}>{step === 1 ? (busy ? 'Creating…' : 'Create business') : 'Continue'}</Button></>}
      </div>
    </Drawer>
  );
}
