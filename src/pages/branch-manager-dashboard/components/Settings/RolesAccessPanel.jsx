import { LinkButton } from 'components/base/buttons/link-button';
import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from 'contexts/AuthContext';
import { useOrg } from 'contexts/OrgContext';
import { useIndustry } from 'hooks/useIndustry';
import { ACCESS_AREAS, AREA_ROLES, EDITABLE_ROLES, withCell } from 'services/roleAccess';
import { updateOrgProfileSetting, fetchReportsPinStatus, setReportsPin } from 'services/api';
import SidePanel from 'components/ui/SidePanel';
import PinBoxes from 'components/ui/PinBoxes';
import { SwitchButton, InlineError } from 'components/ui/PanelFormKit';
import { useToast } from '../Area/listKit';
import Button from 'components/ui/Button';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from 'components/base/table/table';

// ZNLY-411: Settings → Roles & access. The admin takes away what a role can open (never adds), and can ask for a PIN before Reports.
const ROLE_WORD = { manager: 'Managers', admin_viewer: 'Admin viewers' };
const ROLE_HEAD = { manager: 'Manager', admin_viewer: 'Admin viewer' };
const FAIL = "Couldn't save. Check your connection and try again.";

const SetPinPanel = ({ isOpen, onClose, onSaved }) => {
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (isOpen) { setPin(''); setAgain(''); setError(''); } }, [isOpen]);

  const mismatch = again.length === 4 && pin.length === 4 && again !== pin;
  const ready = pin.length === 4 && again.length === 4 && !mismatch && !busy;
  const save = async () => {
    setBusy(true); setError('');
    const { error: err } = await setReportsPin(pin);
    setBusy(false);
    if (err) { setError(err.message); return; }
    onSaved();
  };
  return (
    <SidePanel
      isOpen={isOpen}
      title="Set Reports PIN"
      onClose={onClose}
      footer={(
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!ready}>{busy ? 'Saving…' : 'Save PIN'}</Button>
        </div>
      )}
    >
      <div className="px-5 py-5 space-y-5 text-sm">
        <p className="text-text-secondary">4 digits. Anyone who opens Reports will need it.</p>
        <div>
          <div className="mb-2 text-body-2-medium">New PIN</div>
          <PinBoxes value={pin} onChange={setPin} label="New PIN" idPrefix="newpin" autoFocus align="start" nextId="againpin-0" />
        </div>
        <div>
          <div className="mb-2 text-body-2-medium">Again</div>
          <PinBoxes value={again} onChange={setAgain} error={mismatch} label="Repeat the PIN" idPrefix="againpin" align="start" />
          {mismatch && <p role="alert" className="text-xs text-error mt-2">The two PINs don't match.</p>}
        </div>
        <InlineError message={error} />
      </div>
    </SidePanel>
  );
};

