import React from 'react';
import { Input } from 'components/base/input/input';
import { Changed, Loading, Problem, Note, npr } from './ui';
import { LinkButton } from 'components/base/buttons/link-button';
import { Panel, Inner } from '../components/ProfileDashboard';

// BoardUI Input (the mockup's "NPR" / "%" add-ons); the value stays the string the page keeps.
const NumberBox = ({ value, onChange, suffix, prefix, disabled, ariaLabel }) => (
  <Input type="number" inputMode="decimal" min="0" step="any" value={String(value ?? '')} onChange={onChange} isDisabled={disabled} aria-label={ariaLabel} className="w-40"
    {...(prefix ? { leadingAddon: <span className="ps-3 text-body-medium text-text-secondary">{prefix}</span> } : {})}
    {...(suffix ? { trailingAddon: <span className="pe-3 text-body-medium text-text-secondary">{suffix}</span> } : {})} />
);

const monthText = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });

const PaySection = ({
  editing, pay, setPay, savedPay, canEdit, loading, error, onRetry, earnings, earningsLoading, earningsError, periodMonth,
  goPayroll, canOpenPayroll, staffLabel = 'team member', isServiceStaff = true,
}) => {
  if (loading && !pay) return <Loading />;
  if (error) return <Problem message={error} onRetry={onRetry} />;
  if (!pay) return null;
  const c = (k) => String(pay[k]) !== String(savedPay[k]) && !(Number(pay[k] || 0) === Number(savedPay[k] || 0));
  const set = (k) => (v) => setPay((p) => ({ ...p, [k]: v }));
  const e = earnings;
  const rates = e?.rates || {};
  const deduction = Number(e?.productCommissionDeduction) || 0;

  return (
    <div>
      {editing ? (
        <Panel label="Rates">
          <Inner className="justify-between">
            <span className="text-body-regular text-text-secondary">Monthly salary <span className="text-body-2-regular text-text-tertiary">· paid monthly in the pay run</span></span>
            <Changed on={c('monthlySalary')} field="monthlySalary"><NumberBox prefix="NPR" value={pay.monthlySalary} onChange={set('monthlySalary')} disabled={!canEdit} ariaLabel="Monthly salary" /></Changed>
          </Inner>
          <Inner className="justify-between">
            <span className="text-body-regular text-text-secondary">Service commission</span>
            <Changed on={c('commissionRate')} field="commissionRate"><NumberBox suffix="%" value={pay.commissionRate} onChange={set('commissionRate')} disabled={!canEdit} ariaLabel="Service commission percent" /></Changed>
          </Inner>
          <Inner className="justify-between">
            <span className="text-body-regular text-text-secondary">Product commission</span>
            <Changed on={c('productCommissionRate')} field="productCommissionRate"><NumberBox suffix="%" value={pay.productCommissionRate} onChange={set('productCommissionRate')} disabled={!canEdit} ariaLabel="Product commission percent" /></Changed>
          </Inner>
        </Panel>
      ) : (
        <Panel label="Rates">
          <Inner className="justify-between"><span className="text-body-regular text-text-secondary">Monthly salary</span><span className="text-body-medium text-text-primary">{Number(pay.monthlySalary) ? npr(pay.monthlySalary) : '—'}</span></Inner>
          {isServiceStaff && <Inner className="justify-between"><span className="text-body-regular text-text-secondary">Service commission</span><span className="text-body-medium text-text-primary">{Number(pay.commissionRate) || 0}%</span></Inner>}
          {isServiceStaff && <Inner className="justify-between"><span className="text-body-regular text-text-secondary">Product commission</span><span className="text-body-medium text-text-primary">{Number(pay.productCommissionRate) || 0}%</span></Inner>}
        </Panel>
      )}
      {!canEdit && <div className="mt-3"><Note icon="Lock">You can see pay but only an admin can change it.</Note></div>}

      {isServiceStaff && !editing && (
        <div className="mt-4"><Panel label={`Earned in ${monthText(periodMonth)}`} headline={e ? npr(e.total) : undefined} sub="so far">
          {earningsLoading ? <Loading /> : earningsError ? <Problem message={earningsError} /> : e ? (
            <>
              {[
                [`Service commission${rates.service != null ? ` · ${rates.service}% of ${npr(e.serviceRevenue)}` : ''}`, e.serviceCommission],
                ...(Number(e.referralCommission) ? [['Referral commission', e.referralCommission]] : []),
                [`Product commission${rates.product != null ? ` · ${rates.product}%${e.productRevenue != null ? ` of ${npr(e.productRevenue)}` : ''}` : ''}`, e.productCommission],
                ...(deduction ? [['Product refunds deducted', -deduction]] : []),
              ].map(([k, v]) => (
                <Inner key={k} className="justify-between"><span className="text-body-regular text-text-secondary">{k}</span><span className="text-body-medium tabular-nums text-text-primary">{v < 0 ? `− ${npr(-v)}` : npr(v)}</span></Inner>
              ))}
            </>
          ) : null}
        </Panel></div>
      )}
      {!editing && <p className="mt-2 text-xs text-text-secondary">Salary and attendance deductions are not part of the commission total; Payroll applies them in the pay run.</p>}
      {!editing && e?.lastPayRun ? (
        <div className="mt-3"><Note icon="BarChart3">Last pay run: {monthText(e.lastPayRun.periodMonth)}, {npr(e.lastPayRun.netPay)}{e.lastPayRun.status ? ` (${e.lastPayRun.status})` : ''}. {canOpenPayroll && <LinkButton type="button" onClick={goPayroll} variant="primary" size="xs">Open Payroll</LinkButton>}</Note></div>
      ) : !editing && e ? <div className="mt-3"><Note icon="BarChart3">No pay run for this {staffLabel.toLowerCase()} yet. {canOpenPayroll && <LinkButton type="button" onClick={goPayroll} variant="primary" size="xs">Open Payroll</LinkButton>}</Note></div> : null}
    </div>
  );
};

export default PaySection;