const RolesAccessPanel = () => {
  const { profile } = useAuth();
  const { orgSettings, refreshOrg } = useOrg();
  const { staffLabelPlural } = useIndustry();
  const { notify, toastNode } = useToast();
  const canEdit = profile?.role === 'admin';
  const saved = orgSettings?.role_access;
  const [pending, setPending] = useState(null); // the map being saved, shown at once; dropped when the save fails
  const access = pending || saved || {};
  const [pinStatus, setPinStatus] = useState(null); // { required, has_pin }
  const [panelOpen, setPanelOpen] = useState(false);

  const loadPin = useCallback(async () => {
    const { data } = await fetchReportsPinStatus();
    if (data) setPinStatus(data);
  }, []);
  useEffect(() => { loadPin(); }, [loadPin]);

  const areaLabel = { staff: staffLabelPlural || 'Staff', reports: 'Reports', settings: 'Settings', payroll: 'Payroll' };

  const setCell = async (role, area, allowed) => {
    const next = withCell(access, role, area, allowed);
    setPending(next);
    const { error } = await updateOrgProfileSetting('role_access', next);
    if (error) { setPending(null); notify(FAIL, 'error'); return; }
    await refreshOrg?.();
    setPending(null);
    notify(allowed ? `Saved. ${ROLE_WORD[role]} can open ${areaLabel[area]} again.` : `Saved. ${ROLE_WORD[role]} can no longer open ${areaLabel[area]}.`);
  };

  const setRequired = async (on) => {
    const { error } = await updateOrgProfileSetting('reports_pin_required', on);
    if (error) { notify(FAIL, 'error'); return; }
    setPinStatus((s) => ({ ...(s || {}), required: on }));
    await refreshOrg?.();
    notify(on ? 'Saved. Reports now ask for a PIN.' : 'Saved. Reports no longer ask for a PIN.');
  };

  const cell = (role, area) => (AREA_ROLES[area].includes(role)
    ? <SwitchButton checked={access?.[role]?.[area] !== false} disabled={!canEdit} ariaLabel={`${ROLE_HEAD[role]} can open ${areaLabel[area]}`} onChange={(on) => setCell(role, area, on)} />
    : <span className="text-text-tertiary" aria-label="Not available">—</span>);

  return (
    <>
    {toastNode}
    <div className="space-y-6 max-w-4xl">
      <p className="text-sm text-text-secondary">Choose what each role can open. Admins always have everything. You can only take access away, never add it.</p>
      {!canEdit && <div className="text-sm bg-background border border-border rounded-spa px-3 py-2 text-text-secondary">Only an admin can change this.</div>}

      {/* Desktop: a table */}
      <div className="hidden md:block bg-surface border border-border rounded-spa-lg overflow-hidden">
        <Table aria-label="What each role can open" size="sm">
          <TableHeader>
            <TableColumn id="area" isRowHeader>Can open</TableColumn>
            <TableColumn id="admin" className="text-center">Admin</TableColumn>
            {EDITABLE_ROLES.map((r) => <TableColumn key={r} id={r} className="text-center">{ROLE_HEAD[r]}</TableColumn>)}
          </TableHeader>
          <TableBody>
            {ACCESS_AREAS.map((a) => (
              <TableRow key={a} id={a}>
                <TableCell className="font-medium">{areaLabel[a]}</TableCell>
                <TableCell className="text-center text-text-secondary">Always</TableCell>
                {EDITABLE_ROLES.map((r) => <TableCell key={r} className="text-center">{cell(r, a)}</TableCell>)}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {/* Phone: one card per area */}
      <div className="md:hidden space-y-3">
        {ACCESS_AREAS.map((a) => (
          <div key={a} className="bg-surface border border-border rounded-spa-lg">
            <div className="px-4 py-2 font-medium border-b border-border text-sm">{areaLabel[a]}</div>
            {EDITABLE_ROLES.map((r) => (
              <div key={r} className="px-4 py-2.5 flex items-center justify-between text-sm"><span>{ROLE_HEAD[r]}</span>{cell(r, a)}</div>
            ))}
          </div>
        ))}
      </div>
      <p className="text-xs text-text-secondary -mt-3">— = this role can't open it today.</p>

      <section className="bg-surface border border-border rounded-spa-lg p-4">
        <h2 className="font-semibold mb-3">Reports PIN</h2>
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-sm font-medium" id="reports-pin-label">Ask for a PIN to open Reports</div>
            <p className="text-sm text-text-secondary">Everyone is asked, admins too. Reports stay open for 30 minutes after the PIN is entered.</p>
            {pinStatus && !pinStatus.has_pin && <p className="text-sm text-text-secondary mt-1">Set a PIN first to turn this on.</p>}
          </div>
          <SwitchButton checked={!!pinStatus?.required} disabled={!canEdit || !pinStatus?.has_pin} labelledBy="reports-pin-label" onChange={setRequired} />
        </div>
        {pinStatus && (pinStatus.has_pin
          ? <div className="mt-3 text-sm text-text-secondary">PIN set · {canEdit ? <LinkButton type="button" onClick={() => setPanelOpen(true)} variant="primary" size="small">Change PIN</LinkButton> : 'Change PIN'}</div>
          : <Button variant="primary" disabled={!canEdit} onClick={() => setPanelOpen(true)}>Set PIN</Button>)}
      </section>

      <SetPinPanel isOpen={panelOpen} onClose={() => setPanelOpen(false)} onSaved={async () => { // the first PIN also switched the PIN on (server side); a change leaves the switch alone
        const first = !pinStatus?.has_pin;
        setPanelOpen(false); await loadPin(); if (first) await refreshOrg?.();
        notify(first ? 'PIN set. Reports now ask for it.' : 'PIN changed.');
      }} />
    </div>
    </>
  );
};

export default RolesAccessPanel;
